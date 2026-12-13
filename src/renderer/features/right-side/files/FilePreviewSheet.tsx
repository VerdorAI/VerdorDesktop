import * as React from 'react';
import type { LineAnnotation } from '@pierre/diffs';
import { Popover } from '@base-ui/react/popover';
import {
  AtSign,
  Check,
  ChevronsRight,
  ClipboardCopy,
  Code2,
  Copy,
  MessageSquarePlus,
  Pencil,
  RotateCcw,
  Save,
  SlidersHorizontal,
  WrapText,
} from 'lucide-react';
import { CodeBlock } from '@/components/common/CodeBlock';
import { DiffViewer } from '@/components/common/DiffViewer';
import { FileTypeColorIcon } from '@/components/icons';
import {
  DocumentTocPopover,
  type MarkdownDocumentMeta,
  type MarkdownReadingScale,
  type MarkdownTypographyPreset,
  type TocHeading,
} from '@/components/markdown';
import { ReadonlyParagraphGutter } from '@/components/markdown-editor/ReadonlyParagraphGutter';
import type { ParagraphReviewDraftTarget } from '@/components/markdown-editor/ReviewDraftPopover';
import { cn } from '@/lib/utils';
import { useUiStore, type RightPaneState } from '@/stores/ui.store';
import {
  fileDiffKey,
  useWorkspaceStore,
  workspaceCacheKey,
  type PendingReviewComment,
} from '@/stores/workspace.store';
import { dirnameExternalPath } from '@/stores/workspace/pathResolver';
import { FileLoadError } from '../FileLoadError';
import { jumpToPendingReviewComment, PendingReview } from '../git/PendingReview';
import { SheetContentLoading } from '../SheetContentLoading';
import { useSheetExpandPhaseContext } from '../sheetExpandPhase';
import { getFilePreviewKind, useWorkspaceFile } from './filePreview';
import { MarkdownConflictDiffDialog } from './MarkdownConflictDiffDialog';
import { SourceInlineCommentCard, SourceReviewDraftDialog } from './SourceReviewDraftDialog';
import { WorkspaceSourceEditor } from './WorkspaceSourceEditor';

/** 按需异步分包懒加载 TipTap 混合块级 Markdown 编辑器，确保首屏与聊天区零 `@tiptap/*` 体积渗入。 */
const LazyMarkdownWysiwygEditor = React.lazy(() => import('@/components/markdown-editor'));

const button = 'rounded px-1.5 py-1 hover:bg-accent disabled:opacity-40';

/** {@link FilePreviewSheet} 右侧文件精读浮层属性契约。 */
interface FilePreviewSheetProps {
  /** 工作区物理根目录；外部只读文件固定传 `EXTERNAL_WORKSPACE_ROOT`。 */
  root: string;
  /** 相对工作区根路径或规范化外部文件路径。 */
  path: string;
  /** 是否为仓库外外部临时只读文件（禁用 Diff、展示外部只读标记并隔离目录监听）。 */
  isExternal?: boolean;
  paneIdx: 0 | 1;
  mode: RightPaneState['fsViewMode'];
  hasDiff: boolean;
  staged: boolean;
  onQuote: () => void;
  /** 宽屏内嵌直显态隐藏覆盖型「收起预览」按钮。 */
  hideCollapseButton?: boolean;
}

/** `[Renderer]` 右侧栏多模态文件精读 Sheet（支持源码高亮、Git Diff、Markdown 与安全图片预览）。 */
export function FilePreviewSheet({
  root,
  path,
  isExternal = false,
  paneIdx,
  mode,
  hasDiff,
  staged,
  onQuote,
  hideCollapseButton = false,
}: FilePreviewSheetProps) {
  const { contentReady } = useSheetExpandPhaseContext();
  const kind = getFilePreviewKind(path);
  const canRender = kind !== 'source';
  const effectiveHasDiff = !isExternal && hasDiff;
  const currentMode = (mode === 'diff' && !effectiveHasDiff) || (mode === 'render' && !canRender) ? 'source' : mode;
  const image = kind === 'image' || kind === 'svg';
  const isMarkdownRender = currentMode === 'render' && kind === 'markdown';
  const loadingVariant = currentMode === 'diff' ? 'diff' : isMarkdownRender ? 'document' : 'code';

  const { preview, unsupported, error, appending, loadNext, retry } = useWorkspaceFile(
    root,
    currentMode !== 'diff' ? path : null,
    image,
    isExternal,
  );
  const diff = useWorkspaceStore((state) =>
    isExternal ? undefined : state.fileDiffCache[fileDiffKey(root, path, staged)],
  );
  const [diffAttempt, setDiffAttempt] = React.useState(0);
  const [diffError, setDiffError] = React.useState<string | null>(null);
  const [actualSize, setActualSize] = React.useState(false);
  const [dimensions, setDimensions] = React.useState('');
  const docKey = workspaceCacheKey(root, path);
  const ui = useUiStore.getState;
  const markdownPreset = useUiStore((state) => state.markdownPreset);
  const markdownScale = useUiStore((state) => state.markdownScale);
  const markdownAutoSave = useUiStore((state) => state.markdownAutoSave);
  const globalCodeWrap = useUiStore((state) => state.codeWrap);
  const supportsFileWriteRpc = useWorkspaceStore((state) => state.supportsFileWriteRpc);
  const markdownDraft = useWorkspaceStore((state) => state.markdownDrafts[docKey]);
  const revealMarkdownBlockRequest = useWorkspaceStore((state) => state.revealMarkdownBlockRequest);
  const [sourceReadOnlyHighlight, setSourceReadOnlyHighlight] = React.useState(false);
  const [sourceWrapOverride, setSourceWrapOverride] = React.useState<boolean | null>(null);
  const [copiedContent, setCopiedContent] = React.useState(false);
  const copiedContentTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const effectiveSourceWrap = sourceWrapOverride ?? globalCodeWrap;
  const [draftState, setDraftState] = React.useState<{
    readonly key: string;
    readonly text: string;
    readonly baseSha256: string;
    readonly dirty: boolean;
  } | null>(null);
  const [savingSource, setSavingSource] = React.useState(false);
  const [saveConflict, setSaveConflict] = React.useState(false);
  const [conflictDiffOpen, setConflictDiffOpen] = React.useState(false);
  const [openCommentSeq, setOpenCommentSeq] = React.useState(0);
  const [reviewDockOpen, setReviewDockOpen] = React.useState(false);
  const [sendingReview, setSendingReview] = React.useState(false);

  const allPendingReviews = useWorkspaceStore((state) => state.pendingReviewComments);
  const filePendingReviews = React.useMemo(
    () =>
      allPendingReviews.filter((c) => c.workspaceRoot === root && c.filePath === path),
    [allPendingReviews, root, path],
  );
  const rootPendingReviews = React.useMemo(
    () => allPendingReviews.filter((c) => c.workspaceRoot === root),
    [allPendingReviews, root],
  );

  const isMarkdownFile = kind === 'markdown';
  const isCompleteReadableFile = Boolean(
    preview && !preview.isBinary && !preview.truncated && preview.loadedFromStart !== false,
  );
  const canEditMarkdown = Boolean(
    isMarkdownFile && !isExternal && isCompleteReadableFile && supportsFileWriteRpc !== false,
  );
  const canEditMarkdownRender = isMarkdownRender && canEditMarkdown;

  // 工作区未截断文本文件支持在「源码」模式下直接编辑保存；外部临时文件与大文件截断保持只读保护。
  const canEditSource = Boolean(
    currentMode === 'source' &&
      !isExternal &&
      isCompleteReadableFile &&
      (!isMarkdownFile || supportsFileWriteRpc !== false),
  );
  const isEditingSource = canEditSource && !sourceReadOnlyHighlight;
  const isReadOnlySourceHighlight = Boolean(
    currentMode === 'source' && !isEditingSource && preview && !preview.isBinary,
  );
  const activeDraft = draftState && draftState.key === docKey ? draftState : null;
  const isMarkdownDirty = Boolean(
    markdownDraft &&
      (markdownDraft.saveState === 'dirty' ||
        markdownDraft.saveState === 'conflict' ||
        markdownDraft.saveState === 'deleted' ||
        markdownDraft.saveState === 'error'),
  );
  const isSourceDirty = isMarkdownFile ? isMarkdownDirty : Boolean(activeDraft?.dirty);
  const isSavingMarkdown = Boolean(markdownDraft?.inFlight || markdownDraft?.saveState === 'saving');
  const effectiveSaving = isMarkdownFile ? isSavingMarkdown : savingSource;
  const markdownText = markdownDraft?.draftContent ?? preview?.textContent ?? '';
  const sourceEditorText = isMarkdownFile
    ? markdownText
    : isSourceDirty && activeDraft
      ? activeDraft.text
      : (preview?.textContent ?? '');

  // 当服务端文件内容变更且本地尚未脏写时，同步草稿基线；切文件时重置冲突弹窗与复制提示。
  React.useEffect(() => {
    setSaveConflict(false);
    setConflictDiffOpen(false);
    setCopiedContent(false);
  }, [docKey]);

  React.useEffect(() => {
    return () => {
      if (copiedContentTimerRef.current) {
        clearTimeout(copiedContentTimerRef.current);
      }
    };
  }, []);

  const handleCopySourceContent = React.useCallback(async () => {
    const text = preview?.textContent ?? '';
    try {
      await navigator.clipboard.writeText(text);
      setCopiedContent(true);
      ui().pushToast('已复制文件内容');
      if (copiedContentTimerRef.current) {
        clearTimeout(copiedContentTimerRef.current);
      }
      copiedContentTimerRef.current = setTimeout(() => setCopiedContent(false), 1800);
    } catch {
      ui().pushToast('复制文件内容失败', 'error');
    }
  }, [preview?.textContent, ui]);

  React.useEffect(() => {
    if (!preview || preview.isBinary) return;
    if (isMarkdownFile && !isExternal) {
      useWorkspaceStore
        .getState()
        .syncMarkdownDraftBaseline(root, path, preview.textContent, preview.sha256, {
          complete: !preview.truncated && preview.loadedFromStart !== false,
          loadedFromStart: preview.loadedFromStart !== false,
        });
      return;
    }
    setDraftState((prev) => {
      if (prev && prev.key === docKey) {
        if (prev.dirty) return prev;
        if (prev.baseSha256 === preview.sha256 && prev.text === preview.textContent) return prev;
      }
      return {
        key: docKey,
        text: preview.textContent,
        baseSha256: preview.sha256,
        dirty: false,
      };
    });
  }, [docKey, isExternal, isMarkdownFile, path, preview, root]);

  // 可写 Markdown 停顿 800ms 自动写盘（仅当 markdownAutoSave 开启且处于 dirty 态，conflict/deleted/error 自动暂停）。
  React.useEffect(() => {
    if (!canEditMarkdown || !markdownAutoSave) return;
    if (!markdownDraft || markdownDraft.saveState !== 'dirty' || markdownDraft.inFlight) return;
    const timer = window.setTimeout(() => {
      void useWorkspaceStore.getState().saveMarkdownDraft(root, path);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [
    canEditMarkdown,
    markdownAutoSave,
    markdownDraft?.draftRevision,
    markdownDraft?.inFlight,
    markdownDraft?.saveState,
    path,
    root,
  ]);

  const handleMarkdownDraftChange = React.useCallback(
    (nextText: string) => {
      if (!canEditMarkdown || !preview) return;
      const baseSha = markdownDraft?.baseSha256 || preview.sha256;
      const savedContent = markdownDraft?.savedContent ?? preview.textContent;
      useWorkspaceStore
        .getState()
        .updateMarkdownDraft(root, path, nextText, baseSha, savedContent);
    },
    [canEditMarkdown, markdownDraft?.baseSha256, markdownDraft?.savedContent, path, preview, root],
  );

  const handleSaveMarkdown = React.useCallback(
    async (opts?: { readonly forceOverwrite?: boolean; readonly createIfMissing?: boolean }) => {
      if (!canEditMarkdown || isExternal) return;
      const res = await useWorkspaceStore.getState().saveMarkdownDraft(root, path, opts);
      if (res.ok) {
        ui().pushToast('已保存');
      } else if (res.conflict) {
        ui().pushToast('文件已被其他程序或助手修改', 'error');
      } else if (res.deleted) {
        ui().pushToast('文件已在磁盘移除，可重新写入或复制全文', 'error');
      } else if (res.unimplemented) {
        ui().pushToast('当前服务版本暂不支持写盘，已保留本地内容与段落批注', 'info');
      } else if (res.error) {
        ui().pushToast(res.error, 'error');
      }
    },
    [canEditMarkdown, isExternal, path, root, ui],
  );

  const handleLoadRemoteMarkdown = React.useCallback(() => {
    if (!markdownDraft) {
      retry();
      return;
    }
    const remoteContent = markdownDraft.latestRemoteContent ?? preview?.textContent ?? '';
    const remoteSha = markdownDraft.latestRemoteSha256 ?? preview?.sha256 ?? '';
    if (remoteSha) {
      useWorkspaceStore.getState().acceptMarkdownDraftRemote(root, path, remoteContent, remoteSha);
      ui().pushToast('已加载最新版本');
    } else {
      retry();
    }
  }, [markdownDraft, path, preview?.sha256, preview?.textContent, retry, root, ui]);

  const handleSourceChange = React.useCallback(
    (nextText: string) => {
      if (isMarkdownFile) {
        handleMarkdownDraftChange(nextText);
        return;
      }
      const serverText = preview?.textContent ?? '';
      const serverSha = preview?.sha256 ?? '';
      setSaveConflict(false);
      setDraftState({
        key: docKey,
        text: nextText,
        baseSha256: serverSha,
        dirty: nextText !== serverText,
      });
    },
    [docKey, handleMarkdownDraftChange, isMarkdownFile, preview?.sha256, preview?.textContent],
  );

  const handleDiscardSourceDraft = React.useCallback(() => {
    if (!preview) return;
    if (isMarkdownFile) {
      const savedContent = markdownDraft?.savedContent ?? preview.textContent;
      const baseSha = markdownDraft?.baseSha256 ?? preview.sha256;
      useWorkspaceStore.getState().acceptMarkdownDraftRemote(root, path, savedContent, baseSha);
      return;
    }
    setSaveConflict(false);
    setDraftState({
      key: docKey,
      text: preview.textContent,
      baseSha256: preview.sha256,
      dirty: false,
    });
  }, [docKey, isMarkdownFile, markdownDraft?.baseSha256, markdownDraft?.savedContent, path, preview, root]);

  const handleSaveSource = React.useCallback(
    async (forceOverwrite = false) => {
      if (isMarkdownFile) {
        await handleSaveMarkdown({ forceOverwrite });
        return;
      }
      if (!canEditSource || !preview || savingSource) return;
      const textToSave = activeDraft ? activeDraft.text : preview.textContent;
      const expectedSha = forceOverwrite ? '' : (activeDraft?.baseSha256 || preview.sha256);
      setSavingSource(true);
      setSaveConflict(false);
      try {
        const updated = await useWorkspaceStore
          .getState()
          .writeWorkspaceFile(root, path, textToSave, expectedSha);
        setDraftState({
          key: docKey,
          text: updated.textContent,
          baseSha256: updated.sha256,
          dirty: false,
        });
        ui().pushToast('文件已保存');
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/FAILED_PRECONDITION|modified externally|sha256 mismatch/i.test(msg)) {
          setSaveConflict(true);
          ui().pushToast('文件在外部已被更新，请确认是否覆盖保存', 'error');
        } else {
          ui().pushToast(msg || '保存文件失败', 'error');
        }
      } finally {
        setSavingSource(false);
      }
    },
    [activeDraft, canEditSource, docKey, handleSaveMarkdown, isMarkdownFile, path, preview, root, savingSource, ui],
  );

  const handleAddParagraphComment = React.useCallback(
    (target: ParagraphReviewDraftTarget, comment: string) => {
      useWorkspaceStore.getState().addPendingReviewComment({
        workspaceRoot: root,
        filePath: path,
        staged: false,
        startLine: target.approxStartLine,
        endLine: target.approxEndLine,
        comment,
        anchorKind: 'paragraph',
        startBlock: target.startBlock,
        endBlock: target.endBlock,
        blockTextHash: target.blockTextHash,
        quoteText: target.quoteText,
      });
      ui().pushToast('已加入待发批注');
    },
    [path, root, ui],
  );

  const handleAddSourceComment = React.useCallback(
    (range: { startLine: number; endLine: number }, comment: string) => {
      const startLine = Math.min(range.startLine, range.endLine);
      const endLine = Math.max(range.startLine, range.endLine);
      useWorkspaceStore.getState().addPendingReviewComment({
        workspaceRoot: root,
        filePath: path,
        staged: false,
        startLine,
        endLine,
        comment,
      });
      ui().pushToast('已加入待发批注');
    },
    [path, root, ui],
  );

  const handleRemoveSourceComment = React.useCallback((id: string) => {
    useWorkspaceStore.getState().removePendingReviewComment(id);
  }, []);

  const codeBlockCommentAnnotations = React.useMemo<LineAnnotation<unknown>[]>(
    () =>
      filePendingReviews.map((item) => ({
        lineNumber: Math.max(1, item.endLine),
        metadata: item,
      })),
    [filePendingReviews],
  );
  const [docMetaState, setDocMetaState] = React.useState<{
    readonly key: string;
    readonly meta: MarkdownDocumentMeta;
  }>({
    key: docKey,
    meta: { frontmatter: null, headings: [] },
  });
  const docMeta = React.useMemo<MarkdownDocumentMeta>(
    () => (docMetaState.key === docKey ? docMetaState.meta : { frontmatter: null, headings: [] }),
    [docMetaState, docKey],
  );
  const [activeHeadingState, setActiveHeadingState] = React.useState<{
    readonly key: string;
    readonly id: string | null;
  }>({ key: docKey, id: null });
  const activeHeadingId = activeHeadingState.key === docKey ? activeHeadingState.id : null;
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);

  const handleDocumentMetaChange = React.useCallback(
    (meta: MarkdownDocumentMeta) => {
      setDocMetaState({ key: docKey, meta });
    },
    [docKey],
  );

  // 长文精读滚动时同步高亮当前阅读章节（rAF 节流）；Sheet 展开动画期间暂缓绑定避免无谓 DOM 查询
  React.useEffect(() => {
    if (!contentReady || !isMarkdownRender || docMeta.headings.length === 0) return;
    const container = scrollContainerRef.current;
    if (!container) return;

    let rafId: number | null = null;
    const updateActiveHeading = () => {
      rafId = null;
      const containerTop = container.getBoundingClientRect().top;
      let currentId: string | null = docMeta.headings[0]?.id ?? null;
      for (const heading of docMeta.headings) {
        const el = container.querySelector<HTMLElement>(`[id="${CSS.escape(heading.id)}"]`);
        if (!el) continue;
        if (el.getBoundingClientRect().top - containerTop <= 48) {
          currentId = heading.id;
        } else {
          break;
        }
      }
      setActiveHeadingState((prev) =>
        prev.key === docKey && prev.id === currentId ? prev : { key: docKey, id: currentId },
      );
    };

    const handleScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(updateActiveHeading);
    };

    container.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', handleScroll);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [contentReady, isMarkdownRender, docMeta.headings, docKey]);

  React.useEffect(() => {
    setDiffError(null);
    if (!root || isExternal || currentMode !== 'diff' || diff) return;
    let cancelled = false;
    void useWorkspaceStore.getState().loadFileDiff(root, path, staged).catch((err: unknown) => {
      if (!cancelled) setDiffError(String(err));
    });
    return () => { cancelled = true; };
  }, [root, path, staged, isExternal, currentMode, diff, diffAttempt]);

  const handleSelectHeading = React.useCallback((heading: TocHeading) => {
    setActiveHeadingState({ key: docKey, id: heading.id });
    const container = scrollContainerRef.current;
    const target = container
      ? container.querySelector<HTMLElement>(`[id="${CSS.escape(heading.id)}"]`)
      : document.getElementById(heading.id);
    if (!target) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    target.classList.remove('verdor-md-heading-highlight');
    // 触发短暂聚焦高亮
    void target.offsetWidth;
    target.classList.add('verdor-md-heading-highlight');
  }, [docKey]);

  const handleQuoteCodeLines = React.useCallback(
    (startLine: number, endLine: number, snippet: string) => {
      useWorkspaceStore.getState().enqueueComposerQuote({
        filePath: path,
        startLine,
        endLine,
        snippet,
        label: `${path}:L${startLine}–L${endLine}`,
        kind: 'code',
      });
      ui().pushToast('已引用所选代码行');
    },
    [path, ui],
  );

  // Markdown 渲染态围栏内部行号并非整份 .md 绝对行号，诚实标注为代码片段引用
  const handleQuoteMarkdownCodeLines = React.useCallback(
    (startLine: number, endLine: number, snippet: string) => {
      useWorkspaceStore.getState().enqueueComposerQuote({
        filePath: path,
        startLine,
        endLine,
        snippet,
        label: `${path}（代码片段 L${startLine}–L${endLine}）`,
        kind: 'code',
      });
      ui().pushToast('已引用代码片段');
    },
    [path, ui],
  );

  const displayPath = isExternal ? preview?.resolvedPath || path : path;
  const baseDir = React.useMemo(
    () => (isExternal ? dirnameExternalPath(displayPath) : dirnamePosix(path)),
    [displayPath, isExternal, path],
  );
  const pathTitle =
    isExternal && preview?.resolvedPath && preview.resolvedPath !== path
      ? `${preview.resolvedPath}（源路径：${path}）`
      : displayPath;

  return (
    <div data-slot="right-files-sheet" className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-1 border-b border-border px-2 text-xs">
        <FileTypeColorIcon filePath={path} size={15} className="shrink-0" />
        {isExternal ? (
          <span
            data-slot="file-preview-external-badge"
            className="shrink-0 rounded border border-border/80 bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground"
          >
            外部 · 只读
          </span>
        ) : null}
        <div title={pathTitle} className="min-w-20 flex-1 truncate font-mono text-[length:var(--code-font-size)]">
          {isExternal ? displayPath : path.split('/').join(' › ')}
        </div>
        {canEditMarkdownRender ? (
          <>
            <span
              data-slot="markdown-save-status"
              className={cn(
                'inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium',
                markdownDraft?.saveState === 'conflict' || markdownDraft?.saveState === 'deleted'
                  ? 'bg-amber/14 text-amber-foreground'
                  : markdownDraft?.saveState === 'dirty'
                    ? 'bg-primary/12 text-primary'
                    : 'text-muted-foreground',
              )}
            >
              {markdownDraft?.saveState === 'saving' || markdownDraft?.inFlight
                ? '正在保存…'
                : markdownDraft?.saveState === 'conflict'
                  ? '文件已在别处修改'
                  : markdownDraft?.saveState === 'deleted'
                    ? '文件已在磁盘移除'
                    : markdownDraft?.saveState === 'dirty'
                      ? '有未保存修改'
                      : '已保存'}
            </span>
            {isMarkdownDirty || !markdownAutoSave ? (
              <button
                type="button"
                data-slot="markdown-editor-save-btn"
                disabled={effectiveSaving || (!isMarkdownDirty && markdownAutoSave)}
                title="保存修改（⌘/Ctrl + S）"
                className={cn(
                  'inline-flex items-center gap-1 rounded px-2 py-1 text-[11.5px] font-medium tx-fast',
                  isMarkdownDirty
                    ? 'bg-primary text-primary-foreground cursor-pointer hover:opacity-90 disabled:opacity-50'
                    : 'border border-border bg-secondary text-foreground cursor-pointer hover:bg-accent disabled:opacity-45',
                )}
                onClick={() => void handleSaveMarkdown()}
              >
                <Save className="size-3" />
                <span>{effectiveSaving ? '保存中…' : '保存'}</span>
              </button>
            ) : null}
          </>
        ) : null}
        {canEditSource && isSourceDirty ? (
          <span
            data-slot="source-editor-dirty-badge"
            className="inline-flex shrink-0 items-center gap-1 rounded bg-primary/12 px-1.5 py-0.5 text-[10.5px] font-medium text-primary"
          >
            <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
            有未保存修改
          </span>
        ) : null}
        {canEditSource && isEditingSource ? (
          <>
            <button
              type="button"
              data-slot="source-editor-save-btn"
              disabled={!isSourceDirty || effectiveSaving}
              title="保存修改（⌘/Ctrl + S）"
              className={cn(
                'inline-flex items-center gap-1 rounded px-2 py-1 text-[11.5px] font-medium tx-fast',
                isSourceDirty
                  ? 'bg-primary text-primary-foreground cursor-pointer hover:opacity-90 disabled:opacity-50'
                  : 'text-muted-foreground opacity-45',
              )}
              onClick={() => void handleSaveSource(false)}
            >
              <Save className="size-3" />
              <span>{effectiveSaving ? '保存中…' : '保存'}</span>
            </button>
            {isSourceDirty ? (
              <button
                type="button"
                data-slot="source-editor-discard-btn"
                disabled={effectiveSaving}
                title="撤销未保存修改"
                aria-label="撤销未保存修改"
                className={button}
                onClick={handleDiscardSourceDraft}
              >
                <RotateCcw className="size-3.5" />
              </button>
            ) : null}
            <button
              type="button"
              data-slot="source-editor-comment-btn"
              title="对当前行添加评论"
              aria-label="对当前行添加评论"
              className={button}
              onClick={() => setOpenCommentSeq((v) => v + 1)}
            >
              <MessageSquarePlus className="size-3.5" />
            </button>
          </>
        ) : null}
        {canEditSource ? (
          <button
            type="button"
            data-slot="source-editor-toggle-readonly-btn"
            title={isEditingSource ? '切换为只读语法高亮视图' : '切换为源码编辑模式'}
            aria-label={isEditingSource ? '切换为只读语法高亮视图' : '切换为源码编辑模式'}
            className={cn(button, 'inline-flex items-center gap-1')}
            onClick={() => setSourceReadOnlyHighlight((v) => !v)}
          >
            {isEditingSource ? <Code2 className="size-3.5" /> : <Pencil className="size-3.5" />}
            <span>{isEditingSource ? '高亮' : '编辑'}</span>
          </button>
        ) : null}
        {isReadOnlySourceHighlight ? (
          <>
            <button
              type="button"
              data-slot="source-readonly-wrap-btn"
              title={effectiveSourceWrap ? '取消自动换行' : '开启自动换行'}
              aria-label={effectiveSourceWrap ? '取消自动换行' : '开启自动换行'}
              aria-pressed={effectiveSourceWrap}
              className={cn(
                button,
                'inline-flex items-center gap-1',
                effectiveSourceWrap && 'bg-accent text-primary',
              )}
              onClick={() => setSourceWrapOverride((prev) => !(prev ?? globalCodeWrap))}
            >
              <WrapText className="size-3.5" />
            </button>
            <button
              type="button"
              data-slot="source-readonly-copy-btn"
              title="复制文件内容"
              aria-label="复制文件内容"
              className={cn(button, 'inline-flex items-center gap-1', copiedContent && 'text-primary')}
              onClick={() => void handleCopySourceContent()}
            >
              {copiedContent ? <Check className="size-3.5" /> : <ClipboardCopy className="size-3.5" />}
            </button>
          </>
        ) : null}
        {([['source', '源码', true], ['diff', 'Diff', effectiveHasDiff], ['render', '渲染', canRender]] as const)
          .map(([value, label, enabled]) => (
            <button key={value} type="button" data-slot="file-preview-mode-btn" data-mode={value} aria-pressed={currentMode === value} disabled={!enabled}
              className={cn(button, currentMode === value && 'bg-accent text-foreground')}
              onClick={() => ui().setPaneFsViewMode(paneIdx, value)}>{label}</button>
          ))}
        {isMarkdownRender ? (
          <>
            <DocumentTocPopover
              headings={docMeta.headings}
              activeHeadingId={activeHeadingId}
              onSelectHeading={handleSelectHeading}
            />
            <ReaderTypographyPopover />
          </>
        ) : null}
        <button type="button" className={button} title="@引用" aria-label="@引用" onClick={onQuote}><AtSign className="size-3.5" /></button>
        <button type="button" className={button} title="复制路径" aria-label="复制路径"
          onClick={() => void navigator.clipboard.writeText(displayPath).then(() => ui().pushToast('已复制路径'), () => ui().pushToast('复制路径失败', 'error'))}><Copy className="size-3.5" /></button>
        {!hideCollapseButton ? (
          <button type="button" className={button} title="收起预览" aria-label="收起预览"
            onClick={() => ui().collapsePaneSheet(paneIdx)}><ChevronsRight className="size-4" /></button>
        ) : null}
      </div>
      {isMarkdownFile && markdownDraft?.saveState === 'conflict' ? (
        <div
          data-slot="markdown-conflict-banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-amber/12 px-3 py-1.5 text-xs text-foreground select-none"
        >
          <span>文件已被其他程序或助手修改</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-slot="markdown-conflict-view-diff-btn"
              className="rounded border border-border bg-background px-2 py-0.5 text-[11px] tx-fast cursor-pointer hover:bg-accent"
              onClick={() => setConflictDiffOpen(true)}
            >
              查看差异
            </button>
            <button
              type="button"
              data-slot="markdown-conflict-load-remote-btn"
              className="rounded border border-border bg-background px-2 py-0.5 text-[11px] tx-fast cursor-pointer hover:bg-accent"
              onClick={handleLoadRemoteMarkdown}
            >
              加载最新版本
            </button>
            <button
              type="button"
              data-slot="markdown-conflict-force-save-btn"
              className="rounded bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
              onClick={() => void handleSaveMarkdown({ forceOverwrite: true })}
            >
              保留我的修改
            </button>
          </div>
        </div>
      ) : null}
      {isMarkdownFile && markdownDraft?.saveState === 'deleted' ? (
        <div
          data-slot="markdown-deleted-banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-destructive/10 px-3 py-1.5 text-xs text-foreground select-none"
        >
          <span>文件已在磁盘移除，本地修改已完整保留。</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-slot="markdown-deleted-copy-btn"
              className="rounded border border-border bg-background px-2 py-0.5 text-[11px] tx-fast cursor-pointer hover:bg-accent"
              onClick={() =>
                void navigator.clipboard
                  .writeText(markdownDraft.draftContent)
                  .then(() => ui().pushToast('已复制全部内容'), () => ui().pushToast('复制失败', 'error'))
              }
            >
              复制全部内容
            </button>
            <button
              type="button"
              data-slot="markdown-deleted-recreate-btn"
              className="rounded bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
              onClick={() => void handleSaveMarkdown({ createIfMissing: true })}
            >
              重新写入保存
            </button>
          </div>
        </div>
      ) : null}
      {!isMarkdownFile && saveConflict ? (
        <div
          data-slot="source-editor-conflict-banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-amber/12 px-3 py-1.5 text-xs text-foreground"
        >
          <span>文件在磁盘上已被其他操作更新，避免覆盖未先同步的变更。</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="rounded border border-border bg-background px-2 py-0.5 text-[11px] tx-fast cursor-pointer hover:bg-accent"
              onClick={() => {
                setSaveConflict(false);
                retry();
              }}
            >
              重新加载
            </button>
            <button
              type="button"
              className="rounded bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
              onClick={() => void handleSaveSource(true)}
            >
              覆盖保存
            </button>
          </div>
        </div>
      ) : null}
      <div ref={scrollContainerRef} className="min-h-0 flex-1 overflow-auto select-text">
        {!contentReady ? (
          <SheetContentLoading
            variant={loadingVariant}
            label={currentMode === 'diff' ? '正在读取差异…' : '正在读取文件…'}
          />
        ) : currentMode === 'diff' ? (
          diffError !== null && !diff ? <FileLoadError centered operation="diff" message={diffError} onRetry={() => setDiffAttempt((id) => id + 1)} />
            : !diff ? <SheetContentLoading variant="diff" label="正在读取差异…" />
            : diff.isBinary ? <p className="p-3 text-sm">不支持的文件属性 · 二进制文件</p>
            : <><DiffViewer filePath={path} diff={diff.unifiedDiff} hideHeader />
              {diff.truncated && <p className="p-3 text-xs text-muted-foreground">差异已截断</p>}</>
        ) : (
          <>
            {error && !error.append && <FileLoadError centered operation="preview" message={error.message} onRetry={retry} />}
            {!preview && !error && (
              unsupported ? (
                <p className="p-3 text-sm text-muted-foreground">
                  当前服务版本仅支持路径补全，升级后可预览文件。
                </p>
              ) : (
                <SheetContentLoading variant={loadingVariant} label="正在读取文件…" />
              )
            )}
            {preview && (image && currentMode === 'render' && preview.binaryObjectUrl ? (
              <div className="flex min-h-full flex-col">
                <div className="flex items-center justify-end gap-2 px-3 py-2 text-xs text-muted-foreground">
                  <span>{dimensions} · {preview.totalBytes.toLocaleString()} B</span>
                  <button type="button" className={button} onClick={() => setActualSize((prev) => !prev)}>
                    {actualSize ? '适应窗口' : '1:1'}
                  </button>
                </div>
                <div className="flex min-h-48 flex-1 items-center justify-center overflow-auto p-4 bg-[repeating-conic-gradient(var(--muted)_0%_25%,transparent_0%_50%)] bg-[length:18px_18px]">
                  <img alt={path} src={preview.binaryObjectUrl} className={actualSize ? 'max-w-none' : 'max-h-[70vh] max-w-full object-contain'}
                    onLoad={({ currentTarget: img }) => setDimensions(`${img.naturalWidth} × ${img.naturalHeight}`)} />
                </div>
              </div>
            ) : preview.isBinary ? (
              <dl className="space-y-1 p-4 text-sm">
                <dt>不支持的文件属性</dt>
                <dd className="text-muted-foreground">{preview.detectedMime} · {preview.totalBytes.toLocaleString()} B</dd>
                {preview.truncated && <dd className="text-muted-foreground">文件超过预览大小上限</dd>}
                {preview.binaryObjectUrl && <dd><button className={button} type="button"
                  onClick={() => ui().setPaneFsViewMode(paneIdx, 'render')}>查看图片</button></dd>}
              </dl>
            ) : isMarkdownRender ? (
              canEditMarkdownRender ? (
                <React.Suspense
                  fallback={<SheetContentLoading variant="document" label="正在准备编辑画布…" />}
                >
                  <LazyMarkdownWysiwygEditor
                    key={docKey}
                    value={markdownText}
                    filePath={path}
                    workspaceRoot={root}
                    preset={markdownPreset}
                    scale={markdownScale}
                    comments={filePendingReviews}
                    onChange={handleMarkdownDraftChange}
                    onSave={() => void handleSaveMarkdown()}
                    onAddComment={handleAddParagraphComment}
                    onRemoveComment={handleRemoveSourceComment}
                    onMetaChange={handleDocumentMetaChange}
                    revealRequest={revealMarkdownBlockRequest}
                    onRevealHandled={(nonce) =>
                      useWorkspaceStore.getState().clearRevealMarkdownBlockRequest(nonce)
                    }
                    className="p-5 pl-2"
                  />
                </React.Suspense>
              ) : (
                <div className="p-5 pl-2">
                  <ReadonlyParagraphGutter
                    key={docKey}
                    content={preview.textContent}
                    filePath={path}
                    workspaceRoot={isExternal ? undefined : root}
                    preset={markdownPreset}
                    scale={markdownScale}
                    comments={filePendingReviews}
                    onAddComment={handleAddParagraphComment}
                    onRemoveComment={handleRemoveSourceComment}
                    onMetaChange={handleDocumentMetaChange}
                    highlightBlock={
                      revealMarkdownBlockRequest &&
                      revealMarkdownBlockRequest.filePath === path &&
                      (!revealMarkdownBlockRequest.workspaceRoot ||
                        revealMarkdownBlockRequest.workspaceRoot === root)
                        ? revealMarkdownBlockRequest.startBlock
                        : null
                    }
                  />
                </div>
              )
            ) : isEditingSource ? (
              <WorkspaceSourceEditor
                filePath={path}
                value={sourceEditorText}
                onChange={handleSourceChange}
                onSave={() => void handleSaveSource(false)}
                saving={effectiveSaving}
                comments={filePendingReviews}
                onAddComment={handleAddSourceComment}
                onQuoteLines={handleQuoteCodeLines}
                onRemoveComment={handleRemoveSourceComment}
                openCommentRequest={openCommentSeq}
              />
            ) : (
              <CodeBlock
                code={preview.textContent}
                filename={path}
                hideFilename
                hideHeader
                surface="background"
                wrapLines={effectiveSourceWrap}
                defaultExpanded
                className="rounded-none border-0"
                onQuoteLines={handleQuoteCodeLines}
                extraLineAnnotations={codeBlockCommentAnnotations}
                renderExtraAnnotation={({ metadata }) => {
                  const item = metadata as PendingReviewComment | undefined;
                  if (!item) return null;
                  return (
                    <SourceInlineCommentCard
                      comment={item}
                      onRemove={handleRemoveSourceComment}
                    />
                  );
                }}
                renderSelectionAnnotation={({ startLine, endLine, snippet, clearSelection }) => (
                  <div className="p-2">
                    <SourceReviewDraftDialog
                      filePath={path}
                      startLine={startLine}
                      endLine={endLine}
                      canAddPendingReview={!isExternal}
                      onSubmitComment={(commentText) => {
                        handleAddSourceComment({ startLine, endLine }, commentText);
                        clearSelection();
                      }}
                      onQuoteToChat={() => {
                        handleQuoteCodeLines(startLine, endLine, snippet);
                        clearSelection();
                      }}
                      onClose={clearSelection}
                    />
                  </div>
                )}
              />
            ))}
            {error?.append && <FileLoadError operation="append" message={error.message} onRetry={retry} />}
            {!error && preview?.truncated && !preview.isBinary && <button type="button" className="m-3 rounded border border-border px-3 py-1.5 text-xs hover:bg-accent"
              disabled={appending} onClick={() => void loadNext()}>
              {appending ? '正在读取…' : '继续加载后续 256 KiB'}
            </button>}
          </>
        )}
      </div>
      {rootPendingReviews.length > 0 ? (
        <div className="shrink-0 border-t border-border/70 bg-background/95 p-2">
          <PendingReview
            comments={rootPendingReviews}
            onJump={(comment) => {
              void jumpToPendingReviewComment(comment, {
                preferredPaneIdx: paneIdx,
                currentRoot: root,
              });
            }}
            open={reviewDockOpen}
            setOpen={setReviewDockOpen}
            sending={sendingReview}
            setSending={setSendingReview}
          />
        </div>
      ) : null}
      {isMarkdownFile && markdownDraft?.saveState === 'conflict' ? (
        <MarkdownConflictDiffDialog
          open={conflictDiffOpen}
          onOpenChange={setConflictDiffOpen}
          filePath={path}
          remoteContent={markdownDraft.latestRemoteContent ?? preview?.textContent ?? ''}
          draftContent={markdownDraft.draftContent}
          onForceSave={() => void handleSaveMarkdown({ forceOverwrite: true })}
          onLoadRemote={handleLoadRemoteMarkdown}
        />
      ) : null}
    </div>
  );
}

// ==============================
// 私有阅读排版快捷浮层与路径辅助
// ==============================

const PRESET_OPTIONS: ReadonlyArray<{ readonly value: MarkdownTypographyPreset; readonly label: string }> = [
  { value: 'crisp', label: '清朗现代' },
  { value: 'editorial', label: '纸墨书卷' },
  { value: 'compact', label: '紧凑工程' },
];

const SCALE_OPTIONS: ReadonlyArray<{ readonly value: MarkdownReadingScale; readonly label: string }> = [
  { value: 'sm', label: '紧凑' },
  { value: 'md', label: '标准' },
  { value: 'lg', label: '舒展' },
];

function ReaderTypographyPopover() {
  const [open, setOpen] = React.useState(false);
  const countedRef = React.useRef(false);

  const preset = useUiStore((s) => s.markdownPreset);
  const setPreset = useUiStore((s) => s.setMarkdownPreset);
  const scale = useUiStore((s) => s.markdownScale);
  const setScale = useUiStore((s) => s.setMarkdownScale);
  const codeWrap = useUiStore((s) => s.codeWrap);
  const setCodeWrap = useUiStore((s) => s.setCodeWrap);
  const markdownAutoSave = useUiStore((s) => s.markdownAutoSave);
  const setMarkdownAutoSave = useUiStore((s) => s.setMarkdownAutoSave);

  const syncOpenCount = React.useCallback((nextOpen: boolean) => {
    if (nextOpen && !countedRef.current) {
      countedRef.current = true;
      useUiStore.getState().adjustPopoverOpenCount(1);
    } else if (!nextOpen && countedRef.current) {
      countedRef.current = false;
      useUiStore.getState().adjustPopoverOpenCount(-1);
    }
  }, []);

  React.useEffect(() => {
    return () => {
      if (countedRef.current) {
        countedRef.current = false;
        useUiStore.getState().adjustPopoverOpenCount(-1);
      }
    };
  }, []);

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        syncOpenCount(next);
      }}
    >
      <Popover.Trigger
        type="button"
        title="排版偏好"
        aria-label="排版偏好"
        data-slot="reader-typography-trigger"
        className={cn(button, open && 'bg-accent text-foreground')}
      >
        <SlidersHorizontal className="size-3.5" strokeWidth={1.75} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6} className="z-[var(--z-popover)]">
          <Popover.Popup
            data-slot="reader-typography-popover"
            className="w-64 space-y-3 rounded-xl border border-popover-border bg-popover p-3 text-popover-foreground shadow-lg outline-none"
          >
            <div className="space-y-1.5">
              <div className="text-[11.5px] font-medium text-muted-foreground">排版风格</div>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-0.5">
                {PRESET_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setPreset(opt.value)}
                    className={cn(
                      'rounded-md py-1 text-[11.5px] tx-fast cursor-pointer',
                      preset === opt.value
                        ? 'bg-card font-medium text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11.5px] font-medium text-muted-foreground">阅读字号</div>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-0.5">
                {SCALE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setScale(opt.value)}
                    className={cn(
                      'rounded-md py-1 text-[11.5px] tx-fast cursor-pointer',
                      scale === opt.value
                        ? 'bg-card font-medium text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-2.5">
              <span className="text-[12px] text-foreground">代码自动换行</span>
              <button
                type="button"
                role="switch"
                aria-checked={codeWrap}
                aria-label="代码自动换行"
                onClick={() => setCodeWrap(!codeWrap)}
                className={cn(
                  'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border p-0.5 tx-fast cursor-pointer',
                  codeWrap ? 'border-primary bg-primary' : 'border-input bg-muted',
                )}
              >
                <span
                  className={cn(
                    'block size-3.5 rounded-full bg-card shadow-xs transition-transform duration-150',
                    codeWrap ? 'translate-x-4' : 'translate-x-0',
                  )}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[12px] text-foreground">自动保存</span>
              <button
                type="button"
                role="switch"
                aria-checked={markdownAutoSave}
                aria-label="自动保存"
                data-slot="reader-autosave-switch"
                onClick={() => setMarkdownAutoSave(!markdownAutoSave)}
                className={cn(
                  'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border p-0.5 tx-fast cursor-pointer',
                  markdownAutoSave ? 'border-primary bg-primary' : 'border-input bg-muted',
                )}
              >
                <span
                  className={cn(
                    'block size-3.5 rounded-full bg-card shadow-xs transition-transform duration-150',
                    markdownAutoSave ? 'translate-x-4' : 'translate-x-0',
                  )}
                />
              </button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function dirnamePosix(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx <= 0 ? '' : normalized.slice(0, idx);
}
