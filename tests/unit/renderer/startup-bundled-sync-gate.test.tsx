import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { createVerdorRouter } from '@/app/routes';
import { ConnectionPage } from '@/features/connection';
import { MotionFeatureBoundary } from '@/lib/motion';
import { resetVerdorClientForTests, setSimulatedRuntimeOverride } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

function renderConnectionPage(): string {
  const history = createMemoryHistory({ initialEntries: ['/connect'] });
  const router = createVerdorRouter(undefined, { history });
  return renderToStaticMarkup(
    <MotionFeatureBoundary>
      <RouterContextProvider router={router as never}>
        <ConnectionPage />
      </RouterContextProvider>
    </MotionFeatureBoundary>,
  );
}

afterEach(() => {
  resetVerdorClientForTests();
  useConnectionStore.getState().reset();
  useUiStore.getState().reset();
});

describe('ConnectionPage startup hydration anti-flash & bundled daemon sync gate', () => {
  it('avoids flashing welcome onboarding card during initial hydration before preferences arrive', () => {
    setSimulatedRuntimeOverride('electron');

    // 无本地启卷缓存标记时，水合窗口展示静谧底布而不闪现首次引导页
    useConnectionStore.getState().setStartupHydrating(true, false);
    const blankHydratingHtml = renderConnectionPage();
    expect(blankHydratingHtml).toContain('data-startup-hydrating="true"');
    expect(blankHydratingHtml).not.toContain('data-slot="welcome-onboarding-card"');

    // 命中已引导用户的本地启卷缓存标记时，首帧直接挂载 LaunchSplash
    useConnectionStore.getState().setStartupHydrating(true, true);
    const splashHintHtml = renderConnectionPage();
    expect(splashHintHtml).toContain('data-slot="startup-autoconnect-card"');
    expect(splashHintHtml).not.toContain('data-slot="welcome-onboarding-card"');
  });

  it('keeps ConnectionPage locked on LaunchSplash while bundled daemon sync is active or waiting busy confirmation', () => {
    setSimulatedRuntimeOverride('electron');
    useUiStore.setState({ onboardingCompleted: true });

    // 随包服务正在更新时（即使非自动启动），停留在 LaunchSplash 展示实时更新提示
    useConnectionStore.getState().setBundledDaemonSync({
      version: '0.2.4',
      installedVersion: '0.2.2',
      minRequiredDaemonVersion: '0.2.4',
      minCoreProtocol: 1,
      mandatorySync: true,
      syncStatus: 'syncing',
      syncStage: 'extracting',
    });
    const syncingHtml = renderConnectionPage();
    expect(syncingHtml).toContain('data-slot="startup-autoconnect-card"');
    expect(syncingHtml).toContain('正在更新本机服务');
    expect(syncingHtml).not.toContain('data-slot="local-daemon-persistent-card"');

    // 检测到其他任务占用时停留在 LaunchSplash 忙碌确认态，放行后自动解除门控
    useConnectionStore.getState().setBundledDaemonSync({
      version: '0.2.4',
      minRequiredDaemonVersion: '0.2.4',
      minCoreProtocol: 1,
      mandatorySync: true,
      syncStatus: 'blocked_busy',
      activeTurnCount: 1,
      runningTaskCount: 0,
    });
    const busyHtml = renderConnectionPage();
    expect(busyHtml).toContain('data-slot="startup-autoconnect-card"');
    expect(busyHtml).toContain('本机服务有任务正在运行');

    useConnectionStore.getState().dismissBundledSyncBusyGate();
    const dismissedHtml = renderConnectionPage();
    expect(dismissedHtml).not.toContain('data-slot="startup-autoconnect-card"');
  });
});
