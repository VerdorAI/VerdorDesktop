import { describe, expect, it } from 'vitest';
import type { NoticeFrame__Output } from '../../../src/shared/gen/verdor/core/v1/NoticeFrame';
import {
  BACKGROUND_TASK_MIN_DURATION_MS,
  NOTIFICATION_BURST_LIMIT,
  NotificationFloodGuard,
  buildNotificationFromNotice,
  isQuickApprovalAllowed,
  shouldSuppressByFocus,
} from '../../../src/shared/notifications-policy';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  sanitizeNotificationPreferences,
  type NotificationFocusContext,
} from '../../../src/shared/types/notifications';

const BASE_FOCUS: NotificationFocusContext = {
  activeNodeId: 'node-1',
  activeSessionId: 'sess-active',
  activeRoute: '/nodes/node-1/sessions/sess-active',
  runningItems: [],
  pendingApprovalCount: 0,
};

function makeApprovalFrame(
  overrides: Partial<NonNullable<NoticeFrame__Output['approvalPending']>> = {},
): NoticeFrame__Output {
  return {
    noticeId: 'n-app-1',
    timestampUnixMs: '1700000000000',
    payload: 'approvalPending',
    approvalPending: {
      approvalId: 'apr-1',
      sessionId: 'sess-bg',
      toolCallId: 'tc-1',
      toolName: 'edit_file',
      summary: '修改 src/app.ts 第 12 行',
      expandsParentScope: false,
      originTitle: '',
      originSessionId: '',
      parentSessionId: '',
      subagentId: '',
      subagentTitle: '',
      originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
      originModelId: '',
      decisionContext: '',
      interactionKind: 'approval',
      ...overrides,
    },
  };
}

describe('notifications-policy · 快捷审批安全白名单', () => {
  it('允许常规工具审批提供快捷批准按钮', () => {
    expect(
      isQuickApprovalAllowed({
        approvalId: 'apr-safe',
        toolName: 'edit_file',
        summary: '更新 README.md 说明',
        expandsParentScope: false,
        interactionKind: 'approval',
      }),
    ).toBe(true);
  });

  it.each([
    ['缺少 approvalId', { approvalId: '', toolName: 'edit_file', summary: 'ok' }],
    [
      '跨工作区扩权 expandsParentScope',
      { approvalId: 'apr-2', toolName: 'edit_file', summary: 'read /etc', expandsParentScope: true },
    ],
    [
      '交互式表单 elicitation',
      { approvalId: 'apr-3', toolName: 'ask_user', summary: '填表', interactionKind: 'elicitation' },
    ],
    [
      'Computer Use 工具',
      { approvalId: 'apr-4', toolName: 'verdor_computer_act', summary: '点击按钮' },
    ],
    [
      '破坏性命令 rm -rf',
      { approvalId: 'apr-5', toolName: 'bash', summary: '执行 rm -rf /tmp/project' },
    ],
    [
      '破坏性命令 git reset --hard',
      { approvalId: 'apr-6', toolName: 'bash', summary: 'git reset --hard HEAD~3' },
    ],
    [
      '破坏性命令 git push --force',
      { approvalId: 'apr-7', toolName: 'bash', summary: 'git push origin main --force' },
    ],
    [
      '高危数据库命令 DROP TABLE',
      { approvalId: 'apr-8', toolName: 'sql', summary: 'DROP TABLE users;' },
    ],
    [
      '提权命令 sudo',
      { approvalId: 'apr-9', toolName: 'bash', summary: 'sudo chmod 777 /var' },
    ],
  ])('禁止高风险/非标准审批快捷批准：%s', (_label, notice) => {
    expect(isQuickApprovalAllowed(notice)).toBe(false);
  });
});

describe('notifications-policy · NoticeFrame 归一化与脱敏规则', () => {
  it('审批通知在未锁屏且白名单通过时附带 允许一次/拒绝/查看详情；扩权审批仅保留查看详情', () => {
    const safePayload = buildNotificationFromNotice(makeApprovalFrame(), {
      nodeId: 'node-1',
      prefs: DEFAULT_NOTIFICATION_PREFERENCES,
      isLocked: false,
    });
    expect(safePayload?.canQuickApprove).toBe(true);
    expect(safePayload?.actions.map((a) => a.id)).toEqual(['deny', 'open', 'approve_once']);

    const expandedPayload = buildNotificationFromNotice(
      makeApprovalFrame({ expandsParentScope: true, summary: '访问工作区外目录' }),
      {
        nodeId: 'node-1',
        prefs: DEFAULT_NOTIFICATION_PREFERENCES,
        isLocked: false,
      },
    );
    expect(expandedPayload?.canQuickApprove).toBe(false);
    expect(expandedPayload?.actions.map((a) => a.id)).toEqual(['open']);
    expect(expandedPayload?.level).toBe('error');
  });

  it('锁屏开启隐藏内容时脱敏全部标题、正文并禁用快捷审批按钮', () => {
    const masked = buildNotificationFromNotice(makeApprovalFrame(), {
      nodeId: 'node-1',
      prefs: DEFAULT_NOTIFICATION_PREFERENCES,
      isLocked: true,
    });
    expect(masked?.maskedForLockScreen).toBe(true);
    expect(masked?.canQuickApprove).toBe(false);
    expect(masked?.title).toBe('有一项操作等待确认');
    expect(masked?.body).not.toContain('src/app.ts');
  });

  it('对话完成通知遵循 showMessagePreview 偏好，且抑制纯派生子会话结算；waitingForDecision 中间态不得误报已完成', () => {
    const frame: NoticeFrame__Output = {
      noticeId: 'n-turn-1',
      timestampUnixMs: '1700000001000',
      payload: 'sessionChanged',
      sessionChanged: {
        sessionId: 'sess-bg',
        action: 'turn_settled',
        title: '重构通知模块',
        turnStatus: 'TURN_STATUS_COMPLETED',
        latestSeq: '42',
        spawnedBySessionId: '',
        previewSummary: '已完成全部单元测试，所有门禁通过。',
        errorSummary: '',
        waitingForDecision: false,
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
        editDiff: null,
      },
    };

    const withPreview = buildNotificationFromNotice(frame, {
      nodeId: 'node-1',
      prefs: DEFAULT_NOTIFICATION_PREFERENCES,
      isLocked: false,
    });
    expect(withPreview?.title).toContain('重构通知模块');
    expect(withPreview?.body).toBe('已完成全部单元测试，所有门禁通过。');

    const withoutPreview = buildNotificationFromNotice(frame, {
      nodeId: 'node-1',
      prefs: { ...DEFAULT_NOTIFICATION_PREFERENCES, showMessagePreview: false },
      isLocked: false,
    });
    expect(withoutPreview?.body).toBe('点击打开对话查看完整回复');

    const waitingQuestionFrame: NoticeFrame__Output = {
      ...frame,
      sessionChanged: {
        ...frame.sessionChanged!,
        previewSummary: '请选择发布环境',
        waitingForDecision: true,
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
        editDiff: null,
      },
    };
    const waitingNotice = buildNotificationFromNotice(waitingQuestionFrame, {
      nodeId: 'node-1',
      prefs: {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        categories: {
          ...DEFAULT_NOTIFICATION_PREFERENCES.categories,
          turnCompleted: false,
          approvalPending: true,
        },
      },
      isLocked: false,
    });
    expect(waitingNotice).not.toBeNull();
    expect(waitingNotice?.category).toBe('approvalPending');
    expect(waitingNotice?.level).toBe('warning');
    expect(waitingNotice?.title).toBe('等待你的回答 · 重构通知模块');
    expect(waitingNotice?.title).not.toContain('已完成');
    expect(waitingNotice?.body).toBe('请选择发布环境');

    const subSessionFrame: NoticeFrame__Output = {
      ...frame,
      sessionChanged: {
        ...frame.sessionChanged!,
        spawnedBySessionId: 'parent-1',
      },
    };
    expect(
      buildNotificationFromNotice(subSessionFrame, {
        nodeId: 'node-1',
        prefs: DEFAULT_NOTIFICATION_PREFERENCES,
        isLocked: false,
      }),
    ).toBeNull();
  });

  it('后台任务正常退出少于 5 秒静默抑制，超过 5 秒或失败退出正常通知', () => {
    const makeTaskFrame = (status: 'TASK_STATUS_EXITED' | 'TASK_STATUS_FAILED'): NoticeFrame__Output => ({
      noticeId: 'n-task-1',
      timestampUnixMs: '1700000005000',
      payload: 'backgroundTask',
      backgroundTask: {
        taskId: 'task-1',
        sessionId: 'sess-bg',
        title: 'pnpm build',
        status,
        workspaceRoot: '/repo',
        scope: 'TASK_SCOPE_SESSION',
      } as NonNullable<NoticeFrame__Output['backgroundTask']>,
    });

    const quickExit = buildNotificationFromNotice(makeTaskFrame('TASK_STATUS_EXITED'), {
      prefs: DEFAULT_NOTIFICATION_PREFERENCES,
      isLocked: false,
      getBackgroundTaskStartedMs: () => 10_000,
      nowMs: 10_000 + BACKGROUND_TASK_MIN_DURATION_MS - 500,
    });
    expect(quickExit).toBeNull();

    const longExit = buildNotificationFromNotice(makeTaskFrame('TASK_STATUS_EXITED'), {
      prefs: DEFAULT_NOTIFICATION_PREFERENCES,
      isLocked: false,
      getBackgroundTaskStartedMs: () => 10_000,
      nowMs: 10_000 + BACKGROUND_TASK_MIN_DURATION_MS + 100,
    });
    expect(longExit?.category).toBe('backgroundTask');

    const fastFailure = buildNotificationFromNotice(makeTaskFrame('TASK_STATUS_FAILED'), {
      prefs: DEFAULT_NOTIFICATION_PREFERENCES,
      isLocked: false,
      getBackgroundTaskStartedMs: () => 10_000,
      nowMs: 10_500,
    });
    expect(fastFailure?.level).toBe('error');
  });

  it('支持自动化计划与额度预警通知归一化', () => {
    const autoPayload = buildNotificationFromNotice(
      {
        noticeId: 'n-auto-1',
        timestampUnixMs: '1700000002000',
        payload: 'automationChanged',
        automationChanged: {
          scheduleId: 'sch-1',
          runId: 'run-9',
          action: 'run_changed',
          revision: '1',
          state: 'succeeded',
          scheduleTitle: '每日构建巡检',
          sessionId: 'sess-auto',
        },
      },
      {
        nodeId: 'node-1',
        prefs: DEFAULT_NOTIFICATION_PREFERENCES,
        isLocked: false,
      },
    );
    expect(autoPayload?.title).toBe('每日构建巡检 · 已运行完成');
    expect(autoPayload?.sessionId).toBe('sess-auto');

    const quotaPayload = buildNotificationFromNotice(
      {
        noticeId: 'n-quota-1',
        timestampUnixMs: '1700000003000',
        payload: 'quotaThreshold',
        quotaThreshold: {
          providerId: 'claude',
          displayName: 'Claude',
          accountId: 'acc-1',
          accountLabel: '工作号',
          windowId: '5h',
          level: 'critical',
          usedPercent: 95,
          resetsAtUnixMs: '0',
        },
      },
      {
        nodeId: 'node-1',
        prefs: DEFAULT_NOTIFICATION_PREFERENCES,
        isLocked: false,
      },
    );
    expect(quotaPayload?.priority).toBe('high');
    expect(quotaPayload?.route).toBe('/nodes/node-1/usage');
    expect(quotaPayload?.body).toContain('95%');
  });
});

describe('notifications-policy · 前后台门控、防洪合并与偏好清洗', () => {
  it('同会话前台永远静默；异会话前台默认抑制普通完成通知，高优审批放行', () => {
    const sameSessionTurn = buildNotificationFromNotice(
      {
        noticeId: 'n1',
        timestampUnixMs: '1000',
        payload: 'sessionChanged',
        sessionChanged: {
          sessionId: 'sess-active',
          action: 'turn_settled',
          title: '当前对话',
          turnStatus: 'TURN_STATUS_COMPLETED',
          latestSeq: '1',
          spawnedBySessionId: '',
          previewSummary: 'done',
          errorSummary: '',
          waitingForDecision: false,
          foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
          editDiff: null,
        },
      },
      { prefs: DEFAULT_NOTIFICATION_PREFERENCES, isLocked: false },
    )!;
    expect(
      shouldSuppressByFocus(sameSessionTurn, true, BASE_FOCUS, DEFAULT_NOTIFICATION_PREFERENCES),
    ).toBe(true);
    expect(
      shouldSuppressByFocus(sameSessionTurn, false, BASE_FOCUS, DEFAULT_NOTIFICATION_PREFERENCES),
    ).toBe(false);

    const otherSessionTurn = { ...sameSessionTurn, sessionId: 'sess-other' };
    expect(
      shouldSuppressByFocus(otherSessionTurn, true, BASE_FOCUS, DEFAULT_NOTIFICATION_PREFERENCES),
    ).toBe(true);
    expect(
      shouldSuppressByFocus(otherSessionTurn, true, BASE_FOCUS, {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        notifyWhenInOtherSession: true,
      }),
    ).toBe(false);

    const otherSessionApproval = buildNotificationFromNotice(makeApprovalFrame(), {
      prefs: DEFAULT_NOTIFICATION_PREFERENCES,
      isLocked: false,
    })!;
    expect(
      shouldSuppressByFocus(otherSessionApproval, true, BASE_FOCUS, DEFAULT_NOTIFICATION_PREFERENCES),
    ).toBe(false);
  });

  it('3 秒同键去重、10 秒突发超 5 条折叠汇总，且审批类永不被突发折叠吞并', () => {
    const guard = new NotificationFloodGuard();
    const base = buildNotificationFromNotice(
      {
        noticeId: 'n1',
        timestampUnixMs: '1000',
        payload: 'sessionChanged',
        sessionChanged: {
          sessionId: 's0',
          action: 'turn_settled',
          title: 'S0',
          turnStatus: 'TURN_STATUS_COMPLETED',
          latestSeq: '1',
          spawnedBySessionId: '',
          previewSummary: 'ok',
          errorSummary: '',
          waitingForDecision: false,
          foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
          editDiff: null,
        },
      },
      { prefs: DEFAULT_NOTIFICATION_PREFERENCES, isLocked: false },
    )!;

    expect(guard.evaluate(base, 1_000).action).toBe('deliver');
    expect(guard.evaluate(base, 2_500).action).toBe('coalesce_update');

    for (let i = 1; i < NOTIFICATION_BURST_LIMIT; i += 1) {
      expect(
        guard.evaluate({ ...base, notificationKey: `turn:s${i}` }, 2_000 + i * 100).action,
      ).toBe('deliver');
    }

    const overflow = guard.evaluate({ ...base, notificationKey: 'turn:overflow' }, 3_500);
    expect(overflow.action).toBe('collapse_summary');
    expect(overflow.payload.notificationKey).toBe('burst:summary');

    // 审批类即使处于突发窗口内也绝不折叠吞并
    const approval = buildNotificationFromNotice(makeApprovalFrame(), {
      prefs: DEFAULT_NOTIFICATION_PREFERENCES,
      isLocked: false,
    })!;
    expect(guard.evaluate(approval, 3_600).action).toBe('deliver');
  });

  it('sanitizeNotificationPreferences 按严格白名单清洗并深度合并', () => {
    const sanitized = sanitizeNotificationPreferences(
      {
        macosStyle: 'invalid' as never,
        showMessagePreview: false,
        categories: { appUpdate: true },
        notch: { avoidMenuBarSides: true },
      },
      DEFAULT_NOTIFICATION_PREFERENCES,
    );
    expect(sanitized.macosStyle).toBe('system');
    expect(sanitized.showMessagePreview).toBe(false);
    expect(sanitized.categories.appUpdate).toBe(true);
    expect(sanitized.categories.approvalPending).toBe(true);
    expect(sanitized.notch.avoidMenuBarSides).toBe(true);
    expect(sanitized.notch.pauseInFullscreen).toBe(true);
  });
});
