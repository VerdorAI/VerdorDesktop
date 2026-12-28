/**
 * `[Renderer]` 跨引擎模型上下文窗口元信息按节点内存缓存、全局失效总线与批量解析 Hook 模块（对应 `design/0069`、`design/0068`）。
 */

import * as React from 'react';
import type {
  ModelMetadataQueryInput,
  ResolvedModelMetadata__Output,
} from '@shared/types/index';
import { getVerdorClient } from '@/platform';
import { buildModelLookupKey } from './providerCatalog';

// ==============================
// 模型元信息解析内存缓存、失效总线与批量查询 Hook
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

let globalCatalogVersion = 0;
const versionListeners = new Set<() => void>();

function notifyCatalogVersionChanged(): void {
  globalCatalogVersion += 1;
  for (const listener of versionListeners) {
    listener();
  }
}

function subscribeCatalogVersion(listener: () => void): () => void {
  versionListeners.add(listener);
  return () => {
    versionListeners.delete(listener);
  };
}

function getCatalogVersionSnapshot(): number {
  return globalCatalogVersion;
}

function normalizeAccountDimension(accountId?: string | null): string {
  const clean = (accountId ?? '').trim().toLowerCase();
  if (!clean || clean === 'default') return '';
  return clean;
}

/**
 * 构建包含可选账号维度的缓存键（兼容默认账号与既有 `provider::model` 键格式）。
 */
export function buildScopedModelCacheKey(
  providerId?: string | null,
  modelId?: string | null,
  accountId?: string | null,
): string {
  const baseKey = buildModelLookupKey(providerId, modelId);
  if (!baseKey) return '';
  const acct = normalizeAccountDimension(accountId);
  return acct ? `${baseKey}@@${acct}` : baseKey;
}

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
    const scopedKey = buildScopedModelCacheKey(q.providerId, q.modelId, q.accountId);
    const plainKey = buildModelLookupKey(q.providerId, q.modelId);
    const entry =
      (scopedKey ? nodeCache.get(scopedKey) : undefined) ??
      (plainKey ? nodeCache.get(plainKey) : undefined);
    if (entry && entry.expiresAtMs > now) {
      // 同时按带账号键与常规 provider::model 键暴露（不写入无引擎前缀的 bareKey 防跨引擎串台）。
      if (scopedKey) {
        snapshot.set(scopedKey, entry.result);
      }
      if (plainKey && !snapshot.has(plainKey)) {
        snapshot.set(plainKey, entry.result);
      }
    }
  }
  return snapshot.size > 0 ? snapshot : EMPTY_RESOLVED_MAP;
}

/**
 * 立即作废指定节点（或全部节点）的客户端模型元信息缓存并通知所有活跃对话底栏重拉（`design/0069`）。
 */
export function invalidateModelMetadataCatalog(nodeKey?: string): void {
  const cleanNode = (nodeKey ?? '').trim();
  if (cleanNode) {
    cacheByNode.delete(cleanNode);
  } else {
    cacheByNode.clear();
  }
  notifyCatalogVersionChanged();
}

/**
 * 清理模型元信息客户端内存缓存（仅用于单元测试隔离）。
 */
export function resetModelMetadataCatalogCacheForTests(): void {
  cacheByNode.clear();
  globalCatalogVersion = 0;
}

/**
 * 批量向 `ConfigService.ResolveModelMetadata` 解析当前可见模型列表与会话模型的上下文窗口、
 * 来源标识及未命中推荐候选，按 `(targetNodeId || nodeKey, accountId)` 严格隔离缓存，
 * 并定向通过 `client.forNode(targetNodeId)` 调用目标设备，杜绝跨设备模型元数据串缓存。
 */
export function useResolvedModelsMetadata(
  queries: readonly ModelMetadataQueryInput[],
  options: {
    readonly enabled?: boolean;
    readonly nodeKey?: string;
    readonly targetNodeId?: string | null;
  } = {},
): ReadonlyMap<string, ResolvedModelMetadata__Output> {
  const enabled = options.enabled ?? true;
  const rawTargetNodeId = (options.targetNodeId ?? '').trim();
  const rawNodeKey = (options.nodeKey ?? '').trim();
  const nodeKey = rawTargetNodeId || rawNodeKey || 'default';
  const rpcTargetNodeId =
    rawTargetNodeId ||
    (rawNodeKey && rawNodeKey !== 'default' && rawNodeKey !== 'default-node' ? rawNodeKey : '');
  const [catalogVersion, setCatalogVersion] = React.useState(getCatalogVersionSnapshot);
  React.useEffect(() => {
    setCatalogVersion(getCatalogVersionSnapshot());
    return subscribeCatalogVersion(() => {
      setCatalogVersion(getCatalogVersionSnapshot());
    });
  }, []);

  const normalizedKey = React.useMemo(
    () =>
      queries
        .map((q) => buildScopedModelCacheKey(q.providerId, q.modelId, q.accountId))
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

    const baseClient = getVerdorClient();
    const client =
      rpcTargetNodeId && typeof baseClient?.forNode === 'function'
        ? baseClient.forNode(rpcTargetNodeId)
        : baseClient;
    if (typeof client?.resolveModelMetadata !== 'function') {
      return;
    }

    const nodeCache = getNodeCache(nodeKey);
    const pending: ModelMetadataQueryInput[] = [];
    for (const q of queries) {
      const k = buildScopedModelCacheKey(q.providerId, q.modelId, q.accountId);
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

        // 建立请求位置到 accountId 的映射，确保服务端回包按相同账号维度落缓存。
        const results = res.results ?? [];
        for (let i = 0; i < results.length; i++) {
          const item = results[i];
          if (!item) continue;
          const reqAccountId = pending[i]?.accountId;
          const ttl = item.matched ? MATCHED_CACHE_TTL_MS : missTtl;
          const entry: CachedCatalogEntry = {
            result: item,
            expiresAtMs: ts + ttl,
          };
          const scopedKey = buildScopedModelCacheKey(
            item.queryProviderId,
            item.queryModelId,
            reqAccountId,
          );
          if (scopedKey) {
            nodeCache.set(scopedKey, entry);
          }
          if (!normalizeAccountDimension(reqAccountId)) {
            const plainKey = buildModelLookupKey(item.queryProviderId, item.queryModelId);
            if (plainKey && plainKey !== scopedKey) {
              nodeCache.set(plainKey, entry);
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
    // normalizedKey 与 catalogVersion 完整表达查询指纹与配置失效代次，避免重复发包。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, nodeKey, rpcTargetNodeId, normalizedKey, catalogVersion]);

  return resolvedMap;
}
