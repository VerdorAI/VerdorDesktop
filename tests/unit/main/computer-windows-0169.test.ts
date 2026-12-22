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
  DesktopAppLauncher,
  matchInstalledApp,
  normalizeElevatedExeName,
  parseDesktopShortcut,
  type ComputerAppLauncher,
  type ComputerControlWindowManager,
  type ComputerHelperTransport,
  type HelperHandshakeResult,
  type HelperPollWindowStateResult,
  type HelperWindowEntry,
  type InstalledDesktopApp,
} from '../../../src/main/computer';
import type { ComputerBridgeClient } from '../../../src/main/rpc/services/computer-bridge.service';
import type { ComputerCommandRequest__Output } from '../../../src/shared/gen/verdor/core/v1/ComputerCommandRequest';
import type { ComputerControlWindowState } from '../../../src/shared/types/computer';

const tempDirs: string[] = [];
const controllers: ComputerController[] = [];

afterEach(async () => {
  while (controllers.length > 0) await controllers.pop()!.dispose('test_cleanup').catch(() => {});
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function makeCmd(overrides: Partial<ComputerCommandRequest__Output>): ComputerCommandRequest__Output {
  return {
    requestId: 'req_0169_1',
    sessionId: 'sess_0169',
    turnId: 'turn_0169',
    leaseId: 'cu_lease_0169',
    controlEpoch: '1',
    operation: 'select_window',
    payloadJson: '{}',
    includeImage: false,
    remainingMs: 10_000,
    ...overrides,
  };
}

function createHarness(opts: {
  windows?: HelperWindowEntry[];
  elevated?: string[];
  installed?: InstalledDesktopApp[];
  pollIntervalMs?: number;
  initialPoll?: Partial<HelperPollWindowStateResult>;
}) {
  const lockDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-cu-0169-'));
  tempDirs.push(lockDir);
  const elevatedSet = new Set((opts.elevated ?? []).map(normalizeElevatedExeName));
  let pollState: HelperPollWindowStateResult = {
    alive: true,
    frontmost: true,
    boundsDip: { x: 100, y: 100, width: 900, height: 600 },
    screenLocked: false,
    uacActive: false,
    userIntervened: false,
    interventionReason: '',
    isMinimized: false,
    occluded: false,
    ...opts.initialPoll,
  };
  let latestControlState: ComputerControlWindowState | null = null;
  const controlWindow = {
    updateState: vi.fn((next: ComputerControlWindowState) => {
      latestControlState = next;
    }),
    isControlWindowFocused: vi.fn(() => false),
    destroy: vi.fn(),
  } as unknown as ComputerControlWindowManager & { updateState: ReturnType<typeof vi.fn> };

  const overlay = {
    isOverlayPositioningSupported: vi.fn(() => true),
    setExternalMode: vi.fn(),
    syncExternalBounds: vi.fn(),
    setExternalOccluded: vi.fn(),
    showTakeoverHint: vi.fn(),
    waitForExpandedReady: vi.fn(async () => true),
    triggerScanWave: vi.fn(),
    moveVirtualCursor: vi.fn(() => ({ durationMs: 0 })),
    pulseVirtualCursorClick: vi.fn(),
    dispose: vi.fn(),
    disposeAll: vi.fn(),
  } as unknown as ExternalWindowDofOverlayManager & { setExternalOccluded: ReturnType<typeof vi.fn> };

  const helper: ComputerHelperTransport = {
    handshake: vi.fn(async (): Promise<HelperHandshakeResult> => ({
      protocolVersion: 1,
      platform: 'win32',
      arch: 'x64',
      sessionType: 'console',
      helperVersion: '0.1.0',
      signingSubject: 'test',
      capabilities: {
        semanticRead: true,
        semanticWrite: true,
        singleWindowImage: false,
        overlayPositioning: true,
        independentStopReady: true,
        humanInputDetection: true,
        accessibilityPermission: 'granted',
        screenRecordingPermission: 'granted',
        missingRequirements: [],
        platform: 'win32',
      },
    })),
    listWindows: vi.fn(async () => opts.windows ?? []),
    hasElevatedApp: vi.fn((name: string) => {
      const norm = normalizeElevatedExeName(name);
      return norm.length > 0 && elevatedSet.has(norm);
    }),
    bindWindow: vi.fn(async () => ({
      bound: true,
      targetAlias: 'Notepad #1',
      boundsDip: { x: 100, y: 100, width: 900, height: 600 },
      appName: 'notepad.exe',
      windowTitle: 'Untitled',
    })),
    observe: vi.fn(async () => ({
      snapshotId: 'snap_1',
      targetAlive: true,
      frontmost: true,
      boundsDip: { x: 100, y: 100, width: 900, height: 600 },
      nodes: [{ ref: 'r_btn', role: 'button', label: '确定', actions: ['press'], boundsDip: { x: 120, y: 120, width: 60, height: 30 } }],
      truncated: false,
    })),
    act: vi.fn(async () => ({ ok: true, delivery: 'dispatched' as const })),
    cancel: vi.fn(async () => ({ requestId: '', cancelled: true, delivery: 'not_dispatched' as const })),
    pollWindowState: vi.fn(async () => pollState),
    release: vi.fn(async () => undefined),
    shutdown: vi.fn(async () => undefined),
  };

  const bridge = {
    isAttached: vi.fn(() => true),
    getControlStatus: vi.fn(async () => ({
      computerUseEnabled: true,
      imagesEnabled: false,
      localClientAttached: true,
      allowedApps: ['notepad.exe'],
    })),
    prepareTurn: vi.fn(),
    startTurn: vi.fn(),
    sendLeaseState: vi.fn(),
    reportScreenLocked: vi.fn(),
  } as unknown as ComputerBridgeClient & { sendLeaseState: ReturnType<typeof vi.fn> };

  const installed = opts.installed ?? [];
  const appLauncher: ComputerAppLauncher = {
    findInstalledApp: vi.fn(async (q) => matchInstalledApp(installed, q.appId ?? '', q.appName ?? '')),
    launchApp: vi.fn(async () => undefined),
  };

  const controller = new ComputerController({
    overlayManager: overlay,
    controlWindow,
    helperClient: helper,
    bridge,
    appLauncher,
    lockDir,
    pollIntervalMs: opts.pollIntervalMs ?? 60_000,
    openAppPollIntervalMs: 10,
    openAppPollTimeoutMs: 40,
  });
  controllers.push(controller);
  controller.setConnectionContext({
    connected: true,
    isLocalTransport: true,
    computerUseEnabled: true,
    imagesEnabled: false,
  });

  return {
    controller,
    helper,
    bridge,
    overlay,
    controlWindow,
    appLauncher,
    setPoll: (next: Partial<HelperPollWindowStateResult>) => {
      pollState = { ...pollState, ...next };
    },
    getControlState: () => latestControlState,
  };
}

const sampleWin: HelperWindowEntry = {
  fingerprint: 'win:42:100:1a',
  alias: 'notepad.exe #1a',
  appId: 'notepad.exe',
  appName: 'notepad.exe',
  windowTitle: 'Untitled',
  disambiguator: 'hwnd=0x1a',
  boundsDip: { x: 100, y: 100, width: 900, height: 600 },
  focused: true,
  occluded: false,
};

describe('BUG 0169 · Windows UAC 等待、快捷方式安全与高权窗口诊断', () => {
  it('校验桌面 .lnk RunAsUser、扩展黑名单与平分时保留 requiresElevation', async () => {
    const link = { Link: 'C:\\Users\\Public\\Desktop\\工具.lnk', Target: 'C:\\Apps\\Editor.exe', Flags: 0x2001 };
    expect(parseDesktopShortcut(link)).toMatchObject({
      appId: 'editor.exe',
      displayName: '工具',
      requiresElevation: true,
      shortcutTarget: link.Target,
    });
    expect(parseDesktopShortcut({ ...link, Flags: 1 })?.requiresElevation).toBe(false);

    for (const exe of [
      'cmd', 'conhost', 'PowerShell', 'pwsh', 'wscript', 'cscript', 'mshta', 'rundll32',
      'regsvr32', 'msiexec', 'certutil', 'bitsadmin', 'schtasks', 'wsl', 'wslhost',
      'git-bash', 'git-cmd', 'mintty', 'cygwin', 'msys2', 'consent', 'credentialuibroker',
    ]) {
      expect(parseDesktopShortcut({ ...link, Target: `C:\\Apps\\${exe}.exe` })).toBeNull();
    }
    for (const badTarget of [
      '\\\\host\\share\\app.exe',
      'C:\\Apps\\..\\app.exe',
      'C:\\PROGRA~1\\App\\app.exe',
      'C:\\Apps\\x.cmd',
      'C:\\Apps\\x:app.exe',
    ]) {
      expect(parseDesktopShortcut({ ...link, Target: badTarget })).toBeNull();
    }

    // Get-StartApps 条目排在桌面 .lnk 之前且同分命中时，不得覆盖掉 requiresElevation: true
    const matched = matchInstalledApp(
      [
        {
          appId: '{6d809377-6af0-444b-8957-a3773f02200e}\\vendor\\editor.exe',
          displayName: '工具',
          aliases: ['工具'],
          launchTarget: '{6D809377-6AF0-444B-8957-A3773F02200E}\\Vendor\\Editor.exe',
          platform: 'win32',
        },
        parseDesktopShortcut(link)!,
      ],
      '',
      '工具',
    );
    expect(matched?.requiresElevation).toBe(true);
    expect(matched?.shortcutTarget).toBe('C:\\Apps\\Editor.exe');

    // StartApps GUID 路径式 AppID 归一化
    expect(normalizeElevatedExeName('{6D809377-6AF0-444B-8957-A3773F02200E}\\Vendor\\Editor.exe')).toBe('editor');
    expect(normalizeElevatedExeName('Editor.exe')).toBe('editor');

    // 启动前同步拒绝黑名单或路径畸形的 shortcutTarget
    const winLauncher = new DesktopAppLauncher('win32');
    await expect(
      winLauncher.launchApp({
        appId: 'editor.exe',
        displayName: '工具',
        aliases: ['工具'],
        launchTarget: 'C:\\Users\\Public\\Desktop\\工具.lnk',
        shortcutTarget: 'C:\\Windows\\System32\\wsl.exe',
        requiresElevation: false,
        platform: 'win32',
      }),
    ).rejects.toThrow();
  });

  it('后台轮询进入与退出 UAC 等待态不误报人工接管，同步浮窗且 act 立即重探恢复', async () => {
    const h = createHarness({ windows: [sampleWin], pollIntervalMs: 80 });
    const sel = await h.controller.handleDaemonCommand(makeCmd({ operation: 'select_window', payloadJson: JSON.stringify({ app_id: 'notepad.exe' }) }));
    expect(sel.ok).toBe(true);
    const obs1 = await h.controller.handleDaemonCommand(makeCmd({ requestId: 'obs1', operation: 'observe' }));
    expect(obs1.ok).toBe(true);

    // UAC 弹出：后台轮询进入 awaiting_elevation，隐藏光幕、同步浮窗文案、不触发 paused_by_human
    h.setPoll({ alive: false, uacActive: true, screenLocked: false, userIntervened: false, interventionReason: 'uac_elevation_prompt' });
    await vi.waitFor(async () => {
      expect((await h.controller.getStatus()).activeLease).toMatchObject({ state: 'active', reason: 'awaiting_elevation' });
    }, { timeout: 800, interval: 20 });
    expect(h.overlay.setExternalOccluded).toHaveBeenCalledWith(expect.any(String), true);
    expect(h.getControlState()?.statusText).toContain('管理员权限');
    expect(h.bridge.sendLeaseState).not.toHaveBeenCalledWith(expect.objectContaining({ state: 'COMPUTER_CONTROL_STATE_PAUSED_BY_HUMAN' }));

    const actDuringUac = await h.controller.handleDaemonCommand(
      makeCmd({ requestId: 'act_uac', operation: 'act', payloadJson: JSON.stringify({ snapshot: 'snap_1', ref: 'r_btn', action: 'press' }) }),
    );
    expect(actDuringUac).toMatchObject({ ok: false, errorCode: 'awaiting_elevation' });

    // UAC 刚关闭：不等下一轮定时轮询，act 主动重探立即解除等待态并引导重新 observe（stale_snapshot）
    h.setPoll({ alive: true, uacActive: false, screenLocked: false, userIntervened: false, interventionReason: '' });
    const actAfterUac = await h.controller.handleDaemonCommand(
      makeCmd({ requestId: 'act_after', operation: 'act', payloadJson: JSON.stringify({ snapshot: 'snap_1', ref: 'r_btn', action: 'press' }) }),
    );
    expect(actAfterUac).toMatchObject({ ok: false, errorCode: 'stale_snapshot' });
    expect((await h.controller.getStatus()).activeLease?.reason).not.toBe('awaiting_elevation');

    const obs2 = await h.controller.handleDaemonCommand(makeCmd({ requestId: 'obs2', operation: 'observe' }));
    expect(obs2.ok).toBe(true);
  });

  it('快捷方式名与 exe 名不一致时 select_window/open_app 及提权退租均返回 elevated_target', async () => {
    const shortcutApp = parseDesktopShortcut({
      Link: 'C:\\Users\\Public\\Desktop\\工具.lnk',
      Target: 'C:\\Apps\\Editor.exe',
      Flags: 0x2000,
    })!;
    const h = createHarness({
      windows: [sampleWin],
      elevated: ['{6D809377-6AF0-444B-8957-A3773F02200E}\\Vendor\\Editor.exe'],
      installed: [shortcutApp],
    });

    const sel = await h.controller.handleDaemonCommand(
      makeCmd({ requestId: 'sel_elev', operation: 'select_window', payloadJson: JSON.stringify({ app_name: '工具' }) }),
    );
    expect(sel).toMatchObject({ ok: false, errorCode: 'elevated_target' });

    const open = await h.controller.handleDaemonCommand(
      makeCmd({ requestId: 'open_elev', operation: 'open_app', payloadJson: JSON.stringify({ app_name: '工具' }) }),
    );
    expect(open).toMatchObject({ ok: false, errorCode: 'elevated_target' });

    // 已绑定窗口运行期提权变为不可访问高权窗时，observe 精确回报 elevated_target 而非 target_lost
    const bindRes = await h.controller.handleDaemonCommand(
      makeCmd({ requestId: 'bind_ok', operation: 'select_window', payloadJson: JSON.stringify({ app_id: 'notepad.exe' }) }),
    );
    expect(bindRes.ok).toBe(true);
    h.setPoll({ alive: false, screenLocked: false, uacActive: false, userIntervened: true, interventionReason: 'elevated_target' });
    const obsElev = await h.controller.handleDaemonCommand(makeCmd({ requestId: 'obs_elev', operation: 'observe' }));
    expect(obsElev).toMatchObject({ ok: false, errorCode: 'elevated_target' });
    expect(h.bridge.sendLeaseState).toHaveBeenCalledWith(expect.objectContaining({ reason: 'elevated_target' }));
  });

  it('真锁屏与双击人工接管保持 fail-closed 立即触发 paused_by_human', async () => {
    const h1 = createHarness({ windows: [sampleWin], pollIntervalMs: 80 });
    await h1.controller.handleDaemonCommand(makeCmd({ operation: 'select_window', payloadJson: JSON.stringify({ app_id: 'notepad.exe' }) }));
    h1.setPoll({ alive: false, screenLocked: true, uacActive: false, userIntervened: true, interventionReason: 'screen_locked' });
    await vi.waitFor(async () => {
      expect((await h1.controller.getStatus()).activeLease).toBeNull();
    }, { timeout: 800, interval: 20 });
    expect(h1.bridge.sendLeaseState).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'COMPUTER_CONTROL_STATE_PAUSED_BY_HUMAN', reason: 'screen_locked' }),
    );

    const h2 = createHarness({ windows: [sampleWin], pollIntervalMs: 80 });
    await h2.controller.handleDaemonCommand(makeCmd({ operation: 'select_window', payloadJson: JSON.stringify({ app_id: 'notepad.exe' }) }));
    h2.setPoll({ alive: true, screenLocked: false, uacActive: false, userIntervened: true, interventionReason: 'human_double_click_takeover' });
    await vi.waitFor(async () => {
      expect((await h2.controller.getStatus()).activeLease).toBeNull();
    }, { timeout: 800, interval: 20 });
    expect(h2.bridge.sendLeaseState).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'COMPUTER_CONTROL_STATE_PAUSED_BY_HUMAN', reason: 'human_double_click_takeover' }),
    );
  });
});
