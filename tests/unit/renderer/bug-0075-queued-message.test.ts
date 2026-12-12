import { expect, it } from 'vitest';
import { applySessionFrame, createEmptySessionViewState } from '@/entities/timeline';

it.each([false, true])('BUG 0075 · FollowUp 入队不生成用户行，实际提交按回合显示同文消息（回放：%s）', (replay) => {
  let view = createEmptySessionViewState();
  type Frame = Parameters<typeof applySessionFrame>[1];
  function apply(seq: string, turnId: string, event: NonNullable<Frame['event']>, payload: object) {
    const frame: Frame = { sessionId: 'session', timestampUnixMs: seq, seq, turnId, event, [event]: payload };
    view = applySessionFrame(view, frame, replay);
  }
  apply('1', 'a', 'userTurnCommitted', { messageId: 'first', prompt: '开始' });
  apply('2', 'a', 'followUpCommitted', { commandId: 'q1', text: '继续' });
  apply('3', 'a', 'followUpCommitted', { commandId: 'q2', text: '继续' });
  apply('4', 'a', 'queueUpdated', { followUp: ['继续', '继续'] });
  expect(view.latestSeq).toBe('4');
  expect(view.remoteQueue?.followUp).toEqual(['继续', '继续']);
  expect(view.activeTurn?.items.map((item) => item.id)).toEqual(['first']);
  apply('5', 'a', 'queueUpdated', { followUp: [] });
  expect(view.activeTurn?.items).toHaveLength(1);
  apply('6', 'b', 'userTurnCommitted', { messageId: 'second', prompt: '继续' });
  apply('7', 'c', 'userTurnCommitted', { messageId: 'third', prompt: '继续' });
  expect(view.committedTurns.map((turn) => turn.items.map((item) => item.id))).toEqual([['first'], ['second']]);
  expect(view.activeTurn?.items).toMatchObject([{ id: 'third', kind: 'user', turnId: 'c' }]);
});
