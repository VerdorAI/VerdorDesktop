/**
 * `[Unit]` `SessionViewState.plans` 权威归约水合、防倒灌守卫、引用稳定性与 Web ConnectRPC 归一化单测（`design/0075`）。
 */

import { describe, expect, it } from 'vitest';
import {
  normalizeSessionSummary,
  type GetSessionSnapshotResponse__Output,
  type SessionPlanEntry__Output,
  type SessionPlanSnapshot__Output,
  type SessionServerFrame__Output,
} from '@shared/types/index';
import {
  ACTIVITY_VERB_LABELS,
  applySessionFrame,
  createEmptySessionViewState,
  hydrateSessionSnapshot,
} from '@/entities/timeline';
import { normalizeConnectSessionSnapshot } from '@/platform/web/service-rpc';
import { normalizeSessionServerFrame } from '@/platform/web/streams';

// ==============================
// 私有测试夹具工厂
// ==============================

function makePlanEntry(overrides: Partial<SessionPlanEntry__Output> = {}): SessionPlanEntry__Output {
  return {
    id: 'step-1', content: '检查会话协议契约', activeLabel: '', description: '',
    status: 'PLAN_ENTRY_STATUS_PENDING', priority: '', blockedBy: [], owner: '',
    ...overrides,
  };
}

function makePlan(overrides: Partial<SessionPlanSnapshot__Output> = {}): SessionPlanSnapshot__Output {
  return {
    planId: 'default', subagentId: '', kind: 'PLAN_KIND_CHECKLIST', title: '', explanation: '',
    entries: [makePlanEntry()], markdownContent: '', filePath: '', turnId: 'turn-1',
    revision: '1', updatedUnixMs: '1766000000000',
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<GetSessionSnapshotResponse__Output> = {}): GetSessionSnapshotResponse__Output {
  return {
    session: normalizeSessionSummary({
      sessionId: 'sess-plan-1', title: '计划归约测试', workspaceRoot: '/repo',
      harnessKind: 'HARNESS_KIND_ANTIGRAVITY', latestSeq: overrides.latestSeq ?? '10',
      turnStatus: 'TURN_STATUS_COMPLETED', activeTurnId: '',
    }),
    latestSeq: '10', messages: [], pendingApprovals: [], recentEvents: [],
    hasMoreMessages: false, oldestMessageSeq: '1', externalSubagents: [], availableCommands: [],
    recap: null, recapStatus: null, deliveryQueue: null, continuationMarkers: [],
    activeContinuation: null, approvalExecutions: [], runtimeState: null,
    composerDraft: null, rightSideState: null, plans: [], sessionTasks: [], latestContextWindow: null,
    ...overrides,
  };
}

function makeFrame(
  overrides: Partial<SessionServerFrame__Output> & {
    event: NonNullable<SessionServerFrame__Output['event']>;
    seq: string;
  },
): SessionServerFrame__Output {
  return { sessionId: 'sess-plan-1', turnId: 'turn-1', timestampUnixMs: '1766000001000', ...overrides };
}

function makeWatchAttachedFrame(
  plans: SessionPlanSnapshot__Output[],
  latestSeq: string,
  replayFromSeq = '0',
): SessionServerFrame__Output {
  return makeFrame({
    seq: '0',
    event: 'watchAttached',
    watchAttached: {
      daemonEpoch: 'ep-1', latestSeq, replayFromSeq, harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
      harnessCapabilities: null, activeTurnId: '', turnStatus: 'TURN_STATUS_COMPLETED',
      pendingApprovals: [], configOptions: [], externalSubagents: [], availableCommands: [],
      controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD', providerId: 'antigravity',
      deliveryQueue: null, recovery: null, runtimeState: null, accountId: '', accountLabel: '',
      plans, sessionTasks: [], latestContextWindow: null,
    },
  });
}

// ==============================
// 归约、水合与归一化契约断言
// ==============================

describe('SessionViewState.plans 归约与快照水合（design/0075）', () => {
  it('空状态与空快照初始化 plans=[] 且 hasServerPlans=false；非空快照按槽位水合并保留高 revision', () => {
    const empty = createEmptySessionViewState();
    expect(empty.plans).toEqual([]);
    expect(empty.hasServerPlans).toBe(false);

    const emptySnap = hydrateSessionSnapshot(makeSnapshot({ plans: [] }));
    expect(emptySnap.plans).toEqual([]);
    expect(emptySnap.hasServerPlans).toBe(false);

    const hydrated = hydrateSessionSnapshot(makeSnapshot({
      plans: [
        makePlan({ revision: '2', title: '旧版计划' }),
        makePlan({ subagentId: 'sub-1', planId: 'default', revision: '7', title: '子代理计划' }),
        makePlan({ revision: '10', title: '新版计划' }),
      ],
    }));
    expect(hydrated.hasServerPlans).toBe(true);
    expect(hydrated.plans).toHaveLength(2);
    expect(hydrated.plans.find((p) => p.subagentId === '')?.title).toBe('新版计划');
    expect(hydrated.plans.find((p) => p.subagentId === 'sub-1')?.title).toBe('子代理计划');
  });

  it('关键守卫 ①：hydrateSessionSnapshot 跳过权威快照窗口内的历史 planUpdated 帧防倒灌，放行窗口外增量帧', () => {
    const stalePlanFrame = makeFrame({
      seq: '12',
      event: 'planUpdated',
      planUpdated: { plan: makePlan({ revision: '12', title: '已回退轮次历史计划' }), removed: false },
    });
    const hydratedCleared = hydrateSessionSnapshot(makeSnapshot({
      latestSeq: '20', plans: [], recentEvents: [stalePlanFrame],
    }));
    expect(hydratedCleared.plans).toEqual([]);
    expect(hydratedCleared.hasServerPlans).toBe(false);

    const aheadFrame = makeFrame({
      seq: '21',
      event: 'planUpdated',
      planUpdated: { plan: makePlan({ revision: '21', title: '窗口外最新计划' }), removed: false },
    });
    const hydratedAhead = hydrateSessionSnapshot(makeSnapshot({
      latestSeq: '20',
      plans: [makePlan({ revision: '18', title: '快照权威计划' })],
      recentEvents: [stalePlanFrame, aheadFrame],
    }));
    expect(hydratedAhead.plans).toHaveLength(1);
    expect(hydratedAhead.plans[0]?.title).toBe('窗口外最新计划');
    expect(hydratedAhead.plans[0]?.revision).toBe('21');
  });

  it('planUpdated 支持按 (subagentId, planId) 增删改、BigInt revision 单调去重及空删幂等', () => {
    let view = hydrateSessionSnapshot(makeSnapshot({ latestSeq: '1', plans: [] }));

    view = applySessionFrame(view, makeFrame({
      seq: '2', event: 'planUpdated',
      planUpdated: { plan: makePlan({ revision: '2', title: '阶段 1' }), removed: false },
    }));
    view = applySessionFrame(view, makeFrame({
      seq: '3', event: 'planUpdated',
      planUpdated: {
        plan: makePlan({ subagentId: 'sub-a', planId: 'default', revision: '3', title: '子代理槽位' }),
        removed: false,
      },
    }));
    expect(view.hasServerPlans).toBe(true);
    expect(view.plans).toHaveLength(2);

    // BigInt 比较：'10' > '2'（避免字典序错误）
    view = applySessionFrame(view, makeFrame({
      seq: '10', event: 'planUpdated',
      planUpdated: { plan: makePlan({ revision: '10', title: '阶段 2' }), removed: false },
    }));
    expect(view.plans.find((p) => p.subagentId === '')?.title).toBe('阶段 2');

    // 低 revision（9 < 10）与重复非零 revision（10 === 10）均原引用丢弃
    const prevPlans = view.plans;
    const afterStale = applySessionFrame(view, makeFrame({
      seq: '11', event: 'planUpdated',
      planUpdated: { plan: makePlan({ revision: '9', title: '乱序旧计划' }), removed: false },
    }));
    expect(afterStale.plans).toBe(prevPlans);
    expect(afterStale.plans.find((p) => p.subagentId === '')?.title).toBe('阶段 2');

    const afterDup = applySessionFrame(afterStale, makeFrame({
      seq: '11', event: 'planUpdated',
      planUpdated: { plan: makePlan({ revision: '10', title: '重复修订号' }), removed: false },
    }));
    expect(afterDup).toBe(afterStale);

    // removed=true 精确移除主计划槽位并保留子代理槽位；对不存在槽位移除保持原引用
    view = applySessionFrame(afterStale, makeFrame({
      seq: '12', event: 'planUpdated',
      planUpdated: { plan: makePlan({ revision: '12', entries: [] }), removed: true },
    }));
    expect(view.hasServerPlans).toBe(true);
    expect(view.plans.map((p) => p.subagentId)).toEqual(['sub-a']);

    const afterRemoveMissing = applySessionFrame(view, makeFrame({
      seq: '13', event: 'planUpdated',
      planUpdated: { plan: makePlan({ planId: 'nonexistent', revision: '13' }), removed: true },
    }));
    expect(afterRemoveMissing.plans).toBe(view.plans);
  });

  it('watchAttached 同步权威槽位、相同内容保持原引用，断线清空无重放收敛为空、有重放待重放帧收敛', () => {
    const p5 = makePlan({ revision: '5', title: '执行步骤' });
    let view = hydrateSessionSnapshot(makeSnapshot({ latestSeq: '5', plans: [] }));

    view = applySessionFrame(view, makeWatchAttachedFrame([p5], '5'));
    expect(view.hasServerPlans).toBe(true);
    expect(view.plans).toEqual([p5]);

    const plansRef = view.plans;
    view = applySessionFrame(view, makeWatchAttachedFrame([makePlan({ revision: '5', title: '执行步骤' })], '5'));
    expect(view.plans).toBe(plansRef);

    // 有后续重放（replayFromSeq=6..9）时保留本地槽位，交由重放帧精确收敛
    const withReplay = applySessionFrame(view, makeWatchAttachedFrame([], '9', '6'));
    expect(withReplay.plans).toBe(plansRef);

    // 无重放且服务端 latestSeq=9 > maxLocalRev=5，收敛为空数组
    const cleared = applySessionFrame(view, makeWatchAttachedFrame([], '9', '0'));
    expect(cleared.plans).toEqual([]);
    expect(cleared.hasServerPlans).toBe(true);
  });

  it('关键守卫 ② & ③：非 planUpdated 帧严格保持 prev.plans 引用相等，并衔接回退与重做广播的新 planUpdated', () => {
    let view = hydrateSessionSnapshot(makeSnapshot({
      latestSeq: '10', plans: [makePlan({ revision: '10', title: '回退前计划' })],
    }));
    const plansRef = view.plans;

    view = applySessionFrame(view, makeFrame({
      seq: '11', event: 'textDelta', textDelta: { itemId: 't1', delta: '流式正文', subagentId: '' },
    }));
    expect(view.plans).toBe(plansRef);

    view = applySessionFrame(view, makeFrame({
      seq: '12', event: 'heartbeat', heartbeat: { daemonEpoch: 'ep-1', latestSeq: '12' },
    }));
    expect(view.plans).toBe(plansRef);

    // sessionRolledBack 保持原 plans 引用不变，随后同 out.EventSeq(15) 广播的 planUpdated 顺利生效
    view = applySessionFrame(view, makeFrame({
      seq: '15', event: 'sessionRolledBack',
      sessionRolledBack: {
        mode: 'ROLLBACK_MODE_CONVERSATION_ONLY', targetTurnId: 'turn-1', rolledBackTurnIds: ['turn-2'],
        undoCount: 1, redoCount: 1, restoredPrompt: '', restoredMentions: [], restoredAttachments: [],
        restoredFilesCount: 0, skippedLargeFiles: [],
      },
    }));
    expect(view.plans).toBe(plansRef);

    view = applySessionFrame(view, makeFrame({
      seq: '15', event: 'planUpdated',
      planUpdated: { plan: makePlan({ revision: '15', title: '回退后重建计划' }), removed: false },
    }));
    expect(view.plans).not.toBe(plansRef);
    expect(view.plans[0]?.title).toBe('回退后重建计划');

    // sessionRedone 同样保持引用稳定并衔接更高 revision 计划帧
    const afterRbPlans = view.plans;
    view = applySessionFrame(view, makeFrame({
      seq: '20', event: 'sessionRedone',
      sessionRedone: {
        restoredMessages: [], undoCount: 2, redoCount: 0,
        mode: 'ROLLBACK_MODE_CONVERSATION_ONLY', restoredFilesCount: 0,
      },
    }));
    expect(view.plans).toBe(afterRbPlans);

    view = applySessionFrame(view, makeFrame({
      seq: '0', event: 'planUpdated',
      planUpdated: { plan: makePlan({ revision: '20', title: '重做后恢复计划' }), removed: false },
    }));
    expect(view.plans[0]?.title).toBe('重做后恢复计划');
    expect(view.plans[0]?.revision).toBe('20');
  });

  it('Web ConnectRPC snake_case 归一化覆盖 Snapshot / WatchAttached / PlanUpdated 全字段与空数组防御', () => {
    const snap = normalizeConnectSessionSnapshot({
      latestSeq: '42',
      plans: [
        {
          plan_id: 'default', subagent_id: 'sub-x', kind: 1, title: '实现薄封装', explanation: '按阶段推进',
          entries: [
            {
              id: 'e-1', content: '更新协议映射', active_label: '正在更新协议映射',
              description: '补齐 snake_case 归一化', status: 2, priority: 'high',
              blocked_by: ['e-0'], owner: 'sub-x',
            },
            { id: 'e-2', content: '跳过冗余步骤', status: 'PLAN_ENTRY_STATUS_SKIPPED' },
          ],
          markdown_content: '# 方案正文', file_path: 'docs/plan.md',
          turn_id: 'turn-7', revision: '42', updated_unix_ms: '1766000042000',
        },
      ],
    } as unknown as GetSessionSnapshotResponse__Output);

    expect(snap.plans).toEqual([
      {
        planId: 'default', subagentId: 'sub-x', kind: 'PLAN_KIND_CHECKLIST',
        title: '实现薄封装', explanation: '按阶段推进',
        entries: [
          {
            id: 'e-1', content: '更新协议映射', activeLabel: '正在更新协议映射',
            description: '补齐 snake_case 归一化', status: 'PLAN_ENTRY_STATUS_IN_PROGRESS',
            priority: 'high', blockedBy: ['e-0'], owner: 'sub-x',
          },
          {
            id: 'e-2', content: '跳过冗余步骤', activeLabel: '', description: '',
            status: 'PLAN_ENTRY_STATUS_SKIPPED', priority: '', blockedBy: [], owner: '',
          },
        ],
        markdownContent: '# 方案正文', filePath: 'docs/plan.md',
        turnId: 'turn-7', revision: '42', updatedUnixMs: '1766000042000',
      },
    ]);
    expect(normalizeConnectSessionSnapshot({}).plans).toEqual([]);

    const waFrame = normalizeSessionServerFrame({
      session_id: 'sess-1', seq: '1', watch_attached: { latest_seq: '1' },
    });
    expect(waFrame.event).toBe('watchAttached');
    expect(waFrame.watchAttached?.plans).toEqual([]);

    const puFrame = normalizeSessionServerFrame({
      session_id: 'sess-1', seq: '43', turn_id: 'turn-7',
      plan_updated: {
        plan: {
          plan_id: 'proposed:item-1', kind: 2, markdown_content: '## 提案',
          file_path: 'plan.md', turn_id: 'turn-7', revision: '43', updated_unix_ms: '1766000043000',
        },
        removed: false,
      },
    });
    expect(puFrame.event).toBe('planUpdated');
    expect(puFrame.planUpdated).toEqual({
      removed: false,
      plan: {
        planId: 'proposed:item-1', subagentId: '', kind: 'PLAN_KIND_MARKDOWN',
        title: '', explanation: '', entries: [], markdownContent: '## 提案',
        filePath: 'plan.md', turnId: 'turn-7', revision: '43', updatedUnixMs: '1766000043000',
      },
    });
  });

  it('单点冻结的 ActivityVerbKind.plan 具备合法双态本地化文案', () => {
    expect(ACTIVITY_VERB_LABELS.plan.active).toBeTruthy();
    expect(ACTIVITY_VERB_LABELS.plan.done).toBeTruthy();
    expect(ACTIVITY_VERB_LABELS.plan.active).not.toContain('activity.verbs.plan');
    expect(ACTIVITY_VERB_LABELS.plan.done).not.toContain('activity.verbs.plan');
  });
});
