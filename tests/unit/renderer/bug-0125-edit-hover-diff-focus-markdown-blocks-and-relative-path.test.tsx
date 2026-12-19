import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ToolCallTimelineItem } from '@/entities/timeline/index';
import {
  FileHoverCard,
  FileSnippetCache,
  buildFocusedDiffHunks,
  computeMarkdownDiffBlocks,
  extractEditChangeSetFromToolCall,
} from '@/features/link-preview';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

function makeEditTool(input: Record<string, unknown>, output = ''): ToolCallTimelineItem {
  return {
    id: 'tool-edit-1',
    turnId: 'turn-1',
    toolCallId: 'call-edit-1',
    kind: 'tool_call',
    toolName: 'edit_file',
    status: 'completed',
    inputJson: JSON.stringify(input),
    output,
    isError: false,
    timestampUnixMs: 1_700_000_000_000,
    activity: {
      verb: 'edit',
      verbLabel: { active: '正在编辑', done: '已编辑' },
      target: String(input.Path ?? input.file_path ?? 'src/demo.ts'),
    },
  };
}

describe('BUG 0125: 编辑文件 Diff 相对路径定位、悬浮聚焦 Diff、Markdown Diff Block 与多处跳转', () => {
  beforeEach(() => {
    useUiStore.setState((prev) => ({
      ...prev,
      rightOpen: false,
      inspectorOpen: false,
      panes: [
        { ...prev.panes[0], activeTab: 'files', openTabs: ['files'], sheetOpen: false, selectedItemPath: null },
        prev.panes[1],
      ],
    }));
    useWorkspaceStore.setState({
      workspaceRoot: '/tmp/repo-a',
      gitTargetRoot: null,
      selectedFilePath: null,
      selectedDiffStaged: false,
      gitSubView: 'changes',
      diffFilter: 'all',
    });
    useProjectStore.setState({
      projectsById: {
        'proj-1': {
          projectId: 'proj-1',
          name: 'MultiRepo',
          mounts: [
            {
              mountId: 'mount-a',
              projectId: 'proj-1',
              mountAlias: 'RepoA',
              originRootPath: '/tmp/repo-a',
              activeTargetPath: '/tmp/repo-a',
              status: 'active',
            },
            {
              mountId: 'mount-b',
              projectId: 'proj-1',
              mountAlias: 'RepoB',
              originRootPath: '/tmp/repo-b',
              activeTargetPath: '/tmp/repo-b',
              status: 'active',
            },
          ],
        } as never,
      },
      activeMountIdBySession: { 'sess-1': 'mount-a' },
    });
    useSessionStore.setState((prev) => ({
      ...prev,
      view: {
        ...prev.view,
        session: {
          sessionId: 'sess-1',
          projectId: 'proj-1',
          workspaceRoot: '/tmp/repo-a',
        } as never,
      },
    }));
  });

  afterEach(() => {
    useProjectStore.setState({ projectsById: {}, activeMountIdBySession: {} });
  });

  it('openRightSideForDiff 应把绝对路径与挂载别名路径解析为相对路径并切换至目标仓库挂载', () => {
    useWorkspaceStore.setState({ gitTargetRoot: '/tmp/other-worktree' });

    useWorkspaceStore.getState().openRightSideForDiff('/tmp/repo-b/src/editor/view.ts', 0);

    const ws = useWorkspaceStore.getState();
    const ui = useUiStore.getState();
    const activeMountId = useProjectStore.getState().activeMountIdBySession['sess-1'];

    expect(ws.selectedFilePath).toBe('src/editor/view.ts');
    expect(ui.panes[0].selectedItemPath).toBe('src/editor/view.ts');
    expect(ws.gitTargetRoot).toBeNull();
    expect(activeMountId).toBe('mount-b');
    expect(ui.panes[0].activeTab).toBe('git');

    // 挂载别名路径同样解析为纯相对路径
    useProjectStore.setState({ activeMountIdBySession: { 'sess-1': 'mount-a' } });
    useWorkspaceStore.getState().openRightSideForDiff('RepoB/src/editor/panel.ts', 0);
    expect(useWorkspaceStore.getState().selectedFilePath).toBe('src/editor/panel.ts');
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe('src/editor/panel.ts');
    expect(useProjectStore.getState().activeMountIdBySession['sess-1']).toBe('mount-b');
  });

  it('openRightSideForDiff 在 Sheet 模式下应弹出 Git Diff Sheet，在宽屏内嵌模式下保持双栏定位', () => {
    // 1. Sheet 模式（rightBaseWidth < 640）：点击编辑文件必须弹出覆盖式 Sheet
    useUiStore.setState((prev) => ({
      ...prev,
      rightOpen: true,
      rightBaseWidth: 380,
      panes: [
        { ...prev.panes[0], activeTab: 'git', openTabs: ['git'], sheetOpen: false, selectedItemPath: null },
        prev.panes[1],
      ],
    }));

    useWorkspaceStore.getState().openRightSideForDiff('/tmp/repo-a/src/demo.ts', 0);

    expect(useUiStore.getState().panes[0].activeTab).toBe('git');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe('src/demo.ts');
    expect(useWorkspaceStore.getState().selectedFilePath).toBe('src/demo.ts');

    // 2. 非 Sheet 模式（宽屏内嵌直显 rightBaseWidth >= 640）：保持 sheetOpen=false 并定位目标 Diff
    useUiStore.setState((prev) => ({
      ...prev,
      rightOpen: true,
      rightBaseWidth: 720,
      panes: [
        { ...prev.panes[0], activeTab: 'git', openTabs: ['git'], sheetOpen: false, selectedItemPath: null },
        prev.panes[1],
      ],
    }));

    useWorkspaceStore.getState().openRightSideForDiff('/tmp/repo-a/src/other.ts', 0);

    expect(useUiStore.getState().panes[0].activeTab).toBe('git');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe('src/other.ts');
    expect(useWorkspaceStore.getState().selectedFilePath).toBe('src/other.ts');
  });

  it('openRightSideForDiff 遇到仓库外绝对路径时应回退右侧文件预览，不写入绝对路径到 Git 列表', () => {
    useWorkspaceStore.getState().openRightSideForDiff('/tmp/external/notes.md', 0);

    const ui = useUiStore.getState();
    expect(ui.panes[0].activeTab).toBe('files');
  });

  it('extractEditChangeSetFromToolCall 与 buildFocusedDiffHunks 应支持多处结构化 Edits 并定位精确行号', () => {
    const fileLines = Array.from({ length: 24 }, (_, i) => `const line${i + 1} = ${i + 1};`);
    fileLines[3] = 'const line4 = 400;';
    fileLines[18] = 'const line19 = 1900;';
    const currentFileContent = fileLines.join('\n');

    const tool = makeEditTool({
      Path: '/tmp/repo-a/src/demo.ts',
      Edits: [
        { Target: 'const line19 = 19;', Replacement: 'const line19 = 1900;' },
        { Target: 'const line4 = 4;', Replacement: 'const line4 = 400;' },
      ],
    });

    const changeSet = extractEditChangeSetFromToolCall(tool);
    expect(changeSet?.kind).toBe('replacements');
    expect(changeSet?.replacements).toHaveLength(2);

    const hunks = buildFocusedDiffHunks({
      filePath: 'src/demo.ts',
      editChangeSet: changeSet,
      currentFileContent,
    });

    expect(hunks).toHaveLength(2);
    // 按行号升序重排，保证「下一处」从上往下顺跳
    expect(hunks[0]!.changeStartLine).toBe(4);
    expect(hunks[1]!.changeStartLine).toBe(19);
    expect(hunks[0]!.patchText).toContain('-const line4 = 4;');
    expect(hunks[0]!.patchText).toContain('+const line4 = 400;');
    expect(hunks[1]!.patchText).toContain('-const line19 = 19;');
    expect(hunks[1]!.patchText).toContain('+const line19 = 1900;');
  });

  it('computeMarkdownDiffBlocks 应精准识别修改块、新增块与纯删除锚点并忽略未改动远端段落', () => {
    const paragraphs: string[] = ['# 文档标题'];
    for (let i = 1; i <= 18; i += 1) {
      if (i === 2) {
        paragraphs.push('第二段已更新为全新说明内容。');
      } else if (i === 16) {
        paragraphs.push('第十六段保留内容。');
        paragraphs.push('这是新追加的独立段落块。');
      } else {
        paragraphs.push(`第 ${i} 段保持不变的普通文字。`);
      }
    }
    const markdownContent = paragraphs.join('\n\n');

    const changeSet = extractEditChangeSetFromToolCall(
      makeEditTool({
        Path: '/tmp/repo-a/docs/guide.md',
        Edits: [
          {
            Target: '第 2 段旧文字。',
            Replacement: '第二段已更新为全新说明内容。',
          },
          {
            Target: '第十六段保留内容。',
            Replacement: '第十六段保留内容。\n\n这是新追加的独立段落块。',
          },
        ],
      }),
    );

    const hunks = buildFocusedDiffHunks({
      filePath: 'docs/guide.md',
      editChangeSet: changeSet,
      currentFileContent: markdownContent,
    });
    const plan = computeMarkdownDiffBlocks({
      markdownContent,
      hunks,
      editChangeSet: changeSet,
    });

    expect(plan.stops).toHaveLength(2);
    expect(plan.stops[0]!.status).toBe('modified');
    expect(plan.stops[1]!.status).toBe('added');
    expect(plan.items.some((item) => item.kind === 'omitted')).toBe(true);
    expect(
      plan.items.some(
        (item) =>
          item.kind === 'block' &&
          item.status === 'modified' &&
          item.block.raw.includes('第二段已更新为全新说明内容'),
      ),
    ).toBe(true);
    expect(
      plan.items.some(
        (item) =>
          item.kind === 'block' &&
          item.status === 'added' &&
          item.block.raw.includes('这是新追加的独立段落块'),
      ),
    ).toBe(true);
  });

  it('FileHoverCard 在代码多处编辑与 Markdown 编辑下分别聚焦 Diff Hunk / 渲染 Diff Block 并呈现 1 / N 跳转按钮', () => {
    const codeChangeSet = extractEditChangeSetFromToolCall(
      makeEditTool({
        Path: 'src/app.ts',
        Edits: [
          { Target: 'const a = 1;', Replacement: 'const a = 2;', StartLine: 10 },
          { Target: 'const b = 3;', Replacement: 'const b = 4;', StartLine: 40 },
        ],
      }),
    );

    const codeHtml = renderToStaticMarkup(
      <FileHoverCard
        target={{ filePath: 'src/app.ts' }}
        editChangeSet={codeChangeSet}
        workspaceRoot="/tmp/repo-a"
      />,
    );

    expect(codeHtml).toContain('data-mode="diff"');
    expect(codeHtml).toContain('data-slot="file-hover-diff-hunk"');
    expect(codeHtml).toContain('data-slot="file-hover-diff-hunk-stats"');
    expect(codeHtml).toContain('data-slot="file-hover-diff-prev"');
    expect(codeHtml).toContain('data-slot="file-hover-diff-next"');
    expect(codeHtml).toContain('1 / 2');
    // 单页直出当前变更块，不再套绿框外盒与重复子顶栏
    expect(codeHtml.match(/data-slot="file-hover-diff-hunk"/g)?.length).toBe(1);
    expect(codeHtml).not.toContain('border-primary/45');
    expect(codeHtml).not.toContain('bg-primary/10');
    expect(codeHtml).not.toContain('变更 1 ·');

    // Markdown 编辑态缓存全文，默认进入 markdown-diff 渲染变更模式
    const mdContent = [
      '# 标题',
      '第一段修订后的文案。',
      '中间普通段落。',
      '尾部修订后的总结。',
    ].join('\n\n');
    const cache = new FileSnippetCache();
    cache.set('/tmp/repo-a\ndocs/readme.md', {
      filePath: 'docs/readme.md',
      content: mdContent,
      language: 'markdown',
      sourceKind: 'custom',
    });

    const mdChangeSet = extractEditChangeSetFromToolCall(
      makeEditTool({
        Path: 'docs/readme.md',
        Edits: [
          { Target: '第一段旧文案。', Replacement: '第一段修订后的文案。' },
          { Target: '尾部旧总结。', Replacement: '尾部修订后的总结。' },
        ],
      }),
    );

    const mdHtml = renderToStaticMarkup(
      <FileHoverCard
        target={{ filePath: 'docs/readme.md' }}
        editChangeSet={mdChangeSet}
        workspaceRoot="/tmp/repo-a"
        cache={cache}
      />,
    );

    expect(mdHtml).toContain('data-mode="markdown-diff"');
    expect(mdHtml).toContain('data-slot="file-hover-md-diff-mode"');
    expect(mdHtml).toContain('data-slot="file-hover-md-diff-block"');
    expect(mdHtml).toContain('data-diff-status="modified"');
    expect(mdHtml).toContain('data-slot="file-hover-diff-prev"');
    expect(mdHtml).toContain('data-slot="file-hover-diff-next"');
    expect(mdHtml).toContain('1 / 2');
    // 贴边通栏零圆角、模拟真实代码 Diff 行带样式，无独立圆角黄/绿外包框
    expect(mdHtml).toContain('border-l-[3px] border-[var(--diff-add-fg)] bg-[var(--diff-add-bg)]');
    expect(mdHtml).not.toContain('ring-amber');
    expect(mdHtml).not.toContain('ring-primary');
    expect(mdHtml).not.toContain('bg-amber/10');
    expect(mdHtml).not.toMatch(/data-slot="file-hover-md-diff-block"[^>]*rounded-md/);
  });
});
