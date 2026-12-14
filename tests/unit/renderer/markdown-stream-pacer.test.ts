import { describe, expect, it } from 'vitest';
import { createStreamPacer } from '@/components/markdown/streamPacer';

function createFakeRafDriver() {
  let nextId = 1;
  const queue = new Map<number, (ts: number) => void>();
  let now = 0;

  return {
    scheduleFrame(cb: (ts: number) => void): number {
      const id = nextId++;
      queue.set(id, cb);
      return id;
    },
    cancelFrame(id: number): void {
      queue.delete(id);
    },
    pendingCount(): number {
      return queue.size;
    },
    stepFrame(dt = 16): void {
      now += dt;
      const entries = Array.from(queue.entries());
      queue.clear();
      for (const [, cb] of entries) {
        cb(now);
      }
    },
  };
}

describe('自适应视觉流速缓冲器（StreamPacer）', () => {
  it('平滑推进普通流式增量，且 200/600 字突发块在 <= 19 帧（≈ 320ms）内 100% 追平归零', () => {
    for (const repeatCount of [50, 150]) {
      const driver = createFakeRafDriver();
      const updates: string[] = [];
      const pacer = createStreamPacer({
        onUpdate: (text) => updates.push(text),
        scheduleFrame: driver.scheduleFrame,
        cancelFrame: driver.cancelFrame,
      });

      const burst = '幽篁墨影'.repeat(repeatCount); // 200 字 / 600 字突发块
      pacer.setTarget(burst);
      expect(driver.pendingCount()).toBe(1);

      let frames = 0;
      while (driver.pendingCount() > 0 && frames < 25) {
        driver.stepFrame();
        frames += 1;
      }
      expect(frames).toBeLessThanOrEqual(19);
      expect(pacer.getDisplayed()).toBe(burst);
      expect(pacer.getBacklogLength()).toBe(0);
      expect(updates.at(-1)).toBe(burst);
      pacer.dispose();
    }
  });

  it('支持 initialDisplayed 从已有展示文本无缝续接，防止切换流式模式时倒放', () => {
    const driver = createFakeRafDriver();
    const updates: string[] = [];
    const initial = '已经输出完毕的前半段正文';
    const pacer = createStreamPacer({
      initialDisplayed: initial,
      onUpdate: (text) => updates.push(text),
      scheduleFrame: driver.scheduleFrame,
      cancelFrame: driver.cancelFrame,
    });

    pacer.setTarget(`${initial}，继续追加后半段`);
    driver.stepFrame();
    expect(pacer.getDisplayed().startsWith(initial)).toBe(true);
    expect(pacer.getDisplayed().length).toBeGreaterThan(initial.length);
    pacer.flush();
    expect(updates.every((item) => item.length >= initial.length)).toBe(true);
    pacer.dispose();
  });

  it('遇到未闭合 {{ref: 片段时暂留释放，待闭合或 flush 时整块输出', () => {
    const driver = createFakeRafDriver();
    const pacer = createStreamPacer({
      onUpdate: () => {},
      scheduleFrame: driver.scheduleFrame,
      cancelFrame: driver.cancelFrame,
    });

    pacer.setTarget('查看文件 {{ref:file:src/a');
    for (let i = 0; i < 10; i += 1) {
      driver.stepFrame();
    }
    expect(pacer.getDisplayed()).toBe('查看文件 ');

    // 闭合后继续释放整块引用标记
    pacer.setTarget('查看文件 {{ref:file:src/a.ts|a.ts}} 完成');
    for (let i = 0; i < 25; i += 1) {
      driver.stepFrame();
    }
    expect(pacer.getDisplayed()).toBe('查看文件 {{ref:file:src/a.ts|a.ts}} 完成');
    pacer.dispose();
  });

  it('窗口不可见时暂停不触发帧回调，恢复后继续；非前缀重置与 dispose 均安全无泄漏', () => {
    const driver = createFakeRafDriver();
    const pacer = createStreamPacer({
      onUpdate: () => {},
      scheduleFrame: driver.scheduleFrame,
      cancelFrame: driver.cancelFrame,
    });

    pacer.setTarget('第一段流式测试内容');
    pacer.setPaused(true);
    expect(driver.pendingCount()).toBe(0);
    driver.stepFrame();
    expect(pacer.getDisplayed()).toBe('');

    pacer.setPaused(false);
    expect(driver.pendingCount()).toBe(1);
    driver.stepFrame();
    expect(pacer.getDisplayed().length).toBeGreaterThan(0);

    // 非前缀快照重置无缝对齐，不倒带
    pacer.setTarget('全新的会话快照');
    expect(pacer.getDisplayed()).toBe('全新的会话快照');

    pacer.dispose();
    pacer.setTarget('销毁后不应再调度');
    expect(driver.pendingCount()).toBe(0);
  });

  it('0105 · 原生高刷模式在 120Hz（8.3ms/帧）逐帧平滑推进，均衡节能模式隔帧节流在 ~60Hz', () => {
    const burst = '幽篁清影'.repeat(25); // 100 字

    // 1. 原生高刷（nativeFrameRate: true）：8.3ms 每帧均推进
    const nativeDriver = createFakeRafDriver();
    const nativeUpdates: string[] = [];
    const nativePacer = createStreamPacer({
      nativeFrameRate: true,
      onUpdate: (text) => nativeUpdates.push(text),
      scheduleFrame: nativeDriver.scheduleFrame,
      cancelFrame: nativeDriver.cancelFrame,
    });
    nativePacer.setTarget(burst);
    for (let i = 0; i < 6; i += 1) nativeDriver.stepFrame(8.3);
    expect(nativeUpdates.length).toBe(6);
    nativePacer.dispose();

    // 2. 均衡节能（nativeFrameRate: false）：8.3ms 帧合并为 ~60Hz（6 帧中仅提交约 3 次）
    const balancedDriver = createFakeRafDriver();
    const balancedUpdates: string[] = [];
    const balancedPacer = createStreamPacer({
      nativeFrameRate: false,
      onUpdate: (text) => balancedUpdates.push(text),
      scheduleFrame: balancedDriver.scheduleFrame,
      cancelFrame: balancedDriver.cancelFrame,
    });
    balancedPacer.setTarget(burst);
    for (let i = 0; i < 6; i += 1) balancedDriver.stepFrame(8.3);
    expect(balancedUpdates.length).toBeLessThanOrEqual(3);
    expect(balancedUpdates.length).toBeGreaterThanOrEqual(2);
    balancedPacer.dispose();
  });
});
