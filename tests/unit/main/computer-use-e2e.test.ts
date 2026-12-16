import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => process.cwd(),
  },
  nativeTheme: {
    shouldUseDarkColors: false,
  },
  powerMonitor: {
    on: vi.fn(),
    removeListener: vi.fn(),
  },
  shell: {
    openExternal: vi.fn(async () => undefined),
  },
  nativeImage: {
    createFromBuffer: (buf: Buffer) => {
      const wrap = (w: number, h: number) => ({
        isEmpty: () => buf.byteLength === 0,
        getSize: () => ({ width: w, height: h }),
        resize: ({ width, height }: { width: number; height: number }) => wrap(width, height),
        toJPEG: () => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]),
        toPNG: () => Buffer.alloc(64),
      });
      return wrap(800, 600);
    },
  },
  BrowserWindow: class {},
  screen: {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
  },
  WebContentsView: class {},
  session: {
    fromPartition: vi.fn(),
  },
}));

vi.mock('electron-context-menu', () => ({
  default: vi.fn(() => vi.fn()),
}));

import type { ExternalWindowDofOverlayManager } from '../../../src/main/browser';
import {
  ComputerController,
  ComputerHelperClient,
  computeSubmitTurnDigestSha256,
  type ComputerControlWindowManager,
  type ComputerHelperTransport,
  type HelperHandshakeResult,
  type HelperPollWindowStateResult,
} from '../../../src/main/computer';
import { DEFAULT_NODE_ID, type GrpcClientPool } from '../../../src/main/rpc/client-pool';
import {
  ComputerBridgeService,
  type ComputerBridgeClient,
  type ComputerBridgePrepareTurnParams,
  type ComputerBridgeStartTurnParams,
} from '../../../src/main/rpc/services/computer-bridge.service';
import type { ComputerCommandRequest__Output } from '../../../src/shared/gen/verdor/core/v1/ComputerCommandRequest';
import type { ComputerControlWindowState } from '../../../src/shared/types/computer';

const ROOT = process.cwd();
const FAKE_HELPER_PATH = path.resolve(ROOT, 'native/computer-helper/fake/fake-helper.mjs');
const MAC_ARCH_DIR = process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64';
const MAC_HELPER_BIN = path.resolve(
  ROOT,
  'resources/computer-helper',
  MAC_ARCH_DIR,
  'verdor-computer-helper',
);

const tempDirs: string[] = [];
const controllersToDispose: ComputerController[] = [];
const helpersToShutdown: ComputerHelperClient[] = [];

function createTempDir(prefix = 'verdor-cu-e2e-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (controllersToDispose.length > 0) {
    const ctrl = controllersToDispose.pop()!;
    await ctrl.dispose('test_cleanup').catch(() => {});
  }
  while (helpersToShutdown.length > 0) {
    const helper = helpersToShutdown.pop()!;
    await helper.shutdown('test_cleanup').catch(() => {});
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createMockOverlayManager(timeline: string[] = [], readyResult = true) {
  const manager = {
    isOverlayPositioningSupported: vi.fn(() => true),
    setExternalMode: vi.fn((slotKey: string) => {
      timeline.push(`overlay:setExternalMode:${slotKey.startsWith('pending:') ? 'pending' : 'final'}`);
    }),
    syncExternalBounds: vi.fn(),
    setExternalOccluded: vi.fn(),
    showTakeoverHint: vi.fn(),
    waitForExpandedReady: vi.fn(async (slotKey: string) => {
      timeline.push(
        `overlay:waitForExpandedReady:${slotKey.startsWith('pending:') ? 'pending' : 'final'}`,
      );
      return readyResult;
    }),
    triggerScanWave: vi.fn((slotKey: string) => {
      timeline.push(`overlay:triggerScanWave:${slotKey.startsWith('pending:') ? 'pending' : 'final'}`);
    }),
    moveVirtualCursor: vi.fn(() => {
      timeline.push('overlay:moveVirtualCursor');
      return { durationMs: 15 };
    }),
    pulseVirtualCursorClick: vi.fn(() => {
      timeline.push('overlay:pulseVirtualCursorClick');
    }),
    dispose: vi.fn((slotKey: string) => {
      timeline.push(`overlay:dispose:${slotKey.startsWith('pending:') ? 'pending' : 'final'}`);
    }),
    disposeAll: vi.fn(),
  };
  return manager as unknown as ExternalWindowDofOverlayManager & typeof manager;
}

function createMockControlWindow() {
  const updates: ComputerControlWindowState[] = [];
  const confirmListeners = new Set<(confirmId: string, state: ComputerControlWindowState) => void>();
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

  const manager = {
    updateState: vi.fn((next: ComputerControlWindowState) => {
      latest = next;
      updates.push(next);
      if (next.pendingConfirm) {
        for (const listener of confirmListeners) {
          listener(next.pendingConfirm.confirmId, next);
        }
      }
    }),
    isControlWindowFocused: vi.fn(() => false),
    getState: () => latest,
    destroy: vi.fn(),
    waitForPendingConfirm: (): Promise<string> => {
      if (latest.pendingConfirm) {
        return Promise.resolve(latest.pendingConfirm.confirmId);
      }
      return new Promise((resolve) => {
        const listener = (confirmId: string) => {
          confirmListeners.delete(listener);
          resolve(confirmId);
        };
        confirmListeners.add(listener);
      });
    },
    updates,
  };
  return manager as unknown as ComputerControlWindowManager & typeof manager;
}

function createMockBridge(timeline: string[] = []) {
  let seq = 0;
  const sentLeaseStates: Array<Record<string, unknown>> = [];

  const bridge = {
    isAttached: vi.fn(() => true),
    getControlStatus: vi.fn(async () => ({
      computerUseEnabled: true,
      imagesEnabled: false,
      localClientAttached: true,
    })),
    prepareTurn: vi.fn(async (params: ComputerBridgePrepareTurnParams) => {
      timeline.push('bridge:prepareTurn');
      seq += 1;
      return {
        prepareId: `prep_${seq}`,
        ok: true,
        commitTicket: `ticket_${params.clientCmdId}`,
        errorCode: '',
        errorMessage: '',
      };
    }),
    startTurn: vi.fn(async (params: ComputerBridgeStartTurnParams) => {
      timeline.push('bridge:startTurn');
      return {
        startId: `start_${seq}`,
        ok: true,
        leaseId: `lease_${seq}`,
        turnId: `turn_${params.clientCmdId}`,
        controlEpoch: '1',
        errorCode: '',
        errorMessage: '',
      };
    }),
    sendLeaseState: vi.fn((update: Record<string, unknown>) => {
      sentLeaseStates.push(update);
    }),
    reportScreenLocked: vi.fn(),
    sentLeaseStates,
  };
  return bridge as unknown as ComputerBridgeClient & typeof bridge;
}

function makeDaemonCmd(overrides: Partial<ComputerCommandRequest__Output>): ComputerCommandRequest__Output {
  return {
    requestId: 'req_1',
    sessionId: 'sess_test',
    turnId: 'turn_test',
    leaseId: 'lease_1',
    controlEpoch: '1',
    operation: 'observe',
    payloadJson: '{}',
    includeImage: false,
    remainingMs: 5000,
    ...overrides,
  };
}

describe('Computer Use E2E', () => {
  it('严格执行完全展开门控：未展开/光幕未就绪均阻止动画与发送消息，完全展开后严格按序触发', async () => {
    const baseHandshake: HelperHandshakeResult = {
      protocolVersion: 1,
      platform: process.platform,
      arch: process.arch,
      sessionType: 'aqua',
      helperVersion: '0.1.0-test',
      signingSubject: 'test',
      capabilities: {
        semanticRead: true,
        semanticWrite: true,
        singleWindowImage: false,
        overlayPositioning: true,
        independentStopReady: true,
        humanInputDetection: true,
        accessibilityPermission: 'granted',
        screenRecordingPermission: 'missing',
        missingRequirements: [],
      },
    };

    const unexpandedPollCases: Array<{
      label: string;
      poll: HelperPollWindowStateResult;
    }> = [
      {
        label: 'minimized',
        poll: {
          alive: true,
          frontmost: true,
          boundsDip: { x: 100, y: 120, width: 780, height: 560 },
          screenLocked: false,
          userIntervened: false,
          interventionReason: '',
          isMinimized: true,
          occluded: false,
        },
      },
      {
        label: 'occluded',
        poll: {
          alive: true,
          frontmost: true,
          boundsDip: { x: 100, y: 120, width: 780, height: 560 },
          screenLocked: false,
          userIntervened: false,
          interventionReason: '',
          isMinimized: false,
          occluded: true,
        },
      },
      {
        label: 'undersized',
        poll: {
          alive: true,
          frontmost: true,
          boundsDip: { x: 100, y: 120, width: 80, height: 60 },
          screenLocked: false,
          userIntervened: false,
          interventionReason: '',
          isMinimized: false,
          occluded: false,
        },
      },
    ];

    for (const tc of unexpandedPollCases) {
      const timeline: string[] = [];
      const overlay = createMockOverlayManager(timeline, true);
      const controlWindow = createMockControlWindow();
      const bridge = createMockBridge(timeline);
      const releaseSpy = vi.fn(async () => undefined);
      const helper: ComputerHelperTransport = {
        handshake: vi.fn(async () => baseHandshake),
        listWindows: vi.fn(async () => []),
        bindWindow: vi.fn(async () => {
          timeline.push('helper:bindWindow');
          return {
            bound: true,
            targetAlias: `ticket-${tc.label}`,
            boundsDip: tc.poll.boundsDip,
            appName: '工单客户端',
            windowTitle: '工单草稿',
          };
        }),
        observe: vi.fn(),
        act: vi.fn(),
        cancel: vi.fn(),
        pollWindowState: vi.fn(async () => {
          timeline.push('helper:pollWindowState');
          return tc.poll;
        }),
        release: releaseSpy,
        shutdown: vi.fn(async () => undefined),
      };

      const controller = new ComputerController({
        overlayManager: overlay,
        controlWindow,
        helperClient: helper,
        bridge,
        lockDir: createTempDir(),
      });
      controllersToDispose.push(controller);
      controller.setConnectionContext({
        connected: true,
        isLocalTransport: true,
        computerUseEnabled: true,
        imagesEnabled: false,
      });

      const res = await controller.startTurnWithWindow({
        sessionId: `sess_${tc.label}`,
        clientCmdId: `cmd_${tc.label}`,
        targetId: 'fp-1',
        targetAlias: '工单客户端 #a',
        targetFingerprint: 'fp-1',
        submitTurn: { prompt: '请读取工单说明', mentions: [] },
      });

      expect(res.ok, `${tc.label} should block start`).toBe(false);
      expect(res.errorCode).toBe('target_not_expanded');
      expect(overlay.setExternalMode).toHaveBeenCalledTimes(0);
      expect(overlay.triggerScanWave).toHaveBeenCalledTimes(0);
      expect(bridge.prepareTurn).toHaveBeenCalledTimes(0);
      expect(bridge.startTurn).toHaveBeenCalledTimes(0);
      expect(releaseSpy).toHaveBeenCalledTimes(1);
    }

    // 情况 2：目标窗口已展开但透明景深光幕未能就绪 -> 阻塞动画与发送并清理。
    {
      const timeline: string[] = [];
      const overlay = createMockOverlayManager(timeline, false);
      const controlWindow = createMockControlWindow();
      const bridge = createMockBridge(timeline);
      const releaseSpy = vi.fn(async () => undefined);
      const helper: ComputerHelperTransport = {
        handshake: vi.fn(async () => baseHandshake),
        listWindows: vi.fn(async () => []),
        bindWindow: vi.fn(async () => {
          timeline.push('helper:bindWindow');
          return {
            bound: true,
            targetAlias: '工单客户端 #a',
            boundsDip: { x: 100, y: 120, width: 780, height: 560 },
            appName: '工单客户端',
            windowTitle: '工单草稿',
          };
        }),
        observe: vi.fn(),
        act: vi.fn(),
        cancel: vi.fn(),
        pollWindowState: vi.fn(async () => {
          timeline.push('helper:pollWindowState');
          return {
            alive: true,
            frontmost: true,
            boundsDip: { x: 100, y: 120, width: 780, height: 560 },
            screenLocked: false,
            userIntervened: false,
            interventionReason: '',
            isMinimized: false,
            occluded: false,
          };
        }),
        release: releaseSpy,
        shutdown: vi.fn(async () => undefined),
      };

      const controller = new ComputerController({
        overlayManager: overlay,
        controlWindow,
        helperClient: helper,
        bridge,
        lockDir: createTempDir(),
      });
      controllersToDispose.push(controller);
      controller.setConnectionContext({
        connected: true,
        isLocalTransport: true,
        computerUseEnabled: true,
        imagesEnabled: false,
      });

      const res = await controller.startTurnWithWindow({
        sessionId: 'sess_overlay_not_ready',
        clientCmdId: 'cmd_overlay_not_ready',
        targetId: 'fp-1',
        targetAlias: '工单客户端 #a',
        targetFingerprint: 'fp-1',
        submitTurn: { prompt: '请读取工单说明', mentions: [] },
      });

      expect(res.ok).toBe(false);
      expect(res.errorCode).toBe('overlay_not_ready');
      expect(overlay.triggerScanWave).toHaveBeenCalledTimes(0);
      expect(bridge.prepareTurn).toHaveBeenCalledTimes(0);
      expect(bridge.startTurn).toHaveBeenCalledTimes(0);
      expect(overlay.dispose).toHaveBeenCalledTimes(1);
      expect(controlWindow.getState().visible).toBe(false);
      expect(releaseSpy).toHaveBeenCalledTimes(1);
    }

    // 情况 3：窗口与景深光幕均完全展开后，严格按序执行并触发扫屏动画与 Prepare -> Start。
    {
      const timeline: string[] = [];
      const overlay = createMockOverlayManager(timeline, true);
      const controlWindow = createMockControlWindow();
      const bridge = createMockBridge(timeline);
      const helper: ComputerHelperTransport = {
        handshake: vi.fn(async () => baseHandshake),
        listWindows: vi.fn(async () => []),
        bindWindow: vi.fn(async () => {
          timeline.push('helper:bindWindow');
          return {
            bound: true,
            targetAlias: '工单客户端 #a',
            boundsDip: { x: 100, y: 120, width: 780, height: 560 },
            appName: '工单客户端',
            windowTitle: '工单草稿',
          };
        }),
        observe: vi.fn(),
        act: vi.fn(),
        cancel: vi.fn(),
        pollWindowState: vi.fn(async () => {
          timeline.push('helper:pollWindowState');
          return {
            alive: true,
            frontmost: true,
            boundsDip: { x: 100, y: 120, width: 780, height: 560 },
            screenLocked: false,
            userIntervened: false,
            interventionReason: '',
            isMinimized: false,
            occluded: false,
          };
        }),
        release: vi.fn(async () => undefined),
        shutdown: vi.fn(async () => undefined),
      };

      const controller = new ComputerController({
        overlayManager: overlay,
        controlWindow,
        helperClient: helper,
        bridge,
        lockDir: createTempDir(),
      });
      controllersToDispose.push(controller);
      controller.setConnectionContext({
        connected: true,
        isLocalTransport: true,
        computerUseEnabled: true,
        imagesEnabled: false,
      });

      const res = await controller.startTurnWithWindow({
        sessionId: 'sess_expanded_ok',
        clientCmdId: 'cmd_expanded_ok',
        targetId: 'fp-1',
        targetAlias: '工单客户端 #a',
        targetFingerprint: 'fp-1',
        submitTurn: { prompt: '请读取工单说明', mentions: [] },
      });

      expect(res.ok).toBe(true);
      expect(timeline).toEqual([
        'helper:bindWindow',
        'helper:pollWindowState',
        'overlay:setExternalMode:pending',
        'overlay:waitForExpandedReady:pending',
        'bridge:prepareTurn',
        'bridge:startTurn',
        'overlay:setExternalMode:final',
        'overlay:dispose:pending',
        'overlay:waitForExpandedReady:final',
        'overlay:triggerScanWave:final',
      ]);
    }
  });

  it('通过真实 Helper 通道跑通 plan/0066 双同名工单窗、单次确认、接管、交还重读与停止全流程', async () => {
    const tmpDir = createTempDir('verdor-cu-ticket-');
    const stateFile = path.join(tmpDir, 'fake-helper-state.json');
    const lockDir = path.join(tmpDir, 'locks');

    const helper = new ComputerHelperClient({
      isPackaged: false,
      env: {
        ...process.env,
        VERDOR_COMPUTER_HELPER_PATH: FAKE_HELPER_PATH,
        VERDOR_FAKE_HELPER_STATE_FILE: stateFile,
      },
    });
    helpersToShutdown.push(helper);

    const timeline: string[] = [];
    const overlay = createMockOverlayManager(timeline, true);
    const controlWindow = createMockControlWindow();
    const bridge = createMockBridge(timeline);

    const handbackEvents: Array<boolean> = [];
    const controller = new ComputerController({
      overlayManager: overlay,
      controlWindow,
      helperClient: helper,
      bridge,
      lockDir,
      onHandbackHintChanged: (hint) => {
        handbackEvents.push(Boolean(hint));
      },
    });
    controllersToDispose.push(controller);
    controller.setConnectionContext({
      connected: true,
      isLocalTransport: true,
      computerUseEnabled: true,
      imagesEnabled: false,
    });

    const windows = await controller.listWindows();
    const sameTitleTickets = windows.filter(
      (w) => w.windowTitle === '工单草稿' && w.appName === '工单客户端',
    );
    expect(sameTitleTickets).toHaveLength(2);
    expect(sameTitleTickets[0]!.fingerprint).not.toBe(sameTitleTickets[1]!.fingerprint);
    expect(sameTitleTickets[0]!.disambiguatorLabel).not.toBe(
      sameTitleTickets[1]!.disambiguatorLabel,
    );

    const winA = sameTitleTickets.find((w) => w.fingerprint.endsWith(':w_ticket_a'))!;
    expect(winA).toBeDefined();

    const armed = await controller.armWindowForTurn({
      sessionId: 'sess_ticket',
      targetId: winA.targetId,
      alias: winA.alias,
      fingerprint: winA.fingerprint,
    });
    expect(armed.fingerprint).toBe(winA.fingerprint);

    const startRes = await controller.startTurnWithWindow({
      sessionId: 'sess_ticket',
      clientCmdId: 'cmd_ticket_1',
      targetId: winA.targetId,
      targetAlias: winA.alias,
      targetFingerprint: winA.fingerprint,
      submitTurn: { prompt: '请读取工单说明并改为已完成核验', mentions: [] },
    });
    expect(startRes.ok).toBe(true);
    expect(startRes.leaseId).toBeTruthy();
    const firstLeaseId = startRes.leaseId!;
    const firstTurnId = startRes.turnId!;

    // 1. 首次 observe：读出“说明”且密码控件完全脱敏。
    const obs1 = await controller.handleDaemonCommand(
      makeDaemonCmd({
        requestId: 'req_obs_1',
        sessionId: 'sess_ticket',
        turnId: firstTurnId,
        leaseId: firstLeaseId,
        controlEpoch: String(startRes.controlEpoch ?? 1),
        operation: 'observe',
      }),
    );
    expect(obs1.ok).toBe(true);
    const parsedObs1 = JSON.parse(obs1.resultJson || '{}') as {
      snapshot_id: string;
      nodes: Array<{ ref: string; role: string; label: string; value?: string; actions: string[] }>;
    };
    const descNode = parsedObs1.nodes.find((n) => n.label === '说明')!;
    const pwNode = parsedObs1.nodes.find((n) => n.label === '密码')!;
    expect(descNode.value).toBe('待审核草稿');
    expect(pwNode.role).toBe('password_field');
    expect(pwNode.value).toBeUndefined();
    expect(pwNode.actions).toEqual([]);

    // 2. 发起 set_value -> 进入 awaiting_confirmation -> 点击“仅此一次允许” -> 虚拟鼠标滑行 + 派发。
    const confirmPromise = controlWindow.waitForPendingConfirm();
    const actPromise = controller.handleDaemonCommand(
      makeDaemonCmd({
        requestId: 'req_act_1',
        sessionId: 'sess_ticket',
        turnId: firstTurnId,
        leaseId: firstLeaseId,
        controlEpoch: String(startRes.controlEpoch ?? 1),
        operation: 'act',
        payloadJson: JSON.stringify({
          snapshot: parsedObs1.snapshot_id,
          ref: descNode.ref,
          action: 'set_value',
          value: '已完成核验',
        }),
      }),
    );

    const confirmId = await confirmPromise;
    const statusDuringConfirm = await controller.getStatus('sess_ticket');
    expect(statusDuringConfirm.activeLease?.state).toBe('awaiting_confirmation');
    expect(statusDuringConfirm.pendingConfirm?.actionKind).toBe('set_value');
    expect(statusDuringConfirm.pendingConfirm?.proposedValue).toBe('已完成核验');

    controller.handleControlWindowConfirmDecision(confirmId, 'allow_once');
    const actRes = await actPromise;
    expect(actRes.ok).toBe(true);
    expect(actRes.delivery).toBe('COMPUTER_DELIVERY_OUTCOME_DISPATCHED');
    expect(overlay.moveVirtualCursor).toHaveBeenCalledTimes(1);
    expect(overlay.pulseVirtualCursorClick).toHaveBeenCalledTimes(1);

    // 3. 回读验证新值已生效。
    const obs2 = await controller.handleDaemonCommand(
      makeDaemonCmd({
        requestId: 'req_obs_2',
        sessionId: 'sess_ticket',
        turnId: firstTurnId,
        leaseId: firstLeaseId,
        controlEpoch: String(startRes.controlEpoch ?? 1),
        operation: 'observe',
      }),
    );
    expect(obs2.ok).toBe(true);
    const parsedObs2 = JSON.parse(obs2.resultJson || '{}') as typeof parsedObs1;
    expect(parsedObs2.nodes.find((n) => n.label === '说明')?.value).toBe('已完成核验');

    // 4. 用户接管：立即释放 helper 锁，展示交还横幅（初始 settling=true）。
    await controller.takeover(firstLeaseId);
    const afterTakeoverStatus = await controller.getStatus('sess_ticket');
    expect(afterTakeoverStatus.activeLease).toBeNull();
    expect(afterTakeoverStatus.handbackHint?.settling).toBe(true);
    expect(afterTakeoverStatus.handbackHint?.remainingSeconds).toBeGreaterThan(0);

    const stateAfterTakeover = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as {
      lock_held: boolean;
      counts: Record<string, number>;
      dispatches: Array<{ window_id: string; label: string; action: string }>;
    };
    expect(stateAfterTakeover.lock_held).toBe(false);
    expect(bridge.sentLeaseStates.some((s) => s.reason === 'user_takeover')).toBe(true);

    const prematureHandback = await controller.confirmHandback(firstLeaseId);
    expect(prematureHandback.ok).toBe(false);
    expect(prematureHandback.errorCode).toBe('handback_settling');

    // 5. Daemon 回合彻底收敛后解锁按钮 -> 明确点击交还并重新读取同窗新轮。
    controller.notifySessionTurnSettled('sess_ticket', firstTurnId);
    const settledStatus = await controller.getStatus('sess_ticket');
    expect(settledStatus.handbackHint?.settling).toBe(false);

    const handbackRes = await controller.confirmHandback(firstLeaseId);
    expect(handbackRes.ok).toBe(true);
    expect(bridge.startTurn).toHaveBeenCalledTimes(2);
    const handbackStartCall = bridge.startTurn.mock.calls[1]![0];
    expect(handbackStartCall.submitTurn.prompt).toContain('重新读取窗口当前状态');

    const statusNewTurn = await controller.getStatus('sess_ticket');
    const secondLeaseId = statusNewTurn.activeLease!.leaseId;
    const obsNewTurn = await controller.handleDaemonCommand(
      makeDaemonCmd({
        requestId: 'req_obs_3',
        sessionId: 'sess_ticket',
        turnId: statusNewTurn.activeLease!.turnId,
        leaseId: secondLeaseId,
        controlEpoch: String(statusNewTurn.activeLease!.controlEpoch),
        operation: 'observe',
      }),
    );
    expect(obsNewTurn.ok).toBe(true);

    // 6. 点击停止并校验另一扇窗口及“发送”按钮零派发。
    await controller.stop(secondLeaseId);
    const finalStatus = await controller.getStatus('sess_ticket');
    expect(finalStatus.activeLease).toBeNull();
    expect(finalStatus.handbackHint).toBeNull();
    expect(handbackEvents.length).toBeGreaterThan(0);

    const finalHelperState = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as typeof stateAfterTakeover;
    expect(finalHelperState.lock_held).toBe(false);
    expect(finalHelperState.counts['w_ticket_a:说明:set_value']).toBe(1);
    expect(finalHelperState.counts['w_ticket_a:发送:press'] ?? 0).toBe(0);
    expect(
      Object.keys(finalHelperState.counts).filter((k) => k.includes('w_ticket_b')),
    ).toHaveLength(0);
    expect(finalHelperState.dispatches.some((d) => d.window_id === 'w_ticket_b')).toBe(false);
  });

  it('支持确认前取消返回 NOT_DISPATCHED，以及投递后结果未知锁定当前租约（C2）', async () => {
    const tmpDir = createTempDir('verdor-cu-cancel-unknown-');
    const stateCancelFile = path.join(tmpDir, 'cancel-state.json');

    // A. 等待确认期间取消 -> NOT_DISPATCHED 且 0 次 OS 派发
    {
      const helper = new ComputerHelperClient({
        isPackaged: false,
        env: {
          ...process.env,
          VERDOR_COMPUTER_HELPER_PATH: FAKE_HELPER_PATH,
          VERDOR_FAKE_HELPER_STATE_FILE: stateCancelFile,
        },
      });
      helpersToShutdown.push(helper);
      const controller = new ComputerController({
        overlayManager: createMockOverlayManager(),
        controlWindow: createMockControlWindow(),
        helperClient: helper,
        bridge: createMockBridge(),
        lockDir: path.join(tmpDir, 'locks-cancel'),
      });
      controllersToDispose.push(controller);
      controller.setConnectionContext({
        connected: true,
        isLocalTransport: true,
        computerUseEnabled: true,
        imagesEnabled: false,
      });

      const start = await controller.startTurnWithWindow({
        sessionId: 'sess_cancel',
        clientCmdId: 'cmd_cancel',
        targetId: 'fake:41001:1734330001000:w_ticket_a',
        targetAlias: '工单客户端 #a',
        targetFingerprint: 'fake:41001:1734330001000:w_ticket_a',
        submitTurn: { prompt: '测试取消', mentions: [] },
      });
      const leaseId = start.leaseId!;
      const obs = await controller.handleDaemonCommand(
        makeDaemonCmd({
          requestId: 'req_obs_cancel',
          sessionId: 'sess_cancel',
          turnId: start.turnId ?? 'turn_cancel',
          leaseId,
          operation: 'observe',
        }),
      );
      const obsData = JSON.parse(obs.resultJson || '{}') as {
        snapshot_id: string;
        nodes: Array<{ ref: string; label: string }>;
      };
      const descRef = obsData.nodes.find((n) => n.label === '说明')!.ref;

      const controlWin = (controller as unknown as { controlWindow: ReturnType<typeof createMockControlWindow> })
        .controlWindow;
      const confirmReady = controlWin.waitForPendingConfirm();
      const actPromise = controller.handleDaemonCommand(
        makeDaemonCmd({
          requestId: 'req_act_to_cancel',
          sessionId: 'sess_cancel',
          turnId: start.turnId ?? 'turn_cancel',
          leaseId,
          operation: 'act',
          payloadJson: JSON.stringify({
            snapshot: obsData.snapshot_id,
            ref: descRef,
            action: 'set_value',
            value: '不该被写入',
          }),
        }),
      );
      await confirmReady;
      controller.handleDaemonCancel({
        requestId: 'req_act_to_cancel',
        leaseId,
        reason: 'timeout',
      });
      const cancelledResp = await actPromise;
      expect(cancelledResp.ok).toBe(false);
      expect(cancelledResp.delivery).toBe('COMPUTER_DELIVERY_OUTCOME_NOT_DISPATCHED');
      expect(cancelledResp.errorCode).toBe('canceled');

      await controller.stop(leaseId);
      const cancelState = JSON.parse(fs.readFileSync(stateCancelFile, 'utf8')) as {
        dispatches: unknown[];
      };
      expect(cancelState.dispatches).toHaveLength(0);
    }

    // B. 跨过派发点返回 delivery=unknown -> 租约转 unknown 并锁死后续请求
    {
      const stateUnknownFile = path.join(tmpDir, 'unknown-state.json');
      const helper = new ComputerHelperClient({
        isPackaged: false,
        env: {
          ...process.env,
          VERDOR_COMPUTER_HELPER_PATH: FAKE_HELPER_PATH,
          VERDOR_FAKE_HELPER_STATE_FILE: stateUnknownFile,
          VERDOR_FAKE_HELPER_SCENARIO: JSON.stringify({
            drop_response_after_dispatch: 'explicit_unknown',
          }),
        },
      });
      helpersToShutdown.push(helper);
      const controlWindow = createMockControlWindow();
      const controller = new ComputerController({
        overlayManager: createMockOverlayManager(),
        controlWindow,
        helperClient: helper,
        bridge: createMockBridge(),
        lockDir: path.join(tmpDir, 'locks-unknown'),
      });
      controllersToDispose.push(controller);
      controller.setConnectionContext({
        connected: true,
        isLocalTransport: true,
        computerUseEnabled: true,
        imagesEnabled: false,
      });

      const start = await controller.startTurnWithWindow({
        sessionId: 'sess_unknown',
        clientCmdId: 'cmd_unknown',
        targetId: 'fake:41001:1734330001000:w_ticket_a',
        targetAlias: '工单客户端 #a',
        targetFingerprint: 'fake:41001:1734330001000:w_ticket_a',
        submitTurn: { prompt: '测试 unknown 锁定', mentions: [] },
      });
      const leaseId = start.leaseId!;
      const obs = await controller.handleDaemonCommand(
        makeDaemonCmd({
          requestId: 'req_obs_unknown',
          sessionId: 'sess_unknown',
          turnId: start.turnId ?? 'turn_unknown',
          leaseId,
          operation: 'observe',
        }),
      );
      const obsData = JSON.parse(obs.resultJson || '{}') as {
        snapshot_id: string;
        nodes: Array<{ ref: string; label: string }>;
      };
      const saveBtnRef = obsData.nodes.find((n) => n.label === '暂存')!.ref;

      const confirmPromise = controlWindow.waitForPendingConfirm();
      const actPromise = controller.handleDaemonCommand(
        makeDaemonCmd({
          requestId: 'req_act_unknown',
          sessionId: 'sess_unknown',
          turnId: start.turnId ?? 'turn_unknown',
          leaseId,
          operation: 'act',
          payloadJson: JSON.stringify({
            snapshot: obsData.snapshot_id,
            ref: saveBtnRef,
            action: 'press',
          }),
        }),
      );
      const confirmId = await confirmPromise;
      controller.handleControlWindowConfirmDecision(confirmId, 'allow_once');
      const unknownResp = await actPromise;
      expect(unknownResp.ok).toBe(false);
      expect(unknownResp.delivery).toBe('COMPUTER_DELIVERY_OUTCOME_UNKNOWN');
      expect(unknownResp.errorCode).toBe('delivery_unknown');

      const lockedStatus = await controller.getStatus('sess_unknown');
      expect(lockedStatus.activeLease?.state).toBe('unknown');

      const blockedRetry = await controller.handleDaemonCommand(
        makeDaemonCmd({
          requestId: 'req_retry_while_unknown',
          sessionId: 'sess_unknown',
          turnId: start.turnId ?? 'turn_unknown',
          leaseId,
          operation: 'observe',
        }),
      );
      expect(blockedRetry.ok).toBe(false);
      expect(blockedRetry.errorCode).toBe('delivery_unknown');
      expect(blockedRetry.delivery).toBe('COMPUTER_DELIVERY_OUTCOME_NOT_DISPATCHED');

      const unknownState = JSON.parse(fs.readFileSync(stateUnknownFile, 'utf8')) as {
        dispatches: unknown[];
      };
      expect(unknownState.dispatches).toHaveLength(1);
    }
  });

  it('履行 C4 fail-closed 与无定位降级：缺少停止入口拒启，Wayland 无贴窗坐标仍保留控制胶囊', async () => {
    const tmpDir = createTempDir('verdor-cu-c4-');

    // A. missing_stop_entry -> fail-closed 拒绝启动与动画
    {
      const helper = new ComputerHelperClient({
        isPackaged: false,
        env: {
          ...process.env,
          VERDOR_COMPUTER_HELPER_PATH: FAKE_HELPER_PATH,
          VERDOR_FAKE_HELPER_SCENARIO: JSON.stringify({ missing_stop_entry: true }),
        },
      });
      helpersToShutdown.push(helper);
      const overlay = createMockOverlayManager();
      const bridge = createMockBridge();
      const controller = new ComputerController({
        overlayManager: overlay,
        controlWindow: createMockControlWindow(),
        helperClient: helper,
        bridge,
        lockDir: path.join(tmpDir, 'locks-nostop'),
      });
      controllersToDispose.push(controller);
      controller.setConnectionContext({
        connected: true,
        isLocalTransport: true,
        computerUseEnabled: true,
        imagesEnabled: false,
      });

      const res = await controller.startTurnWithWindow({
        sessionId: 'sess_nostop',
        clientCmdId: 'cmd_nostop',
        targetId: 'fake:41001:1734330001000:w_ticket_a',
        targetAlias: '工单客户端 #a',
        targetFingerprint: 'fake:41001:1734330001000:w_ticket_a',
        submitTurn: { prompt: '请操作', mentions: [] },
      });
      expect(res.ok).toBe(false);
      expect(res.errorCode).toBe('independent_stop_entry_missing');
      expect(overlay.setExternalMode).toHaveBeenCalledTimes(0);
      expect(overlay.triggerScanWave).toHaveBeenCalledTimes(0);
      expect(bridge.prepareTurn).toHaveBeenCalledTimes(0);
    }

    // B. wayland_no_bounds -> 不创建外部光幕，但保留独立非激活控制胶囊与停止能力
    {
      const helper = new ComputerHelperClient({
        isPackaged: false,
        env: {
          ...process.env,
          VERDOR_COMPUTER_HELPER_PATH: FAKE_HELPER_PATH,
          VERDOR_FAKE_HELPER_SCENARIO: JSON.stringify({ wayland_no_bounds: true }),
        },
      });
      helpersToShutdown.push(helper);
      const overlay = createMockOverlayManager();
      const controlWindow = createMockControlWindow();
      const bridge = createMockBridge();
      const controller = new ComputerController({
        overlayManager: overlay,
        controlWindow,
        helperClient: helper,
        bridge,
        lockDir: path.join(tmpDir, 'locks-wayland'),
      });
      controllersToDispose.push(controller);
      controller.setConnectionContext({
        connected: true,
        isLocalTransport: true,
        computerUseEnabled: true,
        imagesEnabled: false,
      });

      const res = await controller.startTurnWithWindow({
        sessionId: 'sess_wayland',
        clientCmdId: 'cmd_wayland',
        targetId: 'fake:41001:1734330001000:w_ticket_a',
        targetAlias: '工单客户端 #a',
        targetFingerprint: 'fake:41001:1734330001000:w_ticket_a',
        submitTurn: { prompt: '请操作', mentions: [] },
      });
      expect(res.ok).toBe(true);
      expect(overlay.setExternalMode).toHaveBeenCalledTimes(0);
      expect(overlay.triggerScanWave).toHaveBeenCalledTimes(0);
      expect(controlWindow.getState().visible).toBe(true);
      expect(controlWindow.getState().canStop).toBe(true);
    }
  });

  it('拒绝 SSH / Direct TLS / Hub E2EE 及非本地开关连接附着 ComputerBridgeService（C3）', async () => {
    const attachSpy = vi.fn();
    const getStatusSpy = vi.fn();
    let currentKind: 'uds' | 'ssh_tunnel' | 'hub_zk_relay' | 'direct_tls' = 'uds';

    const fakePool = {
      get: vi.fn(() => ({
        nodeId: DEFAULT_NODE_ID,
        dialed: { kind: currentKind, targetKind: currentKind },
        buildMetadata: vi.fn(),
        buildCallOptions: vi.fn(),
        computer: {
          attachComputerClient: attachSpy,
          getComputerControlStatus: getStatusSpy,
        },
      })),
    } as unknown as GrpcClientPool;

    const service = new ComputerBridgeService(fakePool);

    // 1. 即便底层是 UDS，isLocalTransport=false 也必须拒绝。
    currentKind = 'uds';
    service.start(DEFAULT_NODE_ID, false);
    expect(service.isAttached()).toBe(false);
    expect(attachSpy).not.toHaveBeenCalled();

    // 2. 远程或中继传输即便传入 true 也必须拒绝附着与查询。
    for (const remoteKind of ['ssh_tunnel', 'hub_zk_relay', 'direct_tls'] as const) {
      currentKind = remoteKind;
      service.start(DEFAULT_NODE_ID, true);
      expect(service.isAttached()).toBe(false);
      expect(attachSpy).not.toHaveBeenCalled();
      await expect(service.getControlStatus('sess_remote')).rejects.toThrow('非本地安全连接');
      expect(getStatusSpy).not.toHaveBeenCalled();
    }

    // 3. ComputerController 在非本地态 fail-closed 拒绝启动。
    const controller = new ComputerController({
      overlayManager: createMockOverlayManager(),
      controlWindow: createMockControlWindow(),
      helperClient: {
        handshake: vi.fn(),
        listWindows: vi.fn(async () => []),
        bindWindow: vi.fn(),
        observe: vi.fn(),
        act: vi.fn(),
        cancel: vi.fn(),
        pollWindowState: vi.fn(),
        release: vi.fn(),
        shutdown: vi.fn(),
      },
      bridge: service,
      lockDir: createTempDir(),
    });
    controllersToDispose.push(controller);
    controller.setConnectionContext({
      connected: true,
      isLocalTransport: false,
      computerUseEnabled: true,
      imagesEnabled: false,
    });

    expect(await controller.listWindows()).toEqual([]);
    const blockedStart = await controller.startTurnWithWindow({
      sessionId: 'sess_remote',
      clientCmdId: 'cmd_remote',
      targetId: 'fp-1',
      targetAlias: '远程窗口',
      targetFingerprint: 'fp-1',
      submitTurn: { prompt: '请操作', mentions: [] },
    });
    expect(blockedStart.ok).toBe(false);
    expect(blockedStart.errorCode).toBe('unavailable');
  });

  it('确保 Go Daemon 与 TypeScript computeSubmitTurnDigestSha256 跨语言字节级一致', () => {
    const goldenPayload = {
      prompt: '请读取工单说明并核验：#42',
      mentions: ['@ticket-a', 'notes.md'],
      modelProvider: 'anthropic',
      modelId: 'claude-sonnet-4',
      isDecisionReply: true,
      attachments: [
        {
          kind: 'ATTACHMENT_KIND_IMAGE' as const,
          name: 'preview.png',
          mimeType: 'image/png',
          localPath: '/tmp/preview.png',
          sizeBytes: 11,
          data: Buffer.from('verdor-img!', 'utf8'),
        },
        {
          kind: 'ATTACHMENT_KIND_FILE_LINK' as const,
          name: 'spec.txt',
          mimeType: 'text/plain',
          localPath: '/tmp/spec.txt',
          sizeBytes: '2048',
          data: new Uint8Array(0),
        },
      ],
    };

    const tsDigest = computeSubmitTurnDigestSha256(goldenPayload);
    expect(tsDigest).toBe('0b5ce86402e598bf50b1069123f0b28473e9e8bacb88b7cd64c7d270b21b6728');
    expect(computeSubmitTurnDigestSha256(goldenPayload)).toBe(tsDigest);

    // 单字节变化必须导致摘要变化
    const mutated = {
      ...goldenPayload,
      attachments: [
        {
          ...goldenPayload.attachments[0]!,
          data: Buffer.from('verdor-img?', 'utf8'),
        },
        goldenPayload.attachments[1]!,
      ],
    };
    expect(computeSubmitTurnDigestSha256(mutated)).not.toBe(tsDigest);
    expect(computeSubmitTurnDigestSha256(null)).toMatch(/^[0-9a-f]{64}$/);
  });

  it.runIf(process.platform === 'darwin' && fs.existsSync(MAC_HELPER_BIN))(
    'macOS 已编译原生 Swift 辅助程序真实管道握手与优雅退出冒烟测试',
    async () => {
      const client = new ComputerHelperClient({
        isPackaged: false,
        appPath: ROOT,
      });
      helpersToShutdown.push(client);

      const hs = await client.handshake();
      expect(hs.protocolVersion).toBe(1);
      expect(hs.platform).toBe('darwin');
      expect(hs.arch).toBe(process.arch === 'arm64' ? 'arm64' : 'x64');
      expect(hs.helperVersion).toBe('0.1.0');
      expect(hs.capabilities.independentStopReady).toBe(true);

      await client.shutdown('e2e_smoke_done');
    },
  );

  it('切走焦点与遮挡不暂停（自动隐藏贴窗光幕）、单击弹轻提醒、双击接管，且主窗前台隐藏顶部胶囊由 DockedRim 承接', async () => {
    const baseHandshake: HelperHandshakeResult = {
      protocolVersion: 1,
      platform: process.platform,
      arch: process.arch,
      sessionType: 'aqua',
      helperVersion: '0.1.0-test',
      signingSubject: 'test',
      capabilities: {
        semanticRead: true,
        semanticWrite: true,
        singleWindowImage: false,
        overlayPositioning: true,
        independentStopReady: true,
        humanInputDetection: true,
        accessibilityPermission: 'granted',
        screenRecordingPermission: 'missing',
        missingRequirements: [],
      },
    };

    let pollState: HelperPollWindowStateResult = {
      alive: true,
      frontmost: true,
      boundsDip: { x: 100, y: 120, width: 780, height: 560 },
      screenLocked: false,
      userIntervened: false,
      interventionReason: '',
      isMinimized: false,
      occluded: false,
      humanClickHintSeq: 0,
      humanClickPointDip: null,
    };

    let mainForeground = true;
    const overlay = createMockOverlayManager();
    const controlWindow = createMockControlWindow();
    const bridge = createMockBridge();

    const helper: ComputerHelperTransport = {
      handshake: vi.fn(async () => baseHandshake),
      listWindows: vi.fn(async () => []),
      bindWindow: vi.fn(async () => ({
        bound: true,
        targetAlias: '测试窗口 #1',
        boundsDip: { x: 100, y: 120, width: 780, height: 560 },
        appName: '备忘录',
        windowTitle: '周会草稿',
      })),
      observe: vi.fn(async () => ({
        snapshotId: 'snap_bg_1',
        targetAlive: true,
        frontmost: pollState.frontmost,
        boundsDip: pollState.boundsDip,
        nodes: [
          {
            ref: 'ref_btn_1',
            role: 'button',
            label: '暂存',
            actions: ['press'],
            boundsDip: { x: 200, y: 200, width: 80, height: 32 },
          },
        ],
        truncated: false,
      })),
      act: vi.fn(async (params) => ({
        ok: true,
        delivery: (params.prepareOnly ? 'not_dispatched' : 'dispatched') as 'not_dispatched' | 'dispatched',
        boundsDip: { x: 200, y: 200, width: 80, height: 32 },
        actionPointDip: { x: 240, y: 216 },
      })),
      cancel: vi.fn(async (p) => ({
        requestId: p.requestId,
        cancelled: true,
        delivery: 'not_dispatched' as const,
      })),
      pollWindowState: vi.fn(async () => pollState),
      release: vi.fn(async () => undefined),
      shutdown: vi.fn(async () => undefined),
    };

    const controller = new ComputerController({
      overlayManager: overlay,
      controlWindow,
      helperClient: helper,
      bridge,
      lockDir: createTempDir('verdor-cu-bg-'),
      pollIntervalMs: 60_000,
      isMainWindowForeground: () => mainForeground,
    });
    controllersToDispose.push(controller);
    controller.setConnectionContext({
      connected: true,
      isLocalTransport: true,
      computerUseEnabled: true,
      imagesEnabled: false,
    });

    const startRes = await controller.startTurnWithWindow({
      sessionId: 'sess_bg',
      clientCmdId: 'cmd_bg_1',
      targetId: 'mac:1:1:10:1',
      targetAlias: '备忘录 #10',
      targetFingerprint: 'mac:1:1:10:1',
      submitTurn: { prompt: '后台操作测试', mentions: [] },
    });
    expect(startRes.ok).toBe(true);
    const leaseId = startRes.leaseId!;

    // 1. 主窗口在前台可见时：顶部外部悬浮胶囊保持隐藏（visible: false）。
    expect(controlWindow.getState().visible).toBe(false);

    // 2. 主窗口切去后台/最小化：外部非激活控制浮窗立即显示，且不抢焦点。
    mainForeground = false;
    controller.setMainWindowForeground(false);
    expect(controlWindow.getState().visible).toBe(true);
    expect(controlWindow.getState().state).toBe('active');

    // 3. 再切回主窗口前台：外部顶部胶囊立刻隐藏，改由输入舱 DockedRim 承接确认。
    mainForeground = true;
    controller.setMainWindowForeground(true);
    expect(controlWindow.getState().visible).toBe(false);

    // 4. 焦点离开目标软件且目标窗被其他软件遮挡：轮询与观察均绝不暂停，仅自动隐藏贴窗光幕防穿透。
    pollState = {
      ...pollState,
      frontmost: false,
      occluded: true,
    };
    await (controller as unknown as { pollActiveWindowOnce: () => Promise<void> }).pollActiveWindowOnce();
    expect((await controller.getStatus('sess_bg')).activeLease?.state).toBe('active');
    expect(overlay.setExternalOccluded).toHaveBeenCalledWith(expect.stringContaining(leaseId), true);

    const bgObs = await controller.handleDaemonCommand(
      makeDaemonCmd({
        requestId: 'req_obs_bg',
        sessionId: 'sess_bg',
        turnId: startRes.turnId!,
        leaseId,
        operation: 'observe',
      }),
    );
    expect(bgObs.ok).toBe(true);

    // 5. 后台状态执行 act，由主窗口 DockedRim 通道 respondConfirmation 完成本地一次一确认并成功派发。
    const actPromise = controller.handleDaemonCommand(
      makeDaemonCmd({
        requestId: 'req_act_bg',
        sessionId: 'sess_bg',
        turnId: startRes.turnId!,
        leaseId,
        operation: 'act',
        payloadJson: JSON.stringify({
          snapshot: 'snap_bg_1',
          ref: 'ref_btn_1',
          action: 'press',
        }),
      }),
    );
    await new Promise((r) => setTimeout(r, 20));
    const pendingSnap = await controller.getStatus('sess_bg');
    expect(pendingSnap.pendingConfirm?.confirmId).toBeTruthy();
    // 主窗在前台，顶部浮窗仍然保持隐藏！
    expect(controlWindow.getState().visible).toBe(false);
    const confirmRes = controller.respondConfirmation(
      pendingSnap.pendingConfirm!.confirmId,
      'allow_once',
    );
    expect(confirmRes.ok).toBe(true);
    const actResp = await actPromise;
    expect(actResp.ok).toBe(true);

    // 6. 目标窗恢复可见并在窗口内首次人工单击：仅在共享光幕弹出轻提醒，绝不暂停。
    pollState = {
      ...pollState,
      frontmost: true,
      occluded: false,
      humanClickHintSeq: 1,
      humanClickPointDip: { x: 260, y: 240 },
    };
    await (controller as unknown as { pollActiveWindowOnce: () => Promise<void> }).pollActiveWindowOnce();
    expect((await controller.getStatus('sess_bg')).activeLease?.state).toBe('active');
    expect(overlay.showTakeoverHint).toHaveBeenCalledWith(
      expect.stringContaining(leaseId),
      expect.stringContaining('再点一次'),
      160,
      120,
    );

    // 7. 窗口内双击（human_double_click_takeover）：平稳交出控制权并保留 120 秒交还提醒。
    pollState = {
      ...pollState,
      userIntervened: true,
      interventionReason: 'human_double_click_takeover',
    };
    await (controller as unknown as { pollActiveWindowOnce: () => Promise<void> }).pollActiveWindowOnce();
    const afterDoubleClick = await controller.getStatus('sess_bg');
    expect(afterDoubleClick.activeLease).toBeNull();
    expect(afterDoubleClick.handbackHint?.reason).toBe('human_double_click_takeover');
  });
});
