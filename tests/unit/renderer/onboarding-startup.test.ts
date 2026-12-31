import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Node SSR 渲染环境下直接读取最新 Zustand store 状态，避免 getServerSnapshot 停留在初始快照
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
  return {
    ...actual,
    create: createLive,
  };
});

import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { ConnectionConfig, ConnectionState, LocalDaemonProbeResult } from '@shared/types/index';
import { createVerdorRouter } from '@/app/routes';
import { buildCommandPaletteActionGroups } from '@/components/common/commandPaletteItems';
import { ConnectionPage } from '@/features/connection';
import {
  AppearanceSection,
  DevicesConnectionSection,
  ShortcutsAboutSection,
} from '@/features/settings';
import {
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
  setVerdorClientForTests,
} from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';

function createConnectedState(mode: 'ephemeral' | 'persistent'): ConnectionState {
  return {
    status: 'connected',
    mode,
    transportLabel: mode === 'ephemeral' ? '本机随应用运行' : '本机后台运行',
    endpointAddress: '/tmp/verdor-test.sock',
    clientId: 'client-test',
    handshake: {
      daemonId: mode === 'ephemeral' ? 'eph-node' : 'daemon-node',
      daemonEpoch: 'ep-1',
      hostname: 'test-host',
      ephemeral: mode === 'ephemeral',
      protocolVersion: 1,
      daemonVersion: '0.1.0',
      capabilities: [],
      daemonOs: '',
      daemonArch: '',
      releaseChannel: '',
      installKind: 'DAEMON_INSTALL_KIND_UNSPECIFIED',
      updatable: false,
      updateBlockedReason: '',
      remoteUpdateAllowed: false,
      activeTurnCount: 0,
      runningTaskCount: 0,
      homeDir: '',
    },
    harnesses: [],
    error: null,
    connectedAtUnixMs: Date.now(),
  };
}

function createProbeResult(alive: boolean): LocalDaemonProbeResult {
  return {
    hostHash: '0123456789abcdef',
    endpointFile: '/tmp/endpoint.json',
    endpointFound: alive,
    endpoint: alive
      ? {
          schema_version: 1,
          daemon_id: 'daemon-node',
          daemon_epoch: 'ep-1',
          pid: 43210,
          transport: 'unix',
          address: '/tmp/daemon.sock',
          started_unix_ms: Date.now(),
        }
      : null,
    daemonBinaryPath: '/usr/local/bin/verdor',
    alive,
    handshake: null,
    error: null,
  };
}

function renderWithRouter(node: React.ReactElement, initialPath = '/connect'): string {
  const history = createMemoryHistory({ initialEntries: [initialPath] });
  const router = createVerdorRouter(undefined, { history });
  return renderToStaticMarkup(
    React.createElement(RouterContextProvider, {
      router: router as never,
      children: node,
    }),
  );
}

afterEach(() => {
  resetVerdorClientForTests();
  useConnectionStore.getState().reset();
  useUiStore.getState().reset();
});

describe('startup onboarding, default ephemeral runtime & launch mode switching', () => {
  it('sanitizes onboardingCompleted and localLaunchMode strictly in main store sanitizer', () => {
    const defaults = {
      lastMode: null,
      lastWorkspaceRoot: '',
      sidebarWidth: 280,
      terminalHeight: 240,
      terminalOpen: false,
      clientId: 'c-1',
    };

    const valid = sanitizePreferences(
      { onboardingCompleted: true, localLaunchMode: 'persistent' },
      defaults,
    );
    expect(valid.onboardingCompleted).toBe(true);
    expect(valid.localLaunchMode).toBe('persistent');

    const invalid = sanitizePreferences(
      {
        onboardingCompleted: 'yes' as unknown as boolean,
        localLaunchMode: 'invalid' as unknown as 'ephemeral',
      },
      defaults,
    );
    expect(invalid.onboardingCompleted).toBeUndefined();
    expect(invalid.localLaunchMode).toBeUndefined();
  });

  it('hydrates and updates onboardingCompleted / localLaunchMode in useUiStore', async () => {
    const updatePreferences = vi.fn(async () => ({}) as never);
    const getPreferences = vi.fn(async () => ({
      lastMode: 'persistent' as const,
      onboardingCompleted: true,
      localLaunchMode: 'persistent' as const,
      lastWorkspaceRoot: '',
      sidebarWidth: 264,
      terminalHeight: 220,
      terminalOpen: false,
      clientId: 'c-1',
    }));

    setVerdorClientForTests({
      getPreferences,
      updatePreferences,
    } as unknown as VerdorClient);

    expect(useUiStore.getState().onboardingCompleted).toBe(false);
    expect(useUiStore.getState().localLaunchMode).toBe('ephemeral');

    await useUiStore.getState().hydrateFromPreferences();
    expect(useUiStore.getState().onboardingCompleted).toBe(true);
    expect(useUiStore.getState().localLaunchMode).toBe('persistent');

    useUiStore.getState().setLocalLaunchMode('ephemeral');
    expect(useUiStore.getState().localLaunchMode).toBe('ephemeral');
    expect(updatePreferences).toHaveBeenCalledWith({
      localLaunchMode: 'ephemeral',
      lastMode: 'ephemeral',
    });

    useUiStore.getState().setOnboardingCompleted(false);
    expect(useUiStore.getState().onboardingCompleted).toBe(false);
    expect(updatePreferences).toHaveBeenCalledWith({ onboardingCompleted: false });
  });

  it('connects to running daemon when alive, otherwise starts ephemeral runtime by default or persistent when configured', async () => {
    const connectMock = vi.fn(async (config: ConnectionConfig) =>
      createConnectedState(config.mode === 'persistent' ? 'persistent' : 'ephemeral'),
    );

    // 1. 无运行中 Daemon 且默认 ephemeral：启动本机临时运行时
    setVerdorClientForTests({
      probeLocalDaemon: vi.fn(async () => createProbeResult(false)),
      connect: connectMock,
    } as unknown as VerdorClient);

    await useConnectionStore.getState().connectLocalByPreference('ephemeral');
    expect(connectMock).toHaveBeenLastCalledWith({ mode: 'ephemeral' });

    // 2. 已有运行中 Daemon 时：无论配置 ephemeral 还是 persistent，优先直接连接已有 Daemon
    useConnectionStore.getState().reset();
    connectMock.mockClear();
    setVerdorClientForTests({
      probeLocalDaemon: vi.fn(async () => createProbeResult(true)),
      connect: connectMock,
    } as unknown as VerdorClient);

    await useConnectionStore.getState().connectLocalByPreference('ephemeral');
    expect(connectMock).toHaveBeenLastCalledWith({ mode: 'persistent', autoStart: false });

    // 3. 无运行中 Daemon 且配置 persistent（后台运行）：自动后台拉起常驻 Daemon
    useConnectionStore.getState().reset();
    connectMock.mockClear();
    setVerdorClientForTests({
      probeLocalDaemon: vi.fn(async () => createProbeResult(false)),
      connect: connectMock,
    } as unknown as VerdorClient);

    await useConnectionStore.getState().connectLocalByPreference('persistent');
    expect(connectMock).toHaveBeenLastCalledWith({ mode: 'persistent', autoStart: true });
  });

  it('deduplicates autoConnectLocalStartup across StrictMode double mounts and clears flag on failure', async () => {
    const connectMock = vi.fn(async () => {
      throw new Error('binary missing');
    });
    const probeMock = vi.fn(async () => createProbeResult(false));

    setVerdorClientForTests({
      probeLocalDaemon: probeMock,
      connect: connectMock,
    } as unknown as VerdorClient);

    const [r1, r2] = await Promise.all([
      useConnectionStore.getState().autoConnectLocalStartup('ephemeral'),
      useConnectionStore.getState().autoConnectLocalStartup('ephemeral'),
    ]);

    expect(probeMock).toHaveBeenCalledTimes(1);
    expect(connectMock).toHaveBeenCalledTimes(1);
    expect(r1?.status).toBe('error');
    expect(r2).toBeNull();
    expect(useConnectionStore.getState().startupAutoConnecting).toBe(false);
  });

  it('renders draggable top bar and welcome onboarding card on first launch, and hides onboarding after saved', () => {
    setSimulatedRuntimeOverride('electron');
    const prevNavigator = globalThis.navigator;
    try {
      vi.stubGlobal('navigator', { platform: 'MacIntel' });
      const firstLaunchHtml = renderWithRouter(React.createElement(ConnectionPage), '/connect');
      expect(firstLaunchHtml).toContain('data-slot="connection-page"');
      expect(firstLaunchHtml).toContain('data-slot="connect-title-bar"');
      expect(firstLaunchHtml).toContain('app-region:drag');
      expect(firstLaunchHtml).toContain('pl-[92px]');
      expect(firstLaunchHtml).not.toContain('data-slot="window-controls"');
      expect(firstLaunchHtml).toContain('data-slot="welcome-onboarding-card"');
      expect(firstLaunchHtml).toContain('data-slot="onboarding-probe-status"');
      expect(firstLaunchHtml).toContain('data-slot="onboarding-mode-ephemeral"');
      expect(firstLaunchHtml).toContain('data-slot="onboarding-mode-persistent"');
      expect(firstLaunchHtml).toContain('data-slot="onboarding-save-enter-btn"');
      expect(firstLaunchHtml).toContain('随应用启动与退出');
      expect(firstLaunchHtml).toContain('后台常驻运行');
      expect(firstLaunchHtml).toContain('请选择偏好的启动方式');
      expect(firstLaunchHtml).toContain('风过竹林幽处静');
      expect(firstLaunchHtml).toContain('id="manual-nodes-section"');
      expect(firstLaunchHtml).toContain('data-slot="local-daemon-persistent-card"');
      expect(firstLaunchHtml).toContain('data-slot="local-daemon-ephemeral-card"');
      expect(firstLaunchHtml).toContain('本机服务');

      // Linux / Windows 无红绿灯安全区，右上角渲染自绘窗口控制三键
      vi.stubGlobal('navigator', { platform: 'Linux x86_64' });
      const linuxLaunchHtml = renderWithRouter(React.createElement(ConnectionPage), '/connect');
      expect(linuxLaunchHtml).not.toContain('pl-[92px]');
      expect(linuxLaunchHtml).toContain('data-slot="window-controls"');

      useUiStore.setState({ onboardingCompleted: true });
      const savedLaunchHtml = renderWithRouter(React.createElement(ConnectionPage), '/connect');
      expect(savedLaunchHtml).toContain('data-slot="connect-title-bar"');
      expect(savedLaunchHtml).not.toContain('data-slot="welcome-onboarding-card"');
      expect(savedLaunchHtml).not.toContain('纸墨轩 · 首次启卷');

      useConnectionStore.setState({ startupAutoConnecting: true });
      const autoConnectHtml = renderWithRouter(React.createElement(ConnectionPage), '/connect');
      expect(autoConnectHtml).toContain('data-slot="connect-title-bar"');
      expect(autoConnectHtml).toContain('data-slot="startup-autoconnect-card"');
    } finally {
      vi.stubGlobal('navigator', prevNavigator);
    }
  });

  it('renders launch mode switcher in About section and removes prototype toggles / resident diagnostics tab', () => {
    setSimulatedRuntimeOverride('electron');
    const electronAboutHtml = renderWithRouter(
      React.createElement(ShortcutsAboutSection),
      '/nodes/local',
    );
    const electronDevicesHtml = renderWithRouter(
      React.createElement(DevicesConnectionSection),
      '/nodes/local',
    );
    const electronAppearanceHtml = renderWithRouter(
      React.createElement(AppearanceSection),
      '/nodes/local',
    );
    expect(electronAboutHtml).toContain('data-slot="settings-launch-mode"');
    expect(electronAboutHtml).toContain('data-slot="settings-launch-mode-ephemeral"');
    expect(electronAboutHtml).toContain('data-slot="settings-launch-mode-persistent"');
    expect(electronAboutHtml).toContain('随应用启动与退出');
    expect(electronAboutHtml).toContain('后台常驻运行');
    expect(electronDevicesHtml).not.toContain('data-slot="settings-launch-mode"');
    expect(electronAppearanceHtml).not.toContain('data-slot="settings-pet-placement"');
    expect(electronDevicesHtml).not.toContain('模拟部署运行态');
    expect(electronAppearanceHtml).not.toContain('模拟部署运行态');
    expect(electronDevicesHtml).not.toContain('节点与诊断');
    expect(electronAppearanceHtml).not.toContain('节点与诊断');

    // 纯 Web 运行态下隐藏不支持的本机运行方式
    setSimulatedRuntimeOverride('web');
    const webAboutHtml = renderWithRouter(
      React.createElement(ShortcutsAboutSection),
      '/nodes/web',
    );
    const webDevicesHtml = renderWithRouter(
      React.createElement(DevicesConnectionSection),
      '/nodes/web',
    );
    const webAppearanceHtml = renderWithRouter(
      React.createElement(AppearanceSection),
      '/nodes/web',
    );
    expect(webAboutHtml).not.toContain('data-slot="settings-launch-mode"');
    expect(webDevicesHtml).not.toContain('data-slot="settings-launch-mode"');
    expect(webAppearanceHtml).not.toContain('data-slot="settings-pet-placement"');
  });

  it('exposes on-demand diagnostics action in CommandPalette that opens DiagnosticsModal', () => {
    useUiStore.getState().setCommandPaletteOpen(true);
    const groups = buildCommandPaletteActionGroups({
      effectiveNodeId: 'local',
      activeNodeId: 'local',
      nodes: [],
      resolvedTheme: 'light',
      sidebarOpen: true,
      rightOpen: false,
      rightSplit: false,
      boardPlacement: 'embedded',
      setBoardPlacement: vi.fn(),
      motionMode: 'full',
      resolvedMotionMode: 'full',
      shortcutSidebar: '⌘\\',
      shortcutRight: '⌘.',
      runAndClose: (action) => {
        useUiStore.getState().setCommandPaletteOpen(false);
        action();
      },
      openModuleInPane: vi.fn(),
      setRightOpen: vi.fn(),
      toggleRightSplit: vi.fn(),
      toggleRight: vi.fn(),
      setTheme: vi.fn(),
      toggleSidebar: vi.fn(),
      setMotionMode: vi.fn(),
      pushToast: vi.fn(),
      openDiagnosticsModal: () => useUiStore.getState().setDiagnosticsModalOpen(true),
      navigateTo: vi.fn(),
    });

    const diagItem = groups.nodeItems.find((item) => item.key === 'open-diagnostics-modal');
    expect(diagItem).toBeDefined();
    expect(diagItem?.dataSlot).toBe('command-item-diagnostics');
    expect(diagItem?.value).toContain('诊断');
    expect(diagItem?.value).toContain('diagnostics');

    diagItem?.onSelect();
    expect(useUiStore.getState().diagnosticsModalOpen).toBe(true);
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
  });

  it('tracks modal occlusion and lifts modal-nested popovers above --z-modal', async () => {
    const { ModalLayerContext } = await import('@/components/ui/modal-layer-context');
    const { DiagnosticsModal } = await import('@/features/harness-config/DiagnosticsModal');

    // 验证 DiagnosticsModal 组件可安全渲染，并在关闭态不泄漏遮挡计数
    useUiStore.getState().setDiagnosticsModalOpen(false);
    const closedHtml = renderToStaticMarkup(React.createElement(DiagnosticsModal));
    expect(closedHtml).toBe('');
    expect(useUiStore.getState().modalOpenCount).toBe(0);

    // 验证 ModalLayerContext 为模态内子组件提供层级标识
    let capturedInsideModal = false;
    const Probe = () => {
      capturedInsideModal = React.useContext(ModalLayerContext);
      return React.createElement('span', null, capturedInsideModal ? 'in-modal' : 'root');
    };
    const modalHtml = renderToStaticMarkup(
      React.createElement(
        ModalLayerContext.Provider,
        { value: true },
        React.createElement(Probe),
      ),
    );
    expect(modalHtml).toContain('in-modal');
    expect(capturedInsideModal).toBe(true);
  });
});
