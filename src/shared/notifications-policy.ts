/**
 * `[Shared]` 跨平台通知纯函数决策引擎：事件归一化、快捷审批安全白名单、前后台门控与防洪合并（`design/0073`）。
 *
 * @remarks
 * 本模块零 Node/Electron/DOM 依赖，由 Electron 主进程编排器与纯 Web 浏览器通知适配器共同复用，
 * 保证安全白名单、脱敏文案、前后台焦点门控与防洪折叠规则在全运行时 100% 一致。
 */

import type { ApprovalPendingNotice__Output } from './gen/verdor/core/v1/ApprovalPendingNotice';
import type { NoticeFrame__Output } from './gen/verdor/core/v1/NoticeFrame';
import type {
  NotificationCategoryKey,
  NotificationFocusContext,
  NotificationPreferences,
} from './types/notifications';

// ==============================
// 导出归一化通知载荷与安全白名单常量
// ==============================

/** 通知优先级分级（用于前台异会话门控与 Linux/Windows urgency 映射）。 */
export type NotificationPriority = 'low' | 'normal' | 'high';

/** 通知视觉语义级别。 */
export type NotificationVisualLevel = 'info' | 'success' | 'warning' | 'error';

/** 通知或灵动岛卡片上可展示的动作按钮定义。 */
export interface NotificationActionButton {
  readonly id: 'open' | 'approve_once' | 'deny';
  readonly label: string;
  readonly style: 'primary' | 'danger' | 'default';
}

/** 经脱敏、格式化与归类后的标准通知投递载荷。 */
export interface NormalizedNotificationPayload {
  /** 确定性去重与撤回键（如 `approval:<id>` 或 `turnCompleted:<node>:<session>`）。 */
  readonly notificationKey: string;
  /** 所属用户可配类别键。 */
  readonly category: NotificationCategoryKey;
  /** 通知优先级。 */
  readonly priority: NotificationPriority;
  /** 视觉语义级别。 */
  readonly level: NotificationVisualLevel;
  /** 可视标题（已按当前锁屏与预览偏好处理完毕）。 */
  readonly title: string;
  /** 可视正文摘要（已按当前锁屏与预览偏好处理完毕）。 */
  readonly body: string;
  /** 通知中心分组键（macOS `threadIdentifier` / Windows `Group` / Web `tag`）。 */
  readonly groupId: string;
  /** 关联节点 ID。 */
  readonly nodeId?: string;
  /** 关联会话 ID。 */
  readonly sessionId?: string;
  /** 关联待审批 ID（仅审批类通知携带）。 */
  readonly approvalId?: string;
  /** 可选目标路由（如 `/nodes/$nodeId/usage`）。 */
  readonly route?: string;
  /** 该审批是否获准在通知/灵动岛上提供快捷批准按钮（高危/扩权/Computer Use/表单恒为 `false`）。 */
  readonly canQuickApprove: boolean;
  /** 展示的交互按钮列表。 */
  readonly actions: readonly NotificationActionButton[];
  /** 是否在锁屏隐私保护态下生成。 */
  readonly maskedForLockScreen: boolean;
}

/** 同会话或同键通知防抖合并时间窗口（毫秒）。 */
export const NOTIFICATION_COALESCE_WINDOW_MS = 3_000;

/** 全局非审批通知批量折叠统计窗口（毫秒）与触发上限。 */
export const NOTIFICATION_BURST_WINDOW_MS = 10_000;
export const NOTIFICATION_BURST_LIMIT = 5;

/** 后台终端任务超过该耗时后正常退出才触发提醒（毫秒）；失败退出不受此限。 */
export const BACKGROUND_TASK_MIN_DURATION_MS = 5_000;

const HIGH_RISK_SUMMARY_PATTERNS: readonly RegExp[] = [
  /\brm\s+-[a-z]*r[a-z]*f\b/i,
  /\brm\s+-[a-z]*f[a-z]*r\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+push\s+.*(?:--force|-f\b)/i,
  /\bgit\s+clean\s+-[a-z]*f/i,
  /\bdrop\s+(?:table|database|schema)\b/i,
  /\btruncate\s+table\b/i,
  /\b(?:sudo|mkfs|fdisk|diskutil\s+erase|shutdown|reboot|halt)\b/i,
  /\bdd\s+if=/i,
  />\s*\/dev\/(?:sd|disk|nvme)/i,
  /\bchmod\s+-R\s+777\b/i,
];

const BLOCKED_QUICK_APPROVAL_TOOL_PREFIXES = [
  'verdor_computer_',
  'computer_',
] as const;

/**
 * 判断一条待审批通知是否允许在系统通知或 macOS 灵动岛上直接提供「允许一次 / 拒绝」快捷按钮。
 *
 * @remarks
 * 严格遵循 `design/0073` 安全红线：
 * 1. 凡涉及跨工作区扩权（`expandsParentScope`）、表单补充信息（`interactionKind === 'elicitation'`）
 *    或 Computer Use 工具，一律返回 `false`，仅允许用户点击「查看详情」回主窗审阅；
 * 2. 凡摘要命中破坏性命令/高危系统操作特征，一律返回 `false`；
 * 3. 缺少有效 `approvalId` 时返回 `false`。
 */
export function isQuickApprovalAllowed(
  notice: Partial<ApprovalPendingNotice__Output> | null | undefined,
): boolean {
  if (!notice) return false;
  const approvalId = (notice.approvalId ?? '').trim();
  if (!approvalId) return false;
  if (notice.expandsParentScope) return false;

  const interactionKind = (notice.interactionKind ?? '').trim().toLowerCase();
  if (
    interactionKind === 'elicitation' ||
    interactionKind === 'question' ||
    interactionKind === 'form'
  ) {
    return false;
  }

  const toolName = (notice.toolName ?? '').trim().toLowerCase();
  for (const prefix of BLOCKED_QUICK_APPROVAL_TOOL_PREFIXES) {
    if (toolName.startsWith(prefix)) {
      return false;
    }
  }

  const combinedText = `${notice.toolName ?? ''} ${notice.summary ?? ''} ${notice.decisionContext ?? ''}`;
  for (const pattern of HIGH_RISK_SUMMARY_PATTERNS) {
    if (pattern.test(combinedText)) {
      return false;
    }
  }

  return true;
}

// ==============================
// 导出 NoticeFrame 归一化与脱敏构造
// ==============================

export interface BuildNoticeContext {
  readonly nodeId?: string;
  readonly prefs: NotificationPreferences;
  readonly isLocked: boolean;
  /** 可选查询后台任务启动时间戳（用于过滤 `< 5s` 的瞬时正常命令结束）。 */
  readonly getBackgroundTaskStartedMs?: (taskId: string) => number | undefined;
  /** 可选当前时间戳（单测注入用）。 */
  readonly nowMs?: number;
}

/**
 * 将 `NoticeFrame` 归一化为标准用户通知载荷；不满足触发条件或类别关闭时返回 `null`。
 */
export function buildNotificationFromNotice(
  frame: NoticeFrame__Output,
  ctx: BuildNoticeContext,
): NormalizedNotificationPayload | null {
  const { prefs, isLocked } = ctx;
  if (!prefs.enabled) return null;

  const maskForLock = isLocked && prefs.hideContentWhenLocked;
  const showPreview = !maskForLock && prefs.showMessagePreview;
  const nodeId = ctx.nodeId || undefined;
  const nowMs = ctx.nowMs ?? Date.now();

  switch (frame.payload) {
    case 'approvalPending': {
      const n = frame.approvalPending;
      if (!n || !prefs.categories.approvalPending || !n.approvalId) return null;
      const canQuick = !maskForLock && isQuickApprovalAllowed(n);
      const isElicitation = (n.interactionKind ?? '').trim().toLowerCase() === 'elicitation';
      const titleBase = isElicitation
        ? '需要你补充信息'
        : n.expandsParentScope
          ? '需要主窗口审阅 · 扩展项目访问范围'
          : n.toolName
            ? `需要你的确认 · ${truncateText(n.toolName, 36)}`
            : '需要你的确认';
      const rawSummary = truncateText(n.summary || n.originTitle || '有一项待处理操作', 120);
      const title = maskForLock ? '有一项操作等待确认' : titleBase;
      const body = maskForLock
        ? '解锁屏幕后查看对话与操作详情'
        : showPreview
          ? rawSummary
          : '点击查看待确认操作详情';

      return {
        notificationKey: `approval:${n.approvalId}`,
        category: 'approvalPending',
        priority: 'high',
        level: n.expandsParentScope ? 'error' : 'warning',
        title,
        body,
        groupId: n.sessionId ? `session:${n.sessionId}` : 'verdor:approvals',
        nodeId,
        sessionId: n.sessionId || undefined,
        approvalId: n.approvalId,
        canQuickApprove: canQuick,
        actions: canQuick
          ? [
              { id: 'deny', label: '拒绝', style: 'danger' },
              { id: 'open', label: '查看详情', style: 'default' },
              { id: 'approve_once', label: '允许一次', style: 'primary' },
            ]
          : [{ id: 'open', label: '查看详情', style: 'primary' }],
        maskedForLockScreen: maskForLock,
      };
    }

    case 'pluginActionApproval': {
      const approval = frame.pluginActionApproval?.approval;
      if (!approval || !prefs.categories.approvalPending || !approval.approvalId) return null;
      const title = maskForLock
        ? '有一项操作等待确认'
        : `需要你的确认 · ${truncateText(approval.pluginDisplayName || approval.pluginId || '插件操作', 36)}`;
      const body = maskForLock
        ? '解锁屏幕后查看操作详情'
        : showPreview
          ? truncateText(
              approval.targetSummary || approval.reason || approval.actionKind || '插件请求执行受控操作',
              120,
            )
          : '点击查看插件待确认详情';
      return {
        notificationKey: `plugin-approval:${approval.approvalId}`,
        category: 'approvalPending',
        priority: 'high',
        level: 'warning',
        title,
        body,
        groupId: 'verdor:approvals',
        nodeId,
        canQuickApprove: false,
        actions: [{ id: 'open', label: '查看详情', style: 'primary' }],
        maskedForLockScreen: maskForLock,
      };
    }

    case 'sessionChanged': {
      const n = frame.sessionChanged;
      if (!n || n.action !== 'turn_settled') return null;
      // 遵循 design/0044 主对话单焦点：纯派生子会话结算默认不单独弹窗打扰
      if (n.spawnedBySessionId) return null;

      const status = String(n.turnStatus ?? '');
      const isCompleted = status === 'TURN_STATUS_COMPLETED' || status === '2';
      const isFailed = status === 'TURN_STATUS_FAILED' || status === '4';
      if (!isCompleted && !isFailed) return null;

      const waitingForDecision = Boolean(
        (n as { waitingForDecision?: boolean }).waitingForDecision,
      );
      const sessionTitle = truncateText(n.title || '当前对话', 42);
      const preview = truncateText(
        (n as { previewSummary?: string }).previewSummary ?? '',
        120,
      );

      // 非阻塞式问答（如 ask_question）暂停等待用户答复属于中间态，不可误报为「已完成」。
      if (isCompleted && waitingForDecision) {
        if (!prefs.categories.approvalPending) return null;
        return {
          notificationKey: `decisionWaiting:${nodeId ?? 'local'}:${n.sessionId}`,
          category: 'approvalPending',
          priority: 'high',
          level: 'warning',
          title: maskForLock ? '有一个问题等待回复' : `等待你的回答 · ${sessionTitle}`,
          body: maskForLock
            ? '解锁屏幕后查看问题详情'
            : showPreview && preview
              ? preview
              : '点击打开对话回复问题',
          groupId: n.sessionId ? `session:${n.sessionId}` : 'verdor:approvals',
          nodeId,
          sessionId: n.sessionId || undefined,
          canQuickApprove: false,
          actions: [{ id: 'open', label: '前往回复', style: 'primary' }],
          maskedForLockScreen: maskForLock,
        };
      }

      if (isCompleted && !prefs.categories.turnCompleted) return null;
      if (isFailed && !prefs.categories.turnFailed) return null;

      const rawErrSummary = String((n as { errorSummary?: string }).errorSummary ?? '').trim();
      const lowerErrSummary = rawErrSummary.toLowerCase();
      const normalizedErrSummary = lowerErrSummary.includes('daemon_restarted_interrupted')
        ? '上次回复因服务重启而中断，点击查看并重试'
        : lowerErrSummary.includes('daemon_shutdown_interrupted')
          ? '上次回复因服务关闭而中断，点击查看并重试'
          : rawErrSummary;
      const errSummary = truncateText(normalizedErrSummary, 120);

      if (isCompleted) {
        return {
          notificationKey: `turnCompleted:${nodeId ?? 'local'}:${n.sessionId}`,
          category: 'turnCompleted',
          priority: 'normal',
          level: 'success',
          title: maskForLock ? '幽篁有新动态' : `${sessionTitle} · 已完成`,
          body: maskForLock
            ? '解锁屏幕后查看完整回复'
            : showPreview && preview
              ? preview
              : '点击打开对话查看完整回复',
          groupId: n.sessionId ? `session:${n.sessionId}` : 'verdor:sessions',
          nodeId,
          sessionId: n.sessionId || undefined,
          canQuickApprove: false,
          actions: [{ id: 'open', label: '查看对话', style: 'primary' }],
          maskedForLockScreen: maskForLock,
        };
      }

      return {
        notificationKey: `turnFailed:${nodeId ?? 'local'}:${n.sessionId}`,
        category: 'turnFailed',
        priority: 'high',
        level: 'error',
        title: maskForLock ? '幽篁有异常提醒' : `${sessionTitle} · 执行出错`,
        body: maskForLock
          ? '解锁屏幕后查看运行详情'
          : showPreview && errSummary
            ? errSummary
            : '对话运行中断，点击查看详情并重试',
        groupId: n.sessionId ? `session:${n.sessionId}` : 'verdor:sessions',
        nodeId,
        sessionId: n.sessionId || undefined,
        canQuickApprove: false,
        actions: [{ id: 'open', label: '查看详情', style: 'primary' }],
        maskedForLockScreen: maskForLock,
      };
    }

    case 'backgroundTask': {
      const n = frame.backgroundTask;
      if (!n || !prefs.categories.backgroundTask) return null;
      const status = String(n.status ?? '');
      const isExited = status === 'TASK_STATUS_EXITED' || status === '2';
      const isFailed = status === 'TASK_STATUS_FAILED' || status === '4';
      if (!isExited && !isFailed) return null;

      if (isExited && ctx.getBackgroundTaskStartedMs) {
        const startedAt = ctx.getBackgroundTaskStartedMs(n.taskId);
        if (startedAt !== undefined && nowMs - startedAt < BACKGROUND_TASK_MIN_DURATION_MS) {
          return null;
        }
      }

      const taskTitle = truncateText(n.title || '后台任务', 42);
      return {
        notificationKey: `backgroundTask:${nodeId ?? 'local'}:${n.taskId}`,
        category: 'backgroundTask',
        priority: isFailed ? 'high' : 'normal',
        level: isFailed ? 'error' : 'success',
        title: maskForLock
          ? '幽篁有新动态'
          : isFailed
            ? `${taskTitle} · 执行失败`
            : `${taskTitle} · 已完成`,
        body: maskForLock
          ? '解锁屏幕后查看任务结果'
          : isFailed
            ? '后台命令异常退出，点击查看终端输出'
            : '后台命令已运行结束，点击查看结果',
        groupId: n.sessionId ? `session:${n.sessionId}` : 'verdor:tasks',
        nodeId,
        sessionId: n.sessionId || undefined,
        canQuickApprove: false,
        actions: [{ id: 'open', label: '查看详情', style: 'primary' }],
        maskedForLockScreen: maskForLock,
      };
    }

    case 'automationChanged': {
      const n = frame.automationChanged;
      if (!n || !prefs.categories.automation || n.action !== 'run_changed') return null;
      const state = (n.state ?? '').trim().toLowerCase();
      const isSucceeded = state === 'succeeded' || state === 'completed';
      const isFailed = state === 'failed' || state === 'missed';
      if (!isSucceeded && !isFailed) return null;

      const scheduleTitle = truncateText(
        (n as { scheduleTitle?: string }).scheduleTitle || '定时任务',
        42,
      );
      const sessionId = ((n as { sessionId?: string }).sessionId ?? '').trim() || undefined;
      return {
        notificationKey: `automation:${nodeId ?? 'local'}:${n.scheduleId}:${n.runId || 'latest'}`,
        category: 'automation',
        priority: isFailed ? 'high' : 'normal',
        level: isFailed ? 'error' : 'info',
        title: maskForLock
          ? '幽篁有新动态'
          : isFailed
            ? `${scheduleTitle} · 运行失败`
            : `${scheduleTitle} · 已运行完成`,
        body: maskForLock
          ? '解锁屏幕后查看定时任务结果'
          : isFailed
            ? '自动化计划未能正常完成，点击查看执行记录'
            : '自动化计划已完成本次运行，点击查看结果',
        groupId: 'verdor:automation',
        nodeId,
        sessionId,
        canQuickApprove: false,
        actions: [{ id: 'open', label: '查看详情', style: 'primary' }],
        maskedForLockScreen: maskForLock,
      };
    }

    case 'quotaThreshold': {
      const n = frame.quotaThreshold;
      if (!n || !prefs.categories.quotaThreshold) return null;
      const isCritical = (n.level ?? '').toLowerCase() === 'critical';
      const pct = Math.max(0, Math.min(100, Math.round(n.usedPercent || 0)));
      const label = truncateText(
        n.accountLabel
          ? `${n.displayName || n.providerId}（${n.accountLabel}）`
          : n.displayName || n.providerId || '智能体',
        48,
      );
      return {
        notificationKey: `quota:${n.providerId}:${n.accountId || 'default'}:${n.windowId || 'main'}`,
        category: 'quotaThreshold',
        priority: isCritical ? 'high' : 'normal',
        level: isCritical ? 'error' : 'warning',
        title: maskForLock
          ? '幽篁有额度提醒'
          : isCritical
            ? `${label} · 额度即将耗尽`
            : `${label} · 额度接近上限`,
        body: maskForLock
          ? '解锁屏幕后查看剩余额度详情'
          : `当前周期已使用 ${pct}%，点击查看用量与重置时间`,
        groupId: 'verdor:quota',
        nodeId,
        route: nodeId ? `/nodes/${encodeURIComponent(nodeId)}/usage` : '/usage',
        canQuickApprove: false,
        actions: [{ id: 'open', label: '查看用量', style: 'primary' }],
        maskedForLockScreen: maskForLock,
      };
    }

    default:
      return null;
  }
}

// ==============================
// 导出前后台防骚扰门控与防洪合并器
// ==============================

/**
 * 依据主窗口前后台焦点及活跃会话上下文，判断是否应抑制本次通知投递。
 */
export function shouldSuppressByFocus(
  notification: NormalizedNotificationPayload,
  isMainWindowForeground: boolean,
  focus: NotificationFocusContext,
  prefs: NotificationPreferences,
): boolean {
  if (!isMainWindowForeground) {
    return false;
  }

  // 主窗口在前台且正停留在同一会话：由界面原地反馈承接，绝不重复弹系统通知
  if (notification.sessionId && focus.activeSessionId === notification.sessionId) {
    return true;
  }

  // 主窗口在前台但用户在看其他对话或画布：仅高优先级或显式开启「查看其他对话时也提醒」才放行
  if (notification.priority === 'high') {
    return false;
  }
  return !prefs.notifyWhenInOtherSession;
}

export type FloodDecision =
  | { readonly action: 'deliver'; readonly payload: NormalizedNotificationPayload }
  | { readonly action: 'coalesce_update'; readonly payload: NormalizedNotificationPayload }
  | { readonly action: 'collapse_summary'; readonly payload: NormalizedNotificationPayload };

/**
 * 内存态频率防抖与突发折叠器（审批类永不折叠吞并）。
 */
export class NotificationFloodGuard {
  private readonly recentByKey = new Map<string, number>();
  private readonly nonApprovalTimestamps: number[] = [];
  private collapsedOverflowCount = 0;

  public evaluate(
    payload: NormalizedNotificationPayload,
    nowMs = Date.now(),
  ): FloodDecision {
    // 审批类不参与突发折叠，但保留按键去重覆写语义
    if (payload.category === 'approvalPending') {
      const prev = this.recentByKey.get(payload.notificationKey);
      this.recentByKey.set(payload.notificationKey, nowMs);
      if (prev !== undefined && nowMs - prev < NOTIFICATION_COALESCE_WINDOW_MS) {
        return { action: 'coalesce_update', payload };
      }
      return { action: 'deliver', payload };
    }

    // 清理过期时间戳
    while (
      this.nonApprovalTimestamps.length > 0 &&
      nowMs - this.nonApprovalTimestamps[0]! > NOTIFICATION_BURST_WINDOW_MS
    ) {
      this.nonApprovalTimestamps.shift();
    }
    if (this.nonApprovalTimestamps.length === 0) {
      this.collapsedOverflowCount = 0;
    }

    const prevSameKey = this.recentByKey.get(payload.notificationKey);
    this.recentByKey.set(payload.notificationKey, nowMs);
    if (prevSameKey !== undefined && nowMs - prevSameKey < NOTIFICATION_COALESCE_WINDOW_MS) {
      return { action: 'coalesce_update', payload };
    }

    if (this.nonApprovalTimestamps.length >= NOTIFICATION_BURST_LIMIT) {
      this.collapsedOverflowCount += 1;
      const summaryPayload: NormalizedNotificationPayload = {
        notificationKey: 'burst:summary',
        category: payload.category,
        priority: 'normal',
        level: 'info',
        title: `幽篁有 ${this.collapsedOverflowCount} 条新的动态`,
        body: payload.maskedForLockScreen
          ? '解锁屏幕后查看最新对话与任务进度'
          : '近期有多个后台任务或对话状态更新，点击返回幽篁集中查看',
        groupId: 'verdor:summary',
        nodeId: payload.nodeId,
        canQuickApprove: false,
        actions: [{ id: 'open', label: '打开幽篁', style: 'primary' }],
        maskedForLockScreen: payload.maskedForLockScreen,
      };
      return { action: 'collapse_summary', payload: summaryPayload };
    }

    this.nonApprovalTimestamps.push(nowMs);
    return { action: 'deliver', payload };
  }

  public clearKey(notificationKey: string): void {
    this.recentByKey.delete(notificationKey);
  }

  public reset(): void {
    this.recentByKey.clear();
    this.nonApprovalTimestamps.length = 0;
    this.collapsedOverflowCount = 0;
  }
}

// ==============================
// 私有文本截断辅助
// ==============================

function truncateText(raw: string, maxChars: number): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}
