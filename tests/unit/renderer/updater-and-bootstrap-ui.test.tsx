import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clampPercentInt,
  resolveMonotonicUpdateProgress,
} from '@shared/contracts/apis/updater';
import type {
  DaemonBootstrapState,
  DesktopUpdaterBridge,
  DesktopUpdaterSnapshot,
  LinkedServiceUpdateInfo,
  VerdorClient,
} from '@shared/contracts/desktop-api';
import { DaemonBootstrapBanner } from '@/features/connection/DaemonBootstrapBanner';
import { WelcomeOnboardingSplit } from '@/features/connection/WelcomeOnboardingSplit';
import { LinkedServiceUpdatePanel } from '@/features/settings/components/LinkedServiceUpdatePanel';
import { ReleaseNotesDialog } from '@/features/settings/components/ReleaseNotesDialog';
import { ShortcutsAboutSection } from '@/features/settings/sections/ShortcutsAboutSection';
import {
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
  setVerdorClientForTests,
} from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

function makeServiceInfo(overrides: Partial<LinkedServiceUpdateInfo> = {}): LinkedServiceUpdateInfo {
  return {
    hasUpdate: true,
    currentVersion: '0.2.0',
    latestVersion: '0.2.5',
    mandatory: false,
    isExternalNode: false,
    releaseUrl: 'https://verdor.dev/update',
    os: 'darwin',
    arch: 'arm64',
    channel: 'stable',
    installKind: 'managed_local',
    updatable: false,
    remoteUpdateAllowed: false,
    updateStrategy: 'desktop_managed_ephemeral',
    blockedReason: 'managed_by_desktop_ephemeral',
    status: 'available',
    progressPercent: 0,
    releaseNotes: '修复了连接稳定性问题',
    activeTurnCount: 0,
    runningTaskCount: 0,
    error: '',
    ...overrides,
  };
}

function makeMockUpdater(snapshot: DesktopUpdaterSnapshot): DesktopUpdaterBridge {
  return {
    getUpdateState: vi.fn(async () => snapshot),
    checkForUpdates: vi.fn(async () => snapshot),
    setUpdateChannel: vi.fn(async (channel) => ({ ...snapshot, channel })),
    downloadDesktopUpdate: vi.fn(async () => snapshot),
    quitAndInstallUpdate: vi.fn(async () => true),
    applyBundledDaemonUpdate: vi.fn(async () => snapshot),
    updateLinkedService: vi.fn(async () => snapshot),
    bootstrapLocalDaemon: vi.fn(async () => snapshot.bootstrap),
    selectLocalDaemonBinary: vi.fn(async () => ({ selected: false })),
    onUpdateStateChanged: vi.fn(() => () => {}),
  };
}

afterEach(() => {
  resetVerdorClientForTests();
  useConnectionStore.getState().reset();
  useUiStore.getState().reset();
});

describe('Updater & Bootstrap UI (spec/0007 & spec/0008 compliant)', () => {
  it('renders check-update button and persisted update channel switcher in both Electron and Web runtimes', () => {
    const snap: DesktopUpdaterSnapshot = {
      desktopVersion: '0.2.1-rc.2',
      channel: 'beta',
      checking: false,
      checkedAt: '',
      desktop: {
        status: 'idle',
        latestVersion: '0.2.1-rc.2',
        mandatory: false,
        progressPercent: 0,
        releaseNotes: '',
        releaseUrl: 'https://verdor.dev/update',
        error: '',
      },
      service: null,
      bootstrap: {
        status: 'ready',
        progressPercent: 100,
        targetVersion: '',
        binaryPath: '/Users/demo/.verdor/bin/verdor',
        error: '',
      },
    };
    const updater = makeMockUpdater(snap);
    setVerdorClientForTests({ updater } as unknown as VerdorClient);

    setSimulatedRuntimeOverride('electron');
    const electronHtml = renderToStaticMarkup(React.createElement(ShortcutsAboutSection));
    expect(electronHtml).toContain('data-slot="settings-about-check-update-btn"');
    expect(electronHtml).toContain('data-slot="settings-about-update-channel"');
    expect(electronHtml).toContain('data-slot="settings-about-channel-stable"');
    expect(electronHtml).toContain('data-slot="settings-about-channel-beta"');
    expect(electronHtml).toContain('data-slot="settings-about-channel-nightly"');
    expect(electronHtml).toContain('稳定版');
    expect(electronHtml).toContain('预览版');
    expect(electronHtml).not.toContain('v0.1.0');
    // 默认无服务更新时仅聚焦 Desktop，不渲染服务更新行
    expect(electronHtml).not.toContain('data-slot="settings-about-daemon-update-row"');
    expect(electronHtml).not.toContain('data-slot="linked-service-update-panel"');

    setSimulatedRuntimeOverride('web');
    const webHtml = renderToStaticMarkup(React.createElement(ShortcutsAboutSection));
    expect(webHtml).toContain('data-slot="settings-about-check-update-btn"');
    expect(webHtml).toContain('data-slot="settings-about-update-channel"');
    expect(webHtml).toContain('幽篁网页端');
    expect(webHtml).not.toContain('data-slot="settings-about-daemon-update-row"');
  });

  it('renders ephemeral local update button, busy confirmation dialog, and unauthorized remote copy guide', () => {
    const updater = makeMockUpdater({
      desktopVersion: '0.2.0',
      channel: 'stable',
      checking: false,
      checkedAt: '',
      desktop: {
        status: 'idle',
        latestVersion: '0.2.0',
        mandatory: false,
        progressPercent: 0,
        releaseNotes: '',
        releaseUrl: '',
        error: '',
      },
      service: null,
      bootstrap: {
        status: 'ready',
        progressPercent: 100,
        targetVersion: '',
        binaryPath: '',
        error: '',
      },
    });

    // 1. 本机随应用模式（ephemeral）不再隐藏更新，展示「更新服务」主按钮
    const ephHtml = renderToStaticMarkup(
      React.createElement(LinkedServiceUpdatePanel, {
        service: makeServiceInfo(),
        updater,
      }),
    );
    expect(ephHtml).toContain('data-slot="linked-service-update-panel"');
    expect(ephHtml).toContain('data-slot="linked-service-update-badge"');
    expect(ephHtml).toContain('发现新版本 v0.2.5');
    expect(ephHtml).toContain('data-slot="linked-service-update-btn"');
    expect(ephHtml).toContain('更新服务');

    // 2. 活跃任务守卫（blocked_busy）渲染温和中文确认框
    const busyHtml = renderToStaticMarkup(
      React.createElement(LinkedServiceUpdatePanel, {
        service: makeServiceInfo({
          status: 'blocked_busy',
          activeTurnCount: 2,
          runningTaskCount: 1,
        }),
        updater,
      }),
    );
    expect(busyHtml).toContain('data-slot="linked-service-busy-confirm"');
    expect(busyHtml).toContain('当前有 3 项任务正在运行，确认立即更新并重启吗？');
    expect(busyHtml).toContain('data-slot="linked-service-busy-force-btn"');

    // 3. 未授权远端节点诚实提示新版本 + 一键复制宿主机升级命令 + L3 折叠说明
    const remoteHtml = renderToStaticMarkup(
      React.createElement(LinkedServiceUpdatePanel, {
        service: makeServiceInfo({
          isExternalNode: true,
          installKind: 'standalone',
          updatable: true,
          remoteUpdateAllowed: false,
          updateStrategy: 'external_guide',
        }),
        updater,
      }),
    );
    expect(remoteHtml).toContain('data-slot="linked-service-external-guide"');
    expect(remoteHtml).toContain('verdor update --restart');
    expect(remoteHtml).toContain('data-slot="linked-service-copy-cmd-btn"');
    expect(remoteHtml).toContain('如何在目标主机开启远程更新？');
    expect(remoteHtml).not.toContain('data-slot="linked-service-update-btn"');

    // 4. Linux package_managed 诚实提示使用系统包管理器升级，绝不给出必然报错的 verdor update --restart 复制按钮
    const linuxPkgHtml = renderToStaticMarkup(
      React.createElement(LinkedServiceUpdatePanel, {
        service: makeServiceInfo({
          isExternalNode: true,
          os: 'linux',
          arch: 'amd64',
          installKind: 'package_managed',
          updatable: false,
          remoteUpdateAllowed: false,
          updateStrategy: 'external_guide',
        }),
        updater,
      }),
    );
    expect(linuxPkgHtml).toContain('data-slot="linked-service-external-guide"');
    expect(linuxPkgHtml).toContain('系统包管理工具');
    expect(linuxPkgHtml).not.toContain('verdor update --restart');
    expect(linuxPkgHtml).not.toContain('data-slot="linked-service-copy-cmd-btn"');

    // macOS package_managed 仍提供 brew upgrade verdor 复制按钮
    const darwinPkgHtml = renderToStaticMarkup(
      React.createElement(LinkedServiceUpdatePanel, {
        service: makeServiceInfo({
          isExternalNode: true,
          os: 'darwin',
          arch: 'arm64',
          installKind: 'package_managed',
          updatable: false,
          remoteUpdateAllowed: false,
          updateStrategy: 'external_guide',
        }),
        updater,
      }),
    );
    expect(darwinPkgHtml).toContain('brew upgrade verdor');
    expect(darwinPkgHtml).toContain('data-slot="linked-service-copy-cmd-btn"');
  });

  it('renders DaemonBootstrapBanner progress bar and three-way offline recovery actions', () => {
    const downloadingState: DaemonBootstrapState = {
      status: 'downloading',
      progressPercent: 42,
      targetVersion: '0.2.5',
      binaryPath: '',
      error: '',
    };
    const progressHtml = renderToStaticMarkup(
      React.createElement(DaemonBootstrapBanner, {
        bootstrap: downloadingState,
        onRetryDownload: vi.fn(),
        onSelectLocalBinary: vi.fn(),
        onSkipToRemote: vi.fn(),
      }),
    );
    expect(progressHtml).toContain('正在准备本地运行服务（v0.2.5）…');
    expect(progressHtml).toContain('42%');

    const errorState: DaemonBootstrapState = {
      status: 'error',
      progressPercent: 0,
      targetVersion: '0.2.5',
      binaryPath: '',
      error: 'network unreachable',
    };
    const errorHtml = renderToStaticMarkup(
      React.createElement(DaemonBootstrapBanner, {
        bootstrap: errorState,
        onRetryDownload: vi.fn(),
        onSelectLocalBinary: vi.fn(),
        onSkipToRemote: vi.fn(),
      }),
    );
    expect(errorHtml).toContain('data-slot="daemon-bootstrap-retry-btn"');
    expect(errorHtml).toContain('重试下载');
    expect(errorHtml).toContain('data-slot="daemon-bootstrap-select-btn"');
    expect(errorHtml).toContain('选择本地已有服务程序');
    expect(errorHtml).toContain('data-slot="daemon-bootstrap-skip-btn"');
    expect(errorHtml).toContain('跳过，先连接远端设备');
  });

  it('renders reinstall recovery action in WelcomeOnboardingSplit when local daemon startup fails', () => {
    const failedHtml = renderToStaticMarkup(
      React.createElement(WelcomeOnboardingSplit, {
        selectedLaunchMode: 'ephemeral',
        onSelectLaunchMode: vi.fn(),
        probeResult: {
          hostHash: 'abc123',
          endpointFile: '/tmp/endpoint.json',
          endpointFound: false,
          endpoint: null,
          daemonBinaryPath: '/Users/demo/.verdor/bin/verdor.exe',
          daemonBinaryManaged: true,
          managedDaemonVersion: '0.2.2-rc.1',
          managedDaemonChannel: 'beta',
          alive: false,
          handshake: null,
          error: null,
        },
        probingLocal: false,
        error: '临时边车提前退出 (code=1, signal=null): mode 0777',
        onSaveAndEnter: vi.fn(async () => {}),
        onExploreManualNodes: vi.fn(),
        onReinstallBootstrap: vi.fn(),
      }),
    );
    expect(failedHtml).toContain('data-slot="onboarding-error-banner"');
    expect(failedHtml).toContain('data-slot="onboarding-reinstall-daemon-btn"');
    expect(failedHtml).toContain('重新下载服务');

    const downloadingHtml = renderToStaticMarkup(
      React.createElement(WelcomeOnboardingSplit, {
        selectedLaunchMode: 'ephemeral',
        onSelectLaunchMode: vi.fn(),
        probeResult: null,
        probingLocal: false,
        error: '临时边车提前退出 (code=1, signal=null): mode 0777',
        onSaveAndEnter: vi.fn(async () => {}),
        onExploreManualNodes: vi.fn(),
        onReinstallBootstrap: vi.fn(),
        bootstrapState: {
          status: 'downloading',
          progressPercent: 55,
          targetVersion: '0.2.2-rc.2',
          binaryPath: '',
          error: '',
        },
      }),
    );
    expect(downloadingHtml).toContain('正在下载服务…');
  });

  it('uses modal trigger for release notes and preserves monotonic progress without initial jump-back', () => {
    const updater = makeMockUpdater({
      desktopVersion: '0.2.0',
      channel: 'stable',
      checking: false,
      checkedAt: '',
      desktop: { status: 'idle', latestVersion: '0.2.0', mandatory: false, progressPercent: 0, releaseNotes: '', releaseUrl: '', error: '' },
      service: null,
      bootstrap: { status: 'ready', progressPercent: 100, targetVersion: '', binaryPath: '', error: '' },
    });

    const notesPanelHtml = renderToStaticMarkup(
      React.createElement(LinkedServiceUpdatePanel, {
        service: makeServiceInfo({
          releaseNotes: '> [!IMPORTANT]\n> 本版本新增特性\n\n### 新增特性\n- 支持 `VERDOR_HOME`',
        }),
        updater,
      }),
    );
    expect(notesPanelHtml).toContain('data-slot="linked-service-release-notes-btn"');
    expect(notesPanelHtml).not.toContain('<details');
    expect(notesPanelHtml).not.toContain('[!IMPORTANT]');

    const serviceZeroHtml = renderToStaticMarkup(
      React.createElement(LinkedServiceUpdatePanel, {
        service: makeServiceInfo({ status: 'downloading', progressPercent: 0 }),
        updater,
      }),
    );
    expect(serviceZeroHtml).toContain('width:0%');
    expect(serviceZeroHtml).not.toContain('width:10%');

    const bootstrapZeroHtml = renderToStaticMarkup(
      React.createElement(DaemonBootstrapBanner, {
        bootstrap: { status: 'downloading', progressPercent: 0, targetVersion: '0.2.5', binaryPath: '', error: '' },
        onRetryDownload: vi.fn(),
        onSelectLocalBinary: vi.fn(),
      }),
    );
    expect(bootstrapZeroHtml).toContain('width:0%');
    expect(bootstrapZeroHtml).not.toContain('width:12%');

    expect(clampPercentInt(undefined)).toBe(0);
    expect(clampPercentInt(123)).toBe(100);
    expect(resolveMonotonicUpdateProgress({ previousPercent: 0, incomingPercent: 1, stage: 'downloading' })).toBe(1);
    expect(resolveMonotonicUpdateProgress({ previousPercent: 42, incomingPercent: 0, stage: 'downloading' })).toBe(42);
    expect(resolveMonotonicUpdateProgress({ previousPercent: 42, incomingPercent: 15, stage: 'downloading' })).toBe(42);
    expect(resolveMonotonicUpdateProgress({ previousPercent: 88, incomingPercent: 0, stage: 'verifying' })).toBe(88);
    expect(resolveMonotonicUpdateProgress({ previousPercent: 88, incomingPercent: 0, stage: 'restarting' })).toBe(100);
    expect(ReleaseNotesDialog.displayName).toBe('ReleaseNotesDialog');
  });
});
