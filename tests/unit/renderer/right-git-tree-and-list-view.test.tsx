/**
 * 右侧 Git 变更「类 GitHub 压缩文件树（默认） + 扁平列表」双模式回归测试。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>();
  function create(init?: unknown): unknown {
    if (!init) return create;
    const store = actual.create(init as never);
    return Object.assign((select = (state: unknown) => state) => select(store.getState()), store);
  }
  return { ...actual, create };
});

vi.mock('zustand/react/shallow', () => ({
  useShallow: <T,>(selector: T) => selector,
}));

vi.mock('@/features/workspace-inspector/CheckpointsTab', () => ({
  CheckpointsTab: () => null,
}));

vi.mock('@/features/right-side/git/GitDiffSheet', () => ({
  GitDiffSheet: () => null,
}));

vi.mock('@/features/right-side/git/GitHistoryView', () => ({
  GitHistoryView: () => null,
  resolveDefaultHistoryMountId: () => null,
}));

import { RightGitPane } from '@/features/right-side/RightGitPane';
import { GitChangeDirRow, GitChangeRow } from '@/features/right-side/git/GitChangeRow';
import {
  buildGitChangeTree,
  collectGitChangeTreeFiles,
  findGitTreeAncestorDirPaths,
  flattenGitChangeTree,
} from '@/features/right-side/git/gitChangeTree';
import {
  flattenMultiMountGitList,
  flattenSingleRepoGitList,
  makeGitTreeDirCollapseKey,
} from '@/features/right-side/git/gitListVirtual';
import type { EnrichedGitFile } from '@/features/right-side/rightPaneUtils';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

function makeFile(path: string, status = 'M', staged = false): EnrichedGitFile {
  return { path, status, staged, added: 5, removed: 2 };
}

afterEach(() => {
  useWorkspaceStore.getState().reset();
  useProjectStore.getState().reset();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  vi.restoreAllMocks();
});

describe('Git 变更类 GitHub 压缩文件树算法与双模式视图', () => {
  it('buildGitChangeTree 自动执行单支目录压缩、目录优先排序与子树计数/冲突聚合', () => {
    const files: EnrichedGitFile[] = [
      makeFile('README.md'),
      makeFile('src/renderer/features/sidebar/ProjectTree.tsx'),
      makeFile('src/renderer/features/sidebar/SidebarPanel.tsx'),
      makeFile('src/renderer/features/right-side/git/RightGitPane.tsx'),
      makeFile('src/renderer/styles/globals.css', 'UU'),
    ];

    const tree = buildGitChangeTree(files);
    // 目录排在根文件之前；src/renderer 为公共父目录，单支压缩为 src/renderer
    expect(tree).toHaveLength(2);
    expect(tree[0]).toMatchObject({
      kind: 'dir',
      path: 'src/renderer',
      label: 'src/renderer',
      fileCount: 4,
      hasConflict: true,
    });
    expect(tree[1]).toMatchObject({ kind: 'file', name: 'README.md' });

    const rendererChildren = tree[0]!.kind === 'dir' ? tree[0]!.children : [];
    expect(rendererChildren).toHaveLength(2);
    expect(rendererChildren[0]).toMatchObject({
      kind: 'dir',
      path: 'src/renderer/features',
      label: 'features',
      fileCount: 3,
      hasConflict: false,
    });
    expect(rendererChildren[1]).toMatchObject({
      kind: 'dir',
      path: 'src/renderer/styles',
      label: 'styles',
      fileCount: 1,
      hasConflict: true,
    });

    // right-side 下仅有唯一子目录 git -> 压缩为 right-side/git
    const featuresChildren = rendererChildren[0]!.kind === 'dir' ? rendererChildren[0]!.children : [];
    expect(featuresChildren[0]).toMatchObject({
      kind: 'dir',
      path: 'src/renderer/features/right-side/git',
      label: 'right-side/git',
      fileCount: 1,
    });
    expect(featuresChildren[1]).toMatchObject({
      kind: 'dir',
      path: 'src/renderer/features/sidebar',
      label: 'sidebar',
      fileCount: 2,
    });

    // 树顺序与祖先定位准确
    expect(collectGitChangeTreeFiles(tree).map((f) => f.path)).toEqual([
      'src/renderer/features/right-side/git/RightGitPane.tsx',
      'src/renderer/features/sidebar/ProjectTree.tsx',
      'src/renderer/features/sidebar/SidebarPanel.tsx',
      'src/renderer/styles/globals.css',
      'README.md',
    ]);
    expect(findGitTreeAncestorDirPaths(tree, 'unstaged::src/renderer/features/sidebar/ProjectTree.tsx')).toEqual([
      'src/renderer',
      'src/renderer/features',
      'src/renderer/features/sidebar',
    ]);

    // 折叠 src/renderer/features 后其下文件不再展开
    const flat = flattenGitChangeTree(tree, (p) => p === 'src/renderer/features');
    expect(flat.map((e) => (e.kind === 'dir' ? `D:${e.depth}:${e.label}${e.isCollapsed ? '(c)' : ''}` : `F:${e.depth}:${e.name}`))).toEqual([
      'D:0:src/renderer',
      'D:1:features(c)',
      'D:1:styles',
      'F:2:globals.css',
      'F:0:README.md',
    ]);
  });

  it('flattenSingleRepoGitList / flattenMultiMountGitList：冲突置顶平铺、变更按树拍平并支持单目录折叠', () => {
    const files: EnrichedGitFile[] = [
      makeFile('src/app/conflict.ts', 'UU'),
      makeFile('src/features/git/a.ts', 'M'),
      makeFile('src/features/git/b.ts', 'A'),
    ];
    const dirKey = makeGitTreeDirCollapseKey('repo-1', 'changes', 'src/features/git');

    const expanded = flattenSingleRepoGitList({
      files,
      rowHeight: 28,
      viewMode: 'tree',
      scopeId: 'repo-1',
    });
    expect(expanded.items.map((it) => `${it.kind}:${it.groupId}:${it.kind === 'dir-row' ? it.label : it.kind === 'file-row' ? `${it.depth}:${it.file.path}` : it.title}`)).toEqual([
      'group-header:conflicts:合并冲突',
      'file-row:conflicts:0:src/app/conflict.ts',
      'group-header:changes:变更',
      'dir-row:changes:src/features/git',
      'file-row:changes:1:src/features/git/a.ts',
      'file-row:changes:1:src/features/git/b.ts',
    ]);

    const collapsed = flattenSingleRepoGitList({
      files,
      rowHeight: 28,
      viewMode: 'tree',
      collapsedDirKeys: new Set([dirKey]),
      scopeId: 'repo-1',
    });
    expect(collapsed.items.filter((it) => it.kind === 'file-row')).toHaveLength(1);
    const dirRow = collapsed.items.find((it) => it.kind === 'dir-row');
    expect(dirRow).toMatchObject({ isCollapsed: true, fileCount: 2, hasConflict: false });

    const multi = flattenMultiMountGitList({
      entries: [
        {
          mount: { mountId: 'm1', root: '/repo/a', label: 'RepoA', isMissing: false },
          status: { isGitRepo: true, branch: 'main', ahead: 0, behind: 0, changes: [], unpushedCommits: [] } as never,
          allFiles: files.slice(1),
          visible: files.slice(1),
        },
      ],
      collapsedMountIds: new Set(),
      rowHeight: 28,
      viewMode: 'tree',
    });
    expect(multi.items.map((it) => it.kind)).toEqual(['repo-header', 'dir-row', 'file-row', 'file-row']);
  });

  it('GitChangeDirRow 展开态右侧极简、折叠态显示文件数与冲突点；GitChangeRow 按层级绘制缩进线', () => {
    const expandedHtml = renderToStaticMarkup(
      <GitChangeDirRow
        path="src/renderer/features/sidebar"
        label="src/renderer/features/sidebar"
        depth={1}
        isCollapsed={false}
        fileCount={3}
        hasConflict={true}
        rowHeight={28}
        onToggle={() => {}}
      />,
    );
    expect(expandedHtml).toContain('data-slot="git-dir-row"');
    expect(expandedHtml).toContain('data-slot="git-tree-indent-guide"');
    expect(expandedHtml).not.toContain('data-slot="git-dir-right-rail"');
    expect(expandedHtml).not.toContain('data-slot="git-dir-collapsed-count"');

    const collapsedHtml = renderToStaticMarkup(
      <GitChangeDirRow
        path="src/renderer/features/sidebar"
        label="src/renderer/features/sidebar"
        depth={0}
        isCollapsed={true}
        fileCount={3}
        hasConflict={true}
        rowHeight={28}
        onToggle={() => {}}
      />,
    );
    expect(collapsedHtml).toContain('data-slot="git-dir-right-rail"');
    expect(collapsedHtml).toContain('data-slot="git-dir-conflict-dot"');
    expect(collapsedHtml).toContain('data-slot="git-dir-collapsed-count"');
    expect(collapsedHtml).toContain('>3<');

    const indentedFileHtml = renderToStaticMarkup(
      <GitChangeRow
        file={makeFile('src/features/a/index.ts')}
        active={false}
        depth={2}
        rowHeight={28}
        onSelect={() => {}}
      />,
    );
    expect((indentedFileHtml.match(/data-slot="git-tree-indent-guide"/g) ?? []).length).toBe(2);
  });

  it('RightGitPane 默认以文件树模式渲染并提供顶部切换按钮，切回列表模式时为同名文件展示父目录消歧', () => {
    const root = '/repo/verdor';
    useProjectStore.setState({
      projectsById: {
        p1: {
          projectId: 'p1',
          displayName: 'Verdor',
          mounts: [{ mountId: 'm1', originRootPath: root, activeTargetPath: root, mountAlias: 'Verdor', status: 'active' }],
        } as never,
      },
    });
    useSessionStore.setState({
      activeSessionId: 's1',
      view: {
        ...useSessionStore.getState().view,
        session: { sessionId: 's1', projectId: 'p1', effectiveCwd: root, workspaceRoot: root } as never,
      },
    });
    useWorkspaceStore.setState({
      gitStatusRoot: root,
      gitStatusByRoot: {
        [root]: {
          isGitRepo: true,
          branch: 'master',
          ahead: 0,
          behind: 0,
          changes: [
            { path: 'src/a/index.ts', status: ' M', additions: 3, deletions: 1 },
            { path: 'src/b/index.ts', status: ' M', additions: 4, deletions: 2 },
          ],
          unpushedCommits: [],
        } as never,
      },
    });

    const pane = useUiStore.getState().panes[0]!;
    // 1. 默认为文件树模式：渲染切换按钮（data-view-mode="tree"）与目录行
    expect(useUiStore.getState().gitChangesViewMode).toBe('tree');
    const treeHtml = renderToStaticMarkup(<RightGitPane paneIdx={0} pane={pane} />);
    expect(treeHtml).toContain('data-slot="git-view-mode-toggle-btn"');
    expect(treeHtml).toContain('data-view-mode="tree"');
    expect(treeHtml).toContain('data-slot="git-dir-row"');
    expect(treeHtml).not.toContain('data-slot="git-file-dir-hint"');

    // 2. 切换为列表模式：无目录行，且两个同名 index.ts 显示轻量父目录消歧提示
    useUiStore.getState().setGitChangesViewMode('list');
    const listHtml = renderToStaticMarkup(<RightGitPane paneIdx={0} pane={pane} />);
    expect(listHtml).toContain('data-view-mode="list"');
    expect(listHtml).not.toContain('data-slot="git-dir-row"');
    expect(listHtml).toContain('data-slot="git-file-dir-hint"');
    expect(listHtml).toContain('src/a');
    expect(listHtml).toContain('src/b');
  });
});
