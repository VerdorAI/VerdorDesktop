import * as React from 'react';
import type {
  DeliveryIntent,
  HarnessInfo__Output,
  HarnessKind,
  SendSessionCommandInput,
  SendSessionCommandResponse__Output,
  TurnAttachmentInput,
} from '@shared/types/index';
import type { HarnessCapabilitySummary } from '@/entities/harness/capabilities';
import {
  consumePendingGenieMessage,
  markPendingGenieMessage,
} from '@/components/ui/magic-send-genie';
import { getVerdorClient } from '@/platform/runtime';
import { presentError } from '@/lib/presentError';
import { sanitizeWorkspaceRpcRoot, useProjectStore } from '@/stores/project.store';
import { orderedDraftRepos } from '@/features/project-library/workspaceSelection';
import { useArchiveActions } from '@/features/archive/ArchiveProvider';
import { useArchiveStore } from '@/stores/archive.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import {
  filterComposerQuotesForSession,
  isReviewCommentsQuote,
  useWorkspaceStore,
} from '@/stores/workspace.store';
import {
  mergeRemoteSlashCommands,
  resolveSlashCommandRoute,
  type SlashCommandEntry,
} from './SlashCommandPopover';
import type { ExternalAttachmentItem } from './ComposerAttachments';
import {
  buildBrowserAnnotationAttachments,
  MAX_TOTAL_INLINE_ATTACHMENT_BYTES,
  prepareExternalAttachmentsForSubmit,
} from './attachmentTransfer';
import {
  buildPromptWithQuotes,
  extractMentionsFromMarkup,
  markupToPlainPrompt,
  parseSlashCommandInput,
  type RunningSubmitMode,
} from './composerTriggers';

// ==============================
// 导出 Hook 契约与提交流程编排
// ==============================

/**
 * 输入栏提交动作的结构化返回结果（H08：严格区分已发送、已入队、命中并发锁跳过与失败）。
 */
export type ComposerSubmitOutcome = 'sent' | 'queued' | 'skipped' | 'failed';

/**
 * 本机待发队列入队载荷（供 Wave 2 `LocalQueueBar` 消费）。
 */
export interface LocalQueueEnqueuePayload {
  readonly insertNext?: boolean;
  /** 含行内混排芯片标记的完整 `draftMarkup`。 */
  readonly markup: string;
  /** 转换后的纯文本提示词。 */
  readonly plainText: string;
  /** 去重后的文件/会话引用路径列表。 */
  readonly mentions: string[];
  readonly attachments?: TurnAttachmentInput[];
  readonly modelProvider?: string;
  readonly modelId?: string;
}

/**
 * {@link useComposerSubmit} Hook 的入参配置。
 */
export interface UseComposerSubmitOptions {
  /** 当前输入草稿 `draftMarkup` 全文（含行内 `{{ref:...}}` 芯片）。 */
  draftMarkup: string;
  /**
   * 设置草稿并强制递增 `syncVersion` 同步编辑器 DOM 的回调（H06：支持携带 `expectedSessionId` 守卫，
   * 切会话后旧失败不覆写新会话）。
   */
  setDraftWithSync: (nextMarkup: string, expectedSessionId?: string | null) => void;
  /** 当前生效的会话 ID；为 `null` / `undefined` 时进入草稿/新建会话模式。 */
  effectiveSessionId: string | null | undefined;
  /** 当前有效工作区根目录路径，旧版 Daemon 降级时必填。 */
  effectiveWorkspaceRoot: string;
  /** 欢迎态无显式工作区根目录时的回退目录（如用户预选的第一个仓库根目录）。 */
  fallbackWorkspaceRoot?: string;
  /** 当前选定或绑定的 Harness 引擎类型。 */
  effectiveHarnessKind: HarnessKind;
  /** 当前选定或绑定的规范助手标识（如 `'gemini'`、`'kimi-code'`、`'custom:my-agent'`）。 */
  effectiveProviderId?: string;
  /** 当前选定或绑定的外部引擎账号 ID（`design/0068`）。 */
  effectiveAccountId?: string;
  /** 当前选定或会话绑定的模型提供方 ID（可选）。 */
  selectedModelProvider?: string;
  /** 当前选定或会话绑定的模型 ID（可选）。 */
  selectedModelId?: string;
  /**
   * 对话态常规回合提交时是否显式附带 `modelProvider` / `modelId` 覆盖（H04）。
   * 仅当用户在当前会话显式切换过模型时为 `true`，否则省略避免用节点默认模型静默覆盖已有会话。
   */
  includeModelOverrideInTurn?: boolean;
  /** 当前会话的 Bamboo 热切；发送意图须等同一笔确认。 */
  pendingModelSwitch?: Promise<{ modelProvider: string; modelId: string }>;
  modelUnavailable?: boolean;
  /** 创建会话时附带的 Harness 扩展配置（如 `effort` / `mode` 等）。 */
  selectedHarnessOptions?: Record<string, string>;
  /** 欢迎态预选启用的技能名称列表（为空时沿用默认全量启用）。 */
  selectedSkillNames?: readonly string[];
  /** 当前已发现的可用技能名称全集（用于同步禁用未预选技能）。 */
  availableSkillNames?: readonly string[];
  /** 当前对话轮次是否正在执行中，决定进入运行态 `Steer`/`FollowUp` 或本机排队分支。 */
  isTurnRunning: boolean;
  /** 当前活跃 Harness 的能力评估汇总。 */
  capabilitySummary: HarnessCapabilitySummary;
  /** 可选：当前活跃 Harness 描述信息，供权威斜杠命令路由评估能力。 */
  activeHarness?: HarnessInfo__Output | null;
  /** 关闭所有补全浮层的稳定回调。 */
  closePopovers: () => void;
  /** 输入栏上方托盘中待随本轮发送的外部图片与文件列表。 */
  externalFiles?: readonly ExternalAttachmentItem[];
  /** 发送成功后清空外部附件托盘并释放预览 URL 的回调。 */
  isDraftCurrent?: () => boolean;
  onClearExternalFiles?: () => void;
  /**
   * 仅当发送已获服务端确认受理且用户已切离原会话时调用，按原会话草稿槽位精准消费本次提交内容，
   * 既不覆盖当前新会话草稿，也不在原会话残留已发出的旧草稿（BUG 0135）。
   */
  onConsumeSubmittedDraft?: () => void;
  /** 当前所选 Provider 是否声明支持多模态图像输入，默认 `true`。 */
  supportsMultimodalImage?: boolean;
  /** 当前连接是否为本机守护进程（决定外部文件是否可直接传递本机路径链接），默认 `true`。 */
  isLocalDaemon?: boolean;
  /** 执行 `/clear-draft` 时清空外部附件与草稿的回调。 */
  onClearDraft?: () => void;
  /** 可选自定义草稿提交处理器（例如欢迎空态页拦截首条消息创建会话并跳转）。 */
  onSubmitDraft?: (payload: {
    /** 已合并引用片段的最终纯文本提示词。 */
    prompt: string;
    /** 保留行内芯片混排顺序的原始 `draftMarkup`。 */
    markup: string;
    /** 去重后的 `@mention` 路径列表。 */
    mentions: string[];
    /** 经载体分流后的外部图片/本地路径链接/轻量暂存文件载荷（可选）。 */
    attachments?: TurnAttachmentInput[];
    /** 提交时当前生效的 Harness 引擎类型。 */
    harnessKind: HarnessKind;
    /** 提交时当前生效的规范助手标识（可选）。 */
    providerId?: string;
    /** 提交时当前选定的外部引擎账号 ID（`design/0068`，可选）。 */
    accountId?: string;
    /** 选定的模型提供方 ID（可选）。 */
    modelProvider?: string;
    /** 选定的模型 ID（可选）。 */
    modelId?: string;
    /** 创建会话时附带的 Harness 扩展配置（可选）。 */
    harnessOptions?: Record<string, string>;
    /** 欢迎态预选启用的技能名称列表（可选）。 */
    selectedSkillNames?: readonly string[];
    /** 当前已发现的可用技能名称全集（可选）。 */
    availableSkillNames?: readonly string[];
  }) => Promise<ComposerSubmitOutcome | void> | ComposerSubmitOutcome | void;
  /** 保留可编辑的本机队列；入队未成功时必须保留原草稿。 */
  onLocalQueueEnqueue?: (payload: LocalQueueEnqueuePayload) => boolean | void;
  hasLocalQueue?: boolean;
  /** 当前会话是否处于待用户作答的 `ask_question` / `AskUserQuestion` 决策等待态（BUG 0097）。 */
  hasPendingAskQuestion?: boolean;
  /** 检测到 `AUTH_REQUIRED` 错误时的可选回调（用于拉起 `AuthGuideCard`，严禁清稿）。 */
  onAuthRequired?: (error: unknown) => void;
}

/**
 * {@link useComposerSubmit} Hook 的返回状态与操作句柄。
 */
export interface UseComposerSubmitResult {
  /** 当前运行态投递模式（`'steer'` 或 `'follow_up'`）。 */
  readonly runningMode: RunningSubmitMode;
  /** 手动指定运行态投递模式。 */
  readonly setRunningMode: (next: RunningSubmitMode) => void;
  /** 当前引擎能力评估是否允许 `Steer` 插队。 */
  readonly steerSupported: boolean;
  /** 当前引擎能力评估是否允许 `FollowUp` 排队。 */
  readonly followUpSupported: boolean;
  /** 当前是否处于无服务端队列的本机排队态。 */
  readonly isLocalQueueMode: boolean;
  /** 是否允许在当前运行状态下发送指令。 */
  readonly canSendRunning: boolean;
  /** 是否正在请求中断当前轮次。 */
  readonly interrupting: boolean;
  /** 是否有指令正在发送提交中（来自 `useSessionStore`）。 */
  readonly sendingCommand: boolean;
  /** 切换运行态提交模式（不支持时通过全局 Toast 诚实提示）。 */
  readonly handleToggleRunningMode: () => void;
  /** 中断当前正在执行的轮次（含防连点互斥）。 */
  readonly handleInterrupt: () => Promise<void>;
  /** 统一提交处理入口：返回 `'sent' | 'queued' | 'skipped' | 'failed'`。 */
  readonly handleSubmit: (intent?: 'alternate') => Promise<ComposerSubmitOutcome>;
}

const AUTH_REQUIRED_ERR_PATTERN =
  /\bauth[_\s-]?required\b|未授权|需授权|需要授权|登录过期|unauthorized|unauthenticated/i;

const DELIVER_TURN_UNSUPPORTED_PATTERN =
  /\bunimplemented\b|command payload is required|unknown field.*deliver_?turn/i;

/**
 * 判断异常是否属于需要纯 GUI 授权引导的 `AUTH_REQUIRED` 错误。
 */
export function isAuthRequiredError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return AUTH_REQUIRED_ERR_PATTERN.test(msg);
}

function isDeliverTurnUnsupportedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return DELIVER_TURN_UNSUPPORTED_PATTERN.test(msg);
}

function generateClientCmdId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function buildSubmissionSignature(params: {
  sessionId: string;
  prompt: string;
  mentions: readonly string[];
  attachments: readonly TurnAttachmentInput[];
  intent: DeliveryIntent;
}): string {
  const attachKey = params.attachments
    .map((item) => `${item.name}:${item.mimeType ?? ''}:${item.data?.byteLength ?? 0}:${item.localPath ?? ''}`)
    .join(',');
  return `${params.sessionId}\0${params.intent}\0${params.prompt}\0${params.mentions.join(',')}\0${attachKey}`;
}

/**
 * 若用户在欢迎态显式预选了技能子集，则在创建会话后、发送首条消息前应用技能启停名单。
 */
export async function applyDraftSkillSelection(
  sessionId: string,
  selectedSkillNames?: readonly string[],
  availableSkillNames?: readonly string[],
): Promise<void> {
  if (!sessionId || !selectedSkillNames || selectedSkillNames.length === 0) {
    return;
  }
  const selectedSet = new Set(selectedSkillNames);
  const disabledSkillNames = (availableSkillNames ?? []).filter((name) => !selectedSet.has(name));
  try {
    await getVerdorClient().updateSessionSkills({
      sessionId,
      enabledSkillNames: [...selectedSet],
      disabledSkillNames,
    });
  } catch {
    // 旧版守护进程或非关键技能配置失败时静默降级，不阻断首条消息发送。
  }
}

/**
 * `[Renderer]` 管理输入栏提交路由、运行态 `Steer`/`FollowUp`/`本机排队` 适配、
 * `AUTH_REQUIRED` 保稿保护、切会话回滚守卫（H06）与并发防重入锁（H08）的自定义 Hook。
 */
export function useComposerSubmit({
  draftMarkup,
  setDraftWithSync,
  effectiveSessionId,
  effectiveWorkspaceRoot,
  fallbackWorkspaceRoot = '',
  effectiveHarnessKind,
  effectiveProviderId,
  effectiveAccountId,
  selectedModelProvider,
  selectedModelId,
  includeModelOverrideInTurn = false,
  pendingModelSwitch,
  modelUnavailable,
  selectedHarnessOptions,
  selectedSkillNames,
  availableSkillNames,
  isTurnRunning,
  capabilitySummary,
  activeHarness = null,
  closePopovers,
  externalFiles = [],
  isDraftCurrent,
  onClearExternalFiles,
  onConsumeSubmittedDraft,
  supportsMultimodalImage = true,
  isLocalDaemon = true,
  onClearDraft,
  onSubmitDraft,
  onLocalQueueEnqueue,
  hasLocalQueue = false,
  hasPendingAskQuestion = false,
  onAuthRequired,
}: UseComposerSubmitOptions): UseComposerSubmitResult {
  const { restore } = useArchiveActions();
  const activeTurnId = useSessionStore((s) => s.view.activeTurnId);
  const sessionCaps = useSessionStore(
    (s) => s.view.capabilities ?? s.view.session?.harnessCapabilities ?? null,
  );
  const viewAvailableCommands = useSessionStore((s) => s.view.availableCommands);
  const wsSlashCommands = useWorkspaceStore((s) => s.slashCommands);
  const wsSlashCommandsSessionId = useWorkspaceStore((s) => s.slashCommandsSessionId);
  const pluginSlashCommands = usePluginStore((s) => s.slashCommands);
  // BUG 0110：按当前会话 ID 读取在途命令状态，彻底消除跨会话互锁。
  const sendingCommand =
    useSessionStore((s) =>
      effectiveSessionId ? (s.inFlightCommandsBySession?.[effectiveSessionId] ?? 0) > 0 : s.sendingCommand,
    ) && !pendingModelSwitch;
  const sendCommand = useSessionStore((s) => s.sendCommand);
  const createSession = useSessionStore((s) => s.createSession);

  const composerQuotes = useWorkspaceStore((s) => s.composerQuotes);
  const removeComposerQuote = useWorkspaceStore((s) => s.removeComposerQuote);
  const pushToast = useUiStore((s) => s.pushToast);
  const preferredRunningMode = useUiStore((s) => s.runningSendMode);
  const setRunningSendModePref = useUiStore((s) => s.setRunningSendMode);

  const [interrupting, setInterrupting] = React.useState(false);

  // H06 & H08 同步 Ref 守卫：防止并发重复按 Enter 清稿及切会话后旧失败回滚覆写新会话。
  const activeSessionIdRef = React.useRef<string | null>(effectiveSessionId ?? null);
  activeSessionIdRef.current = effectiveSessionId ?? null;
  const submittingLockRef = React.useRef(false);
  // BUG 0106：同一用户投递意图在 ACK 丢失/超时重试时严格复用同一个稳定 clientCmdId。
  const stableIntentRef = React.useRef<{ signature: string; clientCmdId: string } | null>(null);

  const getOrCreateStableClientCmdId = React.useCallback((signature: string): string => {
    const existing = stableIntentRef.current;
    if (existing && existing.signature === signature) {
      return existing.clientCmdId;
    }
    const nextId = generateClientCmdId();
    stableIntentRef.current = { signature, clientCmdId: nextId };
    return nextId;
  }, []);

  const clearStableClientCmdId = React.useCallback((signature?: string) => {
    if (!signature || stableIntentRef.current?.signature === signature) {
      stableIntentRef.current = null;
    }
  }, []);

  // BUG 0138 & 后端权威边界：插入与排队的全部能力裁决均归属 VerdorDaemon 后端；
  // 前端仅读取后端下发的 supportsSteer 用于展示提示，绝不擅自覆写用户偏好或截胡篡改投递意图。
  const daemonFollowUp = sessionCaps?.daemonFollowUp === true;
  const steerSupported = daemonFollowUp
    ? sessionCaps?.supportsSteer === true
    : capabilitySummary.features.steer.supported;
  const followUpSupported = daemonFollowUp || capabilitySummary.features.followUp.supported;
  // 仅极早期未实现服务端队列的旧版 Daemon 降级保留本机待发队列。
  const latestDraft = React.useRef({ draftMarkup, externalFiles });
  latestDraft.current = { draftMarkup, externalFiles };
  // BUG 0097: 当会话空闲且存在待用户决策的非阻塞 ask_question 时，用户输入视为直接回答当前提问，
  // 严禁因 hasLocalQueue === true 被塞到旧队列尾部并卡死。
  const isAnsweringIdleQuestion = !isTurnRunning && hasPendingAskQuestion;
  const isLocalQueueMode =
    !daemonFollowUp && Boolean(onLocalQueueEnqueue) && !isAnsweringIdleQuestion && (isTurnRunning || hasLocalQueue);
  const runningMode: RunningSubmitMode = preferredRunningMode;

  const setRunningMode = React.useCallback(
    (next: RunningSubmitMode) => {
      setRunningSendModePref(next);
    },
    [setRunningSendModePref],
  );

  const handleToggleRunningMode = React.useCallback(() => {
    setRunningSendModePref(preferredRunningMode === 'steer' ? 'follow_up' : 'steer');
  }, [preferredRunningMode, setRunningSendModePref]);

  const handleInterrupt = React.useCallback(async () => {
    if (!effectiveSessionId || interrupting) return;
    setInterrupting(true);
    try {
      await sendCommand({
        sessionId: effectiveSessionId,
        interrupt: {
          ...(activeTurnId ? { turnId: activeTurnId } : {}),
          reason: 'user_requested',
        },
      });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '中断轮次失败', 'error');
    } finally {
      setInterrupting(false);
    }
  }, [effectiveSessionId, activeTurnId, interrupting, sendCommand, pushToast]);

  const handleSubmit = React.useCallback(async (intent?: 'alternate'): Promise<ComposerSubmitOutcome> => {
    // 严格按用户选定的运行中模式（及 ⌘/Ctrl + Enter 单次反转）如实向后端透传意图，前端绝不改写或拦截。
    const priority = intent === 'alternate' ? runningMode === 'follow_up' : runningMode === 'steer';
    const insertNext = isLocalQueueMode && priority;
    const rawMarkup = draftMarkup.trim();
    const plainText = markupToPlainPrompt(rawMarkup).trim();
    const hasExternalFiles = externalFiles.length > 0;
    const sessionScopedQuotes = filterComposerQuotesForSession(composerQuotes, effectiveSessionId);
    if (sessionScopedQuotes.some((q) => q.kind === 'plugin_mention' && q.status === 'resolving')) {
      pushToast('扩展引用内容正在解析，请稍候再发送', 'info');
      return 'skipped';
    }
    if (sessionScopedQuotes.some((q) => q.kind === 'plugin_mention' && q.status === 'failed')) {
      pushToast('存在解析失败的扩展引用，请先移除后再发送', 'warning');
      return 'skipped';
    }
    const hasBrowserAnnotations = sessionScopedQuotes.some((q) => q.kind === 'browser_annotation');
    const hasReadyPluginMentions = sessionScopedQuotes.some(
      (q) => q.kind === 'plugin_mention' && q.status === 'ready',
    );
    const hasReviewQuotes = sessionScopedQuotes.some((q) => isReviewCommentsQuote(q));
    // H08：文字、外部附件与当前会话引用均为空，或命中提交并发锁时立即返回 'skipped'，严禁清空草稿！
    if (
      (!plainText && !hasExternalFiles && !hasBrowserAnnotations && !hasReadyPluginMentions && !hasReviewQuotes) ||
      sendingCommand ||
      submittingLockRef.current
    ) {
      return 'skipped';
    }

    const submitSessionId = effectiveSessionId ?? null;
    submittingLockRef.current = true;
    closePopovers();

    const matchesDraft = () =>
      activeSessionIdRef.current === submitSessionId &&
      latestDraft.current.draftMarkup === draftMarkup &&
      latestDraft.current.externalFiles === externalFiles &&
      (isDraftCurrent?.() ?? true);
    // 仅在收到服务端确认受理后才正式清空草稿：
    // 若仍停留在原会话且草稿未被重新编辑则同步清空编辑器 DOM；
    // 若用户已切离原会话或组件已卸载则交由 consumeDraft 按原草稿槽位引用相等守卫精准消费（BUG 0135）。
    const clearSubmittedDraftAfterAck = () => {
      if (matchesDraft()) {
        setDraftWithSync('', submitSessionId);
      } else {
        onConsumeSubmittedDraft?.();
      }
    };

    try {
      // 0. 权威斜杠命令识别与路由（BUG 0182）：
      //    - 显式排除绝对路径/路由路径（如 `/home/user/Downloads/example.log`、`//share`），
      //      除非首段精确命中远端引擎或插件的显式注册表；
      //    - 仅当命中权威斜杠命令表（本机内建 / 协议级扩展 / Daemon 及引擎动态声明命令）时走斜杠通道；
      //    - 仅来自工作区技能目录（`dispatchKind === 'turn_prompt'`）或未注册的 `/` 开头文本一律走普通对话消息。
      const liveSessionView = useSessionStore.getState().view;
      const effectiveSessionCaps =
        liveSessionView.capabilities ?? liveSessionView.session?.harnessCapabilities ?? sessionCaps;
      const { parsedSlash, slashRoute } = resolveAuthoritativeSlashInput(
        plainText,
        effectiveSessionId,
        activeHarness,
        effectiveSessionCaps,
      );
      const pluginStore = usePluginStore.getState();

      // 0.0 本机内建指令 `/clear-draft`：无需发往后端，直接清空草稿与附件。
      if (slashRoute?.dispatchKind === 'local' && slashRoute.name === 'clear-draft') {
        if (onClearDraft) {
          onClearDraft();
        } else {
          setDraftWithSync('', submitSessionId);
          onClearExternalFiles?.();
        }
        pushToast('已清空当前草稿与附件');
        return 'sent';
      }

      // 0.1 协议级扩展斜杠命令（command.slash@v1）：与 SlashCommandPopover 共用权威路由表，
      // 宿主内建/远端/技能命令绝对优先；仅在服务端确认 ok=true 后才清空草稿，且透传原始参数空白。
      if (parsedSlash && slashRoute?.dispatchKind === 'plugin' && slashRoute.pluginId) {
        const matchedPluginCmd = pluginStore.slashCommands.find(
          (cmd) =>
            cmd.pluginId === slashRoute.pluginId &&
            (cmd.qualifiedCommand || cmd.name).trim().replace(/^\/+/, '').toLowerCase() ===
              slashRoute.name.toLowerCase(),
        );
        if (matchedPluginCmd) {
          const matchedSessionProjectId =
            submitSessionId && liveSessionView.session?.sessionId === submitSessionId
              ? (liveSessionView.session.projectId || '')
              : '';
          const projectState = useProjectStore.getState();
          const firstDraftRoot = !submitSessionId
            ? sanitizeWorkspaceRpcRoot(
                orderedDraftRepos(projectState.draftRepoIds, projectState.registeredRepos)[0]
                  ?.originRootPath,
              )
            : '';
          const pluginCommandWorkspaceRoot =
            effectiveWorkspaceRoot || fallbackWorkspaceRoot || firstDraftRoot || '';
          try {
            const res = await pluginStore.invokePluginSlashCommand({
              pluginId: matchedPluginCmd.pluginId,
              workspaceRoot: pluginCommandWorkspaceRoot,
              projectId: matchedSessionProjectId,
              sessionId: submitSessionId ?? '',
              command: matchedPluginCmd.qualifiedCommand || `/${matchedPluginCmd.name}`,
              arguments: parsedSlash.rawArgs,
            });
            if (!res) {
              pushToast('当前设备暂不支持执行扩展斜杠指令', 'warning');
              return 'failed';
            }
            if (!res.ok) {
              pushToast(res.errorMessage || '扩展指令执行失败', 'error');
              return 'failed';
            }
            clearSubmittedDraftAfterAck();
            if (res.outputMarkdown.trim()) {
              const lines = res.outputMarkdown.trim().split('\n');
              const preview = lines.slice(0, 3).join(' · ').slice(0, 200);
              pushToast(preview || '扩展指令已完成', 'info');
            } else if (!res.composeQuote) {
              pushToast(`已执行扩展指令 /${slashRoute.name}`, 'info');
            }
            return 'sent';
          } catch (err) {
            pushToast(presentError(err, '扩展指令执行失败').message, 'error');
            return 'failed';
          }
        }
      }

      const shouldDispatchDaemonSlash = Boolean(
        effectiveSessionId && parsedSlash && slashRoute?.dispatchKind === 'daemon_slash',
      );

      // 保留原草稿与附件直到恢复成功；切换会话或编辑过草稿则不再发送。
      if (submitSessionId) {
        const view = useSessionStore.getState().view.session;
        const archived = useArchiveStore.getState().items.find((item) => item.sessionId === submitSessionId)
          ?? (view?.sessionId === submitSessionId && Number(view.archivedUnixMs) ? view : null);
        if (archived && (!await restore(archived, true) || !matchesDraft())) return 'skipped';
      }

      // 0.5 外部附件载体分流与能力校验（不合规或不可达类型诚实拦截，绝不静默丢弃）。
      let confirmedModel;
      if (pendingModelSwitch && !isTurnRunning) {
        try {
          confirmedModel = await pendingModelSwitch;
        } catch {
          pushToast('模型切换失败，请重新选择', 'error');
          return 'failed';
        }
        if (activeSessionIdRef.current !== submitSessionId) return 'skipped';
      } else if (modelUnavailable && !isTurnRunning) {
        pushToast('所选模型不可用，请重新选择', 'error');
        return 'failed';
      }

      let preparedAttachments: TurnAttachmentInput[] = [];
      let extraWorkspaceMentions: string[] = [];
      if (hasExternalFiles) {
        if (shouldDispatchDaemonSlash) {
          pushToast('斜杠命令暂不支持同时附带外部图片或文件，请移除附件或直接发送消息', 'warning');
          return 'skipped';
        }
        if (isLocalQueueMode || hasLocalQueue || daemonFollowUp) {
          const images = externalFiles.filter((file) => file.kind === 'image');
          if (images.length && !supportsMultimodalImage) {
            pushToast('当前模型不支持图片，请切换模型或移除图片后再发送', 'warning');
            return 'failed';
          }
          if (images.some((image) => !image.file?.size)) {
            pushToast('无法读取图片，请重新添加后再排队', 'warning');
            return 'failed';
          }
        }
        const prepared = await prepareExternalAttachmentsForSubmit({
          externalFiles,
          workspaceRoot: effectiveWorkspaceRoot,
          supportsMultimodalImage,
          isLocalDaemon,
        }).catch(() => null);
        if (!matchesDraft()) return 'skipped';
        if (!prepared) {
          pushToast('附件读取失败，请重新添加后再发送', 'warning');
          return 'failed';
        }
        if (prepared.error) {
          pushToast(prepared.error, 'warning');
          return 'failed';
        }
        for (const warning of prepared.warnings) {
          pushToast(warning, 'warning');
        }
        preparedAttachments = prepared.attachments;
        extraWorkspaceMentions = prepared.mentions;
      }

      const { finalPrompt, mergeMentions } = buildPromptWithQuotes(plainText, sessionScopedQuotes);
      const hasAnnotationImages = sessionScopedQuotes.some(
        (q) => q.kind === 'browser_annotation' && Boolean(q.elementSnapshotDataUrl),
      );
      if (hasAnnotationImages && !supportsMultimodalImage) {
        pushToast('当前模型不支持图片，已自动仅发送元素结构与样式说明', 'info');
      }
      const annotationAttachments = buildBrowserAnnotationAttachments(
        sessionScopedQuotes,
        supportsMultimodalImage,
      );
      if (annotationAttachments.length > 0) {
        let totalInlineBytes = preparedAttachments.reduce(
          (sum, att) => sum + (att.data?.byteLength ?? 0),
          0,
        );
        const acceptedAnnotationAttachments: TurnAttachmentInput[] = [];
        let skippedForBudget = false;
        for (const att of annotationAttachments) {
          const bytes = att.data?.byteLength ?? 0;
          if (totalInlineBytes + bytes > MAX_TOTAL_INLINE_ATTACHMENT_BYTES) {
            skippedForBudget = true;
            continue;
          }
          totalInlineBytes += bytes;
          acceptedAnnotationAttachments.push(att);
        }
        if (skippedForBudget) {
          pushToast('部分元素标注截图因超出单轮附件体积上限已自动降级为纯文本说明', 'warning');
        }
        preparedAttachments = [...preparedAttachments, ...acceptedAnnotationAttachments];
      }
      const mentions = Array.from(
        new Set([...mergeMentions(extractMentionsFromMarkup(rawMarkup)), ...extraWorkspaceMentions]),
      );
      const removeSentQuotes = () => sessionScopedQuotes.forEach(({ id }) => removeComposerQuote(id));
      const clearSentExternalFiles = () => {
        if (hasExternalFiles) {
          onClearExternalFiles?.();
        }
      };

      // 1. 草稿 / 欢迎态提交分支：尚无绑定会话时创建新会话或委托 onSubmitDraft 处理。
      if (!effectiveSessionId) {
        const projectState = useProjectStore.getState();
        const legacyDaemonMode = projectState.isNodeUnsupported();
        if (!legacyDaemonMode && projectState.draftSelectionWarning) {
          pushToast(projectState.draftSelectionWarning, 'warning');
          return 'skipped';
        }
        const hasHarnessOptions =
          Boolean(selectedHarnessOptions) && Object.keys(selectedHarnessOptions ?? {}).length > 0;
        if (onSubmitDraft) {
          try {
            const outcome = await onSubmitDraft({
              prompt: finalPrompt,
              markup: rawMarkup,
              mentions,
              ...(preparedAttachments.length > 0 ? { attachments: preparedAttachments } : {}),
              harnessKind: effectiveHarnessKind,
              ...(effectiveProviderId ? { providerId: effectiveProviderId } : {}),
              ...(effectiveAccountId ? { accountId: effectiveAccountId } : {}),
              modelProvider: selectedModelProvider,
              modelId: selectedModelId,
              ...(hasHarnessOptions ? { harnessOptions: selectedHarnessOptions } : {}),
              ...(selectedSkillNames && selectedSkillNames.length > 0
                ? {
                    selectedSkillNames: [...selectedSkillNames],
                    availableSkillNames: [...(availableSkillNames ?? [])],
                  }
                : {}),
            });
            // H08：并发命中提交锁返回 'skipped' 或 'failed' 时严禁清空草稿与附件！
            if (outcome === 'skipped' || outcome === 'failed') {
              return outcome;
            }
            if (matchesDraft()) setDraftWithSync('', submitSessionId);
            removeSentQuotes();
            clearSentExternalFiles();
            return outcome ?? 'sent';
          } catch (err) {
            if (isAuthRequiredError(err)) {
              onAuthRequired?.(err);
            }
            pushToast(presentError(err, '发起新对话失败').message, 'error');
            return 'failed';
          }
        }

        if (legacyDaemonMode && !effectiveWorkspaceRoot) {
          pushToast('当前守护进程需先选择一个项目工作区，再开始新对话', 'warning');
          return 'skipped';
        }

        try {
          const fallbackTitle =
            plainText.slice(0, 48) ||
            externalFiles[0]?.name?.slice(0, 48) ||
            '附件对话';
          const created = await createSession({
            workspaceRoot: legacyDaemonMode ? effectiveWorkspaceRoot : '',
            ...(legacyDaemonMode ? {} : { repoIds: [...projectState.draftRepoIds] }),
            harnessKind: effectiveHarnessKind,
            ...(effectiveProviderId ? { providerId: effectiveProviderId } : {}),
            ...(effectiveAccountId ? { accountId: effectiveAccountId } : {}),
            ...(selectedModelProvider ? { modelProvider: selectedModelProvider } : {}),
            ...(selectedModelId ? { modelId: selectedModelId } : {}),
            ...(hasHarnessOptions ? { harnessOptions: selectedHarnessOptions } : {}),
            title: fallbackTitle,
            titleIsPreview: true,
            deferHarnessOpen: true,
          }, finalPrompt || preparedAttachments.map((file) => file.name).join('\n'));
          await applyDraftSkillSelection(
            created.sessionId,
            selectedSkillNames,
            availableSkillNames,
          );
          await sendCommand({
            sessionId: created.sessionId,
            submitTurn: {
              prompt: finalPrompt,
              mentions,
              ...(preparedAttachments.length > 0 ? { attachments: preparedAttachments } : {}),
              ...(selectedModelProvider ? { modelProvider: selectedModelProvider } : {}),
              ...(selectedModelId ? { modelId: selectedModelId } : {}),
            },
          });
          if (matchesDraft()) {
            setDraftWithSync('', submitSessionId);
            if (!legacyDaemonMode) projectState.setDraftRepoIds([]);
          }
          removeSentQuotes();
          clearSentExternalFiles();
          return 'sent';
        } catch (err) {
          // AUTH_REQUIRED 或建会失败时严格保留草稿、行内引用芯片与外部附件，绝不清空！
          if (isAuthRequiredError(err)) {
            onAuthRequired?.(err);
          }
          pushToast(presentError(err, '创建会话失败').message, 'error');
          return 'failed';
        }
      }

      // 2. 斜杠命令路由分支：仅对命中权威命令表的 Daemon/引擎斜杠命令执行，并按能力位图对称核查 /undo 与 /redo 可用性。
      if (shouldDispatchDaemonSlash && parsedSlash && slashRoute) {
        const normalizedSlashName = slashRoute.name.toLowerCase();
        const undoRedoSupported =
          capabilitySummary.features.checkpointUndo.supported ||
          Boolean(effectiveSessionCaps?.supportsCheckpointUndo) ||
          Boolean(effectiveSessionCaps?.supportsConversationRollback);
        if ((normalizedSlashName === 'undo' || normalizedSlashName === 'redo') && !undoRedoSupported) {
          pushToast('当前对话暂不支持撤销与重做', 'warning');
          return 'skipped';
        }
        try {
          await sendCommand({
            sessionId: effectiveSessionId,
            slashCommand: {
              name: parsedSlash.name,
              args: parsedSlash.args,
              rawInput: plainText,
            },
          });
          clearSubmittedDraftAfterAck();
          return 'sent';
        } catch (err) {
          if (isAuthRequiredError(err)) {
            onAuthRequired?.(err);
          }
          pushToast(presentError(err, '执行斜杠命令失败').message, 'error');
          return 'failed';
        }
      }

      const modelOverride = {
        ...(includeModelOverrideInTurn && selectedModelProvider ? { modelProvider: selectedModelProvider } : {}),
        ...(includeModelOverrideInTurn && selectedModelId ? { modelId: selectedModelId } : {}),
      };
      const effectiveModelOverride = confirmedModel ?? modelOverride;

      // 3. 仅旧版无服务端队列时的本机待发降级路径（现代 Daemon 全部直发 DeliverTurnCommand 由后端权威裁决）。
      if (!daemonFollowUp && (isTurnRunning || (hasLocalQueue && !isAnsweringIdleQuestion))) {
        if (isLocalQueueMode || hasLocalQueue) {
          if (onLocalQueueEnqueue) {
            if (activeSessionIdRef.current !== submitSessionId ||
                latestDraft.current.draftMarkup !== draftMarkup || latestDraft.current.externalFiles !== externalFiles) {
              return 'skipped';
            }
            const accepted = onLocalQueueEnqueue({
              ...(insertNext ? { insertNext: true } : {}),
              markup: rawMarkup,
              plainText: finalPrompt,
              mentions,
              ...(preparedAttachments.length ? { attachments: preparedAttachments } : {}),
              ...modelOverride,
            });
            if (accepted === false) return 'skipped';
            setDraftWithSync('', submitSessionId);
            removeSentQuotes();
            clearSentExternalFiles();
            return 'queued';
          }
          pushToast('当前引擎无服务端队列，请等待本轮完成后发送', 'warning');
          return 'skipped';
        }
        if (priority ? !steerSupported : !followUpSupported) {
          pushToast(
            priority
              ? '当前引擎暂不支持运行中插入当前轮，草稿已保留，可改选排队发送'
              : '当前引擎暂不支持排队发送',
            'warning',
          );
          return 'skipped';
        }
      }

      // 4. BUG 0106：统一权威投递意图契约（DeliverTurnCommand）。
      // 不再因本地 activeTurnId 未同步而拦截，也不再由前端凭陈旧快照硬猜 submitTurn / steer / followUp；
      // 稳定 clientCmdId 贯穿重试，ACK 未知或断线时先向 Daemon GetSessionCommandResult 对账。
      const deliveryIntent: DeliveryIntent = isAnsweringIdleQuestion
        ? 'DELIVERY_INTENT_REPLY'
        : isTurnRunning
          ? (daemonFollowUp && priority ? 'DELIVERY_INTENT_INSERT' : 'DELIVERY_INTENT_ENQUEUE')
          : 'DELIVERY_INTENT_AUTO';
      const submissionSignature = buildSubmissionSignature({
        sessionId: effectiveSessionId,
        prompt: finalPrompt,
        mentions,
        attachments: preparedAttachments,
        intent: deliveryIntent,
      });
      const clientCmdId = getOrCreateStableClientCmdId(submissionSignature);

      const contentPayload = {
        prompt: finalPrompt,
        mentions,
        ...(preparedAttachments.length > 0 ? { attachments: preparedAttachments } : {}),
        ...(effectiveModelOverride.modelProvider
          ? { modelProvider: effectiveModelOverride.modelProvider }
          : {}),
        ...(effectiveModelOverride.modelId ? { modelId: effectiveModelOverride.modelId } : {}),
        ...(isAnsweringIdleQuestion ? { isDecisionReply: true } : {}),
      };

      // 仅对绑定当前活跃轮的同轮插队（INSERT）携带 expectedTurnId；
      // 普通排队（ENQUEUE）/ 自动裁决（AUTO）/ 问答回复（REPLY）交由 Daemon 依执行时真实状态裁决，消除尾毫秒 CAS 拒单（BUG 0135）。
      const deliverReq: SendSessionCommandInput = {
        sessionId: effectiveSessionId,
        clientCmdId,
        deliverTurn: {
          content: contentPayload,
          intent: deliveryIntent,
          ...(deliveryIntent === 'DELIVERY_INTENT_INSERT' && isTurnRunning && daemonFollowUp && activeTurnId
            ? { expectedTurnId: activeTurnId }
            : {}),
        },
      };

      const sendWithLegacyFallback = async (): Promise<SendSessionCommandResponse__Output | undefined> => {
        try {
          return await sendCommand(deliverReq);
        } catch (err) {
          if (!isDeliverTurnUnsupportedError(err)) {
            throw err;
          }
          // 兼容旧版未实现 deliverTurn 的 Daemon：复用同一个 clientCmdId 透明回退旧指令。
          if (isTurnRunning && daemonFollowUp) {
            const steer = priority;
            const legacyCmd = {
              text: finalPrompt,
              ...(activeTurnId ? { expectedTurnId: activeTurnId } : {}),
              ...(mentions.length > 0 ? { mentions } : {}),
              ...(preparedAttachments.length > 0 ? { attachments: preparedAttachments } : {}),
              ...(effectiveModelOverride.modelProvider
                ? { modelProvider: effectiveModelOverride.modelProvider }
                : {}),
              ...(effectiveModelOverride.modelId ? { modelId: effectiveModelOverride.modelId } : {}),
            };
            return sendCommand({
              sessionId: effectiveSessionId,
              clientCmdId,
              ...(steer ? { steer: legacyCmd } : { followUp: legacyCmd }),
            });
          }
          return sendCommand({
            sessionId: effectiveSessionId,
            clientCmdId,
            submitTurn: contentPayload,
          });
        }
      };

      const isQueuedIntent =
        deliveryIntent === 'DELIVERY_INTENT_INSERT' || deliveryIntent === 'DELIVERY_INTENT_ENQUEUE';

      try {
        // 预先缓存本条命令的原始 markup 与附件载荷，确保排队/插入后点击编辑撤回时图片与 @file 芯片无损还原。
        useSessionStore.getState().rememberDeliveryDraft?.(effectiveSessionId, clientCmdId, {
          text: finalPrompt,
          markup: rawMarkup,
          ...(preparedAttachments.length > 0 ? { attachments: preparedAttachments } : {}),
        });
        // 直发消息提前登记一次性 macOS Genie 飞行目标，保证无论流式帧还是乐观气泡先落位均只播放一次飞行。
        if (!isQueuedIntent) {
          markPendingGenieMessage(effectiveSessionId, finalPrompt);
        }
        // BUG 0135：严禁在服务端确认受理前提前清空草稿（否则唤醒/预检失败或中途切会话将直接吞掉原草稿）。
        const ack = await sendWithLegacyFallback();
        if (ack?.status === 'COMMAND_ACK_STATUS_REJECTED') {
          if (!isQueuedIntent) {
            consumePendingGenieMessage(effectiveSessionId, finalPrompt);
          }
          clearStableClientCmdId(submissionSignature);
          const msg = ack.message || (isQueuedIntent ? '请求被拒绝' : '发送消息失败');
          pushToast(isQueuedIntent ? `未发送，草稿已保留：${msg}` : msg, isQueuedIntent ? 'warning' : 'error');
          return 'failed';
        }
        if (
          isQueuedIntent &&
          ack?.status !== 'COMMAND_ACK_STATUS_ACCEPTED' &&
          ack?.status !== 'COMMAND_ACK_STATUS_DUPLICATE'
        ) {
          // 结果未知：保留草稿与稳定 clientCmdId，确保重试走同一幂等键。
          pushToast('投递结果未知，草稿已保留，请核对队列后再操作', 'warning');
          return 'failed';
        }
        clearStableClientCmdId(submissionSignature);
        clearSubmittedDraftAfterAck();
        removeSentQuotes();
        clearSentExternalFiles();
        const queuedDisposition =
          isQueuedIntent ||
          ack?.disposition === 'DELIVERY_DISPOSITION_QUEUED' ||
          ack?.disposition === 'DELIVERY_DISPOSITION_STEERING' ||
          ack?.disposition === 'DELIVERY_DISPOSITION_WAITING_BOUNDARY' ||
          ack?.disposition === 'DELIVERY_DISPOSITION_WAITING_APPROVAL' ||
          ack?.disposition === 'DELIVERY_DISPOSITION_INTERRUPTING';
        if (queuedDisposition && !isQueuedIntent) {
          consumePendingGenieMessage(effectiveSessionId, finalPrompt);
        }
        if (!queuedDisposition && ack?.turnId) {
          useSessionStore.getState().recordOptimisticUserTurn({
            sessionId: effectiveSessionId,
            turnId: ack.turnId,
            clientCmdId,
            prompt: finalPrompt,
            mentions,
          });
        }
        if (queuedDisposition) {
          return 'queued';
        }
        return 'sent';
      } catch (err) {
        // ACK 丢失或网络超时时，先按同一个 clientCmdId 查询 Daemon 权威受理结果对账，防止重复提交。
        const reconciled = await useSessionStore
          .getState()
          .getCommandResult(effectiveSessionId, clientCmdId);
        const reconciledPersistedTurn = Boolean(
          reconciled?.found &&
          (reconciled.turnId?.trim() || (reconciled.seq && reconciled.seq !== '0')),
        );
        if (
          reconciled?.found &&
          reconciled.operationState !== 'COMMAND_OPERATION_STATE_REJECTED' &&
          (reconciled.operationState !== 'COMMAND_OPERATION_STATE_FAILED' || reconciledPersistedTurn)
        ) {
          clearStableClientCmdId(submissionSignature);
          clearSubmittedDraftAfterAck();
          removeSentQuotes();
          clearSentExternalFiles();
          if (reconciled.operationState === 'COMMAND_OPERATION_STATE_FAILED') {
            const detail = reconciled.message
              ? presentError(reconciled.message).message
              : presentError(err, '消息已保存，但执行启动失败').message;
            pushToast(detail || '消息已保存，但执行启动失败，请重试', 'error');
            return 'failed';
          }
          const isReconciledQueued =
            isQueuedIntent ||
            reconciled.disposition === 'DELIVERY_DISPOSITION_QUEUED' ||
            reconciled.disposition === 'DELIVERY_DISPOSITION_STEERING' ||
            reconciled.disposition === 'DELIVERY_DISPOSITION_WAITING_BOUNDARY' ||
            reconciled.disposition === 'DELIVERY_DISPOSITION_WAITING_APPROVAL' ||
            reconciled.disposition === 'DELIVERY_DISPOSITION_INTERRUPTING';
          if (!isReconciledQueued && reconciled.turnId) {
            useSessionStore.getState().recordOptimisticUserTurn({
              sessionId: effectiveSessionId,
              turnId: reconciled.turnId,
              clientCmdId,
              prompt: finalPrompt,
              mentions,
            });
          }
          if (!isReconciledQueued) {
            pushToast('服务端已确认受理该消息');
          }
          return isReconciledQueued ? 'queued' : 'sent';
        }
        if (
          reconciled?.found &&
          reconciled.operationState === 'COMMAND_OPERATION_STATE_REJECTED'
        ) {
          clearStableClientCmdId(submissionSignature);
        }
        // 未确认落库时草稿从未被清空，原样保留于内存与 SQLite session_drafts 中，并保留稳定 clientCmdId 便于幂等重试（BUG 0135）。
        if (isAuthRequiredError(err) && (!hasExternalFiles || matchesDraft())) {
          onAuthRequired?.(err);
        }
        const presented = presentError(err).message;
        pushToast(
          isQueuedIntent
            ? `投递结果未知，草稿已保留，请先核对会话：${presented}`
            : presented || '发送消息失败',
          isQueuedIntent ? 'warning' : 'error',
        );
        if (!isQueuedIntent) {
          consumePendingGenieMessage(effectiveSessionId, finalPrompt);
        }
        return 'failed';
      }
    } finally {
      submittingLockRef.current = false;
    }
  }, [
    restore,
    draftMarkup,
    externalFiles,
    isDraftCurrent,
    onClearExternalFiles,
    onConsumeSubmittedDraft,
    supportsMultimodalImage,
    isLocalDaemon,
    sendingCommand,
    closePopovers,
    composerQuotes,
    removeComposerQuote,
    effectiveSessionId,
    onClearDraft,
    setDraftWithSync,
    pushToast,
    onSubmitDraft,
    effectiveHarnessKind,
    effectiveProviderId,
    effectiveAccountId,
    selectedModelProvider,
    selectedModelId,
    includeModelOverrideInTurn,
    pendingModelSwitch,
    modelUnavailable,
    selectedHarnessOptions,
    selectedSkillNames,
    availableSkillNames,
    effectiveWorkspaceRoot,
    fallbackWorkspaceRoot,
    createSession,
    sendCommand,
    onAuthRequired,
    capabilitySummary.features.checkpointUndo,
    activeHarness,
    runningMode,
    steerSupported,
    activeTurnId,
    daemonFollowUp,
    sessionCaps,
    isTurnRunning,
    isLocalQueueMode,
    hasLocalQueue,
    isAnsweringIdleQuestion,
    onLocalQueueEnqueue,
    followUpSupported,
    getOrCreateStableClientCmdId,
    clearStableClientCmdId,
  ]);

  const plainTrimmed = markupToPlainPrompt(draftMarkup).trim();
  const isAuthoritativeSlashDraft = React.useMemo(() => {
    if (!plainTrimmed.startsWith('/')) return false;
    const { slashRoute } = resolveAuthoritativeSlashInput(
      plainTrimmed,
      effectiveSessionId,
      activeHarness,
      sessionCaps,
    );
    return Boolean(
      slashRoute &&
        (slashRoute.dispatchKind === 'local' ||
          slashRoute.dispatchKind === 'plugin' ||
          slashRoute.dispatchKind === 'daemon_slash'),
    );
  }, [
    activeHarness,
    effectiveSessionId,
    plainTrimmed,
    pluginSlashCommands,
    sessionCaps,
    viewAvailableCommands,
    wsSlashCommands,
    wsSlashCommandsSessionId,
  ]);
  const canSendRunning =
    !isTurnRunning ||
    followUpSupported ||
    isLocalQueueMode ||
    isAuthoritativeSlashDraft;

  return {
    runningMode,
    setRunningMode,
    steerSupported,
    followUpSupported,
    isLocalQueueMode,
    canSendRunning,
    interrupting,
    sendingCommand,
    handleToggleRunningMode,
    handleInterrupt,
    handleSubmit,
  };
}

function resolveAuthoritativeSlashInput(
  plainText: string,
  effectiveSessionId: string | null | undefined,
  activeHarness: HarnessInfo__Output | null,
  sessionCaps: ReturnType<typeof useSessionStore.getState>['view']['capabilities'],
): {
  readonly parsedSlash: ReturnType<typeof parseSlashCommandInput>;
  readonly slashRoute: SlashCommandEntry | null;
} {
  if (!plainText) {
    return { parsedSlash: null, slashRoute: null };
  }
  const wsState = useWorkspaceStore.getState();
  const pluginStore = usePluginStore.getState();
  const liveSessionView = useSessionStore.getState().view;
  const loadedSessionSlashCommands =
    !effectiveSessionId ||
    !wsState.slashCommandsSessionId ||
    wsState.slashCommandsSessionId === effectiveSessionId
      ? wsState.slashCommands
      : [];
  const effectiveRemoteSlashCommands = mergeRemoteSlashCommands(
    loadedSessionSlashCommands,
    effectiveSessionId && liveSessionView.session?.sessionId === effectiveSessionId
      ? liveSessionView.availableCommands
      : undefined,
  );
  const registeredSlashCommandNames = [
    ...effectiveRemoteSlashCommands.map((cmd) => cmd.name),
    ...pluginStore.slashCommands.map((cmd) => cmd.qualifiedCommand || cmd.name),
  ];
  const parsedSlash = parseSlashCommandInput(plainText, {
    registeredCommandNames: registeredSlashCommandNames,
  });
  if (!parsedSlash) {
    return { parsedSlash: null, slashRoute: null };
  }
  const slashRoute = resolveSlashCommandRoute(
    parsedSlash.name,
    effectiveRemoteSlashCommands,
    wsState.skills,
    pluginStore.slashCommands,
    activeHarness,
    sessionCaps,
  );
  return { parsedSlash, slashRoute };
}
