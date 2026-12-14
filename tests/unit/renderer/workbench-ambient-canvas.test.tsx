import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LazyMotion, domMax } from 'motion/react';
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
  });
});
