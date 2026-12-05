import * as React from 'react';
import type {
  ModelMetadataQueryInput,
  ResolvedModelMetadata__Output,
} from '@shared/types/index';
import { getVerdorClient } from '@/platform';
import { buildModelLookupKey } from './providerCatalog';

// ==============================
// 模型元信息解析内存缓存与批量查询 Hook
// ==============================

interface CachedCatalogEntry {
  readonly result: ResolvedModelMetadata__Output;
  readonly expiresAtMs: number;
}

const MATCHED_CACHE_TTL_MS = 10 * 60 * 1000;
const EMPTY_CATALOG_MISS_TTL_MS = 4 * 1000;
const UNMATCHED_CACHE_TTL_MS = 2 * 60 * 1000;

const cacheByNode = new Map<string, Map<string, CachedCatalogEntry>>();
const EMPTY_RESOLVED_MAP: ReadonlyMap<string, ResolvedModelMetadata__Output> = new Map();

function getNodeCache(nodeKey: string): Map<string, CachedCatalogEntry> {
  let nodeMap = cacheByNode.get(nodeKey);
  if (!nodeMap) {
    nodeMap = new Map<string, CachedCatalogEntry>();
    cacheByNode.set(nodeKey, nodeMap);
  }
  return nodeMap;
}

function buildSnapshotForQueries(
  nodeKey: string,
  queries: readonly ModelMetadataQueryInput[],
  now: number,
): ReadonlyMap<string, ResolvedModelMetadata__Output> {
  const nodeCache = cacheByNode.get(nodeKey);
  if (!nodeCache || nodeCache.size === 0 || queries.length === 0) {
    return EMPTY_RESOLVED_MAP;
  }
  const snapshot = new Map<string, ResolvedModelMetadata__Output>();
  for (const q of queries) {
    const exactKey = buildModelLookupKey(q.providerId, q.modelId);
    const bareKey = buildModelLookupKey('', q.modelId);
    for (const k of [exactKey, bareKey]) {
      if (!k) continue;
      const entry = nodeCache.get(k);
      if (entry && entry.expiresAtMs > now && entry.result.matched) {
        snapshot.set(k, entry.result);
      }
    }
  }
  return snapshot.size > 0 ? snapshot : EMPTY_RESOLVED_MAP;
}

/**
 * 清理模型元信息客户端内存缓存（仅用于单元测试隔离）。
 */
export function resetModelMetadataCatalogCacheForTests(): void {
  cacheByNode.clear();
}

/**
 * 批量向 `ConfigService.ResolveModelMetadata` 解析当前可见模型列表与会话模型的上下文窗口及能力，
 * 自动按节点作用域去重缓存并兼容未升级守护进程。
 */
export function useResolvedModelsMetadata(
  queries: readonly ModelMetadataQueryInput[],
  options: {
    readonly enabled?: boolean;
    readonly nodeKey?: string;
  } = {},
): ReadonlyMap<string, ResolvedModelMetadata__Output> {
  const enabled = options.enabled ?? true;
  const nodeKey = (options.nodeKey || 'default').trim() || 'default';

  const normalizedKey = React.useMemo(
    () =>
      queries
        .map((q) => buildModelLookupKey(q.providerId, q.modelId))
        .filter(Boolean)
        .sort()
        .join('|'),
    [queries],
  );

  const [resolvedMap, setResolvedMap] = React.useState<
    ReadonlyMap<string, ResolvedModelMetadata__Output>
  >(() => buildSnapshotForQueries(nodeKey, queries, Date.now()));

  React.useEffect(() => {
    if (!enabled || queries.length === 0) {
      setResolvedMap(EMPTY_RESOLVED_MAP);
      return;
    }

    const now = Date.now();
    const initialSnapshot = buildSnapshotForQueries(nodeKey, queries, now);
    setResolvedMap(initialSnapshot);

    const client = getVerdorClient();
    if (typeof client?.resolveModelMetadata !== 'function') {
      return;
    }

    const nodeCache = getNodeCache(nodeKey);
    const pending: ModelMetadataQueryInput[] = [];
    for (const q of queries) {
      const k = buildModelLookupKey(q.providerId, q.modelId);
      if (!k) continue;
      const cached = nodeCache.get(k);
      if (cached && cached.expiresAtMs > now) continue;
      pending.push(q);
    }

    if (pending.length === 0) {
      return;
    }

    let cancelled = false;
    void client
      .resolveModelMetadata({ queries: pending, refreshCatalog: true })
      .then((res) => {
        if (cancelled) return;
        const ts = Date.now();
        const catalogReady = (res.catalogModelCount ?? 0) > 0;
        const missTtl = catalogReady ? UNMATCHED_CACHE_TTL_MS : EMPTY_CATALOG_MISS_TTL_MS;

        for (const item of res.results ?? []) {
          const ttl = item.matched ? MATCHED_CACHE_TTL_MS : missTtl;
          const entry: CachedCatalogEntry = {
            result: item,
            expiresAtMs: ts + ttl,
          };
          const queryKey = buildModelLookupKey(item.queryProviderId, item.queryModelId);
          if (queryKey) {
            nodeCache.set(queryKey, entry);
          }
          if (item.matched) {
            const bareKey = buildModelLookupKey('', item.queryModelId);
            if (bareKey && !nodeCache.has(bareKey)) {
              nodeCache.set(bareKey, entry);
            }
          }
        }
        setResolvedMap(buildSnapshotForQueries(nodeKey, queries, ts));
      })
      .catch(() => {
        // 离线或旧版守护进程静默降级，不阻塞对话框或底部栏渲染。
      });

    return () => {
      cancelled = true;
    };
    // normalizedKey 完整表达 queries 内容指纹，避免父组件每次重渲染生成新数组引致重复请求。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, nodeKey, normalizedKey]);

  return resolvedMap;
}
