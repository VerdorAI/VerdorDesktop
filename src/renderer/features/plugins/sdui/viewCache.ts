import type {
  PluginViewDocumentDto,
  PluginViewNodeDto,
  PluginViewPatchDto,
} from '@shared/types/index';

// ==============================
// 导出缓存条目类型与键/补丁辅助
// ==============================

/**
 * 缓存在内存与 IndexedDB 中的插件声明式 SDUI 视图快照条目。
 */
export interface CachedPluginViewEntry {
  /** 由 {@link buildPluginViewCacheKey} 生成的唯一复合缓存键。 */
  readonly key: string;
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

/**
 * 构造插件 SDUI 视图缓存的标准复合键值 `${pluginId}::${viewId || 'main'}::${slot}`。
 *
 * @param pluginId - 插件 ID
 * @param viewId - 视图 ID，传入空串时自动归一化为 `'main'`
 * @param slot - 渲染槽位（`'compact'` | `'sheet'`）
 * @returns 用于内存 `Map` 与 IndexedDB `keyPath` 的唯一键字符串
 */
export function buildPluginViewCacheKey(
  pluginId: string,
  viewId: string,
  slot: 'compact' | 'sheet',
): string {
  return `${pluginId}::${viewId || 'main'}::${slot}`;
}

/**
 * 安全解析 SDUI 视图序列化状态 JSON 字符串。
 *
 * @param raw - 原始 JSON 字符串
 * @returns 解析成功的纯键值对对象；为空、语法错误或解析结果非普通对象（如数组）时返回 `{}`
 */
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

const IDB_NAME = 'verdor-plugin-sdui-cache-v1'; // IndexedDB 数据库名称
const IDB_STORE = 'views';                     // IndexedDB 对象存储仓库名称

function replaceNodeById(
  root: PluginViewNodeDto | null | undefined,
  targetId: string,
  replacement: PluginViewNodeDto,
): PluginViewNodeDto | null {
  if (!root) return null;
  if (root.id === targetId) {
    return replacement;
  }
  if (!root.children || root.children.length === 0) {
    return root;
  }
  let changed = false;
  const nextChildren = root.children.map((child) => {
    const updated = replaceNodeById(child, targetId, replacement);
    if (updated && updated !== child) {
      changed = true;
      return updated;
    }
    return child;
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
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      return { ...state, ...(payload as Record<string, unknown>) };
    }
    return state;
  }

  const clone: Record<string, unknown> = structuredClone
    ? structuredClone(state)
    : (JSON.parse(JSON.stringify(state)) as Record<string, unknown>);

  let cursor: Record<string, unknown> = clone;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i];
    if (seg === '__proto__' || seg === 'constructor' || seg === 'prototype') {
      return state;
    }
    const next = cursor[seg];
    if (!next || typeof next !== 'object') {
      cursor[seg] = {};
    }
    cursor = cursor[seg] as Record<string, unknown>;
  }

  const leaf = segments[segments.length - 1];
  if (leaf === '__proto__' || leaf === 'constructor' || leaf === 'prototype') {
    return state;
  }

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
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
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
 *
 * @remarks
 * - 自动跳过 `patch.dataRev > 0` 且小于当前 `dataRev` 的乱序陈旧补丁；
 * - 若补丁指定了 `targetNodeId` 与 `replacementNode`，仅替换对应子树分支，未受影响节点保持原引用；
 * - 若补丁携带 JSON Pointer 状态变更（`replace` / `remove` / `append_items`），对状态执行不可变更新，
 *   保留用户当前的标签页、折叠态等无关局部交互状态，同时自动过滤 `__proto__` 等原型污染键。
 *
 * @param entry - 当前已缓存的视图条目
 * @param patches - 待应用的增量补丁序列
 * @returns 合并补丁后的全新只读视图条目；若 `patches` 为空则直接返回原 `entry` 引用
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
    if (patch.dataRev > 0 && patch.dataRev < nextDataRev) {
      continue;
    }
    if (patch.dataRev > nextDataRev) {
      nextDataRev = patch.dataRev;
    }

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
        // 安全忽略格式损坏的补丁载荷，避免单条异常中断整批渲染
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
 * `[Renderer]` SDUI 视图双层快照缓存（内存 `Map` + 异步 IndexedDB）。
 *
 * @remarks
 * 用于在切换侧栏标签页或跨连接重连时支持 `NOT_MODIFIED` 零重绘协商（`design/0014 §4.3`）。
 * 在无 `indexedDB`（如单元测试 Node 环境）或浏览器隐私模式下触发配额/打开失败时，
 * 自动静默降级为纯内存缓存，不抛出未捕获异常。
 */
export class PluginViewCache {
  private readonly mem = new Map<string, CachedPluginViewEntry>();

  /**
   * 同步读取内存层缓存条目（不访问 IndexedDB）。
   *
   * @param key - 由 {@link buildPluginViewCacheKey} 生成的缓存键
   * @returns 命中时返回缓存条目，否则返回 `undefined`
   */
  public getSync(key: string): CachedPluginViewEntry | undefined {
    return this.mem.get(key);
  }

  /**
   * 优先从内存读取缓存条目，未命中时异步回溯 IndexedDB 并回填内存层。
   *
   * @param key - 由 {@link buildPluginViewCacheKey} 生成的缓存键
   * @returns 找到的视图条目，缺失或 IndexedDB 不可用时返回 `undefined`
   */
  public async get(key: string): Promise<CachedPluginViewEntry | undefined> {
    const hit = this.mem.get(key);
    if (hit) return hit;

    const db = await openCacheDb();
    if (!db) return undefined;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const store = tx.objectStore(IDB_STORE);
        const req = store.get(key);
        req.onsuccess = () => {
          const val = req.result as CachedPluginViewEntry | undefined;
          if (val) {
            this.mem.set(key, val);
          }
          resolve(val);
        };
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
  }

  /**
   * 将视图条目写入内存层并异步持久化至 IndexedDB（写入异常静默忽略）。
   *
   * @param entry - 待缓存的完整视图快照条目
   */
  public set(entry: CachedPluginViewEntry): void {
    this.mem.set(entry.key, entry);
    void openCacheDb().then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(entry);
      } catch {
        // 优雅忽略 IndexedDB 配额不足或隐私模式只读异常
      }
    });
  }

  /**
   * 清空当前进程内存层中的所有视图快照（不影响 IndexedDB 已持久化副本）。
   */
  public clear(): void {
    this.mem.clear();
  }
}

/**
 * 全局共享的 {@link PluginViewCache} 单例，供 `plugin.store` 与面板组件共用。
 */
export const sharedPluginViewCache = new PluginViewCache();
