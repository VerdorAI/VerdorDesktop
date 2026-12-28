/**
 * `[Renderer]` 跨引擎模型上下文登记概览共享缓存 Hook 与引擎模型行深链工具（`design/0069`）。
 *
 * @remarks
 * 供 {@link SettingsNav}（「智能体引擎」待补上限微标）、{@link AcpProviderCard}（单引擎未识别计数）与
 * {@link EngineDetailView} 共享同一份按节点隔离的 `ListModelRegistryOverview` 缓存，响应
 * `ConfigChangedNotice` 与绑定增删即时失效重拉，并在旧版 Daemon 返回 `UNIMPLEMENTED` 时静默降级。
 */

import * as React from 'react';
import type {
  ListModelRegistryOverviewResponse__Output,
  UnregisteredModelEntry__Output,
} from '@shared/types/index';
import { isConfigRpcUnimplemented } from '../components/modelProviderUtils';
import { defaultSettingsT, type SettingsTranslator } from '../searchIndex';
import { getSettingsScopedClient } from '../settingsTargetNode';

// ==============================
// 导出引擎模型深链定位纯辅助函数
// ==============================

const ENGINE_ROW_PREFIX = 'engine:';

/**
 * 构造对话底栏直达指定引擎详情页及目标模型行的 `focusRowId`（如 `engine:codex::grok-DeepSeekflash`）。
 */
export function buildEngineModelRowId(engineId: string, modelId?: string | null): string {
  const cleanEngine = engineId.trim().toLowerCase() === 'claude_code'
    ? 'claude-code'
    : engineId.trim().toLowerCase();
  const cleanModel = (modelId ?? '').trim();
  if (!cleanEngine) return '';
  return cleanModel ? `${ENGINE_ROW_PREFIX}${cleanEngine}::${cleanModel}` : `${ENGINE_ROW_PREFIX}${cleanEngine}`;
}

/**
 * 解析由 {@link buildEngineModelRowId} 生成的 `focusRowId`，提取目标引擎 ID 与可选模型 ID。
 */
export function parseEngineModelRowId(
  focusRowId?: string | null,
): { readonly engineId: string; readonly modelId: string | null } | null {
  const raw = (focusRowId ?? '').trim();
  if (!raw.toLowerCase().startsWith(ENGINE_ROW_PREFIX)) {
    return null;
  }
  const rest = raw.slice(ENGINE_ROW_PREFIX.length);
  const sep = rest.indexOf('::');
  if (sep < 0) {
    const engineId = rest.trim().toLowerCase();
    return engineId ? { engineId, modelId: null } : null;
  }
  const engineId = rest.slice(0, sep).trim().toLowerCase();
  const modelId = rest.slice(sep + 2).trim();
  if (!engineId) return null;
  return { engineId, modelId: modelId || null };
}

/** 将 `matchSource` 协议值翻译为符合 `spec/0007` 的自然语言来源说明。 */
export function formatModelContextMatchSource(
  matchSource?: string | null,
  cachedDisplayName?: string | null,
  t: SettingsTranslator = defaultSettingsT,
): string {
  const name = cachedDisplayName?.trim();
  switch ((matchSource ?? '').trim()) {
    case 'explicit':
      return t('hooks.matchSource.explicit');
    case 'native_codex':
    case 'native_pi':
      return t('hooks.matchSource.native');
    case 'catalog_ref':
      return name
        ? t('hooks.matchSource.catalogRefNamed', { name })
        : t('hooks.matchSource.catalogRefDefault');
    case 'catalog_ref_cached':
      return name
        ? t('hooks.matchSource.catalogRefCachedNamed', { name })
        : t('hooks.matchSource.catalogRefCachedDefault');
    case 'catalog_auto':
      return name
        ? t('hooks.matchSource.catalogAutoNamed', { name })
        : t('hooks.matchSource.catalogAutoDefault');
    case 'runtime':
      return t('hooks.matchSource.runtime');
    case 'upstream':
      return t('hooks.matchSource.upstream');
    default:
      return t('hooks.matchSource.unknown');
  }
}

// ==============================
// 节点级共享概览缓存与失效总线
// ==============================

interface OverviewCacheEntry {
  readonly data: ListModelRegistryOverviewResponse__Output | null;
  readonly supported: boolean;
  readonly fetchedAtMs: number;
}

const OVERVIEW_CACHE_TTL_MS = 60 * 1000;
const overviewCacheByNode = new Map<string, OverviewCacheEntry>();
const inflightByNode = new Map<string, Promise<OverviewCacheEntry>>();

let overviewVersion = 0;
const overviewListeners = new Set<() => void>();

function notifyOverviewChanged(): void {
  overviewVersion += 1;
  for (const listener of overviewListeners) {
    listener();
  }
}

function subscribeOverviewVersion(listener: () => void): () => void {
  overviewListeners.add(listener);
  return () => {
    overviewListeners.delete(listener);
  };
}

function getOverviewVersionSnapshot(): number {
  return overviewVersion;
}

/** 立即作废指定节点（或全部节点）的模型上下文概览缓存并通知订阅方重拉。 */
export function invalidateModelRegistryOverview(nodeKey?: string): void {
  const clean = (nodeKey ?? '').trim();
  if (clean) {
    overviewCacheByNode.delete(clean);
    inflightByNode.delete(clean);
  } else {
    overviewCacheByNode.clear();
    inflightByNode.clear();
  }
  notifyOverviewChanged();
}

/** 重置模型上下文概览缓存（仅用于单元测试隔离）。 */
export function resetModelRegistryOverviewCacheForTests(): void {
  overviewCacheByNode.clear();
  inflightByNode.clear();
  overviewVersion = 0;
}

async function fetchOverviewForNode(nodeKey: string): Promise<OverviewCacheEntry> {
  const existing = inflightByNode.get(nodeKey);
  if (existing) return existing;

  const task = (async (): Promise<OverviewCacheEntry> => {
    const client = getSettingsScopedClient(nodeKey !== 'default' ? nodeKey : undefined);
    if (typeof client?.listModelRegistryOverview !== 'function') {
      const fallback: OverviewCacheEntry = {
        data: null,
        supported: false,
        fetchedAtMs: Date.now(),
      };
      overviewCacheByNode.set(nodeKey, fallback);
      return fallback;
    }
    try {
      const data = await client.listModelRegistryOverview();
      const entry: OverviewCacheEntry = {
        data,
        supported: true,
        fetchedAtMs: Date.now(),
      };
      overviewCacheByNode.set(nodeKey, entry);
      return entry;
    } catch (err) {
      if (isConfigRpcUnimplemented(err)) {
        const fallback: OverviewCacheEntry = {
          data: null,
          supported: false,
          fetchedAtMs: Date.now(),
        };
        overviewCacheByNode.set(nodeKey, fallback);
        return fallback;
      }
      throw err;
    } finally {
      inflightByNode.delete(nodeKey);
    }
  })();

  inflightByNode.set(nodeKey, task);
  return task;
}

// ==============================
// 导出共享 Hook
// ==============================

const EXTERNAL_HARNESS_SCOPE_IDS = new Set(['codex', 'claude-code', 'pi', 'antigravity']);

/** {@link useModelRegistryOverview} Hook 的返回值结构（按引擎汇总未匹配模型计数与刷新触发器）。 */
export interface UseModelRegistryOverviewResult {
  /** 服务端返回的模型上下文登记概览快照（未加载或不支持时为 `null`）。 */
  readonly overview: ListModelRegistryOverviewResponse__Output | null;
  /** 各引擎对应的未匹配模型数量映射表。 */
  readonly unregisteredCountByProvider: ReadonlyMap<string, number>;
  /** 各引擎对应的未匹配模型明细条目列表映射表。 */
  readonly unregisteredByProvider: ReadonlyMap<string, readonly UnregisteredModelEntry__Output[]>;
  /** 外部智能体（Codex / Claude Code / Pi / Antigravity）未匹配模型总数。 */
  readonly externalHarnessUnregisteredTotal: number;
  /** 当前连接的守护进程是否支持模型上下文登记概览 RPC。 */
  readonly supported: boolean;
  /** 是否正在拉取最新概览。 */
  readonly loading: boolean;
  /** 强制失效缓存并重新拉取当前节点模型登记概览的回调。 */
  readonly refresh: () => void;
}

/**
 * 订阅当前节点各引擎模型上下文登记概览，供设置导航微标、引擎卡片与详情页共享使用。
 */
export function useModelRegistryOverview(
  nodeKey: string,
  enabled = true,
): UseModelRegistryOverviewResult {
  const cleanNodeKey = (nodeKey || 'default').trim() || 'default';
  const [version, setVersion] = React.useState(getOverviewVersionSnapshot);
  React.useEffect(() => {
    setVersion(getOverviewVersionSnapshot());
    return subscribeOverviewVersion(() => {
      setVersion(getOverviewVersionSnapshot());
    });
  }, []);

  const cached = overviewCacheByNode.get(cleanNodeKey);
  const [entry, setEntry] = React.useState<OverviewCacheEntry | null>(() => cached ?? null);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!enabled) return;
    const now = Date.now();
    const hit = overviewCacheByNode.get(cleanNodeKey);
    if (hit && now - hit.fetchedAtMs < OVERVIEW_CACHE_TTL_MS) {
      setEntry(hit);
      return;
    }

    let cancelled = false;
    setLoading(true);
    void fetchOverviewForNode(cleanNodeKey)
      .then((res) => {
        if (cancelled) return;
        setEntry(res);
      })
      .catch(() => {
        // 离线或节点未就绪时静默保持空态，不干扰主设置导航。
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [cleanNodeKey, enabled, version]);

  const refresh = React.useCallback(() => {
    invalidateModelRegistryOverview(cleanNodeKey);
  }, [cleanNodeKey]);

  const { unregisteredCountByProvider, unregisteredByProvider, externalHarnessUnregisteredTotal } =
    React.useMemo(() => {
      const counts = new Map<string, number>();
      const grouped = new Map<string, UnregisteredModelEntry__Output[]>();
      let externalTotal = 0;
      for (const item of entry?.data?.unregistered ?? []) {
        const rawScope = (item.scopeProviderId || '').trim().toLowerCase();
        const scope = rawScope === 'claude_code' ? 'claude-code' : rawScope;
        if (!scope) continue;
        counts.set(scope, (counts.get(scope) ?? 0) + 1);
        const list = grouped.get(scope);
        if (list) list.push(item);
        else grouped.set(scope, [item]);
        if (EXTERNAL_HARNESS_SCOPE_IDS.has(scope) || scope.startsWith('custom:')) {
          externalTotal += 1;
        }
      }
      return {
        unregisteredCountByProvider: counts,
        unregisteredByProvider: grouped,
        externalHarnessUnregisteredTotal: externalTotal,
      };
    }, [entry]);

  return {
    overview: entry?.data ?? null,
    unregisteredCountByProvider,
    unregisteredByProvider,
    externalHarnessUnregisteredTotal,
    supported: entry ? entry.supported : true,
    loading,
    refresh,
  };
}
