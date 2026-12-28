/**
 * `[Renderer]` Git Diff 三级优先级并发调度器、低优温和渐进节流与 LRU 缓存裁剪工具。
 *
 * @remarks
 * 为大批量变更仓库（数十至上百文件）与激活查看态渐进异步预热（BUG 0020 / BUG 0127）提供四道硬护栏：
 * 1. **并发限流**：同时在飞的 `GetFileDiff` 请求严格受限于 `maxConcurrency`（默认 2）；
 * 2. **三级优先级抢占**：`high`（用户聚焦/点选）> `normal`（活跃窗口邻近段/局部回调补拉）> `low`（激活态后台渐进补齐）；
 *    低优排队项被用户滚动命中或点击时可原地提权；
 * 3. **低优温和节拍**：`low` 优先级任务仅在当前无 `high`/`normal` 在飞与排队时按单路串行 + 温和间隔（默认 `140ms`）慢慢拉取，
 *    绝不一次性并发打爆后端或抢占交互主通道；
 * 4. **离屏/失活取消与 LRU 淘汰**：滑出视口或离开 Diff 激活查看态时可通过 {@link DiffLoadScheduler.cancel} /
 *    {@link DiffLoadScheduler.cancelLowPriority} 静默取消未发出的排队请求，{@link putWithLruLimit} 将缓存总量限制在上限内。
 */

/** Diff 加载队列三级抢占优先级枚举（`high` > `normal` > `low`）。 */
export type DiffLoadPriority = 'high' | 'normal' | 'low';

/** 单个仓库/全局 Diff 缓存默认 LRU 上限条目数。 */
export const FILE_DIFF_CACHE_MAX_ENTRIES = 60;

/** 默认在飞 `GetFileDiff` 最大并发数。 */
export const DEFAULT_MAX_CONCURRENT_DIFF_LOADS = 2;

/** 默认低优渐进异步加载相邻条目之间的温和节流间隔（ms）。 */
export const DEFAULT_LOW_PRIORITY_PACE_MS = 140;

const PRIORITY_RANK: Readonly<Record<DiffLoadPriority, number>> = {
  high: 0,
  normal: 1,
  low: 2,
};

/**
 * 表示排队中的 Diff 加载任务在发出前被主动取消或抢占淘汰的结构化异常。
 */
export class DiffLoadCancelledError extends Error {
  public readonly cancelled = true;
  constructor() {
    super('DIFF_LOAD_CANCELLED');
    this.name = 'DiffLoadCancelledError';
  }
}

interface QueuedDiffTask<T> {
  readonly key: string;
  priority: DiffLoadPriority;
  readonly run: () => Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason?: unknown) => void;
}

/**
 * 三级优先级并发调度队列：支持高优抢占、低优单路温和渐进节拍与失活批量取消。
 */
export class DiffLoadScheduler {
  private readonly maxConcurrency: number;
  private readonly lowPriorityPaceMs: number;
  private activeCount = 0;
  private lowActiveCount = 0;
  private lowPaceTimer: ReturnType<typeof setTimeout> | null = null;
  private lowCooldownUntil = 0;
  private readonly queue: QueuedDiffTask<unknown>[] = [];
  private readonly queuedByKey = new Map<string, QueuedDiffTask<unknown>>();

  constructor(
    maxConcurrency = DEFAULT_MAX_CONCURRENT_DIFF_LOADS,
    lowPriorityPaceMs = DEFAULT_LOW_PRIORITY_PACE_MS,
  ) {
    this.maxConcurrency = Math.max(1, maxConcurrency);
    this.lowPriorityPaceMs = Math.max(0, lowPriorityPaceMs);
  }

  /** 将 `run` 按优先级加入调度队列，返回其最终执行结果的 Promise。 */
  public schedule<T>(
    key: string,
    run: () => Promise<T>,
    priority: DiffLoadPriority = 'normal',
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const task: QueuedDiffTask<unknown> = {
        key,
        priority,
        run: run as () => Promise<unknown>,
        resolve: resolve as (value: unknown) => void,
        reject,
      };
      this.insertByPriority(task);
      this.queuedByKey.set(key, task);
      this.pump();
    });
  }

  /** 若指定 `key` 仍在等待队列中且目标优先级更高，将其原地提权并前移至对应优先级队列尾部。 */
  public prioritize(key: string, targetPriority: DiffLoadPriority = 'high'): void {
    const task = this.queuedByKey.get(key);
    if (!task) return;
    if (PRIORITY_RANK[targetPriority] >= PRIORITY_RANK[task.priority]) return;
    const idx = this.queue.indexOf(task);
    if (idx < 0) return;
    this.queue.splice(idx, 1);
    task.priority = targetPriority;
    this.insertByPriority(task);
    this.pump();
  }

  /** 取消仍在等待队列中尚未发出的任务，返回是否成功取消。 */
  public cancel(key: string): boolean {
    const task = this.queuedByKey.get(key);
    if (!task) return false;
    const idx = this.queue.indexOf(task);
    if (idx >= 0) {
      this.queue.splice(idx, 1);
    }
    this.queuedByKey.delete(key);
    task.reject(new DiffLoadCancelledError());
    return true;
  }

  /**
   * 仅取消全部尚未发出的 `'low'` 低优渐进预热任务（保留 `'high'` 与 `'normal'` 任务）。
   * 用于用户离开 Diff 激活查看态、收起面板或窗口隐藏时即刻止住后台渐进加载。
   */
  public cancelLowPriority(onCancel?: (key: string) => void): number {
    this.clearLowPaceTimer();
    let cancelled = 0;
    for (let i = this.queue.length - 1; i >= 0; i -= 1) {
      const task = this.queue[i]!;
      if (task.priority !== 'low') continue;
      this.queue.splice(i, 1);
      this.queuedByKey.delete(task.key);
      onCancel?.(task.key);
      task.reject(new DiffLoadCancelledError());
      cancelled += 1;
    }
    return cancelled;
  }

  /** 清空全部尚未发出的排队任务（用于重置 Store 或切节点）。 */
  public clearQueued(): void {
    this.clearLowPaceTimer();
    this.lowCooldownUntil = 0;
    while (this.queue.length > 0) {
      const task = this.queue.shift()!;
      this.queuedByKey.delete(task.key);
      task.reject(new DiffLoadCancelledError());
    }
  }

  /** 返回当前在飞与排队统计（供测试验证并发护栏）。 */
  public stats(): { readonly active: number; readonly queued: number } {
    return { active: this.activeCount, queued: this.queue.length };
  }

  /** 返回当前处于等待中的 `'low'` 低优渐进预热任务数（供测试验证低优节流与失活取消）。 */
  public lowQueuedCount(): number {
    let lowQueued = 0;
    for (const item of this.queue) {
      if (item.priority === 'low') lowQueued += 1;
    }
    return lowQueued;
  }

  private insertByPriority(task: QueuedDiffTask<unknown>): void {
    const rank = PRIORITY_RANK[task.priority];
    const insertIdx = this.queue.findIndex((item) => PRIORITY_RANK[item.priority] > rank);
    if (insertIdx === -1) {
      this.queue.push(task);
    } else {
      this.queue.splice(insertIdx, 0, task);
    }
  }

  private clearLowPaceTimer(): void {
    if (this.lowPaceTimer !== null) {
      clearTimeout(this.lowPaceTimer);
      this.lowPaceTimer = null;
    }
  }

  private pump(): void {
    while (this.activeCount < this.maxConcurrency && this.queue.length > 0) {
      const next = this.queue[0]!;
      if (next.priority === 'low') {
        // 低优渐进预热严格单路串行、绝不与高/普通任务争抢，且遵守温和节拍冷却窗口。
        if (this.activeCount > 0 || this.lowActiveCount > 0) {
          return;
        }
        const now = Date.now();
        const waitMs = this.lowCooldownUntil - now;
        if (waitMs > 0 && this.lowPriorityPaceMs > 0) {
          if (this.lowPaceTimer === null) {
            this.lowPaceTimer = setTimeout(() => {
              this.lowPaceTimer = null;
              this.pump();
            }, waitMs);
          }
          return;
        }
        this.clearLowPaceTimer();
      }

      const task = this.queue.shift()!;
      this.queuedByKey.delete(task.key);
      const isLow = task.priority === 'low';
      this.activeCount += 1;
      if (isLow) {
        this.lowActiveCount += 1;
      }

      let runPromise: Promise<unknown>;
      try {
        runPromise = Promise.resolve(task.run());
      } catch (err) {
        runPromise = Promise.reject(err);
      }
      runPromise.then(
        (value) => {
          this.activeCount -= 1;
          if (isLow) {
            this.lowActiveCount -= 1;
            if (this.lowPriorityPaceMs > 0) {
              this.lowCooldownUntil = Date.now() + this.lowPriorityPaceMs;
            }
          }
          this.pump();
          task.resolve(value);
        },
        (err) => {
          this.activeCount -= 1;
          if (isLow) {
            this.lowActiveCount -= 1;
            if (this.lowPriorityPaceMs > 0) {
              this.lowCooldownUntil = Date.now() + this.lowPriorityPaceMs;
            }
          }
          this.pump();
          task.reject(err);
        },
      );
    }
  }
}

/**
 * 写入新 Diff 条目并按插入/最近访问顺序执行 LRU 上限淘汰。
 *
 * @remarks
 * 利用 JS `Record` 键插入顺序：每次更新/命中都将 `targetKey` 移至末尾，
 * 当总数超出 `maxEntries` 时从最旧键开始剔除。
 */
export function putWithLruLimit<T>(
  cache: Readonly<Record<string, T>>,
  targetKey: string,
  value: T,
  maxEntries = FILE_DIFF_CACHE_MAX_ENTRIES,
): Record<string, T> {
  const next: Record<string, T> = {};
  const keys = Object.keys(cache);
  for (const key of keys) {
    if (key !== targetKey) {
      next[key] = cache[key]!;
    }
  }
  next[targetKey] = value;

  const limit = Math.max(1, maxEntries);
  const nextKeys = Object.keys(next);
  if (nextKeys.length > limit) {
    const excess = nextKeys.length - limit;
    for (let i = 0; i < excess; i++) {
      delete next[nextKeys[i]!];
    }
  }
  return next;
}
