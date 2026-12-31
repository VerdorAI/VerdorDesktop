/**
 * `[Renderer]` 零 CSP 放宽的 SDUI 正文远程图片安全解析器与 Provider（`design/0078`、`spec/0005`）。
 *
 * @remarks
 * 与 {@link SduiUserAvatar} 同源采用 Daemon `QueryPluginData` 代理链路，专用于承载 Issue / PR / Comment /
 * CI 摘要中的正文图片（截图、GIF 录屏与 SVG 徽章）：
 * - 全链路仅放行经 Daemon 魔数与安全清洗校验的 `data:image/(png|jpeg|webp|gif|avif|svg+xml);base64,...`；
 * - 渲染进程侧内置有界 LRU 内存缓存（最多 64 张 / 24 MiB）、单飞去重与 4 路并发限流，既保证多图流式渐进加载，
 *   又不冲爆守护进程与远端 CDN；
 * - 账号切换或断连复位时由 `plugin.store` 同步调用 {@link clearSduiRemoteImageCaches} 清空隔离缓存。
 */

import * as React from 'react';
import {
  RemoteImageResolverContext,
  type RemoteImageResolverContextValue,
  type ResolvedRemoteImageAsset,
} from '@/components/markdown';
import { usePluginStore } from '@/stores/plugin.store';
import { buildPluginWorkspaceScope } from '../dataSliceCache';
import { useActivePluginDaemonKey, useSduiHostContext } from './context';

// ==============================
// 导出安全校验正则与缓存清理工具
// ==============================

/** 全链路统一安全正文图片 Base64 Data URL 校验正则（放行光栅图与经后端清洗的静态 SVG）。 */
export const SAFE_SDUI_MEDIA_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|webp|gif|avif|svg\+xml);base64,[A-Za-z0-9+/=]+$/i;

/** 判断给定字符串是否为允许渲染的安全正文图片 Data URL。 */
export function isSafeSduiMediaDataUrl(value: string | undefined | null): value is string {
  if (!value) return false;
  return SAFE_SDUI_MEDIA_DATA_URL_RE.test(value.trim());
}

// ==============================
// 私有有界内存 LRU 缓存、并发限流与单飞去重
// ==============================

const MAX_RESOLVED_IMAGES = 64;
const MAX_RESOLVED_IMAGE_BYTES = 24 * 1024 * 1024;
const FAILED_COOLDOWN_MS = 2 * 60 * 1000;
const MAX_CONCURRENT_IMAGE_FETCHES = 4;

interface CachedRemoteImageEntry {
  readonly asset: ResolvedRemoteImageAsset;
  readonly bytes: number;
}

const resolvedImageCache = new Map<string, CachedRemoteImageEntry>();
let resolvedImageTotalBytes = 0;
const failedImageUntilCache = new Map<string, number>();
const inFlightImageResolves = new Map<string, Promise<ResolvedRemoteImageAsset | null>>();

let activeFetchCount = 0;
const pendingFetchWaiters: Array<() => void> = [];

function acquireFetchSlot(): Promise<void> {
  if (activeFetchCount < MAX_CONCURRENT_IMAGE_FETCHES) {
    activeFetchCount += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    pendingFetchWaiters.push(() => {
      activeFetchCount += 1;
      resolve();
    });
  });
}

function releaseFetchSlot(): void {
  activeFetchCount = Math.max(0, activeFetchCount - 1);
  const next = pendingFetchWaiters.shift();
  if (next) next();
}

function buildImageScopeKey(
  daemonKey: string,
  workspaceRoot: string,
  pluginId: string,
  resolveDataKey: string,
): string {
  return `${daemonKey || 'local'}::${workspaceRoot || '__global__'}::${pluginId}::${resolveDataKey}`;
}

function buildImageEntryKey(scopeKey: string, rawUrl: string): string {
  return `${scopeKey}::${rawUrl}`;
}

function getCachedRemoteImage(entryKey: string): ResolvedRemoteImageAsset | null {
  const existing = resolvedImageCache.get(entryKey);
  if (!existing) return null;
  // 维持 LRU 访问顺序
  resolvedImageCache.delete(entryKey);
  resolvedImageCache.set(entryKey, existing);
  return existing.asset;
}

function putCachedRemoteImage(entryKey: string, asset: ResolvedRemoteImageAsset): void {
  if (!isSafeSduiMediaDataUrl(asset.dataUrl)) return;
  const cleanAsset: ResolvedRemoteImageAsset = {
    dataUrl: asset.dataUrl.trim(),
    ...(asset.mimeType ? { mimeType: asset.mimeType } : {}),
  };
  const bytes = entryKey.length + cleanAsset.dataUrl.length;
  if (bytes > MAX_RESOLVED_IMAGE_BYTES) return;

  const prev = resolvedImageCache.get(entryKey);
  if (prev) {
    resolvedImageTotalBytes = Math.max(0, resolvedImageTotalBytes - prev.bytes);
    resolvedImageCache.delete(entryKey);
  }
  resolvedImageCache.set(entryKey, { asset: cleanAsset, bytes });
  resolvedImageTotalBytes += bytes;
  failedImageUntilCache.delete(entryKey);

  while (
    resolvedImageCache.size > MAX_RESOLVED_IMAGES ||
    resolvedImageTotalBytes > MAX_RESOLVED_IMAGE_BYTES
  ) {
    const oldestKey = resolvedImageCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = resolvedImageCache.get(oldestKey);
    resolvedImageCache.delete(oldestKey);
    if (oldest) {
      resolvedImageTotalBytes = Math.max(0, resolvedImageTotalBytes - oldest.bytes);
    }
  }
}

function recordFailedRemoteImage(entryKey: string, untilMs: number): void {
  if (failedImageUntilCache.has(entryKey)) {
    failedImageUntilCache.delete(entryKey);
  }
  failedImageUntilCache.set(entryKey, untilMs);
  while (failedImageUntilCache.size > 256) {
    const oldest = failedImageUntilCache.keys().next().value;
    if (oldest === undefined) break;
    failedImageUntilCache.delete(oldest);
  }
}

async function resolveRemoteImageViaPlugin(params: {
  readonly scopeKey: string;
  readonly pluginId: string;
  readonly workspaceRoot: string;
  readonly sessionId: string;
  readonly repoIds?: readonly string[];
  readonly resolveDataKey: string;
  readonly rawUrl: string;
}): Promise<ResolvedRemoteImageAsset | null> {
  const { scopeKey, pluginId, workspaceRoot, sessionId, repoIds, resolveDataKey, rawUrl } = params;
  const trimmed = rawUrl.trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;

  const entryKey = buildImageEntryKey(scopeKey, trimmed);
  const cached = getCachedRemoteImage(entryKey);
  if (cached) return cached;

  const failedUntil = failedImageUntilCache.get(entryKey);
  if (failedUntil && Date.now() < failedUntil) return null;

  const existingInFlight = inFlightImageResolves.get(entryKey);
  if (existingInFlight) return existingInFlight;

  const task = (async (): Promise<ResolvedRemoteImageAsset | null> => {
    await acquireFetchSlot();
    try {
      const res = await usePluginStore.getState().queryPluginData({
        pluginId,
        workspaceRoot,
        sessionId,
        ...(repoIds && repoIds.length > 0 ? { repoIds } : {}),
        dataKey: resolveDataKey,
        paramsJson: JSON.stringify({ url: trimmed }),
      });
      if (!res.payloadJson) {
        recordFailedRemoteImage(entryKey, Date.now() + FAILED_COOLDOWN_MS);
        return null;
      }
      const parsed = JSON.parse(res.payloadJson) as {
        ok?: unknown;
        dataUrl?: unknown;
        mimeType?: unknown;
        images?: Record<string, unknown>;
      };
      const candidate =
        typeof parsed.dataUrl === 'string'
          ? parsed.dataUrl
          : parsed.images && typeof parsed.images[trimmed] === 'string'
            ? (parsed.images[trimmed] as string)
            : '';
      if (isSafeSduiMediaDataUrl(candidate)) {
        const asset: ResolvedRemoteImageAsset = {
          dataUrl: candidate.trim(),
          ...(typeof parsed.mimeType === 'string' && parsed.mimeType.trim()
            ? { mimeType: parsed.mimeType.trim() }
            : {}),
        };
        putCachedRemoteImage(entryKey, asset);
        return asset;
      }
      recordFailedRemoteImage(entryKey, Date.now() + FAILED_COOLDOWN_MS);
      return null;
    } catch {
      recordFailedRemoteImage(entryKey, Date.now() + FAILED_COOLDOWN_MS);
      return null;
    } finally {
      releaseFetchSlot();
      inFlightImageResolves.delete(entryKey);
    }
  })();

  inFlightImageResolves.set(entryKey, task);
  return task;
}

/**
 * 清理渲染进程内 SDUI 远程图片缓存（切换账号、主动刷新或断连复位时调用，防止跨账号残留私有图片）。
 */
export function clearSduiRemoteImageCaches(opts?: { readonly failuresOnly?: boolean }): void {
  failedImageUntilCache.clear();
  if (opts?.failuresOnly) return;
  resolvedImageCache.clear();
  resolvedImageTotalBytes = 0;
  inFlightImageResolves.clear();
}

/** 仅供单元测试清空 SDUI 远程图片解析缓存与并发槽位。 */
export function resetSduiRemoteImageResolverForTests(): void {
  clearSduiRemoteImageCaches();
  activeFetchCount = 0;
  pendingFetchWaiters.length = 0;
}

// ==============================
// 导出 Provider 与 Hook
// ==============================

/** 从 SDUI 节点 `propsJson` 安全提取声明式 `imageResolveDataKey`。 */
export function extractImageResolveDataKey(propsJson: string | undefined | null): string {
  if (!propsJson || !propsJson.includes('imageResolveDataKey')) return '';
  try {
    const parsed = JSON.parse(propsJson) as Record<string, unknown>;
    return typeof parsed.imageResolveDataKey === 'string'
      ? parsed.imageResolveDataKey.trim()
      : '';
  } catch {
    return '';
  }
}

/**
 * 构造绑定当前 SDUI 宿主上下文与 `resolveDataKey` 的 {@link RemoteImageResolverContextValue}。
 */
export function useSduiRemoteImageResolverValue(
  resolveDataKey?: string,
): RemoteImageResolverContextValue | null {
  const { pluginId, workspaceRoot, sessionId, repoIds } = useSduiHostContext();
  const daemonKey = useActivePluginDaemonKey();
  const cleanKey = (resolveDataKey ?? '').trim();
  const wsScope = React.useMemo(
    () => buildPluginWorkspaceScope(workspaceRoot, sessionId, repoIds),
    [repoIds, sessionId, workspaceRoot],
  );

  return React.useMemo<RemoteImageResolverContextValue | null>(() => {
    if (!pluginId || !cleanKey) return null;
    const scopeKey = buildImageScopeKey(daemonKey, wsScope, pluginId, cleanKey);
    return {
      autoLoad: true,
      peekRemoteImage: (rawUrl: string) => {
        const trimmed = rawUrl.trim();
        if (!trimmed) return null;
        return getCachedRemoteImage(buildImageEntryKey(scopeKey, trimmed));
      },
      resolveRemoteImage: (rawUrl: string) =>
        resolveRemoteImageViaPlugin({
          scopeKey,
          pluginId,
          workspaceRoot,
          sessionId,
          ...(repoIds && repoIds.length > 0 ? { repoIds } : {}),
          resolveDataKey: cleanKey,
          rawUrl,
        }),
    };
  }, [cleanKey, daemonKey, pluginId, repoIds, sessionId, workspaceRoot, wsScope]);
}

/**
 * `[Renderer]` 为 SDUI 子树内的全部 `<VerdorMarkdown profile="plugin-sdui" />` 注入远程图片安全代理上下文。
 */
export const SduiRemoteImageProvider: React.FC<{
  readonly resolveDataKey?: string;
  readonly children: React.ReactNode;
}> = ({ resolveDataKey, children }) => {
  const existing = React.useContext(RemoteImageResolverContext);
  const value = useSduiRemoteImageResolverValue(resolveDataKey);

  if (!value || existing) {
    return <>{children}</>;
  }
  return (
    <RemoteImageResolverContext.Provider value={value}>
      {children}
    </RemoteImageResolverContext.Provider>
  );
};
