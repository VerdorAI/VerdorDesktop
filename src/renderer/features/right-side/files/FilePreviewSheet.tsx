/**
 * `[Renderer]` 右侧协作面板工作区文件与仓库外只读文件详情预览/编辑抽屉组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0010`、`design/0055`、`design/0059`、`design/0071`、`spec/0007`、`spec/0008`
 * 及 `incidents/0017`：
 * - 统一承载源码（CodeMirror 6）、Markdown 渲染/双态编辑、SVG/图片预览与内联 Diff 视图；
 * - 遵循 `incidents/0017` 草稿边界：只读预览阶段不写入 `fileDrafts` 脏草稿，卸载时清理无变更草稿避免残留；
 * - 支持全文件页内查找、禅模式预览最大化（`BUG 0178`）、写盘冲突对比弹窗与段落/行级审阅批注联动。
 */

import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import { AnimatePresence, m } from 'motion/react';
import {
  AtSign,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronsRight,
  ClipboardCopy,
  Copy,
  Maximize2,
  MessageSquarePlus,
  MessageSquareQuote,
  Minimize2,
  PanelRightOpen,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  WrapText,
} from 'lucide-react';
import {
  PROSE_FONT_SIZE_MAX,
  PROSE_FONT_SIZE_MIN,
} from '@shared/font-sanitize';
import {
  hasArtifactsV1Capability,
  type CommentThreadDto,
} from '@shared/types/artifact';
import type { GetFileDiffContentsResponse__Output } from '@shared/types/index';
import type { CodeEditorFindHandle } from '@/components/code-editor';
import type {
  DiffLayoutMode,
  RibbonDiffEditorHandle,
} from '@/components/code-editor/diff/types';
import { DiffViewer } from '@/components/common/DiffViewer';
import { SettingsNumberStepper } from '@/features/settings/components/SettingRow';
import {
  FloatingFindBar,
  useSheetFindController,
  type SheetFindViewMode,
} from '@/components/find-bar';
import { FileTypeColorIcon } from '@/components/icons';
import {
  DocumentTocPopover,
  MarkdownHostRuntimeContext,
  type MarkdownDocumentMeta,
  type MarkdownHostRuntimeContextValue,
  type TocHeading,
} from '@/components/markdown';
import { ReadonlyParagraphGutter } from '@/components/markdown-editor/ReadonlyParagraphGutter';
import type { ParagraphReviewDraftTarget } from '@/components/markdown-editor/ReviewDraftPopover';
import { LocalFileActionsMenuButton } from '@/components/ui/local-file-actions-menu';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { resolvePhysicalLocalPath, useCanOpenLocalFiles } from '@/lib/localFileActions';
import {
  EASE_OUT_EXPO,
  TRANSITION_REDUCED_FADE,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { useDeferredMount } from '@/lib/asyncRender';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { commentTargetKey, useArtifactStore } from '@/stores/artifact.store';
import { useConnectionStore } from '@/stores/connection.store';
import {
  resolveSessionMounts,
  sanitizeWorkspaceRpcRoot,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import {
  useUiStore,
  type ResolvedMotionMode,
  type RightPaneState,
} from '@/stores/ui.store';
import {
  fileDiffKey,
  filterComposerQuotesForSession,
  filterPendingReviewsForSession,
  isReviewCommentsQuote,
  normalizeReviewPath,
  useWorkspaceStore,
  workspaceCacheKey,
} from '@/stores/workspace.store';
import { dirnameExternalPath } from '@/stores/workspace/pathResolver';
import { UnifiedCommentThreadPopover } from '../artifacts/UnifiedCommentThreadPopover';
import { buildWorkspaceFileTargetId } from '../artifacts/viewer-types';
import { FileLoadError } from '../FileLoadError';
import {
  jumpToPendingReviewComment,
  PendingReview,
  projectArtifactThreadToPendingReview,
} from '../git/PendingReview';
import {
  isWholeFileSingleSideDiff,
  resolveDiffHiddenGate,
} from '../git/diffDisplayPolicy';
import { SheetContentLoading } from '../SheetContentLoading';
import { useSheetExpandPhaseContext } from '../sheetExpandPhase';
import { FileConflictDiffDialog } from './FileConflictDiffDialog';
import {
  getFilePreviewKind,
  splitFileBreadcrumbDiff,
  useTransientLocalBlur,
  useWorkspaceFile,
} from './filePreview';

/** 按需异步分包懒加载 TipTap 混合块级 Markdown 编辑器，确保首屏与聊天区零 `@tiptap/*` 体积渗入。 */
const LazyMarkdownWysiwygEditor = React.lazy(() => import('@/components/markdown-editor'));

/** 按需异步分包懒加载统一 CodeMirror 6 代码编辑器，确保首屏零 `@codemirror/*`/`@lezer/*` 体积渗入。 */
const LazyUnifiedCodeEditor = React.lazy(() => import('@/components/code-editor'));

/** 按需异步分包懒加载 JetBrains 风格双栏连接带代码差异编辑器（`design/0103`）。 */
const LazyRibbonDiffEditor = React.lazy(() =>
  import('@/components/code-editor/diff').then((m) => ({ default: m.RibbonDiffEditor })),
);

const button = 'rounded px-1.5 py-1 hover:bg-accent disabled:opacity-40';
const EMPTY_UNIFIED_THREADS: readonly CommentThreadDto[] = [];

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
  /** 右侧文件树当前是否处于折叠收纳态（为真时在预览头部显示「展开文件树」按钮，`BUG 0178`）。 */
  isTreeCollapsed?: boolean;
  /** 点击「展开文件树」按钮回调。 */
  onExpandTree?: () => void;
  /** 当前文件预览是否处于应用内最大化聚焦浏览态（`BUG 0178`）。 */
  isMaximized?: boolean;
  /** 点击进入或退出应用内最大化浏览按钮回调（移动视口不传以自动隐藏）。 */
  onToggleMaximize?: () => void;
  /** 是否禁用内联审阅批注（Welcome 主目录或无关联会话时关闭批注，但保留常规编辑与保存）。 */
  disableReviewComments?: boolean;
}

/** `[Renderer]` 右侧栏多模态文件精读 Sheet（统一一体化代码编辑、Git Diff、Markdown 精读与安全图片预览）。 */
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
  isTreeCollapsed = false,
  onExpandTree,
  isMaximized = false,
  onToggleMaximize,
  disableReviewComments = false,
}: FilePreviewSheetProps) {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const { contentReady: expandContentReady } = useSheetExpandPhaseContext();
  const reviewDisabled = isExternal || disableReviewComments;
  const kind = getFilePreviewKind(path);
  const canRender = kind !== 'source';
  const effectiveHasDiff = !isExternal && hasDiff;
  const currentMode =
    (mode === 'diff' && !effectiveHasDiff) || (mode === 'render' && !canRender) ? 'source' : mode;
  const image = kind === 'image' || kind === 'svg';
  const isMarkdownRender = currentMode === 'render' && kind === 'markdown';
  const loadingVariant = currentMode === 'diff' ? 'diff' : isMarkdownRender ? 'document' : 'code';

  const { preview, unsupported, error, appending, loadNext, retry } = useWorkspaceFile(
    root,
    currentMode !== 'diff' ? path : null,
    image,
    isExternal,
  );
  const diffCacheKey = isExternal ? null : fileDiffKey(root, path, staged);
  const storeDiff = useWorkspaceStore((state) =>
    diffCacheKey ? state.fileDiffCache[diffCacheKey] : undefined,
  );
  const gitChangeOldPath = useWorkspaceStore((state) => {
    if (!root || isExternal) return '';
    const status = state.gitStatusByRoot[root] ?? (state.gitStatusRoot === root ? state.gitStatus : null);
    return status?.changes?.find((entry) => entry.path === path)?.oldPath ?? '';
  });
  const [diffAttempt, setDiffAttempt] = React.useState(0);
  const [diffError, setDiffError] = React.useState<string | null>(null);
  // BUG 0175：同文件 Diff 视图在后台重拉期间保留最近一次有效 diff，杜绝单帧 undefined 卸载与滚动重置。
  const lastValidDiffRef = React.useRef<{ readonly key: string; readonly diff: NonNullable<typeof storeDiff> } | null>(null);
  if (!diffCacheKey || diffError !== null) {
    lastValidDiffRef.current = null;
  } else if (storeDiff) {
    lastValidDiffRef.current = { key: diffCacheKey, diff: storeDiff };
  } else if (lastValidDiffRef.current && lastValidDiffRef.current.key !== diffCacheKey) {
    lastValidDiffRef.current = null;
  }
  const diff =
    storeDiff ??
    (diffError === null && diffCacheKey && lastValidDiffRef.current?.key === diffCacheKey
      ? lastValidDiffRef.current.diff
      : undefined);
  const [actualSize, setActualSize] = React.useState(false);
  const [dimensions, setDimensions] = React.useState('');
  const docKey = workspaceCacheKey(root, path);
  // 同 Sheet 内切换重型大源码（>16 KiB）、Markdown 精读或 Diff 视图时先让出首帧绘制顶栏与面包屑，下一帧再异步挂载编辑器/渲染正文。
  const isHeavyPreviewContent =
    currentMode === 'diff' ||
    isMarkdownRender ||
    (preview?.textContent?.length ?? 0) > 16 * 1024;
  const fileSwitchReady = useDeferredMount(`${docKey}::${currentMode}`, {
    immediate: !isHeavyPreviewContent,
  });
  const contentReady = expandContentReady && fileSwitchReady;
  const ui = useUiStore.getState;
  const markdownScale = useUiStore((state) => state.markdownScale);
  const markdownAutoSave = useUiStore((state) => state.markdownAutoSave);
  const sourceAutoSave = useUiStore((state) => state.sourceAutoSave);
  const globalCodeWrap = useUiStore((state) => state.codeWrap);
  const resolvedMotionMode = useUiStore((state) => state.resolvedMotionMode);
  const isWindowVisible = useUiStore((state) => state.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const supportsFileWriteRpc = useWorkspaceStore((state) => state.supportsFileWriteRpc);
  const fileDraft = useWorkspaceStore((state) => state.fileDrafts[docKey]);
  const revealMarkdownBlockRequest = useWorkspaceStore((state) => state.revealMarkdownBlockRequest);
  const revealSourceLineRequest = useWorkspaceStore((state) => state.revealSourceLineRequest);
  const [copiedContent, setCopiedContent] = React.useState(false);
  const copiedContentTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [conflictDiffOpen, setConflictDiffOpen] = React.useState(false);
  const [openCommentSeq, setOpenCommentSeq] = React.useState(0);
  const [unifiedCommentsOpen, setUnifiedCommentsOpen] = React.useState(false);
  const [reviewDockOpen, setReviewDockOpen] = React.useState(false);
  const [sendingReview, setSendingReview] = React.useState(false);
  const sheetRootRef = React.useRef<HTMLDivElement | null>(null);
  const codeFindHandleRef = React.useRef<CodeEditorFindHandle | null>(null);
  const ribbonDiffHandleRef = React.useRef<RibbonDiffEditorHandle | null>(null);
  const [diffContents, setDiffContents] = React.useState<GetFileDiffContentsResponse__Output | null>(
    null,
  );
  const [diffGateRevealed, setDiffGateRevealed] = React.useState(false);
  const [diffLayoutMode, setDiffLayoutMode] = React.useState<DiffLayoutMode>('ribbon');
  const [ribbonContentSeq, setRibbonContentSeq] = React.useState(0);
  const [hasEditorSelection, setHasEditorSelection] = React.useState(false);
  const hasBlockingModalOpen = useUiStore(
    (state) => state.settingsModalOpen || state.commandPaletteOpen || state.diagnosticsModalOpen,
  );

  const activeSessionId = useSessionStore((state) => state.activeSessionId);
  const activeSessionObj = useSessionStore((state) => state.view.session);
  const connectionState = useConnectionStore((state) => state.connection);
  const sessionNodeId = useSessionStore((state) => state.activeSessionKey?.nodeId ?? null);
  const focusedNodeId = useConnectionStore((state) => state.focusedNodeId ?? state.activeNodeId);
  const targetLocalNodeId = sessionNodeId ?? focusedNodeId;
  const canOpenLocalFiles = useCanOpenLocalFiles(targetLocalNodeId);
  const projectsById = useProjectStore((state) => state.projectsById);
  const registeredRepos = useProjectStore((state) => state.registeredRepos);
  const allPendingReviews = useWorkspaceStore((state) => state.pendingReviewComments);
  const composerQuotes = useWorkspaceStore((state) => state.composerQuotes);
  const unsentSessionArtifactThreads = useArtifactStore((state) => {
    const sid = (activeSessionId ?? '').trim();
    return sid ? state.unsentCommentsBySession[sid] : undefined;
  });
  const sessionPendingReviews = React.useMemo(
    () => filterPendingReviewsForSession(allPendingReviews, activeSessionId),
    [allPendingReviews, activeSessionId],
  );
  const filePendingReviews = React.useMemo(
    () => sessionPendingReviews.filter((c) => c.workspaceRoot === root && c.filePath === path),
    [sessionPendingReviews, root, path],
  );
  const rootPendingReviews = React.useMemo(
    () => sessionPendingReviews.filter((c) => c.workspaceRoot === root),
    [sessionPendingReviews, root],
  );
  const hasUnsentArtifactReviews = React.useMemo(() => {
    const sid = (activeSessionId ?? '').trim();
    if (!sid || !unsentSessionArtifactThreads?.length) return false;
    const stagedThreadIds = new Set<string>();
    for (const quote of filterComposerQuotesForSession(composerQuotes, sid)) {
      if (!isReviewCommentsQuote(quote) || !quote.reviewItems?.length) continue;
      for (const item of quote.reviewItems) {
        if (item.threadId?.trim()) {
          stagedThreadIds.add(item.threadId.trim());
        }
      }
    }
    return unsentSessionArtifactThreads.some(
      (thread) =>
        thread.targetKind === 'ARTIFACT' &&
        !stagedThreadIds.has(thread.threadId.trim()) &&
        projectArtifactThreadToPendingReview(thread, undefined, sid) !== null,
    );
  }, [activeSessionId, composerQuotes, unsentSessionArtifactThreads]);

  const isMarkdownFile = kind === 'markdown';
  const unifiedCommentsSupported = Boolean(
    !reviewDisabled &&
      isMarkdownFile &&
      connectionState.status === 'connected' &&
      hasArtifactsV1Capability(connectionState.handshake?.capabilities) &&
      getVerdorClient().artifact,
  );

  const workspaceCommentTarget = React.useMemo(() => {
    if (!unifiedCommentsSupported) {
      return { targetId: '', mountId: '', repoId: '' };
    }
    const cleanRoot = sanitizeWorkspaceRpcRoot(root);
    const normRoot = normalizeReviewPath(cleanRoot);
    const mounts = resolveSessionMounts(activeSessionObj, projectsById);
    const matchedMount = mounts.find(
      (m) =>
        normalizeReviewPath(sanitizeWorkspaceRpcRoot(m.activeTargetPath || m.originRootPath || '')) ===
        normRoot,
    );
    let repoId = matchedMount?.repoId ?? '';
    if (!repoId && normRoot) {
      const matchedRepo = registeredRepos.find(
        (repo) => normalizeReviewPath(repo.originRootPath || '') === normRoot,
      );
      repoId = matchedRepo?.repoId ?? '';
    }
    return {
      targetId: buildWorkspaceFileTargetId({
        repoId,
        workspaceRoot: cleanRoot || root,
        relativePath: path,
      }),
      mountId: matchedMount?.mountId ?? '',
      repoId,
    };
  }, [activeSessionObj, path, projectsById, registeredRepos, root, unifiedCommentsSupported]);

  const workspaceCommentKey = workspaceCommentTarget.targetId
    ? commentTargetKey('WORKSPACE_FILE', workspaceCommentTarget.targetId)
    : '';
  const unifiedFileThreads = useArtifactStore((state) =>
    workspaceCommentKey ? (state.commentsByTargetKey[workspaceCommentKey] ?? EMPTY_UNIFIED_THREADS) : EMPTY_UNIFIED_THREADS,
  );

  // `artifacts.v1` 节点打开工作区 Markdown 文件时自动加载持久化评论线程；旧版 Daemon 保持原内存流零倒退。
  React.useEffect(() => {
    if (!unifiedCommentsSupported || !workspaceCommentTarget.targetId) return;
    void useArtifactStore.getState().loadCommentThreads({
      targetKind: 'WORKSPACE_FILE',
      targetId: workspaceCommentTarget.targetId,
      includeResolved: true,
    });
  }, [unifiedCommentsSupported, workspaceCommentTarget.targetId]);

  const syncWorkspaceUnsentAfterCommentMutation = React.useCallback(() => {
    const sid = (activeSessionId ?? '').trim();
    if (!sid || !unifiedCommentsSupported) return;
    void useWorkspaceStore.getState().syncUnsentWorkspaceCommentsFromDaemon(sid);
  }, [activeSessionId, unifiedCommentsSupported]);
  const isCompleteReadableFile = Boolean(
    preview && !preview.isBinary && !preview.truncated && preview.loadedFromStart !== false,
  );
  // 统一可写判定：工作区完整未截断且从开头连续载入的文本文件，且当前后台服务支持写盘 RPC。
  const canWrite = Boolean(!isExternal && isCompleteReadableFile && supportsFileWriteRpc !== false);
  const canEditMarkdownRender = isMarkdownRender && isMarkdownFile && canWrite;
  const isUnifiedSourceView = Boolean(currentMode === 'source' && preview && !preview.isBinary);
  const previewHiddenGate = React.useMemo(
    () =>
      currentMode === 'diff'
        ? resolveDiffHiddenGate({
            diffAdditions: diff?.additions,
            diffDeletions: diff?.deletions,
            contents: diffContents,
            revealed: diffGateRevealed,
          })
        : null,
    [currentMode, diff?.additions, diff?.deletions, diffContents, diffGateRevealed],
  );
  const previewSingleSide = isWholeFileSingleSideDiff(null, diffContents);
  const canRenderRibbonDiff = Boolean(
    currentMode === 'diff' &&
      !isExternal &&
      !previewHiddenGate &&
      diffContents &&
      !diffContents.isBinary &&
      !diffContents.truncated,
  );
  const showCodeEditBar = isUnifiedSourceView;

  const isDirty = Boolean(
    !isExternal &&
      fileDraft &&
      (fileDraft.saveState === 'dirty' ||
        fileDraft.saveState === 'conflict' ||
        fileDraft.saveState === 'deleted' ||
        fileDraft.saveState === 'error'),
  );
  const effectiveSaving = Boolean(fileDraft?.inFlight || fileDraft?.saveState === 'saving');
  const activeText =
    !isExternal && fileDraft && (fileDraft.saveState !== 'saved' || fileDraft.inFlight)
      ? fileDraft.draftContent
      : (preview?.textContent ?? fileDraft?.draftContent ?? '');

  // 自动保存归属清晰唯一：.md/.mdx 受 markdownAutoSave（800ms）管控，普通源码受 sourceAutoSave（1000ms）管控。
  const autoSaveEnabled = isMarkdownFile ? markdownAutoSave : sourceAutoSave;
  const autoSaveDelayMs = isMarkdownFile ? 800 : 1000;

  React.useEffect(() => {
    setConflictDiffOpen(false);
    setCopiedContent(false);
    setDiffError(null);
    setDiffContents(null);
    setDiffGateRevealed(false);
    setDiffAttempt(0);
    setActualSize(false);
    setDimensions('');
    setOpenCommentSeq(0);
    setUnifiedCommentsOpen(false);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [docKey]);

  React.useEffect(() => {
    return () => {
      if (copiedContentTimerRef.current) {
        clearTimeout(copiedContentTimerRef.current);
      }
    };
  }, []);

  const handleCopySourceContent = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(activeText);
      setCopiedContent(true);
      ui().pushToast({
        message: t('files.preview.copiedContent'),
        level: 'success',
        dedupeKey: 'clipboard-copy',
      });
      if (copiedContentTimerRef.current) {
        clearTimeout(copiedContentTimerRef.current);
      }
      copiedContentTimerRef.current = setTimeout(() => setCopiedContent(false), 1800);
    } catch {
      ui().pushToast(t('files.preview.copyContentFailed'), 'error');
    }
  }, [activeText, t, ui]);

  // BUG 0200: 仅当该文件已存在草稿（如用户已进入编辑态或存在脏改/冲突）时同步磁盘基线，
  // 只读预览不再提前复制全文进 fileDrafts；切换文件或关闭预览时清理干净草稿，彻底消除草稿永久泄漏。
  React.useEffect(() => {
    if (!preview || preview.isBinary || isExternal) return;
    const ws = useWorkspaceStore.getState();
    if (!ws.fileDrafts[docKey]) return;
    ws.syncFileDraftBaseline(root, path, preview.textContent, preview.sha256, {
      complete: !preview.truncated && preview.loadedFromStart !== false,
      loadedFromStart: preview.loadedFromStart !== false,
    });
  }, [docKey, isExternal, path, preview, root]);

  React.useEffect(() => {
    if (isExternal || !root || !path) return;
    return () => {
      const ws = useWorkspaceStore.getState();
      const draft = ws.fileDrafts[docKey];
      if (
        draft &&
        draft.saveState === 'saved' &&
        !draft.inFlight &&
        draft.draftContent === draft.savedContent
      ) {
        ws.clearFileDraft(root, path);
      }
    };
  }, [docKey, isExternal, path, root]);

  // 单文件唯一自动保存定时器（conflict/deleted/error 态自动暂停）。
  React.useEffect(() => {
    if (!canWrite || !autoSaveEnabled) return;
    if (!fileDraft || fileDraft.saveState !== 'dirty' || fileDraft.inFlight) return;
    const timer = window.setTimeout(() => {
      void useWorkspaceStore.getState().saveFileDraft(root, path);
    }, autoSaveDelayMs);
    return () => window.clearTimeout(timer);
  }, [
    autoSaveDelayMs,
    autoSaveEnabled,
    canWrite,
    fileDraft?.draftRevision,
    fileDraft?.inFlight,
    fileDraft?.saveState,
    path,
    root,
  ]);

  const handleDraftChange = React.useCallback(
    (nextText: string) => {
      if (!canWrite) return;
      const baseSha = fileDraft?.baseSha256 || preview?.sha256 || '';
      const savedContent = fileDraft?.savedContent ?? (preview?.textContent ?? '');
      useWorkspaceStore.getState().updateFileDraft(root, path, nextText, baseSha, savedContent);
    },
    [
      canWrite,
      fileDraft?.baseSha256,
      fileDraft?.savedContent,
      path,
      preview?.sha256,
      preview?.textContent,
      root,
    ],
  );

  const handleSaveFile = React.useCallback(
    async (opts?: { readonly forceOverwrite?: boolean; readonly createIfMissing?: boolean }) => {
      if (!canWrite || isExternal) return;
      const res = await useWorkspaceStore.getState().saveFileDraft(root, path, opts);
      if (res.ok) {
        ui().pushToast(t('files.preview.savedToast'), 'success');
      } else if (res.conflict) {
        ui().pushToast(t('files.preview.conflictToast'), 'error');
      } else if (res.deleted) {
        ui().pushToast(t('files.preview.deletedToast'), 'error');
      } else if (res.unimplemented) {
        ui().pushToast(t('files.preview.writeUnsupportedToast'), 'info');
      } else if (res.error) {
        ui().pushToast(res.error, 'error');
      }
    },
    [canWrite, isExternal, path, root, t, ui],
  );

  const handleLoadRemoteFile = React.useCallback(() => {
    if (!fileDraft) {
      retry();
      return;
    }
    const remoteContent = fileDraft.latestRemoteContent ?? preview?.textContent ?? '';
    const remoteSha = fileDraft.latestRemoteSha256 ?? preview?.sha256 ?? '';
    if (remoteSha) {
      useWorkspaceStore.getState().acceptFileDraftRemote(root, path, remoteContent, remoteSha);
      ui().pushToast(t('files.preview.loadedLatestToast'));
    } else {
      retry();
    }
  }, [fileDraft, path, preview?.sha256, preview?.textContent, retry, root, t, ui]);

  const handleDiscardDraft = React.useCallback(() => {
    if (!preview || isExternal) return;
    useWorkspaceStore.getState().discardFileDraft(root, path);
  }, [isExternal, path, preview, root]);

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
      ui().pushToast(t('files.preview.addedReviewToast'));
    },
    [path, root, t, ui],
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
      ui().pushToast(t('files.preview.addedReviewToast'));
    },
    [path, root, t, ui],
  );

  const handleUpdateSourceComment = React.useCallback((id: string, comment: string) => {
    useWorkspaceStore.getState().updatePendingReviewComment(id, comment);
  }, []);

  const handleRemoveSourceComment = React.useCallback((id: string) => {
    useWorkspaceStore.getState().removePendingReviewComment(id);
  }, []);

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
    if (!root || isExternal || currentMode !== 'diff' || storeDiff) return;
    let cancelled = false;
    void useWorkspaceStore.getState().loadFileDiff(root, path, staged).catch((err: unknown) => {
      if (!cancelled) setDiffError(String(err));
    });
    return () => {
      cancelled = true;
    };
  }, [root, path, staged, isExternal, currentMode, storeDiff, diffAttempt]);

  // 全量双侧原文拉取（支持 JetBrains 连接带与工作树直编；旧 Daemon UNIMPLEMENTED 静默回退 GetFileDiff）
  React.useEffect(() => {
    if (!root || isExternal || currentMode !== 'diff') {
      setDiffContents(null);
      return;
    }
    let cancelled = false;
    void useWorkspaceStore
      .getState()
      .loadFileDiffContents({
        workspaceRoot: root,
        relativePath: path,
        staged,
        oldRelativePath: gitChangeOldPath,
      })
      .then((res) => {
        if (!cancelled) {
          setDiffContents(res);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDiffContents(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [root, path, staged, gitChangeOldPath, isExternal, currentMode, diffAttempt, storeDiff?.unifiedDiff]);

  const matchingSourceRevealRequest = React.useMemo(() => {
    if (
      !isUnifiedSourceView ||
      !revealSourceLineRequest ||
      revealSourceLineRequest.filePath !== path ||
      (revealSourceLineRequest.workspaceRoot && revealSourceLineRequest.workspaceRoot !== root)
    ) {
      return null;
    }
    return {
      line: revealSourceLineRequest.line,
      nonce: revealSourceLineRequest.nonce,
    };
  }, [isUnifiedSourceView, path, revealSourceLineRequest, root]);

  React.useEffect(() => {
    if (!matchingSourceRevealRequest) return;
    const nonce = matchingSourceRevealRequest.nonce;
    const timer = window.setTimeout(() => {
      useWorkspaceStore.getState().clearRevealSourceLineRequest(nonce);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [matchingSourceRevealRequest]);

  const handleSelectHeading = React.useCallback(
    (heading: TocHeading) => {
      setActiveHeadingState({ key: docKey, id: heading.id });
      const container = scrollContainerRef.current;
      const target = container
        ? container.querySelector<HTMLElement>(`[id="${CSS.escape(heading.id)}"]`)
        : document.getElementById(heading.id);
      if (!target) return;
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      target.classList.remove('verdor-md-heading-highlight');
      void target.offsetWidth;
      target.classList.add('verdor-md-heading-highlight');
    },
    [docKey],
  );

  const handleQuoteCodeLines = React.useCallback(
    (startLine: number, endLine: number, snippet: string) => {
      const normalizedStart = Math.min(startLine, endLine);
      const normalizedEnd = Math.max(startLine, endLine);
      const rangeLabel =
        normalizedEnd > normalizedStart
          ? `L${normalizedStart}–L${normalizedEnd}`
          : `L${normalizedStart}`;
      useWorkspaceStore.getState().enqueueComposerQuote({
        filePath: path,
        startLine: normalizedStart,
        endLine: normalizedEnd,
        snippet,
        label: `${path}:${rangeLabel}`,
        kind: 'code',
      });
      ui().pushToast(t('files.preview.quotedLinesToast'));
    },
    [path, t, ui],
  );

  const displayPath = isExternal ? preview?.resolvedPath || path : path;
  const quickShellWorkingDir = React.useMemo(() => {
    if (isExternal) {
      return dirnameExternalPath(preview?.resolvedPath || path) || '';
    }
    return sanitizeWorkspaceRpcRoot(root) ?? '';
  }, [isExternal, path, preview?.resolvedPath, root]);
  const activeSessionIdForQuickShell = useSessionStore((s) => s.activeSessionId);
  const activeNodeIdForQuickShell = useConnectionStore(
    (s) => s.focusedNodeId || s.activeNodeId || undefined,
  );
  const fileReaderHostRuntime = React.useMemo<MarkdownHostRuntimeContextValue>(
    () => ({
      nodeId: activeNodeIdForQuickShell,
      sessionId: activeSessionIdForQuickShell || undefined,
      workingDir: quickShellWorkingDir,
      scopeDocKey: `file:${docKey}`,
      isSessionWritable: true,
    }),
    [activeNodeIdForQuickShell, activeSessionIdForQuickShell, docKey, quickShellWorkingDir],
  );
  const pathTitle =
    isExternal && preview?.resolvedPath && preview.resolvedPath !== path
      ? t('files.preview.resolvedPathTooltip', { resolved: preview.resolvedPath, source: path })
      : displayPath;

  const showConflictBanner = Boolean(!isExternal && fileDraft?.saveState === 'conflict');
  const showDeletedBanner = Boolean(!isExternal && fileDraft?.saveState === 'deleted');
  const showTruncatedSourceFooter = Boolean(
    contentReady && isUnifiedSourceView && !error && preview?.truncated && !preview.isBinary,
  );

  // 统一文件内悬浮查找/替换控制器（覆盖源码编辑/只读源码、连接带/补丁 Diff 与 Markdown 渲染三视图，BUG 0139）。
  const activeFindHandleRef: React.RefObject<CodeEditorFindHandle | null> = canRenderRibbonDiff
    ? ribbonDiffHandleRef
    : codeFindHandleRef;
  const findViewMode: SheetFindViewMode =
    isUnifiedSourceView || canRenderRibbonDiff
      ? 'source'
      : currentMode === 'diff' && Boolean(diff && !diff.isBinary)
        ? 'diff'
        : isMarkdownRender && Boolean(preview && !preview.isBinary)
          ? 'render'
          : 'none';
  const findContentVersion = canRenderRibbonDiff
    ? `ribbon::${docKey}::${staged ? 's' : 'u'}::${diffLayoutMode}::${ribbonContentSeq}::${diffContents?.oldContent.length ?? 0}::${diffContents?.newContent.length ?? 0}`
    : findViewMode === 'source'
      ? `src::${docKey}::${activeText.length}::${fileDraft?.draftRevision ?? 0}`
      : findViewMode === 'diff'
        ? `diff::${docKey}::${staged ? 's' : 'u'}::${diff?.unifiedDiff.length ?? 0}`
        : findViewMode === 'render'
          ? `rnd::${docKey}::${activeText.length}::${canEditMarkdownRender ? 'e' : 'r'}`
          : `none::${docKey}`;
  const getFindDomRoot = React.useCallback(() => scrollContainerRef.current, []);
  const findController = useSheetFindController({
    mode: findViewMode,
    canReplace: isUnifiedSourceView && canWrite,
    contentVersion: findContentVersion,
    shortcutsEnabled: Boolean(contentReady && !hasBlockingModalOpen && !conflictDiffOpen),
    sheetRef: sheetRootRef,
    getDomRoot: getFindDomRoot,
    codeEditorHandleRef: activeFindHandleRef,
    hasEditorSelection,
  });

  return (
    <div
      ref={sheetRootRef}
      data-slot="right-files-sheet"
      className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-1 border-b border-border px-2 text-xs select-none">
        <FileTypeColorIcon filePath={path} size={15} className="shrink-0" />
        <AnimatePresence initial={false}>
          {isExternal ? (
            <ToolbarActionSlide
              key="external-badge"
              motionMode={effectiveMotionMode}
              slot="file-preview-external-badge-motion"
            >
              <span
                data-slot="file-preview-external-badge"
                className="shrink-0 rounded border border-border/80 bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground"
              >
                {t('files.preview.externalReadOnly')}
              </span>
            </ToolbarActionSlide>
          ) : null}
        </AnimatePresence>
        <FileBreadcrumbPath
          root={root}
          displayPath={displayPath}
          pathTitle={pathTitle}
          isExternal={isExternal}
        />

        {/* 动态操作区（Markdown 保存状态 / 源码编辑工具）：采用划入 + 渐入渐出，禁止整组模糊 */}
        <AnimatePresence initial={false}>
          {canEditMarkdownRender ? (
            <ToolbarActionSlide
              key="markdown-save-status"
              motionMode={effectiveMotionMode}
              slot="file-toolbar-action-motion"
            >
              <span
                data-slot="markdown-save-status"
                className={cn(
                  'inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium',
                  fileDraft?.saveState === 'conflict' || fileDraft?.saveState === 'deleted'
                    ? 'bg-amber/14 text-amber-foreground'
                    : fileDraft?.saveState === 'dirty'
                      ? 'bg-emphasis/12 text-emphasis'
                      : 'text-muted-foreground',
                )}
              >
                {fileDraft?.saveState === 'saving' || fileDraft?.inFlight
                  ? t('files.preview.saving')
                  : fileDraft?.saveState === 'conflict'
                    ? t('files.preview.modifiedElsewhere')
                    : fileDraft?.saveState === 'deleted'
                      ? t('files.preview.deletedOnDisk')
                      : fileDraft?.saveState === 'dirty'
                        ? t('files.preview.unsavedChanges')
                        : t('files.preview.saved')}
              </span>
            </ToolbarActionSlide>
          ) : null}

          {canEditMarkdownRender && (isDirty || !markdownAutoSave) ? (
            <ToolbarActionSlide
              key="markdown-save-btn"
              motionMode={effectiveMotionMode}
              slot="file-toolbar-action-motion"
            >
              <button
                type="button"
                data-slot="markdown-editor-save-btn"
                disabled={effectiveSaving || (!isDirty && markdownAutoSave)}
                title={t('files.preview.saveShortcut')}
                className={cn(
                  'inline-flex items-center gap-1 rounded px-2 py-1 text-[11.5px] font-medium tx-fast',
                  isDirty
                    ? 'bg-primary text-primary-foreground cursor-pointer hover:opacity-90 disabled:opacity-50'
                    : 'border border-border bg-secondary text-foreground cursor-pointer hover:bg-accent disabled:opacity-45',
                )}
                onClick={() => void handleSaveFile()}
              >
                <Save className="size-3" />
                <span>{effectiveSaving ? t('files.preview.savingShort') : t('common:actions.save')}</span>
              </button>
            </ToolbarActionSlide>
          ) : null}

          {showCodeEditBar && canWrite && isDirty ? (
            <ToolbarActionSlide
              key="source-dirty-badge"
              motionMode={effectiveMotionMode}
              slot="file-toolbar-action-motion"
            >
              <span
                data-slot="source-editor-dirty-badge"
                className="inline-flex shrink-0 items-center gap-1 rounded bg-emphasis/12 px-1.5 py-0.5 text-[10.5px] font-medium text-emphasis"
              >
                <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
                {t('files.preview.unsavedChanges')}
              </span>
            </ToolbarActionSlide>
          ) : null}

          {showCodeEditBar && canWrite ? (
            <ToolbarActionSlide
              key="source-save-btn"
              motionMode={effectiveMotionMode}
              slot="file-toolbar-action-motion"
            >
              <button
                type="button"
                data-slot="source-editor-save-btn"
                disabled={!isDirty || effectiveSaving}
                title={t('files.preview.saveShortcut')}
                className={cn(
                  'inline-flex items-center gap-1 rounded px-2 py-1 text-[11.5px] font-medium tx-fast',
                  isDirty
                    ? 'bg-primary text-primary-foreground cursor-pointer hover:opacity-90 disabled:opacity-50'
                    : 'text-muted-foreground opacity-45',
                )}
                onClick={() => void handleSaveFile()}
              >
                <Save className="size-3" />
                <span>{effectiveSaving ? t('files.preview.savingShort') : t('common:actions.save')}</span>
              </button>
            </ToolbarActionSlide>
          ) : null}

          {showCodeEditBar && canWrite && isDirty ? (
            <ToolbarActionSlide
              key="source-discard-btn"
              motionMode={effectiveMotionMode}
              slot="file-toolbar-action-motion"
            >
              <button
                type="button"
                data-slot="source-editor-discard-btn"
                disabled={effectiveSaving}
                title={t('files.preview.revertUnsaved')}
                aria-label={t('files.preview.revertUnsaved')}
                className={button}
                onClick={handleDiscardDraft}
              >
                <RotateCcw className="size-3.5" />
              </button>
            </ToolbarActionSlide>
          ) : null}

          {canRenderRibbonDiff ? (
            <ToolbarActionSlide
              key="ribbon-diff-controls"
              motionMode={effectiveMotionMode}
              slot="file-toolbar-action-motion"
            >
              <div className="inline-flex items-center gap-0.5">
                <button
                  type="button"
                  data-slot="file-diff-prev-hunk-btn"
                  title={t('common:diff.prevChange')}
                  aria-label={t('common:diff.prevChange')}
                  className={button}
                  onClick={() => ribbonDiffHandleRef.current?.navigateHunk('prev')}
                >
                  <ChevronUp className="size-3.5" />
                </button>
                <button
                  type="button"
                  data-slot="file-diff-next-hunk-btn"
                  title={t('common:diff.nextChange')}
                  aria-label={t('common:diff.nextChange')}
                  className={button}
                  onClick={() => ribbonDiffHandleRef.current?.navigateHunk('next')}
                >
                  <ChevronDown className="size-3.5" />
                </button>
                {!previewSingleSide ? (
                  <button
                    type="button"
                    data-slot="file-diff-layout-toggle"
                    className={cn(button, 'text-[11px] text-muted-foreground')}
                    onClick={() =>
                      setDiffLayoutMode((prev) =>
                        prev === 'ribbon' ? 'aligned' : prev === 'aligned' ? 'unified' : 'ribbon',
                      )
                    }
                  >
                    {diffLayoutMode === 'ribbon'
                      ? t('common:diff.ribbonView')
                      : diffLayoutMode === 'aligned'
                        ? t('common:diff.alignedView')
                        : t('common:diff.unifiedView')}
                  </button>
                ) : null}
              </div>
            </ToolbarActionSlide>
          ) : null}

          {isUnifiedSourceView && !reviewDisabled ? (
            <ToolbarActionSlide
              key="source-comment-btn"
              motionMode={effectiveMotionMode}
              slot="file-toolbar-action-motion"
            >
              <button
                type="button"
                data-slot="source-editor-comment-btn"
                title={t('files.preview.commentCurrentLine')}
                aria-label={t('files.preview.commentCurrentLine')}
                className={button}
                onClick={() => setOpenCommentSeq((v) => v + 1)}
              >
                <MessageSquarePlus className="size-3.5" />
              </button>
            </ToolbarActionSlide>
          ) : null}

          {isUnifiedSourceView || currentMode === 'diff' ? (
            <ToolbarActionSlide
              key="source-utility-btns"
              motionMode={effectiveMotionMode}
              slot="file-toolbar-action-motion"
            >
              <button
                type="button"
                data-slot="source-wrap-btn"
                title={globalCodeWrap ? t('common:codeBlock.disableWrap') : t('common:codeBlock.enableWrap')}
                aria-label={globalCodeWrap ? t('common:codeBlock.disableWrap') : t('common:codeBlock.enableWrap')}
                aria-pressed={globalCodeWrap}
                className={cn(
                  button,
                  'inline-flex items-center gap-1',
                  globalCodeWrap && 'bg-accent text-emphasis',
                )}
                onClick={() => ui().toggleCodeWrap()}
              >
                <WrapText className="size-3.5" />
              </button>
              {isUnifiedSourceView ? (
                <button
                  type="button"
                  data-slot="source-copy-btn"
                  title={t('files.preview.copyFileContent')}
                  aria-label={t('files.preview.copyFileContent')}
                  className={cn(button, 'inline-flex items-center gap-1', copiedContent && 'text-emphasis')}
                  onClick={() => void handleCopySourceContent()}
                >
                  {copiedContent ? <Check className="size-3.5" /> : <ClipboardCopy className="size-3.5" />}
                </button>
              ) : null}
            </ToolbarActionSlide>
          ) : null}
        </AnimatePresence>

        {(
          [
            ['source', t('files.preview.modeSource'), true],
            ['diff', 'Diff', effectiveHasDiff],
            ['render', t('files.preview.modeRender'), canRender],
          ] as const
        ).map(([value, label, enabled]) => (
          <button
            key={value}
            type="button"
            data-slot="file-preview-mode-btn"
            data-mode={value}
            aria-pressed={currentMode === value}
            disabled={!enabled}
            className={cn(button, currentMode === value && 'bg-accent text-foreground')}
            onClick={() => ui().setPaneFsViewMode(paneIdx, value)}
          >
            {label}
          </button>
        ))}

        <AnimatePresence initial={false}>
          {isMarkdownRender && docMeta.headings.length > 0 ? (
            <ToolbarActionSlide
              key="markdown-toc-popover"
              motionMode={effectiveMotionMode}
              slot="file-toolbar-action-motion"
            >
              <DocumentTocPopover
                headings={docMeta.headings}
                activeHeadingId={activeHeadingId}
                onSelectHeading={handleSelectHeading}
              />
            </ToolbarActionSlide>
          ) : null}

          {unifiedCommentsSupported ? (
            <ToolbarActionSlide
              key="unified-file-comments-btn"
              motionMode={effectiveMotionMode}
              slot="file-toolbar-action-motion"
            >
              <button
                type="button"
                data-slot="file-unified-comments-btn"
                aria-pressed={unifiedCommentsOpen}
                title={t('artifacts.comments.title')}
                aria-label={t('artifacts.comments.title')}
                onClick={() => setUnifiedCommentsOpen((prev) => !prev)}
                className={cn(
                  button,
                  'inline-flex items-center gap-1 cursor-pointer tx-fast',
                  unifiedCommentsOpen && 'bg-accent text-[var(--verdor-lapis)]',
                )}
              >
                <MessageSquareQuote className="size-3.5" strokeWidth={1.75} />
                {unifiedFileThreads.length > 0 ? (
                  <span className="text-[10.5px] font-medium text-[var(--verdor-lapis)] tabular">
                    {unifiedFileThreads.length}
                  </span>
                ) : null}
              </button>
            </ToolbarActionSlide>
          ) : null}

          {isMarkdownRender || isUnifiedSourceView ? (
            <ToolbarActionSlide
              key="reader-typography-popover"
              motionMode={effectiveMotionMode}
              slot="file-toolbar-action-motion"
            >
              <ReaderTypographyPopover
                mode={isMarkdownRender ? 'render' : 'source'}
                isMarkdownFile={isMarkdownFile}
              />
            </ToolbarActionSlide>
          ) : null}
        </AnimatePresence>

        <button
          type="button"
          data-slot="file-preview-find-btn"
          disabled={findViewMode === 'none'}
          aria-pressed={findController.open}
          className={cn(button, findController.open && 'bg-accent text-emphasis')}
          title={
            findViewMode === 'source' && canWrite
              ? t('files.preview.findAndReplaceShortcut')
              : t('files.preview.findShortcut')
          }
          aria-label={t('files.preview.findInFileAria')}
          onClick={findController.toggleFind}
        >
          <Search className="size-3.5" />
        </button>
        <button
          type="button"
          className={button}
          title={t('files.preview.atQuote')}
          aria-label={t('files.preview.atQuote')}
          onClick={onQuote}
        >
          <AtSign className="size-3.5" />
        </button>
        <button
          type="button"
          className={button}
          title={t('files.preview.copyPath')}
          aria-label={t('files.preview.copyPath')}
          onClick={() =>
            void navigator.clipboard
              .writeText(displayPath)
              .then(
                () =>
                  ui().pushToast({
                    message: t('files.tree.copiedPath'),
                    level: 'success',
                    dedupeKey: 'clipboard-copy',
                  }),
                () => ui().pushToast(t('files.tree.copyPathFailed'), 'error'),
              )
          }
        >
          <Copy className="size-3.5" />
        </button>
        {canOpenLocalFiles ? (
          <LocalFileActionsMenuButton
            physicalPath={resolvePhysicalLocalPath({
              filePath: path,
              workspaceRoot: isExternal ? undefined : root,
            })}
            dataSlot="file-preview-local-actions"
            buttonClassName={button}
          />
        ) : null}
        {onToggleMaximize ? (
          <button
            type="button"
            data-slot="file-preview-maximize-btn"
            aria-pressed={isMaximized}
            className={cn(button, 'cursor-pointer tx-fast', isMaximized && 'bg-accent text-emphasis')}
            title={isMaximized ? t('files.preview.exitMaximizeShortcut') : t('files.preview.maximizeInApp')}
            aria-label={isMaximized ? t('files.preview.exitMaximize') : t('files.preview.maximizeInApp')}
            onClick={onToggleMaximize}
          >
            {isMaximized ? (
              <Minimize2 className="size-3.5" strokeWidth={1.75} />
            ) : (
              <Maximize2 className="size-3.5" strokeWidth={1.75} />
            )}
          </button>
        ) : null}
        {isTreeCollapsed && onExpandTree ? (
          <button
            type="button"
            data-slot="files-tree-expand-btn"
            className={cn(button, 'cursor-pointer tx-fast')}
            title={t('files.preview.expandFileTree')}
            aria-label={t('files.preview.expandFileTree')}
            onClick={onExpandTree}
          >
            <PanelRightOpen className="size-3.5" strokeWidth={1.75} />
          </button>
        ) : null}
        {!hideCollapseButton && !isMaximized ? (
          <button
            type="button"
            className={button}
            title={t('files.tree.collapsePreview')}
            aria-label={t('files.tree.collapsePreview')}
            onClick={() => ui().collapsePaneSheet(paneIdx)}
          >
            <ChevronsRight className="size-4" />
          </button>
        ) : null}
      </div>

      {/* 全文本统一外部冲突条 */}
      {showConflictBanner ? (
        <div
          data-slot="file-conflict-banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-amber/12 px-3 py-1.5 text-xs text-foreground select-none"
        >
          <span>{t('files.preview.conflictBanner')}</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-slot="file-conflict-view-diff-btn"
              className="rounded border border-border bg-background px-2 py-0.5 text-[11px] tx-fast cursor-pointer hover:bg-accent"
              onClick={() => setConflictDiffOpen(true)}
            >
              {t('files.preview.viewDiff')}
            </button>
            <button
              type="button"
              data-slot="file-conflict-load-remote-btn"
              className="rounded border border-border bg-background px-2 py-0.5 text-[11px] tx-fast cursor-pointer hover:bg-accent"
              onClick={handleLoadRemoteFile}
            >
              {t('files.preview.loadLatest')}
            </button>
            <button
              type="button"
              data-slot="file-conflict-force-save-btn"
              className="rounded bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
              onClick={() => void handleSaveFile({ forceOverwrite: true })}
            >
              {t('files.preview.keepMyChanges')}
            </button>
          </div>
        </div>
      ) : null}

      {/* 全文本统一外部删除恢复条 */}
      {showDeletedBanner && fileDraft ? (
        <div
          data-slot="file-deleted-banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-destructive/10 px-3 py-1.5 text-xs text-foreground select-none"
        >
          <span>{t('files.preview.deletedBanner')}</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-slot="file-deleted-copy-btn"
              className="rounded border border-border bg-background px-2 py-0.5 text-[11px] tx-fast cursor-pointer hover:bg-accent"
              onClick={() =>
                void navigator.clipboard
                  .writeText(fileDraft.draftContent)
                  .then(
                    () =>
                      ui().pushToast({
                        message: t('files.preview.copiedAllContent'),
                        level: 'success',
                        dedupeKey: 'clipboard-copy',
                      }),
                    () => ui().pushToast(t('files.preview.copyFailed'), 'error'),
                  )
              }
            >
              {t('files.preview.copyAllContent')}
            </button>
            <button
              type="button"
              data-slot="file-deleted-recreate-btn"
              className="rounded bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
              onClick={() => void handleSaveFile({ createIfMissing: true })}
            >
              {t('files.preview.rewriteAndSave')}
            </button>
          </div>
        </div>
      ) : null}

      {/* 内容画布区 + 右上角统一悬浮查找替换条（绝不挤压正文流，BUG 0139） */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <FloatingFindBar {...findController.findBarProps} />
        {unifiedCommentsSupported && unifiedCommentsOpen && workspaceCommentTarget.targetId ? (
          <div className="pointer-events-auto absolute right-3 top-3 z-[var(--z-popover)] w-[min(392px,calc(100%-24px))]">
            <UnifiedCommentThreadPopover
              open={unifiedCommentsOpen}
              onOpenChange={setUnifiedCommentsOpen}
              targetKind="WORKSPACE_FILE"
              targetId={workspaceCommentTarget.targetId}
              targetTitle={path}
              sessionId={activeSessionId}
              anchor={{
                mountId: workspaceCommentTarget.mountId,
                relativePath: path,
                path,
                anchorKind: 'paragraph',
                startBlock: 1,
                endBlock: 1,
                contentSha256: preview?.sha256 ?? '',
              }}
              threads={unifiedFileThreads}
              readOnly={isExternal}
              onThreadCreated={syncWorkspaceUnsentAfterCommentMutation}
              onThreadUpdated={syncWorkspaceUnsentAfterCommentMutation}
              onThreadDeleted={syncWorkspaceUnsentAfterCommentMutation}
            />
          </div>
        ) : null}
        <div
          ref={scrollContainerRef}
          tabIndex={-1}
          data-slot={
            isUnifiedSourceView
              ? 'source-editor-viewport'
              : canRenderRibbonDiff
                ? 'ribbon-diff-viewport'
                : 'file-preview-viewport'
          }
          className={
            isUnifiedSourceView || canRenderRibbonDiff
              ? 'flex min-h-0 flex-1 flex-col overflow-hidden outline-none select-none'
              : (currentMode === 'diff' ? Boolean(diffError !== null && !diff) : Boolean(error && !error.append)) ||
                  (image && currentMode === 'render')
                ? 'flex min-h-0 flex-1 flex-col overflow-auto outline-none select-text'
                : 'min-h-0 flex-1 overflow-auto outline-none select-text'
          }
        >
        {!contentReady ? (
          <SheetContentLoading
            variant={loadingVariant}
            label={currentMode === 'diff' ? t('loading.diff') : t('loading.code')}
          />
        ) : currentMode === 'diff' ? (
          previewHiddenGate ? (
            <div
              data-slot="git-diff-deferred-gate"
              data-gate-kind={previewHiddenGate.kind}
              className="flex items-center justify-between gap-3 border-b border-border/60 bg-muted/25 px-3 py-2.5 text-xs text-muted-foreground select-none"
            >
              <span className="min-w-0 truncate">
                {previewHiddenGate.kind === 'deleted'
                  ? previewHiddenGate.lineCount > 0
                    ? t('git.diffSheet.deletedHiddenNoticeWithLines', { count: previewHiddenGate.lineCount })
                    : t('git.diffSheet.deletedHiddenNotice')
                  : t('git.diffSheet.largeAddedHiddenNotice', { count: previewHiddenGate.lineCount })}
              </span>
              <button
                type="button"
                data-slot="git-diff-deferred-load-btn"
                onClick={() => setDiffGateRevealed(true)}
                className="shrink-0 rounded-md border border-border bg-secondary px-2.5 py-1 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
              >
                {previewHiddenGate.kind === 'deleted'
                  ? t('git.diffSheet.loadDeletedContent')
                  : t('git.diffSheet.loadLargeAddedContent')}
              </button>
            </div>
          ) : canRenderRibbonDiff && diffContents ? (
            <React.Suspense
              fallback={<SheetContentLoading variant="diff" label={t('common:diff.preparingView')} />}
            >
              <LazyRibbonDiffEditor
                ref={ribbonDiffHandleRef}
                filePath={path}
                oldContent={diffContents.oldContent}
                newContent={diffContents.newContent}
                embeddedInFlow={false}
                missingSide={
                  diffContents.oldMissing
                    ? 'left'
                    : diffContents.newMissing
                      ? 'right'
                      : null
                }
                layoutMode={diffLayoutMode}
                editableSide="none"
                wrapLines={globalCodeWrap}
                mirrorGutter
                collapseUnchanged={false}
                onContentVersionChange={setRibbonContentSeq}
              />
            </React.Suspense>
          ) : diffError !== null && !diff ? (
            <FileLoadError
              centered
              operation="diff"
              message={diffError}
              onRetry={() => setDiffAttempt((id) => id + 1)}
            />
          ) : !diff ? (
            <SheetContentLoading variant="diff" label={t('loading.diff')} />
          ) : diff.isBinary || diffContents?.isBinary ? (
            <p className="p-3 text-sm">{t('files.preview.binaryUnsupported')}</p>
          ) : (
            <>
              {diffContents?.truncated ? (
                <p
                  data-slot="diff-large-file-fallback-notice"
                  className="border-b border-border bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground select-none"
                >
                  {t('common:diff.largeFileFallbackNotice')}
                </p>
              ) : null}
              <DiffViewer filePath={path} diff={diff.unifiedDiff} wrapLines={globalCodeWrap} hideHeader />
              {diff.truncated && <p className="p-3 text-xs text-muted-foreground">{t('files.preview.diffTruncated')}</p>}
            </>
          )
        ) : (
          <>
            {error && !error.append && (
              <FileLoadError centered operation="preview" message={error.message} onRetry={retry} />
            )}
            {!preview && !error && (
              unsupported ? (
                <p className="p-3 text-sm text-muted-foreground">
                  {t('files.preview.previewUpgradeNotice')}
                </p>
              ) : (
                <SheetContentLoading variant={loadingVariant} label={t('loading.code')} />
              )
            )}
            {preview &&
              (image && currentMode === 'render' && preview.binaryObjectUrl ? (
                <div className="flex min-h-full flex-col">
                  <div className="flex items-center justify-end gap-2 px-3 py-2 text-xs text-muted-foreground">
                    <span>
                      {dimensions} · {preview.totalBytes.toLocaleString()} B
                    </span>
                    <button
                      type="button"
                      className={button}
                      onClick={() => setActualSize((prev) => !prev)}
                    >
                      {actualSize ? t('files.preview.fitWindow') : '1:1'}
                    </button>
                  </div>
                  <div className="flex min-h-48 flex-1 items-center justify-center overflow-auto bg-[repeating-conic-gradient(var(--muted)_0%_25%,transparent_0%_50%)] bg-[length:18px_18px] p-4">
                    <img
                      alt={path}
                      src={preview.binaryObjectUrl}
                      className={actualSize ? 'max-w-none' : 'max-h-[70vh] max-w-full object-contain'}
                      onLoad={({ currentTarget: img }) =>
                        setDimensions(`${img.naturalWidth} × ${img.naturalHeight}`)
                      }
                    />
                  </div>
                </div>
              ) : preview.isBinary ? (
                <dl className="space-y-1 p-4 text-sm">
                  <dt>{t('files.preview.unsupportedFileAttr')}</dt>
                  <dd className="text-muted-foreground">
                    {preview.detectedMime} · {preview.totalBytes.toLocaleString()} B
                  </dd>
                  {preview.truncated && (
                    <dd className="text-muted-foreground">{t('files.preview.exceedsPreviewLimit')}</dd>
                  )}
                  {preview.binaryObjectUrl && (
                    <dd>
                      <button
                        className={button}
                        type="button"
                        onClick={() => ui().setPaneFsViewMode(paneIdx, 'render')}
                      >
                        {t('files.preview.viewImage')}
                      </button>
                    </dd>
                  )}
                </dl>
              ) : isMarkdownRender ? (
                canEditMarkdownRender ? (
                  <React.Suspense
                    fallback={<SheetContentLoading variant="document" label={t('files.preview.preparingEditor')} />}
                  >
                    <LazyMarkdownWysiwygEditor
                      key={docKey}
                      value={activeText}
                      filePath={path}
                      workspaceRoot={root}
                      scale={markdownScale}
                      comments={reviewDisabled ? [] : filePendingReviews}
                      disableReviewComments={reviewDisabled}
                      onChange={handleDraftChange}
                      onSave={() => void handleSaveFile()}
                      onAddComment={handleAddParagraphComment}
                      onUpdateComment={handleUpdateSourceComment}
                      onRemoveComment={handleRemoveSourceComment}
                      onMetaChange={handleDocumentMetaChange}
                      revealRequest={revealMarkdownBlockRequest}
                      onRevealHandled={(nonce) =>
                        useWorkspaceStore.getState().clearRevealMarkdownBlockRequest(nonce)
                      }
                      className="p-5"
                    />
                  </React.Suspense>
                ) : (
                  <div className="p-5">
                    <MarkdownHostRuntimeContext.Provider value={fileReaderHostRuntime}>
                      <ReadonlyParagraphGutter
                        key={docKey}
                        content={preview.textContent}
                        filePath={path}
                        workspaceRoot={isExternal ? undefined : root}
                        scale={markdownScale}
                        comments={reviewDisabled ? [] : filePendingReviews}
                        disableReviewComments={reviewDisabled}
                        onAddComment={handleAddParagraphComment}
                        onUpdateComment={handleUpdateSourceComment}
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
                        highlightQuoteText={
                          revealMarkdownBlockRequest &&
                          revealMarkdownBlockRequest.filePath === path &&
                          (!revealMarkdownBlockRequest.workspaceRoot ||
                            revealMarkdownBlockRequest.workspaceRoot === root)
                            ? (revealMarkdownBlockRequest.quoteText ?? null)
                            : null
                        }
                      />
                    </MarkdownHostRuntimeContext.Provider>
                  </div>
                )
              ) : (
                <div
                  data-slot="unified-code-editor-host"
                  data-readonly={canWrite ? 'false' : 'true'}
                  data-can-review={!reviewDisabled ? 'true' : 'false'}
                  className="flex min-h-0 flex-1 flex-col overflow-hidden"
                >
                  <React.Suspense
                    fallback={
                      <pre
                        data-slot="unified-code-editor-suspense-preview"
                        className={cn(
                          'min-h-0 flex-1 overflow-auto bg-background px-4 py-3 font-mono text-[length:var(--code-font-size)] leading-[var(--code-line-height)] text-foreground select-text',
                          globalCodeWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre',
                        )}
                      >
                        {activeText}
                      </pre>
                    }
                  >
                    <LazyUnifiedCodeEditor
                      key={docKey}
                      filePath={path}
                      workspaceRoot={isExternal ? undefined : root}
                      isExternal={isExternal}
                      value={activeText}
                      readOnly={!canWrite}
                      wrapLines={globalCodeWrap}
                      saving={effectiveSaving}
                      canAddPendingReview={!reviewDisabled}
                      comments={reviewDisabled ? [] : filePendingReviews}
                      onChange={canWrite ? handleDraftChange : undefined}
                      onSave={canWrite ? () => void handleSaveFile() : undefined}
                      onAddComment={!reviewDisabled ? handleAddSourceComment : undefined}
                      onUpdateComment={!reviewDisabled ? handleUpdateSourceComment : undefined}
                      onQuoteLines={handleQuoteCodeLines}
                      onRemoveComment={!reviewDisabled ? handleRemoveSourceComment : undefined}
                      revealLineRequest={matchingSourceRevealRequest}
                      openCommentRequest={openCommentSeq}
                      findHandleRef={codeFindHandleRef}
                      onSelectionHasRangeChange={setHasEditorSelection}
                    />
                  </React.Suspense>
                </div>
              ))}
            {error?.append && (
              <FileLoadError operation="append" message={error.message} onRetry={retry} />
            )}
            {!isUnifiedSourceView && !error && preview?.truncated && !preview.isBinary && (
              <button
                type="button"
                className="m-3 rounded border border-border px-3 py-1.5 text-xs hover:bg-accent"
                disabled={appending}
                onClick={() => void loadNext()}
              >
                {appending ? t('files.preview.loadingMore') : t('files.preview.loadNextChunk')}
              </button>
            )}
          </>
        )}
        </div>
      </div>

      {/* 截断源码固定底栏：独立于虚拟滚动视口外，加载完整后自动解除只读保护 */}
      {showTruncatedSourceFooter ? (
        <div
          data-slot="source-truncated-footer"
          className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-muted/20 px-3 py-1.5 text-xs text-muted-foreground select-none"
        >
          <span>{t('files.preview.partialFileNotice')}</span>
          <button
            type="button"
            className="rounded border border-border bg-background px-2.5 py-1 text-xs text-foreground tx-fast cursor-pointer hover:bg-accent disabled:opacity-45"
            disabled={appending}
            onClick={() => void loadNext()}
          >
            {appending ? t('files.preview.loadingMore') : t('files.preview.loadNextChunk')}
          </button>
        </div>
      ) : null}

      {!reviewDisabled && (rootPendingReviews.length > 0 || hasUnsentArtifactReviews) ? (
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

      {showConflictBanner && fileDraft ? (
        <FileConflictDiffDialog
          open={conflictDiffOpen}
          onOpenChange={setConflictDiffOpen}
          filePath={path}
          remoteContent={fileDraft.latestRemoteContent ?? preview?.textContent ?? ''}
          draftContent={fileDraft.draftContent}
          onForceSave={(mergedContent) => {
            if (typeof mergedContent === 'string' && mergedContent !== fileDraft.draftContent) {
              handleDraftChange(mergedContent);
            }
            void handleSaveFile({ forceOverwrite: true });
          }}
          onLoadRemote={handleLoadRemoteFile}
        />
      ) : null}
    </div>
  );
}

// ==============================
// 私有差异路径局部模糊与工具栏划入动效组件
// ==============================

function FileBreadcrumbPath({
  root,
  displayPath,
  pathTitle,
  isExternal,
}: {
  readonly root: string;
  readonly displayPath: string;
  readonly pathTitle: string;
  readonly isExternal: boolean;
}) {
  const scopeKey = `${isExternal ? 'ext' : 'ws'}::${root}`;
  const [pathState, setPathState] = React.useState<{
    readonly prevPath: string | null;
    readonly currPath: string;
    readonly currScopeKey: string;
    readonly changeNonce: number;
  }>(() => ({
    prevPath: null,
    currPath: displayPath,
    currScopeKey: scopeKey,
    changeNonce: 0,
  }));

  if (pathState.currPath !== displayPath || pathState.currScopeKey !== scopeKey) {
    const nextPrev = pathState.currScopeKey === scopeKey ? pathState.currPath : '';
    setPathState({
      prevPath: nextPrev,
      currPath: displayPath,
      currScopeKey: scopeKey,
      changeNonce: pathState.changeNonce + 1,
    });
  }

  const diff = splitFileBreadcrumbDiff(pathState.prevPath, displayPath, isExternal);
  const changedBlurRef = useTransientLocalBlur<HTMLSpanElement>(String(pathState.changeNonce), {
    enabled: diff.hasChanged,
    radiusPx: 2.4,
    durationMs: 180,
    fromOpacity: 0.32,
  });

  return (
    <div
      title={pathTitle}
      data-slot="file-preview-breadcrumb"
      className="min-w-20 flex-1 truncate font-mono text-[length:var(--code-font-size)]"
    >
      {diff.unchangedPrefix ? (
        <span data-slot="file-breadcrumb-unchanged">{diff.unchangedPrefix}</span>
      ) : null}
      <span ref={changedBlurRef} data-slot="file-breadcrumb-changed">
        {diff.changedSuffix}
      </span>
    </div>
  );
}

function ToolbarActionSlide({
  children,
  motionMode,
  slot,
}: {
  readonly children: React.ReactNode;
  readonly motionMode: ResolvedMotionMode;
  readonly slot?: string;
}) {
  if (motionMode === 'off') {
    return (
      <span data-slot={slot} className="inline-flex shrink-0 items-center gap-1">
        {children}
      </span>
    );
  }

  const isReduced = motionMode === 'reduced';
  return (
    <m.span
      data-slot={slot}
      initial={isReduced ? { opacity: 0 } : { opacity: 0, x: 8, width: 0 }}
      animate={isReduced ? { opacity: 1 } : { opacity: 1, x: 0, width: 'auto' }}
      exit={isReduced ? { opacity: 0 } : { opacity: 0, x: 6, width: 0 }}
      transition={
        isReduced ? TRANSITION_REDUCED_FADE : { duration: 0.2, ease: EASE_OUT_EXPO }
      }
      className="inline-flex shrink-0 items-center overflow-hidden whitespace-nowrap"
    >
      <span className="inline-flex shrink-0 items-center gap-1">{children}</span>
    </m.span>
  );
}

// ==============================
// 私有阅读与源码偏好快捷浮层
// ==============================

function ReaderTypographyPopover({
  mode,
  isMarkdownFile,
}: {
  readonly mode: 'render' | 'source';
  readonly isMarkdownFile: boolean;
}) {
  const { t } = useAppTranslation('rightSide');
  const [open, setOpen] = React.useState(false);
  const countedRef = React.useRef(false);

  const proseFontSizePx = useUiStore((s) => s.fontPreferences.proseFontSizePx);
  const setProseFontSizePx = useUiStore((s) => s.setProseFontSizePx);
  const codeWrap = useUiStore((s) => s.codeWrap);
  const setCodeWrap = useUiStore((s) => s.setCodeWrap);
  const markdownAutoSave = useUiStore((s) => s.markdownAutoSave);
  const setMarkdownAutoSave = useUiStore((s) => s.setMarkdownAutoSave);
  const sourceAutoSave = useUiStore((s) => s.sourceAutoSave);
  const setSourceAutoSave = useUiStore((s) => s.setSourceAutoSave);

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

  const showMarkdownTypography = mode === 'render';
  const autoSaveChecked = isMarkdownFile ? markdownAutoSave : sourceAutoSave;
  const autoSaveLabel = isMarkdownFile
    ? t('files.preview.autoSaveMarkdown')
    : t('files.preview.autoSaveSource');
  const toggleAutoSave = () => {
    if (isMarkdownFile) {
      setMarkdownAutoSave(!markdownAutoSave);
    } else {
      setSourceAutoSave(!sourceAutoSave);
    }
  };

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
        title={showMarkdownTypography ? t('files.preview.typographyPrefs') : t('files.preview.editorPrefs')}
        aria-label={showMarkdownTypography ? t('files.preview.typographyPrefs') : t('files.preview.editorPrefs')}
        data-slot="reader-typography-trigger"
        className={cn(button, open && 'bg-accent text-foreground')}
      >
        <SlidersHorizontal className="size-3.5" strokeWidth={1.75} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="end"
          sideOffset={6}
          className="z-[var(--z-popover)]"
        >
          <Popover.Popup
            data-slot="reader-typography-popover"
            className="w-64 space-y-3 rounded-xl border border-popover-border bg-popover p-3 text-popover-foreground shadow-lg outline-none select-none"
          >
            {showMarkdownTypography ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-foreground">{t('files.preview.readingFontSize')}</span>
                <SettingsNumberStepper
                  value={proseFontSizePx}
                  min={PROSE_FONT_SIZE_MIN}
                  max={PROSE_FONT_SIZE_MAX}
                  unit="px"
                  ariaLabel={t('files.preview.readingFontSize')}
                  dataSlot="reader-prose-font-size-stepper"
                  onChange={setProseFontSizePx}
                />
              </div>
            ) : null}

            <div
              className={cn(
                'flex items-center justify-between gap-2',
                showMarkdownTypography && 'border-t border-border/70 pt-2.5',
              )}
            >
              <span className="text-[12px] text-foreground">{t('files.preview.codeWordWrap')}</span>
              <button
                type="button"
                role="switch"
                aria-checked={codeWrap}
                aria-label={t('files.preview.codeWordWrap')}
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
              <span className="text-[12px] text-foreground">{autoSaveLabel}</span>
              <button
                type="button"
                role="switch"
                aria-checked={autoSaveChecked}
                aria-label={autoSaveLabel}
                data-slot={isMarkdownFile ? 'reader-autosave-switch' : 'source-autosave-switch'}
                onClick={toggleAutoSave}
                className={cn(
                  'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border p-0.5 tx-fast cursor-pointer',
                  autoSaveChecked ? 'border-primary bg-primary' : 'border-input bg-muted',
                )}
              >
                <span
                  className={cn(
                    'block size-3.5 rounded-full bg-card shadow-xs transition-transform duration-150',
                    autoSaveChecked ? 'translate-x-4' : 'translate-x-0',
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
