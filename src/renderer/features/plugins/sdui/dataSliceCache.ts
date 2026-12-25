/**
 * `[Renderer]` 插件大载荷切片数据（`QueryPluginData`）SWR 内存缓存、ETag 续期与并发 `inFlight` 去重模块（`design/0078`）。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，按 `${nodeKey}::${workspaceScope}::${pluginId}::${dataKey}::${paramsJson}`
 * 五元组严格隔离跨设备节点与跨项目工作区的切片载荷（如 PR 文件树、单文件 Diff 补丁、提交拓扑），
 * 防止多设备切换或多仓并行审阅时出现缓存串台。
 */

// ==============================
// 导出作用域归一化与缓存条目契约
// ==============================

/**
 * 将节点标识归一化为非空缓存隔离段（缺省回退 `'local'`）。
 *
 * @param nodeKey - 设备节点或守护进程标识
 * @returns 非空节点作用域键
 */
export function normalizePluginNodeScope(nodeKey?: string | null): string {
  const trimmed = (nodeKey ?? '').trim();
  return trimmed || 'local';
}

/**
 * 将工作区根路径归一化为稳定缓存作用域段（空路径统一收敛为 `'__global__'`）。
 *
 * @param workspaceScope - 工作区根目录路径或作用域标识
 * @returns 去除了尾部冗余分隔符的规范作用域键
 */
export function normalizePluginWorkspaceScope(workspaceScope?: string | null): string {
  const trimmed = (workspaceScope ?? '').trim();
  if (!trimmed || trimmed === '__global__') {
    return '__global__';
  }
  if (trimmed === '/' || /^[A-Za-z]:[\\/]*$/.test(trimmed)) {
    return trimmed.replace(/\\/g, '/');
  }
  return trimmed.replace(/\\/g, '/').replace(/\/+$/, '') || '__global__';
}

/**
 * 将切片查询附加参数 JSON 字符串规范化为键序稳定的确定性字符串（缺省 `'{}'`）。
 *
 * @param rawParamsJson - 原始参数 JSON 字符串
 * @returns 键序确定性的 JSON 字符串；非合法 JSON 时返回去除首尾空白的原文本
 */
export function canonicalizeSliceParamsJson(rawParamsJson?: string | null): string {
  const trimmed = (rawParamsJson ?? '').trim();
  if (!trimmed) return '{}';
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return JSON.stringify(sortJsonValue(parsed));
  } catch {
    return trimmed;
  }
}

/**
 * 构造 {@link PluginDataSliceCache} 隔离缓存键的对象入参。
 */
export interface BuildPluginDataSliceCacheKeyInput {
  /** 设备节点或守护进程作用域键（兼容 `daemonId` 别名，默认 `'local'`）。 */
  readonly nodeKey?: string;
  /** `nodeKey` 的向后兼容别名。 */
  readonly daemonId?: string;
  /** 工作区根目录作用域（兼容 `workspaceRoot` 别名，默认 `'__global__'`）。 */
  readonly workspaceScope?: string;
  /** `workspaceScope` 的便捷别名。 */
  readonly workspaceRoot?: string;
  /** 插件唯一标识。 */
  readonly pluginId: string;
  /** 切片数据键名（如 `'pr:251:files'`）。 */
  readonly dataKey: string;
  /** 可选切片查询参数 JSON 字符串（默认 `'{}'`）。 */
  readonly paramsJson?: string;
}

/**
 * 构造插件切片数据缓存键 `${nodeKey}::${workspaceScope}::${pluginId}::${dataKey}::${paramsJson}`。
 */
export function buildPluginDataSliceCacheKey(input: BuildPluginDataSliceCacheKeyInput): string;
export function buildPluginDataSliceCacheKey(
  nodeKey: string,
  workspaceScope: string,
  pluginId: string,
  dataKey: string,
  paramsJson?: string,
): string;
export function buildPluginDataSliceCacheKey(
  nodeKeyOrInput: string | BuildPluginDataSliceCacheKeyInput,
  workspaceScope?: string,
  pluginId?: string,
  dataKey?: string,
  paramsJson?: string,
): string {
  if (typeof nodeKeyOrInput === 'object' && nodeKeyOrInput !== null) {
    const node = normalizePluginNodeScope(nodeKeyOrInput.nodeKey ?? nodeKeyOrInput.daemonId);
    const ws = normalizePluginWorkspaceScope(
      nodeKeyOrInput.workspaceScope ?? nodeKeyOrInput.workspaceRoot,
    );
    const pid = nodeKeyOrInput.pluginId.trim();
    const dkey = nodeKeyOrInput.dataKey.trim();
    const pjson = canonicalizeSliceParamsJson(nodeKeyOrInput.paramsJson);
    return `${node}::${ws}::${pid}::${dkey}::${pjson}`;
  }
  const node = normalizePluginNodeScope(nodeKeyOrInput);
  const ws = normalizePluginWorkspaceScope(workspaceScope);
  const pid = (pluginId ?? '').trim();
  const dkey = (dataKey ?? '').trim();
  const pjson = canonicalizeSliceParamsJson(paramsJson);
  return `${node}::${ws}::${pid}::${dkey}::${pjson}`;
}

/**
 * 缓存在 {@link PluginDataSliceCache} 中的单条插件数据切片快照。
 */
export interface CachedPluginDataSliceEntry {
  /** 由 {@link buildPluginDataSliceCacheKey} 生成的五元组隔离缓存键。 */
  readonly key: string;
  /** 归一化后的节点标识。 */
  readonly nodeKey: string;
  /** 归一化后的工作区作用域标识。 */
  readonly workspaceScope: string;
  /** 插件唯一标识。 */
  readonly pluginId: string;
  /** 切片数据键名。 */
  readonly dataKey: string;
  /** 确定性序列化后的参数 JSON。 */
  readonly paramsJson: string;
  /** 服务端下发的协商 ETag。 */
  readonly etag: string;
  /** 切片 JSON 载荷正文。 */
  readonly payloadJson: string;
  /** 最近一次拉取或 `304 notModified` 续期成功的毫秒时间戳。 */
  readonly fetchedAtMs: number;
  /** 软新鲜度窗口毫秒数（`> 0` 且在窗口内命中时可零 RPC 直接复用）。 */
  readonly staleAfterMs: number;
}

// ==============================
// 导出切片缓存与并发去重容器
// ==============================

/**
 * `[Renderer]` 插件切片数据缓存与并发 `inFlight` 请求去重管理器（`design/0078`）。
 */
export class PluginDataSliceCache {
  private readonly entries = new Map<string, CachedPluginDataSliceEntry>();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly maxEntries: number;

  /**
   * 构造切片数据缓存实例。
   *
   * @param maxEntries - LRU 最大保留切片条数（默认 `256`）
   */
  constructor(maxEntries = 256) {
    this.maxEntries = Math.max(16, Math.trunc(maxEntries));
  }

  /** 当前已缓存的切片条目总数。 */
  public get size(): number {
    return this.entries.size;
  }

  /**
   * 按完整隔离键读取切片缓存并刷新 LRU 访问顺序。
   *
   * @param key - 由 {@link buildPluginDataSliceCacheKey} 生成的键
   * @returns 命中条目；未命中时返回 `undefined`
   */
  public get(key: string): CachedPluginDataSliceEntry | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit;
  }

  /**
   * 判断缓存条目在给定时间点是否仍处于 `staleAfterMs` 软新鲜窗口内。
   *
   * @param entry - 待检测的切片缓存条目
   * @param nowMs - 当前毫秒时间戳（默认 `Date.now()`）
   * @returns 处于新鲜窗口内返回 `true`，需发起 `knownEtag` 条件重验时返回 `false`
   */
  public isFresh(entry: CachedPluginDataSliceEntry, nowMs = Date.now()): boolean {
    if (entry.staleAfterMs <= 0) return false;
    return nowMs - entry.fetchedAtMs < entry.staleAfterMs;
  }

  /**
   * 写入或覆盖切片缓存条目，超出容量上限时按 LRU 淘汰最久未访问项。
   *
   * @param entry - 待写入的切片条目
   * @returns 实际存入的只读条目
   */
  public set(entry: CachedPluginDataSliceEntry): CachedPluginDataSliceEntry {
    if (this.entries.has(entry.key)) {
      this.entries.delete(entry.key);
    }
    this.entries.set(entry.key, entry);
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
    return entry;
  }

  /**
   * 在服务端返回 `304 notModified` 时零重传原位续期切片的新鲜度时间戳与 TTL。
   *
   * @param key - 目标切片缓存键
   * @param fetchedAtMs - 续期时间戳（默认 `Date.now()`）
   * @param staleAfterMs - 可选更新后的 `staleAfterMs`（正数时覆盖原值）
   * @returns 续期后的缓存条目；若原条目不存在则返回 `undefined`
   */
  public touchFreshness(
    key: string,
    fetchedAtMs = Date.now(),
    staleAfterMs?: number,
  ): CachedPluginDataSliceEntry | undefined {
    const existing = this.entries.get(key);
    if (!existing) return undefined;
    const updated: CachedPluginDataSliceEntry = {
      ...existing,
      fetchedAtMs,
      staleAfterMs:
        typeof staleAfterMs === 'number' && staleAfterMs > 0
          ? Math.trunc(staleAfterMs)
          : existing.staleAfterMs,
    };
    return this.set(updated);
  }

  /**
   * 检查指定切片键当前是否存在在途请求。
   */
  public hasInFlight(key: string): boolean {
    return this.inFlight.has(key);
  }

  /**
   * 对同一隔离键的并发异步请求执行 `inFlight` Promise 合并去重。
   *
   * @param key - 切片隔离缓存键
   * @param runner - 实际发起 RPC 的异步工厂函数
   * @returns 共享的在途 Promise，结算后自动释放 `inFlight` 槽位
   */
  public getOrRunInFlight<T>(key: string, runner: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(key) as Promise<T> | undefined;
    if (existing) {
      return existing;
    }
    const task: Promise<T> = Promise.resolve()
      .then(runner)
      .finally(() => {
        if (this.inFlight.get(key) === task) {
          this.inFlight.delete(key);
        }
      });
    this.inFlight.set(key, task);
    return task;
  }

  /**
   * 按插件 ID（及可选节点/工作区过滤条件）失效清理匹配的切片缓存。
   *
   * @param pluginId - 目标插件 ID
   * @param filter - 可选限定节点与工作区作用域
   * @returns 实际清除的缓存条数
   */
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
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (entry.pluginId !== cleanPlugin) continue;
      if (expectedNode && entry.nodeKey !== expectedNode) continue;
      if (expectedWs && entry.workspaceScope !== expectedWs) continue;
      this.entries.delete(key);
      removed += 1;
    }
    return removed;
  }

  /**
   * 按工作区作用域（及可选节点标识）批量失效清理切片缓存。
   */
  public invalidateByWorkspace(workspaceScope: string, nodeKey?: string): number {
    const expectedWs = normalizePluginWorkspaceScope(workspaceScope);
    const expectedNode = nodeKey ? normalizePluginNodeScope(nodeKey) : null;
    let removed = 0;
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (entry.workspaceScope !== expectedWs) continue;
      if (expectedNode && entry.nodeKey !== expectedNode) continue;
      this.entries.delete(key);
      removed += 1;
    }
    return removed;
  }

  /**
   * 按设备节点标识失效清理该节点名下的全部切片缓存。
   */
  public invalidateByNode(nodeKey: string): number {
    const expectedNode = normalizePluginNodeScope(nodeKey);
    let removed = 0;
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (entry.nodeKey === expectedNode) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  /** 清空全部已缓存的切片条目与在途跟踪表。 */
  public clear(): void {
    this.entries.clear();
    this.inFlight.clear();
  }
}

/** 全局共享的插件切片数据缓存单例。 */
export const sharedPluginDataSliceCache = new PluginDataSliceCache();

// ==============================
// 私有 JSON 确定性排序辅助
// ==============================

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue);
  }
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = sortJsonValue((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}
