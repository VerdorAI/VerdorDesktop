import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return typeof selector === 'function' ? selector(state) : state;
    };
    Object.assign(useLiveStore, store);
    return useLiveStore;
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import {
  CHOREO_BOARD_FULL_EXPAND_WAIT_MS,
  CHOREO_BOARD_FULL_EXPAND_WAIT_REDUCED_MS,
  CHOREO_DELAY_BOARD_AUTO_REVEAL_SEC,
  CHOREO_DELAY_COMPOSER_SEC,
  CHOREO_DELAY_SIDEBAR_REDUCED_MS,
  CHOREO_DELAY_SIDEBAR_SEC,
  CHOREO_DELAY_WELCOME_HERO_SEC,
  CHOREO_SPLASH_EXIT_FADE_MS,
  CHOREO_SPLASH_SETTLE_HOLD_MS,
  CHOREO_STAGGER_MAX_SPAN_SEC,
  CHOREO_STAGGER_WELCOME_PILL_SEC,
  MotionFeatureBoundary,
  SPRING_VELVET_CARD,
  SPRING_VELVET_COMPOSER,
  SPRING_VELVET_DISMISS,
  SPRING_VELVET_DOCK,
  SPRING_VELVET_HERO,
  SPRING_VELVET_PANEL,
  computeStaggerDelaySec,
  resolveVelvetTransition,
} from '@/lib/motion';
import {
  LAUNCH_EMBLEM_SNAPSHOT_TTL_MS,
  cancelStartupSplashHandoff,
  captureLaunchEmblemSnapshot,
  completeStartupSplashHandoff,
  computeLaunchEmblemFlipDelta,
  consumeLaunchEmblemSnapshot,
  deferNavigationUntilSplashExit,
  isStartupSplashActive,
  peekLaunchEmblemSnapshot,
  registerStartupSplashHost,
  resetLaunchHandoffForTests,
} from '@/lib/launchHandoff';
import { RootAmbientCanvasProvider } from '@/app/layout/WorkbenchAmbientCanvas';
import {
  MagicSendGenieOverlay,
  consumePendingGenieMessage,
  markPendingGenieMessage,
  resetMagicSendGenieState,
} from '@/components/ui/magic-send-genie';
import { BootstrapTimeline } from '@/features/chat-timeline/BootstrapTimeline';
import { LaunchSplash } from '@/features/connection/LaunchSplash';
import { useUiStore } from '@/stores/ui.store';

function computeDampingRatio(spring: { stiffness?: number; damping?: number; mass?: number }): number {
  const k = spring.stiffness ?? 0;
  const c = spring.damping ?? 0;
  const m = spring.mass ?? 1;
  return c / (2 * Math.sqrt(k * m));
}

describe('spec/0020 幽篁丝绒弹簧体系与三幕入场编排', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    resetMagicSendGenieState();
    resetLaunchHandoffForTests();
  });

  it('六档丝绒弹簧的物理阻尼比严格落在 spec/0020 准临界阻尼与轻过阻尼区间', () => {
    const enterSprings = [
      SPRING_VELVET_HERO,
      SPRING_VELVET_PANEL,
      SPRING_VELVET_COMPOSER,
      SPRING_VELVET_DOCK,
      SPRING_VELVET_CARD,
    ] as Array<{ type?: string; stiffness?: number; damping?: number; mass?: number }>;

    for (const spring of enterSprings) {
      expect(spring.type).toBe('spring');
      const zeta = computeDampingRatio(spring);
      expect(zeta).toBeGreaterThanOrEqual(0.945);
      expect(zeta).toBeLessThanOrEqual(1.005);
    }

    const dismiss = SPRING_VELVET_DISMISS as {
      type?: string;
      stiffness?: number;
      damping?: number;
      mass?: number;
    };
    expect(dismiss.type).toBe('spring');
    const dismissZeta = computeDampingRatio(dismiss);
    expect(dismissZeta).toBeGreaterThanOrEqual(1.0);
    expect(dismissZeta).toBeLessThanOrEqual(1.08);
  });

  it('resolveVelvetTransition 在拖拽、离屏与 full/reduced/off 档位下准确仲裁过渡参数', () => {
    const fullWithDelay = resolveVelvetTransition('full', SPRING_VELVET_PANEL, { delaySec: 0.26 }) as {
      type?: string;
      stiffness?: number;
      delay?: number;
    };
    expect(fullWithDelay.type).toBe('spring');
    expect(fullWithDelay.stiffness).toBe(245);
    expect(fullWithDelay.delay).toBe(0.26);

    const reduced = resolveVelvetTransition('reduced', SPRING_VELVET_PANEL, { delaySec: 0.26 }) as {
      duration?: number;
      delay?: number;
    };
    expect(reduced.duration).toBeLessThanOrEqual(0.12);
    expect(reduced.delay).toBeUndefined();

    const dragging = resolveVelvetTransition('full', SPRING_VELVET_PANEL, { dragging: true }) as {
      duration?: number;
    };
    expect(dragging.duration).toBe(0);

    const hiddenWindow = resolveVelvetTransition('full', SPRING_VELVET_PANEL, {
      isWindowVisible: false,
    }) as { duration?: number };
    expect(hiddenWindow.duration).toBe(0);

    const offMode = resolveVelvetTransition('off', SPRING_VELVET_PANEL) as { duration?: number };
    expect(offMode.duration).toBe(0);
  });

  it('computeStaggerDelaySec 强制钳制长列表错拍延迟不突破 320ms 上限', () => {
    expect(computeStaggerDelaySec(0, 0.07)).toBe(0);
    expect(computeStaggerDelaySec(-2, 0.07)).toBe(0);
    expect(computeStaggerDelaySec(2, 0.07)).toBeCloseTo(0.14, 5);
    expect(computeStaggerDelaySec(20, 0.07)).toBe(CHOREO_STAGGER_MAX_SPAN_SEC);
  });

  it('Act II / Act III 编排常量严格遵守先落印展卷后侧栏刚体右移、折叠+看板完全展开后再发消息的时序顺序', () => {
    expect(CHOREO_SPLASH_SETTLE_HOLD_MS).toBeGreaterThanOrEqual(140);
    expect(CHOREO_SPLASH_SETTLE_HOLD_MS).toBeLessThanOrEqual(180);
    expect(CHOREO_SPLASH_EXIT_FADE_MS).toBeGreaterThanOrEqual(120);
    expect(CHOREO_SPLASH_EXIT_FADE_MS).toBeLessThanOrEqual(200);
    // Act II 两段式一镜到底：先正中垂直落印展卷，再延后 560ms 推入侧栏带动整个舞台刚体右移
    expect(CHOREO_DELAY_WELCOME_HERO_SEC).toBeLessThan(CHOREO_DELAY_COMPOSER_SEC);
    expect(CHOREO_DELAY_COMPOSER_SEC).toBeLessThan(CHOREO_DELAY_SIDEBAR_SEC);
    expect(CHOREO_DELAY_SIDEBAR_REDUCED_MS).toBeGreaterThan(0);
    // Act III 看板随初始化折叠同步展开（0s 延迟），首条消息须等待折叠与面板完全展开落稳（>= 420ms）后再发射
    expect(CHOREO_DELAY_BOARD_AUTO_REVEAL_SEC).toBe(0);
    expect(CHOREO_BOARD_FULL_EXPAND_WAIT_MS).toBeGreaterThanOrEqual(420);
    expect(CHOREO_BOARD_FULL_EXPAND_WAIT_REDUCED_MS).toBeLessThanOrEqual(120);
    // 4 枚起手胶囊总错拍跨度严格低于上限
    expect(computeStaggerDelaySec(3, CHOREO_STAGGER_WELCOME_PILL_SEC)).toBeLessThanOrEqual(
      CHOREO_STAGGER_MAX_SPAN_SEC,
    );
  });

  it('launchHandoff 协调器实现单一启卷门控、一次性精确 FLIP 偏移计算与超时过期清理', () => {
    // 无活跃启卷屏时直接放行，不挂起导航
    expect(isStartupSplashActive()).toBe(false);
    expect(deferNavigationUntilSplashExit(() => {})).toBeNull();

    // 兼容 StrictMode 双次注册与幂等注销
    const releaseA = registerStartupSplashHost();
    const releaseB = registerStartupSplashHost();
    expect(isStartupSplashActive()).toBe(true);
    releaseA();
    releaseA(); // 重复注销幂等
    expect(isStartupSplashActive()).toBe(true);

    const events: string[] = [];
    const cancel = deferNavigationUntilSplashExit(() => {
      const snap = peekLaunchEmblemSnapshot();
      events.push(snap ? `nav:${snap.width}` : 'nav:none');
    });
    expect(cancel).not.toBeNull();

    // 启卷退场收官瞬间先同步捕获 68×68 品牌徽标视口矩形，再在同一同步批次触发唯一一次首跳导航
    const fakeSplashEmblem = {
      getBoundingClientRect: () => ({
        left: 686,
        top: 260,
        width: 68,
        height: 68,
      }),
    } as unknown as Element;
    const fallbackNav = vi.fn();
    completeStartupSplashHandoff(fakeSplashEmblem, fallbackNav);
    expect(events).toEqual(['nav:68']);
    expect(fallbackNav).not.toHaveBeenCalled();

    // WelcomeStage 首帧消费一次即清空，计算中心对齐偏移与等比缩放系数
    const consumed = consumeLaunchEmblemSnapshot();
    expect(consumed).not.toBeNull();
    expect(consumeLaunchEmblemSnapshot()).toBeNull();
    const delta = computeLaunchEmblemFlipDelta(consumed!, {
      left: 842,
      top: 196,
      width: 48,
      height: 48,
    });
    // fromCenter = (720, 294), toCenter = (866, 220) => delta = (-146, +74), scale = 68/48
    expect(delta.deltaX).toBeCloseTo(-146, 5);
    expect(delta.deltaY).toBeCloseTo(74, 5);
    expect(delta.scale).toBeCloseTo(68 / 48, 5);

    // 超时过期快照与主动取消均安全清空
    captureLaunchEmblemSnapshot(fakeSplashEmblem, 1000);
    expect(consumeLaunchEmblemSnapshot(1000 + LAUNCH_EMBLEM_SNAPSHOT_TTL_MS + 1)).toBeNull();

    const cancelledNav = vi.fn();
    deferNavigationUntilSplashExit(cancelledNav);
    cancelStartupSplashHandoff();
    completeStartupSplashHandoff(null, fallbackNav);
    expect(cancelledNav).not.toHaveBeenCalled();
    expect(fallbackNav).toHaveBeenCalledTimes(1);

    releaseB();
    expect(isStartupSplashActive()).toBe(false);
  });

  it('RootAmbientCanvasProvider 在根层常驻唯一氛围画布时，LaunchSplash 透出同根底布且不重复挂载', () => {
    useUiStore.setState({
      resolvedMotionMode: 'full',
      renderFrameRateMode: 'native',
      isWindowVisible: true,
      ambientBackgroundMode: 'dynamic',
    });
    const html = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <RootAmbientCanvasProvider>
          <LaunchSplash launchMode="ephemeral" isElectron onSwitchOtherDevice={() => {}} />
        </RootAmbientCanvasProvider>
      </MotionFeatureBoundary>,
    );
    expect(html).toContain('data-slot="workbench-ambient-canvas"');
    expect(html).not.toContain('data-slot="launch-splash-ambient"');
  });

  it('LaunchSplash 渲染自然中文启卷加载页、支持就绪礼仪阶段并响应降级档位且零工程黑话', () => {
    const onSwitch = vi.fn();
    useUiStore.setState({ resolvedMotionMode: 'reduced', isWindowVisible: true });

    const connectingHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <LaunchSplash launchMode="ephemeral" isElectron onSwitchOtherDevice={onSwitch} />
      </MotionFeatureBoundary>,
    );

    expect(connectingHtml).toContain('data-slot="startup-autoconnect-card"');
    expect(connectingHtml).toContain('data-splash-motion="reduced"');
    expect(connectingHtml).toContain('data-splash-phase="connecting"');
    expect(connectingHtml).toContain('data-slot="launch-splash-emblem"');
    expect(connectingHtml).toContain('正在启动 Verdor');
    expect(connectingHtml).toContain('切换其他设备');
    expect(connectingHtml).not.toContain('Daemon');
    expect(connectingHtml).not.toContain('--ephemeral');

    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });
    const settlingHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <LaunchSplash
          launchMode="persistent"
          isElectron
          phase="settling"
          onSwitchOtherDevice={onSwitch}
        />
      </MotionFeatureBoundary>,
    );
    expect(settlingHtml).toContain('data-splash-phase="settling"');
    expect(settlingHtml).toContain('已就绪，正在展开工作台');
    expect(settlingHtml).toContain('verdor-splash-silk-track-complete');
  });

  it('LaunchSplash 在随包本机服务更新与忙碌确认态呈现自然中文进度与操作，且绝不泄露工程黑话', () => {
    const onSwitch = vi.fn();
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });

    const extractingHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <LaunchSplash
          launchMode="persistent"
          isElectron
          onSwitchOtherDevice={onSwitch}
          bundledSync={{
            version: '0.2.4',
            installedVersion: '0.2.2',
            minRequiredDaemonVersion: '0.2.4',
            minCoreProtocol: 1,
            mandatorySync: true,
            syncStatus: 'syncing',
            syncStage: 'extracting',
          }}
        />
      </MotionFeatureBoundary>,
    );
    expect(extractingHtml).toContain('data-splash-state="bundled-extracting"');
    expect(extractingHtml).toContain('正在更新本机服务');
    expect(extractingHtml).toContain('v0.2.2');
    expect(extractingHtml).toContain('v0.2.4');
    expect(extractingHtml).toContain('更新本机服务');
    expect(extractingHtml).toContain('data-slot="launch-splash-updating-hint"');
    expect(extractingHtml).not.toContain('切换其他设备');
    expect(extractingHtml).not.toContain('Daemon');

    const restartingHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <LaunchSplash
          launchMode="persistent"
          isElectron
          onSwitchOtherDevice={onSwitch}
          bundledSync={{
            version: '0.2.4',
            minRequiredDaemonVersion: '0.2.4',
            minCoreProtocol: 1,
            mandatorySync: true,
            syncStatus: 'syncing',
            syncStage: 'restarting',
          }}
        />
      </MotionFeatureBoundary>,
    );
    expect(restartingHtml).toContain('data-splash-state="bundled-restarting"');
    expect(restartingHtml).toContain('正在重启本机服务');

    const busyHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <LaunchSplash
          launchMode="persistent"
          isElectron
          onSwitchOtherDevice={onSwitch}
          onForceBundledSync={() => {}}
          onSkipBusyBundledSync={() => {}}
          bundledSync={{
            version: '0.2.4',
            minRequiredDaemonVersion: '0.2.4',
            minCoreProtocol: 1,
            mandatorySync: true,
            syncStatus: 'blocked_busy',
            activeTurnCount: 2,
            runningTaskCount: 1,
          }}
        />
      </MotionFeatureBoundary>,
    );
    expect(busyHtml).toContain('data-splash-state="bundled-busy"');
    expect(busyHtml).toContain('本机服务有任务正在运行');
    expect(busyHtml).toContain('3 项任务运行中');
    expect(busyHtml).toContain('data-slot="launch-splash-force-update-btn"');
    expect(busyHtml).toContain('data-slot="launch-splash-skip-busy-btn"');
    expect(busyHtml).toContain('立即更新并重启');
    expect(busyHtml).toContain('暂不更新，先进入');
  });

  it('ui.store 正确管理一次性冷启动入场标志与对话开启看板弹出序号', () => {
    const ui = useUiStore.getState();
    expect(ui.startupIntroPending).toBe(false);
    expect(ui.sessionBoardRevealSeq).toBe(0);

    ui.markStartupIntroPending();
    expect(useUiStore.getState().startupIntroPending).toBe(true);
    ui.clearStartupIntroPending();
    expect(useUiStore.getState().startupIntroPending).toBe(false);

    ui.applySessionStartBoard();
    expect(useUiStore.getState().sessionBoardRevealSeq).toBe(1);
    expect(useUiStore.getState().rightOpen).toBe(true);
  });

  it('BootstrapTimeline 接入 VelvetCollapse 丝绒折叠并支持 autoCollapseOnMount 首帧展开态过渡', () => {
    const steps = [
      {
        id: 'bs-ready',
        phase: 'ready',
        status: 'completed' as const,
        target: 'Bamboo',
        detail: '',
        durationMs: 120,
        startedAtMs: 0,
      },
    ];

    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });
    const collapsedHtml = renderToStaticMarkup(
      <BootstrapTimeline steps={steps} providerName="Bamboo" collapsible defaultCollapsed isHydrated />,
    );
    expect(collapsedHtml).toContain('data-slot="bootstrap-steps-collapse"');
    expect(collapsedHtml).toContain('data-open="false"');

    const autoCollapseHtml = renderToStaticMarkup(
      <BootstrapTimeline
        steps={steps}
        providerName="Bamboo"
        collapsible
        defaultCollapsed
        autoCollapseOnMount
        isHydrated
      />,
    );
    expect(autoCollapseHtml).toContain('data-slot="bootstrap-steps-collapse"');
    expect(autoCollapseHtml).toContain('data-open="true"');

    // off 动效档下不播放自动折叠，直接落位为折叠态
    useUiStore.setState({ resolvedMotionMode: 'off', isWindowVisible: true });
    const offAutoCollapseHtml = renderToStaticMarkup(
      <BootstrapTimeline
        steps={steps}
        providerName="Bamboo"
        collapsible
        defaultCollapsed
        autoCollapseOnMount
        isHydrated
      />,
    );
    expect(offAutoCollapseHtml).toContain('data-open="false"');
  });

  it('MagicSendGenie 队列按会话隔离一次性消费且覆盖层挂载于语义 z-index 层', () => {
    markPendingGenieMessage('sess-a', '帮我审查   本次改动');
    // 其他会话不得误消费
    expect(consumePendingGenieMessage('sess-b', '帮我审查 本次改动')).toBe(false);
    // 归一化空白后精确命中且仅消费一次，杜绝 FirstMessage -> UserMessageBlock 双重飞行
    expect(consumePendingGenieMessage('sess-a', '帮我审查 本次改动')).toBe(true);
    expect(consumePendingGenieMessage('sess-a', '帮我审查 本次改动')).toBe(false);

    const overlayHtml = renderToStaticMarkup(<MagicSendGenieOverlay />);
    expect(overlayHtml).toContain('data-slot="magic-send-genie-layer"');
    expect(overlayHtml).toContain('z-[var(--z-popover)]');
  });
});
