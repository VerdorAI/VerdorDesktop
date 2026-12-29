import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GetSessionSnapshotResponse__Output } from '@shared/types/index';
import { applySessionFrame, hydrateSessionSnapshot, type SessionViewState } from '@/entities/timeline/index';
import { ApprovalResolvedBanner } from '@/features/approval/ApprovalResolvedBanner';
import { ActivityTimeline, partitionActivityTimelineNodes } from '@/features/chat-timeline/ActivityTimeline';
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
    recapStatus: null,
    continuationMarkers: [],
    activeContinuation: null,
    approvalExecutions: [],
    runtimeState: null,
    composerDraft: null,
    rightSideState: null,
    plans: [],
    sessionTasks: [], latestContextWindow: null,
    messages: ['a', 'b'].map((key, i) => ({
      requestedModel: null,
      messageId: key, sessionId: 'sess-1', seq: String(i + 1), turnId: 'turn-2',
      role: 'MESSAGE_ROLE_ASSISTANT', createdUnixMs: '1700000002000',
      segmentId: '0', segmentProviderId: '', segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED', segmentAccountId: '',
      blocks: [
        { block: 'toolUse', toolUse: {
          toolCallId: key, toolName: 'spawn_subsession', inputJson: '{"title":"同名"}', toolMeta: null,
        } },
        { block: 'toolResult', toolResult: {
          toolCallId: key, toolName: 'spawn_subsession', isError: false,
          output: JSON.stringify({ subsession_id: `sess_${key}` }), toolMeta: null,
        } },
      ],
    })),
  };
}

function approval(seq: string, key: string) {
  return makeFrame({ seq, event: 'approvalResolved', approvalResolved: {
    approvalId: `approval-${key}`, toolCallId: key, toolName: '', decision: 'APPROVAL_DECISION_KIND_ALLOW',
    resolvedByClientId: 'client', reason: '', updatedInputJson: '',
  } });
}

function notice(seq: string, key: string, level = 'info') {
  return makeFrame({ seq, event: 'systemNotice', systemNotice: {
    level, code: 'subsession_completed', message: `SubSession 同名 (sess_${key}) completed: 详情\n结果`, params: {},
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
    // 唯一命中的允许裁决已原地合入对应 tool_call，不再残留独立 approval_resolved 审计行。
    expect(view.items.filter((item) => item.kind === 'approval_resolved')).toHaveLength(0);
    const [a, b] = rows(view);
    expect(a).not.toContain('已授权');
    expect(b?.match(/已授权/g)).toHaveLength(1);
    const next = applySessionFrame(view, { ...approval('11', 'a'), turnId: '' });
    expect(next.activeTurn).toBeNull();
    expect(rows(next).map((row) => row.includes('已授权'))).toEqual([true, true]);
  });

  it('0086：连续已授权 MCP 调用合入操作行且保持连续折叠组，未匹配/拒绝审计行绝不裸露 tc_mcp_* 内部 ID', () => {
    let view = hydrateSessionSnapshot({
      ...snapshot(),
      session: makeSessionSummary({ activeTurnId: 'turn-mcp', turnStatus: 'TURN_STATUS_RUNNING' }),
      messages: [],
    });
    for (const [idx, callId, screen] of [
      [1, 'call-mcp-1', 'screen-a'],
      [2, 'call-mcp-2', 'screen-b'],
    ] as const) {
      view = applySessionFrame(view, makeFrame({
        seq: String(10 + idx * 2),
        turnId: 'turn-mcp',
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: callId,
          toolName: 'call_mcp_tool',
          inputJson: JSON.stringify({ ServerName: 'stitch', ToolName: 'get_screen', Arguments: { id: screen } }),
          subagentId: '',
          parentToolCallId: '',
          linkedSubagentId: '',
          recognitionTier: '',
          toolMeta: null,
        },
      }));
      view = applySessionFrame(view, makeFrame({
        seq: String(10 + idx * 2 + 1),
        turnId: 'turn-mcp',
        event: 'approvalResolved',
        approvalResolved: {
          approvalId: `apr-mcp-${idx}`,
          toolCallId: callId,
          toolName: 'mcp__stitch__get_screen',
          decision: 'APPROVAL_DECISION_KIND_ALLOW',
          resolvedByClientId: 'desktop-1',
          reason: '',
          updatedInputJson: '',
        },
      }));
    }

    expect(view.items.filter((item) => item.kind === 'approval_resolved')).toHaveLength(0);
    const tools = view.items.filter((item) => item.kind === 'tool_call');
    expect(tools).toHaveLength(2);
    expect(tools.every((t) => t.approvalGranted)).toBe(true);
    expect(tools[0]!.activity.target).toBe('stitch / get_screen');

    // 连续两条已授权 MCP 调用合并为单个 tool_group，不被审批横幅切碎
    const segments = partitionActivityTimelineNodes(tools);
    expect(segments).toHaveLength(1);
    expect(segments[0]?.kind).toBe('tool_group');
    const timelineHtml = renderToStaticMarkup(<ActivityTimeline nodes={tools} />);
    expect(timelineHtml.match(/已授权/g)).toHaveLength(2);

    // 无法关联或被拒绝的审计行严禁裸露 tc_mcp_* 内部 ID，应展示可读工具名
    const orphanHtml = renderToStaticMarkup(
      <ApprovalResolvedBanner
        item={{
          id: 'orphan-1',
          kind: 'approval_resolved',
          turnId: 'turn-mcp',
          approvalId: 'apr-orphan',
          toolCallId: 'tc_mcp_0c8852f4-ca20-4aea-87c2-25b8ed8c262d',
          toolName: 'mcp__stitch__get_screen',
          decision: 'APPROVAL_DECISION_KIND_ALLOW',
          resolvedByClientId: '',
          reason: '',
          timestampUnixMs: 1700000000000,
        }}
      />,
    );
    expect(orphanHtml).not.toContain('tc_mcp_');
    expect(orphanHtml).toContain('stitch / get_screen');

    const bareOrphanHtml = renderToStaticMarkup(
      <ApprovalResolvedBanner
        item={{
          id: 'orphan-2',
          kind: 'approval_resolved',
          turnId: 'turn-mcp',
          approvalId: 'apr-orphan-2',
          toolCallId: 'tc_plg_812ee4ba-0bb9-44fd-a200-849e9edf1153',
          decision: 'APPROVAL_DECISION_KIND_DENY',
          resolvedByClientId: '',
          reason: '',
          timestampUnixMs: 1700000000000,
        }}
      />,
    );
    expect(bareOrphanHtml).not.toContain('tc_plg_');
    expect(bareOrphanHtml).toContain('已拒绝');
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
      level: 'info', code: 'subsession_completed', message, params: {},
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
      level: 'error', code: 'subsession_failed', message, params: {},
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
