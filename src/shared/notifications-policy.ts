/**
 * `[Shared]` 跨平台通知纯函数决策引擎：事件归一化、快捷审批安全白名单、前后台门控与防洪合并（`design/0073`）。
 *
 * @remarks
 * 本模块零 Node/Electron/DOM 依赖，由 Electron 主进程编排器与纯 Web 浏览器通知适配器共同复用，
 * 保证安全白名单、脱敏文案、前后台焦点门控与防洪折叠规则在全运行时 100% 一致。
 */

import type { ApprovalPendingNotice__Output } from './gen/verdor/core/v1/ApprovalPendingNotice';
import type { NoticeFrame__Output } from './gen/verdor/core/v1/NoticeFrame';
import { resolveLocale, type SupportedLocale } from './i18n/index';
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
  /** 可选生成该载荷时使用的规范语言（供防洪摘要复用同语种）。 */
  readonly locale?: SupportedLocale;
}

/** 同会话或同键通知防抖合并时间窗口（毫秒）。 */
export const NOTIFICATION_COALESCE_WINDOW_MS = 3_000;

/** 全局非审批通知批量折叠统计窗口（毫秒）。 */
export const NOTIFICATION_BURST_WINDOW_MS = 10_000;
/** 统计窗口内触发非审批通知批量折叠的条数上限。 */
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

/** 通知策略文案键（与 `notifications.json` 中 `policy.*` 叶子键一一对应）。 */
export type NotificationPolicyMessageKey =
  | 'approval.titleElicitation'
  | 'approval.titleExpandsScope'
  | 'approval.titleWithTool'
  | 'approval.titleDefault'
  | 'approval.titleLocked'
  | 'approval.summaryFallback'
  | 'approval.bodyLocked'
  | 'approval.bodyHidden'
  | 'approval.actionDeny'
  | 'approval.actionOpen'
  | 'approval.actionApproveOnce'
  | 'pluginApproval.titleLocked'
  | 'pluginApproval.titleWithPlugin'
  | 'pluginApproval.pluginFallback'
  | 'pluginApproval.summaryFallback'
  | 'pluginApproval.bodyLocked'
  | 'pluginApproval.bodyHidden'
  | 'decision.sessionFallback'
  | 'decision.titleLocked'
  | 'decision.titleWaiting'
  | 'decision.bodyLocked'
  | 'decision.bodyHidden'
  | 'decision.actionReply'
  | 'turn.interruptedRestart'
  | 'turn.interruptedShutdown'
  | 'turn.completedTitleLocked'
  | 'turn.completedTitle'
  | 'turn.completedBodyLocked'
  | 'turn.completedBodyHidden'
  | 'turn.completedAction'
  | 'turn.failedTitleLocked'
  | 'turn.failedTitle'
  | 'turn.failedBodyLocked'
  | 'turn.failedBodyHidden'
  | 'backgroundTask.titleFallback'
  | 'backgroundTask.titleLocked'
  | 'backgroundTask.titleFailed'
  | 'backgroundTask.titleDone'
  | 'backgroundTask.bodyLocked'
  | 'backgroundTask.bodyFailed'
  | 'backgroundTask.bodyDone'
  | 'automation.titleFallback'
  | 'automation.titleLocked'
  | 'automation.titleFailed'
  | 'automation.titleDone'
  | 'automation.bodyLocked'
  | 'automation.bodyFailed'
  | 'automation.bodyDone'
  | 'quota.agentFallback'
  | 'quota.labelWithAccount'
  | 'quota.titleLocked'
  | 'quota.titleCritical'
  | 'quota.titleWarning'
  | 'quota.bodyLocked'
  | 'quota.bodyUsage'
  | 'quota.actionUsage'
  | 'burst.title'
  | 'burst.bodyLocked'
  | 'burst.bodyNormal'
  | 'burst.actionOpen';

/** 可选外部词典翻译回调（主进程/渲染层可透传 `notifications:policy.*` 词典解析）。 */
export type NotificationPolicyTranslator = (
  key: NotificationPolicyMessageKey,
  params?: Record<string, string | number>,
) => string;

const POLICY_MESSAGES: Record<
  SupportedLocale,
  Record<NotificationPolicyMessageKey, string>
> = {
  'zh-CN': {
    'approval.titleElicitation': '需要你补充信息',
    'approval.titleExpandsScope': '需要主窗口审阅 · 扩展项目访问范围',
    'approval.titleWithTool': '需要你的确认 · {{toolName}}',
    'approval.titleDefault': '需要你的确认',
    'approval.titleLocked': '有一项操作等待确认',
    'approval.summaryFallback': '有一项待处理操作',
    'approval.bodyLocked': '解锁屏幕后查看对话与操作详情',
    'approval.bodyHidden': '点击查看待确认操作详情',
    'approval.actionDeny': '拒绝',
    'approval.actionOpen': '查看详情',
    'approval.actionApproveOnce': '允许一次',
    'pluginApproval.titleLocked': '有一项操作等待确认',
    'pluginApproval.titleWithPlugin': '需要你的确认 · {{pluginName}}',
    'pluginApproval.pluginFallback': '插件操作',
    'pluginApproval.summaryFallback': '插件请求执行受控操作',
    'pluginApproval.bodyLocked': '解锁屏幕后查看操作详情',
    'pluginApproval.bodyHidden': '点击查看插件待确认详情',
    'decision.sessionFallback': '当前对话',
    'decision.titleLocked': '有一个问题等待回复',
    'decision.titleWaiting': '等待你的回答 · {{sessionTitle}}',
    'decision.bodyLocked': '解锁屏幕后查看问题详情',
    'decision.bodyHidden': '点击打开对话回复问题',
    'decision.actionReply': '前往回复',
    'turn.interruptedRestart': '上次回复因服务重启而中断，点击查看并重试',
    'turn.interruptedShutdown': '上次回复因服务关闭而中断，点击查看并重试',
    'turn.completedTitleLocked': '幽篁有新动态',
    'turn.completedTitle': '{{sessionTitle}} · 已完成',
    'turn.completedBodyLocked': '解锁屏幕后查看完整回复',
    'turn.completedBodyHidden': '点击打开对话查看完整回复',
    'turn.completedAction': '查看对话',
    'turn.failedTitleLocked': '幽篁有异常提醒',
    'turn.failedTitle': '{{sessionTitle}} · 执行出错',
    'turn.failedBodyLocked': '解锁屏幕后查看运行详情',
    'turn.failedBodyHidden': '对话运行中断，点击查看详情并重试',
    'backgroundTask.titleFallback': '后台任务',
    'backgroundTask.titleLocked': '幽篁有新动态',
    'backgroundTask.titleFailed': '{{taskTitle}} · 执行失败',
    'backgroundTask.titleDone': '{{taskTitle}} · 已完成',
    'backgroundTask.bodyLocked': '解锁屏幕后查看任务结果',
    'backgroundTask.bodyFailed': '后台命令异常退出，点击查看终端输出',
    'backgroundTask.bodyDone': '后台命令已运行结束，点击查看结果',
    'automation.titleFallback': '定时任务',
    'automation.titleLocked': '幽篁有新动态',
    'automation.titleFailed': '{{scheduleTitle}} · 运行失败',
    'automation.titleDone': '{{scheduleTitle}} · 已运行完成',
    'automation.bodyLocked': '解锁屏幕后查看定时任务结果',
    'automation.bodyFailed': '自动化计划未能正常完成，点击查看执行记录',
    'automation.bodyDone': '自动化计划已完成本次运行，点击查看结果',
    'quota.agentFallback': '智能体',
    'quota.labelWithAccount': '{{name}}（{{account}}）',
    'quota.titleLocked': '幽篁有额度提醒',
    'quota.titleCritical': '{{label}} · 额度即将耗尽',
    'quota.titleWarning': '{{label}} · 额度接近上限',
    'quota.bodyLocked': '解锁屏幕后查看剩余额度详情',
    'quota.bodyUsage': '当前周期已使用 {{pct}}%，点击查看用量与重置时间',
    'quota.actionUsage': '查看用量',
    'burst.title': '幽篁有 {{count}} 条新的动态',
    'burst.bodyLocked': '解锁屏幕后查看最新对话与任务进度',
    'burst.bodyNormal': '近期有多个后台任务或对话状态更新，点击返回幽篁集中查看',
    'burst.actionOpen': '打开幽篁',
  },
  'en-US': {
    'approval.titleElicitation': 'More information needed',
    'approval.titleExpandsScope': 'Main window review required · Expanded project access',
    'approval.titleWithTool': 'Confirmation needed · {{toolName}}',
    'approval.titleDefault': 'Confirmation needed',
    'approval.titleLocked': 'An action is awaiting confirmation',
    'approval.summaryFallback': 'There is a pending action',
    'approval.bodyLocked': 'Unlock your screen to view conversation and action details',
    'approval.bodyHidden': 'Click to view pending confirmation details',
    'approval.actionDeny': 'Deny',
    'approval.actionOpen': 'View Details',
    'approval.actionApproveOnce': 'Allow Once',
    'pluginApproval.titleLocked': 'An action is awaiting confirmation',
    'pluginApproval.titleWithPlugin': 'Confirmation needed · {{pluginName}}',
    'pluginApproval.pluginFallback': 'Plugin Action',
    'pluginApproval.summaryFallback': 'Plugin requested to run a controlled action',
    'pluginApproval.bodyLocked': 'Unlock your screen to view action details',
    'pluginApproval.bodyHidden': 'Click to view plugin confirmation details',
    'decision.sessionFallback': 'Current Conversation',
    'decision.titleLocked': 'A question is waiting for your reply',
    'decision.titleWaiting': 'Waiting for your reply · {{sessionTitle}}',
    'decision.bodyLocked': 'Unlock your screen to view question details',
    'decision.bodyHidden': 'Click to open the conversation and reply',
    'decision.actionReply': 'Reply',
    'turn.interruptedRestart': 'Previous reply was interrupted by a service restart. Click to view and retry',
    'turn.interruptedShutdown': 'Previous reply was interrupted by a service shutdown. Click to view and retry',
    'turn.completedTitleLocked': 'New activity in Verdor',
    'turn.completedTitle': '{{sessionTitle}} · Completed',
    'turn.completedBodyLocked': 'Unlock your screen to view the full reply',
    'turn.completedBodyHidden': 'Click to open the conversation and view the full reply',
    'turn.completedAction': 'View Conversation',
    'turn.failedTitleLocked': 'Alert from Verdor',
    'turn.failedTitle': '{{sessionTitle}} · Failed',
    'turn.failedBodyLocked': 'Unlock your screen to view run details',
    'turn.failedBodyHidden': 'Conversation run interrupted. Click to view details and retry',
    'backgroundTask.titleFallback': 'Background Task',
    'backgroundTask.titleLocked': 'New activity in Verdor',
    'backgroundTask.titleFailed': '{{taskTitle}} · Failed',
    'backgroundTask.titleDone': '{{taskTitle}} · Completed',
    'backgroundTask.bodyLocked': 'Unlock your screen to view task results',
    'backgroundTask.bodyFailed': 'Background command exited with an error. Click to view terminal output',
    'backgroundTask.bodyDone': 'Background command finished. Click to view results',
    'automation.titleFallback': 'Scheduled Task',
    'automation.titleLocked': 'New activity in Verdor',
    'automation.titleFailed': '{{scheduleTitle}} · Run Failed',
    'automation.titleDone': '{{scheduleTitle}} · Run Completed',
    'automation.bodyLocked': 'Unlock your screen to view scheduled task results',
    'automation.bodyFailed': 'Automation schedule did not finish normally. Click to view run history',
    'automation.bodyDone': 'Automation schedule finished this run. Click to view results',
    'quota.agentFallback': 'Assistant',
    'quota.labelWithAccount': '{{name}} ({{account}})',
    'quota.titleLocked': 'Quota alert from Verdor',
    'quota.titleCritical': '{{label}} · Quota almost exhausted',
    'quota.titleWarning': '{{label}} · Approaching quota limit',
    'quota.bodyLocked': 'Unlock your screen to view remaining quota details',
    'quota.bodyUsage': '{{pct}}% used in current window. Click to view usage and reset time',
    'quota.actionUsage': 'View Usage',
    'burst.title': '{{count}} new updates in Verdor',
    'burst.bodyLocked': 'Unlock your screen to view recent conversations and task progress',
    'burst.bodyNormal': 'Multiple background tasks or conversations were updated recently. Click to open Verdor',
    'burst.actionOpen': 'Open Verdor',
  },
};

function renderPolicyText(
  locale: SupportedLocale,
  key: NotificationPolicyMessageKey,
  params?: Record<string, string | number>,
  translate?: NotificationPolicyTranslator,
): string {
  if (translate) {
    return translate(key, params);
  }
  const template = POLICY_MESSAGES[locale][key];
  if (!params) return template;
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_, name: string) =>
    params[name] !== undefined ? String(params[name]) : '',
  );
}

/** `[Shared]` 将 `NoticeFrame` 转换为用户通知载荷所需的策略上下文参数（`design/0073`、`design/0080`）。 */
export interface BuildNoticeContext {
  readonly nodeId?: string;
  readonly prefs: NotificationPreferences;
  readonly isLocked: boolean;
  /** 可选目标输出语言，默认 `'zh-CN'` 保持向后兼容。 */
  readonly locale?: SupportedLocale | string;
  /** 可选外部翻译函数（优先从 `notifications:policy.*` 读取）。 */
  readonly translate?: NotificationPolicyTranslator;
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

  const locale: SupportedLocale = ctx.locale ? resolveLocale(ctx.locale) : 'zh-CN';
  const msg = (key: NotificationPolicyMessageKey, params?: Record<string, string | number>) =>
    renderPolicyText(locale, key, params, ctx.translate);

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
        ? msg('approval.titleElicitation')
        : n.expandsParentScope
          ? msg('approval.titleExpandsScope')
          : n.toolName
            ? msg('approval.titleWithTool', { toolName: truncateText(n.toolName, 36) })
            : msg('approval.titleDefault');
      const rawSummary = truncateText(
        n.summary || n.originTitle || msg('approval.summaryFallback'),
        120,
      );
      const title = maskForLock ? msg('approval.titleLocked') : titleBase;
      const body = maskForLock
        ? msg('approval.bodyLocked')
        : showPreview
          ? rawSummary
          : msg('approval.bodyHidden');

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
              { id: 'deny', label: msg('approval.actionDeny'), style: 'danger' },
              { id: 'open', label: msg('approval.actionOpen'), style: 'default' },
              { id: 'approve_once', label: msg('approval.actionApproveOnce'), style: 'primary' },
            ]
          : [{ id: 'open', label: msg('approval.actionOpen'), style: 'primary' }],
        maskedForLockScreen: maskForLock,
        locale,
      };
    }

    case 'pluginActionApproval': {
      const approval = frame.pluginActionApproval?.approval;
      if (!approval || !prefs.categories.approvalPending || !approval.approvalId) return null;
      const title = maskForLock
        ? msg('pluginApproval.titleLocked')
        : msg('pluginApproval.titleWithPlugin', {
            pluginName: truncateText(
              approval.pluginDisplayName ||
                approval.pluginId ||
                msg('pluginApproval.pluginFallback'),
              36,
            ),
          });
      const body = maskForLock
        ? msg('pluginApproval.bodyLocked')
        : showPreview
          ? truncateText(
              approval.targetSummary ||
                approval.reason ||
                approval.actionKind ||
                msg('pluginApproval.summaryFallback'),
              120,
            )
          : msg('pluginApproval.bodyHidden');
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
        actions: [{ id: 'open', label: msg('approval.actionOpen'), style: 'primary' }],
        maskedForLockScreen: maskForLock,
        locale,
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

      // 若主回合虽已停下（TURN_STATUS_COMPLETED），但仍有 SubAgent / 派生子会话在后台运行（WAITING_ASYNC），
      // 严禁判定为「已完成」弹窗或绿色成功提示；待全部后台子代理收敛至 IDLE 后由服务端补发完成通知。
      const fgPhase = String((n as { foregroundPhase?: string }).foregroundPhase ?? '');
      const isWaitingAsync =
        fgPhase === 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' || fgPhase === '4';
      if (isCompleted && isWaitingAsync) return null;

      const waitingForDecision = Boolean(
        (n as { waitingForDecision?: boolean }).waitingForDecision,
      );
      const sessionTitle = truncateText(n.title || msg('decision.sessionFallback'), 42);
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
          title: maskForLock
            ? msg('decision.titleLocked')
            : msg('decision.titleWaiting', { sessionTitle }),
          body: maskForLock
            ? msg('decision.bodyLocked')
            : showPreview && preview
              ? preview
              : msg('decision.bodyHidden'),
          groupId: n.sessionId ? `session:${n.sessionId}` : 'verdor:approvals',
          nodeId,
          sessionId: n.sessionId || undefined,
          canQuickApprove: false,
          actions: [{ id: 'open', label: msg('decision.actionReply'), style: 'primary' }],
          maskedForLockScreen: maskForLock,
          locale,
        };
      }

      if (isCompleted && !prefs.categories.turnCompleted) return null;
      if (isFailed && !prefs.categories.turnFailed) return null;

      const rawErrSummary = String((n as { errorSummary?: string }).errorSummary ?? '').trim();
      const lowerErrSummary = rawErrSummary.toLowerCase();
      const normalizedErrSummary = lowerErrSummary.includes('daemon_restarted_interrupted')
        ? msg('turn.interruptedRestart')
        : lowerErrSummary.includes('daemon_shutdown_interrupted')
          ? msg('turn.interruptedShutdown')
          : rawErrSummary;
      const errSummary = truncateText(normalizedErrSummary, 120);

      if (isCompleted) {
        return {
          notificationKey: `turnCompleted:${nodeId ?? 'local'}:${n.sessionId}`,
          category: 'turnCompleted',
          priority: 'normal',
          level: 'success',
          title: maskForLock
            ? msg('turn.completedTitleLocked')
            : msg('turn.completedTitle', { sessionTitle }),
          body: maskForLock
            ? msg('turn.completedBodyLocked')
            : showPreview && preview
              ? preview
              : msg('turn.completedBodyHidden'),
          groupId: n.sessionId ? `session:${n.sessionId}` : 'verdor:sessions',
          nodeId,
          sessionId: n.sessionId || undefined,
          canQuickApprove: false,
          actions: [{ id: 'open', label: msg('turn.completedAction'), style: 'primary' }],
          maskedForLockScreen: maskForLock,
          locale,
        };
      }

      return {
        notificationKey: `turnFailed:${nodeId ?? 'local'}:${n.sessionId}`,
        category: 'turnFailed',
        priority: 'high',
        level: 'error',
        title: maskForLock
          ? msg('turn.failedTitleLocked')
          : msg('turn.failedTitle', { sessionTitle }),
        body: maskForLock
          ? msg('turn.failedBodyLocked')
          : showPreview && errSummary
            ? errSummary
            : msg('turn.failedBodyHidden'),
        groupId: n.sessionId ? `session:${n.sessionId}` : 'verdor:sessions',
        nodeId,
        sessionId: n.sessionId || undefined,
        canQuickApprove: false,
        actions: [{ id: 'open', label: msg('approval.actionOpen'), style: 'primary' }],
        maskedForLockScreen: maskForLock,
        locale,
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

      const taskTitle = truncateText(n.title || msg('backgroundTask.titleFallback'), 42);
      return {
        notificationKey: `backgroundTask:${nodeId ?? 'local'}:${n.taskId}`,
        category: 'backgroundTask',
        priority: isFailed ? 'high' : 'normal',
        level: isFailed ? 'error' : 'success',
        title: maskForLock
          ? msg('backgroundTask.titleLocked')
          : isFailed
            ? msg('backgroundTask.titleFailed', { taskTitle })
            : msg('backgroundTask.titleDone', { taskTitle }),
        body: maskForLock
          ? msg('backgroundTask.bodyLocked')
          : isFailed
            ? msg('backgroundTask.bodyFailed')
            : msg('backgroundTask.bodyDone'),
        groupId: n.sessionId ? `session:${n.sessionId}` : 'verdor:tasks',
        nodeId,
        sessionId: n.sessionId || undefined,
        canQuickApprove: false,
        actions: [{ id: 'open', label: msg('approval.actionOpen'), style: 'primary' }],
        maskedForLockScreen: maskForLock,
        locale,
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
        (n as { scheduleTitle?: string }).scheduleTitle || msg('automation.titleFallback'),
        42,
      );
      const sessionId = ((n as { sessionId?: string }).sessionId ?? '').trim() || undefined;
      return {
        notificationKey: `automation:${nodeId ?? 'local'}:${n.scheduleId}:${n.runId || 'latest'}`,
        category: 'automation',
        priority: isFailed ? 'high' : 'normal',
        level: isFailed ? 'error' : 'info',
        title: maskForLock
          ? msg('automation.titleLocked')
          : isFailed
            ? msg('automation.titleFailed', { scheduleTitle })
            : msg('automation.titleDone', { scheduleTitle }),
        body: maskForLock
          ? msg('automation.bodyLocked')
          : isFailed
            ? msg('automation.bodyFailed')
            : msg('automation.bodyDone'),
        groupId: 'verdor:automation',
        nodeId,
        sessionId,
        canQuickApprove: false,
        actions: [{ id: 'open', label: msg('approval.actionOpen'), style: 'primary' }],
        maskedForLockScreen: maskForLock,
        locale,
      };
    }

    case 'quotaThreshold': {
      const n = frame.quotaThreshold;
      if (!n || !prefs.categories.quotaThreshold) return null;
      const isCritical = (n.level ?? '').toLowerCase() === 'critical';
      const pct = Math.max(0, Math.min(100, Math.round(n.usedPercent || 0)));
      const label = truncateText(
        n.accountLabel
          ? msg('quota.labelWithAccount', {
              name: n.displayName || n.providerId,
              account: n.accountLabel,
            })
          : n.displayName || n.providerId || msg('quota.agentFallback'),
        48,
      );
      return {
        notificationKey: `quota:${n.providerId}:${n.accountId || 'default'}:${n.windowId || 'main'}`,
        category: 'quotaThreshold',
        priority: isCritical ? 'high' : 'normal',
        level: isCritical ? 'error' : 'warning',
        title: maskForLock
          ? msg('quota.titleLocked')
          : isCritical
            ? msg('quota.titleCritical', { label })
            : msg('quota.titleWarning', { label }),
        body: maskForLock
          ? msg('quota.bodyLocked')
          : msg('quota.bodyUsage', { pct }),
        groupId: 'verdor:quota',
        nodeId,
        route: nodeId ? `/nodes/${encodeURIComponent(nodeId)}/usage` : '/usage',
        canQuickApprove: false,
        actions: [{ id: 'open', label: msg('quota.actionUsage'), style: 'primary' }],
        maskedForLockScreen: maskForLock,
        locale,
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

/** `[Shared]` {@link NotificationFloodGuard.evaluate} 的防洪裁决判别联合类型。 */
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
    options?: {
      readonly locale?: SupportedLocale | string;
      readonly translate?: NotificationPolicyTranslator;
    },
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
      const locale: SupportedLocale = options?.locale
        ? resolveLocale(options.locale)
        : payload.locale ?? 'zh-CN';
      const msg = (key: NotificationPolicyMessageKey, params?: Record<string, string | number>) =>
        renderPolicyText(locale, key, params, options?.translate);
      const summaryPayload: NormalizedNotificationPayload = {
        notificationKey: 'burst:summary',
        category: payload.category,
        priority: 'normal',
        level: 'info',
        title: msg('burst.title', { count: this.collapsedOverflowCount }),
        body: payload.maskedForLockScreen
          ? msg('burst.bodyLocked')
          : msg('burst.bodyNormal'),
        groupId: 'verdor:summary',
        nodeId: payload.nodeId,
        canQuickApprove: false,
        actions: [{ id: 'open', label: msg('burst.actionOpen'), style: 'primary' }],
        maskedForLockScreen: payload.maskedForLockScreen,
        locale,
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
