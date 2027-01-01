/**
 * `[Renderer]` 内置文档（`document`）产物查看器、块级所见即所得直编与并发锁保护组件（`design/0071` / `design/0055`）。
 *
 * @remarks
 * - 经 {@link useArtifactStore} 拉取当前版本 `document.md` 正文（支持离线缓存回退提示与加载骨架）；
 * - 可编辑最新非只读版本且未命中 `activeHold` 时，复用 {@link MarkdownWysiwygEditor} 提供块级直编与段落评论；
 * - 历史版本、只读态或命中 Turn `activeHold` 锁时，无缝切换 {@link VerdorMarkdown} 只读精读并柔和提示占用横幅，
 *   **绝不阻塞阅读与添加/查看评论**；
 * - 保存携带 `baseVersion` 调 `updateArtifact`；命中 `conflict: true` 保留本地草稿并提供三出口恢复条
 *   （「查看差异」/「基于最新合并」/「另存新版本」）；
 * - 存在 `linkedMountId && linkedRelativePath` 时展示关联工作区文件标识并提供携带 `linkedExpectedSha256` 的受控同步；
 * - 挂载 {@link UnifiedCommentThreadPopover} 与底部 {@link PendingReview} 悬浮坞。
 */

import * as React from 'react';
import {
  AlertTriangle,
  Check,
  ClipboardCopy,
  FileCode2,
  GitCompare,
  Link2,
  Loader2,
  Lock,
  MessageSquareQuote,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import type {
  ArtifactVersionFileDto,
  CommentAnchorDto,
  CommentThreadDto,
} from '@shared/types/artifact';
import {
  ArtifactImageResolverContext,
  VerdorMarkdown,
  type ArtifactImageResolverContextValue,
} from '@/components/markdown';
import { MarkdownWysiwygEditor } from '@/components/markdown-editor/MarkdownWysiwygEditor';
import type { ParagraphReviewDraftTarget } from '@/components/markdown-editor/ReviewDraftPopover';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { ActionTooltip } from '@/components/ui/tooltip';
import { getVerdorClient } from '@/platform/runtime';
import {
  artifactVersionDetailKey,
  commentTargetKey,
  useArtifactStore,
} from '@/stores/artifact.store';
import { resolveSessionMounts, sanitizeWorkspaceRpcRoot, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import {
  filterPendingReviewsForSession,
  useWorkspaceStore,
  type PendingReviewComment,
} from '@/stores/workspace.store';
import {
  jumpToPendingReviewComment,
  PendingReview,
  projectArtifactThreadToPendingReview,
} from '../git/PendingReview';
import { resolveArtifactTargetNodeId } from './artifactDeviceHelpers';
import { UnifiedCommentThreadPopover } from './UnifiedCommentThreadPopover';
import type { DocumentArtifactViewerProps } from './viewer-types';

// ==============================
// 私有辅助函数与常量
// ==============================

const EMPTY_THREADS: readonly CommentThreadDto[] = [];
const EMPTY_FILES: readonly ArtifactVersionFileDto[] = [];

interface ConflictRecoveryState {
  readonly latestVersion: number;
  readonly changedPaths: readonly string[];
  readonly latestContent: string | null;
  readonly loadingLatest: boolean;
  readonly mergePanelOpen: boolean;
}

function findPrimaryDocumentFile(
  files: readonly ArtifactVersionFileDto[],
): ArtifactVersionFileDto | null {
  if (!files.length) return null;
  const exact = files.find((f) => f.path.toLowerCase() === 'document.md');
  if (exact) return exact;
  return files.find((f) => /\.mdx?$/i.test(f.path)) ?? files[0] ?? null;
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

function isLinkedWorkspaceConflictError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return /linked|expected_sha256|sha256|conflict|冲突|已在外部/i.test(msg);
}

const IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  avif: 'image/avif',
  bmp: 'image/bmp',
};

function inferArtifactImageMimeType(path: string): string {
  const dot = path.lastIndexOf('.');
  if (dot < 0) return 'application/octet-stream';
  const ext = path.slice(dot + 1).toLowerCase();
  return IMAGE_MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

function normalizeArtifactRelativeImagePath(
  rawSrc: string,
  docFilePath?: string,
): string | null {
  if (!rawSrc || rawSrc.includes('\0')) return null;
  const trimmed = rawSrc.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith('//') ||
    trimmed.startsWith('\\\\') ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
  ) {
    return null;
  }
  const stripped = trimmed.split(/[?#]/, 1)[0] ?? '';
  if (!stripped) return null;
  let decoded = stripped;
  try {
    decoded = decodeURIComponent(stripped);
  } catch {
    decoded = stripped;
  }
  if (!decoded || decoded.includes('\0')) return null;
  const posix = decoded.replace(/\\/g, '/');
  const baseDir = (() => {
    if (!docFilePath || posix.startsWith('/')) return '';
    const normDoc = docFilePath.replace(/\\/g, '/').replace(/^\/+/, '');
    const slash = normDoc.lastIndexOf('/');
    return slash > 0 ? normDoc.slice(0, slash) : '';
  })();
  const combined = posix.startsWith('/')
    ? posix.replace(/^\/+/, '')
    : baseDir
      ? `${baseDir}/${posix}`
      : posix;
  const stack: string[] = [];
  for (const seg of combined.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length === 0) return null;
      stack.pop();
      continue;
    }
    stack.push(seg);
  }
  return stack.length > 0 ? stack.join('/') : null;
}

// ==============================
// 导出文档产物查看器组件
// ==============================

/**
 * `[Renderer]` 内置文档产物（Markdown / 纯文本）阅读、源码编辑、版本保存与划词评论查看器。
 *
 * @remarks
 * 对应设计与规范见 `design/0071`、`design/0085`、`spec/0007` 与 `spec/0008`；
 * 支持渲染态/编辑态切换、自动跟随当前会话写锁（`activeHold`）与归属节点（`artifactNodeId`）路由、
 * 相对路径产物图片安全解析，以及与统一评论浮层联动的文档段锚点评论。
 *
 * @param props - 组件属性 {@link DocumentArtifactViewerProps}
 * @returns 文档产物查看器视图元素
 */
export const DocumentArtifactViewer: React.FC<DocumentArtifactViewerProps> = ({
  artifact,
  artifactNodeId,
  version,
  versionMeta,
  files,
  isHistoricalVersion,
  readOnly = false,
  sessionId,
  activeHold,
  isWriting = false,
  threads,
  onSavedVersion,
  onOpenDiff,
  onInspectRawFiles,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  const markdownScale = useUiStore((s) => s.markdownScale);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const effectiveSessionId = (sessionId ?? activeSessionId ?? '').trim();
  const resolvedNodeId = resolveArtifactTargetNodeId({
    explicitNodeId: artifactNodeId,
    artifact,
  });

  const detailKey = artifactVersionDetailKey(artifact.artifactId, version);
  const cachedVersionDetail = useArtifactStore((s) => s.versionDetailByKey[detailKey]);
  const storeHold = useArtifactStore((s) => s.holdsByArtifactId[artifact.artifactId] ?? null);
  const storeWriting = useArtifactStore((s) => s.writingByArtifactId[artifact.artifactId] ?? null);
  const storeOfflineCached = useArtifactStore(
    (s) => Boolean(s.offlineCachedOnlyIds[artifact.artifactId]),
  );
  const targetCommentKey = commentTargetKey('ARTIFACT', artifact.artifactId);
  const storeThreads = useArtifactStore((s) => s.commentsByTargetKey[targetCommentKey]);
  const allPendingReviews = useWorkspaceStore((s) => s.pendingReviewComments);

  const effectiveFiles = files.length > 0 ? files : (cachedVersionDetail?.files ?? EMPTY_FILES);
  const docFile = React.useMemo(() => findPrimaryDocumentFile(effectiveFiles), [effectiveFiles]);
  const effectiveHold = activeHold ?? storeHold ?? artifact.activeHold ?? null;
  const isHeld = Boolean(effectiveHold);
  const effectiveWriting = Boolean(isWriting || storeWriting?.live);
  const effectiveThreads = threads ?? storeThreads ?? EMPTY_THREADS;

  const isDeleted = artifact.deletedUnixMs > 0;
  const canEdit = Boolean(
    !isHistoricalVersion && !readOnly && !isDeleted && !isHeld && docFile,
  );
  // 命中 Turn activeHold 时禁止直编，但绝不阻塞阅读与添加/查看评论！
  const commentsReadOnly = Boolean(readOnly || isDeleted);

  const [loading, setLoading] = React.useState(false);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [pulledFromCache, setPulledFromCache] = React.useState(false);
  const [reloadNonce, setReloadNonce] = React.useState(0);

  const [savedContent, setSavedContent] = React.useState('');
  const [draftContent, setDraftContent] = React.useState('');
  const [activeBaseVersion, setActiveBaseVersion] = React.useState(version);
  const [saving, setSaving] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  const [conflictState, setConflictState] = React.useState<ConflictRecoveryState | null>(null);
  const [linkedExpectedSha256, setLinkedExpectedSha256] = React.useState('');
  const [linkedConflictWarning, setLinkedConflictWarning] = React.useState(false);

  const [commentsPopoverOpen, setCommentsPopoverOpen] = React.useState(false);
  const [commentAnchorDraft, setCommentAnchorDraft] = React.useState<Partial<CommentAnchorDto>>({});
  const [reviewDockOpen, setReviewDockOpen] = React.useState(false);
  const [sendingReview, setSendingReview] = React.useState(false);

  const hasLinkedFile = Boolean(
    artifact.linkedMountId?.trim() && artifact.linkedRelativePath?.trim(),
  );
  const isDirty = draftContent !== savedContent;
  const isDirtyRef = React.useRef(isDirty);
  isDirtyRef.current = isDirty;
  const loadedTargetKeyRef = React.useRef('');

  // 若调用方未传入文件列表，按当前版本主动拉取一次版本清单
  React.useEffect(() => {
    if (files.length > 0 || cachedVersionDetail?.files?.length) return;
    if (!artifact.artifactId || version <= 0) return;
    void useArtifactStore
      .getState()
      .loadArtifactVersion(artifact.artifactId, version, resolvedNodeId);
  }, [artifact.artifactId, cachedVersionDetail?.files?.length, files.length, resolvedNodeId, version]);

  // 同步加载当前产物的统一评论线程（若未由外部传入）
  React.useEffect(() => {
    if (threads !== undefined) return;
    if (!artifact.artifactId) return;
    void useArtifactStore.getState().loadCommentThreads(
      {
        targetKind: 'ARTIFACT',
        targetId: artifact.artifactId,
        includeResolved: true,
      },
      resolvedNodeId,
    );
  }, [artifact.artifactId, resolvedNodeId, threads]);

  // 关联工作区文件时，尽力读取磁盘当前 sha256 作为受控双向同步的 linkedExpectedSha256 乐观锁基线
  const refreshLinkedWorkspaceSha = React.useCallback(async (): Promise<string> => {
    if (!hasLinkedFile) return '';
    const session = useSessionStore.getState().view.session;
    const mounts = resolveSessionMounts(session, useProjectStore.getState().projectsById);
    const matchedMount = mounts.find((m) => m.mountId === artifact.linkedMountId);
    const mountRoot = sanitizeWorkspaceRpcRoot(
      matchedMount?.activeTargetPath || matchedMount?.originRootPath || '',
    );
    if (!mountRoot) {
      const fallbackSha = docFile?.blobSha256 ?? '';
      setLinkedExpectedSha256(fallbackSha);
      return fallbackSha;
    }
    try {
      const baseClient = getVerdorClient();
      const scopedClient =
        resolvedNodeId && resolvedNodeId !== 'default' && typeof baseClient.forNode === 'function'
          ? baseClient.forNode(resolvedNodeId)
          : baseClient;
      if (typeof scopedClient.readWorkspaceFile !== 'function') {
        const fallbackSha = docFile?.blobSha256 ?? '';
        setLinkedExpectedSha256(fallbackSha);
        return fallbackSha;
      }
      const res = await scopedClient.readWorkspaceFile({
        workspaceRoot: mountRoot,
        relativePath: artifact.linkedRelativePath,
        maxBytes: 4096,
      });
      const sha = res?.sha256?.trim() || docFile?.blobSha256 || '';
      setLinkedExpectedSha256(sha);
      return sha;
    } catch {
      const fallbackSha = docFile?.blobSha256 ?? '';
      setLinkedExpectedSha256(fallbackSha);
      return fallbackSha;
    }
  }, [
    artifact.linkedMountId,
    artifact.linkedRelativePath,
    docFile?.blobSha256,
    hasLinkedFile,
    resolvedNodeId,
  ]);

  React.useEffect(() => {
    if (!hasLinkedFile) {
      setLinkedExpectedSha256('');
      setLinkedConflictWarning(false);
      return;
    }
    void refreshLinkedWorkspaceSha();
  }, [hasLinkedFile, refreshLinkedWorkspaceSha]);

  // 拉取 document.md 正文（支持离线缓存回退并推进单调已读水位）
  React.useEffect(() => {
    let cancelled = false;
    setActiveBaseVersion(version);
    setConflictState(null);
    setLinkedConflictWarning(false);

    if (!docFile?.blobSha256) {
      setSavedContent('');
      setDraftContent('');
      setLoading(false);
      setLoadFailed(false);
      return () => {
        cancelled = true;
      };
    }

    setLoading(true);
    setLoadFailed(false);
    void useArtifactStore
      .getState()
      .pullBlob(docFile.blobSha256, { artifactId: artifact.artifactId, nodeId: resolvedNodeId })
      .then((res) => {
        if (cancelled) return;
        if (!res) {
          setLoadFailed(true);
          setLoading(false);
          return;
        }
        const text = decodeUtf8(res.bytes);
        const currentTargetKey = `${artifact.artifactId}@v${version}#${reloadNonce}`;
        const targetChanged = loadedTargetKeyRef.current !== currentTargetKey;
        loadedTargetKeyRef.current = currentTargetKey;
        setSavedContent(text);
        if (targetChanged || !isDirtyRef.current) {
          setDraftContent(text);
        }
        setPulledFromCache(res.fromCache);
        setLoading(false);
        if (!isHistoricalVersion && version > artifact.seenVersion) {
          void useArtifactStore
            .getState()
            .markArtifactSeen(artifact.artifactId, version, resolvedNodeId);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setLoadFailed(true);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    artifact.artifactId,
    artifact.seenVersion,
    docFile?.blobSha256,
    isHistoricalVersion,
    reloadNonce,
    resolvedNodeId,
    version,
  ]);

  const handleSave = React.useCallback(
    async (options?: { readonly overrideBaseVersion?: number; readonly syncLinked?: boolean }) => {
      if (!docFile || saving || commentsReadOnly || isHeld) return;
      const baseVer = options?.overrideBaseVersion ?? activeBaseVersion;
      setSaving(true);
      setLinkedConflictWarning(false);
      try {
        const expectedLinkedSha = hasLinkedFile
          ? linkedExpectedSha256 || (await refreshLinkedWorkspaceSha())
          : '';
        const res = await useArtifactStore.getState().updateArtifact(
          {
            artifactId: artifact.artifactId,
            baseVersion: baseVer,
            sessionId: effectiveSessionId,
            files: [
              {
                path: docFile.path,
                inlineContent: draftContent,
                mimeType: docFile.mimeType || 'text/markdown; charset=utf-8',
              },
            ],
            ...(hasLinkedFile && expectedLinkedSha
              ? { linkedExpectedSha256: expectedLinkedSha }
              : {}),
          },
          resolvedNodeId,
        );
        if (!res) {
          useUiStore
            .getState()
            .pushToast(t('artifacts.toasts.actionFailed', { reason: t('artifacts.viewer.loadFailed') }), 'error');
          return;
        }
        if (res.conflict) {
          // 命中乐观锁冲突：严格保留本地草稿不丢失，弹出三出口恢复条
          setConflictState({
            latestVersion: res.latestVersion > 0 ? res.latestVersion : artifact.headVersion,
            changedPaths: res.changedPaths,
            latestContent: null,
            loadingLatest: false,
            mergePanelOpen: false,
          });
          return;
        }
        const nextVersion = res.versionMeta?.version ?? res.artifact?.headVersion ?? baseVer + 1;
        setSavedContent(draftContent);
        setActiveBaseVersion(nextVersion);
        setConflictState(null);
        if (hasLinkedFile) {
          const nextDocFile = findPrimaryDocumentFile(res.files);
          if (nextDocFile?.blobSha256) {
            setLinkedExpectedSha256(nextDocFile.blobSha256);
          }
          useUiStore.getState().pushToast(t('artifacts.viewer.linkedSyncSaved'));
        } else {
          useUiStore.getState().pushToast(t('artifacts.actions.saved'));
        }
        onSavedVersion?.(nextVersion);
      } catch (err) {
        if (hasLinkedFile && isLinkedWorkspaceConflictError(err)) {
          setLinkedConflictWarning(true);
          useUiStore.getState().pushToast(t('artifacts.viewer.linkedSyncConflict'), 'error');
        } else {
          useUiStore.getState().pushToast(
            t('artifacts.toasts.actionFailed', {
              reason: err instanceof Error ? err.message : String(err),
            }),
            'error',
          );
        }
      } finally {
        setSaving(false);
      }
    },
    [
      activeBaseVersion,
      artifact.artifactId,
      artifact.headVersion,
      commentsReadOnly,
      docFile,
      draftContent,
      effectiveSessionId,
      hasLinkedFile,
      isHeld,
      linkedExpectedSha256,
      onSavedVersion,
      refreshLinkedWorkspaceSha,
      resolvedNodeId,
      saving,
      t,
    ],
  );

  // 冲突出口 2：「基于最新合并」——拉取最新服务端内容并展开比对合并视图，绝不丢弃本地草稿
  const handleStartMergeLatest = React.useCallback(async () => {
    if (!conflictState) return;
    const latestVer = conflictState.latestVersion;
    setConflictState((prev) => (prev ? { ...prev, loadingLatest: true, mergePanelOpen: true } : prev));
    try {
      const detail = await useArtifactStore
        .getState()
        .loadArtifactVersion(artifact.artifactId, latestVer, resolvedNodeId);
      const latestDocFile = detail ? findPrimaryDocumentFile(detail.files) : null;
      let latestText = savedContent;
      if (latestDocFile?.blobSha256) {
        const pulled = await useArtifactStore
          .getState()
          .pullBlob(latestDocFile.blobSha256, {
            artifactId: artifact.artifactId,
            nodeId: resolvedNodeId,
          });
        if (pulled) {
          latestText = decodeUtf8(pulled.bytes);
        }
      }
      setActiveBaseVersion(latestVer);
      setConflictState((prev) =>
        prev
          ? {
              ...prev,
              latestContent: latestText,
              loadingLatest: false,
              mergePanelOpen: true,
            }
          : prev,
      );
    } catch {
      setConflictState((prev) => (prev ? { ...prev, loadingLatest: false } : prev));
    }
  }, [artifact.artifactId, conflictState, resolvedNodeId, savedContent]);

  const handleCopyContent = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(draftContent);
      setCopied(true);
      useUiStore.getState().pushToast(t('artifacts.actions.copied'));
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // 剪贴板权限受限时静默忽略
    }
  }, [draftContent, t]);

  // 在直编编辑器内添加段落评论：直接创建持久化 ARTIFACT 线程
  const handleAddParagraphComment = React.useCallback(
    (target: ParagraphReviewDraftTarget, comment: string) => {
      void useArtifactStore
        .getState()
        .createCommentThread(
          {
            targetKind: 'ARTIFACT',
            targetId: artifact.artifactId,
            creatorSessionId: effectiveSessionId,
            anchor: {
              artifactId: artifact.artifactId,
              version,
              path: docFile?.path || 'document.md',
              blockIndex: target.startBlock,
              startBlock: target.startBlock,
              endBlock: target.endBlock,
              startLine: target.approxStartLine,
              endLine: target.approxEndLine,
              blockTextHash: target.blockTextHash,
              quoteText: target.quoteText ?? '',
              anchorKind: 'paragraph',
            },
            body: comment,
          },
          resolvedNodeId,
        )
        .catch(() => {
          useUiStore.getState().pushToast(t('artifacts.comments.createFailedToast'), 'error');
        });
    },
    [artifact.artifactId, docFile?.path, effectiveSessionId, resolvedNodeId, t, version],
  );

  // 将当前文档产物归属当前会话的未发送线程（含已发线程内待发追问）投影为块级待发批注胶囊
  const editorPendingComments = React.useMemo<PendingReviewComment[]>(() => {
    const projected: PendingReviewComment[] = [];
    for (const thread of effectiveThreads) {
      const item = projectArtifactThreadToPendingReview(thread, artifact.title, effectiveSessionId);
      if (item) {
        projected.push(item);
      }
    }
    return projected;
  }, [artifact.title, effectiveSessionId, effectiveThreads]);

  // 为内置文档产物子树提供随包静态图片（如 images/*）解析上下文，并严格阻止外链 http(s) 图片直连
  const artifactImageContextValue = React.useMemo<ArtifactImageResolverContextValue>(
    () => ({
      blockRemoteImages: true,
      resolveArtifactImage: async (rawSrc: string) => {
        const normalizedTarget = normalizeArtifactRelativeImagePath(rawSrc, docFile?.path);
        if (!normalizedTarget) return null;
        const matched = effectiveFiles.find(
          (file) => normalizeArtifactRelativeImagePath(file.path) === normalizedTarget,
        );
        if (!matched?.blobSha256) return null;
        const pulled = await useArtifactStore
          .getState()
          .pullBlob(matched.blobSha256, { artifactId: artifact.artifactId, nodeId: resolvedNodeId });
        if (!pulled) return null;
        return {
          bytes: pulled.bytes,
          mimeType: matched.mimeType?.trim() || inferArtifactImageMimeType(matched.path),
        };
      },
    }),
    [artifact.artifactId, docFile?.path, effectiveFiles, resolvedNodeId],
  );

  const handleRemoveEditorComment = React.useCallback(
    (id: string) => {
      const matched = editorPendingComments.find((item) => item.id === id);
      if (!matched) return;
      if (matched.commentId) {
        void useArtifactStore
          .getState()
          .deleteUnsentComment({ commentId: matched.commentId }, resolvedNodeId);
      } else if (matched.threadId) {
        void useArtifactStore
          .getState()
          .deleteCommentThread({ threadId: matched.threadId }, resolvedNodeId);
      }
    },
    [editorPendingComments, resolvedNodeId],
  );

  // 底部 PendingReview 悬浮坞：聚合当前会话工作区待发批注与本产物未发评论
  const dockComments = React.useMemo<PendingReviewComment[]>(() => {
    const wsScoped = filterPendingReviewsForSession(allPendingReviews, effectiveSessionId);
    const out = [...wsScoped];
    const seenThreadIds = new Set(
      out.map((item) => item.threadId?.trim()).filter((id): id is string => Boolean(id)),
    );
    for (const item of editorPendingComments) {
      if (item.threadId && seenThreadIds.has(item.threadId)) continue;
      out.push(item);
      if (item.threadId) seenThreadIds.add(item.threadId);
    }
    return out;
  }, [allPendingReviews, editorPendingComments, effectiveSessionId]);

  const openCommentPopoverForDoc = React.useCallback(
    (extraAnchor?: Partial<CommentAnchorDto>) => {
      setCommentAnchorDraft({
        artifactId: artifact.artifactId,
        version,
        path: docFile?.path || 'document.md',
        anchorKind: 'paragraph',
        blockIndex: 1,
        startBlock: 1,
        endBlock: 1,
        ...extraAnchor,
      });
      setCommentsPopoverOpen((prev) => !prev);
    },
    [artifact.artifactId, docFile?.path, version],
  );

  const showOfflineBadge = storeOfflineCached || (pulledFromCache && loadFailed);

  return (
    <div
      data-slot="document-artifact-viewer"
      data-artifact-id={artifact.artifactId}
      data-artifact-version={version}
      data-edit-mode={canEdit ? 'wysiwyg' : 'readonly'}
      data-held={isHeld ? 'true' : 'false'}
      className={cn(
        'relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background select-none',
        className,
      )}
    >
      {/* 顶栏状态与操作工具条 */}
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-3 py-1.5 text-xs">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className="truncate font-medium text-foreground" title={artifact.title}>
            {artifact.title}
          </span>
          <StatusMicroBadge tone="muted" className="font-mono tabular">
            {t('artifacts.badges.versionTag', { version })}
          </StatusMicroBadge>
          {isHistoricalVersion ? (
            <StatusMicroBadge tone="amber">
              {t('artifacts.badges.historicalVersion')}
            </StatusMicroBadge>
          ) : null}
          {showOfflineBadge ? (
            <StatusMicroBadge
              data-slot="document-artifact-offline-badge"
              tone="amber"
              icon={<WifiOff className="size-2.5" strokeWidth={1.75} />}
            >
              {t('artifacts.badges.offlineCached')}
            </StatusMicroBadge>
          ) : null}
          {effectiveWriting ? (
            <StatusMicroBadge tone="primary" pulseDot>
              {t('artifacts.badges.writing')}
            </StatusMicroBadge>
          ) : null}
          {hasLinkedFile ? (
            <StatusMicroBadge
              data-slot="document-artifact-linked-badge"
              tone="lapis"
              icon={<Link2 className="size-2.5" strokeWidth={1.75} />}
              title={t('artifacts.viewer.linkedSyncBadge', { path: artifact.linkedRelativePath })}
            >
              {t('artifacts.badges.linkedFile')}
            </StatusMicroBadge>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {canEdit && isDirty ? (
            <>
              <button
                type="button"
                data-slot="document-artifact-discard-btn"
                disabled={saving}
                onClick={() => {
                  setDraftContent(savedContent);
                  setConflictState(null);
                }}
                className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:opacity-45"
              >
                <RotateCcw className="size-3" strokeWidth={1.75} />
                <span>{t('artifacts.actions.discard')}</span>
              </button>
              <button
                type="button"
                data-slot="document-artifact-save-btn"
                disabled={saving}
                onClick={() => void handleSave()}
                className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:opacity-50"
              >
                {saving ? (
                  <Loader2 className="size-3 animate-spin" />
                ) : (
                  <Save className="size-3" strokeWidth={1.75} />
                )}
                <span>{saving ? t('artifacts.actions.saving') : t('artifacts.actions.save')}</span>
              </button>
            </>
          ) : hasLinkedFile && canEdit ? (
            <button
              type="button"
              data-slot="document-artifact-linked-sync-btn"
              disabled={saving}
              title={t('artifacts.viewer.linkedSyncBadge', { path: artifact.linkedRelativePath })}
              onClick={() => void handleSave({ syncLinked: true })}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-secondary px-2 text-[11px] text-foreground tx-fast cursor-pointer hover:bg-accent disabled:opacity-45"
            >
              <Link2 className="size-3" strokeWidth={1.75} />
              <span>{t('artifacts.actions.save')}</span>
            </button>
          ) : null}

          <button
            type="button"
            data-slot="document-artifact-comments-btn"
            aria-pressed={commentsPopoverOpen}
            onClick={() => openCommentPopoverForDoc()}
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11.5px] tx-fast cursor-pointer',
              commentsPopoverOpen
                ? 'border-[var(--verdor-lapis)]/45 bg-[var(--verdor-lapis)]/12 text-[var(--verdor-lapis)]'
                : 'border-border bg-secondary text-foreground hover:bg-accent',
            )}
          >
            <MessageSquareQuote className="size-3.5" strokeWidth={1.75} />
            <span>{t('artifacts.badges.commentCount', { count: effectiveThreads.length })}</span>
          </button>

          <ActionTooltip content={t('artifacts.actions.copyContent')} side="bottom">
            <button
              type="button"
              data-slot="document-artifact-copy-btn"
              aria-label={t('artifacts.actions.copyContent')}
              onClick={() => void handleCopyContent()}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              {copied ? <Check className="size-3.5 text-emphasis" /> : <ClipboardCopy className="size-3.5" />}
            </button>
          </ActionTooltip>

          {onInspectRawFiles ? (
            <ActionTooltip content={t('artifacts.actions.viewRawFiles')} side="bottom">
              <button
                type="button"
                data-slot="document-artifact-raw-btn"
                aria-label={t('artifacts.actions.viewRawFiles')}
                onClick={onInspectRawFiles}
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <FileCode2 className="size-3.5" strokeWidth={1.75} />
              </button>
            </ActionTooltip>
          ) : null}
        </div>
      </div>

      {/* 关联工作区文件提示条 */}
      {hasLinkedFile ? (
        <div
          data-slot="document-artifact-linked-bar"
          className={cn(
            'flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-3 py-1.5 text-[11.5px]',
            linkedConflictWarning
              ? 'bg-[var(--verdor-amber)]/12 text-foreground'
              : 'bg-muted/35 text-muted-foreground',
          )}
        >
          <span className="truncate font-mono">
            {linkedConflictWarning
              ? t('artifacts.viewer.linkedSyncConflict')
              : t('artifacts.viewer.linkedSyncBadge', { path: artifact.linkedRelativePath })}
          </span>
          {linkedConflictWarning ? (
            <button
              type="button"
              data-slot="document-artifact-linked-refresh-btn"
              onClick={() => {
                setLinkedConflictWarning(false);
                void refreshLinkedWorkspaceSha();
              }}
              className="rounded border border-border bg-background px-2 py-0.5 text-[11px] text-foreground tx-fast cursor-pointer hover:bg-accent"
            >
              {t('artifacts.viewer.reload')}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Turn 局部占用锁横幅（绝不阻塞阅读与评论） */}
      {isHeld ? (
        <div
          data-slot="document-artifact-hold-banner"
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-[var(--verdor-amber)]/12 px-3 py-2 text-xs text-foreground"
        >
          <div className="flex items-center gap-2">
            <Lock className="size-3.5 shrink-0 text-[var(--verdor-amber)]" strokeWidth={1.8} />
            <div>
              <div className="font-medium">{t('artifacts.viewer.heldBanner')}</div>
              <div className="text-[11px] text-muted-foreground">
                {t('artifacts.viewer.heldBannerDetail')}
              </div>
            </div>
          </div>
          <button
            type="button"
            data-slot="document-artifact-hold-comment-btn"
            onClick={() => openCommentPopoverForDoc()}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
          >
            <MessageSquareQuote className="size-3" strokeWidth={1.75} />
            <span>{t('artifacts.comments.addComment')}</span>
          </button>
        </div>
      ) : effectiveWriting ? (
        <div
          data-slot="document-artifact-writing-banner"
          className="flex items-center gap-2 border-b border-border/70 bg-emphasis/8 px-3 py-1.5 text-[11.5px] text-foreground"
        >
          <Sparkles className="size-3.5 text-emphasis" strokeWidth={1.75} />
          <span>{t('artifacts.viewer.writingBanner')}</span>
        </div>
      ) : null}

      {/* 历史版本只读横幅 */}
      {isHistoricalVersion ? (
        <div
          data-slot="document-artifact-historical-banner"
          className="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/45 px-3 py-1.5 text-[11.5px] text-muted-foreground"
        >
          <span>{t('artifacts.history.readOnlyBanner', { version })}</span>
          {versionMeta?.note ? <span className="truncate">{versionMeta.note}</span> : null}
        </div>
      ) : null}

      {/* baseVersion 乐观锁冲突三出口恢复条（严格保留本地草稿不丢失） */}
      {conflictState ? (
        <div
          data-slot="document-artifact-conflict-banner"
          role="alert"
          className="flex flex-col gap-2 border-b border-border bg-[var(--verdor-amber)]/14 px-3 py-2 text-xs text-foreground"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-start gap-2">
              <AlertTriangle
                className="mt-0.5 size-4 shrink-0 text-[var(--verdor-amber)]"
                strokeWidth={1.8}
              />
              <div>
                <div className="font-medium">
                  {t('artifacts.viewer.conflictBannerTitle', {
                    latest: conflictState.latestVersion,
                  })}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {t('artifacts.viewer.conflictBannerDesc')}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-slot="artifact-conflict-view-diff-btn"
                onClick={() => onOpenDiff?.(activeBaseVersion, conflictState.latestVersion)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
              >
                <GitCompare className="size-3" strokeWidth={1.75} />
                <span>{t('artifacts.viewer.conflictViewDiff')}</span>
              </button>
              <button
                type="button"
                data-slot="artifact-conflict-merge-latest-btn"
                disabled={conflictState.loadingLatest}
                onClick={() => void handleStartMergeLatest()}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent disabled:opacity-50"
              >
                <span>{t('artifacts.viewer.conflictMergeLatest')}</span>
              </button>
              <button
                type="button"
                data-slot="artifact-conflict-save-new-btn"
                disabled={saving}
                onClick={() =>
                  void handleSave({ overrideBaseVersion: conflictState.latestVersion })
                }
                className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-[11px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:opacity-50"
              >
                <Save className="size-3" strokeWidth={1.75} />
                <span>{t('artifacts.viewer.conflictSaveNewVersion')}</span>
              </button>
            </div>
          </div>

          {conflictState.mergePanelOpen ? (
            <div
              data-slot="artifact-conflict-merge-panel"
              className="grid grid-cols-1 gap-2 rounded-lg border border-border/80 bg-background/95 p-2.5 sm:grid-cols-2"
            >
              <div className="flex flex-col gap-1">
                <div className="text-[11px] font-medium text-muted-foreground">
                  {t('artifacts.history.versionLabel', { version: conflictState.latestVersion })}
                </div>
                <pre className="max-h-36 overflow-auto rounded border border-border/60 bg-muted/35 p-2 font-mono text-[11px] whitespace-pre-wrap break-words text-foreground select-text">
                  {conflictState.loadingLatest
                    ? t('artifacts.viewer.loadingDocument')
                    : (conflictState.latestContent ?? '')}
                </pre>
              </div>
              <div className="flex flex-col gap-1">
                <div className="text-[11px] font-medium text-muted-foreground">
                  {t('files.conflictDialog.localDraftLabel')}
                </div>
                <textarea
                  data-slot="artifact-conflict-merge-editor"
                  rows={5}
                  value={draftContent}
                  onChange={(event) => setDraftContent(event.target.value)}
                  className="max-h-36 w-full resize-none rounded border border-border bg-background p-2 font-mono text-[11px] text-foreground outline-none select-text focus:border-primary"
                />
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* 文档主体画布 + 锚定评论浮层 */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {commentsPopoverOpen ? (
          <div className="pointer-events-auto absolute right-3 top-3 z-[var(--z-popover)] w-[min(392px,calc(100%-24px))]">
            <UnifiedCommentThreadPopover
              open={commentsPopoverOpen}
              onOpenChange={setCommentsPopoverOpen}
              targetKind="ARTIFACT"
              targetId={artifact.artifactId}
              artifactNodeId={resolvedNodeId}
              targetTitle={artifact.title}
              sessionId={effectiveSessionId}
              anchor={commentAnchorDraft}
              threads={effectiveThreads}
              readOnly={commentsReadOnly}
            />
          </div>
        ) : null}

        <div
          data-slot="document-artifact-viewport"
          className="min-h-0 flex-1 overflow-auto p-5 select-text"
        >
          {loading ? (
            <div
              data-slot="document-artifact-skeleton"
              className="mx-auto max-w-[740px] space-y-3 py-4 select-none"
            >
              <div className="h-5 w-2/5 animate-pulse rounded bg-muted" />
              <div className="h-3.5 w-full animate-pulse rounded bg-muted/80" />
              <div className="h-3.5 w-5/6 animate-pulse rounded bg-muted/70" />
              <div className="pt-1 text-[11.5px] text-muted-foreground">
                {t('artifacts.viewer.loadingDocument')}
              </div>
            </div>
          ) : loadFailed ? (
            <div
              data-slot="document-artifact-error"
              className="flex min-h-[200px] flex-col items-center justify-center gap-2 text-center select-none"
            >
              <div className="text-[12.5px] text-muted-foreground">
                {t('artifacts.viewer.loadFailed')}
              </div>
              <button
                type="button"
                data-slot="document-artifact-reload-btn"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-secondary px-2.5 text-xs text-foreground tx-fast cursor-pointer hover:bg-accent"
              >
                <RefreshCw className="size-3.5" strokeWidth={1.75} />
                <span>{t('artifacts.viewer.reload')}</span>
              </button>
            </div>
          ) : canEdit ? (
            <div className="mx-auto max-w-[760px]">
              <ArtifactImageResolverContext.Provider value={artifactImageContextValue}>
                <MarkdownWysiwygEditor
                  value={draftContent}
                  filePath={docFile?.path || 'document.md'}
                  scale={markdownScale}
                  comments={editorPendingComments}
                  onChange={(nextMarkdown) => setDraftContent(nextMarkdown)}
                  onSave={() => void handleSave()}
                  onAddComment={handleAddParagraphComment}
                  onRemoveComment={handleRemoveEditorComment}
                />
              </ArtifactImageResolverContext.Provider>
            </div>
          ) : (
            <div
              data-slot="document-artifact-readonly-body"
              className="mx-auto max-w-[760px]"
            >
              <ArtifactImageResolverContext.Provider value={artifactImageContextValue}>
                <VerdorMarkdown
                  content={draftContent}
                  profile="file-reader"
                  scaleOverride={markdownScale}
                />
              </ArtifactImageResolverContext.Provider>
            </div>
          )}
        </div>
      </div>

      {/* 底部统一 PendingReview 待发审阅批注悬浮坞 */}
      {dockComments.length > 0 ? (
        <div
          data-slot="document-artifact-pending-review-host"
          className="shrink-0 border-t border-border/70 bg-background/95 p-2"
        >
          <PendingReview
            comments={dockComments}
            onJump={(comment) => {
              void jumpToPendingReviewComment(comment);
            }}
            open={reviewDockOpen}
            setOpen={setReviewDockOpen}
            sending={sendingReview}
            setSending={setSendingReview}
          />
        </div>
      ) : null}
    </div>
  );
};
DocumentArtifactViewer.displayName = 'DocumentArtifactViewer';
