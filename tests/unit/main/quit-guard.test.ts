import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuitGuardState } from '@shared/contracts/desktop-api';

const { mockMenuBuildFromTemplate, mockMenuSetApplicationMenu, mockAppQuit } = vi.hoisted(() => ({
  mockMenuBuildFromTemplate: vi.fn((template: unknown[]) => ({ template })),
  mockMenuSetApplicationMenu: vi.fn(),
  mockAppQuit: vi.fn(),
}));

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  const appEmitter = new EventEmitter();
  return {
    app: Object.assign(appEmitter, {
      name: '幽篁 · Verdor',
      quit: mockAppQuit,
    }),
    Menu: {
      buildFromTemplate: mockMenuBuildFromTemplate,
      setApplicationMenu: mockMenuSetApplicationMenu,
    },
    webContents: {
      getAllWebContents: () => [],
    },
  };
});

import {
  DEFAULT_QUIT_CONFIRM_ANIMATION_MS,
  DEFAULT_QUIT_DOUBLE_TAP_WINDOW_MS,
  DEFAULT_QUIT_HOLD_DURATION_MS,
  QuitGuardController,
  isQuitCancelEscapeInput,
  isQuitReleaseInput,
  isQuitShortcutInput,
  setupApplicationMenu,
} from '../../../src/main/app';

describe('Main · 键盘退出快捷键防误触状态机（QuitGuardController）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T16:00:00.000Z'));
    mockMenuBuildFromTemplate.mockClear();
    mockMenuSetApplicationMenu.mockClear();
    mockAppQuit.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('跨平台按键输入判定', () => {
    it('macOS 仅匹配 Meta+Q 且排除多余修饰键', () => {
      expect(
        isQuitShortcutInput(
          {
            type: 'keyDown',
            key: 'q',
            code: 'KeyQ',
            isAutoRepeat: false,
            meta: true,
            control: false,
            alt: false,
            shift: false,
          },
          'darwin',
        ),
      ).toBe(true);

      expect(
        isQuitShortcutInput(
          {
            type: 'keyDown',
            key: 'q',
            code: 'KeyQ',
            isAutoRepeat: false,
            meta: false,
            control: true,
            alt: false,
            shift: false,
          },
          'darwin',
        ),
      ).toBe(false);

      expect(
        isQuitShortcutInput(
          {
            type: 'keyDown',
            key: 'q',
            code: 'KeyQ',
            isAutoRepeat: false,
            meta: true,
            control: false,
            alt: false,
            shift: true,
          },
          'darwin',
        ),
      ).toBe(false);
    });

    it('Windows/Linux 仅匹配 Ctrl+Q 并正确识别释放键与 Escape', () => {
      expect(
        isQuitShortcutInput(
          {
            type: 'keyDown',
            key: 'q',
            code: 'KeyQ',
            isAutoRepeat: false,
            meta: false,
            control: true,
            alt: false,
            shift: false,
          },
          'win32',
        ),
      ).toBe(true);

      expect(
        isQuitReleaseInput(
          {
            type: 'keyUp',
            key: 'Meta',
            code: 'MetaLeft',
            isAutoRepeat: false,
            meta: false,
            control: false,
            alt: false,
            shift: false,
          },
          'darwin',
        ),
      ).toBe(true);

      expect(
        isQuitReleaseInput(
          {
            type: 'keyUp',
            key: 'Control',
            code: 'ControlLeft',
            isAutoRepeat: false,
            meta: false,
            control: false,
            alt: false,
            shift: false,
          },
          'linux',
        ),
      ).toBe(true);

      expect(
        isQuitCancelEscapeInput({
          type: 'keyDown',
          key: 'Escape',
          code: 'Escape',
          isAutoRepeat: false,
          meta: false,
          control: false,
          alt: false,
          shift: false,
        }),
      ).toBe(true);
    });
  });

  describe('双模式确认与 macOS 边界防护', () => {
    function createHarness(options?: { platform?: 'darwin' | 'win32' | 'linux'; visible?: boolean }) {
      const states: QuitGuardState[] = [];
      const onConfirmQuit = vi.fn();
      let visible = options?.visible ?? true;
      const controller = new QuitGuardController({
        platform: options?.platform ?? 'darwin',
        hasVisibleWindow: () => visible,
        onStateChange: (state) => states.push(state),
        onConfirmQuit,
      });
      return {
        controller,
        states,
        onConfirmQuit,
        setVisible: (v: boolean) => {
          visible = v;
        },
      };
    }

    it('单次误触 ⌘Q 后松开进入 armed，超时自动取消且不退出', () => {
      const { controller, states, onConfirmQuit } = createHarness();

      controller.handleKeyDown(false);
      expect(controller.getPhase()).toBe('holding');
      expect(states.at(-1)?.phase).toBe('holding');

      vi.advanceTimersByTime(120);
      controller.handleKeyUp();
      expect(controller.getPhase()).toBe('armed');
      expect(states.at(-1)?.phase).toBe('armed');

      vi.advanceTimersByTime(DEFAULT_QUIT_DOUBLE_TAP_WINDOW_MS);
      expect(controller.getPhase()).toBe('idle');
      expect(states.at(-1)?.phase).toBe('idle');
      expect(onConfirmQuit).not.toHaveBeenCalled();

      controller.dispose();
    });

    it('确认窗口内连按两次 ⌘Q 立即进入 quitting 并播放收尾动效后退出', () => {
      const { controller, states, onConfirmQuit } = createHarness();

      controller.handleKeyDown(false);
      vi.advanceTimersByTime(100);
      controller.handleKeyUp();
      expect(controller.getPhase()).toBe('armed');

      vi.advanceTimersByTime(350);
      controller.handleKeyDown(false);
      expect(controller.getPhase()).toBe('quitting');
      expect(states.at(-1)).toMatchObject({
        phase: 'quitting',
        holdProgress: 1,
        confirmReason: 'double-tap',
      });

      // 收尾动效期间尚未退出
      expect(onConfirmQuit).not.toHaveBeenCalled();
      vi.advanceTimersByTime(DEFAULT_QUIT_CONFIRM_ANIMATION_MS);
      expect(onConfirmQuit).toHaveBeenCalledTimes(1);

      controller.dispose();
    });

    it('macOS 按住 ⌘ 不松快速连按两次 Q（无 keyUp）仍精确识别为双击退出', () => {
      const { controller, states, onConfirmQuit } = createHarness({ platform: 'darwin' });

      controller.handleKeyDown(false);
      vi.advanceTimersByTime(220);
      // 第二次物理按下 Q：isAutoRepeat 为 false
      controller.handleKeyDown(false);

      expect(controller.getPhase()).toBe('quitting');
      expect(states.at(-1)?.confirmReason).toBe('double-tap');

      vi.advanceTimersByTime(DEFAULT_QUIT_CONFIRM_ANIMATION_MS);
      expect(onConfirmQuit).toHaveBeenCalledTimes(1);

      controller.dispose();
    });

    it('macOS 持续长按 ⌘Q（收到系统 isAutoRepeat 心跳）满 900ms 蓄力确认退出', () => {
      const { controller, states, onConfirmQuit } = createHarness({ platform: 'darwin' });

      controller.handleKeyDown(false);
      // 模拟 macOS 320ms 后开始键盘自动重复，每 80ms 一次心跳
      vi.advanceTimersByTime(320);
      controller.handleKeyDown(true);
      for (let t = 320; t < DEFAULT_QUIT_HOLD_DURATION_MS; t += 80) {
        vi.advanceTimersByTime(80);
        if (controller.getPhase() === 'holding') {
          controller.handleKeyDown(true);
        }
      }

      expect(controller.getPhase()).toBe('quitting');
      expect(states.at(-1)).toMatchObject({
        phase: 'quitting',
        holdProgress: 1,
        confirmReason: 'hold',
      });

      vi.advanceTimersByTime(DEFAULT_QUIT_CONFIRM_ANIMATION_MS);
      expect(onConfirmQuit).toHaveBeenCalledTimes(1);

      controller.dispose();
    });

    it('macOS 按住 ⌘ 轻点 Q 后松开 Q（无 keyUp 且无 repeat 心跳）绝不误退，安全降级到 armed', () => {
      const { controller, onConfirmQuit } = createHarness({ platform: 'darwin' });

      controller.handleKeyDown(false);
      expect(controller.getPhase()).toBe('holding');

      // 始终没有收到 isAutoRepeat 心跳，到达 650ms 宽限期自动回落到 armed
      vi.advanceTimersByTime(700);
      expect(controller.getPhase()).toBe('armed');
      expect(onConfirmQuit).not.toHaveBeenCalled();

      // 继续推进超过 900ms 与 1800ms 确认窗口后安全回到 idle
      vi.advanceTimersByTime(DEFAULT_QUIT_DOUBLE_TAP_WINDOW_MS + 200);
      expect(controller.getPhase()).toBe('idle');
      expect(onConfirmQuit).not.toHaveBeenCalled();

      controller.dispose();
    });

    it('macOS 长按中途松开 Q（repeat 心跳断流）回落至 armed 且不退出', () => {
      const { controller, onConfirmQuit } = createHarness({ platform: 'darwin' });

      controller.handleKeyDown(false);
      vi.advanceTimersByTime(300);
      controller.handleKeyDown(true);
      expect(controller.getPhase()).toBe('holding');

      // 松开 Q 后不再有 repeat，240ms 心跳超时回落到 armed
      vi.advanceTimersByTime(250);
      expect(controller.getPhase()).toBe('armed');
      expect(onConfirmQuit).not.toHaveBeenCalled();

      controller.dispose();
    });

    it('Windows/Linux 持续长按 Ctrl+Q 满 900ms 确认退出，中途 keyUp 则回落 armed', () => {
      const { controller, states, onConfirmQuit } = createHarness({ platform: 'win32' });

      controller.handleKeyDown(false);
      vi.advanceTimersByTime(400);
      controller.handleKeyUp();
      expect(controller.getPhase()).toBe('armed');

      // 超时归零后再测试完整长按
      vi.advanceTimersByTime(DEFAULT_QUIT_DOUBLE_TAP_WINDOW_MS);
      expect(controller.getPhase()).toBe('idle');

      controller.handleKeyDown(false);
      vi.advanceTimersByTime(DEFAULT_QUIT_HOLD_DURATION_MS);
      expect(controller.getPhase()).toBe('quitting');
      expect(states.at(-1)?.confirmReason).toBe('hold');

      vi.advanceTimersByTime(DEFAULT_QUIT_CONFIRM_ANIMATION_MS);
      expect(onConfirmQuit).toHaveBeenCalledTimes(1);

      controller.dispose();
    });

    it('Escape 取消与窗口失焦会立即重置状态为 idle', () => {
      const { controller, onConfirmQuit } = createHarness();

      controller.handleKeyDown(false);
      vi.advanceTimersByTime(100);
      controller.handleKeyUp();
      expect(controller.getPhase()).toBe('armed');

      expect(controller.cancel()).toBe(true);
      expect(controller.getPhase()).toBe('idle');
      expect(controller.cancel()).toBe(false);

      controller.handleKeyDown(false);
      controller.handleWindowBlur();
      expect(controller.getPhase()).toBe('idle');
      expect(onConfirmQuit).not.toHaveBeenCalled();

      controller.dispose();
    });

    it('无可见窗口时按 ⌘Q 立即退出，且菜单加速键与 before-input-event 去重不误判双击', () => {
      const { controller, onConfirmQuit, setVisible } = createHarness();

      // 同一次按键 20ms 内先后触发 input 与 menu 回调：仅算一次，不误退
      controller.handleKeyDown(false);
      vi.advanceTimersByTime(20);
      controller.handleMenuAccelerator();
      expect(controller.getPhase()).toBe('holding');
      expect(onConfirmQuit).not.toHaveBeenCalled();

      controller.cancel();
      setVisible(false);
      controller.handleMenuAccelerator();
      expect(controller.getPhase()).toBe('quitting');
      expect(onConfirmQuit).toHaveBeenCalledTimes(1);

      controller.dispose();
    });
  });

  describe('原生应用菜单区分快捷键与鼠标点击', () => {
    it('鼠标显式点击菜单「退出」直接调用 onDirectQuit，键盘加速键触发走 onQuitAccelerator', () => {
      const onQuitAccelerator = vi.fn();
      const onDirectQuit = vi.fn();

      setupApplicationMenu({
        windowManager: {
          focusOrCreateMainWindow: vi.fn(),
        } as never,
        onQuitAccelerator,
        onDirectQuit,
      });

      expect(mockMenuBuildFromTemplate).toHaveBeenCalledTimes(1);
      const template = mockMenuBuildFromTemplate.mock.calls[0][0] as Array<{
        submenu?: Array<{
          accelerator?: string;
          click?: (item: unknown, win: unknown, event?: { triggeredByAccelerator?: boolean }) => void;
        }>;
      }>;

      const quitItem = template
        .flatMap((group) => group.submenu ?? [])
        .find((item) => item.accelerator === 'Command+Q' || item.accelerator === 'Ctrl+Q');

      expect(quitItem).toBeDefined();

      // 鼠标点击：triggeredByAccelerator 为 false
      quitItem?.click?.({}, null, { triggeredByAccelerator: false });
      expect(onDirectQuit).toHaveBeenCalledTimes(1);
      expect(onQuitAccelerator).not.toHaveBeenCalled();

      // 键盘加速键：triggeredByAccelerator 为 true
      quitItem?.click?.({}, null, { triggeredByAccelerator: true });
      expect(onQuitAccelerator).toHaveBeenCalledTimes(1);
      expect(onDirectQuit).toHaveBeenCalledTimes(1);
    });
  });
});
