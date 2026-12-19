import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHAT_TIMELINE_BOTTOM_THRESHOLD_PX,
  distanceFromBottom,
  evaluateAtBottomTransition,
  type ScrollViewportMetrics,
} from '@/lib/autoScroll';
import { useSessionStore } from '@/stores/session.store';

const mockClient = vi.hoisted(() => ({
  sendSessionCommand: vi.fn(),
}));

vi.mock('@/platform/runtime', async (original) => ({
  ...(await original<typeof import('@/platform/runtime')>()),
  getVerdorClient: () => mockClient,
}));

describe('BUG 0118: 对话时间轴吸底阈值与状态转移纯逻辑', () => {
  it('默认吸底阈值已从过低的 48px 提升至 160px，且距底 100px 仍维持吸底跟随', () => {
    expect(CHAT_TIMELINE_BOTTOM_THRESHOLD_PX).toBe(160);

    const metrics: ScrollViewportMetrics = {
      scrollTop: 900,
      scrollHeight: 1600,
      clientHeight: 600,
    };
    expect(distanceFromBottom(metrics)).toBe(100);

    const result = evaluateAtBottomTransition({
      prevAtBottom: true,
      prevMetrics: { scrollTop: 1000, scrollHeight: 1600, clientHeight: 600 },
      nextMetrics: metrics,
    });
    expect(result).toEqual({
      atBottom: true,
      shouldReassertBottom: false,
      distancePx: 100,
    });
  });

  it('吸底态下新消息插入或代码块撑高导致 scrollHeight 单帧暴增超过阈值时，维持吸底并请求补齐滚底', () => {
    const prev: ScrollViewportMetrics = {
      scrollTop: 1000,
      scrollHeight: 1600,
      clientHeight: 600,
    };
    const next: ScrollViewportMetrics = {
      scrollTop: 1000,
      scrollHeight: 1920,
      clientHeight: 600,
    };

    const result = evaluateAtBottomTransition({
      prevAtBottom: true,
      prevMetrics: prev,
      nextMetrics: next,
    });
    expect(result.atBottom).toBe(true);
    expect(result.shouldReassertBottom).toBe(true);
    expect(result.distancePx).toBe(320);
  });

  it('吸底态下因输入框增高导致视口 clientHeight 缩小超过阈值时，维持吸底并请求补齐滚底', () => {
    const prev: ScrollViewportMetrics = {
      scrollTop: 1000,
      scrollHeight: 1600,
      clientHeight: 600,
    };
    const next: ScrollViewportMetrics = {
      scrollTop: 1000,
      scrollHeight: 1600,
      clientHeight: 400,
    };

    const result = evaluateAtBottomTransition({
      prevAtBottom: true,
      prevMetrics: prev,
      nextMetrics: next,
    });
    expect(result.atBottom).toBe(true);
    expect(result.shouldReassertBottom).toBe(true);
    expect(result.distancePx).toBe(200);
  });

  it('用户主动向上滚动离开阈值（即使流式内容同时增高）立即解除吸底，不抢占用户回看历史视角', () => {
    const prev: ScrollViewportMetrics = {
      scrollTop: 1000,
      scrollHeight: 1600,
      clientHeight: 600,
    };
    const next: ScrollViewportMetrics = {
      scrollTop: 780,
      scrollHeight: 1700,
      clientHeight: 600,
    };

    const scrolledUpResult = evaluateAtBottomTransition({
      prevAtBottom: true,
      prevMetrics: prev,
      nextMetrics: next,
    });
    expect(scrolledUpResult.atBottom).toBe(false);
    expect(scrolledUpResult.shouldReassertBottom).toBe(false);

    // 即使 scrollTop 尚未减小，只要命中用户显式向上滚轮意图窗口，也立即让出控制权。
    const wheelUpResult = evaluateAtBottomTransition({
      prevAtBottom: true,
      prevMetrics: prev,
      nextMetrics: { scrollTop: 1000, scrollHeight: 1850, clientHeight: 600 },
      userScrollUpIntent: true,
    });
    expect(wheelUpResult.atBottom).toBe(false);
    expect(wheelUpResult.shouldReassertBottom).toBe(false);
  });

  it('已脱离底部态后，后续内容持续增长保持不自动拉回，直至用户滚回阈值内重新进入吸底态', () => {
    const growingWhileAway = evaluateAtBottomTransition({
      prevAtBottom: false,
      prevMetrics: { scrollTop: 400, scrollHeight: 1600, clientHeight: 600 },
      nextMetrics: { scrollTop: 400, scrollHeight: 2200, clientHeight: 600 },
    });
    expect(growingWhileAway.atBottom).toBe(false);
    expect(growingWhileAway.shouldReassertBottom).toBe(false);

    const backNearBottom = evaluateAtBottomTransition({
      prevAtBottom: false,
      prevMetrics: { scrollTop: 400, scrollHeight: 2200, clientHeight: 600 },
      nextMetrics: { scrollTop: 1480, scrollHeight: 2200, clientHeight: 600 },
    });
    expect(backNearBottom.atBottom).toBe(true);
    expect(backNearBottom.shouldReassertBottom).toBe(false);
    expect(backNearBottom.distancePx).toBe(120);
  });

  it('轮次结算布局过渡窗口内，浏览器因高度先缩后涨被动 clamp scrollTop 时维持吸底并补齐置底；用户显式上滑仍立刻让出控制权', () => {
    // 典型场景：流式 ActiveTurnTail 卸载并移交历史块期间，scrollTop 先被浏览器 clamp 从 3200 降至 2300，
    // 随后已提交块与底部卡片展开至 3600，距底 700px > 160px 且 scrollTop 较上帧减小。
    const prev: ScrollViewportMetrics = {
      scrollTop: 3200,
      scrollHeight: 3800,
      clientHeight: 600,
    };
    const clampedThenExpanded: ScrollViewportMetrics = {
      scrollTop: 2300,
      scrollHeight: 3600,
      clientHeight: 600,
    };

    const settledResult = evaluateAtBottomTransition({
      prevAtBottom: true,
      prevMetrics: prev,
      nextMetrics: clampedThenExpanded,
      isLayoutTransitioning: true,
    });
    expect(settledResult).toEqual({
      atBottom: true,
      shouldReassertBottom: true,
      distancePx: 700,
    });

    // 若用户在该窗口内显式向上滚轮/触控，必须立刻解除吸底。
    const userOverride = evaluateAtBottomTransition({
      prevAtBottom: true,
      prevMetrics: prev,
      nextMetrics: clampedThenExpanded,
      isLayoutTransitioning: true,
      userScrollUpIntent: true,
    });
    expect(userOverride).toEqual({
      atBottom: false,
      shouldReassertBottom: false,
      distancePx: 700,
    });

    // 若用户本就停留在上方回看历史，轮次结算窗口也不会强行拉回底部。
    const awayResult = evaluateAtBottomTransition({
      prevAtBottom: false,
      prevMetrics: { scrollTop: 600, scrollHeight: 3800, clientHeight: 600 },
      nextMetrics: { scrollTop: 600, scrollHeight: 3600, clientHeight: 600 },
      isLayoutTransitioning: true,
    });
    expect(awayResult.atBottom).toBe(false);
    expect(awayResult.shouldReassertBottom).toBe(false);
  });
});

describe('BUG 0118: SessionStore 发信强制置底触发信号', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    useSessionStore.getState().reset();
    mockClient.sendSessionCommand.mockResolvedValue({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      seq: 1,
      turnId: 'turn-1',
      message: 'ok',
    });
  });

  afterEach(() => {
    useSessionStore.getState().reset();
  });

  it('激活会话发送用户发言指令（submitTurn / deliverTurn / steer / followUp）均递增 userSendScrollNonce', async () => {
    useSessionStore.setState({ activeSessionId: 'sess-a' });
    expect(useSessionStore.getState().userSendScrollNonce).toBe(0);

    await useSessionStore.getState().sendCommand({
      sessionId: 'sess-a',
      clientCmdId: 'cmd-1',
      submitTurn: { prompt: '你好' },
    });
    expect(useSessionStore.getState().userSendScrollNonce).toBe(1);

    await useSessionStore.getState().sendCommand({
      sessionId: 'sess-a',
      clientCmdId: 'cmd-2',
      deliverTurn: { intent: 'DELIVERY_INTENT_INSERT', content: { prompt: '补充一点' } },
    });
    expect(useSessionStore.getState().userSendScrollNonce).toBe(2);

    await useSessionStore.getState().sendCommand({
      sessionId: 'sess-a',
      clientCmdId: 'cmd-3',
      steer: { text: 'steer', expectedTurnId: 'turn-1' },
    });
    expect(useSessionStore.getState().userSendScrollNonce).toBe(3);

    await useSessionStore.getState().sendCommand({
      sessionId: 'sess-a',
      clientCmdId: 'cmd-4',
      followUp: { text: 'follow-up', expectedTurnId: 'turn-1' },
    });
    expect(useSessionStore.getState().userSendScrollNonce).toBe(4);
  });

  it('非激活会话发信或非发言控制指令不误触发当前视图强制置底', async () => {
    useSessionStore.setState({ activeSessionId: 'sess-a' });

    await useSessionStore.getState().sendCommand({
      sessionId: 'sess-other',
      clientCmdId: 'cmd-other',
      submitTurn: { prompt: '后台会话消息' },
    });
    expect(useSessionStore.getState().userSendScrollNonce).toBe(0);

    await useSessionStore.getState().sendCommand({
      sessionId: 'sess-a',
      clientCmdId: 'cmd-interrupt',
      interrupt: { reason: 'user_abort' },
    });
    expect(useSessionStore.getState().userSendScrollNonce).toBe(0);
  });
});
