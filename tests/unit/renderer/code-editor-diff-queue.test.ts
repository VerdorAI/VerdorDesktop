import { describe, expect, it, vi } from 'vitest';
import { DiffContentsQueue } from '@/stores/diffContentsQueue';

describe('双栏全文队列', () => {
  it('200 个请求最多同时执行三个，离屏排队项不再发出', async () => {
    const queue = new DiffContentsQueue<{ id: number }>();
    let active = 0;
    let peak = 0;
    let calls = 0;
    const controllers = Array.from({ length: 200 }, () => new AbortController());
    const requests = controllers.map(({ signal }, id) => queue.load(String(id), 'root', String(id), async () => {
      calls++;
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return { id };
    }, signal));
    controllers.slice(10).forEach(c => c.abort());
    const results = await Promise.all(requests);
    expect(peak).toBe(3);
    expect(calls).toBe(10);
    expect(results.filter(Boolean)).toHaveLength(10);
  });

  it('缓存只保留最近使用的 24 项，失效时不能回填旧响应', async () => {
    const queue = new DiffContentsQueue<{ version: number }>();
    const fetch = vi.fn(async () => ({ version: fetchCount++ }));
    let fetchCount = 0;
    const load = (key: string) => queue.load(key, 'root', key, fetch);
    for (let i = 0; i < 24; i++) await load(String(i));
    await load('0');
    await load('24');
    expect(await load('0')).toEqual({ version: 0 });
    expect(await load('1')).toEqual({ version: 25 });
    const pending = load('new');
    queue.invalidate('root', ['new']);
    expect(await pending).toEqual({ version: 27 });
    expect(await load('new')).toEqual({ version: 27 });
    expect(fetch).toHaveBeenCalledTimes(28);
  });
});
