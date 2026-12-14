import { describe, expect, it } from 'vitest';
import { applySessionFrame, createEmptySessionViewState } from '@/entities/timeline';

describe('BUG 0096: SteerCommitted with messageId renders visibly in timeline and deduplicates', () => {
  it('appends persisted steer message to active turn when messageId is present', () => {
    let view = createEmptySessionViewState();
    view = applySessionFrame(view, {
      sessionId: 'sess-1',
      seq: '1',
      turnId: 'turn-1',
      timestampUnixMs: '1000',
      event: 'userTurnCommitted',
      userTurnCommitted: {
        messageId: 'msg-1',
        clientCmdId: 'cmd-1',
        clientId: 'c1',
        prompt: '开始任务',
        mentions: [],
        attachments: [],
        requestedModel: null,
        sourceDeliveryIds: [],
      },
    });

    view = applySessionFrame(view, {
      sessionId: 'sess-1',
      seq: '2',
      turnId: 'turn-1',
      timestampUnixMs: '1100',
      event: 'steerCommitted',
      steerCommitted: {
        clientCmdId: 'cmd-steer-1',
        clientId: 'c1',
        text: '请改用纯 Go 实现',
        messageId: 'msg-steer-1',
        mentions: ['internal/daemon/actor.go'],
        attachments: [],
      },
    });

    expect(view.activeTurn?.items.map((i) => i.id)).toEqual(['msg-1', 'msg-steer-1']);
    expect(view.activeTurn?.items[1]).toMatchObject({
      kind: 'user',
      text: '请改用纯 Go 实现',
      mentions: ['internal/daemon/actor.go'],
    });

    // 重复帧按 messageId 幂等去重
    view = applySessionFrame(view, {
      sessionId: 'sess-1',
      seq: '3',
      turnId: 'turn-1',
      timestampUnixMs: '1101',
      event: 'steerCommitted',
      steerCommitted: {
        clientCmdId: 'cmd-steer-1',
        clientId: 'c1',
        text: '请改用纯 Go 实现',
        messageId: 'msg-steer-1',
        mentions: ['internal/daemon/actor.go'],
        attachments: [],
      },
    });
    expect(view.activeTurn?.items.map((i) => i.id)).toEqual(['msg-1', 'msg-steer-1']);
  });
});
