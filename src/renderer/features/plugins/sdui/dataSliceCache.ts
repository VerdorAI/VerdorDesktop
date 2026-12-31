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
 * 构造插件视图与切片共用的工作区隔离键（`design/0102`）。
 *
 * @remarks
 * 欢迎态草稿多仓（`!sessionId && repoIds.length > 0`）统一使用
 * `draft:${repoIds.join(',')}::${normalizePluginWorkspaceScope(workspaceRoot)}` 隔离，
 * 杜绝草稿多仓与单仓会话缓存互相覆盖污染。
 */
export function buildPluginWorkspaceScope(
  workspaceRoot?: string | null,
  sessionId?: string | null,
  repoIds?: readonly string[] | null,
): string {
  const baseScope = normalizePluginWorkspaceScope(workspaceRoot);
  if ((sessionId ?? '').trim()) {
    return baseScope;
  }
  const cleanRepoIds = Array.isArray(repoIds)
    ? repoIds.map((id) => id.trim()).filter(Boolean)
    : [];
  if (cleanRepoIds.length === 0) {
    return baseScope;
  }
  return `draft:${cleanRepoIds.join(',')}::${baseScope}`;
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
 * 以对象形式构造插件切片数据缓存键 `${nodeKey}::${workspaceScope}::${pluginId}::${dataKey}::${paramsJson}`。
 */
export function buildPluginDataSliceCacheKey(input: BuildPluginDataSliceCacheKeyInput): string;
/**
 * 以位置参数形式构造插件切片数据缓存键 `${nodeKey}::${workspaceScope}::${pluginId}::${dataKey}::${paramsJson}`。
 */
export function buildPluginDataSliceCacheKey(
  nodeKey: string,
  workspaceScope: string,
  pluginId: string,
  dataKey: string,
  paramsJson?: string,
): string;
/** 构造插件切片数据隔离缓存键的实现体。 */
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
  private readonly inFlight = new Map<string, { readonly epoch: number; readonly promise: Promise<unknown> }>();
  private readonly listeners = new Map<string, Set<(entry: CachedPluginDataSliceEntry) => void>>();
  private readonly scopeEpochs = new Map<string, number>();
  private readonly keyEpochs = new Map<string, number>();
  private globalEpoch = 0;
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
   * 读取指定 `(nodeKey, workspaceScope, pluginId[, key])` 的当前失效代次，用于阻断失效前的在途旧响应回写。
   */
  public getInvalidationEpoch(
    nodeKey: string,
    workspaceScope: string,
    pluginId: string,
    key?: string,
  ): number {
    const n = normalizePluginNodeScope(nodeKey);
    const ws = normalizePluginWorkspaceScope(workspaceScope);
    const p = pluginId.trim();
    return (
      this.globalEpoch +
      (this.scopeEpochs.get(`node::${n}`) ?? 0) +
      (this.scopeEpochs.get(`ws::${ws}`) ?? 0) +
      (this.scopeEpochs.get(`ws::${n}::${ws}`) ?? 0) +
      (this.scopeEpochs.get(`plugin::${p}`) ?? 0) +
      (this.scopeEpochs.get(`plugin::${n}::${p}`) ?? 0) +
      (this.scopeEpochs.get(`plugin::${n}::${ws}::${p}`) ?? 0) +
      (key ? (this.keyEpochs.get(key) ?? 0) : 0)
    );
  }

  /**
   * 订阅指定缓存键的更新事件（支持双栏同切片共享轮询结果，零双倍请求）。
   */
  public subscribe(
    key: string,
    listener: (entry: CachedPluginDataSliceEntry) => void,
  ): () => void {
    let bucket = this.listeners.get(key);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(key, bucket);
    }
    bucket.add(listener);
    return () => {
      const cur = this.listeners.get(key);
      if (!cur) return;
      cur.delete(listener);
      if (cur.size === 0) {
        this.listeners.delete(key);
      }
    };
  }

  private notifyListeners(entry: CachedPluginDataSliceEntry): void {
    const bucket = this.listeners.get(entry.key);
    if (!bucket || bucket.size === 0) return;
    for (const listener of Array.from(bucket)) {
      try {
        listener(entry);
      } catch {
        // 隔离单个监听者异常，不影响其余共享订阅者
      }
    }
  }

  private bumpScopeEpoch(scopeKey: string): void {
    this.scopeEpochs.set(scopeKey, (this.scopeEpochs.get(scopeKey) ?? 0) + 1);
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
   * 若传入 `expectedEpoch` 且已落后于当前失效代次，则丢弃过期写回，防止旧在途请求覆盖新刷新状态。
   *
   * @param entry - 待写入的切片条目
   * @param expectedEpoch - 可选发起请求时的失效代次
   * @returns 实际存入的只读条目；若因代次过期被拒绝则返回 `undefined`
   */
  public set(
    entry: CachedPluginDataSliceEntry,
    expectedEpoch?: number,
  ): CachedPluginDataSliceEntry | undefined {
    if (
      expectedEpoch !== undefined &&
      this.getInvalidationEpoch(entry.nodeKey, entry.workspaceScope, entry.pluginId, entry.key) !==
        expectedEpoch
    ) {
      return undefined;
    }
    if (this.entries.has(entry.key)) {
      this.entries.delete(entry.key);
    }
    this.entries.set(entry.key, entry);
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
    this.notifyListeners(entry);
    return entry;
  }

  /**
   * 在服务端返回 `304 notModified` 时零重传原位续期切片的新鲜度时间戳与 TTL。
   *
   * @param key - 目标切片缓存键
   * @param fetchedAtMs - 续期时间戳（默认 `Date.now()`）
   * @param staleAfterMs - 可选更新后的 `staleAfterMs`（正数时覆盖原值）
   * @param expectedEpoch - 可选发起请求时的失效代次
   * @returns 续期后的缓存条目；若原条目不存在或代次过期则返回 `undefined`
   */
  public touchFreshness(
    key: string,
    fetchedAtMs = Date.now(),
    staleAfterMs?: number,
    expectedEpoch?: number,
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
    return this.set(updated, expectedEpoch);
  }

  /**
   * 检查指定切片键当前是否存在在途请求。
   */
  public hasInFlight(key: string): boolean {
    return this.inFlight.has(key);
  }

  /**
   * 对同一隔离键及同一有效代次的并发异步请求执行 `inFlight` Promise 合并去重；
   * 失效后新代次请求绝不复用旧代次 Promise。
   *
   * @param key - 切片隔离缓存键
   * @param runner - 实际发起 RPC 的异步工厂函数
   * @param epoch - 可选有效失效代次（缺省 `0`）
   * @returns 共享的在途 Promise，结算后自动释放 `inFlight` 槽位
   */
  public getOrRunInFlight<T>(key: string, runner: () => Promise<T>, epoch = 0): Promise<T> {
    const existing = this.inFlight.get(key);
    if (existing && existing.epoch === epoch) {
      return existing.promise as Promise<T>;
    }
    const task: Promise<T> = Promise.resolve()
      .then(runner)
      .finally(() => {
        const cur = this.inFlight.get(key);
        if (cur && cur.promise === task) {
          this.inFlight.delete(key);
        }
      });
    this.inFlight.set(key, { epoch, promise: task });
    return task;
  }

  /**
   * 按插件 ID（及可选节点/工作区过滤条件）失效清理匹配的切片缓存并递增失效代次。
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
    if (expectedNode && expectedWs !== null) {
      this.bumpScopeEpoch(`plugin::${expectedNode}::${expectedWs}::${cleanPlugin}`);
    } else if (expectedNode) {
      this.bumpScopeEpoch(`plugin::${expectedNode}::${cleanPlugin}`);
    } else {
      this.bumpScopeEpoch(`plugin::${cleanPlugin}`);
    }
    let removed = 0;
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (entry.pluginId !== cleanPlugin) continue;
      if (expectedNode && entry.nodeKey !== expectedNode) continue;
      if (expectedWs && entry.workspaceScope !== expectedWs) continue;
      this.entries.delete(key);
      removed += 1;
    }
    for (const key of Array.from(this.inFlight.keys())) {
      const parts = key.split('::');
      if (parts.length < 3 || parts[2] !== cleanPlugin) continue;
      if (expectedNode && parts[0] !== expectedNode) continue;
      if (expectedWs && parts[1] !== expectedWs) continue;
      this.inFlight.delete(key);
    }
    return removed;
  }

  /**
   * 精准失效单个切片键（删除缓存条目、隔离既有 `inFlight` 并递增该键失效代次）。
   */
  public invalidateKey(key: string): boolean {
    if (!key) return false;
    this.keyEpochs.set(key, (this.keyEpochs.get(key) ?? 0) + 1);
    const removed = this.entries.delete(key);
    this.inFlight.delete(key);
    return removed;
  }

  /**
   * 仅返回指定插件当前存在活跃挂载订阅者（`listeners.size > 0`）的切片条目，
   * 避免回焦/回合结束重验风暴误刷已关闭历史详情或未挂载切片。
   */
  public listSubscribedByPlugin(
    pluginId: string,
    filter?: { readonly nodeKey?: string; readonly workspaceScope?: string },
  ): CachedPluginDataSliceEntry[] {
    const cleanPlugin = pluginId.trim();
    if (!cleanPlugin) return [];
    const expectedNode = filter?.nodeKey ? normalizePluginNodeScope(filter.nodeKey) : null;
    const expectedWs =
      filter?.workspaceScope !== undefined
        ? normalizePluginWorkspaceScope(filter.workspaceScope)
        : null;
    const out: CachedPluginDataSliceEntry[] = [];
    for (const [key, subs] of this.listeners.entries()) {
      if (subs.size === 0) continue;
      const entry = this.entries.get(key);
      if (!entry || entry.pluginId !== cleanPlugin) continue;
      if (expectedNode && entry.nodeKey !== expectedNode) continue;
      if (expectedWs && entry.workspaceScope !== expectedWs) continue;
      out.push(entry);
    }
    return out;
  }

  /** 返回指定插件（及可选节点/工作区）当前已缓存的全部切片条目快照。 */
  public listByPlugin(
    pluginId: string,
    filter?: { readonly nodeKey?: string; readonly workspaceScope?: string },
  ): CachedPluginDataSliceEntry[] {
    const cleanPlugin = pluginId.trim();
    if (!cleanPlugin) return [];
    const expectedNode = filter?.nodeKey ? normalizePluginNodeScope(filter.nodeKey) : null;
    const expectedWs =
      filter?.workspaceScope !== undefined
        ? normalizePluginWorkspaceScope(filter.workspaceScope)
        : null;
    const out: CachedPluginDataSliceEntry[] = [];
    for (const entry of this.entries.values()) {
      if (entry.pluginId !== cleanPlugin) continue;
      if (expectedNode && entry.nodeKey !== expectedNode) continue;
      if (expectedWs && entry.workspaceScope !== expectedWs) continue;
      out.push(entry);
    }
    return out;
  }

  /**
   * 按工作区作用域（及可选节点标识）批量失效清理切片缓存并递增失效代次。
   */
  public invalidateByWorkspace(workspaceScope: string, nodeKey?: string): number {
    const expectedWs = normalizePluginWorkspaceScope(workspaceScope);
    const expectedNode = nodeKey ? normalizePluginNodeScope(nodeKey) : null;
    if (expectedNode) {
      this.bumpScopeEpoch(`ws::${expectedNode}::${expectedWs}`);
    } else {
      this.bumpScopeEpoch(`ws::${expectedWs}`);
    }
    let removed = 0;
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (entry.workspaceScope !== expectedWs) continue;
      if (expectedNode && entry.nodeKey !== expectedNode) continue;
      this.entries.delete(key);
      removed += 1;
    }
    for (const key of Array.from(this.inFlight.keys())) {
      const parts = key.split('::');
      if (parts.length < 2 || parts[1] !== expectedWs) continue;
      if (expectedNode && parts[0] !== expectedNode) continue;
      this.inFlight.delete(key);
    }
    return removed;
  }

  /**
   * 按设备节点标识失效清理该节点名下的全部切片缓存并递增失效代次。
   */
  public invalidateByNode(nodeKey: string): number {
    const expectedNode = normalizePluginNodeScope(nodeKey);
    this.bumpScopeEpoch(`node::${expectedNode}`);
    let removed = 0;
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (entry.nodeKey === expectedNode) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    for (const key of Array.from(this.inFlight.keys())) {
      if (key.startsWith(`${expectedNode}::`)) {
        this.inFlight.delete(key);
      }
    }
    return removed;
  }

  /** 清空全部已缓存的切片条目与在途跟踪表，并递增全局失效代次。 */
  public clear(): void {
    this.globalEpoch += 1;
    this.keyEpochs.clear();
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
