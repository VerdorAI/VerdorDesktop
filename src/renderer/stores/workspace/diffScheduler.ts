/**
 * `[Renderer]` Git Diff 优先级并发调度器与 LRU 缓存裁剪工具。
 *
 * @remarks
 * 为大批量变更仓库（数十至上百文件）提供三道硬护栏：
 * 1. **并发限流**：同时在飞的 `GetFileDiff` 请求严格受限于 `maxConcurrency`（默认 2）；
 * 2. **目标优先抢占**：用户点选的目标文件或首屏聚焦文件（`priority: 'high'`）直接插队到最前；
 *    若同 `key` 已在队列中排队，提权后原地挪至队头；
 * 3. **滚离取消与 LRU 淘汰**：滑出视口尚未发出的排队项可通过 {@link DiffLoadScheduler.cancel}
 *    静默移除而不打无用 RPC；{@link pruneFileDiffCache} 将缓存总量限制在上限内。
 */

export type DiffLoadPriority = 'high' | 'normal';

/** 单个仓库/全局 Diff 缓存默认 LRU 上限条目数。 */
export const FILE_DIFF_CACHE_MAX_ENTRIES = 60;

/** 默认在飞 `GetFileDiff` 最大并发数。 */
export const DEFAULT_MAX_CONCURRENT_DIFF_LOADS = 2;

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
 * 轻量并发调度队列：支持优先级抢占与排队项取消。
 */
export class DiffLoadScheduler {
  private readonly maxConcurrency: number;
  private activeCount = 0;
  private readonly queue: QueuedDiffTask<unknown>[] = [];
  private readonly queuedByKey = new Map<string, QueuedDiffTask<unknown>>();

  constructor(maxConcurrency = DEFAULT_MAX_CONCURRENT_DIFF_LOADS) {
    this.maxConcurrency = Math.max(1, maxConcurrency);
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
      if (priority === 'high') {
        const firstNormalIdx = this.queue.findIndex((item) => item.priority !== 'high');
        if (firstNormalIdx === -1) {
          this.queue.push(task);
        } else {
          this.queue.splice(firstNormalIdx, 0, task);
        }
      } else {
        this.queue.push(task);
      }
      this.queuedByKey.set(key, task);
      this.pump();
    });
  }

  /** 若指定 `key` 仍在等待队列中，将其提权为 `'high'` 并前移至高优队尾。 */
  public prioritize(key: string): void {
    const task = this.queuedByKey.get(key);
    if (!task || task.priority === 'high') return;
    const idx = this.queue.indexOf(task);
    if (idx < 0) return;
    this.queue.splice(idx, 1);
    task.priority = 'high';
    const firstNormalIdx = this.queue.findIndex((item) => item.priority !== 'high');
    if (firstNormalIdx === -1) {
      this.queue.push(task);
    } else {
      this.queue.splice(firstNormalIdx, 0, task);
    }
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

  /** 清空全部尚未发出的排队任务（用于重置 Store 或切节点）。 */
  public clearQueued(): void {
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

  private pump(): void {
    while (this.activeCount < this.maxConcurrency && this.queue.length > 0) {
      const task = this.queue.shift()!;
      this.queuedByKey.delete(task.key);
      this.activeCount += 1;
      let runPromise: Promise<unknown>;
      try {
        runPromise = Promise.resolve(task.run());
      } catch (err) {
        runPromise = Promise.reject(err);
      }
      runPromise.then(
        (value) => {
          this.activeCount -= 1;
          this.pump();
          task.resolve(value);
        },
        (err) => {
          this.activeCount -= 1;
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
