import { describe, expect, it, vi } from 'vitest';
import { startSettingsCurtain } from '@/features/settings/useSettingsCurtain';

function createTransitionHarness() {
  const dataset: DOMStringMap = {};
  let update = () => {};
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => { finish = resolve; });
  const skipTransition = vi.fn(finish);
  const doc = {
    documentElement: { dataset },
    startViewTransition(callback: () => void) {
      update = callback;
      return { ready: Promise.resolve(), finished, skipTransition };
    },
  } as unknown as Document;
  return { doc, dataset, update: () => update(), finish, finished, skipTransition };
}

describe('桌面设置双向魔术帘', () => {
  it.each([
    [true, 'workbench', 'settings'],
    [false, 'settings', 'workbench'],
  ] as const)('先捕获旧页再提交新页：打开=%s', async (opening, from, to) => {
    const h = createTransitionHarness();
    const commit = vi.fn(() => expect(h.dataset.settingsCurtain).toBe(to));
    const dispose = startSettingsCurtain(h.doc, opening, commit);
    expect(h.dataset.settingsCurtain).toBe(from);
    expect(commit).not.toHaveBeenCalled();
    h.update();
    expect(commit).toHaveBeenCalledOnce();
    h.finish();
    await h.finished;
    expect(h.dataset.settingsCurtain).toBeUndefined();
    dispose();
    expect(h.skipTransition).not.toHaveBeenCalled();
  });

  it('精简模式只捕获整页交叉淡化，不单独移动导航', async () => {
    const h = createTransitionHarness();
    const commit = vi.fn();
    startSettingsCurtain(h.doc, true, commit, 'reduced');
    expect(h.dataset.settingsCurtain).toBe('fade');
    h.update();
    expect(commit).toHaveBeenCalledOnce();
    expect(h.dataset.settingsCurtain).toBe('fade');
    h.finish();
    await h.finished;
    expect(h.dataset.settingsCurtain).toBeUndefined();
  });

  it('快速反向时，跳过旧回调且不清除下一次切换的样式', async () => {
    const h = createTransitionHarness();
    const commit = vi.fn();
    const dispose = startSettingsCurtain(h.doc, true, commit);
    dispose();
    expect(h.skipTransition).toHaveBeenCalledOnce();
    h.dataset.settingsCurtain = 'workbench';
    h.update();
    await h.finished;
    expect(commit).not.toHaveBeenCalled();
    expect(h.dataset.settingsCurtain).toBe('workbench');
  });
});
