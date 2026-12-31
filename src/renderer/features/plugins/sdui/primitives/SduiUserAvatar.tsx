/**
 * `[Renderer]` 零 CSP 放宽的通用 SDUI 安全头像组件与响应式批量解析器（`design/0078 §9.3`、`spec/0005`）。
 *
 * @remarks
 * - **安全格式公共子集**：与 `LinkCard`（`link-card.ts`）及 `VerdorDaemon/internal/preview` 完全一致，
 *   仅放行 `data:image/(png|jpeg|webp);base64,...`，绝不直出会被 Electron CSP 拦截的 `https://` `<img>`，
 *   亦严格拒绝 `image/svg+xml` 与 `image/gif`；
 * - **零阻塞响应式补全**：优先消费切片响应内去重下发的 `avatarMap`；未命中时经微任务合并队列按单批最多 32 个
 *   调用 `QueryPluginData(avatarResolveDataKey)`，解析完成后即时通知订阅组件展示头像，无需等待下次业务轮询。
 */

import * as React from 'react';
import { cn } from '@/lib/utils';
import { usePluginStore } from '@/stores/plugin.store';
import { buildPluginWorkspaceScope } from '../dataSliceCache';
import { useActivePluginDaemonKey, useSduiHostContext } from './context';

// ==============================
// 导出安全校验常量与工具
// ==============================

/** 全链路统一安全头像 Base64 Data URL 校验正则（仅 png / jpeg / webp，严拒 svg / gif / 外链）。 */
export const SAFE_SDUI_AVATAR_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i;

/**
 * 判断给定字符串是否为允许渲染的安全头像 `data:image/(png|jpeg|webp);base64,...`。
 */
export function isSafeSduiAvatarDataUrl(value: string | undefined | null): value is string {
  if (!value) return false;
  return SAFE_SDUI_AVATAR_DATA_URL_RE.test(value.trim());
}

/**
 * 从切片载荷对象提取 Daemon 按 URL 去重内联的 `avatarMap` 字典。
 */
export function extractInlineAvatarMap(
  raw: unknown,
): Readonly<Record<string, string>> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const candidate = (raw as { avatarMap?: unknown }).avatarMap;
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return undefined;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(candidate as Record<string, unknown>)) {
    if (typeof v === 'string' && isSafeSduiAvatarDataUrl(v)) {
      out[k] = v.trim();
      count += 1;
    }
  }
  return count > 0 ? out : undefined;
}

// ==============================
// 私有有界内存头像缓存与微任务合并批量解析器
// ==============================

const MAX_RESOLVED_AVATARS = 512;
const RESOLVE_BATCH_LIMIT = 32;
const FAILED_COOLDOWN_MS = 5 * 60 * 1000;

interface BatchQueueScope {
  readonly scopeKey: string;
  readonly pluginId: string;
  readonly workspaceRoot: string;
  readonly sessionId: string;
  readonly repoIds?: readonly string[];
  readonly resolveDataKey: string;
  readonly pendingUrls: Set<string>;
  timer: ReturnType<typeof setTimeout> | null;
}

const resolvedAvatarCache = new Map<string, string>();
const failedUntilCache = new Map<string, number>();
const inFlightUrls = new Set<string>();
const avatarListeners = new Map<string, Set<() => void>>();
const batchQueues = new Map<string, BatchQueueScope>();

function buildAvatarScopeKey(
  daemonKey: string,
  workspaceRoot: string,
  pluginId: string,
  resolveDataKey: string,
): string {
  return `${daemonKey || 'local'}::${workspaceRoot || '__global__'}::${pluginId}::${resolveDataKey}`;
}

function buildAvatarEntryKey(scopeKey: string, rawUrl: string): string {
  return `${scopeKey}::${rawUrl}`;
}

function recordFailedAvatar(entryKey: string, untilMs: number): void {
  if (failedUntilCache.has(entryKey)) {
    failedUntilCache.delete(entryKey);
  }
  failedUntilCache.set(entryKey, untilMs);
  while (failedUntilCache.size > MAX_RESOLVED_AVATARS) {
    const oldest = failedUntilCache.keys().next().value;
    if (oldest === undefined) break;
    failedUntilCache.delete(oldest);
  }
}

function setResolvedAvatar(entryKey: string, dataUrl: string): void {
  if (!isSafeSduiAvatarDataUrl(dataUrl)) return;
  const clean = dataUrl.trim();
  if (resolvedAvatarCache.has(entryKey)) {
    resolvedAvatarCache.delete(entryKey);
  }
  resolvedAvatarCache.set(entryKey, clean);
  failedUntilCache.delete(entryKey);
  while (resolvedAvatarCache.size > MAX_RESOLVED_AVATARS) {
    const oldest = resolvedAvatarCache.keys().next().value;
    if (oldest === undefined) break;
    resolvedAvatarCache.delete(oldest);
  }
  const subs = avatarListeners.get(entryKey);
  if (subs) {
    for (const cb of Array.from(subs)) {
      try {
        cb();
      } catch {
        // 隔离单个组件回调异常
      }
    }
  }
}

function subscribeAvatarEntry(entryKey: string, cb: () => void): () => void {
  let set = avatarListeners.get(entryKey);
  if (!set) {
    set = new Set();
    avatarListeners.set(entryKey, set);
  }
  set.add(cb);
  return () => {
    const cur = avatarListeners.get(entryKey);
    if (!cur) return;
    cur.delete(cb);
    if (cur.size === 0) avatarListeners.delete(entryKey);
  };
}

function isResolvableAvatarToken(raw: string): boolean {
  if (!raw) return false;
  return raw === 'account:self' || /^https:\/\//i.test(raw);
}

function flushBatchQueue(scopeKey: string): void {
  const queue = batchQueues.get(scopeKey);
  if (!queue) return;
  queue.timer = null;
  const allPending = Array.from(queue.pendingUrls);
  queue.pendingUrls.clear();
  if (allPending.length === 0) {
    batchQueues.delete(scopeKey);
    return;
  }

  // 分批派发（每批 <= 32 去重 URL）
  for (let i = 0; i < allPending.length; i += RESOLVE_BATCH_LIMIT) {
    const batch = allPending.slice(i, i + RESOLVE_BATCH_LIMIT);
    const batchEntryKeys = batch.map((u) => buildAvatarEntryKey(scopeKey, u));
    for (const ek of batchEntryKeys) inFlightUrls.add(ek);

    void usePluginStore
      .getState()
      .queryPluginData({
        pluginId: queue.pluginId,
        workspaceRoot: queue.workspaceRoot,
        sessionId: queue.sessionId,
        ...(queue.repoIds && queue.repoIds.length > 0 ? { repoIds: queue.repoIds } : {}),
        dataKey: queue.resolveDataKey,
        paramsJson: JSON.stringify({ urls: batch }),
      })
      .then((res) => {
        let resolvedMap: Record<string, unknown> | null = null;
        let isPartial = false;
        if (res.payloadJson) {
          try {
            const parsed = JSON.parse(res.payloadJson) as {
              avatars?: unknown;
              partial?: unknown;
            };
            isPartial = parsed.partial === true;
            if (parsed.avatars && typeof parsed.avatars === 'object' && !Array.isArray(parsed.avatars)) {
              resolvedMap = parsed.avatars as Record<string, unknown>;
            }
          } catch {
            resolvedMap = null;
          }
        }
        const now = Date.now();
        for (const rawUrl of batch) {
          const ek = buildAvatarEntryKey(scopeKey, rawUrl);
          const candidate = resolvedMap ? resolvedMap[rawUrl] : undefined;
          if (typeof candidate === 'string' && isSafeSduiAvatarDataUrl(candidate)) {
            setResolvedAvatar(ek, candidate);
          } else if (!isPartial) {
            // partial: true 表示触及 512 KiB 单批响应预算被截断，并非远端失败，绝不写入 5 分钟负缓存。
            recordFailedAvatar(ek, now + FAILED_COOLDOWN_MS);
          }
        }
      })
      .catch(() => {
        const now = Date.now();
        for (const ek of batchEntryKeys) {
          recordFailedAvatar(ek, now + FAILED_COOLDOWN_MS);
        }
      })
      .finally(() => {
        for (const ek of batchEntryKeys) inFlightUrls.delete(ek);
      });
  }

  if (queue.pendingUrls.size === 0 && queue.timer === null) {
    batchQueues.delete(scopeKey);
  }
}

function enqueueAvatarResolve(params: {
  readonly scopeKey: string;
  readonly pluginId: string;
  readonly workspaceRoot: string;
  readonly sessionId: string;
  readonly repoIds?: readonly string[];
  readonly resolveDataKey: string;
  readonly rawUrl: string;
}): void {
  const { scopeKey, pluginId, workspaceRoot, sessionId, repoIds, resolveDataKey, rawUrl } = params;
  const ek = buildAvatarEntryKey(scopeKey, rawUrl);
  if (resolvedAvatarCache.has(ek) || inFlightUrls.has(ek)) return;
  const failedUntil = failedUntilCache.get(ek);
  if (failedUntil && Date.now() < failedUntil) return;

  let queue = batchQueues.get(scopeKey);
  if (!queue) {
    queue = {
      scopeKey,
      pluginId,
      workspaceRoot,
      sessionId,
      ...(repoIds && repoIds.length > 0 ? { repoIds } : {}),
      resolveDataKey,
      pendingUrls: new Set(),
      timer: null,
    };
    batchQueues.set(scopeKey, queue);
  }
  queue.pendingUrls.add(rawUrl);
  if (queue.timer === null) {
    queue.timer = setTimeout(() => flushBatchQueue(scopeKey), 16);
  }
}

/**
 * 清理渲染进程内安全头像缓存（断连复位或切换账号时调用，避免 `account:self` 残留上一账号头像）。
 */
export function clearSduiAvatarCaches(opts?: { readonly accountOnly?: boolean }): void {
  if (opts?.accountOnly) {
    for (const k of Array.from(resolvedAvatarCache.keys())) {
      if (k.endsWith('::account:self')) resolvedAvatarCache.delete(k);
    }
    for (const k of Array.from(failedUntilCache.keys())) {
      if (k.endsWith('::account:self')) failedUntilCache.delete(k);
    }
    for (const [k, subs] of avatarListeners.entries()) {
      if (!k.endsWith('::account:self')) continue;
      for (const cb of Array.from(subs)) {
        try {
          cb();
        } catch {
          // 隔离单个组件回调异常
        }
      }
    }
    return;
  }
  resolvedAvatarCache.clear();
  failedUntilCache.clear();
  inFlightUrls.clear();
  for (const q of batchQueues.values()) {
    if (q.timer !== null) clearTimeout(q.timer);
  }
  batchQueues.clear();
}

/** 仅供单元测试清空头像解析缓存与待发队列。 */
export function resetSduiAvatarResolverForTests(): void {
  clearSduiAvatarCaches();
  avatarListeners.clear();
}

// ==============================
// 导出响应式头像解析 Hook 与通用组件
// ==============================

/**
 * 将原始头像值（已有 `data:image/*`、切片去重 `avatarMap` 或待解析 `https://` / `account:self`）
 * 响应式解析为安全可渲染的 `data:image/(png|jpeg|webp);base64,...`。
 */
export function useSduiResolvedAvatar(
  rawAvatarUrl: string | undefined,
  resolveDataKey?: string,
  inlineAvatarMap?: Readonly<Record<string, string>>,
): string | undefined {
  const { pluginId, workspaceRoot, sessionId, repoIds } = useSduiHostContext();
  const daemonKey = useActivePluginDaemonKey();
  const cleanRaw = (rawAvatarUrl ?? '').trim();
  const cleanKey = (resolveDataKey ?? '').trim();
  const wsScope = React.useMemo(
    () => buildPluginWorkspaceScope(workspaceRoot, sessionId, repoIds),
    [repoIds, sessionId, workspaceRoot],
  );

  const directSafe = React.useMemo(() => {
    if (!cleanRaw) return undefined;
    if (isSafeSduiAvatarDataUrl(cleanRaw)) return cleanRaw;
    const fromInline = inlineAvatarMap?.[cleanRaw];
    if (isSafeSduiAvatarDataUrl(fromInline)) return fromInline.trim();
    return undefined;
  }, [cleanRaw, inlineAvatarMap]);

  const scopeKey = React.useMemo(
    () =>
      pluginId && cleanKey
        ? buildAvatarScopeKey(daemonKey, wsScope, pluginId, cleanKey)
        : '',
    [cleanKey, daemonKey, pluginId, wsScope],
  );
  const entryKey = scopeKey && cleanRaw ? buildAvatarEntryKey(scopeKey, cleanRaw) : '';

  const [, bump] = React.useState(0);

  // 将切片已内联的 avatarMap 种子写入共享缓存，供同一页其他原语即时复用。
  React.useEffect(() => {
    if (!scopeKey || !inlineAvatarMap) return;
    for (const [url, dataUrl] of Object.entries(inlineAvatarMap)) {
      if (isSafeSduiAvatarDataUrl(dataUrl)) {
        const ek = buildAvatarEntryKey(scopeKey, url);
        if (!resolvedAvatarCache.has(ek)) {
          setResolvedAvatar(ek, dataUrl);
        }
      }
    }
  }, [inlineAvatarMap, scopeKey]);

  React.useEffect(() => {
    if (directSafe || !entryKey || !scopeKey || !cleanRaw || !pluginId || !cleanKey) return;
    if (!isResolvableAvatarToken(cleanRaw)) return;
    const unsub = subscribeAvatarEntry(entryKey, () => bump((n) => n + 1));
    if (!resolvedAvatarCache.has(entryKey)) {
      enqueueAvatarResolve({
        scopeKey,
        pluginId,
        workspaceRoot,
        sessionId,
        ...(repoIds && repoIds.length > 0 ? { repoIds } : {}),
        resolveDataKey: cleanKey,
        rawUrl: cleanRaw,
      });
    }
    return unsub;
  }, [cleanKey, cleanRaw, directSafe, entryKey, pluginId, repoIds, scopeKey, sessionId, workspaceRoot]);

  if (directSafe) return directSafe;
  if (!entryKey) return undefined;
  const cached = resolvedAvatarCache.get(entryKey);
  return isSafeSduiAvatarDataUrl(cached) ? cached : undefined;
}

const AVATAR_SIZE_CLASS = {
  xs: 'size-4 text-[9px]',
  sm: 'size-5 text-[10px]',
  md: 'size-6 text-[11px]',
} as const;

/**
 * {@link SduiUserAvatar} 组件输入属性。
 */
export interface SduiUserAvatarProps {
  /** 用户显示名或登录名（用于无障碍 alt 与首字母回退）。 */
  readonly name: string;
  /** 可选头像值（已内联 `data:image/*`、远端 `https://` URL 或 `'account:self'`）。 */
  readonly avatarUrl?: string;
  /** 可选批量头像解析切片键（如 `'avatars:resolve'`）。 */
  readonly resolveDataKey?: string;
  /** 可选切片响应附带的去重 `avatarMap` 字典。 */
  readonly inlineAvatarMap?: Readonly<Record<string, string>>;
  /** 尺寸档位：`xs` (`16px`) / `sm` (`20px`) / `md` (`24px`)。 */
  readonly size?: 'xs' | 'sm' | 'md';
  /** 可选附加样式类。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 零 CSP 放宽的通用圆形用户头像组件：仅渲染经校验的 `data:image/(png|jpeg|webp)`，
 * 解析中或失败时平滑展示首字母圆章。
 */
export const SduiUserAvatar: React.FC<SduiUserAvatarProps> = React.memo(function SduiUserAvatar({
  name,
  avatarUrl,
  resolveDataKey,
  inlineAvatarMap,
  size = 'md',
  className,
}) {
  const [failedSrc, setFailedSrc] = React.useState<string | null>(null);
  const resolvedDataUrl = useSduiResolvedAvatar(avatarUrl, resolveDataKey, inlineAvatarMap);
  const cleanName = name.replace(/^@/, '').trim() || '?';
  const initial = cleanName.charAt(0).toUpperCase();
  const dim = AVATAR_SIZE_CLASS[size];

  if (resolvedDataUrl && failedSrc !== resolvedDataUrl) {
    return (
      <img
        data-slot="sdui-user-avatar-img"
        src={resolvedDataUrl}
        alt={cleanName}
        loading="lazy"
        onError={() => setFailedSrc(resolvedDataUrl)}
        className={cn(
          'shrink-0 rounded-full border border-border/60 bg-muted object-cover',
          dim,
          className,
        )}
      />
    );
  }

  return (
    <span
      data-slot="sdui-user-avatar-fallback"
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full border border-border/70 bg-accent/80 font-mono font-semibold text-foreground/85 select-none',
        dim,
        className,
      )}
    >
      {initial}
    </span>
  );
});
