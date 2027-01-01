/**
 * `[Renderer]` 内置交互网页（`web`）产物双运行时沙箱查看器组件（`design/0071`）。
 *
 * @remarks
 * - 顶栏提供「浏览 / 批注 / 源码」三态切换（`view` / `comment` / `edit`），避免批注交互与页面点击冲突；
 * - 提供「纯离线模式」开关，联动 `useUiStore.setArtifactWebOfflineOnly` 与 `onToggleOfflineOnly`，
 *   切换后立即更新 iframe `key` 触发重载生效；
 * - 存在外联请求拦截（`blockedRequestCount > 0`）时展示柔和安全横幅（自然中文，零底层协议术语）；
 * - **双运行时沙箱隔离**：
 *   - Electron 运行时：经 `@/platform` `artifact.buildPreviewUrl` 获取每产物独占 Origin 的 `verdor-artifact://` 地址，
 *     渲染 `<iframe sandbox="allow-scripts allow-same-origin allow-forms allow-downloads" />`；
 *   - 纯 Web SPA 运行时：加载静态壳 `/artifact-sandbox.html#nonce=<nonce>`，**绝对去除 `allow-same-origin`**
 *     （仅 `sandbox="allow-scripts allow-forms allow-downloads"` 强制 Opaque Origin），握手就绪后经
 *     `MessageChannel` / `MessagePort` 将当前版本全部文件的只读 VFS 字节与 `offlineOnly` 策略推送至沙箱。
 */

import * as React from 'react';
import {
  AlertTriangle,
  Code2,
  Eye,
  Loader2,
  MessageSquareQuote,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  ARTIFACT_ALLOWED_CDN_HOSTS,
  buildCanonicalArtifactRef,
  computeArtifactOriginHash,
  type ArtifactBlockedRequestReport,
  type ArtifactVersionFileDto,
  type CommentAnchorDto,
  type CommentThreadDto,
} from '@shared/types/artifact';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { ActionTooltip } from '@/components/ui/tooltip';
import { detectRuntime } from '@/platform/runtime';
import {
  artifactVersionDetailKey,
  commentTargetKey,
  useArtifactStore,
} from '@/stores/artifact.store';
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
import type { WebArtifactViewerProps } from './viewer-types';

// ==============================
// 导出模式类型与沙箱属性常量
// ==============================

/** 网页产物查看器三态交互模式。 */
export type WebArtifactViewerMode = 'view' | 'comment' | 'edit';

/** Electron 桌面端独立 Origin 沙箱权限集。 */
export const ELECTRON_WEB_ARTIFACT_SANDBOX =
  'allow-scripts allow-same-origin allow-forms allow-downloads';

/** 纯 Web SPA 强制 Opaque Origin 沙箱权限集（绝对不含 `allow-same-origin`）。 */
export const WEB_SPA_ARTIFACT_SANDBOX = 'allow-scripts allow-forms allow-downloads';

const EMPTY_FILES: readonly ArtifactVersionFileDto[] = [];
const EMPTY_THREADS: readonly CommentThreadDto[] = [];

const COMMON_ELEMENT_TAGS = ['body', 'header', 'main', 'section', 'button', 'form'] as const;

function generateSandboxNonce(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID().replace(/-/g, '');
    }
  } catch {
    // 无 crypto 环境走下方随机回退
  }
  return `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

function isBinaryMimeOrExt(file: ArtifactVersionFileDto): boolean {
  const mime = (file.mimeType || '').toLowerCase();
  if (
    mime.startsWith('text/') ||
    mime.includes('javascript') ||
    mime.includes('ecmascript') ||
    mime.includes('json') ||
    mime.includes('xml') ||
    mime.includes('svg') ||
    mime.includes('css')
  ) {
    return false;
  }
  if (/\.(?:html?|css|m?js|cjs|ts|json|svg|txt|md|xml|csv)$/i.test(file.path)) {
    return false;
  }
  return Boolean(mime && !mime.startsWith('text/'));
}

function formatCompactBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ==============================
// 导出网页产物双运行时沙箱查看器组件
// ==============================

/**
 * `[Renderer]` 内置网页产物（`web_app`）双运行时隔离沙箱预览与离线网络护栏查看器。
 *
 * @remarks
 * 对应设计与规范见 `design/0071`、`design/0085`、`spec/0007` 与 `spec/0008`；
 * 在 Electron 端通过独立 `verdor-artifact://` 哈希隔离源加载、在纯 Web 端通过沙箱 `iframe` / 离线受控预览渲染，
 * 支持「仅离线模式」切换、外链拦截计数提示以及同源版本评论联动。
 *
 * @param props - 组件属性 {@link WebArtifactViewerProps}
 * @returns 网页产物沙箱查看器元素
 */
export const WebArtifactViewer: React.FC<WebArtifactViewerProps> = ({
  artifact,
  artifactNodeId,
  version,
  versionMeta,
  files,
  isHistoricalVersion,
  readOnly = false,
  sessionId,
  threads,
  offlineOnly: offlineOnlyProp,
  onToggleOfflineOnly,
  blockedRequestCount: blockedCountProp,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  const storeOfflineOnly = useUiStore((s) => s.artifactWebOfflineOnly);
  const effectiveOfflineOnly = offlineOnlyProp ?? storeOfflineOnly;

  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const effectiveSessionId = (sessionId ?? activeSessionId ?? '').trim();
  const resolvedNodeId = resolveArtifactTargetNodeId({
    explicitNodeId: artifactNodeId,
    artifact,
  });

  const detailKey = artifactVersionDetailKey(artifact.artifactId, version);
  const cachedVersionDetail = useArtifactStore((s) => s.versionDetailByKey[detailKey]);
  const effectiveFiles = files.length > 0 ? files : (cachedVersionDetail?.files ?? EMPTY_FILES);

  const originHash = React.useMemo(
    () => computeArtifactOriginHash(buildCanonicalArtifactRef(artifact.artifactId, artifact.daemonId)),
    [artifact.artifactId, artifact.daemonId],
  );
  const storeBlockedReport = useArtifactStore((s) => s.blockedRequestsByOrigin[originHash]);
  const storeHold = useArtifactStore((s) => s.holdsByArtifactId[artifact.artifactId] ?? null);
  const targetCommentKey = commentTargetKey('ARTIFACT', artifact.artifactId);
  const storeThreads = useArtifactStore((s) => s.commentsByTargetKey[targetCommentKey]);
  const allPendingReviews = useWorkspaceStore((s) => s.pendingReviewComments);

  const effectiveThreads = threads ?? storeThreads ?? EMPTY_THREADS;
  const effectiveHold = storeHold ?? artifact.activeHold ?? null;
  const isElectronRuntime = detectRuntime() === 'electron';

  const [mode, setMode] = React.useState<WebArtifactViewerMode>('view');
  const [reloadNonce, setReloadNonce] = React.useState(0);
  const [sandboxNonce, setSandboxNonce] = React.useState<string>(() => generateSandboxNonce());
  const [electronPreviewUrl, setElectronPreviewUrl] = React.useState('');
  const [loadingSandbox, setLoadingSandbox] = React.useState(false);
  const [sandboxError, setSandboxError] = React.useState<string | null>(null);
  const [webBlockedCount, setWebBlockedCount] = React.useState(0);

  // 批注模式状态
  const [selectedElementTag, setSelectedElementTag] = React.useState<string>('body');
  const [commentsPopoverOpen, setCommentsPopoverOpen] = React.useState(false);
  const [reviewDockOpen, setReviewDockOpen] = React.useState(false);
  const [sendingReview, setSendingReview] = React.useState(false);

  // 源码模式状态
  const [selectedSourcePath, setSelectedSourcePath] = React.useState<string>('');
  const [sourceLoading, setSourceLoading] = React.useState(false);
  const [sourceSavedText, setSourceSavedText] = React.useState('');
  const [sourceDraftText, setSourceDraftText] = React.useState('');
  const [sourceSaving, setSourceSaving] = React.useState(false);
  const [sourceConflictLatest, setSourceConflictLatest] = React.useState<number | null>(null);

  const webIframeRef = React.useRef<HTMLIFrameElement | null>(null);
  const activePortRef = React.useRef<MessagePort | null>(null);
  const handshakeReadyRef = React.useRef(false);
  const effectiveFilesRef = React.useRef(effectiveFiles);
  effectiveFilesRef.current = effectiveFiles;

  const canEditSource = Boolean(
    !isHistoricalVersion && !readOnly && artifact.deletedUnixMs === 0 && !effectiveHold,
  );
  const commentsReadOnly = Boolean(readOnly || artifact.deletedUnixMs > 0);
  const effectiveBlockedCount = Math.max(
    blockedCountProp ?? 0,
    storeBlockedReport?.blockedCount ?? 0,
    webBlockedCount,
  );

  // 缺少文件清单时主动拉取版本详情
  React.useEffect(() => {
    if (files.length > 0 || cachedVersionDetail?.files?.length) return;
    if (!artifact.artifactId || version <= 0) return;
    void useArtifactStore
      .getState()
      .loadArtifactVersion(artifact.artifactId, version, resolvedNodeId);
  }, [artifact.artifactId, cachedVersionDetail?.files?.length, files.length, resolvedNodeId, version]);

  // 自动加载评论线程
  React.useEffect(() => {
    if (threads !== undefined || !artifact.artifactId) return;
    void useArtifactStore.getState().loadCommentThreads(
      {
        targetKind: 'ARTIFACT',
        targetId: artifact.artifactId,
        includeResolved: true,
      },
      resolvedNodeId,
    );
  }, [artifact.artifactId, resolvedNodeId, threads]);

  // 推进已读水位
  React.useEffect(() => {
    if (!isHistoricalVersion && version > artifact.seenVersion) {
      void useArtifactStore
        .getState()
        .markArtifactSeen(artifact.artifactId, version, resolvedNodeId);
    }
  }, [artifact.artifactId, artifact.seenVersion, isHistoricalVersion, resolvedNodeId, version]);

  // 切换纯离线模式或版本时，为 Web SPA 生成新 nonce 并重载沙箱
  React.useEffect(() => {
    setWebBlockedCount(0);
    setSandboxError(null);
    setSandboxNonce(generateSandboxNonce());
  }, [artifact.artifactId, effectiveOfflineOnly, reloadNonce, version]);

  // Electron 运行时经 @/platform 获取 verdor-artifact:// 专属 Origin 协议地址（显式绑定 { nodeId, daemonId }）
  React.useEffect(() => {
    if (!isElectronRuntime) {
      setElectronPreviewUrl('');
      return;
    }
    let cancelled = false;
    setLoadingSandbox(true);
    setSandboxError(null);
    void useArtifactStore
      .getState()
      .buildPreviewUrl(
        {
          nodeId: resolvedNodeId,
          daemonId: artifact.daemonId || resolvedNodeId,
          artifactId: artifact.artifactId,
          version,
          assetPath: 'index.html',
        },
        resolvedNodeId,
      )
      .then((res) => {
        if (cancelled) return;
        setElectronPreviewUrl(res?.url ?? '');
        setLoadingSandbox(false);
      })
      .catch(() => {
        if (cancelled) return;
        setSandboxError('load_failed');
        setLoadingSandbox(false);
      });

    return () => {
      cancelled = true;
    };
  }, [artifact.artifactId, artifact.daemonId, isElectronRuntime, reloadNonce, resolvedNodeId, version]);

  // 关闭遗留的 Web MessagePort
  const disposeActivePort = React.useCallback(() => {
    handshakeReadyRef.current = false;
    const port = activePortRef.current;
    if (!port) return;
    activePortRef.current = null;
    try {
      port.postMessage({ type: 'verdor-artifact:dispose' });
      port.close();
    } catch {
      // 端口已关闭时静默忽略
    }
  }, []);

  const pushVfsToWebSandbox = React.useCallback(
    async (port: MessagePort, filesToMount: readonly ArtifactVersionFileDto[]) => {
      if (filesToMount.length === 0) return;
      const vfsFiles: Array<{
        readonly path: string;
        readonly mimeType: string;
        readonly bytes: Uint8Array;
      }> = [];
      for (const file of filesToMount) {
        const pulled = await useArtifactStore
          .getState()
          .pullBlob(file.blobSha256, { artifactId: artifact.artifactId, nodeId: resolvedNodeId });
        if (pulled) {
          vfsFiles.push({
            path: file.path,
            mimeType: file.mimeType || 'application/octet-stream',
            bytes: pulled.bytes,
          });
        }
      }
      if (activePortRef.current !== port) return;
      port.postMessage({
        type: 'verdor-artifact:mount',
        entryPath: 'index.html',
        offlineOnly: effectiveOfflineOnly,
        allowedCdnHosts: [...ARTIFACT_ALLOWED_CDN_HOSTS],
        files: vfsFiles,
      });
    },
    [artifact.artifactId, effectiveOfflineOnly, resolvedNodeId],
  );

  // 若文件清单在握手完成后才异步就绪，自动补推一次 VFS 挂载帧
  React.useEffect(() => {
    if (isElectronRuntime || !handshakeReadyRef.current || !activePortRef.current) return;
    if (effectiveFiles.length === 0) return;
    void pushVfsToWebSandbox(activePortRef.current, effectiveFiles);
  }, [effectiveFiles, isElectronRuntime, pushVfsToWebSandbox]);

  React.useEffect(() => {
    return () => {
      disposeActivePort();
    };
  }, [disposeActivePort]);

  // 纯 Web SPA 壳页 onLoad 后建立 MessageChannel 握手并推送只读 VFS 与 offlineOnly 策略
  const handleWebSandboxLoad = React.useCallback(() => {
    if (isElectronRuntime) return;
    const iframeWin = webIframeRef.current?.contentWindow;
    if (!iframeWin || typeof MessageChannel === 'undefined') return;

    disposeActivePort();
    const channel = new MessageChannel();
    const hostPort = channel.port1;
    activePortRef.current = hostPort;

    hostPort.onmessage = (event: MessageEvent) => {
      const msg = event.data as {
        readonly type?: string;
        readonly message?: string;
        readonly url?: string;
        readonly method?: string;
        readonly reason?: string;
      } | null;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'verdor-artifact:handshake-ok') {
        handshakeReadyRef.current = true;
        void pushVfsToWebSandbox(hostPort, effectiveFilesRef.current);
        return;
      }

      if (msg.type === 'verdor-artifact:ready') {
        setLoadingSandbox(false);
        setSandboxError(null);
        return;
      }

      if (msg.type === 'verdor-artifact:blocked') {
        setWebBlockedCount((prev) => prev + 1);
        const storeState = useArtifactStore.getState();
        const prevReport = storeState.blockedRequestsByOrigin[originHash];
        const nextOriginCount = (prevReport?.blockedCount ?? 0) + 1;
        const prevTotal = Object.values(storeState.blockedRequestsByOrigin).reduce(
          (acc, entry) => Math.max(acc, entry.totalBlockedCount),
          0,
        );
        const rawReason = msg.reason;
        const reason: ArtifactBlockedRequestReport['reason'] =
          rawReason === 'offline_only' ||
          rawReason === 'non_readonly_method' ||
          rawReason === 'disallowed_host' ||
          rawReason === 'cross_artifact_origin' ||
          rawReason === 'disallowed_scheme'
            ? rawReason
            : 'disallowed_host';
        storeState.recordNetworkBlocked({
          originHash,
          artifactId: artifact.artifactId,
          url: typeof msg.url === 'string' ? msg.url : '',
          method: typeof msg.method === 'string' ? msg.method : 'GET',
          reason,
          blockedCount: nextOriginCount,
          totalBlockedCount: prevTotal + 1,
          timestampUnixMs: Date.now(),
        });
        return;
      }

      if (msg.type === 'verdor-artifact:error') {
        setLoadingSandbox(false);
        setSandboxError(msg.message || 'load_failed');
      }
    };
    hostPort.start();

    try {
      iframeWin.postMessage(
        { type: 'verdor-artifact:init', nonce: sandboxNonce },
        '*',
        [channel.port2],
      );
    } catch {
      setSandboxError('load_failed');
    }
  }, [
    artifact.artifactId,
    disposeActivePort,
    isElectronRuntime,
    originHash,
    pushVfsToWebSandbox,
    sandboxNonce,
  ]);

  // 切换纯离线模式：联动 ui.store 与 onToggleOfflineOnly，更新 reloadNonce 即时重载 iframe
  const handleToggleOfflineOnly = React.useCallback(() => {
    const next = !effectiveOfflineOnly;
    useUiStore.getState().setArtifactWebOfflineOnly(next);
    onToggleOfflineOnly?.(next);
    setReloadNonce((n) => n + 1);
  }, [effectiveOfflineOnly, onToggleOfflineOnly]);

  // 切入批注模式时自动打开评论浮层
  const handleSelectMode = React.useCallback((nextMode: WebArtifactViewerMode) => {
    setMode(nextMode);
    if (nextMode === 'comment') {
      setCommentsPopoverOpen(true);
    } else {
      setCommentsPopoverOpen(false);
    }
  }, []);

  // 源码模式默认选中 index.html 或首个文件（同步推导，避免首帧空窗闪烁）
  const effectiveSourcePath = React.useMemo(() => {
    if (selectedSourcePath && effectiveFiles.some((f) => f.path === selectedSourcePath)) {
      return selectedSourcePath;
    }
    const defaultFile =
      effectiveFiles.find((f) => f.path.toLowerCase() === 'index.html') ?? effectiveFiles[0];
    return defaultFile?.path ?? '';
  }, [effectiveFiles, selectedSourcePath]);

  const selectedSourceFile = React.useMemo(
    () => effectiveFiles.find((f) => f.path === effectiveSourcePath) ?? null,
    [effectiveFiles, effectiveSourcePath],
  );
  const selectedSourceIsBinary = selectedSourceFile
    ? isBinaryMimeOrExt(selectedSourceFile)
    : false;
  const sourceDirty = sourceDraftText !== sourceSavedText;

  // 拉取源码模式选中文件内容
  React.useEffect(() => {
    if (mode !== 'edit' || !selectedSourceFile || selectedSourceIsBinary) return;
    let cancelled = false;
    setSourceLoading(true);
    setSourceConflictLatest(null);
    void useArtifactStore
      .getState()
      .pullBlob(selectedSourceFile.blobSha256, {
        artifactId: artifact.artifactId,
        nodeId: resolvedNodeId,
      })
      .then((res) => {
        if (cancelled) return;
        const text = res ? new TextDecoder('utf-8').decode(res.bytes) : '';
        setSourceSavedText(text);
        setSourceDraftText(text);
        setSourceLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setSourceLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [artifact.artifactId, mode, resolvedNodeId, selectedSourceFile, selectedSourceIsBinary]);

  const handleSaveSourceFile = React.useCallback(
    async (overrideBaseVersion?: number) => {
      if (!selectedSourceFile || !canEditSource || sourceSaving) return;
      setSourceSaving(true);
      try {
        const res = await useArtifactStore.getState().updateArtifact(
          {
            artifactId: artifact.artifactId,
            baseVersion: overrideBaseVersion ?? version,
            sessionId: effectiveSessionId,
            files: [
              {
                path: selectedSourceFile.path,
                inlineContent: sourceDraftText,
                mimeType: selectedSourceFile.mimeType || 'text/plain; charset=utf-8',
              },
            ],
          },
          resolvedNodeId,
        );
        if (!res) return;
        if (res.conflict) {
          setSourceConflictLatest(
            res.latestVersion > 0 ? res.latestVersion : artifact.headVersion,
          );
          return;
        }
        setSourceSavedText(sourceDraftText);
        setSourceConflictLatest(null);
        setReloadNonce((n) => n + 1);
        useUiStore.getState().pushToast(t('artifacts.actions.saved'));
      } catch (err) {
        useUiStore.getState().pushToast(
          t('artifacts.toasts.actionFailed', {
            reason: err instanceof Error ? err.message : String(err),
          }),
          'error',
        );
      } finally {
        setSourceSaving(false);
      }
    },
    [
      artifact.artifactId,
      artifact.headVersion,
      canEditSource,
      effectiveSessionId,
      resolvedNodeId,
      selectedSourceFile,
      sourceDraftText,
      sourceSaving,
      t,
      version,
    ],
  );

  // 聚合当前网页产物待发批注到 PendingReview 悬浮坞
  const dockComments = React.useMemo<PendingReviewComment[]>(() => {
    const wsScoped = filterPendingReviewsForSession(allPendingReviews, effectiveSessionId);
    const out = [...wsScoped];
    const seenThreadIds = new Set(
      out.map((item) => item.threadId?.trim()).filter((id): id is string => Boolean(id)),
    );
    for (const thread of effectiveThreads) {
      const projected = projectArtifactThreadToPendingReview(
        thread,
        artifact.title,
        effectiveSessionId,
      );
      if (projected && (!projected.threadId || !seenThreadIds.has(projected.threadId))) {
        out.push(projected);
        if (projected.threadId) seenThreadIds.add(projected.threadId);
      }
    }
    return out;
  }, [allPendingReviews, artifact.title, effectiveSessionId, effectiveThreads]);

  const commentAnchor: Partial<CommentAnchorDto> = React.useMemo(
    () => ({
      artifactId: artifact.artifactId,
      version,
      path: 'index.html',
      elementTag: selectedElementTag.trim() || 'body',
      offset: 0,
    }),
    [artifact.artifactId, selectedElementTag, version],
  );

  const useElectronSandbox = Boolean(
    isElectronRuntime && electronPreviewUrl.startsWith('verdor-artifact://'),
  );
  const iframeKey = `${useElectronSandbox ? 'electron' : 'web'}:${artifact.artifactId}:v${version}:${effectiveOfflineOnly ? 'offline' : 'online'}:${reloadNonce}`;
  const webSandboxSrc = `/artifact-sandbox.html#nonce=${encodeURIComponent(sandboxNonce)}`;

  return (
    <div
      data-slot="web-artifact-viewer"
      data-artifact-id={artifact.artifactId}
      data-artifact-version={version}
      data-mode={mode}
      data-offline-only={effectiveOfflineOnly ? 'true' : 'false'}
      className={cn(
        'relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background select-none',
        className,
      )}
    >
      {/* 顶栏：三态模式切换 + 纯离线模式开关 + 重载 */}
      <div className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-1.5 text-xs">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="max-w-[160px] truncate font-medium text-foreground" title={artifact.title}>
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
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* 三态模式切换：浏览 / 批注 / 源码 */}
          <div
            role="tablist"
            aria-label={artifact.title}
            className="inline-flex items-center rounded-lg border border-border bg-muted/45 p-0.5"
          >
            {(
              [
                ['view', t('artifacts.viewer.modeBrowse'), Eye],
                ['comment', t('artifacts.viewer.modeAnnotate'), MessageSquareQuote],
                ['edit', t('artifacts.viewer.modeSource'), Code2],
              ] as const
            ).map(([mKey, label, Icon]) => {
              const active = mode === mKey;
              return (
                <button
                  key={mKey}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-slot="web-artifact-mode-btn"
                  data-mode={mKey}
                  onClick={() => handleSelectMode(mKey)}
                  className={cn(
                    'inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium tx-fast cursor-pointer',
                    active
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon className="size-3" strokeWidth={1.75} />
                  <span>{label}</span>
                  {mKey === 'comment' && effectiveThreads.length > 0 ? (
                    <span className="rounded bg-[var(--verdor-lapis)]/14 px-1 text-[10px] text-[var(--verdor-lapis)] tabular">
                      {effectiveThreads.length}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* 纯离线模式切换按钮 */}
          <ActionTooltip
            content={
              effectiveOfflineOnly
                ? t('artifacts.viewer.offlineOnlyOnHint')
                : t('artifacts.viewer.offlineOnlyOffHint')
            }
            side="bottom"
          >
            <button
              type="button"
              data-slot="web-artifact-offline-toggle"
              aria-pressed={effectiveOfflineOnly}
              aria-label={t('artifacts.viewer.offlineOnlyToggleAria')}
              onClick={handleToggleOfflineOnly}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium tx-fast cursor-pointer',
                effectiveOfflineOnly
                  ? 'border-emphasis/45 bg-emphasis/12 text-emphasis'
                  : 'border-border bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              {effectiveOfflineOnly ? (
                <WifiOff className="size-3" strokeWidth={1.8} />
              ) : (
                <Wifi className="size-3" strokeWidth={1.8} />
              )}
              <span>{t('artifacts.viewer.offlineOnlyLabel')}</span>
            </button>
          </ActionTooltip>

          <ActionTooltip content={t('artifacts.viewer.reload')} side="bottom">
            <button
              type="button"
              data-slot="web-artifact-reload-btn"
              aria-label={t('artifacts.viewer.reload')}
              onClick={() => setReloadNonce((n) => n + 1)}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
            </button>
          </ActionTooltip>
        </div>
      </div>

      {/* 历史版本只读横幅 */}
      {isHistoricalVersion ? (
        <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/45 px-3 py-1.5 text-[11.5px] text-muted-foreground">
          <span>{t('artifacts.history.readOnlyBanner', { version })}</span>
          {versionMeta?.note ? <span className="truncate">{versionMeta.note}</span> : null}
        </div>
      ) : null}

      {/* 受限外联请求拦截横幅（自然中文，零底层协议词） */}
      {effectiveBlockedCount > 0 ? (
        <div
          data-slot="web-artifact-blocked-banner"
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-[var(--verdor-amber)]/12 px-3 py-1.5 text-xs text-foreground"
        >
          <div className="flex items-center gap-1.5">
            <ShieldAlert
              className="size-3.5 shrink-0 text-[var(--verdor-amber)]"
              strokeWidth={1.8}
            />
            <span>
              {t('artifacts.viewer.blockedRequestsBanner', { count: effectiveBlockedCount })}
            </span>
          </div>
          {!effectiveOfflineOnly ? (
            <button
              type="button"
              data-slot="web-artifact-blocked-offline-btn"
              onClick={handleToggleOfflineOnly}
              className="rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
            >
              {t('artifacts.viewer.blockedRequestsAction')}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* 批注模式辅助定位条 */}
      {mode === 'comment' ? (
        <div
          data-slot="web-artifact-annotate-bar"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-[var(--verdor-lapis)]/8 px-3 py-1.5 text-[11.5px]"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {COMMON_ELEMENT_TAGS.map((tag) => (
              <button
                key={tag}
                type="button"
                data-slot="web-artifact-element-tag-btn"
                data-element-tag={tag}
                onClick={() => {
                  setSelectedElementTag(tag);
                  setCommentsPopoverOpen(true);
                }}
                className={cn(
                  'rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] tx-fast cursor-pointer',
                  selectedElementTag === tag
                    ? 'border-[var(--verdor-lapis)] bg-[var(--verdor-lapis)]/14 text-[var(--verdor-lapis)]'
                    : 'border-border bg-background text-muted-foreground hover:text-foreground',
                )}
              >
                &lt;{tag}&gt;
              </button>
            ))}
          </div>
          <button
            type="button"
            data-slot="web-artifact-open-comments-btn"
            onClick={() => setCommentsPopoverOpen((prev) => !prev)}
            className="inline-flex h-6 items-center gap-1 rounded-md bg-primary px-2 text-[11px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
          >
            <MessageSquareQuote className="size-3" strokeWidth={1.75} />
            <span>{t('artifacts.comments.addComment')}</span>
          </button>
        </div>
      ) : null}

      {/* 主体视口：源码模式 OR 双运行时沙箱 iframe */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {mode === 'edit' ? (
          <div
            data-slot="web-artifact-source-view"
            className="flex min-h-0 flex-1 overflow-hidden"
          >
            {/* 左侧文件清单 */}
            <aside className="w-44 shrink-0 overflow-y-auto border-r border-border bg-muted/25 p-2">
              <div className="mb-1.5 px-1.5 text-[10.5px] font-medium text-muted-foreground">
                {t('artifacts.viewer.rawFilesTitle')}
              </div>
              {effectiveFiles.length === 0 ? (
                <div className="px-1.5 py-2 text-[11px] text-muted-foreground">
                  {t('artifacts.viewer.rawFilesEmpty')}
                </div>
              ) : (
                <ul className="space-y-0.5">
                  {effectiveFiles.map((file) => {
                    const active = file.path === effectiveSourcePath;
                    return (
                      <li key={file.path}>
                        <button
                          type="button"
                          data-slot="web-artifact-source-file-btn"
                          data-file-path={file.path}
                          onClick={() => setSelectedSourcePath(file.path)}
                          className={cn(
                            'flex w-full items-center justify-between gap-1 rounded-md px-2 py-1 text-left font-mono text-[11px] tx-fast cursor-pointer',
                            active
                              ? 'bg-accent text-foreground font-medium'
                              : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                          )}
                        >
                          <span className="truncate">{file.path}</span>
                          <span className="shrink-0 text-[10px] opacity-70 tabular">
                            {formatCompactBytes(file.sizeBytes)}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </aside>

            {/* 右侧源码编辑器 / 只读源码区 */}
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
              {selectedSourceFile ? (
                <>
                  <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3 py-1.5 text-[11.5px]">
                    <span className="truncate font-mono text-foreground">
                      {selectedSourceFile.path}
                    </span>
                    {canEditSource && !selectedSourceIsBinary && sourceDirty ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          data-slot="web-artifact-source-discard-btn"
                          disabled={sourceSaving}
                          onClick={() => {
                            setSourceDraftText(sourceSavedText);
                            setSourceConflictLatest(null);
                          }}
                          className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                        >
                          <RotateCcw className="size-3" />
                          <span>{t('artifacts.actions.discard')}</span>
                        </button>
                        <button
                          type="button"
                          data-slot="web-artifact-source-save-btn"
                          disabled={sourceSaving}
                          onClick={() => void handleSaveSourceFile()}
                          className="inline-flex h-6 items-center gap-1 rounded bg-primary px-2 text-[11px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:opacity-50"
                        >
                          <Save className="size-3" />
                          <span>
                            {sourceSaving
                              ? t('artifacts.actions.saving')
                              : t('artifacts.actions.save')}
                          </span>
                        </button>
                      </div>
                    ) : null}
                  </div>

                  {sourceConflictLatest !== null ? (
                    <div
                      data-slot="web-artifact-source-conflict-banner"
                      className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-[var(--verdor-amber)]/14 px-3 py-1.5 text-[11.5px] text-foreground"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <AlertTriangle className="size-3.5 text-[var(--verdor-amber)]" />
                        {t('artifacts.viewer.conflictBannerTitle', {
                          latest: sourceConflictLatest,
                        })}
                      </span>
                      <button
                        type="button"
                        data-slot="web-artifact-source-save-new-btn"
                        disabled={sourceSaving}
                        onClick={() => void handleSaveSourceFile(sourceConflictLatest)}
                        className="rounded bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
                      >
                        {t('artifacts.viewer.conflictSaveNewVersion')}
                      </button>
                    </div>
                  ) : null}

                  {sourceLoading ? (
                    <div className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="size-4 animate-spin" />
                      <span>{t('artifacts.viewer.loadingWeb')}</span>
                    </div>
                  ) : selectedSourceIsBinary ? (
                    <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
                      {t('artifacts.viewer.rawFileBinaryHint', {
                        size: formatCompactBytes(selectedSourceFile.sizeBytes),
                      })}
                    </div>
                  ) : canEditSource ? (
                    <textarea
                      data-slot="web-artifact-source-editor"
                      value={sourceDraftText}
                      onChange={(event) => setSourceDraftText(event.target.value)}
                      spellCheck={false}
                      className="min-h-0 flex-1 resize-none bg-background p-3 font-mono text-[length:var(--code-font-size)] leading-[var(--code-line-height)] text-foreground outline-none select-text"
                    />
                  ) : (
                    <pre
                      data-slot="web-artifact-source-readonly"
                      className="min-h-0 flex-1 overflow-auto bg-background p-3 font-mono text-[length:var(--code-font-size)] leading-[var(--code-line-height)] whitespace-pre-wrap break-words text-foreground select-text"
                    >
                      {sourceDraftText}
                    </pre>
                  )}
                </>
              ) : (
                <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
                  {t('artifacts.viewer.selectFilePrompt')}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
            {sandboxError ? (
              <div
                data-slot="web-artifact-error"
                className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground"
              >
                <span>
                  {sandboxError === 'load_failed' ? t('artifacts.viewer.loadFailed') : sandboxError}
                </span>
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-secondary px-2.5 text-foreground tx-fast cursor-pointer hover:bg-accent"
                >
                  <RefreshCw className="size-3.5" />
                  <span>{t('artifacts.viewer.reload')}</span>
                </button>
              </div>
            ) : loadingSandbox && isElectronRuntime && !electronPreviewUrl ? (
              <div
                data-slot="web-artifact-loading"
                className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-xs text-muted-foreground"
              >
                <Loader2 className="size-4 animate-spin" />
                <span>{t('artifacts.viewer.loadingWeb')}</span>
              </div>
            ) : useElectronSandbox ? (
              <iframe
                key={iframeKey}
                data-slot="web-artifact-iframe"
                data-sandbox-runtime="electron"
                data-offline-only={effectiveOfflineOnly ? 'true' : 'false'}
                title={artifact.title}
                src={electronPreviewUrl}
                sandbox={ELECTRON_WEB_ARTIFACT_SANDBOX}
                referrerPolicy="no-referrer"
                className={cn(
                  'min-h-0 w-full flex-1 border-0 bg-background',
                  mode === 'comment' && 'pointer-events-none',
                )}
              />
            ) : (
              <iframe
                key={iframeKey}
                ref={webIframeRef}
                data-slot="web-artifact-iframe"
                data-sandbox-runtime="web"
                data-offline-only={effectiveOfflineOnly ? 'true' : 'false'}
                title={artifact.title}
                src={webSandboxSrc}
                sandbox={WEB_SPA_ARTIFACT_SANDBOX}
                referrerPolicy="no-referrer"
                onLoad={handleWebSandboxLoad}
                className={cn(
                  'min-h-0 w-full flex-1 border-0 bg-background',
                  mode === 'comment' && 'pointer-events-none',
                )}
              />
            )}

            {/* 批注模式锚定统一评论线程浮层 */}
            {mode === 'comment' && commentsPopoverOpen ? (
              <div className="pointer-events-auto absolute right-3 top-3 z-[var(--z-popover)] w-[min(392px,calc(100%-24px))]">
                <UnifiedCommentThreadPopover
                  open={commentsPopoverOpen}
                  onOpenChange={setCommentsPopoverOpen}
                  targetKind="ARTIFACT"
                  targetId={artifact.artifactId}
                  artifactNodeId={resolvedNodeId}
                  targetTitle={artifact.title}
                  sessionId={effectiveSessionId}
                  anchor={commentAnchor}
                  threads={effectiveThreads}
                  readOnly={commentsReadOnly}
                />
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* 底部统一 PendingReview 悬浮坞 */}
      {dockComments.length > 0 ? (
        <div
          data-slot="web-artifact-pending-review-host"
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
WebArtifactViewer.displayName = 'WebArtifactViewer';
