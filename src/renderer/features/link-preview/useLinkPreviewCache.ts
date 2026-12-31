/**
 * `[Renderer]` 节点隔离的链接预览卡片有界 LRU 缓存（250 条）、视口懒预取 Hook 与移动端/粗指针禁显探测模块。
 *
 * @remarks
 * 承接 `design/0015`（250 条 LRU、视口预取与 `< 768px`/粗指针禁显）及 `incidents/0017`（有界缓存与监听卸载清理）。
 */

import * as React from 'react';
import type { PreviewLinkInput, PreviewLinkResult } from '@shared/types/index';
import { getVerdorClient } from '@/platform/runtime';
import { useUiStore } from '@/stores/ui.store';
import { stripUrlFragment, type LinkRouteKind } from './linkRouter';
import {
  doPluginEntityIdentitiesMatch,
  doesSyncHostMatch,
  extractPluginEntityIdentity,
  patchLinkCardWithLiveSnapshot,
  subscribeLivePluginEntitySnapshots,
  type LivePluginEntitySnapshot,
} from './pluginEntitySync';

// ==============================
// 导出缓存常量、环境探测与键工具
// ==============================

/** 默认链接预览卡片 LRU 缓存最大容量（条）。 */
export const LINK_PREVIEW_CACHE_CAPACITY = 250;

/** 移动端视口禁显 HoverCard 的宽度断点（像素，`< 768px` 禁显）。 */
export const MOBILE_HOVER_BREAKPOINT_PX = 768;

/** 插件链接预览卡片软新鲜度窗口（毫秒）；超期后再访问走后台 SWR 无感刷新。 */
export const PLUGIN_LINK_PREVIEW_SOFT_TTL_MS = 60_000;

/** 插件链接悬停触发后台 SWR 复验的最小间隔（毫秒）。 */
export const PLUGIN_LINK_PREVIEW_HOVER_TTL_MS = 15_000;

/** 批量失效后后台 SWR 复验的最大并发请求数，防止会话含大量链接时瞬间打爆 RPC。 */
const MAX_CONCURRENT_REVALIDATIONS = 4;

/** 链接预览缓存条目所处的请求生命周期状态。 */
export type LinkPreviewEntryStatus = 'idle' | 'loading' | 'ready' | 'error' | 'unimplemented';

/**
 * 单条链接预览缓存快照结构。
 */
export interface LinkPreviewEntry {
  /** 当前条目的解析状态。 */
  readonly status: LinkPreviewEntryStatus;
  /** 最近一次 RPC 返回的结果载荷；尚无响应时为 `null`。 */
  readonly result: PreviewLinkResult | null;
  /** 最近一次状态写入的 Unix 毫秒时间戳。 */
  readonly updatedAt: number;
  /** 是否已被外部写操作/刷新标记为陈旧（保留旧卡片展示并在适当时机走后台 SWR 复验）。 */
  readonly stale?: boolean;
  /** 归属插件标识（用于按插件精准失效与实时状态同步匹配）。 */
  readonly pluginId?: string;
}

/** 链接预览数据拉取器函数签名（默认调用当前运行时 `getVerdorClient().previewLink`）。 */
export type PreviewLinkFetcher = (req: PreviewLinkInput) => Promise<PreviewLinkResult>;

/**
 * {@link useLinkPreviewPrefetch} 视口懒预取 Hook 的配置选项。
 */
export interface UseLinkPreviewPrefetchOptions {
  /** 已剥离 `#fragment` 或经过规范化的目标链接地址。 */
  readonly url: string;
  /** 路由器分类结果，仅可预取类别才会建立视口观察器。 */
  readonly routeKind: LinkRouteKind;
  /** 当前连接节点标识（用于隔离多节点缓存键及 `UNIMPLEMENTED` 降级集合）。 */
  readonly hostId: string;
  /** 可选归属插件标识（便于在首次响应到达前就登记插件归属）。 */
  readonly pluginId?: string;
  /** 可选工作区路径标识，透传至后端插件匹配上下文。 */
  readonly workspaceId?: string;
  /** 可选语言区域偏好标识。 */
  readonly locale?: string;
  /** 是否允许启用视口预取。 @defaultValue `true` */
  readonly enabled?: boolean;
  /** 覆盖全局默认缓存实例。 @defaultValue {@link linkPreviewCache} */
  readonly cache?: LinkPreviewCache;
  /** 可选自定义预取器，常用于单元测试注入 Mock 响应。 */
  readonly fetcher?: PreviewLinkFetcher;
}

interface StoredLinkPreviewFetchParams {
  readonly hostId: string;
  readonly url: string;
  readonly workspaceId?: string;
  readonly locale?: string;
  readonly routeKind?: LinkRouteKind;
  readonly allowWebPreview?: boolean;
  readonly pluginId?: string;
  readonly fetcher?: PreviewLinkFetcher;
}

/** 移除 URL 中的 `#fragment` 锚点后缀，是 {@link stripUrlFragment} 的缓存语义别名。 */
export function stripUrlHash(rawUrl: string): string {
  return stripUrlFragment(rawUrl);
}

/**
 * 构造节点隔离且忽略 `#hash` 的链接预览缓存复合键 `${hostId}\n${stripUrlHash(url)}`。
 *
 * @param hostId - 目标节点 ID（空值或空白时回退为 `'default'`）
 * @param url - 原始链接 URL
 * @returns 标准化后的缓存主键
 */
export function buildLinkPreviewCacheKey(hostId: string, url: string): string {
  const normalizedHost = (hostId || 'default').trim() || 'default';
  return `${normalizedHost}\n${stripUrlHash(url)}`;
}

/**
 * `[Renderer]` 检测当前环境是否处于粗指针或无悬停能力（`hover: none` / `pointer: coarse`）设备。
 *
 * @remarks
 * 用于在触控设备上降级为普通 `<a>` 链接（`design/0015 §1`）；在无 `window.matchMedia`
 * 环境下安全返回 `false`。
 */
export function isCoarsePointerDevice(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(hover: none), (pointer: coarse)').matches;
  } catch {
    return false;
  }
}

/**
 * `[Renderer]` 检测当前视口是否小于移动端断点（`< 768px`）。
 *
 * @remarks
 * 在无 `window` 的 SSR 环境下安全返回 `false`；浏览器与测试环境下同时兼容 `window.innerWidth`
 * 与 `matchMedia('(max-width: 767.98px)')`。
 */
export function isMobileViewport(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  if (typeof window.innerWidth === 'number' && window.innerWidth > 0) {
    if (window.innerWidth < MOBILE_HOVER_BREAKPOINT_PX) {
      return true;
    }
  }
  if (typeof window.matchMedia === 'function') {
    try {
      return window.matchMedia(`(max-width: ${MOBILE_HOVER_BREAKPOINT_PX - 0.02}px)`).matches;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * `[Renderer]` 判断当前环境是否应严格禁用悬浮 HoverCard（手机端 `<768px` 或粗指针触摸设备）。
 */
export function isHoverCardDisabledEnvironment(): boolean {
  return isCoarsePointerDevice() || isMobileViewport();
}

/**
 * `[Renderer]` 响应式监听视口宽度与指针能力的 Hook；在 `<768px` 或粗指针触摸环境下返回 `true`。
 *
 * @remarks
 * 组件卸载时自动清理 `resize` 与 `MediaQueryList` 监听，严格避免内存泄漏。
 */
export function useHoverCardDisabled(): boolean {
  const [disabled, setDisabled] = React.useState<boolean>(() => isHoverCardDisabledEnvironment());

  React.useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const sync = () => {
      setDisabled(isHoverCardDisabledEnvironment());
    };

    sync();
    window.addEventListener('resize', sync);

    const mediaQueries: MediaQueryList[] = [];
    if (typeof window.matchMedia === 'function') {
      try {
        mediaQueries.push(window.matchMedia('(hover: none), (pointer: coarse)'));
        mediaQueries.push(window.matchMedia(`(max-width: ${MOBILE_HOVER_BREAKPOINT_PX - 0.02}px)`));
      } catch {
        // 忽略受限测试环境中 matchMedia 异常
      }
    }

    for (const mq of mediaQueries) {
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', sync);
      } else if (typeof mq.addListener === 'function') {
        mq.addListener(sync);
      }
    }

    return () => {
      window.removeEventListener('resize', sync);
      for (const mq of mediaQueries) {
        if (typeof mq.removeEventListener === 'function') {
          mq.removeEventListener('change', sync);
        } else if (typeof mq.removeListener === 'function') {
          mq.removeListener(sync);
        }
      }
    };
  }, []);

  return disabled;
}

/**
 * 判断指定 {@link LinkRouteKind} 是否需要向后端发起 `PreviewLink` 卡片预取。
 *
 * @param kind - 链接路由分类结果
 * @returns 仅当分类为 `'plugin'`、`'builtin'` 或 `'web_og'` 时返回 `true`
 */
export function isPrefetchableRouteKind(kind: LinkRouteKind): boolean {
  return kind === 'plugin' || kind === 'builtin' || kind === 'web_og';
}

// ==============================
// 私有未实现与禁用响应构造辅助
// ==============================

function createUnimplementedResult(): PreviewLinkResult {
  return {
    ok: false,
    source: 'unspecified',
    card: null,
    unimplemented: true,
    failureReason: 'UNIMPLEMENTED',
  };
}

function createWebPreviewDisabledResult(): PreviewLinkResult {
  return {
    ok: false,
    source: 'unspecified',
    card: null,
    failureReason: 'web_preview_disabled',
  };
}

// ==============================
// 导出 250 容量 LRU 缓存与默认实例
// ==============================

/**
 * `[Renderer]` 250 容量链接预览 LRU 缓存与并发去重控制器。
 *
 * @remarks
 * 以 `${hostId}\n${stripUrlHash(url)}` 归一化主键，通过 `inFlight` 对并发请求去重，
 * 并在任一节点返回 `unimplemented: true` 时执行单节点熔断降级；自动从 {@link useUiStore}
 * 读取 `webPreviewEnabled` 并透传 `allowWebPreview` 至 `previewLink`。
 */
export class LinkPreviewCache {
  private readonly capacity: number;
  private readonly entries = new Map<string, LinkPreviewEntry>();
  private readonly lastFetchParams = new Map<string, StoredLinkPreviewFetchParams>();
  private readonly inFlight = new Map<string, Promise<PreviewLinkResult>>();
  private readonly unimplementedHosts = new Set<string>();
  private readonly listeners = new Map<string, Set<() => void>>();

  /**
   * 构造链接预览缓存实例。
   *
   * @param capacity - 最大缓存条目数量（至少为 `1`），默认 {@link LINK_PREVIEW_CACHE_CAPACITY}
   */
  constructor(capacity = LINK_PREVIEW_CACHE_CAPACITY) {
    this.capacity = Math.max(1, Math.floor(capacity));
  }

  /** 当前已缓存的预览条目总数。 */
  public get size(): number {
    return this.entries.size;
  }

  /** 当前正在进行的在途请求数量。 */
  public get inFlightCount(): number {
    return this.inFlight.size;
  }

  /** 检查指定节点与链接是否存在于缓存中（不更新 LRU 顺序）。 */
  public has(hostId: string, url: string): boolean {
    return this.entries.has(buildLinkPreviewCacheKey(hostId, url));
  }

  /** 检查指定节点是否已被标记为不支持 `PreviewLink`（`UNIMPLEMENTED`）。 */
  public isHostUnimplemented(hostId: string): boolean {
    const normalizedHost = (hostId || 'default').trim() || 'default';
    return this.unimplementedHosts.has(normalizedHost);
  }

  /** 仅供 `React.useSyncExternalStore` 使用的无副作用只读快照读取器。 */
  public getSnapshot(key: string): LinkPreviewEntry | undefined {
    return this.entries.get(key);
  }

  /** 获取缓存条目并在命中时刷新其 LRU 最近访问位置。 */
  public get(hostId: string, url: string): LinkPreviewEntry | undefined {
    const key = buildLinkPreviewCacheKey(hostId, url);
    const existing = this.entries.get(key);
    if (!existing) return undefined;
    // 将命中条目移至 Map 尾部以维护 LRU 访问序
    this.entries.delete(key);
    this.entries.set(key, existing);
    return existing;
  }

  /**
   * 按缓存键注册变更监听回调。
   *
   * @param key - 由 {@link buildLinkPreviewCacheKey} 生成的复合缓存键
   * @param listener - 条目变更时触发的无参回调
   * @returns 幂等的取消订阅函数；未及时注销会导致监听器持续持有引用
   */
  public subscribe(key: string, listener: () => void): () => void {
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    set.add(listener);
    return () => {
      const current = this.listeners.get(key);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.listeners.delete(key);
      }
    };
  }

  private emit(key: string): void {
    const set = this.listeners.get(key);
    if (!set) return;
    for (const listener of set) {
      listener();
    }
  }

  private writeEntry(key: string, entry: LinkPreviewEntry): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, entry);
    while (this.entries.size > this.capacity) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
      this.lastFetchParams.delete(oldestKey);
    }
    this.emit(key);
  }

  /** 显式将指定节点标记为不支持 `PreviewLink`（触发熔断降级）。 */
  public markHostUnimplemented(hostId: string): void {
    const normalizedHost = (hostId || 'default').trim() || 'default';
    this.unimplementedHosts.add(normalizedHost);
  }

  /** 清除指定节点的缓存条目与 `UNIMPLEMENTED` 降级状态，并通知关联订阅者。 */
  public clearHost(hostId: string): void {
    const normalizedHost = (hostId || 'default').trim() || 'default';
    this.unimplementedHosts.delete(normalizedHost);
    const prefix = `${normalizedHost}\n`;
    for (const key of Array.from(this.entries.keys())) {
      if (key.startsWith(prefix)) {
        this.entries.delete(key);
        this.lastFetchParams.delete(key);
        this.emit(key);
      }
    }
    for (const key of Array.from(this.lastFetchParams.keys())) {
      if (key.startsWith(prefix)) {
        this.lastFetchParams.delete(key);
      }
    }
  }

  /** 清空全部节点缓存、在途请求表与未实现降级标记，并通知订阅者。 */
  public clear(): void {
    const keys = Array.from(this.entries.keys());
    this.entries.clear();
    this.lastFetchParams.clear();
    this.inFlight.clear();
    this.unimplementedHosts.clear();
    for (const key of keys) {
      this.emit(key);
    }
  }

  /**
   * 使用实时实体状态快照 0ms 原位修补缓存中的插件链接卡片，并精准通知受影响的行内标签订阅者。
   *
   * @param hostIds - 目标节点标识（单节点、等价节点数组或 `'*'`）
   * @param snapshots - 最新实体状态快照列表
   * @returns 实际发生内容变更并派发重渲的缓存条目数
   */
  public applyEntitySnapshots(
    hostIds: string | readonly string[],
    snapshots: readonly LivePluginEntitySnapshot[],
  ): number {
    if (!snapshots || snapshots.length === 0 || this.entries.size === 0) {
      return 0;
    }
    const normalizedHosts = (typeof hostIds === 'string' ? [hostIds] : hostIds)
      .map((h) => (h || '').trim())
      .filter(Boolean);
    const effectiveHosts = normalizedHosts.length > 0 ? normalizedHosts : ['default'];

    const indexedSnapshots = snapshots.map((snapshot) => ({
      snapshot,
      pluginId: (snapshot.pluginId ?? '').trim(),
      identity: extractPluginEntityIdentity({
        canonicalUrl: snapshot.canonicalUrl,
        openViewId: snapshot.openViewId,
      }),
    }));

    let patchedCount = 0;
    for (const [key, entry] of Array.from(this.entries.entries())) {
      const sepIdx = key.indexOf('\n');
      if (sepIdx <= 0) continue;
      const entryHost = key.slice(0, sepIdx);
      if (!doesSyncHostMatch(entryHost, effectiveHosts)) continue;
      if (entry.status !== 'ready' || !entry.result?.ok || !entry.result.card) continue;

      const entryUrl = key.slice(sepIdx + 1);
      const card = entry.result.card;
      const entryPluginId = (entry.pluginId || entry.result.pluginId || '').trim();
      const cardIdentity = extractPluginEntityIdentity({
        canonicalUrl: card.canonicalUrl || entryUrl,
        openViewId: card.openViewId,
      });
      const requestIdentity = extractPluginEntityIdentity({
        canonicalUrl: entryUrl,
      });

      let matchedSnapshot: LivePluginEntitySnapshot | null = null;
      for (const candidate of indexedSnapshots) {
        if (candidate.pluginId && entryPluginId && candidate.pluginId !== entryPluginId) {
          continue;
        }
        if (
          doPluginEntityIdentitiesMatch(cardIdentity, candidate.identity) ||
          doPluginEntityIdentitiesMatch(requestIdentity, candidate.identity)
        ) {
          matchedSnapshot = candidate.snapshot;
          break;
        }
      }
      if (!matchedSnapshot) continue;

      const patched = patchLinkCardWithLiveSnapshot(card, matchedSnapshot);
      if (!patched.changed) continue;

      this.writeEntry(key, {
        ...entry,
        status: 'ready',
        stale: false,
        result: {
          ...entry.result,
          card: patched.card,
        },
        updatedAt: Date.now(),
      });
      patchedCount += 1;
    }

    return patchedCount;
  }

  /**
   * 标记指定插件下已缓存链接预览为陈旧，并可按需仅对当前屏幕上活跃订阅中的条目执行有限并发后台 SWR 复验。
   *
   * @remarks
   * - 严禁直接删除已有 `ready` 卡片，避免对话区已渲染的胶囊闪回灰色占位；
   * - 非活跃条目仅置 `stale: true`，待用户下次悬停或重新挂载时再按需复验。
   */
  public invalidatePlugin(
    hostIds: string | readonly string[],
    pluginId: string,
    options?: { readonly revalidateActive?: boolean },
  ): number {
    const cleanPluginId = (pluginId ?? '').trim();
    if (!cleanPluginId) return 0;

    const normalizedHosts = (typeof hostIds === 'string' ? [hostIds] : hostIds)
      .map((h) => (h || '').trim())
      .filter(Boolean);
    const effectiveHosts = normalizedHosts.length > 0 ? normalizedHosts : ['default'];

    let markedCount = 0;
    const activeToRevalidate: StoredLinkPreviewFetchParams[] = [];

    for (const [key, entry] of Array.from(this.entries.entries())) {
      const sepIdx = key.indexOf('\n');
      if (sepIdx <= 0) continue;
      const entryHost = key.slice(0, sepIdx);
      if (!doesSyncHostMatch(entryHost, effectiveHosts)) continue;

      const storedFetch = this.lastFetchParams.get(key);
      const entryPluginId = (
        entry.pluginId ||
        entry.result?.pluginId ||
        storedFetch?.pluginId ||
        ''
      ).trim();
      if (entryPluginId !== cleanPluginId) continue;

      if (entry.status !== 'loading' && !entry.stale) {
        this.writeEntry(key, {
          ...entry,
          stale: true,
        });
      }
      markedCount += 1;

      if (
        options?.revalidateActive &&
        (this.listeners.get(key)?.size ?? 0) > 0 &&
        storedFetch &&
        !this.unimplementedHosts.has(entryHost)
      ) {
        activeToRevalidate.push(storedFetch);
      }
    }

    if (activeToRevalidate.length > 0) {
      let cursor = 0;
      const concurrency = Math.min(MAX_CONCURRENT_REVALIDATIONS, activeToRevalidate.length);
      for (let i = 0; i < concurrency; i += 1) {
        void (async () => {
          while (cursor < activeToRevalidate.length) {
            const next = activeToRevalidate[cursor]!;
            cursor += 1;
            await this.fetch({
              ...next,
              force: true,
              staleWhileRevalidate: true,
            });
          }
        })();
      }
    }

    return markedCount;
  }

  /**
   * 获取或发起一次链接预览解析请求，内置缓存复用、软 TTL SWR、并发去重、`webPreviewEnabled` 门控及失败/未实现降级。
   *
   * @remarks
   * - 当 `allowWebPreview` 省略时，默认读取 `useUiStore.getState().webPreviewEnabled`；
   * - 当 `routeKind === 'web_og'` 且 `allowWebPreview === false` 时，直接跳过网络抓取返回降级结果；
   * - 当命中已 `ready` 卡片且需要 SWR 复验（`staleWhileRevalidate` / `stale` / 软 TTL 过期）时，
   *   在途期间保留旧卡片不回退 `'loading'`，瞬态失败亦保留旧卡片不闪烁；
   * - 该方法永不向外 reject；冷请求异常时写入 `'error'` 状态并返回 `{ ok: false, failureReason }`。
   */
  public async fetch(params: {
    hostId: string;
    url: string;
    workspaceId?: string;
    locale?: string;
    routeKind?: LinkRouteKind;
    allowWebPreview?: boolean;
    pluginId?: string;
    force?: boolean;
    staleWhileRevalidate?: boolean;
    fetcher?: PreviewLinkFetcher;
  }): Promise<PreviewLinkResult> {
    const normalizedHost = (params.hostId || 'default').trim() || 'default';
    const normalizedUrl = stripUrlHash(params.url);
    const key = buildLinkPreviewCacheKey(normalizedHost, normalizedUrl);
    const allowWebPreview =
      params.allowWebPreview !== undefined
        ? params.allowWebPreview
        : useUiStore.getState().webPreviewEnabled;

    // 当公网预览关闭且路由属于普通公网 web_og 时直接降级，严禁触发网络抓取
    if (params.routeKind === 'web_og' && !allowWebPreview) {
      return createWebPreviewDisabledResult();
    }

    if (this.unimplementedHosts.has(normalizedHost)) {
      const unimpl = createUnimplementedResult();
      this.writeEntry(key, {
        status: 'unimplemented',
        result: unimpl,
        updatedAt: Date.now(),
      });
      return unimpl;
    }

    const cached = this.get(normalizedHost, normalizedUrl);
    const effectivePluginId =
      params.pluginId?.trim() || cached?.pluginId || cached?.result?.pluginId || undefined;

    this.lastFetchParams.set(key, {
      hostId: normalizedHost,
      url: normalizedUrl,
      ...(params.workspaceId ? { workspaceId: params.workspaceId } : {}),
      ...(params.locale ? { locale: params.locale } : {}),
      ...(params.routeKind ? { routeKind: params.routeKind } : {}),
      allowWebPreview,
      ...(effectivePluginId ? { pluginId: effectivePluginId } : {}),
      ...(params.fetcher ? { fetcher: params.fetcher } : {}),
    });

    const isPluginBacked = Boolean(
      params.routeKind === 'plugin' ||
        effectivePluginId ||
        cached?.result?.source === 'plugin',
    );
    const isSoftExpired = Boolean(
      cached &&
        isPluginBacked &&
        cached.status === 'ready' &&
        Date.now() - cached.updatedAt >= PLUGIN_LINK_PREVIEW_SOFT_TTL_MS,
    );

    if (
      !params.force &&
      cached &&
      cached.status !== 'loading' &&
      cached.status !== 'idle' &&
      cached.result &&
      !cached.stale &&
      !isSoftExpired
    ) {
      return cached.result;
    }

    const pending = this.inFlight.get(key);
    if (pending) {
      return pending;
    }

    const invoke: PreviewLinkFetcher =
      params.fetcher ??
      ((req) => {
        const base = getVerdorClient();
        const client =
          normalizedHost && normalizedHost !== 'default' && typeof base.forNode === 'function'
            ? base.forNode(normalizedHost)
            : base;
        if (typeof client.previewLink !== 'function') {
          return Promise.resolve(createUnimplementedResult());
        }
        return client.previewLink(req);
      });

    const keepPreviousReadyCard = Boolean(
      cached &&
        cached.status === 'ready' &&
        cached.result?.ok &&
        cached.result.card &&
        (params.staleWhileRevalidate || cached.stale || isSoftExpired),
    );

    if (!keepPreviousReadyCard) {
      this.writeEntry(key, {
        status: 'loading',
        result: cached?.result ?? null,
        updatedAt: Date.now(),
        ...(effectivePluginId ? { pluginId: effectivePluginId } : {}),
      });
    }

    const promise = (async (): Promise<PreviewLinkResult> => {
      try {
        const res = await invoke({
          url: normalizedUrl,
          ...(params.workspaceId ? { workspaceId: params.workspaceId } : {}),
          ...(params.locale ? { locale: params.locale } : {}),
          allowWebPreview,
        });

        if (res.unimplemented) {
          this.unimplementedHosts.add(normalizedHost);
          this.writeEntry(key, {
            status: 'unimplemented',
            result: res,
            updatedAt: Date.now(),
          });
          return res;
        }

        const resolvedPluginId =
          res.pluginId?.trim() || effectivePluginId || undefined;
        if (resolvedPluginId) {
          const prevParams = this.lastFetchParams.get(key);
          if (prevParams && prevParams.pluginId !== resolvedPluginId) {
            this.lastFetchParams.set(key, { ...prevParams, pluginId: resolvedPluginId });
          }
        }

        if (res.ok && res.card) {
          this.writeEntry(key, {
            status: 'ready',
            result: res,
            updatedAt: Date.now(),
            stale: false,
            ...(resolvedPluginId ? { pluginId: resolvedPluginId } : {}),
          });
          return res;
        }

        if (keepPreviousReadyCard && cached?.result) {
          // 后台 SWR 复验遇到瞬态失败时保留旧卡片不闪烁，仅维持 stale 标记供下次悬停重试
          this.writeEntry(key, {
            ...cached,
            stale: true,
            ...(resolvedPluginId ? { pluginId: resolvedPluginId } : {}),
          });
          return cached.result;
        }

        this.writeEntry(key, {
          status: 'error',
          result: res,
          updatedAt: Date.now(),
          stale: false,
          ...(resolvedPluginId ? { pluginId: resolvedPluginId } : {}),
        });
        return res;
      } catch (err) {
        const fallback: PreviewLinkResult = {
          ok: false,
          source: 'unspecified',
          card: null,
          failureReason: err instanceof Error ? err.message : String(err),
        };
        if (keepPreviousReadyCard && cached?.result) {
          this.writeEntry(key, {
            ...cached,
            stale: true,
            ...(effectivePluginId ? { pluginId: effectivePluginId } : {}),
          });
          return cached.result;
        }
        this.writeEntry(key, {
          status: 'error',
          result: fallback,
          updatedAt: Date.now(),
          stale: false,
          ...(effectivePluginId ? { pluginId: effectivePluginId } : {}),
        });
        return fallback;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, promise);
    return promise;
  }
}

/** 全局共享的 250 容量链接预览缓存单例。 */
export const linkPreviewCache = new LinkPreviewCache(LINK_PREVIEW_CACHE_CAPACITY);

subscribeLivePluginEntitySnapshots(({ hostIds, snapshots }) => {
  linkPreviewCache.applyEntitySnapshots(hostIds, snapshots);
});

// ==============================
// 导出 React 订阅与视口懒预取 Hooks
// ==============================

/**
 * `[Renderer]` 基于 `React.useSyncExternalStore` 细粒度订阅单条链接预览缓存状态。
 */
export function useLinkPreviewEntry(
  hostId: string,
  url: string,
  cache: LinkPreviewCache = linkPreviewCache,
): LinkPreviewEntry | undefined {
  const key = buildLinkPreviewCacheKey(hostId, url);
  const subscribe = React.useCallback(
    (onStoreChange: () => void) => cache.subscribe(key, onStoreChange),
    [cache, key],
  );
  const getSnapshot = React.useCallback(() => cache.getSnapshot(key), [cache, key]);
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * `[Renderer]` 当链接元素进入视口扩展区（`rootMargin: '80px'`）时懒惰预取预览卡片。
 *
 * @remarks
 * - 读取 `useUiStore.webPreviewEnabled` 并透传 `allowWebPreview`；当关闭时公网 `web_og` 链接直接跳过预取；
 * - 自动跳过 `enabled === false`、空串、非可预取路由、手机端（`<768px`）与粗指针设备、
 *   已触发 `UNIMPLEMENTED` 节点及无 `IntersectionObserver` 环境；首次相交或组件卸载时断开观察器。
 */
export function useLinkPreviewPrefetch(
  ref: React.RefObject<Element | null>,
  options: UseLinkPreviewPrefetchOptions,
): void {
  const {
    url,
    routeKind,
    hostId,
    pluginId,
    workspaceId,
    locale,
    enabled = true,
    cache = linkPreviewCache,
    fetcher,
  } = options;

  const webPreviewEnabled = useUiStore((s) => s.webPreviewEnabled);

  React.useEffect(() => {
    if (!enabled || !url || !isPrefetchableRouteKind(routeKind)) {
      return;
    }
    if (routeKind === 'web_og' && !webPreviewEnabled) {
      return;
    }
    if (isHoverCardDisabledEnvironment()) {
      return;
    }
    if (cache.isHostUnimplemented(hostId)) {
      return;
    }

    const target = ref.current;
    if (!target || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const triggerPrefetch = () => {
      void cache.fetch({
        hostId,
        url,
        pluginId,
        workspaceId,
        locale,
        routeKind,
        allowWebPreview: webPreviewEnabled,
        fetcher,
      });
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            observer.disconnect();
            triggerPrefetch();
            break;
          }
        }
      },
      { rootMargin: '80px' },
    );

    observer.observe(target);
    return () => {
      observer.disconnect();
    };
  }, [ref, url, routeKind, hostId, pluginId, workspaceId, locale, enabled, cache, fetcher, webPreviewEnabled]);
}
