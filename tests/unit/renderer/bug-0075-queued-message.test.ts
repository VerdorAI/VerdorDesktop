import { expect, it } from 'vitest';
import { applySessionFrame, createEmptySessionViewState, hydrateSessionSnapshot } from '@/entities/timeline';
import { deserializeLocalQueueItems, serializeLocalQueueItems } from '@shared/types/index';
import { makeFrame, makeSessionSummary } from './helpers/timeline-fixtures';

it.each([false, true])('BUG 0075 · 插入和排队回执不生成用户行，实际提交按回合显示同文消息（回放：%s）', (replay) => {
  let view = createEmptySessionViewState();
  type Frame = Parameters<typeof applySessionFrame>[1];
  function apply(seq: string, turnId: string, event: NonNullable<Frame['event']>, payload: object) {
    const frame: Frame = { sessionId: 'session', timestampUnixMs: seq, seq, turnId, event, [event]: payload };
    view = applySessionFrame(view, frame, replay);
  }
  apply('1', 'a', 'userTurnCommitted', { messageId: 'first', prompt: '开始' });
  apply('2', 'a', 'steerCommitted', { clientCmdId: 'q1', text: '继续' });
  apply('3', 'a', 'followUpCommitted', { clientCmdId: 'q2', text: '继续' });
  apply('4', 'a', 'queueUpdated', { steering: ['继续'], followUp: ['继续'] });
  expect(view.latestSeq).toBe('4');
  expect(view.remoteQueue).toEqual({ steering: ['继续'], followUp: ['继续'] });
  expect(view.activeTurn?.items.map((item) => item.id)).toEqual(['first']);
  apply('5', 'a', 'queueUpdated', { followUp: [] });
  expect(view.activeTurn?.items).toHaveLength(1);
  apply('6', 'b', 'userTurnCommitted', { messageId: 'second', prompt: '继续' });
  apply('7', 'c', 'userTurnCommitted', { messageId: 'third', prompt: '继续' });
  expect(view.committedTurns.map((turn) => turn.items.map((item) => item.id))).toEqual([['first'], ['second']]);
  expect(view.activeTurn?.items).toMatchObject([{ id: 'third', kind: 'user', turnId: 'c' }]);
});

it('已落库的历史回合仍可恢复最新队列快照，清空事件不会产生用户消息', () => {
  const queueDefaults = { issues: [], issuesComplete: false, steeringIds: [], paused: false, deliveryId: '', deliveryState: '', reason: '', followUpIds: [], queueRevision: '0' };
  const hydrate = (clear: boolean) => hydrateSessionSnapshot({
    deliveryQueue: null,
    session: makeSessionSummary({ activeTurnId: '', turnStatus: 'TURN_STATUS_COMPLETED' }),
    latestSeq: '4', recap: null, recapStatus: null, pendingApprovals: [], externalSubagents: [], availableCommands: [],
    oldestMessageSeq: '1', hasMoreMessages: false,
    continuationMarkers: [], activeContinuation: null, approvalExecutions: [], runtimeState: null, composerDraft: null, rightSideState: null, plans: [], sessionTasks: [], latestContextWindow: null,
    messages: [{
      sessionId: 'sess-1', messageId: 'original', seq: '1', turnId: 'turn-2',
      role: 'MESSAGE_ROLE_USER', createdUnixMs: '1', requestedModel: null,
      segmentId: '0', segmentProviderId: '', segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED', segmentAccountId: '',
      blocks: [{ block: 'text', text: { text: '原消息' } }],
    }],
    recentEvents: [
      makeFrame({ seq: '2', event: 'queueUpdated', queueUpdated: { ...queueDefaults, steering: [], followUp: ['待发'] } }),
      makeFrame({ seq: '3', event: 'queueUpdated', queueUpdated: { ...queueDefaults, steering: ['优先'], followUp: ['待发'] } }),
      ...(clear ? [makeFrame({ seq: '4', event: 'queueUpdated', queueUpdated: { ...queueDefaults, steering: [], followUp: [] } })] : []),
    ],
  });
  expect(hydrate(false).remoteQueue).toEqual({ ...queueDefaults, steering: ['优先'], followUp: ['待发'] });
  const cleared = hydrate(true);
  expect(cleared.remoteQueue).toEqual({ ...queueDefaults, steering: [], followUp: [] });
  expect(cleared.items).toMatchObject([{ kind: 'user', text: '原消息', turnId: 'turn-2' }]);
  expect(cleared.activeTurn).toBeNull();
});

it('同文队列重新打开后保留优先标记，不自动发送', () => {
  const base = { sessionId: 's', markup: '继续', plainText: '继续', createdUnixMs: 1 };
  const raw = serializeLocalQueueItems([{ ...base, id: 'a', insertNext: true }, { ...base, id: 'b' }]);
  const restored = deserializeLocalQueueItems(raw);
  expect(restored.map((item) => item.insertNext ?? false)).toEqual([true, false]);
  expect(restored.every((item) => item.pausedReason === 'restored_after_reload')).toBe(true);
});
