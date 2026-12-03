import * as React from 'react';
import type { PreviewLinkInput, PreviewLinkResult } from '@shared/types/index';
import { getVerdorClient } from '@/platform/runtime';
import { stripUrlFragment, type LinkRouteKind } from './linkRouter';

// ==============================
// 导出缓存常量、状态类型与键工具
// ==============================

/** 默认链接预览卡片 LRU 缓存最大容量（条）。 */
export const LINK_PREVIEW_CACHE_CAPACITY = 250;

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
 * 用于在触控板上降级为普通 `<a>` 链接（`design/0015 §1`）；在无 `window.matchMedia`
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
 * 判断指定 {@link LinkRouteKind} 是否需要向后端发起 `PreviewLink` 卡片预取。
 *
 * @param kind - 链接路由分类结果
 * @returns 仅当分类为 `'plugin'`、`'builtin'` 或 `'web_og'` 时返回 `true`
 */
export function isPrefetchableRouteKind(kind: LinkRouteKind): boolean {
  return kind === 'plugin' || kind === 'builtin' || kind === 'web_og';
}

// ==============================
// 私有未实现响应构造辅助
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

// ==============================
// 导出 250 容量 LRU 缓存与默认实例
// ==============================

/**
 * `[Renderer]` 250 容量链接预览 LRU 缓存与并发去重控制器。
 *
 * @remarks
 * 以 `${hostId}\n${stripUrlHash(url)}` 归一化主键，通过 `inFlight` 对并发请求去重，
 * 并在任一节点返回 `unimplemented: true` 时执行单节点熔断降级；提供按键粒度的订阅以支持
 * `React.useSyncExternalStore`。
 */
export class LinkPreviewCache {
  private readonly capacity: number;
  private readonly entries = new Map<string, LinkPreviewEntry>();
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
        this.emit(key);
      }
    }
  }

  /** 清空全部节点缓存、在途请求表与未实现降级标记，并通知订阅者。 */
  public clear(): void {
    const keys = Array.from(this.entries.keys());
    this.entries.clear();
    this.inFlight.clear();
    this.unimplementedHosts.clear();
    for (const key of keys) {
      this.emit(key);
    }
  }

  /**
   * 获取或发起一次链接预览解析请求，内置缓存复用、并发去重及失败/未实现降级。
   *
   * @remarks
   * 该方法永不向外 reject；异常时写入 `'error'` 状态并返回 `{ ok: false, failureReason }`。
   *
   * @param params - 包含节点 ID、目标 URL、可选工作区、语言区域与覆盖拉取器的请求参数
   * @returns 归一化后的 {@link PreviewLinkResult}
   */
  public async fetch(params: {
    hostId: string;
    url: string;
    workspaceId?: string;
    locale?: string;
    fetcher?: PreviewLinkFetcher;
  }): Promise<PreviewLinkResult> {
    const normalizedHost = (params.hostId || 'default').trim() || 'default';
    const normalizedUrl = stripUrlHash(params.url);
    const key = buildLinkPreviewCacheKey(normalizedHost, normalizedUrl);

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
    if (cached && cached.status !== 'loading' && cached.status !== 'idle' && cached.result) {
      return cached.result;
    }

    const pending = this.inFlight.get(key);
    if (pending) {
      return pending;
    }

    const invoke: PreviewLinkFetcher =
      params.fetcher ??
      ((req) => {
        const client = getVerdorClient();
        if (typeof client.previewLink !== 'function') {
          return Promise.resolve(createUnimplementedResult());
        }
        return client.previewLink(req);
      });

    this.writeEntry(key, {
      status: 'loading',
      result: cached?.result ?? null,
      updatedAt: Date.now(),
    });

    const promise = (async (): Promise<PreviewLinkResult> => {
      try {
        const res = await invoke({
          url: normalizedUrl,
          ...(params.workspaceId ? { workspaceId: params.workspaceId } : {}),
          ...(params.locale ? { locale: params.locale } : {}),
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

        const status: LinkPreviewEntryStatus = res.ok && res.card ? 'ready' : 'error';
        this.writeEntry(key, {
          status,
          result: res,
          updatedAt: Date.now(),
        });
        return res;
      } catch (err) {
        const fallback: PreviewLinkResult = {
          ok: false,
          source: 'unspecified',
          card: null,
          failureReason: err instanceof Error ? err.message : String(err),
        };
        this.writeEntry(key, {
          status: 'error',
          result: fallback,
          updatedAt: Date.now(),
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

// ==============================
// 导出 React 订阅与视口懒预取 Hooks
// ==============================

/**
 * `[Renderer]` 基于 `React.useSyncExternalStore` 细粒度订阅单条链接预览缓存状态。
 *
 * @remarks
 * 无需外部 Provider，仅当 `(hostId, stripUrlHash(url))` 对应条目更新时触发重渲染，
 * 卸载时自动注销监听器，支持 React 19 StrictMode。
 *
 * @param hostId - 目标节点 ID
 * @param url - 目标链接地址
 * @param cache - 可选缓存实例，默认 {@link linkPreviewCache}
 * @returns 当前缓存快照或 `undefined`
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
 * 自动跳过 `enabled === false`、空串、非可预取路由、粗指针设备（{@link isCoarsePointerDevice}）、
 * 已触发 `UNIMPLEMENTED` 节点及无 `IntersectionObserver` 环境；首次相交或组件卸载时均自动断开观察器。
 *
 * @param ref - 指向目标内联链接元素 `<a>` 的 React Ref
 * @param options - 预取路由、节点、缓存与可选自定义拉取配置，详见 {@link UseLinkPreviewPrefetchOptions}
 */
export function useLinkPreviewPrefetch(
  ref: React.RefObject<Element | null>,
  options: UseLinkPreviewPrefetchOptions,
): void {
  const {
    url,
    routeKind,
    hostId,
    workspaceId,
    locale,
    enabled = true,
    cache = linkPreviewCache,
    fetcher,
  } = options;

  React.useEffect(() => {
    if (!enabled || !url || !isPrefetchableRouteKind(routeKind)) {
      return;
    }
    if (isCoarsePointerDevice()) {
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
        workspaceId,
        locale,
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
  }, [ref, url, routeKind, hostId, workspaceId, locale, enabled, cache, fetcher]);
}
