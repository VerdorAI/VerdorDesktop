// @vitest-environment node
/**
 * 定时更新检查 + 常驻更新 Toast 协调器（`UpdateToastCoordinator`）契约单测。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { mountHookHarness } from './helpers/settings-test-harness';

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

import type {
  DesktopUpdaterBridge,
  DesktopUpdaterSnapshot,
  LinkedServiceUpdateInfo,
} from '@shared/contracts/apis/updater';
import {
  UPDATE_TOAST_DEDUPE_KEY,
  UpdateToastCoordinator,
  WEB_PERIODIC_UPDATE_CHECK_INTERVAL_MS,
  deriveUpdateToastDescriptor,
} from '@/app/UpdateToastCoordinator';
import { ToastViewport } from '@/components/common/ToastViewport';
import { MotionFeatureBoundary } from '@/lib/motion';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useUiStore } from '@/stores/ui.store';

function makeServiceInfo(
  overrides: Partial<LinkedServiceUpdateInfo> = {},
): LinkedServiceUpdateInfo {
  return {
    hasUpdate: true,
    currentVersion: '0.2.2',
    latestVersion: '0.2.3',
    mandatory: false,
    isExternalNode: false,
    releaseUrl: 'https://verdor.dev/update',
    os: 'darwin',
    arch: 'arm64',
    channel: 'stable',
    installKind: 'managed_local',
    updatable: true,
    remoteUpdateAllowed: true,
    updateStrategy: 'daemon_rpc',
    blockedReason: '',
    status: 'available',
    progressPercent: 0,
    releaseNotes: '',
    activeTurnCount: 0,
    runningTaskCount: 0,
    error: '',
    ...overrides,
  };
}

function makeSnapshot(
  overrides: Partial<DesktopUpdaterSnapshot> = {},
  desktopOverrides: Partial<DesktopUpdaterSnapshot['desktop']> = {},
): DesktopUpdaterSnapshot {
  return {
    desktopVersion: '0.2.2',
    channel: 'stable',
    checking: false,
    checkedAt: '2026-12-30T00:00:00.000Z',
    desktop: {
      status: 'up-to-date',
      latestVersion: '0.2.2',
      mandatory: false,
      progressPercent: 0,
      releaseNotes: '',
      releaseUrl: 'https://verdor.dev/update',
      error: '',
      ...desktopOverrides,
    },
    service: null,
    servicesByNodeId: {},
    bootstrap: { status: 'idle', progressPercent: 0, targetVersion: '', binaryPath: '', error: '' },
    ...overrides,
  };
}

describe('UpdateToastCoordinator · 每小时定时检查与常驻更新 Toast 契约', () => {
  beforeEach(() => {
    hookBridge.current = null;
    useUiStore.getState().reset();
    resetVerdorClientForTests();
  });

  afterEach(() => {
    hookBridge.current = null;
    useUiStore.getState().reset();
    resetVerdorClientForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('deriveUpdateToastDescriptor 合并桌面端与已连可升级服务为单条常驻提醒，检查中保活、下载中自动收起', () => {
    const emptyDismissed = { desktopKeys: new Set<string>(), serviceVersions: new Set<string>() };

    // 1. 正在检查中 -> hold（防止每小时定时重检时卡片闪烁）
    expect(
      deriveUpdateToastDescriptor(makeSnapshot({ checking: true }, { status: 'checking' }), emptyDismissed, 'zh-CN'),
    ).toEqual({ kind: 'hold' });

    // 2. 桌面端下载中 -> clear（用户已触发更新，自动收起提示）
    expect(
      deriveUpdateToastDescriptor(makeSnapshot({}, { status: 'downloading', latestVersion: '0.2.4' }), emptyDismissed, 'zh-CN'),
    ).toEqual({ kind: 'clear' });

    // 3. 桌面端 + 已连可升级服务均有更新 -> 合并单条，突出桌面端新版
    const both = deriveUpdateToastDescriptor(
      makeSnapshot({ service: makeServiceInfo({ latestVersion: '0.2.5' }) }, { status: 'available', latestVersion: '0.2.4' }),
      emptyDismissed,
      'zh-CN',
    );
    expect(both).toMatchObject({
      kind: 'show',
      level: 'info',
      message: '发现新版本 v0.2.4',
      description: expect.stringContaining('v0.2.5'),
      actionLabel: '查看更新',
      desktopKey: 'avail:0.2.4',
      serviceVersion: '0.2.5',
    });

    // 4. 桌面端已下载就绪 -> success 级 +「前往安装」
    const ready = deriveUpdateToastDescriptor(
      makeSnapshot({}, { status: 'downloaded', latestVersion: '0.2.4' }),
      emptyDismissed,
      'zh-CN',
    );
    expect(ready).toMatchObject({
      kind: 'show',
      level: 'success',
      message: '幽篁 v0.2.4 已就绪，可重启安装',
      actionLabel: '前往安装',
      desktopKey: 'ready:0.2.4',
    });

    // 5. 仅服务有可升级版本 -> 推送服务更新提醒；若为 external_guide 不可升级则静默忽略
    const svcOnly = deriveUpdateToastDescriptor(
      makeSnapshot({ service: makeServiceInfo({ latestVersion: '0.2.3' }) }),
      emptyDismissed,
      'zh-CN',
    );
    expect(svcOnly).toMatchObject({
      kind: 'show',
      level: 'info',
      message: '发现配套服务新版本 v0.2.3',
      actionLabel: '查看更新',
      serviceVersion: '0.2.3',
    });
    expect(
      deriveUpdateToastDescriptor(
        makeSnapshot({
          service: makeServiceInfo({ updateStrategy: 'external_guide', latestVersion: '0.2.3' }),
        }),
        emptyDismissed,
        'zh-CN',
      ),
    ).toEqual({ kind: 'clear' });
  });

  it('常驻 Toast 绝不自动消失且无倒计时微丝；点击关闭后本次运行不再重弹同版本，新版本出现后恢复提醒', async () => {
    const listeners = new Set<(snap: DesktopUpdaterSnapshot) => void>();
    const emitSnap = (snap: DesktopUpdaterSnapshot) => {
      for (const cb of listeners) cb(snap);
    };
    const checkForUpdates = vi.fn(async () => makeSnapshot());
    const updaterBridge: Partial<DesktopUpdaterBridge> = {
      getUpdateState: vi.fn(async () => makeSnapshot()),
      checkForUpdates,
      onUpdateStateChanged: (cb) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    };
    setVerdorClientForTests({ updater: updaterBridge } as never);

    const harness = mountHookHarness(hookBridge, UpdateToastCoordinator, {});

    // 1. 收到 v0.2.4 新版 -> 推送 durationMs: 0 常驻 Toast，且渲染零倒计时微丝
    emitSnap(makeSnapshot({}, { status: 'available', latestVersion: '0.2.4' }));
    const toast1 = useUiStore.getState().toasts.at(-1)!;
    expect(toast1).toMatchObject({
      dedupeKey: UPDATE_TOAST_DEDUPE_KEY,
      level: 'info',
      durationMs: 0,
      repeatCount: 1,
      message: '发现新版本 v0.2.4',
      action: expect.objectContaining({ label: '查看更新', dismissOnClick: false }),
    });
    const html = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <ToastViewport />
      </MotionFeatureBoundary>,
    );
    expect(html).toContain('发现新版本 v0.2.4');
    expect(html).not.toContain('data-slot="toast-countdown-bar"');

    // 2. 点击「查看更新」打开设置关于页，常驻 Toast 不被误关
    toast1.action!.onClick();
    expect(useUiStore.getState().settingsModalOpen).toBe(true);
    expect(useUiStore.getState().settingsActiveSection).toBe('about');
    expect(useUiStore.getState().toasts).toHaveLength(1);

    // 3. 1 小时后检查中与结果仍为 v0.2.4 -> 保持原卡不动、不增 repeatCount
    emitSnap(makeSnapshot({ checking: true }, { status: 'checking', latestVersion: '0.2.4' }));
    expect(useUiStore.getState().toasts).toHaveLength(1);
    emitSnap(makeSnapshot({}, { status: 'available', latestVersion: '0.2.4' }));
    expect(useUiStore.getState().toasts).toHaveLength(1);
    expect(useUiStore.getState().toasts[0]!.repeatCount).toBe(1);

    // 4. 用户手动点 × 关闭 -> 本次运行不再重弹 v0.2.4
    toast1.onUserDismiss?.();
    useUiStore.getState().dismissToast(toast1.id);
    expect(useUiStore.getState().toasts).toHaveLength(0);

    emitSnap(makeSnapshot({}, { status: 'available', latestVersion: '0.2.4' }));
    expect(useUiStore.getState().toasts).toHaveLength(0);

    // 5. 检测到更新版本 v0.2.5 -> 重新常驻弹出
    emitSnap(makeSnapshot({}, { status: 'available', latestVersion: '0.2.5' }));
    expect(useUiStore.getState().toasts.at(-1)?.message).toBe('发现新版本 v0.2.5');

    // 6. 开始下载 -> 自动清掉常驻提醒；下载就绪 -> 原位弹出「前往安装」
    emitSnap(makeSnapshot({}, { status: 'downloading', latestVersion: '0.2.5' }));
    expect(useUiStore.getState().toasts).toHaveLength(0);
    emitSnap(makeSnapshot({}, { status: 'downloaded', latestVersion: '0.2.5' }));
    expect(useUiStore.getState().toasts.at(-1)).toMatchObject({
      level: 'success',
      durationMs: 0,
      action: expect.objectContaining({ label: '前往安装' }),
    });

    harness.unmount();
    expect(useUiStore.getState().toasts).toHaveLength(0);
  });

  it('纯 Web 运行时（非 Electron）每小时自动触发静默远端服务检查', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval });
    const checkForUpdates = vi.fn(async () => makeSnapshot());
    setVerdorClientForTests({
      updater: {
        getUpdateState: vi.fn(async () => makeSnapshot()),
        checkForUpdates,
        onUpdateStateChanged: () => () => {},
      },
    } as never);

    const harness = mountHookHarness(hookBridge, UpdateToastCoordinator, {});
    await vi.advanceTimersByTimeAsync(WEB_PERIODIC_UPDATE_CHECK_INTERVAL_MS);
    expect(checkForUpdates).toHaveBeenCalledWith({ force: false });

    harness.unmount();
    await vi.advanceTimersByTimeAsync(WEB_PERIODIC_UPDATE_CHECK_INTERVAL_MS * 2);
    expect(checkForUpdates).toHaveBeenCalledTimes(1);
  });
});
