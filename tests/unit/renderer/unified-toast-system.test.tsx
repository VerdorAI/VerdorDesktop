// @vitest-environment node
/**
 * `design/0099` / `plan/0104`：全局统一 Toast 通知体系（素笺叠笺 · `L-Above`）契约单测。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrap = <K extends keyof HookDispatcher>(k: K) =>
    ((...a: unknown[]) =>
      hookBridge.current
        ? (hookBridge.current[k] as (...x: unknown[]) => unknown)(...a)
        : (actual[k] as (...x: unknown[]) => unknown)(...a)) as (typeof actual)[K];
  const wrapped: typeof actual = {
    ...actual,
    useState: wrap('useState'),
    useMemo: wrap('useMemo'),
    useCallback: wrap('useCallback'),
    useRef: wrap('useRef'),
    useEffect: wrap('useEffect'),
    useLayoutEffect: ((...a: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current
        ? hookBridge.current.useEffect(...a)
        : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: wrap('useContext'),
    useSyncExternalStore: ((
      subscribe: () => () => void,
      getSnapshot: () => unknown,
      getServerSnapshot?: () => unknown,
    ) =>
      hookBridge.current
        ? getSnapshot()
        : actual.useSyncExternalStore(
            subscribe,
            getSnapshot,
            getServerSnapshot,
          )) as typeof actual.useSyncExternalStore,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((init?: unknown) => {
    if (typeof init !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(init as never);
    return Object.assign(
      (sel?: (s: unknown) => unknown) => (sel ? sel(store.getState()) : store.getState()),
      store,
    );
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import {
  DEFAULT_TOAST_DURATION_MS,
  MAX_VISIBLE_TOASTS,
  ToastViewport,
  resolveToastPresentation,
} from '@/components/common/ToastViewport';
import { computeToastViewportPlacement } from '@/components/common/toastPlacement';
import { OUTSIDE_COLLAPSE_EXEMPT_SELECTORS } from '@/features/right-side/rightSideHelpers';
import {
  acquireOverlayPortalHost,
  disposeElectronOverlayPortalForTests,
  getOverlayPortalActiveOwnerId,
  releaseOverlayPortalHost,
  subscribeOverlayPortalOwner,
} from '@/lib/electronOverlayPortal';
import { MotionFeatureBoundary } from '@/lib/motion';
import { setRuntimeProfileForTests } from '@/platform/runtime';
import {
  MAX_TOAST_QUEUE_LENGTH,
  resolveDefaultToastDurationMs,
  useUiStore,
} from '@/stores/ui.store';

function renderViewportHtml(props: React.ComponentProps<typeof ToastViewport> = {}): string {
  return renderToStaticMarkup(
    <MotionFeatureBoundary>
      <ToastViewport {...props} />
    </MotionFeatureBoundary>,
  );
}

describe('design/0099 · 统一 Toast 状态库、几何定位与素笺叠笺渲染契约', () => {
  beforeEach(() => {
    hookBridge.current = null;
    useUiStore.getState().reset();
    setRuntimeProfileForTests(null);
    disposeElectronOverlayPortalForTests();
  });

  afterEach(() => {
    hookBridge.current = null;
    useUiStore.getState().reset();
    setRuntimeProfileForTests(null);
    disposeElectronOverlayPortalForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('Store 支持位置式与对象式 pushToast、对齐 design/0099 5 级时长与队列上限 10', () => {
    expect(DEFAULT_TOAST_DURATION_MS).toBe(3600);
    expect(resolveDefaultToastDurationMs('info')).toBe(3600);
    expect(resolveDefaultToastDurationMs('success')).toBe(3600);
    expect(resolveDefaultToastDurationMs('warning')).toBe(4800);
    expect(resolveDefaultToastDurationMs('error')).toBe(6000);
    expect(resolveDefaultToastDurationMs('loading')).toBe(0);
    expect(resolveDefaultToastDurationMs('info', true)).toBe(6500);
    expect(resolveDefaultToastDurationMs('loading', true)).toBe(0);

    const store = useUiStore.getState();
    store.pushToast('旧签名位置式提示', 'success');
    expect(useUiStore.getState().toasts.at(-1)).toMatchObject({
      message: '旧签名位置式提示',
      level: 'success',
      durationMs: 3600,
      repeatCount: 1,
    });

    for (let i = 0; i < 12; i += 1) {
      store.pushToast({ message: `第 ${i + 1} 条通知`, level: 'info' });
    }
    const queue = useUiStore.getState().toasts;
    expect(queue).toHaveLength(MAX_TOAST_QUEUE_LENGTH);
    expect(queue.at(-1)?.message).toBe('第 12 条通知');

    // 不存在的 ID 不产生新数组引用
    const beforeRef = useUiStore.getState().toasts;
    store.dismissToast('non-existent-id');
    expect(useUiStore.getState().toasts).toBe(beforeRef);

    store.dismissAllToasts();
    expect(useUiStore.getState().toasts).toHaveLength(0);
  });

  it('dedupeKey 尾移刷新且不泄漏旧可选字段；updateToast 支持 loading 原位互转', () => {
    const store = useUiStore.getState();
    const idA = store.pushToast({
      message: '旧报错',
      level: 'error',
      description: '旧副文',
      errorReason: 'OLD_ERR',
      action: { label: '重试', onClick: () => {} },
      dedupeKey: 'op-key',
    });
    const firstUpdated = useUiStore.getState().toasts[0]!.updatedUnixMs;

    const idB = store.pushToast({ message: '正在导出诊断日志…', level: 'loading' });
    expect(useUiStore.getState().toasts.at(-1)).toMatchObject({ id: idB, durationMs: 0 });

    // 同 dedupeKey 推入精简 warning：尾移、计数递增、绝不残留旧 description / action / errorReason
    const idA2 = store.pushToast({ message: '已恢复正常', level: 'warning', dedupeKey: 'op-key' });
    expect(idA2).toBe(idA);
    const tail = useUiStore.getState().toasts.at(-1)!;
    expect(tail).toMatchObject({ id: idA, level: 'warning', message: '已恢复正常', repeatCount: 2, durationMs: 4800 });
    expect(tail.description).toBeUndefined();
    expect(tail.action).toBeUndefined();
    expect(tail.errorReason).toBeUndefined();
    expect(tail.updatedUnixMs).toBeGreaterThan(firstUpdated);

    // loading 原位结算为 success -> 3600ms；自定义时长切回 loading -> 强制归零 0ms
    store.updateToast(idB, { level: 'success', message: '导出完成', durationMs: 5000 });
    expect(useUiStore.getState().toasts.find((t) => t.id === idB)).toMatchObject({ level: 'success', durationMs: 5000 });
    store.updateToast(idB, { level: 'loading', message: '重新导出中…' });
    expect(useUiStore.getState().toasts.find((t) => t.id === idB)).toMatchObject({ level: 'loading', durationMs: 0 });
  });

  it('computeToastViewportPlacement 覆盖桌面、设置、HoverPeek、移动顶沿与原生浏览器避让全分支', () => {
    const base = {
      viewportWidth: 1440,
      sidebarOpen: true,
      sidebarWidth: 240,
      hasActivityBar: true,
      settingsModalOpen: false,
      isConnectRoute: false,
    };

    expect(computeToastViewportPlacement(base)).toMatchObject({
      mode: 'left-above-footer', anchorEdge: 'bottom', left: 10, bottom: 58, width: 272,
      applyFontScaleBottomOffset: true, swipeDirection: 'left', useOverlayPortal: false,
    });
    expect(computeToastViewportPlacement({ ...base, sidebarWidth: 340 }).width).toBe(304);
    expect(computeToastViewportPlacement({ ...base, sidebarWidth: 220 }).width).toBe(252);

    // 全页设置：工作台 272px；#/connect 无活动栏 220px；<768px 回退 left-narrow
    expect(computeToastViewportPlacement({ ...base, viewportWidth: 1280, sidebarOpen: false, settingsModalOpen: true })).toMatchObject({
      mode: 'left-settings-nav', left: 10, bottom: 58, width: 272,
    });
    expect(
      computeToastViewportPlacement({ ...base, viewportWidth: 1280, sidebarOpen: false, settingsModalOpen: true, hasActivityBar: false, isConnectRoute: true }),
    ).toMatchObject({ mode: 'left-settings-nav', left: 10, bottom: 58, width: 220 });
    expect(computeToastViewportPlacement({ ...base, viewportWidth: 720, sidebarOpen: false, settingsModalOpen: true })).toMatchObject({
      mode: 'left-narrow', left: 14, bottom: 14,
    });

    // 侧栏收起态：常规 bottom=14；Hover Peek 内嵌于预览浮卡（left=72, bottom=104, width=sidebarWidth-20，零刺穿右边界）
    expect(computeToastViewportPlacement({ ...base, sidebarOpen: false, sidebarPeekOpen: false })).toMatchObject({
      mode: 'left-collapsed', left: 62, bottom: 14, applyFontScaleBottomOffset: false,
    });
    expect(computeToastViewportPlacement({ ...base, sidebarOpen: false, sidebarPeekOpen: true })).toMatchObject({
      mode: 'left-collapsed', left: 72, bottom: 104, width: 220, applyFontScaleBottomOffset: true,
    });

    // 移动窄屏 <640px 顶沿翻转；原生浏览器走廊 >=220 收窄、<220 提层
    expect(computeToastViewportPlacement({ ...base, viewportWidth: 480 })).toMatchObject({
      mode: 'mobile-top', anchorEdge: 'top', left: 12, right: 12, top: 12, swipeDirection: 'up', useOverlayPortal: false,
    });
    expect(computeToastViewportPlacement({ ...base, viewportWidth: 1280, nativeBrowserLeftPx: 260 })).toMatchObject({
      width: 242, useOverlayPortal: false,
    });
    expect(computeToastViewportPlacement({ ...base, viewportWidth: 1280, nativeBrowserLeftPx: 210 })).toMatchObject({
      width: 272, useOverlayPortal: true,
    });
  });

  it('素笺叠笺最多 3 层、汇总 +N、倒计时微丝仅限带动作定时条目、reduced 档静态展平且零 role="dialog"', () => {
    const store = useUiStore.getState();
    store.pushToast({ message: '普通信息提示', level: 'info' });
    store.pushToast({ message: '操作已完成', level: 'success' });
    store.pushToast({ message: '正在后台同步', level: 'loading' });
    store.pushToast({ message: '已归档「架构讨论」', level: 'info', durationMs: 8000, action: { label: '撤销', onClick: () => {} } });
    store.pushToast({ message: '持久提示带动作但不倒计时', level: 'warning', durationMs: 0, action: { label: '重试', onClick: () => {} } });
    store.pushToast({ message: '保存失败', level: 'error', dedupeKey: 'save-err' });
    store.pushToast({ message: '保存失败', level: 'error', dedupeKey: 'save-err' });

    const html = renderViewportHtml();
    expect(html).toContain('data-slot="toast-viewport"');
    expect(html).toContain('role="region"');
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain('role="alertdialog"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('×2');
    expect(html).toContain(`+${6 - MAX_VISIBLE_TOASTS} 条排队`);
    expect((html.match(/data-slot="toast-item"/g) ?? []).length).toBe(MAX_VISIBLE_TOASTS);
    expect((html.match(/data-slot="toast-countdown-bar"/g) ?? []).length).toBe(1);
    expect((html.match(/data-collapsed-back="true"/g) ?? []).length).toBe(2);

    // reduced 减弱动效档自动展平静态垂直队列（零叠层缩放/隐藏背面）
    useUiStore.setState({ resolvedMotionMode: 'reduced' });
    const reducedHtml = renderViewportHtml();
    expect(reducedHtml).toContain('data-stack-expanded="true"');
    expect((reducedHtml.match(/data-collapsed-back="true"/g) ?? []).length).toBe(0);

    // 普通 success 严禁渲染倒计时微丝
    store.dismissAllToasts();
    store.pushToast({ message: '已标记为已读', level: 'success' });
    expect(renderViewportHtml()).not.toContain('data-slot="toast-countdown-bar"');
  });

  it('resolveToastPresentation 严守正式态脱敏边界，绝不误伤含方括号词的普通 warning，并清洗兜底报错路径/凭据', () => {
    const leakyRaw =
      'rpc error: code = Unavailable desc = dial tcp 10.0.0.1:9000: ECONNREFUSED Bearer secret_abc /Users/alice/project';
    const sample = {
      id: 't-err', level: 'error' as const, message: '远端连接失败', errorDetail: leakyRaw,
      repeatCount: 1, createdUnixMs: 1, updatedUnixMs: 1,
    };

    setRuntimeProfileForTests('production');
    const prod = resolveToastPresentation(sample);
    expect(prod.detail).toContain('UNAVAILABLE');
    expect(prod.detail).toContain('ECONNREFUSED');
    expect(prod.detail).not.toContain('secret_abc');
    expect(prod.detail).not.toContain('/Users/alice');

    // 普通 warning 含 [internal] / [ok] 严禁被误判为 gRPC 状态码覆写
    const warn = resolveToastPresentation({
      id: 't-warn', level: 'warning', message: '分支 [internal] 存在未提交更改',
      repeatCount: 1, createdUnixMs: 1, updatedUnixMs: 1,
    });
    expect(warn.message).toBe('分支 [internal] 存在未提交更改');
    expect(warn.detail).toBeUndefined();

    // error 级直接拼接含本地路径与 Bearer 凭据的回退文案时，正式态亦执行脱敏兜底
    const leakyMsg = resolveToastPresentation({
      id: 't-leak', level: 'error', message: '删除失败：/Users/alice/secret Bearer tok_12345',
      repeatCount: 1, createdUnixMs: 1, updatedUnixMs: 1,
    });
    expect(leakyMsg.message).not.toContain('/Users/alice');
    expect(leakyMsg.message).not.toContain('tok_12345');

    setRuntimeProfileForTests('isolated');
    const iso = resolveToastPresentation(sample);
    expect(iso.detail).toContain('[REDACTED]');
    expect(iso.detail).not.toContain('secret_abc');
    expect(iso.detail).not.toContain('/Users/alice');
  });

  it('单调时钟悬停暂停续播、详情展开锁停、OverlayPortal 租约让位通知与右侧 Sheet 外点豁免全部闭环', () => {
    expect(OUTSIDE_COLLAPSE_EXEMPT_SELECTORS).toContain('[data-slot="toast-viewport"]');
    expect(OUTSIDE_COLLAPSE_EXEMPT_SELECTORS as readonly string[]).not.toContain('[data-toast-viewport]');

    // 验证 OverlayPortal 单活租约变更订阅（HoverCard 临时抢占与释放通知，P0-1）
    const observedOwners: Array<string | null> = [];
    const unsubOwner = subscribeOverlayPortalOwner((owner) => observedOwners.push(owner));
    expect(getOverlayPortalActiveOwnerId()).toBeNull();
    // 非 Electron 环境下安全返回 null 且不抛异常
    expect(acquireOverlayPortalHost('toast-viewport')).toBeNull();
    releaseOverlayPortalHost('toast-viewport');
    unsubOwner();
    expect(observedOwners).toEqual([]);

    vi.useFakeTimers();
    vi.stubGlobal('window', {
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener: () => {},
      removeEventListener: () => {},
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });

    const id = useUiStore.getState().pushToast({
      message: '远端请求失败',
      level: 'error',
      durationMs: 4000,
      errorDetail: 'rpc error: code = Unavailable desc = ECONNREFUSED',
      action: { label: '重试', onClick: () => {} },
    });

    const vpHarness = mountHookHarness(hookBridge, ToastViewport, {});
    const toastItemEl = findElement(
      vpHarness.getTree(),
      (el) => (el.props as { toast?: { id?: string } }).toast?.id === id,
    );
    expect(toastItemEl).not.toBeNull();
    const ToastItemFn = (
      toastItemEl!.type as unknown as { type: React.ComponentType<Record<string, unknown>> }
    ).type;

    const onDismiss = vi.fn();
    const onDetailExpandedChange = vi.fn();
    const itemProps = { ...(toastItemEl!.props as Record<string, unknown>), onDismiss, onDetailExpandedChange };
    const itemHarness = mountHookHarness(hookBridge, ToastItemFn, itemProps);

    // 推进 1500ms 后点击「查看详情」-> 回调通知外层锁停倒计时
    vi.advanceTimersByTime(1500);
    const toggleBtn = findElement(itemHarness.getTree(), (el) => el.props['data-slot'] === 'toast-detail-toggle');
    expect(toggleBtn).not.toBeNull();
    (toggleBtn!.props.onClick as () => void)();
    itemHarness.rerender({ ...itemProps, stackPaused: true });
    expect(onDetailExpandedChange).toHaveBeenCalledWith(id, true);
    expect(findElement(itemHarness.getTree(), (el) => el.props['data-slot'] === 'toast-detail-well')).not.toBeNull();

    vi.advanceTimersByTime(10000);
    expect(onDismiss).not.toHaveBeenCalled();

    // 收起恢复后按剩余 2500ms 精确自动关闭
    itemHarness.rerender({ ...itemProps, stackPaused: false });
    vi.advanceTimersByTime(2400);
    expect(onDismiss).not.toHaveBeenCalled();
    vi.advanceTimersByTime(150);
    expect(onDismiss).toHaveBeenCalledWith(id);

    itemHarness.unmount();
    vpHarness.unmount();
  });
});
