type Entry<T> = { root: string; path: string; value: T };
type Job = { root: string; path: string; start: () => void; cancel: () => void; refresh: () => void };

/** 已发出的 IPC 不支持中止：保留并发槽直到返回，但失效后不再回填。 */
export class DiffContentsQueue<T extends object> {
  private readonly cache = new Map<string, Entry<T>>();
  private readonly pending = new Set<Job>();
  private readonly running = new Set<Job>();

  private drain() {
    for (const job of this.pending) {
      if (this.running.size >= 3) break;
      this.pending.delete(job);
      this.running.add(job);
      job.start();
    }
  }

  invalidate(root?: string, paths?: readonly string[]) {
    const matches = (item: Pick<Job, 'root' | 'path'>) =>
      (!root || root === item.root) && (!paths?.length || paths.includes(item.path));
    for (const [key, item] of this.cache) if (matches(item)) this.cache.delete(key);
    for (const job of this.running) if (matches(job)) root ? job.refresh() : job.cancel();
    if (!root) for (const job of this.pending) job.cancel();
  }

  load(key: string, root: string, path: string, fetch: () => Promise<T | null>, signal?: AbortSignal): Promise<T | null> {
    if (signal?.aborted) return Promise.resolve(null);
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return Promise.resolve(hit.value);
    }
    return new Promise((resolve, reject) => {
      let stale = false;
      let refresh = false;
      const cancel = () => {
        stale = true;
        this.pending.delete(job);
        signal?.removeEventListener('abort', cancel);
        resolve(null);
      };
      const job: Job = {
        root, path, cancel,
        refresh: () => { refresh = true; },
        start: async () => {
          refresh = false;
          try {
            const value = await fetch();
            if (refresh) return;
            if (!stale && value) {
              this.cache.delete(key);
              this.cache.set(key, { root, path, value });
              if (this.cache.size > 24) this.cache.delete(this.cache.keys().next().value!);
            }
            if (!stale) resolve(value);
          } catch (error) {
            if (!stale && !refresh) reject(error);
          } finally {
            if (refresh && !stale) this.pending.add(job);
            else signal?.removeEventListener('abort', cancel);
            this.running.delete(job);
            this.drain();
          }
        },
      };
      signal?.addEventListener('abort', cancel, { once: true });
      this.pending.add(job);
      this.drain();
    });
  }
}
