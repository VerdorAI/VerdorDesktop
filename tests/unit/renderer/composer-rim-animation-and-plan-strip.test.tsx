import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return typeof selector === 'function' ? selector(state) : state;
    };
    Object.assign(useLiveStore, store);
    return useLiveStore;
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useSyncExternalStore: (subscribe, getSnapshot) =>
      hookBridge.current
        ? getSnapshot()
        : actual.useSyncExternalStore(subscribe, getSnapshot, getSnapshot),
    useDeferredValue: <T,>(value: T) =>
      hookBridge.current ? value : actual.useDeferredValue(value),
  };
  for (const key of [
    'useState',
    'useMemo',
    'useCallback',
    'useRef',
    'useEffect',
    'useLayoutEffect',
    'useContext',
  ] as const) {
    Object.assign(wrapped, {
      [key]: (...args: unknown[]) => {
        if (key === 'useLayoutEffect' && hookBridge.current) {
          return hookBridge.current.useEffect(
            args[0] as React.EffectCallback,
            args[1] as React.DependencyList | undefined,
          );
        }
        const dispatcher = (hookBridge.current ?? actual) as unknown as Record<
          string,
          (...a: unknown[]) => unknown
        >;
        return Reflect.apply(dispatcher[key]!, dispatcher, args);
      },
    });
  }
  return { ...wrapped, default: wrapped };
});

import {
  ContextStripPlanPill,
  SessionChatPage,
  type FloatingPlanEntry,
} from '@/features/chat-timeline/index';
import {
  ComposerBar,
  ComposerDockedRim,
  DOCKED_RIM_PRIORITY,
  type ComposerDockedRimConfig,
} from '@/features/composer/index';
import { useUiStore } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

function inspectUnifiedSections(
  config: readonly ComposerDockedRimConfig[],
  motionMode: 'full' | 'reduced' | 'off' = 'full',
) {
  const RimInner = (
    ComposerDockedRim as unknown as {
      type: (p: React.ComponentProps<typeof ComposerDockedRim>) => React.ReactElement | null;
    }
  ).type;
  const outer = mountHookHarness(hookBridge, RimInner, {
    motionMode,
    layer: 'floating-glass',
    config,
  });
  const floatingEl = findElement(
    outer.getTree(),
    (el) => typeof el.type === 'function' && (el.type as { name?: string }).name === 'FloatingRimLayer',
  )!;
  const floatingMount = mountHookHarness(
    hookBridge,
    floatingEl.type as (p: Record<string, unknown>) => React.ReactElement,
    floatingEl.props as Record<string, unknown>,
  );
  const sectionsEl = findElement(
    floatingMount.getTree(),
    (el) => typeof el.type === 'function' && (el.type as { name?: string }).name === 'UnifiedRimSections',
  )!;
  const sectionsTree = (sectionsEl.type as (p: Record<string, unknown>) => React.ReactNode)(
    sectionsEl.props as Record<string, unknown>,
  );
  floatingMount.unmount();
  outer.unmount();
  return { sectionsEl, sectionsTree };
}

const samplePlanEntries: readonly FloatingPlanEntry[] = [
  { id: 's1', content: '定位动画丢失根因', status: 'completed' },
  { id: 's2', content: '修复顶沿 Rim 并发动画', status: 'in_progress' },
  { id: 's3', content: '补充左下角计划胶囊', status: 'pending' },
];

afterEach(() => {
  hookBridge.current = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useUiStore.setState({ popoverOpenCount: 0 });
});

describe('ComposerDockedRim 并发动画修复与输入舱左下角计划胶囊', () => {
  it('多段并发（如计划/队列 + Ask 收起）切换至 Ask 独占展开时复用同一 UnifiedRimSections 与连续 Sheet 节点，绝不销毁重建', () => {
    const planItem: ComposerDockedRimConfig = {
      key: 'docked-plan',
      priority: DOCKED_RIM_PRIORITY.PLAN,
      presentation: 'floating-glass',
      floatingAnchor: 'stack-top',
      compact: true,
      dataSlot: 'docked-plan-rim-shell',
      content: <div>执行计划</div>,
    };
    const askBase: ComposerDockedRimConfig = {
      key: 'ask-turn:tc-42',
      priority: DOCKED_RIM_PRIORITY.ASK_FLOATING,
      presentation: 'floating-glass',
      dataSlot: 'ask-question-rim-dock',
      collapsedDataSlot: 'ask-question-collapsed-bar',
      collapsedContent: <div>有待确认的问题（共 3 题）</div>,
      content: <div>完整交互确认面板</div>,
    };

    // 1. 多段并发（计划 + Ask 收起）：ask 分段已在 UnifiedRimSections 中渲染连续 Sheet 双区
    const concurrent = inspectUnifiedSections([planItem, { ...askBase, collapsed: true }], 'full');
    expect(concurrent.sectionsEl.props.singleMode).toBe(false);
    const concurrentAskMotion = findElement(
      concurrent.sectionsTree,
      (el) => el.props['data-slot'] === 'composer-rim-section-motion' && el.key === 'ask-turn:tc-42',
    );
    expect(concurrentAskMotion).toBeTruthy();
    expect(
      findElement(concurrentAskMotion, (el) => el.props['data-slot'] === 'docked-rim-sheet-expanded')
        ?.props['data-open'],
    ).toBe('false');
    expect(
      findElement(concurrentAskMotion, (el) => el.props['data-slot'] === 'ask-question-collapsed-bar')
        ?.props['data-open'],
    ).toBe('true');

    // 2. 点击「展开回答」进入独占单段态：仍走同一个 UnifiedRimSections + 相同 key，仅翻转 data-open 触发丝绒伸缩
    const expanded = inspectUnifiedSections([planItem, { ...askBase, collapsed: false }], 'full');
    expect(expanded.sectionsEl.props.singleMode).toBe(true);
    const expandedAskMotion = findElement(
      expanded.sectionsTree,
      (el) => el.props['data-slot'] === 'composer-rim-section-motion' && el.key === 'ask-turn:tc-42',
    );
    expect(expandedAskMotion).toBeTruthy();
    expect(
      findElement(expandedAskMotion, (el) => el.props['data-slot'] === 'docked-rim-sheet-expanded')
        ?.props['data-open'],
    ).toBe('true');
    expect(
      findElement(expandedAskMotion, (el) => el.props['data-slot'] === 'ask-question-collapsed-bar')
        ?.props['data-open'],
    ).toBe('false');
  });

  it('单段替换场景（常驻段 → 独占 Ask 弹出 / 收回）通过分段级 motion key 提供弹出与退场动画，并正确响应 reduced / off 档位', () => {
    const askItem: ComposerDockedRimConfig = {
      key: 'ask-turn:tc-pop',
      priority: DOCKED_RIM_PRIORITY.ASK_FLOATING,
      presentation: 'floating-glass',
      content: <div>问答面板</div>,
    };

    const fullMotion = findElement(
      inspectUnifiedSections([askItem], 'full').sectionsTree,
      (el) => el.props['data-slot'] === 'composer-rim-section-motion',
    );
    expect(fullMotion?.key).toBe('ask-turn:tc-pop');
    expect(fullMotion?.props.initial).toEqual({ height: 0, opacity: 0 });
    expect(fullMotion?.props.animate).toMatchObject({ height: 'auto', opacity: 1 });
    expect(fullMotion?.props.exit).toMatchObject({ height: 0, opacity: 0 });

    const reducedMotion = findElement(
      inspectUnifiedSections([askItem], 'reduced').sectionsTree,
      (el) => el.props['data-slot'] === 'composer-rim-section-motion',
    );
    expect(reducedMotion?.props.initial).toEqual({ opacity: 0 });
    expect(reducedMotion?.props.exit).toMatchObject({ opacity: 0 });
    expect(reducedMotion?.props.exit).not.toHaveProperty('height');

    const offMotion = findElement(
      inspectUnifiedSections([askItem], 'off').sectionsTree,
      (el) => el.props['data-slot'] === 'composer-rim-section-motion',
    );
    expect(offMotion?.props.initial).toBe(false);
    expect(offMotion?.props.exit).toEqual({ opacity: 0, transition: { duration: 0 } });
  });

  it('ContextStripPlanPill 正确渲染五态胶囊、向上左对齐 Popover 浮卡与空列表零输出', () => {
    expect(renderToStaticMarkup(<ContextStripPlanPill entries={[]} />)).toBe('');

    const runningHtml = renderToStaticMarkup(
      <ContextStripPlanPill entries={samplePlanEntries} open />,
    );
    expect(runningHtml).toContain('data-slot="context-strip-plan-trigger"');
    expect(runningHtml).toContain('data-slot="context-strip-plan-running-dot"');
    expect(runningHtml).toContain('data-plan-completed="false"');
    expect(runningHtml).toContain('data-plan-open="true"');
    expect(runningHtml).toContain('修复顶沿 Rim 并发动画');
    expect(runningHtml).toContain('1/3');

    const PlanPillInner = (
      ContextStripPlanPill as unknown as {
        type: (p: React.ComponentProps<typeof ContextStripPlanPill>) => React.ReactElement | null;
      }
    ).type;
    const openedMount = mountHookHarness(hookBridge, PlanPillInner, {
      entries: samplePlanEntries,
      open: true,
    });
    try {
      const positioner = findElement(
        openedMount.getTree(),
        (el) => el.props.side === 'top' && el.props.align === 'start',
      );
      expect(positioner).toBeTruthy();
      expect(String(positioner?.props.className)).toContain('z-[var(--z-popover)]');

      const popup = findElement(
        openedMount.getTree(),
        (el) => el.props['data-slot'] === 'context-strip-plan-popover',
      );
      expect(popup).toBeTruthy();
      expect(String(popup?.props.className)).toContain('composer-baseui-popup popover-glass');
      expect(popup?.props.role).toBe('dialog');
    } finally {
      openedMount.unmount();
    }

    const doneHtml = renderToStaticMarkup(
      <ContextStripPlanPill
        entries={[{ id: 'd1', content: '交付五大件概览等待确认发送', status: 'completed' }]}
      />,
    );
    expect(doneHtml).toContain('data-slot="context-strip-plan-all-done-icon"');
    expect(doneHtml).toContain('data-plan-completed="true"');
    expect(doneHtml).toContain('1/1');

    const failedHtml = renderToStaticMarkup(
      <ContextStripPlanPill
        entries={[{ id: 'f1', content: '构建失败步骤', status: 'failed' }]}
      />,
    );
    expect(failedHtml).toContain('data-slot="context-strip-plan-failed-icon"');
    expect(failedHtml).toContain('data-plan-failed="true"');
    expect(failedHtml).toContain('bg-destructive/10');
  });

  it('ContextStripPlanPill 复刻右侧额度胶囊的悬停预览、悬停点击升格锁定、移出防抖关闭与遮挡计数回收', () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout, clearTimeout });

    const PlanPillInner = (
      ContextStripPlanPill as unknown as {
        type: (p: React.ComponentProps<typeof ContextStripPlanPill>) => React.ReactElement | null;
      }
    ).type;

    const mount = mountHookHarness(hookBridge, PlanPillInner, {
      entries: samplePlanEntries,
    });

    try {
      const getRoot = () =>
        findElement(mount.getTree(), (el) => typeof el.props.onOpenChange === 'function')!;
      const getTrigger = () =>
        findElement(mount.getTree(), (el) => el.props['data-slot'] === 'context-strip-plan-trigger')!;
      const getPopup = () =>
        findElement(mount.getTree(), (el) => el.props['data-slot'] === 'context-strip-plan-popover')!;

      expect(getRoot().props.open).toBe(false);
      expect(useUiStore.getState().popoverOpenCount).toBe(0);

      // 1. 悬停 240ms 打开预览浮卡并登记遮挡计数
      (getTrigger().props.onMouseEnter as () => void)();
      vi.advanceTimersByTime(239);
      mount.rerender();
      expect(getRoot().props.open).toBe(false);

      vi.advanceTimersByTime(1);
      mount.rerender();
      expect(getRoot().props.open).toBe(true);
      expect(useUiStore.getState().popoverOpenCount).toBe(1);

      // 2. 离开触发器后 180ms 内移入浮卡不误关闭；再移出浮卡 180ms 后自动关闭并释放遮挡计数
      (getTrigger().props.onMouseLeave as () => void)();
      vi.advanceTimersByTime(100);
      (getPopup().props.onMouseEnter as () => void)();
      vi.advanceTimersByTime(200);
      mount.rerender();
      expect(getRoot().props.open).toBe(true);

      (getPopup().props.onMouseLeave as () => void)();
      vi.advanceTimersByTime(180);
      mount.rerender();
      expect(getRoot().props.open).toBe(false);
      expect(useUiStore.getState().popoverOpenCount).toBe(0);

      // 3. 悬停预览态下点击触发器（trigger-press）升格为点击固定，鼠标移出后不关闭
      (getTrigger().props.onMouseEnter as () => void)();
      vi.advanceTimersByTime(240);
      mount.rerender();
      expect(getRoot().props.open).toBe(true);

      (getRoot().props.onOpenChange as (open: boolean, details?: { reason?: string }) => void)(
        false,
        { reason: 'trigger-press' },
      );
      mount.rerender();
      expect(getRoot().props.open).toBe(true);

      (getTrigger().props.onMouseLeave as () => void)();
      vi.advanceTimersByTime(300);
      mount.rerender();
      expect(getRoot().props.open).toBe(true);

      // 4. 计划被清空时自动复位并归零遮挡计数
      mount.rerender({ entries: [] });
      expect(mount.getTree()).toBeNull();
      expect(useUiStore.getState().popoverOpenCount).toBe(0);
    } finally {
      mount.unmount();
    }
  });

  it('SessionChatPage 将执行计划剥离至输入舱底栏左下角（context-strip-left），不再占用顶沿 Rim 壳体', () => {
    const composerHtml = renderToStaticMarkup(
      <ComposerBar
        mode="chat"
        draftKey="test:plan-left-slot"
        contextStripLeftSlot={<ContextStripPlanPill entries={samplePlanEntries} />}
      />,
    );
    const leftSlotIdx = composerHtml.indexOf('data-slot="context-strip-left"');
    const planTriggerIdx = composerHtml.indexOf('data-slot="context-strip-plan-trigger"');
    expect(leftSlotIdx).toBeGreaterThan(-1);
    expect(planTriggerIdx).toBeGreaterThan(leftSlotIdx);
    expect(composerHtml).not.toContain('data-slot="docked-plan-rim-shell"');
    // 底座带单源间距防回退：不与外层重复叠加 pt-1.5，对话态按是否有底栏区分 pb-2 / pb-4
    expect(composerHtml).toContain('pb-2');
    expect(composerHtml).toMatch(/data-slot="session-context-strip"[^>]*mt-1\.5/);
    expect(composerHtml).not.toMatch(/data-slot="session-context-strip"[^>]*pt-1\.5/);

    const noStripHtml = renderToStaticMarkup(
      <ComposerBar mode="chat" draftKey="test:no-strip" showContextStrip={false} />,
    );
    expect(noStripHtml).toContain('pb-4');

    const pageHtml = renderToStaticMarkup(
      <SessionChatPage sessionId="sess-plan-strip" planEntries={samplePlanEntries} />,
    );
    expect(pageHtml).toContain('data-slot="context-strip-plan-trigger"');
    expect(pageHtml).not.toContain('data-slot="docked-plan-rim-shell"');
    expect(pageHtml).not.toContain('data-slot="docked-plan-rim-bar"');
  });
});
