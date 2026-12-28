import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LazyMotion, domMax } from 'motion/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesktopPreferences } from '@shared/types/index';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';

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
  WorkbenchAmbientCanvas,
  createAmbientOrbMotion,
  resolveAmbientLifecyclePhase,
} from '@/app/layout/WorkbenchAmbientCanvas';
import { ComposerBar } from '@/features/composer/index';
import { LaunchSplash } from '@/features/connection/LaunchSplash';
import { patchPreferencesInStorage, readPreferencesFromStorage } from '@/platform/web/storage';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

describe('WorkbenchAmbientCanvas — 全局统一环境画布与对话四态光影', () => {
  afterEach(() => {
    useSessionStore.setState({
      activeSessionId: null,
      sendingCommand: false,
      activeBootstrapHeader: null,
      activeTurn: null,
      view: {
        ...useSessionStore.getState().view,
        turnStatus: 'TURN_STATUS_IDLE',
      },
    });
    useUiStore.setState({
      resolvedMotionMode: 'full',
      renderFrameRateMode: 'native',
      ambientBackgroundMode: 'dynamic',
      isWindowVisible: true,
    });
  });

  it('resolveAmbientLifecyclePhase 正确推导四态且跨会话切换不误触 completed', () => {
    // 1. 欢迎静息态
    expect(
      resolveAmbientLifecyclePhase({
        activeSessionId: null,
        isBootstrapping: false,
        isSending: false,
        isTurnRunning: false,
        prevSessionId: null,
        prevPhase: 'idle',
      }),
    ).toBe('idle');

    // 2. 冷启动建会或刚提交指令 → starting
    expect(
      resolveAmbientLifecyclePhase({
        activeSessionId: null,
        isBootstrapping: true,
        isSending: false,
        isTurnRunning: false,
        prevSessionId: null,
        prevPhase: 'idle',
      }),
    ).toBe('starting');

    expect(
      resolveAmbientLifecyclePhase({
        activeSessionId: 'sess-1',
        isBootstrapping: false,
        isSending: true,
        isTurnRunning: false,
        prevSessionId: 'sess-1',
        prevPhase: 'idle',
      }),
    ).toBe('starting');

    // 3. 回合活跃输出优先级高于 sending → streaming
    expect(
      resolveAmbientLifecyclePhase({
        activeSessionId: 'sess-1',
        isBootstrapping: false,
        isSending: true,
        isTurnRunning: true,
        prevSessionId: 'sess-1',
        prevPhase: 'starting',
      }),
    ).toBe('streaming');

    // 4. 同一会话由 streaming 结束 → completed 收尾沉降态
    expect(
      resolveAmbientLifecyclePhase({
        activeSessionId: 'sess-1',
        isBootstrapping: false,
        isSending: false,
        isTurnRunning: false,
        prevSessionId: 'sess-1',
        prevPhase: 'streaming',
      }),
    ).toBe('completed');

    // 5. 切换至另一空闲会话 → 立即归位 idle，绝不误播 completed
    expect(
      resolveAmbientLifecyclePhase({
        activeSessionId: 'sess-2',
        isBootstrapping: false,
        isSending: false,
        isTurnRunning: false,
        prevSessionId: 'sess-1',
        prevPhase: 'streaming',
      }),
    ).toBe('idle');
  });

  it('createAmbientOrbMotion 严格遵循纯 GPU 标量弹簧（无 blur、无硬切关键帧）与三档动效降级', () => {
    const phases = ['idle', 'starting', 'streaming', 'completed'] as const;
    const modes = ['full', 'reduced', 'off'] as const;

    for (const phase of phases) {
      for (const mode of modes) {
        for (const role of ['primary', 'secondary'] as const) {
          const spec = createAmbientOrbMotion(phase, mode, role, 1, true);
          expect('filter' in spec.animate).toBe(false);
          expect(Array.isArray(spec.animate.x)).toBe(false);
          expect(Array.isArray(spec.animate.y)).toBe(false);
          expect(spec.animate.opacity).toBeDefined();
        }
      }
    }

    const startingPrimary = createAmbientOrbMotion('starting', 'full', 'primary');
    expect(startingPrimary.transition).toMatchObject({ type: 'spring' });
    expect(startingPrimary.animate.y).toBe('4%');

    const streamStep0 = createAmbientOrbMotion('streaming', 'full', 'primary', 0);
    const streamStep1 = createAmbientOrbMotion('streaming', 'full', 'primary', 1);
    expect(streamStep0.transition).toMatchObject({ type: 'spring' });
    expect(streamStep0.animate.x).not.toBe(streamStep1.animate.x);

    const completedPrimary = createAmbientOrbMotion('completed', 'full', 'primary');
    expect(completedPrimary.transition).toMatchObject({ type: 'spring' });

    const reducedStreaming = createAmbientOrbMotion('streaming', 'reduced', 'primary', 1);
    expect(reducedStreaming.transition).toMatchObject({ ease: 'easeOut' });

    const offStreaming = createAmbientOrbMotion('streaming', 'off', 'primary', 1);
    expect(offStreaming.transition).toMatchObject({ duration: 0 });
  });

  it('组件渲染双层预烘焙光斑并绑定语义 slot 与实时阶段属性', () => {
    useSessionStore.setState({
      activeSessionId: 'sess-live',
      sendingCommand: false,
      activeBootstrapHeader: null,
      view: {
        ...useSessionStore.getState().view,
        turnStatus: 'TURN_STATUS_RUNNING',
        runtimeState: null,
        session: null,
      },
    });

    const html = renderToStaticMarkup(
      <LazyMotion features={domMax} strict>
        <WorkbenchAmbientCanvas />
      </LazyMotion>,
    );

    expect(html).toContain('data-slot="workbench-ambient-canvas"');
    expect(html).toContain('data-ambient-phase="streaming"');
    expect(html).toContain('data-ambient-wave="true"');
    expect(html).toContain('data-ambient-drifting="true"');
    expect(html).toContain('data-slot="workbench-ambient-orb-primary"');
    expect(html).toContain('data-slot="workbench-ambient-orb-secondary"');
    expect(html).toContain('verdor-ambient-orb-primary-ambient');
    expect(html).toContain('verdor-ambient-orb-secondary-ambient');
    expect(html).toContain('verdor-ambient-orb-primary-drifting');
    expect(html).toContain('verdor-ambient-orb-secondary-drifting');
    expect(html).toContain('aria-hidden="true"');

    // reduced / off / 节能帧率档自动停止全部波浪漂移
    useUiStore.setState({ resolvedMotionMode: 'reduced' });
    const reducedHtml = renderToStaticMarkup(
      <LazyMotion features={domMax} strict>
        <WorkbenchAmbientCanvas />
      </LazyMotion>,
    );
    expect(reducedHtml).toContain('data-ambient-wave="false"');
    expect(reducedHtml).toContain('data-ambient-drifting="false"');
    expect(reducedHtml).not.toContain('verdor-ambient-orb-primary-ambient');
    expect(reducedHtml).not.toContain('verdor-ambient-orb-primary-drifting');

    // BUG 0201 / BUG 0195: 静息态（idle）与前景等待异步后台任务（WAITING_ASYNC）均收敛为静态柔光层，
    // 零 120Hz 全屏重绘，避免持续击穿上方 backdrop-filter 毛玻璃产生数百 MB GPU IOSurface。
    useUiStore.setState({ resolvedMotionMode: 'full', renderFrameRateMode: 'native' });
    useSessionStore.setState({
      activeSessionId: 'sess-idle',
      sendingCommand: false,
      activeBootstrapHeader: null,
      view: {
        ...useSessionStore.getState().view,
        turnStatus: 'TURN_STATUS_IDLE',
      },
    });
    const idleHtml = renderToStaticMarkup(
      <LazyMotion features={domMax} strict>
        <WorkbenchAmbientCanvas />
      </LazyMotion>,
    );
    expect(idleHtml).toContain('data-ambient-phase="idle"');
    expect(idleHtml).toContain('data-ambient-wave="false"');
    expect(idleHtml).toContain('data-ambient-drifting="false"');
    expect(idleHtml).not.toContain('verdor-ambient-orb-primary-ambient');

    useSessionStore.setState({
      activeSessionId: 'sess-waiting-async',
      sendingCommand: false,
      activeBootstrapHeader: null,
      view: {
        ...useSessionStore.getState().view,
        turnStatus: 'TURN_STATUS_RUNNING',
        runtimeState: {
          ...useSessionStore.getState().view.runtimeState,
          foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
        } as ReturnType<typeof useSessionStore.getState>['view']['runtimeState'],
      },
    });
    const waitingAsyncHtml = renderToStaticMarkup(
      <LazyMotion features={domMax} strict>
        <WorkbenchAmbientCanvas />
      </LazyMotion>,
    );
    expect(waitingAsyncHtml).toContain('data-ambient-phase="idle"');
    expect(waitingAsyncHtml).toContain('data-ambient-wave="false"');
    expect(waitingAsyncHtml).toContain('data-ambient-drifting="false"');
    expect(waitingAsyncHtml).not.toContain('verdor-ambient-orb-primary-ambient');
  });

  it('ambientBackgroundMode 三档切换：动态光影、静态柔光与完全关闭在工作台、启卷屏和输入舱生效', () => {
    useSessionStore.setState({
      activeSessionId: 'sess-live',
      sendingCommand: false,
      activeBootstrapHeader: null,
      view: {
        ...useSessionStore.getState().view,
        turnStatus: 'TURN_STATUS_RUNNING',
        runtimeState: null,
        session: null,
      },
    });
    useUiStore.setState({
      resolvedMotionMode: 'full',
      renderFrameRateMode: 'native',
      isWindowVisible: true,
      ambientBackgroundMode: 'dynamic',
    });

    const dynamicComposerHtml = renderToStaticMarkup(
      <LazyMotion features={domMax} strict>
        <ComposerBar mode="chat" sessionId="sess-live" draftKey="ambient-dynamic" />
      </LazyMotion>,
    );
    expect(dynamicComposerHtml).toContain('data-slot="composer-ambient-aura"');
    expect(dynamicComposerHtml).toContain('data-ambient-mode="dynamic"');
    expect(dynamicComposerHtml).toContain('verdor-ambient-composer-aura-running');

    useUiStore.setState({ ambientBackgroundMode: 'static' });

    const staticCanvasHtml = renderToStaticMarkup(
      <LazyMotion features={domMax} strict>
        <WorkbenchAmbientCanvas />
      </LazyMotion>,
    );
    expect(staticCanvasHtml).toContain('data-slot="workbench-ambient-canvas"');
    expect(staticCanvasHtml).toContain('data-ambient-mode="static"');
    expect(staticCanvasHtml).toContain('data-ambient-motion="off"');
    expect(staticCanvasHtml).toContain('data-ambient-wave="false"');
    expect(staticCanvasHtml).toContain('data-ambient-drifting="false"');
    expect(staticCanvasHtml).toContain('data-slot="workbench-ambient-orb-primary"');
    expect(staticCanvasHtml).toContain('data-slot="workbench-ambient-orb-secondary"');
    expect(staticCanvasHtml).not.toContain('verdor-ambient-orb-primary-ambient');
    expect(staticCanvasHtml).not.toContain('verdor-ambient-orb-secondary-ambient');
    expect(staticCanvasHtml).not.toContain('verdor-ambient-orb-primary-drifting');
    expect(staticCanvasHtml).not.toContain('verdor-ambient-orb-secondary-drifting');

    const staticSplashHtml = renderToStaticMarkup(
      <LazyMotion features={domMax} strict>
        <LaunchSplash launchMode="ephemeral" isElectron onSwitchOtherDevice={() => {}} />
      </LazyMotion>,
    );
    expect(staticSplashHtml).toContain('data-slot="launch-splash-ambient"');
    expect(staticSplashHtml).toContain('data-ambient-mode="static"');
    expect(staticSplashHtml).toContain('data-ambient-motion="off"');
    expect(staticSplashHtml).not.toContain('verdor-ambient-orb-primary-ambient');
    expect(staticSplashHtml).not.toContain('verdor-ambient-orb-secondary-ambient');

    const staticComposerHtml = renderToStaticMarkup(
      <LazyMotion features={domMax} strict>
        <ComposerBar mode="chat" sessionId="sess-live" draftKey="ambient-static" />
      </LazyMotion>,
    );
    expect(staticComposerHtml).toContain('data-slot="composer-ambient-aura"');
    expect(staticComposerHtml).toContain('data-ambient-mode="static"');
    expect(staticComposerHtml).not.toContain('verdor-ambient-composer-aura-running');

    useUiStore.setState({ ambientBackgroundMode: 'off' });

    const offCanvasHtml = renderToStaticMarkup(
      <LazyMotion features={domMax} strict>
        <WorkbenchAmbientCanvas />
      </LazyMotion>,
    );
    expect(offCanvasHtml).toBe('');

    const offSplashHtml = renderToStaticMarkup(
      <LazyMotion features={domMax} strict>
        <LaunchSplash launchMode="ephemeral" isElectron onSwitchOtherDevice={() => {}} />
      </LazyMotion>,
    );
    expect(offSplashHtml).not.toContain('data-slot="launch-splash-ambient"');
    expect(offSplashHtml).not.toContain('verdor-ambient-orb-primary');
    expect(offSplashHtml).not.toContain('verdor-ambient-orb-secondary');

    const offComposerHtml = renderToStaticMarkup(
      <LazyMotion features={domMax} strict>
        <ComposerBar mode="chat" sessionId="sess-live" draftKey="ambient-off" />
      </LazyMotion>,
    );
    expect(offComposerHtml).not.toContain('data-slot="composer-ambient-aura"');
  });

  it('ambientBackgroundMode 缺省 dynamic，主进程 DesktopStore、Web 存储与 useUiStore 严格清洗非法值', () => {
    const baseDefaults: DesktopPreferences = {
      lastMode: null,
      lastWorkspaceRoot: '/tmp',
      sidebarWidth: 240,
      terminalHeight: 240,
      terminalOpen: false,
      ambientBackgroundMode: 'dynamic',
      clientId: 'client-ambient-test',
    };

    expect(sanitizePreferences({}, baseDefaults).ambientBackgroundMode).toBe('dynamic');
    expect(
      sanitizePreferences({ ambientBackgroundMode: 'static' }, baseDefaults).ambientBackgroundMode,
    ).toBe('static');
    expect(
      sanitizePreferences({ ambientBackgroundMode: 'off' }, baseDefaults).ambientBackgroundMode,
    ).toBe('off');
    expect(
      sanitizePreferences(
        { ambientBackgroundMode: 'invalid' as unknown as 'dynamic' },
        baseDefaults,
      ).ambientBackgroundMode,
    ).toBe('dynamic');

    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-ambient-prefs-'));
    try {
      const store = new DesktopStore(resolveVerdorPaths({ homeDir, machineId: 'm-ambient' }));
      expect(store.loadPreferences().ambientBackgroundMode).toBe('dynamic');
      expect(store.updatePreferences({ ambientBackgroundMode: 'static' }).ambientBackgroundMode).toBe(
        'static',
      );
      expect(store.loadPreferences().ambientBackgroundMode).toBe('static');
      expect(
        store.updatePreferences({
          ambientBackgroundMode: 'bogus' as unknown as 'off',
        }).ambientBackgroundMode,
      ).toBe('static');
      expect(store.updatePreferences({ ambientBackgroundMode: 'off' }).ambientBackgroundMode).toBe(
        'off',
      );
      expect(store.loadPreferences().ambientBackgroundMode).toBe('off');
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }

    expect(patchPreferencesInStorage({ ambientBackgroundMode: 'static' }).ambientBackgroundMode).toBe(
      'static',
    );
    expect(readPreferencesFromStorage().ambientBackgroundMode).toBe('static');
    expect(
      patchPreferencesInStorage({
        ambientBackgroundMode: 'bad' as unknown as 'off',
      }).ambientBackgroundMode,
    ).toBe('static');
    expect(patchPreferencesInStorage({ ambientBackgroundMode: 'dynamic' }).ambientBackgroundMode).toBe(
      'dynamic',
    );

    useUiStore.getState().setAmbientBackgroundMode('off');
    expect(useUiStore.getState().ambientBackgroundMode).toBe('off');
    useUiStore.getState().setAmbientBackgroundMode('invalid' as unknown as 'static');
    expect(useUiStore.getState().ambientBackgroundMode).toBe('off');
    useUiStore.getState().reset();
    expect(useUiStore.getState().ambientBackgroundMode).toBe('dynamic');
  });
});
