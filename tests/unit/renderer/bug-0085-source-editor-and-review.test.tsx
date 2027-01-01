import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FilePreviewSheet } from '@/features/right-side/files/FilePreviewSheet';
import { SourceReviewDraftDialog } from '@/features/right-side/files/SourceReviewDraftDialog';
import { computeLineRangeFromOffsets } from '@/components/code-editor';
import { EXTERNAL_WORKSPACE_ROOT, fileDiffKey, useWorkspaceStore, workspaceCacheKey } from '@/stores/workspace.store';

const writeWorkspaceFileMock = vi.hoisted(() => vi.fn());
const getGitStatusMock = vi.hoisted(() => vi.fn(async () => ({ isGitRepo: false, branch: '', headCommit: '', dirty: false, ahead: 0, behind: 0, changes: [] })));

vi.mock('@/platform/runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/platform/runtime')>();
  return {
    ...actual,
    getVerdorClient: () => ({
      ...actual.getVerdorClient(),
      writeWorkspaceFile: writeWorkspaceFileMock,
      getGitStatus: getGitStatusMock,
    }),
  };
});

vi.mock('@/stores/workspace.store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/workspace.store')>();
  const store = actual.useWorkspaceStore;
  return {
    ...actual,
    useWorkspaceStore: Object.assign(
      (selector: (s: ReturnType<typeof store.getState>) => unknown) => selector(store.getState()),
      store,
    ),
  };
});

afterEach(() => {
  useWorkspaceStore.getState().reset();
  writeWorkspaceFileMock.mockReset();
  getGitStatusMock.mockClear();
});

describe('BUG 0085 · 源码模式直接编辑与行选评论对话框', () => {
  it('工作区文本文件在源码模式默认直接可编辑，外部临时文件保持只读保护', () => {
    const root = '/tmp/verdor-repo';
    const rel = 'src/hello.ts';
    const extPath = '/Users/demo/notes.ts';

    useWorkspaceStore.setState({
      filePreviewCache: {
        [workspaceCacheKey(root, rel)]: {
          path: rel,
          textContent: 'export const x = 1;\nexport const y = 2;\n',
          truncated: false,
          isBinary: false,
          detectedMime: 'text/plain; charset=utf-8',
          totalBytes: 40,
          sha256: 'sha-init',
          fetchedUnixMs: Date.now(),
        },
        [workspaceCacheKey(EXTERNAL_WORKSPACE_ROOT, extPath)]: {
          path: extPath,
          resolvedPath: extPath,
          textContent: 'readonly external content\n',
          truncated: false,
          isBinary: false,
          detectedMime: 'text/plain; charset=utf-8',
          totalBytes: 26,
          sha256: 'sha-ext',
          fetchedUnixMs: Date.now(),
        },
      },
    });

    const editableHtml = renderToStaticMarkup(
      <FilePreviewSheet
        root={root}
        path={rel}
        paneIdx={0}
        mode="source"
        hasDiff={false}
        staged={false}
        onQuote={vi.fn()}
      />,
    );
    expect(editableHtml).toContain('data-slot="unified-code-editor-host"');
    expect(editableHtml).toContain('data-readonly="false"');
    expect(editableHtml).toContain('data-can-review="true"');
    expect(editableHtml).not.toContain('data-slot="workspace-source-textarea"');
    expect(editableHtml).not.toContain('data-slot="source-editor-toggle-readonly-btn"');
    // 未修改干净态不显示常驻灰显「保存」按钮；顶栏不再提供冗余行评论按钮（行批注统一走代码选中/行号轨）
    expect(editableHtml).not.toContain('data-slot="source-editor-save-btn"');
    expect(editableHtml).not.toContain('data-slot="source-editor-comment-btn"');

    const draftKey = workspaceCacheKey(root, rel);
    useWorkspaceStore.setState((prev) => ({
      ...prev,
      fileDrafts: {
        ...prev.fileDrafts,
        [draftKey]: {
          key: draftKey,
          workspaceRoot: root,
          filePath: rel,
          baseSha256: 'sha-init',
          savedContent: 'export const x = 1;\nexport const y = 2;\n',
          draftContent: 'export const x = 2;\nexport const y = 2;\n',
          draftRevision: 1,
          savingRevision: null,
          inFlight: false,
          requestGen: 0,
          lastWrittenSha256: 'sha-init',
          saveState: 'dirty',
          loadedFromStart: true,
          isComplete: true,
        },
      },
    }));

    const dirtyEditableHtml = renderToStaticMarkup(
      <FilePreviewSheet
        root={root}
        path={rel}
        paneIdx={0}
        mode="source"
        hasDiff={false}
        staged={false}
        onQuote={vi.fn()}
      />,
    );
    // 统一走自动保存与 ⌘/Ctrl+S，顶栏不再渲染任何保存/脏态/撤销按钮
    expect(dirtyEditableHtml).not.toContain('data-slot="source-editor-dirty-badge"');
    expect(dirtyEditableHtml).not.toContain('data-slot="source-editor-save-btn"');
    expect(dirtyEditableHtml).not.toContain('data-slot="source-editor-discard-btn"');

    const externalHtml = renderToStaticMarkup(
      <FilePreviewSheet
        root={EXTERNAL_WORKSPACE_ROOT}
        path={extPath}
        isExternal
        paneIdx={0}
        mode="source"
        hasDiff={false}
        staged={false}
        onQuote={vi.fn()}
      />,
    );
    expect(externalHtml).toContain('外部 · 只读');
    expect(externalHtml).toContain('data-slot="unified-code-editor-host"');
    expect(externalHtml).toContain('data-readonly="true"');
    expect(externalHtml).toContain('data-can-review="false"');
    expect(externalHtml).not.toContain('data-slot="workspace-source-textarea"');
    expect(externalHtml).not.toContain('data-slot="source-editor-save-btn"');
    expect(externalHtml).not.toContain('data-slot="source-editor-comment-btn"');
  });

  it('行选评论对话框同时提供审阅批注输入与引用到对话动作', () => {
    const html = renderToStaticMarkup(
      <SourceReviewDraftDialog
        filePath="src/app.ts"
        startLine={4}
        endLine={9}
        canAddPendingReview
        onSubmitComment={vi.fn()}
        onQuoteToChat={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(html).toContain('data-slot="source-review-draft"');
    expect(html).toContain('app.ts · L4–L9');
    expect(html).toContain('加入待发批注');
    expect(html).toContain('引用到对话');
  });

  it('computeLineRangeFromOffsets 正确计算单行、跨行与行尾换行边界', () => {
    const sample = 'line1\nline2\nline3\nline4';
    expect(computeLineRangeFromOffsets(sample, 0, 3)).toEqual({ startLine: 1, endLine: 1 });
    expect(computeLineRangeFromOffsets(sample, 6, 12)).toEqual({ startLine: 2, endLine: 2 });
    expect(computeLineRangeFromOffsets(sample, 6, 15)).toEqual({ startLine: 2, endLine: 3 });
  });

  it('writeWorkspaceFile 落盘后原子刷新文件预览缓存并失效旧 Diff 缓存', async () => {
    const root = '/tmp/verdor-repo';
    const rel = 'src/hello.ts';
    const diffKey = fileDiffKey(root, rel, false);
    useWorkspaceStore.setState({
      fileDiffCache: {
        [diffKey]: {
          filePath: rel,
          staged: false,
          unifiedDiff: 'old',
          additions: 1,
          deletions: 0,
          hunkCount: 1,
          isBinary: false,
          truncated: false,
          source: 'daemon_rpc',
        },
      },
    });
    writeWorkspaceFileMock.mockResolvedValueOnce({ totalBytes: 12, sha256: 'sha-new-2' });

    const saved = await useWorkspaceStore
      .getState()
      .writeWorkspaceFile(root, rel, 'const v = 2;', 'sha-old-1');

    expect(writeWorkspaceFileMock).toHaveBeenCalledWith({
      workspaceRoot: root,
      relativePath: rel,
      textContent: 'const v = 2;',
      expectedSha256: 'sha-old-1',
    });
    expect(saved.sha256).toBe('sha-new-2');
    expect(useWorkspaceStore.getState().filePreviewCache[workspaceCacheKey(root, rel)]?.textContent).toBe('const v = 2;');
    expect(useWorkspaceStore.getState().fileDiffCache[diffKey]).toBeUndefined();
  });
});
