import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GetSessionSnapshotResponse__Output } from '@shared/types/index';
import { applySessionFrame, hydrateSessionSnapshot, type SessionViewState } from '@/entities/timeline/index';
import { MessageTurn } from '@/features/chat-timeline/MessageTurn';
import { useSessionStore } from '@/stores/session.store';
import { makeFrame, makeSessionSummary } from './helpers/timeline-fixtures';

// SSR 默认读 Zustand 初始快照；测试改为读取当前水合后的会话。
vi.mock('@/stores/session.store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/session.store')>();
  const store = actual.useSessionStore;
  return {
    ...actual,
    useSessionStore: Object.assign(
      (selector: (s: ReturnType<typeof store.getState>) => unknown) => selector(store.getState()),
      store,
    ),
  };
});

function snapshot(): GetSessionSnapshotResponse__Output {
  return {
    session: makeSessionSummary({ activeTurnId: '', turnStatus: 'TURN_STATUS_COMPLETED' }),
    latestSeq: '10', pendingApprovals: [], recentEvents: [], hasMoreMessages: false,
    oldestMessageSeq: '1', externalSubagents: [], availableCommands: [],
    deliveryQueue: null,
    recap: null,
    messages: ['a', 'b'].map((key, i) => ({
      requestedModel: null,
      messageId: key, sessionId: 'sess-1', seq: String(i + 1), turnId: 'turn-2',
      role: 'MESSAGE_ROLE_ASSISTANT', createdUnixMs: '1700000002000',
      blocks: [
        { block: 'toolUse', toolUse: {
          toolCallId: key, toolName: 'spawn_subsession', inputJson: '{"title":"同名"}',
        } },
        { block: 'toolResult', toolResult: {
          toolCallId: key, toolName: 'spawn_subsession', isError: false,
          output: JSON.stringify({ subsession_id: `sess_${key}` }),
        } },
      ],
    })),
  };
}

function approval(seq: string, key: string) {
  return makeFrame({ seq, event: 'approvalResolved', approvalResolved: {
    approvalId: `approval-${key}`, toolCallId: key, decision: 'APPROVAL_DECISION_KIND_ALLOW',
    resolvedByClientId: 'client', reason: '', updatedInputJson: '',
  } });
}

function notice(seq: string, key: string, level = 'info') {
  return makeFrame({ seq, event: 'systemNotice', systemNotice: {
    level, code: 'subsession_completed', message: `SubSession 同名 (sess_${key}) completed: 详情\n结果`,
  } });
}

function rows(view: SessionViewState) {
  useSessionStore.setState({ view });
  const html = renderToStaticMarkup(<MessageTurn turn={view.committedTurns[0]!} />);
  return html.split('data-subsession-id=').slice(1);
}

afterEach(() => { useSessionStore.getState().reset(); });

describe('时间线原位结果', () => {
  it('0066：历史审批按调用 ID 匹配同名操作，重复事件不重复展示或重启回合', () => {
    const view = hydrateSessionSnapshot({ ...snapshot(), recentEvents: [approval('3', 'b'), approval('4', 'b')] });
    expect(view.activeTurn).toBeNull();
    expect(view.items.filter((item) => item.kind === 'approval_resolved')).toHaveLength(1);
    const [a, b] = rows(view);
    expect(a).not.toContain('已授权');
    expect(b?.match(/已授权/g)).toHaveLength(1);
    const next = applySessionFrame(view, { ...approval('11', 'a'), turnId: '' });
    expect(next.activeTurn).toBeNull();
    expect(rows(next).map((row) => row.includes('已授权'))).toEqual([true, true]);
  });

  it.each(['', ' ', 'missing'])('0066：未匹配批准保留审计行，不标记同名工具：%j', (key) => {
    const view = hydrateSessionSnapshot({ ...snapshot(), recentEvents: [approval('3', key)] });
    const html = rows(view).join('');
    expect(html).toContain('approval-resolved-node');
    expect(html).not.toContain('approval-granted');
    expect(view.items.at(-1)).toMatchObject({ kind: 'approval_resolved', approvalId: `approval-${key}` });
  });

  it('0066：无回合与调用 ID 的批准仅保留已结算审计，不创建运行中的回合', () => {
    const view = hydrateSessionSnapshot({
      ...snapshot(), recentEvents: [{ ...approval('3', ''), turnId: '' }],
    });
    expect(view.activeTurn).toBeNull();
    expect(view.committedTurns.at(-1)).toMatchObject({
      status: 'completed', items: [{ kind: 'approval_resolved' }],
    });
  });

  it.each(['', ': 多行\n详情'])('0067：Go 引号标题中的伪状态不参与匹配，摘要 %j', (suffix) => {
    const title = JSON.stringify('分析 "引号" \\ (sess_a) completed: 🐾\n换行');
    const message = `SubSession ${title} (sess_b) completed${suffix}`;
    const frame = makeFrame({ seq: '11', event: 'systemNotice', systemNotice: {
      level: 'info', code: 'subsession_completed', message,
    } });
    for (const view of [
      applySessionFrame(hydrateSessionSnapshot(snapshot()), frame),
      hydrateSessionSnapshot({ ...snapshot(), recentEvents: [frame] }),
    ]) {
      expect(rows(view).map((row) => row.includes('已完成'))).toEqual([false, true]);
      expect(view.items).toHaveLength(2);
    }
  });

  it('0067：失败通知即使标题带伪完成状态也不隐藏', () => {
    const message = 'SubSession "任务 (sess_a) completed: 结果" (sess_b) failed: 超时';
    const frame = makeFrame({ seq: '11', event: 'systemNotice', systemNotice: {
      level: 'error', code: 'subsession_failed', message,
    } });
    const view = hydrateSessionSnapshot({ ...snapshot(), recentEvents: [frame] });
    expect(view.items.at(-1)).toMatchObject({ kind: 'system', isError: true, text: `[error] ${message}` });
    expect(view.subSessionCompletions?.size).toBe(0);
  });

  it('0067：同名子会话跨轮乱序完成，保留详情但不插入消息', () => {
    const view = hydrateSessionSnapshot(snapshot());
    const first = applySessionFrame(view, { ...notice('11', 'b'), turnId: 'turn-3' });
    expect(first.items).toBe(view.items);
    expect(first.subSessionCompletions?.get('sess_b')).toContain('详情');
    expect(rows(first).map((row) => row.includes('已完成'))).toEqual([false, true]);
    const next = applySessionFrame(first, notice('12', 'a'));
    expect(rows(next).map((row) => row.includes('已完成'))).toEqual([true, true]);
  });

  it('0067：只存系统消息时也按 ID 恢复，不误吞相同格式的用户正文', () => {
    const saved = snapshot();
    const text = '[info] SubSession 同名 (sess_b) completed: 结果';
    const message = {
      ...saved.messages[0]!, messageId: 'notice', seq: '3',
      blocks: [{ block: 'text' as const, text: { text } }],
    };
    const view = hydrateSessionSnapshot({
      ...saved,
      messages: [
        ...saved.messages,
        { ...message, role: 'MESSAGE_ROLE_SYSTEM' },
        { ...message, role: 'MESSAGE_ROLE_USER', messageId: 'user', seq: '4' },
      ],
    });
    expect(rows(view).map((row) => row.includes('已完成'))).toEqual([false, true]);
    expect(view.items.map((item) => item.kind)).toEqual(['tool_call', 'tool_call', 'user']);
  });

  it('0067：重开恢复已完成，警告和失败仍可见', () => {
    const view = hydrateSessionSnapshot({ ...snapshot(), recentEvents: [
      notice('3', 'a'), notice('4', 'b', 'warning'), notice('5', 'b', 'error'),
    ] });
    expect(rows(view).map((row) => row.includes('已完成'))).toEqual([true, false]);
    expect(view.items.filter((item) => item.kind === 'system')).toHaveLength(2);
    expect(view.items.at(-1)).toMatchObject({ isError: true });
  });
});
