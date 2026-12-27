import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  screen: {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getAllDisplays: () => [],
    getPrimaryDisplay: () => ({ id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }),
  },
}));

import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';
import {
  clampBoundsToDisplays,
  computePopoverBounds,
  computeRelativePointerVector,
  PluginPopoverWindowController,
  PluginWindowDragController,
  PluginWindowPlacementStore,
  PluginWindowPointerTracker,
  POINTER_IDLE_STOP_MS,
  type DisplayLike,
  type DraggableWindowLike,
} from '../../../src/main/plugin-window';

describe('混合 DPI 跨屏拖拽、多屏重投影、无头象限 Popover 与权限受控 PointerTracker', () => {
  let tmpRoot: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-pw-sub-'));
  });

  afterEach(() => {
    vi.useRealTimers();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('混合 DPI 跨屏拖拽严格走 setPosition 并在跨缩放屏/display-metrics-changed 时重锁 setContentSize + 贴边吸附', () => {
    const primary: DisplayLike = { id: 'd1', workArea: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 };
    const hiDpi: DisplayLike = { id: 'd2', workArea: { x: 1920, y: 0, width: 1600, height: 900 }, scaleFactor: 1.5 };
    let cursor = { x: 1850, y: 300 };
    let nowMs = 1000;

    const dragStates: Array<{ phase: string; dx: number; dy: number; dockedEdge: string | null }> = [];
    const bounds = { x: 1800, y: 260, width: 120, height: 130 };
    const win: DraggableWindowLike & { setBounds?: ReturnType<typeof vi.fn> } = {
      isDestroyed: () => false,
      getBounds: () => ({ ...bounds }),
      getContentSize: () => [120, 130],
      setPosition: vi.fn((x: number, y: number) => {
        bounds.x = x;
        bounds.y = y;
      }),
      setContentSize: vi.fn((w: number, h: number) => {
        bounds.width = w;
        bounds.height = h;
      }),
      setBounds: vi.fn(),
    };

    const controller = new PluginWindowDragController({
      now: () => nowMs,
      screenApi: {
        getCursorScreenPoint: () => cursor,
        getAllDisplays: () => [primary, hiDpi],
        getPrimaryDisplay: () => primary,
        getDisplayNearestPoint: (pt) => (pt.x >= 1920 ? hiDpi : primary),
      },
    });

    controller.startDrag('k1', {
      win,
      preset: 'overlay',
      snapToEdge: true,
      onDragState: (s) => dragStates.push({ phase: s.phase, dx: s.dx, dy: s.dy, dockedEdge: s.dockedEdge }),
    });

    // 跨入 1.5x 缩放副屏且靠近右侧边缘
    nowMs += 16;
    cursor = { x: 3440, y: 320 };
    controller.stepDrag('k1');

    expect(win.setBounds).not.toHaveBeenCalled();
    expect(win.setPosition).toHaveBeenCalled();
    expect(win.setContentSize).toHaveBeenCalledWith(120, 130, false);

    // 触发 display-metrics-changed 再次重锁逻辑宽高
    controller.handleDisplayMetricsChanged();
    expect(win.setContentSize).toHaveBeenCalledTimes(2);

    // 松手贴右边吸附
    const endState = controller.endDrag('k1');
    expect(endState?.dockedEdge).toBe('right');
    expect(bounds.x).toBe(hiDpi.workArea.x + hiDpi.workArea.width - 120);
    expect(dragStates[0]?.phase).toBe('start');
    controller.dispose();
  });

  it('外接显示器拔出重投影钳位至主屏 workArea，且 DesktopPreferences.pluginWindows 严格白名单清洗', () => {
    const primary: DisplayLike = { id: 'p1', workArea: { x: 0, y: 0, width: 1440, height: 900 } };
    // 窗口原本在已拔出的右副屏 (x=2500, width=1800)
    const reprojectedPanel = clampBoundsToDisplays(
      { x: 2500, y: -80, width: 1800, height: 1200 },
      [primary],
      'panel',
      primary,
    );
    expect(reprojectedPanel.width).toBeLessThanOrEqual(Math.floor(1440 * 0.85));
    expect(reprojectedPanel.height).toBeLessThanOrEqual(Math.floor(900 * 0.85));
    expect(reprojectedPanel.y).toBeGreaterThanOrEqual(0);
    expect(reprojectedPanel.x).toBeLessThan(1440);

    const store = new DesktopStore(resolveVerdorPaths({ verdorRootDir: tmpRoot, isolated: true }));
    const defaults = store.loadPreferences();
    const dirty = sanitizePreferences(
      {
        pluginWindows: {
          placements: {
            'd1::pet::mascot': {
              displayId: 'p1',
              normX: 2.5,
              normY: -0.4,
              width: 10,
              height: 9999,
              dockedEdge: 'right',
              // @ts-expect-error 验证未知敏感字段被白名单剔除
              apiKey: 'secret-must-drop',
            },
          },
          suppressedAutoPopupPlugins: ['d1::ci', 'd1::ci', ''],
          overlaysHidden: true,
        },
      },
      defaults,
    );

    expect(dirty.pluginWindows?.placements?.['d1::pet::mascot']).toEqual({
      displayId: 'p1',
      normX: 1,
      normY: 0,
      width: 48,
      height: 3840,
      dockedEdge: 'right',
    });
    expect(dirty.pluginWindows?.suppressedAutoPopupPlugins).toEqual(['d1::ci']);
    expect(dirty.pluginWindows?.overlaysHidden).toBe(true);

    const placementStore = new PluginWindowPlacementStore(store, 0);
    placementStore.scheduleSavePlacement('d1', 'pet', 'wardrobe', {
      displayId: 'p1',
      normX: 0.5,
      normY: 0.5,
      width: 520,
      height: 640,
    });
    expect(placementStore.getPlacement('d1', 'pet', 'wardrobe')?.width).toBe(520);
    placementStore.dispose();
  });

  it('独立无头 Popover 按屏幕象限自动翻转锚定（零主浮窗原点跳动）且失焦自动隐藏', () => {
    const workArea = { x: 0, y: 0, width: 1440, height: 900 };
    // 浮窗贴顶边 -> 空间不足，自动翻转至下方
    const topEdge = computePopoverBounds({ x: 600, y: 12, width: 120, height: 120 }, workArea, null, 'auto');
    expect(topEdge.placement).toBe('bottom');
    expect(topEdge.bounds.y).toBeGreaterThanOrEqual(132);

    // 浮窗在右下角 -> 自动在上方且水平钳位在工作区内
    const bottomRight = computePopoverBounds({ x: 1300, y: 760, width: 120, height: 120 }, workArea, null, 'auto');
    expect(bottomRight.placement).toBe('top');
    expect(bottomRight.bounds.x + bottomRight.bounds.width).toBeLessThanOrEqual(1440 - 8);

    const emitter = new EventEmitter();
    const hideMock = vi.fn();
    const popWin = Object.assign(emitter, {
      isDestroyed: () => false,
      setBounds: vi.fn(),
      setAlwaysOnTop: vi.fn(),
      show: vi.fn(),
      hide: hideMock,
      destroy: vi.fn(),
      webContents: Object.assign(new EventEmitter(), {
        id: 88,
        send: vi.fn(),
        setWindowOpenHandler: vi.fn(),
        isDestroyed: () => false,
      }),
    });
    const controller = new PluginPopoverWindowController({
      preloadPath: '/tmp/plugin-window.cjs',
      loadWindowPage: vi.fn(),
      createBrowserWindow: (_opts: BrowserWindowConstructorOptions) => popWin as unknown as BrowserWindow,
    });
    controller.show({
      ownerKey: 'node-A::pet::mascot',
      anchorBounds: { x: 1300, y: 760, width: 120, height: 120 },
      workArea,
      payload: {
        nodeId: 'node-A',
        pluginId: 'pet',
        pluginDisplayName: '幽篁灵',
        windowKey: 'mascot',
        workspaceRoot: '',
        sessionId: '',
        document: { viewId: 'pop', layoutHash: 'h', dataRev: 1, title: '', subtitle: '', stateJson: '{}', footerActions: [] },
        palette: 'qinqi',
        theme: 'dark',
        motionMode: 'full',
        reducedMotion: false,
        locale: 'zh-CN',
      },
    });
    popWin.emit('blur');
    expect(hideMock).toHaveBeenCalledTimes(1);
    controller.dispose();
  });

  it('PointerTracker 严格校验 window:pointer_vector 授权、12 点 0° 极角无绝对坐标且 2.5s 静止自动停表', () => {
    vi.useFakeTimers();
    let cursor = { x: 160, y: 60 }; // 正上方 (center = 160, 160) -> 0°
    let nowMs = 5_000;
    const tracker = new PluginWindowPointerTracker({
      cursorSource: { getCursorScreenPoint: () => cursor },
      now: () => nowMs,
      intervalMs: 50,
    });

    const vectors: Array<{ angleDeg: number; normalizedDistance: number; inDeadzone: boolean }> = [];
    // 未授权强制拒绝
    expect(
      tracker.subscribe(
        {
          key: 'k1',
          getBounds: () => ({ x: 100, y: 100, width: 120, height: 120 }),
          isVisible: () => true,
          onVector: (v) => vectors.push(v),
        },
        false,
      ),
    ).toBe(false);
    expect(tracker.isTimerRunning()).toBe(false);

    // 授权后正常推送且结果绝不含绝对像素坐标字段
    expect(
      tracker.subscribe(
        {
          key: 'k1',
          getBounds: () => ({ x: 100, y: 100, width: 120, height: 120 }),
          isVisible: () => true,
          onVector: (v) => vectors.push(v),
        },
        true,
      ),
    ).toBe(true);
    expect(tracker.isTimerRunning()).toBe(true);

    tracker.tick();
    expect(vectors[0]).toEqual({ angleDeg: 0, normalizedDistance: expect.any(Number), inDeadzone: false });
    expect(Object.keys(vectors[0]!).sort()).toEqual(['angleDeg', 'inDeadzone', 'normalizedDistance']);

    // 3 点钟方向为 90°，中心 <= 1px 落入死区
    expect(computeRelativePointerVector({ x: 260, y: 160 }, { x: 100, y: 100, width: 120, height: 120 }).angleDeg).toBe(90);
    expect(computeRelativePointerVector({ x: 160.5, y: 160.5 }, { x: 100, y: 100, width: 120, height: 120 })).toEqual({
      angleDeg: 0,
      normalizedDistance: 0,
      inDeadzone: true,
    });

    // 光标静止超过 2.5s：先下发一次 inDeadzone:true 回正呼吸，再停掉高频表，光标再次移动自动唤醒
    nowMs += POINTER_IDLE_STOP_MS + 100;
    tracker.tick();
    expect(tracker.isTimerRunning()).toBe(false);
    expect(vectors.at(-1)).toEqual({ angleDeg: 0, normalizedDistance: 1, inDeadzone: true });

    // 光标恢复移动后低频唤醒巡检自动重启高频采样
    cursor = { x: 200, y: 120 };
    nowMs += 500;
    vi.advanceTimersByTime(500);
    expect(tracker.isTimerRunning()).toBe(true);
    tracker.dispose();
  });

  it('拖拽心跳看门狗：静止按住不断连、移动且心跳失联超时自动结束拖拽根治粘鼠', () => {
    const primary: DisplayLike = { id: 'd1', workArea: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 };
    let cursor = { x: 500, y: 500 };
    let nowMs = 10_000;
    const bounds = { x: 440, y: 440, width: 120, height: 130 };
    const win: DraggableWindowLike = {
      isDestroyed: () => false,
      getBounds: () => ({ ...bounds }),
      getContentSize: () => [120, 130],
      setPosition: vi.fn((x: number, y: number) => {
        bounds.x = x;
        bounds.y = y;
      }),
      setContentSize: vi.fn(),
    };
    const phases: string[] = [];
    const controller = new PluginWindowDragController({
      now: () => nowMs,
      screenApi: {
        getCursorScreenPoint: () => cursor,
        getAllDisplays: () => [primary],
        getPrimaryDisplay: () => primary,
      },
    });
    controller.startDrag('pet', {
      win,
      preset: 'overlay',
      snapToEdge: false,
      movementHeartbeatTimeoutMs: 450,
      onDragState: (s) => phases.push(s.phase),
    });

    // 1. 按住不动 2s 绝不误释放
    nowMs += 2_000;
    controller.stepDrag('pet');
    expect(controller.isDragging('pet')).toBe(true);

    // 2. 正常移动并持续上报心跳 -> 继续流畅拖拽
    cursor = { x: 560, y: 520 };
    controller.heartbeatDrag('pet');
    nowMs += 100;
    controller.stepDrag('pet');
    expect(controller.isDragging('pet')).toBe(true);

    // 3. 丢失 pointerup 后光标继续移动超过 8px 且超过 450ms 无心跳 -> 自动 endDrag 释放
    nowMs += 500;
    cursor = { x: 640, y: 560 };
    controller.stepDrag('pet');
    expect(controller.isDragging('pet')).toBe(false);
    expect(phases.at(-1)).toBe('end');
    controller.dispose();
  });
});
