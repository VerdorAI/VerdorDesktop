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
import {
  BLOCK_KIND_LABELS,
  MarkdownWysiwygEditor,
  ParagraphGutter,
  ReadonlyParagraphGutter,
  ReviewDraftPopover,
  assembleMarkdownFromBlocks,
  buildHighlightedEditorTokens,
  detectEditingBlockVisualMeta,
  extractDocumentMetaFromBlocks,
  insertBlockAfterInDoc,
  parseMarkdownToBlocks,
  parseMarkdownToEditorDoc,
  replaceBlockRawInDoc,
} from '@/components/markdown-editor';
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
          unpushedCommits: [],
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

  it('T19 & T23: 外部只读与旧版 Daemon 降级渲染 ReadonlyParagraphGutter，隐藏保存按钮与左侧数字轨道且保留批注', () => {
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
    expect(extHtml).not.toContain('markdown-paragraph-gutter');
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

  it('BUG 0103: blockModel 逐字节保真拆块/局部替换/插块与大纲去重提取', () => {
    const complexDoc = [
      '---',
      'title: 块模型测试',
      'status: draft',
      '---',
      '',
      '# 概览',
      '',
      '> [!NOTE]',
      '> 这是提示块。',
      '',
      '| 模块 | 状态 | 说明 |',
      '| --- | --- | --- |',
      '| 桌面 | 就绪 | 支持切换视图 |',
      '',
      '```ts',
      'const x = 1;',
      '```',
      '',
      '## 概览',
      '',
      '- 任务项一',
      '- 任务项二',
      '',
    ].join('\n');

    const parsed = parseMarkdownToBlocks(complexDoc);
    expect(parsed.frontmatter?.entries).toHaveLength(2);
    expect(parsed.blocks.map((b) => b.kind)).toEqual([
      'heading',
      'alert',
      'table',
      'code',
      'heading',
      'list',
    ]);
    // 100% 字节级往返无损
    expect(assembleMarkdownFromBlocks(parsed)).toBe(complexDoc);

    // 替换第 3 块（表格）不会改动其它任何块
    const edited = replaceBlockRawInDoc(
      parsed,
      3,
      '| 模块 | 状态 |\n| --- | --- |\n| 桌面 | 已更新 |',
    );
    expect(edited).toContain('| 桌面 | 已更新 |');
    expect(edited).toContain('> [!NOTE]\n> 这是提示块。');
    expect(edited).toContain('```ts\nconst x = 1;\n```');

    // 在块内输入空行可自动拆分为多个块
    const splitDoc = replaceBlockRawInDoc(parsed, 1, '# 概览\n\n新增引导段落。');
    const reparsed = parseMarkdownToBlocks(splitDoc);
    expect(reparsed.blocks).toHaveLength(7);
    expect(reparsed.blocks[1]?.kind).toBe('paragraph');
    expect(reparsed.blocks[1]?.raw).toBe('新增引导段落。');

    // 在第 2 块之后插入新块
    const inserted = insertBlockAfterInDoc(parsed, 2, '补充说明段落');
    expect(inserted.insertedBlockIndex).toBe(3);
    expect(parseMarkdownToBlocks(inserted.markdown).blocks[2]?.raw).toBe('补充说明段落');

    // 大纲去重（两个「概览」标题生成唯一 id）
    const meta = extractDocumentMetaFromBlocks(parsed);
    expect(meta.headings).toHaveLength(2);
    expect(meta.headings[0]?.id).not.toBe(meta.headings[1]?.id);
    expect(BLOCK_KIND_LABELS.table).toBe('表格');
  });

  it('BUG 0103: MarkdownWysiwygEditor 复用 VerdorMarkdown 完整富块渲染，零 TipTap 失真且评论不挤压正文流', () => {
    const richDoc = [
      '# 架构说明',
      '',
      '| 列一 | 列二 | 列三 | 列四 | 列五 | 列六 |',
      '| --- | --- | --- | --- | --- | --- |',
      '| A | B | C | D | E | F |',
      '',
      '查看 [主文档](./README.md) 了解更多。',
      '',
    ].join('\n');

    const onChangeSpy = vi.fn();
    const html = renderToStaticMarkup(
      <MarkdownWysiwygEditor
        value={richDoc}
        filePath={PATH}
        workspaceRoot={ROOT}
        preset="crisp"
        scale="md"
        comments={[
          {
            id: 'c-block-2',
            workspaceRoot: ROOT,
            filePath: PATH,
            startLine: 3,
            endLine: 5,
            comment: '检查表格列宽',
            anchorKind: 'paragraph',
            startBlock: 2,
            endBlock: 2,
          },
        ]}
        onChange={onChangeSpy}
        onSave={() => {}}
        onAddComment={() => {}}
        onRemoveComment={() => {}}
      />,
    );

    // 复用 VerdorMarkdown：保留自适应表格视图、工作区链接渲染、块级结构与评论悬浮胶囊，且不再展示左侧段落号数字列
    expect(html).toContain('data-slot="markdown-block-canvas"');
    expect(html).toContain('data-md-profile="file-reader"');
    expect(html).toContain('data-slot="markdown-block-item"');
    expect(html).toContain('data-block-kind="heading"');
    expect(html).toContain('data-heading-level="1"');
    expect(html).toContain('data-block-kind="table"');
    expect(html).toContain('verdor-markdown');
    expect(html).toContain('data-slot="markdown-block-comment-pill"');
    expect(html).toContain('data-slot="markdown-block-add-comment"');
    expect(html).not.toContain('markdown-paragraph-gutter');
    // 彻底移除旧 TipTap / ProseMirror 渲染失真与 sticky 挤压流
    expect(html).not.toContain('ProseMirror');
    expect(html).not.toContain('sticky top-2');
    // 挂载阶段绝不触发任何 onChange
    expect(onChangeSpy).not.toHaveBeenCalled();

    // 验证编辑态同尺元信息与语义着色切片保持原文无损
    expect(detectEditingBlockVisualMeta('## 二级标题', 'paragraph')).toEqual({
      kind: 'heading',
      headingLevel: 2,
    });
    expect(detectEditingBlockVisualMeta('> 引用一段文字', 'paragraph')).toEqual({
      kind: 'blockquote',
    });
    const tokens = buildHighlightedEditorTokens('## 标题 **加粗** `code`');
    expect(tokens.map((t) => t.text).join('')).toBe('## 标题 **加粗** `code`');
    expect(tokens.some((t) => t.styles.includes('marker') && t.text === '##')).toBe(true);
    expect(tokens.some((t) => t.styles.includes('code') && t.text === '`code`')).toBe(true);
  });
});
