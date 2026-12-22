import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd() },
  nativeTheme: { shouldUseDarkColors: false },
  powerMonitor: { on: vi.fn(), removeListener: vi.fn() },
  shell: { openExternal: vi.fn(async () => undefined) },
  nativeImage: {
    createFromBuffer: (buf: Buffer) => ({
      isEmpty: () => buf.byteLength === 0,
      getSize: () => ({ width: 800, height: 600 }),
      resize: () => ({ toJPEG: () => Buffer.from([0xff, 0xd8, 0xff]), toPNG: () => Buffer.alloc(32) }),
      toJPEG: () => Buffer.from([0xff, 0xd8, 0xff]),
      toPNG: () => Buffer.alloc(32),
    }),
  },
  BrowserWindow: class {},
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) },
  WebContentsView: class {},
  session: { fromPartition: vi.fn() },
}));

vi.mock('electron-context-menu', () => ({ default: vi.fn(() => vi.fn()) }));

import type { ExternalWindowDofOverlayManager } from '../../../src/main/browser';
import {
  ComputerController,
  deriveWindowAppId,
  isDeniedComputerApp,
  matchInstalledApp,
  scanLinuxDesktopEntries,
  type ComputerAppLauncher,
  type ComputerControlWindowManager,
  type ComputerHelperTransport,
  type HelperHandshakeResult,
  type HelperWindowEntry,
  type InstalledDesktopApp,
} from '../../../src/main/computer';
import type { ComputerBridgeClient } from '../../../src/main/rpc/services/computer-bridge.service';
import type { ComputerCommandRequest__Output } from '../../../src/shared/gen/verdor/core/v1/ComputerCommandRequest';
import type { ComputerControlWindowState } from '../../../src/shared/types/computer';

const tempDirs: string[] = [];
const controllers: ComputerController[] = [];

function createTempDir(prefix = 'verdor-cu-auto-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (controllers.length > 0) {
    await controllers.pop()!.dispose('test_cleanup').catch(() => {});
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createMockOverlay() {
  return {
    isOverlayPositioningSupported: vi.fn(() => true),
    setExternalMode: vi.fn(),
    syncExternalBounds: vi.fn(),
    setExternalOccluded: vi.fn(),
    showTakeoverHint: vi.fn(),
    waitForExpandedReady: vi.fn(async () => true),
    triggerScanWave: vi.fn(),
    moveVirtualCursor: vi.fn(() => ({ durationMs: 10 })),
    pulseVirtualCursorClick: vi.fn(),
    dispose: vi.fn(),
    disposeAll: vi.fn(),
  } as unknown as ExternalWindowDofOverlayManager;
}

function createMockControlWindow() {
  let latest: ComputerControlWindowState = {
    visible: false,
    themePolarity: 'light',
    reducedMotion: false,
    state: 'idle',
    appName: '',
    statusText: '',
    canTakeover: false,
    canHandback: false,
    canStop: false,
    pendingConfirm: null,
  };
  const listeners = new Set<(confirmId: string, state: ComputerControlWindowState) => void>();
  const mgr = {
    updateState: vi.fn((next: ComputerControlWindowState) => {
      latest = next;
      if (next.pendingConfirm) {
        for (const fn of listeners) fn(next.pendingConfirm.confirmId, next);
      }
    }),
    isControlWindowFocused: vi.fn(() => false),
    getState: () => latest,
    destroy: vi.fn(),
    waitForConfirm: (): Promise<ComputerControlWindowState> => {
      if (latest.pendingConfirm) return Promise.resolve(latest);
      return new Promise((resolve) => {
        const fn = (_id: string, st: ComputerControlWindowState) => {
          listeners.delete(fn);
          resolve(st);
        };
        listeners.add(fn);
      });
    },
  };
  return mgr as unknown as ComputerControlWindowManager & typeof mgr;
}

function makeCmd(overrides: Partial<ComputerCommandRequest__Output>): ComputerCommandRequest__Output {
  return {
    requestId: 'req_auto_1',
    sessionId: 'sess_auto',
    turnId: 'turn_auto',
    leaseId: 'cu_lease_auto_1',
    controlEpoch: '1',
    operation: 'list_windows',
    payloadJson: '{}',
    includeImage: false,
    remainingMs: 10_000,
    ...overrides,
  };
}

describe('Autonomous Computer Use & App Launcher', () => {
  it('enforces app security denylist and parses Linux .desktop entries cleanly', () => {
    expect(isDeniedComputerApp('com.verdor.desktop', 'Verdor')).toBe(true);
    expect(isDeniedComputerApp('com.google.Chrome', 'Google Chrome')).toBe(true);
    expect(isDeniedComputerApp('org.kde.konsole', 'Konsole')).toBe(true);
    expect(isDeniedComputerApp('com.1password.1password', '1Password')).toBe(true);
    expect(isDeniedComputerApp('com.apple.systempreferences', 'System Settings')).toBe(true);
    expect(isDeniedComputerApp('com.apple.Notes', '备忘录')).toBe(false);
    expect(isDeniedComputerApp('net.netease.music', '网易云音乐')).toBe(false);

    expect(deriveWindowAppId({ appId: ' Com.Apple.Notes ', appName: 'Notes' })).toBe('com.apple.notes');
    expect(deriveWindowAppId({ appName: '网易云音乐' })).toBe('网易云音乐');

    const desktopDir = createTempDir('verdor-desktop-entries-');
    fs.writeFileSync(
      path.join(desktopDir, 'org.kde.kate.desktop'),
      [
        '[Desktop Entry]',
        'Type=Application',
        'Name=Kate',
        'Name[zh_CN]=Kate 文本编辑器',
        'StartupWMClass=kate',
        'Exec=kate %U',
      ].join('\n'),
    );
    fs.writeFileSync(
      path.join(desktopDir, 'hidden.desktop'),
      ['[Desktop Entry]', 'Type=Application', 'Name=HiddenApp', 'NoDisplay=true'].join('\n'),
    );

    const discovered = scanLinuxDesktopEntries([desktopDir]);
    expect(discovered).toHaveLength(1);
    expect(discovered[0]).toMatchObject({
      appId: 'org.kde.kate',
      displayName: 'Kate 文本编辑器',
      platform: 'linux',
    });

    const matched = matchInstalledApp(discovered, '', 'kate');
    expect(matched?.appId).toBe('org.kde.kate');
  });

  it('runs first-time per-app approval on select_window, remembers grant, and skips per-action confirmations', async () => {
    const allowedAppsOnDaemon: string[] = [];
    const openWindows: HelperWindowEntry[] = [
      {
        fingerprint: 'mac:100:1:10:1',
        alias: '备忘录 #10',
        appId: 'com.apple.Notes',
        appName: '备忘录',
        windowTitle: '产品规划',
        disambiguator: '窗口 #1',
        boundsDip: { x: 100, y: 100, width: 800, height: 600 },
        focused: false,
        occluded: true,
        isMinimized: false,
      },
      {
        fingerprint: 'mac:101:1:11:1',
        alias: 'Chrome #11',
        appId: 'com.google.Chrome',
        appName: 'Google Chrome',
        windowTitle: 'Sensitive',
        disambiguator: '窗口 #2',
        boundsDip: { x: 0, y: 0, width: 800, height: 600 },
        focused: false,
        occluded: false,
        isMinimized: false,
      },
    ];

    const hs: HelperHandshakeResult = {
      protocolVersion: 1,
      platform: 'darwin',
      arch: 'arm64',
      sessionType: 'aqua',
      helperVersion: '0.1.0',
      signingSubject: 'test',
      capabilities: {
        semanticRead: true,
        semanticWrite: true,
        singleWindowImage: true,
        overlayPositioning: true,
        independentStopReady: true,
        humanInputDetection: true,
        accessibilityPermission: 'granted',
        screenRecordingPermission: 'granted',
        missingRequirements: [],
      },
    };

    const helper: ComputerHelperTransport = {
      handshake: vi.fn(async () => hs),
      listWindows: vi.fn(async () => openWindows),
      bindWindow: vi.fn(async () => ({
        bound: true,
        targetAlias: '备忘录 #10',
        boundsDip: { x: 100, y: 100, width: 800, height: 600 },
        appName: '备忘录',
        windowTitle: '产品规划',
      })),
      observe: vi.fn(async () => ({
        snapshotId: 'snap_notes_1',
        targetAlive: true,
        frontmost: false,
        boundsDip: { x: 100, y: 100, width: 800, height: 600 },
        nodes: [{ ref: 'el_1', role: 'button', label: '新建', actions: ['press'] }],
        truncated: false,
        imagePngBase64: Buffer.from('fake-png-bytes').toString('base64'),
      })),
      act: vi.fn(async (p) => ({
        ok: true,
        delivery: (p.prepareOnly ? 'not_dispatched' : 'dispatched') as 'not_dispatched' | 'dispatched',
      })),
      cancel: vi.fn(async (p) => ({
        requestId: p.requestId,
        cancelled: true,
        delivery: 'not_dispatched' as const,
      })),
      pollWindowState: vi.fn(async () => ({
        alive: true,
        frontmost: false,
        boundsDip: { x: 100, y: 100, width: 800, height: 600 },
        screenLocked: false,
        userIntervened: false,
        interventionReason: '',
        isMinimized: false,
        occluded: true,
      })),
      release: vi.fn(async () => undefined),
      shutdown: vi.fn(async () => undefined),
    };

    const bridge = {
      isAttached: vi.fn(() => true),
      getControlStatus: vi.fn(async () => ({
        computerUseEnabled: true,
        imagesEnabled: true,
        localClientAttached: true,
        allowedApps: [...allowedAppsOnDaemon],
      })),
      prepareTurn: vi.fn(),
      startTurn: vi.fn(),
      sendLeaseState: vi.fn(),
      reportScreenLocked: vi.fn(),
    } as unknown as ComputerBridgeClient;

    const controlWindow = createMockControlWindow();
    const controller = new ComputerController({
      overlayManager: createMockOverlay(),
      controlWindow,
      helperClient: helper,
      bridge,
      lockDir: createTempDir(),
      pollIntervalMs: 60_000,
    });
    controllers.push(controller);
    controller.setConnectionContext({
      connected: true,
      isLocalTransport: true,
      computerUseEnabled: true,
      imagesEnabled: true,
    });

    // 1. list_windows 过滤黑名单应用并标注 authorized=false
    const listResp = await controller.handleDaemonCommand(makeCmd({ operation: 'list_windows' }));
    expect(listResp.ok).toBe(true);
    const listed = JSON.parse(listResp.resultJson || '{}') as {
      windows: Array<{ app_id: string; authorized: boolean }>;
    };
    expect(listed.windows).toHaveLength(1);
    expect(listed.windows[0]).toMatchObject({ app_id: 'com.apple.notes', authorized: false });

    // 2. 首次 select_window 触发 authorize_app 弹窗；允许后返回 newly_authorized_app_id，且遮挡不阻断绑定
    const confirmReady = controlWindow.waitForConfirm();
    const selectPromise = controller.handleDaemonCommand(
      makeCmd({
        requestId: 'req_sel_1',
        operation: 'select_window',
        payloadJson: JSON.stringify({ app_name: '备忘录' }),
      }),
    );
    const confirmWinState = await confirmReady;
    expect(confirmWinState.pendingConfirm?.sessionId).toBe('sess_auto');
    expect(confirmWinState.pendingConfirm?.actionKind).toBe('authorize_app');
    expect(confirmWinState.pendingConfirm?.appId).toBe('com.apple.notes');

    controller.handleControlWindowConfirmDecision(confirmWinState.pendingConfirm!.confirmId, 'allow_once');
    const selectResp = await selectPromise;
    expect(selectResp.ok).toBe(true);
    const selData = JSON.parse(selectResp.resultJson || '{}') as Record<string, unknown>;
    expect(selData.bound).toBe(true);
    expect(selData.newly_authorized_app_id).toBe('com.apple.notes');
    allowedAppsOnDaemon.push('com.apple.notes');

    vi.mocked(helper.pollWindowState).mockResolvedValueOnce({
      alive: false, boundsDip: null, screenLocked: false, uacActive: true, userIntervened: false,
      interventionReason: 'uac_elevation_prompt', frontmost: false, occluded: true, isMinimized: false,
    });
    const wait = await controller.handleDaemonCommand(makeCmd({ requestId: 'uac', operation: 'observe' }));
    expect(wait.errorCode).toBe('awaiting_elevation');
    expect(helper.release).not.toHaveBeenCalled();
    expect((await controller.getStatus()).activeLease?.reason).toBe('awaiting_elevation');

    // 3. 后续 observe（含单帧图）与 act 均免逐次确认直接完成
    const obsResp = await controller.handleDaemonCommand(
      makeCmd({ requestId: 'req_obs_1', operation: 'observe', includeImage: true }),
    );
    expect(obsResp.ok).toBe(true);
    expect(obsResp.imagePng && Buffer.from(obsResp.imagePng).byteLength).toBeGreaterThan(0);

    const actResp = await controller.handleDaemonCommand(
      makeCmd({
        requestId: 'req_act_1',
        operation: 'act',
        payloadJson: JSON.stringify({ snapshot: 'snap_notes_1', ref: 'el_1', action: 'press' }),
      }),
    );
    expect(actResp.ok).toBe(true);
    expect(actResp.delivery).toBe('COMPUTER_DELIVERY_OUTCOME_DISPATCHED');

    // 4. 在设置中撤销白名单后 refreshStatus 立即释放活跃租约
    allowedAppsOnDaemon.length = 0;
    const afterRevoke = await controller.refreshStatus('sess_auto');
    expect(afterRevoke.activeLease).toBeNull();
    expect(afterRevoke.allowedApps).toEqual([]);
  });

  it('launches unopened installed apps via open_app after first-time authorization and binds new window', async () => {
    const installedApp: InstalledDesktopApp = {
      appId: 'net.netease.music',
      displayName: '网易云音乐',
      aliases: ['NeteaseMusic'],
      launchTarget: '/Applications/NeteaseMusic.app',
      platform: 'darwin',
    };

    let launched = false;
    const appLauncher: ComputerAppLauncher = {
      findInstalledApp: vi.fn(async (q) =>
        q.appName?.includes('网易') || q.appId === 'net.netease.music' ? installedApp : null,
      ),
      launchApp: vi.fn(async () => {
        launched = true;
      }),
    };

    const helper: ComputerHelperTransport = {
      handshake: vi.fn(async () => ({
        protocolVersion: 1,
        platform: 'darwin',
        arch: 'arm64',
        sessionType: 'aqua',
        helperVersion: '0.1.0',
        signingSubject: 'test',
        capabilities: {
          semanticRead: true,
          semanticWrite: true,
          singleWindowImage: false,
          overlayPositioning: false,
          independentStopReady: true,
          humanInputDetection: false,
          accessibilityPermission: 'granted' as const,
          screenRecordingPermission: 'unsupported' as const,
          missingRequirements: [],
        },
      })),
      listWindows: vi.fn(async () =>
        launched
          ? [
              {
                fingerprint: 'mac:200:1:20:1',
                alias: '网易云音乐 #20',
                appId: 'net.netease.music',
                appName: '网易云音乐',
                windowTitle: '发现音乐',
                disambiguator: '窗口 #1',
                boundsDip: { x: 80, y: 80, width: 1000, height: 700 },
                focused: true,
                occluded: false,
                isMinimized: false,
              },
            ]
          : [],
      ),
      bindWindow: vi.fn(async () => ({
        bound: true,
        targetAlias: '网易云音乐 #20',
        boundsDip: { x: 80, y: 80, width: 1000, height: 700 },
        appName: '网易云音乐',
        windowTitle: '发现音乐',
      })),
      observe: vi.fn(),
      act: vi.fn(),
      cancel: vi.fn(),
      pollWindowState: vi.fn(async () => ({
        alive: true,
        frontmost: true,
        boundsDip: { x: 80, y: 80, width: 1000, height: 700 },
        screenLocked: false,
        userIntervened: false,
        interventionReason: '',
        isMinimized: false,
        occluded: false,
      })),
      release: vi.fn(async () => undefined),
      shutdown: vi.fn(async () => undefined),
    };

    const bridge = {
      isAttached: vi.fn(() => true),
      getControlStatus: vi.fn(async () => ({
        computerUseEnabled: true,
        imagesEnabled: false,
        localClientAttached: true,
        allowedApps: [],
      })),
      prepareTurn: vi.fn(),
      startTurn: vi.fn(),
      sendLeaseState: vi.fn(),
      reportScreenLocked: vi.fn(),
    } as unknown as ComputerBridgeClient;

    const controlWindow = createMockControlWindow();
    const controller = new ComputerController({
      overlayManager: createMockOverlay(),
      controlWindow,
      helperClient: helper,
      bridge,
      appLauncher,
      lockDir: createTempDir(),
      pollIntervalMs: 60_000,
      openAppPollIntervalMs: 50,
      openAppPollTimeoutMs: 1_000,
    });
    controllers.push(controller);
    controller.setConnectionContext({
      connected: true,
      isLocalTransport: true,
      computerUseEnabled: true,
      imagesEnabled: false,
    });

    // 1. 黑名单软件拒绝启动
    vi.mocked(appLauncher.findInstalledApp).mockResolvedValueOnce({ ...installedApp, requiresElevation: true });
    const preview = await controller.handleDaemonCommand(makeCmd({
      requestId: 'preview', operation: 'open_app', payloadJson: JSON.stringify({ app_name: installedApp.displayName }),
    }));
    expect(JSON.parse(preview.resultJson || '{}')).toMatchObject({
      launched: false, bound: false, requires_elevation: true,
    });
    expect(appLauncher.launchApp).not.toHaveBeenCalled();

    const deniedResp = await controller.handleDaemonCommand(
      makeCmd({
        requestId: 'req_open_denied',
        operation: 'open_app',
        payloadJson: JSON.stringify({ app_name: 'Google Chrome' }),
      }),
    );
    expect(deniedResp.ok).toBe(false);
    expect(deniedResp.errorCode).toBe('denied_target');

    // 2. 正常软件首次启动请求授权 -> 同意 -> 拉起 -> 轮询并自动绑定
    const confirmReady = controlWindow.waitForConfirm();
    const openPromise = controller.handleDaemonCommand(
      makeCmd({
        requestId: 'req_open_music',
        operation: 'open_app',
        payloadJson: JSON.stringify({ app_name: '网易云音乐' }),
      }),
    );
    const st = await confirmReady;
    expect(st.pendingConfirm?.sessionId).toBe('sess_auto');
    expect(st.pendingConfirm?.actionKind).toBe('authorize_app');
    controller.handleControlWindowConfirmDecision(st.pendingConfirm!.confirmId, 'allow_once');

    const openResp = await openPromise;
    expect(openResp.ok).toBe(true);
    const data = JSON.parse(openResp.resultJson || '{}') as Record<string, unknown>;
    expect(data).toMatchObject({
      launched: true,
      bound: true,
      app_id: 'net.netease.music',
      newly_authorized_app_id: 'net.netease.music',
    });
    expect(appLauncher.launchApp).toHaveBeenCalledTimes(1);
  });
});
