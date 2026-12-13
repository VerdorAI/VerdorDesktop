import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Node SSR 环境下代理 zustand.create，令 renderToStaticMarkup 实时读取最新 store.getState()
vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import type { VerdorClient } from '@shared/contracts/desktop-api';
import { ParagraphGutter } from '@/components/markdown-editor/ParagraphGutter';
import { ReadonlyParagraphGutter } from '@/components/markdown-editor/ReadonlyParagraphGutter';
import { ReviewDraftPopover } from '@/components/markdown-editor/ReviewDraftPopover';
import { parseMarkdownToEditorDoc } from '@/components/markdown-editor/serializer';
import { buildUnifiedTextDiff } from '@/features/right-side/files/MarkdownConflictDiffDialog';
import { FilePreviewSheet } from '@/features/right-side/files/FilePreviewSheet';
import { jumpToPendingReviewComment, PendingReview } from '@/features/right-side/git/PendingReview';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useUiStore } from '@/stores/ui.store';
import {
  EXTERNAL_WORKSPACE_ROOT,
  useWorkspaceStore,
  workspaceCacheKey,
  type PendingReviewComment,
} from '@/stores/workspace.store';

describe('Markdown WYSIWYG editing, conflict diff, readonly gutter & cross-pane review (plan/0056)', () => {
  const ROOT = '/repo/demo';
  const PATH = 'docs/guide.md';
  const SAMPLE_MD = '# 标题一\n\n第一段正文内容。\n\n第二段需要审阅的内容。\n';

  let writeMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    useWorkspaceStore.getState().reset();
    useUiStore.getState().reset();
    writeMock = vi.fn().mockResolvedValue({
      totalBytes: 42,
      sha256: 'sha-saved-2',
      modTimeUnixMs: Date.now(),
      conflict: false,
      latestTextContent: '',
      latestSha256: '',
    });
    setVerdorClientForTests({
      writeWorkspaceFile: writeMock,
    } as unknown as VerdorClient);
  });

  afterEach(() => {
    setVerdorClientForTests(null);
    vi.restoreAllMocks();
  });

  function seedPreview(
    root: string,
    path: string,
    content: string,
    sha256 = 'sha-initial-1',
    opts: { truncated?: boolean; loadedFromStart?: boolean } = {},
  ) {
    const key = workspaceCacheKey(root, path);
    useWorkspaceStore.setState((state) => ({
      filePreviewCache: {
        ...state.filePreviewCache,
        [key]: {
          path,
          textContent: content,
          binaryData: new Uint8Array(),
          truncated: Boolean(opts.truncated),
          isBinary: false,
          detectedMime: 'text/markdown',
          totalBytes: content.length,
          sha256,
          requestedImage: false,
          fetchedUnixMs: Date.now(),
          loadedFromStart: opts.loadedFromStart ?? true,
        },
      },
    }));
  }

  it('T13: 冲突横幅与独立 Unified Diff 对比不依赖 Git fileDiffCache', () => {
    seedPreview(ROOT, PATH, SAMPLE_MD);
    useWorkspaceStore.getState().syncMarkdownDraftBaseline(ROOT, PATH, SAMPLE_MD, 'sha-initial-1');
    useWorkspaceStore
      .getState()
      .updateMarkdownDraft(ROOT, PATH, '# 标题一\n\n本地修改稿。\n', 'sha-initial-1', SAMPLE_MD);
    useWorkspaceStore
      .getState()
      .markMarkdownDraftExternalConflict(ROOT, PATH, '# 标题一\n\n远端新版本。\n', 'sha-remote-9');

    const html = renderToStaticMarkup(
      <FilePreviewSheet
        root={ROOT}
        path={PATH}
        paneIdx={0}
        mode="render"
        hasDiff={false}
        staged={false}
        onQuote={() => {}}
      />,
    );

    expect(html).toContain('文件已被其他程序或助手修改');
    expect(html).toContain('查看差异');
    expect(html).toContain('加载最新版本');
    expect(html).toContain('保留我的修改');

    const diff = buildUnifiedTextDiff(PATH, '# 标题一\n\n远端新版本。\n', '# 标题一\n\n本地修改稿。\n');
    expect(diff).toContain('--- a/docs/guide.md (最新磁盘版本)');
    expect(diff).toContain('+++ b/docs/guide.md (本地草稿)');
    expect(diff).toContain('-远端新版本。');
    expect(diff).toContain('+本地修改稿。');
  });

  it('T12: 外部删除恢复态保留草稿并展示「重新写入保存」与「复制全部内容」', () => {
    seedPreview(ROOT, PATH, SAMPLE_MD);
    useWorkspaceStore.getState().syncMarkdownDraftBaseline(ROOT, PATH, SAMPLE_MD, 'sha-initial-1');
    useWorkspaceStore
      .getState()
      .updateMarkdownDraft(ROOT, PATH, '# 标题一\n\n重要本地草稿。\n', 'sha-initial-1', SAMPLE_MD);
    useWorkspaceStore.getState().markMarkdownDraftDeleted(ROOT, PATH);

    const html = renderToStaticMarkup(
      <FilePreviewSheet
        root={ROOT}
        path={PATH}
        paneIdx={0}
        mode="render"
        hasDiff={false}
        staged={false}
        onQuote={() => {}}
      />,
    );

    expect(html).toContain('文件已在磁盘移除');
    expect(html).toContain('重新写入保存');
    expect(html).toContain('复制全部内容');
  });

  it('T14 & T22: 渲染态与源码态共享同一份 markdownDrafts 且增删批注绝不触发写盘', () => {
    seedPreview(ROOT, PATH, SAMPLE_MD);
    const edited = '# 标题一\n\n源码与渲染共享草稿正文。\n';
    useWorkspaceStore.getState().syncMarkdownDraftBaseline(ROOT, PATH, SAMPLE_MD, 'sha-initial-1');
    useWorkspaceStore
      .getState()
      .updateMarkdownDraft(ROOT, PATH, edited, 'sha-initial-1', SAMPLE_MD);

    const sourceHtml = renderToStaticMarkup(
      <FilePreviewSheet
        root={ROOT}
        path={PATH}
        paneIdx={0}
        mode="source"
        hasDiff={false}
        staged={false}
        onQuote={() => {}}
      />,
    );
    expect(sourceHtml).toContain('源码与渲染共享草稿正文。');
    expect(sourceHtml).toContain('有未保存修改');

    useWorkspaceStore.getState().addPendingReviewComment({
      workspaceRoot: ROOT,
      filePath: PATH,
      startLine: 3,
      endLine: 3,
      comment: '段落批注不触发写盘',
      anchorKind: 'paragraph',
      startBlock: 2,
      endBlock: 2,
      quoteText: '源码与渲染共享草稿正文',
    });

    const comments = useWorkspaceStore.getState().pendingReviewComments;
    expect(comments).toHaveLength(1);
    const dockHtml = renderToStaticMarkup(
      <PendingReview
        comments={comments}
        onJump={() => {}}
        open
        setOpen={() => {}}
      />,
    );
    expect(dockHtml).toContain('docs/guide.md · §2');
    expect(dockHtml).toContain('「源码与渲染共享草稿正文」');
    expect(writeMock).not.toHaveBeenCalled();
  });

  it('T15 & T16: jumpToPendingReviewComment 支持 Markdown 段落批注与 Git 行级批注跨面板双向路由', async () => {
    const mdComment: PendingReviewComment = {
      id: 'md-1',
      workspaceRoot: ROOT,
      filePath: PATH,
      startLine: 5,
      endLine: 5,
      comment: '核对第二段表述',
      anchorKind: 'paragraph',
      startBlock: 3,
      endBlock: 3,
      blockTextHash: 'abcd1234',
      quoteText: '第二段',
    };

    await jumpToPendingReviewComment(mdComment, { preferredPaneIdx: 0, currentRoot: ROOT });

    const reveal = useWorkspaceStore.getState().revealMarkdownBlockRequest;
    expect(reveal).not.toBeNull();
    expect(reveal?.filePath).toBe(PATH);
    expect(reveal?.startBlock).toBe(3);
    expect(useUiStore.getState().panes[0].fsViewMode).toBe('render');

    // T16: 点击有 Git 变更的行级批注 -> 路由至 Git 面板
    useWorkspaceStore.setState((state) => ({
      gitStatusByRoot: {
        ...state.gitStatusByRoot,
        [ROOT]: {
          isGitRepo: true,
          branch: 'master',
          headCommit: 'abc',
          dirty: true,
          ahead: 0,
          behind: 0,
          changes: [
            {
              path: 'src/app.ts',
              status: ' M',
              staged: false,
              oldPath: '',
              additions: 2,
              deletions: 1,
              hasStats: true,
              isBinary: false,
              stagedAdditions: 0,
              stagedDeletions: 0,
              hasStagedStats: false,
              stagedIsBinary: false,
            },
          ],
        },
      },
    }));

    const gitComment: PendingReviewComment = {
      id: 'git-1',
      workspaceRoot: ROOT,
      filePath: 'src/app.ts',
      startLine: 12,
      endLine: 15,
      staged: false,
      comment: '检查空值分支',
    };

    let jumpedToGit = false;
    await jumpToPendingReviewComment(gitComment, {
      preferredPaneIdx: 0,
      currentRoot: ROOT,
      onGitJump: () => {
        jumpedToGit = true;
      },
    });
    expect(jumpedToGit).toBe(true);
  });

  it('T19 & T23: 外部只读与旧版 Daemon 降级渲染 ReadonlyParagraphGutter，隐藏保存按钮且保留段落轨道与批注', () => {
    const extPath = '/tmp/external-notes.md';
    seedPreview(EXTERNAL_WORKSPACE_ROOT, extPath, SAMPLE_MD);
    const parsed = parseMarkdownToEditorDoc(SAMPLE_MD);

    const extHtml = renderToStaticMarkup(
      <FilePreviewSheet
        root={EXTERNAL_WORKSPACE_ROOT}
        path={extPath}
        isExternal
        paneIdx={0}
        mode="render"
        hasDiff={false}
        staged={false}
        onQuote={() => {}}
      />,
    );
    expect(extHtml).toContain('外部 · 只读');
    expect(extHtml).toContain('markdown-paragraph-gutter');
    expect(extHtml).not.toContain('markdown-editor-save-btn');
    expect(extHtml).not.toContain('source-editor-save-btn');

    const gutterHtml = renderToStaticMarkup(
      <ParagraphGutter
        blocks={parsed.topBlocks}
        positions={[]}
        commentCountByBlock={new Map([[2, 1]])}
        hoveredBlock={null}
        onHoverBlock={() => {}}
        onRequestComment={() => {}}
        onFocusComment={() => {}}
      />,
    );
    expect(gutterHtml).toContain('select-none');
    expect(gutterHtml).toContain('data-slot="markdown-gutter-count"');

    const draftHtml = renderToStaticMarkup(
      <ReviewDraftPopover
        filePath={PATH}
        target={{
          startBlock: 2,
          endBlock: 3,
          approxStartLine: 3,
          approxEndLine: 5,
          blockTextHash: '1234',
          quoteText: '选区摘录',
        }}
        onSubmit={() => {}}
        onClose={() => {}}
      />,
    );
    expect(draftHtml).toContain('guide.md · §2–§3');
    expect(draftHtml).toContain('加入待发批注');

    const roHtml = renderToStaticMarkup(
      <ReadonlyParagraphGutter
        content={SAMPLE_MD}
        filePath={PATH}
        workspaceRoot={ROOT}
        preset="crisp"
        scale="md"
        comments={[
          {
            id: 'ro-1',
            workspaceRoot: ROOT,
            filePath: PATH,
            startLine: 3,
            endLine: 3,
            comment: '只读态也可记批注',
            anchorKind: 'paragraph',
            startBlock: 2,
            endBlock: 2,
          },
        ]}
        onAddComment={() => {}}
        onRemoveComment={() => {}}
      />,
    );
    expect(roHtml).toContain('只读态也可记批注');
    expect(roHtml).toContain('§2');
    expect(writeMock).not.toHaveBeenCalled();
  });
});
