import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  captureDeliveryGenieOrigin,
  consumePendingGenieMessage,
  rememberDeliveryGenieOrigin,
  resetMagicSendGenieState,
} from '@/components/ui/magic-send-genie';
import {
  applySessionFrame,
  createEmptySessionViewState,
  hydrateSessionSnapshot,
  type SessionViewState,
} from '@/entities/timeline';
import { RemoteQueueRimContent } from '@/features/chat-timeline/ComposerRimContents';
import { useSessionStore } from '@/stores/session.store';

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({ left, top, width, height }),
  } as DOMRect;
}

describe('插入确认受理：实际受理时间更新、顺序一致与 Genie 魔术动画复用', () => {
  beforeEach(() => {
    resetMagicSendGenieState();
  });

  afterEach(() => {
    resetMagicSendGenieState();
    vi.unstubAllGlobals();
  });

  it('实时流中 steerCommitted 以实际受理时间落位在前后两段助手输出之间，并更新会话 updatedUnixMs', () => {
    let view: SessionViewState = {
      ...createEmptySessionViewState(),
      session: {
        sessionId: 'sess-steer-1',
        title: '测试会话',
        workspaceRoot: '/repo',
        effectiveCwd: '/repo',
        harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
        providerId: 'antigravity',
        activeTurnId: 'turn-1',
        turnStatus: 'TURN_STATUS_RUNNING',
        latestSeq: '1',
        createdUnixMs: '1000',
        updatedUnixMs: '1000',
        undoCount: 0,
        redoCount: 0,
      } as NonNullable<ReturnType<typeof createEmptySessionViewState>['session']>,
    };

    view = applySessionFrame(view, {
      sessionId: 'sess-steer-1',
      seq: '1',
      turnId: 'turn-1',
      timestampUnixMs: '1000',
      event: 'userTurnCommitted',
      userTurnCommitted: {
        messageId: 'msg-u1',
        clientCmdId: 'cmd-u1',
        clientId: 'desk',
        prompt: '先查一下问题',
        mentions: [],
        attachments: [],
        requestedModel: null,
        sourceDeliveryIds: [],
      },
    });
    view = applySessionFrame(view, {
      sessionId: 'sess-steer-1',
      seq: '2',
      turnId: 'turn-1',
      timestampUnixMs: '2000',
      event: 'textDelta',
      textDelta: { itemId: 'default', delta: '前段回复', subagentId: '' },
    });
    view = applySessionFrame(view, {
      sessionId: 'sess-steer-1',
      seq: '3',
      turnId: 'turn-1',
      timestampUnixMs: '6500',
      event: 'steerCommitted',
      steerCommitted: {
        clientCmdId: 'cmd-steer-1',
        clientId: 'desk',
        text: '顺便把动画也复用上',
        messageId: 'msg-steer-1',
        mentions: [],
        attachments: [],
      },
    });
    view = applySessionFrame(view, {
      sessionId: 'sess-steer-1',
      seq: '4',
      turnId: 'turn-1',
      timestampUnixMs: '7000',
      event: 'textDelta',
      textDelta: { itemId: 'default', delta: '收到，按新指令继续', subagentId: '' },
    });

    expect(view.activeTurn?.items.map((item) => item.kind)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
    expect(view.activeTurn?.items[2]).toMatchObject({
      id: 'msg-steer-1',
      text: '顺便把动画也复用上',
      timestampUnixMs: 6500,
    });
    expect(view.activeTurn?.items[3]).toMatchObject({
      kind: 'assistant',
      text: '收到，按新指令继续',
    });
    expect(view.session?.updatedUnixMs).toBe('6500');
  });

  it('活跃轮中途快照水合时，已固化的插入前助手消息与插入用户消息不重放、不重复、不乱序', () => {
    const view = hydrateSessionSnapshot({
      session: {
        sessionId: 'sess-steer-2',
        activeTurnId: 'turn-1',
        turnStatus: 'TURN_STATUS_RUNNING',
        latestSeq: '17',
      },
      latestSeq: '17',
      messages: [
        {
          messageId: 'msg-u1',
          sessionId: 'sess-steer-2',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_USER',
          seq: '10',
          createdUnixMs: '1000',
          blocks: [{ block: 'text', text: { text: '原问题' } }],
        },
        {
          messageId: 'msg-a1',
          sessionId: 'sess-steer-2',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_ASSISTANT',
          seq: '15',
          createdUnixMs: '2000',
          blocks: [{ block: 'text', text: { text: '插入前助手输出' } }],
        },
        {
          messageId: 'msg-steer-1',
          sessionId: 'sess-steer-2',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_USER',
          seq: '16',
          createdUnixMs: '6500',
          blocks: [{ block: 'text', text: { text: '中途插入内容' } }],
        },
      ],
      recentEvents: [
        {
          sessionId: 'sess-steer-2',
          seq: '10',
          turnId: 'turn-1',
          timestampUnixMs: '1000',
          event: 'userTurnCommitted',
          userTurnCommitted: {
            messageId: 'msg-u1',
            prompt: '原问题',
            mentions: [],
            attachments: [],
            sourceDeliveryIds: [],
          },
        },
        {
          sessionId: 'sess-steer-2',
          seq: '11',
          turnId: 'turn-1',
          timestampUnixMs: '2000',
          event: 'textDelta',
          textDelta: { itemId: 'default', delta: '插入前助手输出', subagentId: '' },
        },
        {
          sessionId: 'sess-steer-2',
          seq: '16',
          turnId: 'turn-1',
          timestampUnixMs: '6500',
          event: 'steerCommitted',
          steerCommitted: {
            messageId: 'msg-steer-1',
            clientCmdId: 'cmd-s1',
            text: '中途插入内容',
            mentions: [],
            attachments: [],
          },
        },
        {
          sessionId: 'sess-steer-2',
          seq: '17',
          turnId: 'turn-1',
          timestampUnixMs: '7100',
          event: 'textDelta',
          textDelta: { itemId: 'default', delta: '插入后新回复', subagentId: '' },
        },
      ],
      pendingApprovals: [],
      externalSubagents: [],
      continuationMarkers: [],
      approvalExecutions: [],
      hasMoreMessages: false,
      oldestMessageSeq: '10',
    } as never);

    expect(
      view.activeTurn?.items.map((item) => ({
        kind: item.kind,
        text: 'text' in item ? item.text : '',
      })),
    ).toEqual([
      { kind: 'user', text: '原问题' },
      { kind: 'assistant', text: '插入前助手输出' },
      { kind: 'user', text: '中途插入内容' },
      { kind: 'assistant', text: '插入后新回复' },
    ]);
    expect(view.activeTurn?.items[2]?.timestampUnixMs).toBe(6500);

    // 历史快照水合绝不登记待发射 Genie 动效
    expect(consumePendingGenieMessage('sess-steer-2', '中途插入内容', 'msg-steer-1')).toBe(false);
  });

  it('远端队列行暴露稳定 data-slot 供 Genie 精准锚定起飞点，并支持跨批预缓存与停止按钮回退', () => {
    const html = renderToStaticMarkup(
      <RemoteQueueRimContent
        paused={false}
        hasPendingRemote
        issuesComplete
        canRetrieve
        busy={false}
        hasBlockingGate={false}
        recoverable={[]}
        steering={['插入到当前步骤后']}
        steeringIds={['cmd-steer-genie']}
        followUp={[]}
        followUpIds={[]}
        onQueueAction={() => {}}
        onRecoverDraft={() => {}}
        renderItemActions={() => null}
      />,
    );
    expect(html).toContain('data-slot="remote-queue-item"');
    expect(html).toContain('data-delivery-id="cmd-steer-genie"');
    expect(html).toContain('data-delivery-kind="steer"');

    // 模拟 DOM 存在队列项，先预缓存起飞位置，再卸载队列项，确认 captureDeliveryGenieOrigin 命中预缓存的紧凑右沿起点
    let queueMounted = true;
    const fakeQueueEl = {
      dataset: { deliveryId: 'cmd-steer-genie', deliveryKind: 'steer' },
      getBoundingClientRect: () => makeRect(300, 690, 640, 28),
    };
    const fakeInterruptBtn = {
      dataset: {},
      getBoundingClientRect: () => makeRect(912, 736, 28, 28),
    };
    vi.stubGlobal('document', {
      querySelectorAll: (selector: string) => {
        if (selector.includes('remote-queue-item')) {
          return queueMounted ? [fakeQueueEl] : [];
        }
        if (selector.includes('composer-interrupt-btn')) {
          return [fakeInterruptBtn];
        }
        return [];
      },
    });

    rememberDeliveryGenieOrigin('cmd-steer-genie', 'steer');
    queueMounted = false;

    const cachedOrigin = captureDeliveryGenieOrigin('cmd-steer-genie', 'steer');
    expect(cachedOrigin.sourceRect).toBeDefined();
    expect(cachedOrigin.sourceRect?.width).toBe(30);
    expect(cachedOrigin.sourceRect?.right).toBe(930);
    expect(cachedOrigin.sourceRect?.top).toBe(690);

    // 预缓存消费后若再次查询（例如极速受理未见托盘），回退至运行中停止按钮位置而非返回空导致跳过动画
    const fallbackOrigin = captureDeliveryGenieOrigin('cmd-steer-fast', 'steer');
    expect(fallbackOrigin.sourceRect).toMatchObject({ left: 912, top: 736, width: 28, height: 28 });
    expect(fallbackOrigin.pulseEl).toBe(fakeInterruptBtn);
  });

  it('applyBatchedFrames 在收到实时 steerCommitted 时按 messageId 精确登记 Genie，不误触其他同文本气泡', () => {
    const fakeQueueEl = {
      dataset: { deliveryId: 'cmd-steer-live', deliveryKind: 'steer' },
      getBoundingClientRect: () => makeRect(300, 690, 640, 28),
    };
    let queueMounted = true;
    vi.stubGlobal('document', {
      querySelectorAll: (selector: string) =>
        selector.includes('remote-queue-item') && queueMounted ? [fakeQueueEl] : [],
    });

    const initial = applySessionFrame(createEmptySessionViewState(), {
      sessionId: 'sess-genie-live',
      seq: '1',
      turnId: 'turn-1',
      timestampUnixMs: '1000',
      event: 'userTurnCommitted',
      userTurnCommitted: {
        messageId: 'msg-u1',
        clientCmdId: 'cmd-u1',
        clientId: 'desk',
        prompt: '继续',
        mentions: [],
        attachments: [],
        requestedModel: null,
        sourceDeliveryIds: [],
      },
    });
    const withQueue = applySessionFrame(initial, {
      sessionId: 'sess-genie-live',
      seq: '2',
      turnId: 'turn-1',
      timestampUnixMs: '2000',
      event: 'queueUpdated',
      queueUpdated: {
        steering: ['继续'],
        steeringIds: ['cmd-steer-live'],
        followUp: [],
        followUpIds: [],
        paused: false,
        issues: [],
        issuesComplete: true,
        deliveryId: 'cmd-steer-live',
        deliveryState: 'dispatching',
        queueRevision: '1',
        reason: '',
      },
    });

    useSessionStore.setState({
      activeSessionId: 'sess-genie-live',
      view: withQueue,
    });

    // 批 1：queueUpdated(accepted) 先到达并卸载托盘
    useSessionStore.getState().applyBatchedFrames([
      {
        sessionId: 'sess-genie-live',
        seq: '3',
        turnId: 'turn-1',
        timestampUnixMs: '5500',
        event: 'queueUpdated',
        queueUpdated: {
          steering: [],
          steeringIds: [],
          followUp: [],
          followUpIds: [],
          paused: false,
          issues: [],
          issuesComplete: true,
          deliveryId: 'cmd-steer-live',
          deliveryState: 'accepted',
          queueRevision: '2',
          reason: '',
        },
      },
    ]);
    queueMounted = false;

    // 批 2：steerCommitted 到达，按精确 messageId 登记 Genie
    useSessionStore.getState().applyBatchedFrames([
      {
        sessionId: 'sess-genie-live',
        seq: '4',
        turnId: 'turn-1',
        timestampUnixMs: '5510',
        event: 'steerCommitted',
        steerCommitted: {
          clientCmdId: 'cmd-steer-live',
          clientId: 'desk',
          text: '继续',
          messageId: 'msg-steer-live',
          mentions: [],
          attachments: [],
        },
      },
    ]);

    // 即使文案与旧消息完全相同，非目标 messageId 绝不误消费
    expect(consumePendingGenieMessage('sess-genie-live', '继续', 'msg-u1')).toBe(false);
    // 真实落位的新插入气泡精确消费一次，二次不再重播
    expect(consumePendingGenieMessage('sess-genie-live', '继续', 'msg-steer-live')).toBe(true);
    expect(consumePendingGenieMessage('sess-genie-live', '继续', 'msg-steer-live')).toBe(false);
  });
});
