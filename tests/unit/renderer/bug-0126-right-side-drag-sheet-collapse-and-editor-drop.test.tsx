import { afterEach, describe, expect, it } from 'vitest';
import {
  buildFileLabelDragDescriptor,
  computeRelativeOrAbsoluteDropPath,
  extractMarkdownDocumentTitle,
  hasActiveDropZoneOfKind,
  isFileOrFolderDragPayload,
  lookupCachedMarkdownContentForDrop,
  registerLabelDropZone,
  resetLabelDragManagerForTests,
  resolveEditorDropText,
  shouldAutoCollapseOverlaySheetOnDrag,
  type ActiveLabelDragSession,
} from '@/components/label-drag';
import { useWorkspaceStore, workspaceCacheKey } from '@/stores/workspace.store';

function makeSession(
  overrides: Partial<ActiveLabelDragSession> & {
    readonly payload?: ActiveLabelDragSession['source']['chipPayload'];
  } = {},
): ActiveLabelDragSession {
  const descriptor = buildFileLabelDragDescriptor({
    sourceId: 'file-tree:0:src/app.ts',
    filePath: 'src/app.ts',
    workspaceRoot: '/tmp/repo-a',
  });
  return {
    sessionId: 1,
    phase: 'dragging',
    startedAtMs: 100,
    pointer: { x: 400, y: 300 },
    hoveredZoneId: null,
    source: {
      ...descriptor,
      id: descriptor.sourceId,
      chipPayload: overrides.payload ?? descriptor.chipPayload,
      sourceRect: { left: 900, top: 200, width: 160, height: 24 },
      pointerStart: { x: 940, y: 212 },
      grabOffset: { x: 40, y: 12 },
    },
    ...overrides,
  };
}

describe('BUG 0126: 统一物理标签拖拽工厂、Sheet 自动收起联动与编辑器智能路径/Markdown 构建', () => {
  afterEach(() => {
    resetLabelDragManagerForTests();
    useWorkspaceStore.setState({ fileDrafts: {}, filePreviewCache: {} });
  });

  it('buildFileLabelDragDescriptor 应复用统一纸签外观并正确生成文件/图片/目录/外部/Git 多选载荷', () => {
    const img = buildFileLabelDragDescriptor({
      sourceId: 'tree-img',
      filePath: 'assets/hero.png',
      workspaceRoot: '/tmp/repo-a',
      mountAlias: 'Docs',
    });
    expect(img.presentation.leadingIcon).toBe('image');
    expect(img.presentation.trailing).toBeNull();
    expect(img.chipPayload.mountAlias).toBe('Docs');
    expect(img.chipPayload.targetKey).toBe('img:Docs/assets/hero.png');
    expect(img.chipPayload.workspaceRoot).toBe('/tmp/repo-a');

    const folder = buildFileLabelDragDescriptor({
      sourceId: 'tree-dir',
      filePath: 'src/features',
      workspaceRoot: '/tmp/repo-a',
      isDir: true,
    });
    expect(folder.presentation.tone).toBe('folder');
    expect(folder.chipPayload.targetKey).toBe('folder:src/features');
    expect(folder.chipPayload.isDir).toBe(true);

    const gitBatch = buildFileLabelDragDescriptor({
      sourceId: 'git-multi',
      filePath: 'src/a.ts',
      workspaceRoot: '/tmp/repo-a',
      isDiff: true,
      gitBatch: { root: '/tmp/repo-a', paths: ['src/a.ts', 'src/b.ts', 'src/c.ts'] },
    });
    expect(gitBatch.presentation.displayName).toBe('3 个文件');
    expect(gitBatch.presentation.kind).toBe('diff');
    expect(gitBatch.chipPayload.gitBatch?.paths).toHaveLength(3);

    const ext = buildFileLabelDragDescriptor({
      sourceId: 'ext-1',
      filePath: '/Users/demo/notes.md',
      isExternal: true,
    });
    expect(ext.presentation.displayName).toBe('notes.md');
    expect(ext.chipPayload.isExternal).toBe(true);
    expect(ext.chipPayload.filePath).toBe('/Users/demo/notes.md');
  });

  it('shouldAutoCollapseOverlaySheetOnDrag 应在非编辑器 Sheet 立即收起，在编辑态仅拖离编辑器朝主对话区时收起', () => {
    const sheetRect = { left: 320, top: 48, width: 960, height: 760 };

    // 1. 非编辑器 Sheet（如 Diff / 图片 / 只读预览）：非 Git 列表内部拖拽时立即收起
    expect(
      shouldAutoCollapseOverlaySheetOnDrag({
        isOverlaySheet: true,
        dragSession: makeSession({ pointer: { x: 800, y: 300 } }),
        hasActiveEditorDropZone: false,
        isHoveredOnEditorZone: false,
        sheetRect,
      }),
    ).toBe(true);

    // 2. Git 列表在最右侧 280px 栏内部拖动（准备拖去暂存/未暂存）：暂不收起；向左滑出右栏立即收起露底对话框
    const gitPayload = buildFileLabelDragDescriptor({
      sourceId: 'git-1',
      filePath: 'src/a.ts',
      workspaceRoot: '/tmp/repo-a',
      isDiff: true,
      gitBatch: { root: '/tmp/repo-a', paths: ['src/a.ts'] },
    }).chipPayload;
    expect(
      shouldAutoCollapseOverlaySheetOnDrag({
        isOverlaySheet: true,
        dragSession: makeSession({ payload: gitPayload, pointer: { x: 1120, y: 300 } }),
        hasActiveEditorDropZone: false,
        isHoveredOnEditorZone: false,
        sheetRect,
      }),
    ).toBe(false);
    expect(
      shouldAutoCollapseOverlaySheetOnDrag({
        isOverlaySheet: true,
        dragSession: makeSession({ payload: gitPayload, pointer: { x: 920, y: 300 } }),
        hasActiveEditorDropZone: false,
        isHoveredOnEditorZone: false,
        sheetRect,
      }),
    ).toBe(true);

    // 3. 覆盖式 Sheet 正在展示可编辑的代码/Markdown 编辑器：悬停编辑器或在 Sheet 内保持展开
    expect(
      shouldAutoCollapseOverlaySheetOnDrag({
        isOverlaySheet: true,
        dragSession: makeSession({ pointer: { x: 640, y: 360 } }),
        hasActiveEditorDropZone: true,
        isHoveredOnEditorZone: true,
        sheetRect,
      }),
    ).toBe(false);

    // 向左滑出 Sheet 左缘（朝主对话区）或向下滑出底缘（朝底部输入舱）：自动收起 Sheet
    expect(
      shouldAutoCollapseOverlaySheetOnDrag({
        isOverlaySheet: true,
        dragSession: makeSession({ pointer: { x: 330, y: 360 } }),
        hasActiveEditorDropZone: true,
        isHoveredOnEditorZone: false,
        sheetRect,
      }),
    ).toBe(true);
    expect(
      shouldAutoCollapseOverlaySheetOnDrag({
        isOverlaySheet: true,
        dragSession: makeSession({ pointer: { x: 640, y: 800 } }),
        hasActiveEditorDropZone: true,
        isHoveredOnEditorZone: false,
        sheetRect,
      }),
    ).toBe(true);
  });

  it('computeRelativeOrAbsoluteDropPath 应按同仓相对路径与跨仓/外部绝对路径规则精确计算', () => {
    expect(
      computeRelativeOrAbsoluteDropPath({
        sourceFilePath: 'src/utils/format.ts',
        sourceWorkspaceRoot: '/repo/app',
        targetFilePath: 'src/utils/index.ts',
        targetWorkspaceRoot: '/repo/app',
      }),
    ).toBe('./format.ts');

    expect(
      computeRelativeOrAbsoluteDropPath({
        sourceFilePath: 'assets/banner.png',
        sourceWorkspaceRoot: '/repo/app',
        targetFilePath: 'docs/guide/intro.md',
        targetWorkspaceRoot: '/repo/app',
      }),
    ).toBe('../../assets/banner.png');

    // 跨仓库挂载 -> 绝对路径
    expect(
      computeRelativeOrAbsoluteDropPath({
        sourceFilePath: 'internal/daemon/server.go',
        sourceWorkspaceRoot: '/repo/VerdorDaemon',
        targetFilePath: 'docs/arch.md',
        targetWorkspaceRoot: '/repo/VerdorDocument',
      }),
    ).toBe('/repo/VerdorDaemon/internal/daemon/server.go');

    // 仓库外外部文件 -> 绝对路径
    expect(
      computeRelativeOrAbsoluteDropPath({
        sourceFilePath: '/Users/demo/Desktop/spec.pdf',
        sourceIsExternal: true,
        targetFilePath: 'docs/arch.md',
        targetWorkspaceRoot: '/repo/VerdorDocument',
      }),
    ).toBe('/Users/demo/Desktop/spec.pdf');
  });

  it('resolveEditorDropText 应在代码编辑器插入纯路径，在 Markdown 编辑器按图片/文档标题/普通文件构建链接', () => {
    const imgPayload = buildFileLabelDragDescriptor({
      sourceId: 'img-1',
      filePath: 'assets/flow chart.png',
      workspaceRoot: '/repo/docs',
    }).chipPayload;

    // 代码编辑器：纯相对路径
    expect(
      resolveEditorDropText({
        payload: imgPayload,
        targetFilePath: 'src/App.tsx',
        targetWorkspaceRoot: '/repo/docs',
      }),
    ).toBe('../assets/flow chart.png');

    // Markdown 编辑器：图片语法（含空格路径自动尖括号包裹）
    expect(
      resolveEditorDropText({
        payload: imgPayload,
        targetFilePath: 'guide/overview.md',
        targetWorkspaceRoot: '/repo/docs',
      }),
    ).toBe('![flow chart](<../assets/flow chart.png>)');

    // Markdown 编辑器拖入另一篇 Markdown：优先提取 Frontmatter title 或一级标题
    const mdPayload = buildFileLabelDragDescriptor({
      sourceId: 'md-1',
      filePath: 'engineering/design/0015-hover.md',
      workspaceRoot: '/repo/docs',
    }).chipPayload;
    expect(extractMarkdownDocumentTitle('---\ntitle: 悬浮预览设计\n---\n\n# 忽略')).toBe('悬浮预览设计');
    expect(
      resolveEditorDropText({
        payload: mdPayload,
        targetFilePath: 'engineering/README.md',
        targetWorkspaceRoot: '/repo/docs',
        sourceMarkdownContent: '# 链接悬浮预览与三段式标签设计\n\n正文内容。',
      }),
    ).toBe('[链接悬浮预览与三段式标签设计](./design/0015-hover.md)');

    // 无标题 Markdown 回退为去后缀文件名
    expect(
      resolveEditorDropText({
        payload: mdPayload,
        targetFilePath: 'engineering/README.md',
        targetWorkspaceRoot: '/repo/docs',
        sourceMarkdownContent: '一段没有标题的纯正文。',
      }),
    ).toBe('[0015-hover](./design/0015-hover.md)');

    // Markdown 编辑器拖入跨仓源码文件：绝对路径 + 普通链接
    const crossCodePayload = buildFileLabelDragDescriptor({
      sourceId: 'code-1',
      filePath: 'src/main.ts',
      workspaceRoot: '/repo/desktop',
    }).chipPayload;
    expect(
      resolveEditorDropText({
        payload: crossCodePayload,
        targetFilePath: 'README.md',
        targetWorkspaceRoot: '/repo/docs',
      }),
    ).toBe('[main.ts](/repo/desktop/src/main.ts)');
  });

  it('lookupCachedMarkdownContentForDrop 应优先从草稿与预览缓存同步读取标题正文，且投放区按 kind/accepts 精确生效', () => {
    const key = workspaceCacheKey('/repo/docs', 'notes/design.md');
    useWorkspaceStore.setState({
      filePreviewCache: {
        [key]: {
          textContent: '# 预览缓存标题\n\n内容',
          truncated: false,
          isBinary: false,
          sizeBytes: 32,
          mimeType: 'text/markdown',
          loadedAt: Date.now(),
        } as never,
      },
    });
    const payload = buildFileLabelDragDescriptor({
      sourceId: 'md-cache',
      filePath: 'notes/design.md',
      workspaceRoot: '/repo/docs',
    }).chipPayload;
    expect(lookupCachedMarkdownContentForDrop(payload)).toContain('# 预览缓存标题');

    // 草稿优先覆盖预览缓存
    useWorkspaceStore.setState({
      fileDrafts: {
        [key]: {
          draftContent: '# 最新未保存标题\n\n内容',
        } as never,
      },
    });
    expect(lookupCachedMarkdownContentForDrop(payload)).toContain('# 最新未保存标题');

    // 校验 hasActiveDropZoneOfKind 与 isFileOrFolderDragPayload 准入过滤
    const fakeEl = {
      isConnected: true,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 500, height: 400 }),
    } as unknown as HTMLElement;
    const unregister = registerLabelDropZone({
      id: 'editor-drop-zone-test',
      kind: 'editor',
      priority: 20,
      getElement: () => fakeEl,
      accepts: isFileOrFolderDragPayload,
      onDrop: () => true,
    });
    expect(hasActiveDropZoneOfKind('editor', payload)).toBe(true);
    expect(hasActiveDropZoneOfKind('editor', { targetKey: 'session:s1', displayName: '会话' })).toBe(false);
    unregister();
    expect(hasActiveDropZoneOfKind('editor', payload)).toBe(false);
  });
});
