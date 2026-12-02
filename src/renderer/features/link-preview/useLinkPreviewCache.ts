import * as React from 'react';
import type { PreviewLinkInput, PreviewLinkResult } from '@shared/types/index';
import { getZephyrClient } from '@/platform/runtime';
import { stripUrlFragment, type LinkRouteKind } from './linkRouter';

export const LINK_PREVIEW_CACHE_CAPACITY = 250;

export type LinkPreviewEntryStatus = 'idle' | 'loading' | 'ready' | 'error' | 'unimplemented';

export interface LinkPreviewEntry {
  readonly status: LinkPreviewEntryStatus;
  readonly result: PreviewLinkResult | null;
  readonly updatedAt: number;
}

export type PreviewLinkFetcher = (req: PreviewLinkInput) => Promise<PreviewLinkResult>;

export function stripUrlHash(rawUrl: string): string {
  return stripUrlFragment(rawUrl);
}

export function buildLinkPreviewCacheKey(hostId: string, url: string): string {
  const normalizedHost = (hostId || 'default').trim() || 'default';
  return `${normalizedHost}\n${stripUrlHash(url)}`;
}

/**
 * Detects coarse pointer / hover-less touch devices so HoverCard can gracefully
 * degrade to a plain link without obstructing touch reading (design/0015 §1).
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

function createUnimplementedResult(): PreviewLinkResult {
  return {
    ok: false,
    source: 'unspecified',
    card: null,
    unimplemented: true,
    failureReason: 'UNIMPLEMENTED',
  };
}

/**
 * 250-entry LRU link preview cache with:
 * - Key `${hostId}\n${stripUrlHash(url)}`
 * - Concurrent `inFlight` Promise deduplication
 * - Per-host `UNIMPLEMENTED` degradation set
 * - Granular key subscription for `React.useSyncExternalStore`
 */
export class LinkPreviewCache {
  private readonly capacity: number;
  private readonly entries = new Map<string, LinkPreviewEntry>();
  private readonly inFlight = new Map<string, Promise<PreviewLinkResult>>();
  private readonly unimplementedHosts = new Set<string>();
  private readonly listeners = new Map<string, Set<() => void>>();

  constructor(capacity = LINK_PREVIEW_CACHE_CAPACITY) {
    this.capacity = Math.max(1, Math.floor(capacity));
  }

  public get size(): number {
    return this.entries.size;
  }

  public get inFlightCount(): number {
    return this.inFlight.size;
  }

  public has(hostId: string, url: string): boolean {
    return this.entries.has(buildLinkPreviewCacheKey(hostId, url));
  }

  public isHostUnimplemented(hostId: string): boolean {
    const normalizedHost = (hostId || 'default').trim() || 'default';
    return this.unimplementedHosts.has(normalizedHost);
  }

  public getSnapshot(key: string): LinkPreviewEntry | undefined {
    return this.entries.get(key);
  }

  public get(hostId: string, url: string): LinkPreviewEntry | undefined {
    const key = buildLinkPreviewCacheKey(hostId, url);
    const existing = this.entries.get(key);
    if (!existing) return undefined;
    // Touch LRU recency
    this.entries.delete(key);
    this.entries.set(key, existing);
    return existing;
  }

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

  public markHostUnimplemented(hostId: string): void {
    const normalizedHost = (hostId || 'default').trim() || 'default';
    this.unimplementedHosts.add(normalizedHost);
  }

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

  public clear(): void {
    const keys = Array.from(this.entries.keys());
    this.entries.clear();
    this.inFlight.clear();
    this.unimplementedHosts.clear();
    for (const key of keys) {
      this.emit(key);
    }
  }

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
        const client = getZephyrClient();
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

export const linkPreviewCache = new LinkPreviewCache(LINK_PREVIEW_CACHE_CAPACITY);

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

export interface UseLinkPreviewPrefetchOptions {
  readonly url: string;
  readonly routeKind: LinkRouteKind;
  readonly hostId: string;
  readonly workspaceId?: string;
  readonly locale?: string;
  readonly enabled?: boolean;
  readonly cache?: LinkPreviewCache;
  readonly fetcher?: PreviewLinkFetcher;
}

export function isPrefetchableRouteKind(kind: LinkRouteKind): boolean {
  return kind === 'plugin' || kind === 'builtin' || kind === 'web_og';
}

/**
 * Lazily prefetches a link's `LinkCard` once the trigger element enters the viewport
 * via `IntersectionObserver`. Skips `incomplete`, `file`, `fallback_tooltip`, and
 * coarse-pointer devices automatically.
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
