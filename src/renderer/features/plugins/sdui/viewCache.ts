/**
 * `[Renderer]` SDUI 视图五段式隔离键构造、增量补丁应用与内存 + IndexedDB 双层视图缓存模块（对应 `design/0078`、`spec/0005`）。
 *
 * @remarks
 * 同时重导出 `dataSliceCache.ts` 中的切片级缓存与作用域归一化工具；当运行环境无 `indexedDB`（单测或隐私模式）时自动降级纯内存模式。
 */

import type {
  PluginViewDocumentDto,
  PluginViewNodeDto,
  PluginViewPatchDto,
} from '@shared/types/index';
import {
  PluginDataSliceCache,
  buildPluginDataSliceCacheKey,
  buildPluginWorkspaceScope,
  canonicalizeSliceParamsJson,
  normalizePluginNodeScope,
  normalizePluginWorkspaceScope,
  sharedPluginDataSliceCache,
  type BuildPluginDataSliceCacheKeyInput,
  type CachedPluginDataSliceEntry,
} from './dataSliceCache';

export {
  PluginDataSliceCache,
  buildPluginDataSliceCacheKey,
  buildPluginWorkspaceScope,
  canonicalizeSliceParamsJson,
  normalizePluginNodeScope,
  normalizePluginWorkspaceScope,
  sharedPluginDataSliceCache,
  type BuildPluginDataSliceCacheKeyInput,
  type CachedPluginDataSliceEntry,
};

// ==============================
// 导出缓存条目类型与键/补丁辅助
// ==============================

/** SDUI 视图双层缓存 IndexedDB 库名（v2 引入 `nodeKey + workspaceScope` 隔离键，`design/0078`）。 */
export const PLUGIN_VIEW_CACHE_IDB_NAME = 'verdor-plugin-sdui-cache-v2';

/** 缓存在内存与 IndexedDB 中的插件声明式 SDUI 视图快照条目。 */
export interface CachedPluginViewEntry {
  /** 由 {@link buildPluginViewCacheKey} 生成的唯一复合缓存键。 */
  readonly key: string;
  /** 归属守护进程标识（用于跨设备 IndexedDB 与内存缓存隔离）。 */
  readonly daemonId?: string;
  /** 归一化后的节点作用域键（与 `daemonId` 同义，默认 `'local'`）。 */
  readonly nodeKey?: string;
  /** 归一化后的工作区作用域键（默认 `'__global__'`，防多项目串缓存）。 */
  readonly workspaceScope?: string;
  /** 所属插件唯一标识。 */
  readonly pluginId: string;
  /** 目标视图 ID（默认 `'main'`）。 */
  readonly viewId: string;
  /** 视图挂载的右侧栏槽位类型（`'compact'` 紧凑面板或 `'sheet'` 抽屉面板）。 */
  readonly slot: 'compact' | 'sheet';
  /** 视图布局结构摘要哈希，用于与服务端协商 `NOT_MODIFIED`。 */
  readonly layoutHash: string;
  /** 当前缓存状态对应的数据修订版本号（单调递增）。 */
  readonly dataRev: number;
  /** 归一化后的 SDUI 视图文档树。 */
  readonly document: PluginViewDocumentDto;
  /** 视图绑定的局部 JSON 状态对象（含交互态与分页游标 `__cursor`）。 */
  readonly state: Record<string, unknown>;
  /** 最近一次写入或应用补丁时的 Unix 毫秒时间戳。 */
  readonly updatedAt: number;
}

/** {@link buildPluginViewCacheKey} 的对象参数重载契约。 */
export interface BuildPluginViewCacheKeyInput {
  readonly pluginId: string;
  readonly viewId?: string;
  readonly slot?: 'compact' | 'sheet';
  readonly nodeKey?: string;
  readonly daemonId?: string;
  readonly workspaceScope?: string;
  readonly workspaceRoot?: string;
}

/**
 * 以对象参数构造按节点与工作区强隔离的插件 SDUI 视图缓存键
 * `${nodeKey || 'local'}::${workspaceScope || '__global__'}::${pluginId}::${viewId || 'main'}::${slot}`。
 */
export function buildPluginViewCacheKey(input: BuildPluginViewCacheKeyInput): string;
/**
 * 以向后兼容顺序 `(pluginId, viewId, slot, nodeKey?, workspaceScope?)` 构造插件 SDUI 视图缓存键。
 */
export function buildPluginViewCacheKey(
  pluginId: string,
  viewId: string,
  slot: 'compact' | 'sheet',
  nodeKey?: string,
  workspaceScope?: string,
): string;
/**
 * 以完整五元组 `(nodeKey, workspaceScope, pluginId, viewId, slot)` 构造插件 SDUI 视图缓存键。
 */
export function buildPluginViewCacheKey(
  nodeKey: string,
  workspaceScope: string,
  pluginId: string,
  viewId: string,
  slot: 'compact' | 'sheet',
): string;
/** 构造按节点与工作区强隔离的插件 SDUI 视图缓存键的实现体。 */
export function buildPluginViewCacheKey(
  arg0: string | BuildPluginViewCacheKeyInput,
  arg1?: string,
  arg2?: string,
  arg3?: string,
  arg4?: string,
): string {
  if (typeof arg0 === 'object' && arg0 !== null) {
    const node = normalizePluginNodeScope(arg0.nodeKey ?? arg0.daemonId);
    const ws = normalizePluginWorkspaceScope(arg0.workspaceScope ?? arg0.workspaceRoot);
    const pid = arg0.pluginId.trim();
    const vid = (arg0.viewId ?? '').trim() || 'main';
    const resolvedSlot: 'compact' | 'sheet' = arg0.slot === 'sheet' ? 'sheet' : 'compact';
    return `${node}::${ws}::${pid}::${vid}::${resolvedSlot}`;
  }
  if ((arg4 === 'compact' || arg4 === 'sheet') && arg2 !== 'compact' && arg2 !== 'sheet') {
    const node = normalizePluginNodeScope(arg0);
    const ws = normalizePluginWorkspaceScope(arg1);
    const pid = (arg2 ?? '').trim();
    const vid = (arg3 ?? '').trim() || 'main';
    return `${node}::${ws}::${pid}::${vid}::${arg4}`;
  }
  const pid = arg0.trim();
  const vid = (arg1 ?? '').trim() || 'main';
  const resolvedSlot: 'compact' | 'sheet' = arg2 === 'sheet' ? 'sheet' : 'compact';
  const node = normalizePluginNodeScope(arg3);
  const ws = normalizePluginWorkspaceScope(arg4);
  return `${node}::${ws}::${pid}::${vid}::${resolvedSlot}`;
}

/** 安全解析 SDUI 视图序列化状态 JSON 字符串；异常或非普通对象时返回 `{}`。 */
export function parseStateJsonSafe(raw: string | undefined): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

// ==============================
// 私有持久化常量与补丁操作辅助
// ==============================

const IDB_NAME = PLUGIN_VIEW_CACHE_IDB_NAME;
const IDB_STORE = 'views';

function replaceNodeById(
  root: PluginViewNodeDto | null | undefined,
  targetId: string,
  replacement: PluginViewNodeDto,
): PluginViewNodeDto | null {
  if (!root) return null;
  if (root.id === targetId) return replacement;
  if (!root.children || root.children.length === 0) return root;
  let changed = false;
  const nextChildren = root.children.map((child) => {
    const updated = replaceNodeById(child, targetId, replacement);
    if (updated && updated !== child) changed = true;
    return updated ?? child;
  });
  return changed ? { ...root, children: nextChildren } : root;
}

function applyJsonPointerOp(
  state: Record<string, unknown>,
  op: string,
  path: string,
  payload: unknown,
): Record<string, unknown> {
  const segments = path
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) {
    return payload && typeof payload === 'object' && !Array.isArray(payload)
      ? { ...state, ...(payload as Record<string, unknown>) }
      : state;
  }

  const clone: Record<string, unknown> = structuredClone
    ? structuredClone(state)
    : (JSON.parse(JSON.stringify(state)) as Record<string, unknown>);

  let cursor: Record<string, unknown> = clone;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i]!;
    if (seg === '__proto__' || seg === 'constructor' || seg === 'prototype') return state;
    const next = cursor[seg];
    if (!next || typeof next !== 'object') cursor[seg] = {};
    cursor = cursor[seg] as Record<string, unknown>;
  }

  const leaf = segments[segments.length - 1]!;
  if (leaf === '__proto__' || leaf === 'constructor' || leaf === 'prototype') return state;

  if (op === 'remove') {
    delete cursor[leaf];
  } else if (op === 'append_items') {
    const existing = Array.isArray(cursor[leaf]) ? (cursor[leaf] as unknown[]) : [];
    const appended = Array.isArray(payload) ? payload : [payload];
    cursor[leaf] = [...existing, ...appended];
  } else {
    cursor[leaf] = payload;
  }
  return clone;
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

// ==============================
// 导出补丁增量应用与双层视图缓存
// ==============================

/**
 * `[Renderer]` 按序将增量补丁列表 {@link PluginViewPatchDto} 应用至现有缓存视图条目。
 */
export function applyPluginViewPatches(
  entry: CachedPluginViewEntry,
  patches: readonly PluginViewPatchDto[],
): CachedPluginViewEntry {
  if (!patches.length) return entry;

  let nextDoc = entry.document;
  let nextState = entry.state;
  let nextDataRev = entry.dataRev;

  for (const patch of patches) {
    if (patch.dataRev > 0 && patch.dataRev < nextDataRev) continue;
    if (patch.dataRev > nextDataRev) nextDataRev = patch.dataRev;

    if (patch.targetNodeId && patch.replacementNode) {
      nextDoc = {
        ...nextDoc,
        dataRev: nextDataRev,
        root: replaceNodeById(nextDoc.root, patch.targetNodeId, patch.replacementNode),
      };
      continue;
    }

    if (patch.payloadJson) {
      try {
        const parsed = JSON.parse(patch.payloadJson) as unknown;
        nextState = applyJsonPointerOp(nextState, patch.op || 'replace', patch.path || '', parsed);
      } catch {
        // 安全忽略格式损坏的补丁载荷
      }
    }
    if (patch.nextCursor) {
      nextState = { ...nextState, __cursor: patch.nextCursor };
    }
  }

  return {
    ...entry,
    dataRev: nextDataRev,
    document: { ...nextDoc, dataRev: nextDataRev, stateJson: JSON.stringify(nextState) },
    state: nextState,
    updatedAt: Date.now(),
  };
}

/**
 * `[Renderer]` SDUI 视图双层快照缓存（内存 `Map` + 异步 IndexedDB `verdor-plugin-sdui-cache-v2`）。
 */
export class PluginViewCache {
  private readonly mem = new Map<string, CachedPluginViewEntry>();

  /** 同步读取内存层缓存条目（不访问 IndexedDB）。 */
  public getSync(key: string): CachedPluginViewEntry | undefined {
    return this.mem.get(key);
  }

  /** 优先从内存读取缓存条目，未命中时异步回溯 IndexedDB 并回填内存层。 */
  public async get(key: string): Promise<CachedPluginViewEntry | undefined> {
    const hit = this.mem.get(key);
    if (hit) return hit;

    const db = await openCacheDb();
    if (!db) return undefined;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = () => {
          const val = req.result as CachedPluginViewEntry | undefined;
          if (val) this.mem.set(key, val);
          resolve(val);
        };
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
  }

  /** 将视图条目写入内存层并异步持久化至 IndexedDB（写入异常静默忽略）。 */
  public set(entry: CachedPluginViewEntry): void {
    this.mem.set(entry.key, entry);
    void openCacheDb().then((db) => {
      if (!db) return;
      try {
        db.transaction(IDB_STORE, 'readwrite').objectStore(IDB_STORE).put(entry);
      } catch {
        // 优雅忽略 IndexedDB 配额不足或只读异常
      }
    });
  }

  /** 按插件 ID（及可选节点与工作区过滤条件）失效清理内存中的视图快照。 */
  public invalidateByPlugin(
    pluginId: string,
    filter?: { readonly nodeKey?: string; readonly workspaceScope?: string },
  ): number {
    const cleanPlugin = pluginId.trim();
    if (!cleanPlugin) return 0;
    const expectedNode = filter?.nodeKey ? normalizePluginNodeScope(filter.nodeKey) : null;
    const expectedWs =
      filter?.workspaceScope !== undefined
        ? normalizePluginWorkspaceScope(filter.workspaceScope)
        : null;
    let removed = 0;
    for (const [key, entry] of Array.from(this.mem.entries())) {
      if (entry.pluginId !== cleanPlugin) continue;
      if (expectedNode && normalizePluginNodeScope(entry.nodeKey ?? entry.daemonId) !== expectedNode) {
        continue;
      }
      if (expectedWs && normalizePluginWorkspaceScope(entry.workspaceScope) !== expectedWs) {
        continue;
      }
      this.mem.delete(key);
      removed += 1;
    }
    return removed;
  }

  /** 清空当前进程内存层中的所有视图快照。 */
  public clear(): void {
    this.mem.clear();
  }
}

/** 全局共享的 {@link PluginViewCache} 单例。 */
export const sharedPluginViewCache = new PluginViewCache();
