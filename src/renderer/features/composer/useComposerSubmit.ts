/**
 * `[Renderer]` 输入舱统一消息提交、首轮新建会话、斜杠命令分派、运行中排队/插队与授权拦截续发 Hook 模块。
 *
 * @remarks
 * 承接 `design/0019`、`design/0022`（新建冷启动转场）、`design/0054`（运行中插队与排队投递）、
 * `design/0085`（多设备新建目标路由）与 `design/0086`（右侧媒体与引用随轮次提交）。
 */

import * as React from 'react';
import { useRouter } from '@tanstack/react-router';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import {
  isSubSessionSummary,
  toWireProjectMountSpec,
  type DeliveryIntent,
  type DraftMountSpec,
  type HarnessInfo__Output,
  type HarnessKind,
  type ProjectMountSpecInput,
  type SendSessionCommandInput,
  type SendSessionCommandResponse__Output,
  type TurnAttachmentInput,
} from '@shared/types/index';
import type { HarnessCapabilitySummary } from '@/entities/harness/capabilities';
import { isOptimisticTurnId } from '@/entities/timeline/index';
import {
  beginConversationEntrance,
  registerDeferredRightSideAction,
} from '@/app/layout/conversationEntranceGate';
import {
  consumePendingGenieMessage,
  markPendingGenieMessage,
} from '@/components/ui/magic-send-genie';
import { getVerdorClient } from '@/platform/runtime';
import {
  buildDirectAskQuestionApprovalPayload,
  canApprovalAcceptDirectTextReply,
  clearCachedAskQuestionState,
  isElicitationApproval,
} from '@/features/approval/index';
import { presentError, presentStructuredError } from '@/lib/presentError';
import {
  hasTempCloneWorktreeCapability,
  resolveEffectiveDraftMountSpecs,
  sanitizeWorkspaceRpcRoot,
  useProjectStore,
} from '@/stores/project.store';
import { orderedDraftRepos } from '@/features/project-library/workspaceSelection';
import { useArchiveActions } from '@/features/archive/ArchiveProvider';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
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
  releaseDraftFilesPreviewUrls,
  restoreDraftIfEmpty,
  sessionDraftKey,
} from './composerDraft';
import {
  buildBrowserAnnotationAttachments,
  MAX_TOTAL_INLINE_ATTACHMENT_BYTES,
  prepareExternalAttachmentsForSubmit,
} from './attachmentTransfer';
import { tComposer } from './composerI18n';
import {
  buildPromptWithQuotes,
  extractMentionsFromMarkup,
  markSubmittedReviewCommentsSent,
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
  /** 可选目标设备节点 ID（多设备在线时定向建会、应用技能、发指令并跳转真实 `/nodes/$targetNodeId/sessions/$sessionId`）。 */
  targetNodeId?: string | null;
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
  /**
   * 立即异步乐观直发时调用：清空草稿与外部附件托盘，同时延后保留 `blob:` 预览 URL 以备后台失败无损回滚。
   */
  onOptimisticConsumeDraft?: () => void;
  /**
   * 后台异步发送确认落盘或入队后调用，释放此前延后保留的附件 `blob:` 预览 URL。
   */
  onFinalizeSubmittedDraft?: (files: readonly ExternalAttachmentItem[]) => void;
  /**
   * 后台异步发送失败且对账确认未落盘时调用，按原草稿槽位无损恢复文字与外部附件；
   * 若用户已在原槽位输入新内容则返回 `false` 且绝不覆盖。
   */
  onRestoreSubmittedDraft?: (backup: {
    readonly markup: string;
    readonly files: readonly ExternalAttachmentItem[];
  }) => boolean;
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
 * 终端直跑（`!` / `！`）独立提交流程的输入载荷（`design/0104` · P0-15）。
 */
export interface QuickShellSubmitInput {
  /** 待执行原始命令正文（非空）。 */
  readonly command: string;
  /** 可选目标工作目录绝对路径。 */
  readonly workingDir?: string;
  /** 可选所属顶层工作区根目录绝对路径。 */
  readonly workspaceRoot?: string;
  /** 命令自然退出后是否自动交由助手继续回答（默认 `true`）。 */
  readonly autoContinueAi: boolean;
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
  /** 是否正在提交终端直跑命令。 */
  readonly submittingQuickShell: boolean;
  /** 切换运行态提交模式（不支持时通过全局 Toast 诚实提示）。 */
  readonly handleToggleRunningMode: () => void;
  /** 中断当前正在执行的轮次（含防连点互斥）。 */
  readonly handleInterrupt: () => Promise<void>;
  /** 统一提交处理入口：返回 `'sent' | 'queued' | 'skipped' | 'failed'`。 */
  readonly handleSubmit: (intent?: 'alternate') => Promise<ComposerSubmitOutcome>;
  /** 终端直跑专用提交流程（支持会话内命令与欢迎页零唤醒/仅本地运行快通道）。 */
  readonly submitQuickShell: (input: QuickShellSubmitInput) => Promise<ComposerSubmitOutcome>;
}

const AUTH_REQUIRED_ERR_PATTERN =
  /\bauth[_\s-]?required\b|未授权|需授权|需要授权|登录过期|unauthorized|unauthenticated/i;

const DELIVER_TURN_UNSUPPORTED_PATTERN =
  /command payload is required|unknown field.*deliver_?turn|unknown (?:method|service)|\bunimplemented\b/i;

const DELIVER_TURN_CAPABILITY_REJECTION_PATTERN =
  /暂不支持(?:原生|运行中)插入当前轮|durable delivery is unavailable|草稿已保留/i;

const TURN_CHANGED_ERR_PATTERN = /\bTURN_CHANGED\b|interrupt target changed/i;

/**
 * 判断异常是否属于需要纯 GUI 授权引导的 `AUTH_REQUIRED` 错误。
 */
export function isAuthRequiredError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return AUTH_REQUIRED_ERR_PATTERN.test(msg);
}

function isDeliverTurnUnsupportedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  // 现代 Daemon 对业务能力限制（如带附件/换模型禁止原生同轮插入）也可能返回 Unimplemented，
  // 绝不可将其误判为老版 Daemon 缺接口并重复回退发送旧 steer/followUp RPC。
  if (DELIVER_TURN_CAPABILITY_REJECTION_PATTERN.test(msg)) {
    return false;
  }
  return DELIVER_TURN_UNSUPPORTED_PATTERN.test(msg);
}

function isInterruptTargetChangedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return TURN_CHANGED_ERR_PATTERN.test(msg);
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
 * 解析新建会话提交时的挂载载荷：纯主仓列表走 `repoIds`，含临时克隆/直选工作目录/新建分支/自动挂入等结构化意图时走 `initialMounts`；
 * 若目标节点缺少 `temp_clone_worktree_v1` 能力位则明确抛错拦截，严禁静默降级为主仓 `repoIds`。
 */
export function resolveDraftCreateSessionMounts(
  draftMountSpecs: readonly DraftMountSpec[],
  draftRepoIds: readonly string[],
  legacyDaemonMode: boolean,
  targetNodeId?: string,
): { readonly repoIds?: string[]; readonly initialMounts?: ProjectMountSpecInput[] } {
  if (legacyDaemonMode) {
    return {};
  }
  const effective = resolveEffectiveDraftMountSpecs(draftMountSpecs, draftRepoIds);
  const needsStructured = effective.some((spec) =>
    Boolean(
      spec.tempClone?.remoteUrl?.trim() ||
        spec.worktreePath?.trim() ||
        spec.createBranch?.trim() ||
        spec.autoAttachNewWorktrees,
    ),
  );
  if (!needsStructured || effective.length === 0) {
    return { repoIds: [...draftRepoIds] };
  }
  if (!hasTempCloneWorktreeCapability(targetNodeId)) {
    throw new Error(
      String(
        rendererI18n.t('tempClone.unsupportedHint', {
          ns: 'projects',
          lng: getActiveRendererLocale(),
        }),
      ),
    );
  }
  const initialMounts: ProjectMountSpecInput[] = effective.map((spec) => {
    const wire = toWireProjectMountSpec(spec);
    return {
      ...(wire.repoId ? { repoId: wire.repoId } : {}),
      ...(wire.mountAlias ? { mountAlias: wire.mountAlias } : {}),
      ...(wire.worktreePath ? { worktreePath: wire.worktreePath } : {}),
      ...(wire.worktreeBranch ? { worktreeBranch: wire.worktreeBranch } : {}),
      ...(wire.createBranch ? { createBranch: wire.createBranch } : {}),
      ...(wire.baseRef ? { baseRef: wire.baseRef } : {}),
      ...(wire.autoAttachNewWorktrees ? { autoAttachNewWorktrees: true } : {}),
      ...(wire.tempClone?.remoteUrl
        ? {
            tempClone: {
              remoteUrl: wire.tempClone.remoteUrl,
              ...(wire.tempClone.cloneRef ? { cloneRef: wire.tempClone.cloneRef } : {}),
              ...(wire.tempClone.depth !== undefined ? { depth: wire.tempClone.depth } : {}),
              ...(wire.tempClone.fullClone ? { fullClone: true } : {}),
              ...(wire.tempClone.mountAlias ? { mountAlias: wire.tempClone.mountAlias } : {}),
            },
          }
        : {}),
    };
  });
  return { initialMounts };
}

function useSafeComposerRouter() {
  try {
    return useRouter({ warn: false });
  } catch {
    return undefined;
  }
}

/**
 * 若用户在欢迎态显式预选了技能子集，则在创建会话后、发送首条消息前应用技能启停名单。
 */
export async function applyDraftSkillSelection(
  sessionId: string,
  selectedSkillNames?: readonly string[],
  availableSkillNames?: readonly string[],
  targetNodeId?: string | null,
): Promise<void> {
  if (!sessionId || !selectedSkillNames || selectedSkillNames.length === 0) {
    return;
  }
  const selectedSet = new Set(selectedSkillNames);
  const disabledSkillNames = (availableSkillNames ?? []).filter((name) => !selectedSet.has(name));
  const baseClient = getVerdorClient();
  const cleanNode = (targetNodeId ?? '').trim();
  const client =
    cleanNode && typeof baseClient.forNode === 'function'
      ? baseClient.forNode(cleanNode)
      : baseClient;
  if (typeof client.updateSessionSkills !== 'function') {
    return;
  }
  try {
    await client.updateSessionSkills({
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
  targetNodeId: propTargetNodeId,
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
  onOptimisticConsumeDraft,
  onFinalizeSubmittedDraft,
  onRestoreSubmittedDraft,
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
  const router = useSafeComposerRouter();
  const effectiveTargetNodeId =
    (propTargetNodeId ?? '').trim() ||
    (effectiveSessionId ? useSessionStore.getState().getSessionNodeId(effectiveSessionId) : null) ||
    undefined;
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
  const [submittingQuickShell, setSubmittingQuickShell] = React.useState(false);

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

  const authoritativeActiveTurnId =
    activeTurnId && !isOptimisticTurnId(activeTurnId) ? activeTurnId : '';

  const handleInterrupt = React.useCallback(async () => {
    if (!effectiveSessionId || interrupting) return;
    setInterrupting(true);
    try {
      await sendCommand(
        {
          sessionId: effectiveSessionId,
          interrupt: {
            ...(authoritativeActiveTurnId ? { turnId: authoritativeActiveTurnId } : {}),
            reason: 'user_requested',
          },
        },
        effectiveTargetNodeId ? { nodeId: effectiveTargetNodeId } : undefined,
      );
    } catch (err) {
      if (isInterruptTargetChangedError(err)) {
        // 前端活跃轮状态滞后于服务端（如重连/重启后已收敛）时，立即重拉权威快照自愈 UI，避免停止按钮永久锁死。
        const refreshSession = useSessionStore.getState().selectSession;
        if (typeof refreshSession === 'function') {
          void Promise.resolve(
            effectiveTargetNodeId
              ? refreshSession(effectiveSessionId, effectiveTargetNodeId)
              : refreshSession(effectiveSessionId),
          ).catch(() => {});
        }
        return;
      }
      pushToast(presentError(err, tComposer('submit.interruptFailed')).message, 'error');
    } finally {
      setInterrupting(false);
    }
  }, [
    effectiveSessionId,
    effectiveTargetNodeId,
    authoritativeActiveTurnId,
    interrupting,
    sendCommand,
    pushToast,
  ]);

  const handleSubmit = React.useCallback(async (intent?: 'alternate'): Promise<ComposerSubmitOutcome> => {
    // 严格按用户选定的运行中模式（及 ⌘/Ctrl + Enter 单次反转）如实向后端透传意图，前端绝不改写或拦截。
    const priority = intent === 'alternate' ? runningMode === 'follow_up' : runningMode === 'steer';
    const insertNext = isLocalQueueMode && priority;
    const rawMarkup = draftMarkup.trim();
    const plainText = markupToPlainPrompt(rawMarkup).trim();
    const hasExternalFiles = externalFiles.length > 0;
    const sessionScopedQuotes = filterComposerQuotesForSession(composerQuotes, effectiveSessionId);
    if (sessionScopedQuotes.some((q) => q.kind === 'plugin_mention' && q.status === 'resolving')) {
      pushToast(tComposer('submit.pluginMentionResolving'), 'info');
      return 'skipped';
    }
    if (sessionScopedQuotes.some((q) => q.kind === 'plugin_mention' && q.status === 'failed')) {
      pushToast(tComposer('submit.pluginMentionFailed'), 'warning');
      return 'skipped';
    }
    const hasCodeQuotes = sessionScopedQuotes.some((q) => q.kind === 'code');
    const hasBrowserAnnotations = sessionScopedQuotes.some((q) => q.kind === 'browser_annotation');
    const hasReadyPluginMentions = sessionScopedQuotes.some(
      (q) => q.kind === 'plugin_mention' && q.status === 'ready',
    );
    const hasReviewQuotes = sessionScopedQuotes.some((q) => isReviewCommentsQuote(q));
    // H08：文字、外部附件与当前会话引用均为空，或命中提交并发锁时立即返回 'skipped'，严禁清空草稿！
    if (
      (!plainText &&
        !hasExternalFiles &&
        !hasCodeQuotes &&
        !hasBrowserAnnotations &&
        !hasReadyPluginMentions &&
        !hasReviewQuotes) ||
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
        pushToast(tComposer('submit.draftCleared'));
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
          const firstDraftSpec = !submitSessionId
            ? resolveEffectiveDraftMountSpecs(
                projectState.draftMountSpecs,
                projectState.draftRepoIds,
              ).find((spec) => !spec.tempClone?.remoteUrl?.trim() && spec.repoId)
            : undefined;
          const firstDraftRoot = !submitSessionId
            ? sanitizeWorkspaceRpcRoot(
                firstDraftSpec?.worktreePath ||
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
              pushToast(tComposer('submit.pluginSlashUnsupported'), 'warning');
              return 'failed';
            }
            if (!res.ok) {
              pushToast(
                presentStructuredError({
                  errorReason: res.errorReason,
                  errorMetadata: res.errorMetadata,
                  fallbackMessage: res.errorMessage || tComposer('submit.pluginSlashFailed'),
                }).message,
                'error',
              );
              return 'failed';
            }
            clearSubmittedDraftAfterAck();
            if (res.outputMarkdown.trim()) {
              const lines = res.outputMarkdown.trim().split('\n');
              const preview = lines.slice(0, 3).join(' · ').slice(0, 200);
              pushToast(preview || tComposer('submit.pluginSlashDone'), 'info');
            } else if (!res.composeQuote) {
              pushToast(tComposer('submit.pluginSlashExecuted', { name: slashRoute.name }), 'info');
            }
            return 'sent';
          } catch (err) {
            pushToast(presentError(err, tComposer('submit.pluginSlashFailed')).message, 'error');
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
          pushToast(tComposer('submit.modelSwitchFailed'), 'error');
          return 'failed';
        }
        if (activeSessionIdRef.current !== submitSessionId) return 'skipped';
      } else if (modelUnavailable && !isTurnRunning) {
        pushToast(tComposer('submit.modelUnavailable'), 'error');
        return 'failed';
      }

      let preparedAttachments: TurnAttachmentInput[] = [];
      let extraWorkspaceMentions: string[] = [];
      if (hasExternalFiles) {
        if (shouldDispatchDaemonSlash) {
          pushToast(tComposer('submit.slashNoAttachments'), 'warning');
          return 'skipped';
        }
        if (isLocalQueueMode || hasLocalQueue || daemonFollowUp) {
          const images = externalFiles.filter((file) => file.kind === 'image');
          if (images.length && !supportsMultimodalImage) {
            pushToast(tComposer('submit.imageUnsupportedQueue'), 'warning');
            return 'failed';
          }
          if (images.some((image) => !image.file?.size)) {
            pushToast(tComposer('submit.imageUnreadableQueue'), 'warning');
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
          pushToast(tComposer('submit.attachmentReadFailed'), 'warning');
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
        pushToast(tComposer('submit.annotationImagesDowngraded'), 'info');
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
          pushToast(tComposer('submit.annotationImagesBudgetDowngraded'), 'warning');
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
        const legacyDaemonMode = projectState.isNodeUnsupported(effectiveTargetNodeId);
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
            pushToast(presentError(err, tComposer('submit.createNewChatFailed')).message, 'error');
            return 'failed';
          }
        }

        if (legacyDaemonMode && !effectiveWorkspaceRoot) {
          pushToast(tComposer('submit.legacyWorkspaceRequired'), 'warning');
          return 'skipped';
        }

        try {
          const fallbackTitle =
            plainText.slice(0, 48) ||
            externalFiles[0]?.name?.slice(0, 48) ||
            tComposer('submit.attachmentChatTitle');
          const draftTagIds = useSessionStore.getState().draftTagIds;
          const targetBucket =
            effectiveTargetNodeId && effectiveTargetNodeId !== projectState.activeNodeId
              ? projectState.byNode[effectiveTargetNodeId]
              : undefined;
          const draftRepoIdsForTarget = targetBucket?.draftRepoIds ?? projectState.draftRepoIds;
          const draftMountSpecsForTarget =
            targetBucket?.draftMountSpecs ?? projectState.draftMountSpecs;
          const mountFields = resolveDraftCreateSessionMounts(
            draftMountSpecsForTarget,
            draftRepoIdsForTarget,
            legacyDaemonMode,
            effectiveTargetNodeId,
          );
          const firstTurnClientCmdId = generateClientCmdId();
          const backupDraftForCreated = { markup: draftMarkup, files: [...externalFiles] };
          const backupQuotesForCreated = [...sessionScopedQuotes];
          let preparedEntranceBeforeSelect = false;
          const prepareNewSessionEntrance = (targetSessionId: string) => {
            if (preparedEntranceBeforeSelect) return;
            preparedEntranceBeforeSelect = true;
            if (router) {
              beginConversationEntrance(targetSessionId, { mode: 'new-session' });
              registerDeferredRightSideAction(targetSessionId, 'session-start-board', () => {
                if (useSessionStore.getState().activeSessionId === targetSessionId) {
                  useUiStore.getState().applySessionStartBoard();
                }
              });
            }
            markPendingGenieMessage(targetSessionId, finalPrompt, {
              messageId: firstTurnClientCmdId,
            });
            useSessionStore.getState().recordOptimisticUserTurn({
              sessionId: targetSessionId,
              clientCmdId: firstTurnClientCmdId,
              prompt: finalPrompt,
              mentions,
              attachments: preparedAttachments,
            });
          };
          const created = await createSession(
            {
              workspaceRoot: legacyDaemonMode ? effectiveWorkspaceRoot : '',
              ...mountFields,
              ...(draftTagIds.length > 0 ? { initialTagIds: [...draftTagIds] } : {}),
              harnessKind: effectiveHarnessKind,
              ...(effectiveProviderId ? { providerId: effectiveProviderId } : {}),
              ...(effectiveAccountId ? { accountId: effectiveAccountId } : {}),
              ...(selectedModelProvider ? { modelProvider: selectedModelProvider } : {}),
              ...(selectedModelId ? { modelId: selectedModelId } : {}),
              ...(hasHarnessOptions ? { harnessOptions: selectedHarnessOptions } : {}),
              title: fallbackTitle,
              titleIsPreview: true,
              deferHarnessOpen: true,
            },
            finalPrompt || preparedAttachments.map((file) => file.name).join('\n'),
            effectiveTargetNodeId,
            {
              entranceMode: router ? 'new-session' : 'none',
              firstMessageClientCmdId: firstTurnClientCmdId,
              beforeSelectCreated: (createdSession) =>
                prepareNewSessionEntrance(createdSession.sessionId),
            },
          );
          // 兼容测试直接 mock createSession 跳过 finalizeCreatedSession 的场景。
          prepareNewSessionEntrance(created.sessionId);
          if (onOptimisticConsumeDraft) {
            onOptimisticConsumeDraft();
          } else {
            if (matchesDraft()) {
              setDraftWithSync('', submitSessionId);
            }
            clearSentExternalFiles();
          }
          if (!legacyDaemonMode) projectState.clearDraftMounts(effectiveTargetNodeId || undefined);
          if (draftTagIds.length > 0) useSessionStore.getState().setDraftTagIds([]);
          removeSentQuotes();

          const connState = useConnectionStore.getState();
          const createdNodeId =
            effectiveTargetNodeId ||
            connState.focusedNodeId ||
            connState.activeNodeId ||
            undefined;
          const createdDraftKey = sessionDraftKey(
            createdNodeId || connState.connection.endpointAddress || 'default',
            created.sessionId,
          );
          if (router && createdNodeId) {
            void router.navigate({
              to: '/nodes/$nodeId/sessions/$sessionId' as never,
              params: { nodeId: createdNodeId, sessionId: created.sessionId } as never,
            });
          }
          void (async () => {
            try {
              await applyDraftSkillSelection(
                created.sessionId,
                selectedSkillNames,
                availableSkillNames,
                createdNodeId,
              );
              const ack = await sendCommand(
                {
                  sessionId: created.sessionId,
                  clientCmdId: firstTurnClientCmdId,
                  submitTurn: {
                    prompt: finalPrompt,
                    mentions,
                    ...(preparedAttachments.length > 0 ? { attachments: preparedAttachments } : {}),
                    ...(selectedModelProvider ? { modelProvider: selectedModelProvider } : {}),
                    ...(selectedModelId ? { modelId: selectedModelId } : {}),
                  },
                },
                createdNodeId ? { nodeId: createdNodeId } : undefined,
              );
              if (ack?.status === 'COMMAND_ACK_STATUS_REJECTED') {
                throw new Error(ack.message || tComposer('submit.sendFailed'));
              }
              void markSubmittedReviewCommentsSent(backupQuotesForCreated, created.sessionId);
              if (ack?.turnId) {
                useSessionStore.getState().recordOptimisticUserTurn({
                  sessionId: created.sessionId,
                  turnId: ack.turnId,
                  clientCmdId: firstTurnClientCmdId,
                  prompt: finalPrompt,
                  mentions,
                  attachments: preparedAttachments,
                });
              }
              if (onFinalizeSubmittedDraft) {
                onFinalizeSubmittedDraft(backupDraftForCreated.files);
              } else {
                releaseDraftFilesPreviewUrls(createdDraftKey, backupDraftForCreated.files);
              }
            } catch (err) {
              consumePendingGenieMessage(created.sessionId, finalPrompt, firstTurnClientCmdId);
              useSessionStore
                .getState()
                .rollbackOptimisticUserTurn(created.sessionId, firstTurnClientCmdId);
              const restored = restoreDraftIfEmpty(createdDraftKey, backupDraftForCreated);
              if (restored && backupQuotesForCreated.length > 0) {
                const ws = useWorkspaceStore.getState();
                for (const quote of backupQuotesForCreated) {
                  const { id: _quoteId, ...restQuote } = quote;
                  ws.enqueueComposerQuote({
                    ...restQuote,
                    sourceSessionId: created.sessionId,
                  });
                }
              }
              if (isAuthRequiredError(err)) {
                onAuthRequired?.(err);
              }
              pushToast(presentError(err, tComposer('submit.sendFailed')).message, 'error');
            }
          })();
          return 'sent';
        } catch (err) {
          // AUTH_REQUIRED 或建会失败时严格保留草稿、行内引用芯片与外部附件，绝不清空！
          if (isAuthRequiredError(err)) {
            onAuthRequired?.(err);
          }
          pushToast(presentError(err, tComposer('submit.createSessionFailed')).message, 'error');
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
          pushToast(tComposer('submit.undoRedoUnsupported'), 'warning');
          return 'skipped';
        }
        try {
          await sendCommand(
            {
              sessionId: effectiveSessionId,
              slashCommand: {
                name: parsedSlash.name,
                args: parsedSlash.args,
                rawInput: plainText,
              },
            },
            effectiveTargetNodeId ? { nodeId: effectiveTargetNodeId } : undefined,
          );
          clearSubmittedDraftAfterAck();
          return 'sent';
        } catch (err) {
          if (isAuthRequiredError(err)) {
            onAuthRequired?.(err);
          }
          pushToast(presentError(err, tComposer('submit.slashCommandFailed')).message, 'error');
          return 'failed';
        }
      }

      const modelOverride = {
        ...(includeModelOverrideInTurn && selectedModelProvider ? { modelProvider: selectedModelProvider } : {}),
        ...(includeModelOverrideInTurn && selectedModelId ? { modelId: selectedModelId } : {}),
      };
      const effectiveModelOverride = confirmedModel ?? modelOverride;

      // 2.5 阻塞审批式 AskUserQuestion 直答分流（如 Claude Code / Codex）：
      //     与主舞台 SessionChatPage 共享同一可见首卡判定（仅主对话视角下的首条非 Elicitation 审批，
      //     且必须具备 supportsRewrite 或结构化 select/input/editor 承载能力，严禁越过普通审批或对纯权限网关吞字）。
      const latestSessionView = useSessionStore.getState().view;
      const isViewingSubSession = isSubSessionSummary(latestSessionView.session);
      const primaryVisibleApproval =
        !isViewingSubSession && latestSessionView.session?.sessionId === effectiveSessionId
          ? latestSessionView.pendingApprovals.find((item) => !isElicitationApproval(item))
          : undefined;
      if (canApprovalAcceptDirectTextReply(primaryVisibleApproval)) {
        if (preparedAttachments.length > 0 || finalPrompt.trim().length === 0) {
          pushToast(tComposer('submit.askQuestionAttachmentsUnsupported'), 'warning');
          return 'skipped';
        }
        const approvalId = primaryVisibleApproval!.approvalId;
        const payload = buildDirectAskQuestionApprovalPayload(primaryVisibleApproval!, finalPrompt);
        const approvalCmdId =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `areply-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        const backupDraft = {
          markup: draftMarkup,
          files: [...externalFiles],
        };
        const backupQuotes = [...sessionScopedQuotes];
        const dismissSnapshot = useSessionStore
          .getState()
          .optimisticallyDismissPendingApproval(effectiveSessionId, approvalId);

        if (onOptimisticConsumeDraft) {
          onOptimisticConsumeDraft();
        } else {
          if (matchesDraft()) {
            setDraftWithSync('', submitSessionId);
          } else {
            onConsumeSubmittedDraft?.();
          }
          if (!onRestoreSubmittedDraft) {
            clearSentExternalFiles();
          }
        }
        removeSentQuotes();

        const restoreDirectApprovalDraft = () => {
          let restored = false;
          if (onRestoreSubmittedDraft) {
            restored = onRestoreSubmittedDraft(backupDraft);
          } else if (
            activeSessionIdRef.current === submitSessionId &&
            latestDraft.current.draftMarkup.trim().length === 0
          ) {
            setDraftWithSync(backupDraft.markup, submitSessionId);
            restored = true;
          }
          if (restored && backupQuotes.length > 0) {
            const ws = useWorkspaceStore.getState();
            for (const quote of backupQuotes) {
              const { id: _quoteId, ...restQuote } = quote;
              ws.enqueueComposerQuote({
                ...restQuote,
                sourceSessionId: quote.sourceSessionId ?? effectiveSessionId,
              });
            }
          }
        };

        void (async () => {
          try {
            await useSessionStore
              .getState()
              .resolveApproval(approvalId, 'APPROVAL_DECISION_KIND_ALLOW', {
                ...payload,
                sessionId: effectiveSessionId,
                clientCmdId: approvalCmdId,
                optimisticAsync: true,
              });
            void markSubmittedReviewCommentsSent(backupQuotes, effectiveSessionId);
            clearCachedAskQuestionState(`approval:${approvalId}`);
            onFinalizeSubmittedDraft?.(backupDraft.files);
          } catch (err) {
            // 弱网 RPC 超时先按 clientCmdId 对账权威结果，已受理则不再误回滚草稿与审批卡。
            const reconciled = await useSessionStore
              .getState()
              .getCommandResult(effectiveSessionId, approvalCmdId)
              .catch(() => null);
            if (
              reconciled?.found &&
              reconciled.operationState !== 'COMMAND_OPERATION_STATE_REJECTED' &&
              reconciled.operationState !== 'COMMAND_OPERATION_STATE_FAILED'
            ) {
              void markSubmittedReviewCommentsSent(backupQuotes, effectiveSessionId);
              clearCachedAskQuestionState(`approval:${approvalId}`);
              onFinalizeSubmittedDraft?.(backupDraft.files);
              return;
            }
            const restored = useSessionStore
              .getState()
              .restoreOptimisticallyDismissedApproval(dismissSnapshot);
            if (restored) {
              restoreDirectApprovalDraft();
              pushToast(presentError(err, tComposer('submit.sendFailed')).message, 'error');
            }
          }
        })();
        return 'sent';
      }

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
          pushToast(tComposer('submit.noServerQueueWait'), 'warning');
          return 'skipped';
        }
        if (priority ? !steerSupported : !followUpSupported) {
          pushToast(
            priority
              ? tComposer('submit.steerUnsupported')
              : tComposer('submit.followUpUnsupported'),
            'warning',
          );
          return 'skipped';
        }
      }

      // 4. BUG 0106：统一权威投递意图契约（DeliverTurnCommand）。
      // 只要存在非阻塞待回答问题（无论当前轮已结算还是仍在流式收尾），统一以 DELIVERY_INTENT_REPLY + isDecisionReply
      // 交由 Daemon 权威路由（运行态置顶队首并在结算边界免门控自动续发），避免被默认 Steer 拒单或 FollowUp 锁死。
      const isAnsweringQuestion = hasPendingAskQuestion;
      const deliveryIntent: DeliveryIntent = isAnsweringQuestion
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
        ...(isAnsweringQuestion ? { isDecisionReply: true } : {}),
      };

      // 仅对绑定当前活跃轮的同轮插队（INSERT）携带权威 expectedTurnId；
      // 本地临时乐观 ID（optimistic-turn-*）与普通排队（ENQUEUE）/ 自动裁决（AUTO）/ 问答回复（REPLY）均不携带，
      // 交由 Daemon 依执行时真实状态裁决，消除尾毫秒 CAS 拒单（BUG 0135）。
      const deliverReq: SendSessionCommandInput = {
        sessionId: effectiveSessionId,
        clientCmdId,
        deliverTurn: {
          content: contentPayload,
          intent: deliveryIntent,
          ...(deliveryIntent === 'DELIVERY_INTENT_INSERT' &&
          isTurnRunning &&
          daemonFollowUp &&
          authoritativeActiveTurnId
            ? { expectedTurnId: authoritativeActiveTurnId }
            : {}),
        },
      };

      const sendWithLegacyFallback = async (): Promise<
        SendSessionCommandResponse__Output | undefined
      > => {
        const nodeOpts = effectiveTargetNodeId ? { nodeId: effectiveTargetNodeId } : undefined;
        try {
          return nodeOpts
            ? await sendCommand(deliverReq, nodeOpts)
            : await sendCommand(deliverReq);
        } catch (err) {
          if (!isDeliverTurnUnsupportedError(err)) {
            throw err;
          }
          // 兼容旧版未实现 deliverTurn 的 Daemon：复用同一个 clientCmdId 透明回退旧指令。
          if (isTurnRunning && daemonFollowUp) {
            const steer = priority;
            const legacyCmd = {
              text: finalPrompt,
              ...(authoritativeActiveTurnId ? { expectedTurnId: authoritativeActiveTurnId } : {}),
              ...(mentions.length > 0 ? { mentions } : {}),
              ...(preparedAttachments.length > 0 ? { attachments: preparedAttachments } : {}),
              ...(effectiveModelOverride.modelProvider
                ? { modelProvider: effectiveModelOverride.modelProvider }
                : {}),
              ...(effectiveModelOverride.modelId ? { modelId: effectiveModelOverride.modelId } : {}),
            };
            return sendCommand(
              {
                sessionId: effectiveSessionId,
                clientCmdId,
                ...(steer ? { steer: legacyCmd } : { followUp: legacyCmd }),
              },
              nodeOpts,
            );
          }
          return sendCommand(
            {
              sessionId: effectiveSessionId,
              clientCmdId,
              submitTurn: contentPayload,
            },
            nodeOpts,
          );
        }
      };

      const isQueuedIntent =
        deliveryIntent === 'DELIVERY_INTENT_INSERT' || deliveryIntent === 'DELIVERY_INTENT_ENQUEUE';

      // 预先缓存本条命令的原始 markup 与附件载荷，确保排队/插入后点击编辑撤回时图片与 @file 芯片无损还原。
      useSessionStore.getState().rememberDeliveryDraft?.(effectiveSessionId, clientCmdId, {
        text: finalPrompt,
        markup: rawMarkup,
        ...(preparedAttachments.length > 0 ? { attachments: preparedAttachments } : {}),
      });

      const isQueuedDisposition = (disposition?: string | null): boolean =>
        disposition === 'DELIVERY_DISPOSITION_QUEUED' ||
        disposition === 'DELIVERY_DISPOSITION_WAITING_BOUNDARY' ||
        disposition === 'DELIVERY_DISPOSITION_WAITING_APPROVAL' ||
        disposition === 'DELIVERY_DISPOSITION_INTERRUPTING';

      // Q-10：Tier 2 原生 Steer（DELIVERY_DISPOSITION_STEERING）会立即发往底层引擎并很快产生 steerCommitted(clientCmdId)，
      // 保留主时间线乐观用户气泡直至 steerCommitted 无痕原位升级，绝不先回滚闪入队列条再闪回时间线！
      const isSteeringDisposition = (disposition?: string | null): boolean =>
        disposition === 'DELIVERY_DISPOSITION_STEERING';

      // 4A. 空闲态直发（DELIVERY_INTENT_AUTO / 空闲态 DELIVERY_INTENT_REPLY）：
      //     绝对异步乐观体验——0ms 立刻上屏乐观气泡并清空输入栏，实际发往 Daemon 与最终收敛全部在后台异步完成；
      //     运行中收尾态的 DELIVERY_INTENT_REPLY 走 4B 等待入队确认，绝不提前截断覆盖正在流式的 activeTurn。
      if (!isQueuedIntent && !isTurnRunning) {
        const backupDraft = {
          markup: draftMarkup,
          files: [...externalFiles],
        };
        const backupQuotes = [...sessionScopedQuotes];

        markPendingGenieMessage(effectiveSessionId, finalPrompt, {
          messageId: clientCmdId,
        });
        useSessionStore.getState().recordOptimisticUserTurn({
          sessionId: effectiveSessionId,
          clientCmdId,
          prompt: finalPrompt,
          mentions,
          attachments: preparedAttachments,
        });

        if (onOptimisticConsumeDraft) {
          onOptimisticConsumeDraft();
        } else {
          if (matchesDraft()) {
            setDraftWithSync('', submitSessionId);
          } else {
            onConsumeSubmittedDraft?.();
          }
          if (!onRestoreSubmittedDraft) {
            clearSentExternalFiles();
          }
        }
        removeSentQuotes();

        const finalizeOptimisticDraft = () => {
          if (onFinalizeSubmittedDraft) {
            onFinalizeSubmittedDraft(backupDraft.files);
          }
        };

        const restoreOptimisticDraft = () => {
          let restored = false;
          if (onRestoreSubmittedDraft) {
            restored = onRestoreSubmittedDraft(backupDraft);
          } else if (
            activeSessionIdRef.current === submitSessionId &&
            latestDraft.current.draftMarkup.trim().length === 0
          ) {
            setDraftWithSync(backupDraft.markup, submitSessionId);
            restored = true;
          }
          if (restored && backupQuotes.length > 0) {
            const ws = useWorkspaceStore.getState();
            for (const quote of backupQuotes) {
              const { id: _quoteId, ...restQuote } = quote;
              ws.enqueueComposerQuote({
                ...restQuote,
                sourceSessionId: quote.sourceSessionId ?? effectiveSessionId,
              });
            }
          }
        };

        void (async () => {
          try {
            const ack = await sendWithLegacyFallback();
            if (ack?.status === 'COMMAND_ACK_STATUS_REJECTED') {
              consumePendingGenieMessage(effectiveSessionId, finalPrompt, clientCmdId);
              clearStableClientCmdId(submissionSignature);
              useSessionStore
                .getState()
                .rollbackOptimisticUserTurn(effectiveSessionId, clientCmdId);
              restoreOptimisticDraft();
              pushToast(ack.message || tComposer('submit.sendFailed'), 'error');
              return;
            }
            clearStableClientCmdId(submissionSignature);
            finalizeOptimisticDraft();
            void markSubmittedReviewCommentsSent(backupQuotes, effectiveSessionId);
            if (isQueuedDisposition(ack?.disposition)) {
              // 后端权威裁定该消息进入了排队/边界等待：无痕撤回主时间线的临时乐观气泡，避免与远端队列双显。
              consumePendingGenieMessage(effectiveSessionId, finalPrompt, clientCmdId);
              useSessionStore
                .getState()
                .rollbackOptimisticUserTurn(effectiveSessionId, clientCmdId);
              return;
            }
            if (isSteeringDisposition(ack?.disposition)) {
              // 原生 Steer：保留乐观气泡等待 steerCommitted(clientCmdId) 原位合并回目标回合，不覆盖其临时 turnId。
              return;
            }
            if (ack?.turnId) {
              useSessionStore.getState().recordOptimisticUserTurn({
                sessionId: effectiveSessionId,
                turnId: ack.turnId,
                clientCmdId,
                prompt: finalPrompt,
                mentions,
                attachments: preparedAttachments,
              });
            }
          } catch (err) {
            // 后台 ACK 丢失或网络超时时，先按同一个 clientCmdId 向 Daemon 对账，再决定是否回滚。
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
              (reconciled.operationState !== 'COMMAND_OPERATION_STATE_FAILED' ||
                reconciledPersistedTurn)
            ) {
              clearStableClientCmdId(submissionSignature);
              finalizeOptimisticDraft();
              void markSubmittedReviewCommentsSent(backupQuotes, effectiveSessionId);
              if (reconciled.operationState === 'COMMAND_OPERATION_STATE_FAILED') {
                useSessionStore
                  .getState()
                  .rollbackOptimisticUserTurn(effectiveSessionId, clientCmdId);
                const detail = reconciled.message
                  ? presentError(reconciled.message).message
                  : presentError(err, tComposer('submit.reconcileStartFailed')).message;
                pushToast(detail || tComposer('submit.reconcileStartFailedRetry'), 'error');
                return;
              }
              if (isQueuedDisposition(reconciled.disposition)) {
                consumePendingGenieMessage(effectiveSessionId, finalPrompt, clientCmdId);
                useSessionStore
                  .getState()
                  .rollbackOptimisticUserTurn(effectiveSessionId, clientCmdId);
                return;
              }
              if (isSteeringDisposition(reconciled.disposition)) {
                pushToast(tComposer('submit.serverAccepted'));
                return;
              }
              if (reconciled.turnId) {
                useSessionStore.getState().recordOptimisticUserTurn({
                  sessionId: effectiveSessionId,
                  turnId: reconciled.turnId,
                  clientCmdId,
                  prompt: finalPrompt,
                  mentions,
                  attachments: preparedAttachments,
                });
              }
              pushToast(tComposer('submit.serverAccepted'));
              return;
            }
            if (
              reconciled?.found &&
              reconciled.operationState === 'COMMAND_OPERATION_STATE_REJECTED'
            ) {
              clearStableClientCmdId(submissionSignature);
            }
            consumePendingGenieMessage(effectiveSessionId, finalPrompt, clientCmdId);
            useSessionStore
              .getState()
              .rollbackOptimisticUserTurn(effectiveSessionId, clientCmdId);
            restoreOptimisticDraft();
            if (isAuthRequiredError(err)) {
              onAuthRequired?.(err);
            }
            const presented = presentError(err).message;
            pushToast(presented || tComposer('submit.sendFailed'), 'error');
          }
        })();
        return 'sent';
      }

      // 4B. 排队 / 插队投递（DELIVERY_INTENT_INSERT / DELIVERY_INTENT_ENQUEUE）：
      //     必须等待 Daemon 权威确认后再清稿，避免排队失败或状态未知时丢失草稿（BUG 0135）。
      try {
        const ack = await sendWithLegacyFallback();
        if (ack?.status === 'COMMAND_ACK_STATUS_REJECTED') {
          clearStableClientCmdId(submissionSignature);
          const msg = ack.message || tComposer('submit.requestRejected');
          pushToast(tComposer('submit.notSentDraftKept', { reason: msg }), 'warning');
          return 'failed';
        }
        if (
          ack?.status !== 'COMMAND_ACK_STATUS_ACCEPTED' &&
          ack?.status !== 'COMMAND_ACK_STATUS_DUPLICATE'
        ) {
          // 结果未知：保留草稿与稳定 clientCmdId，确保重试走同一幂等键。
          pushToast(tComposer('submit.unknownDeliveryDraftKept'), 'warning');
          return 'failed';
        }
        clearStableClientCmdId(submissionSignature);
        clearSubmittedDraftAfterAck();
        removeSentQuotes();
        clearSentExternalFiles();
        void markSubmittedReviewCommentsSent(sessionScopedQuotes, effectiveSessionId);
        return 'queued';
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
          void markSubmittedReviewCommentsSent(sessionScopedQuotes, effectiveSessionId);
          if (reconciled.operationState === 'COMMAND_OPERATION_STATE_FAILED') {
            const detail = reconciled.message
              ? presentError(reconciled.message).message
              : presentError(err, tComposer('submit.reconcileStartFailed')).message;
            pushToast(detail || tComposer('submit.reconcileStartFailedRetry'), 'error');
            return 'failed';
          }
          return 'queued';
        }
        if (
          reconciled?.found &&
          reconciled.operationState === 'COMMAND_OPERATION_STATE_REJECTED'
        ) {
          clearStableClientCmdId(submissionSignature);
        }
        if (isAuthRequiredError(err) && (!hasExternalFiles || matchesDraft())) {
          onAuthRequired?.(err);
        }
        const presented = presentError(err).message;
        pushToast(tComposer('submit.unknownDeliveryCheckSession', { detail: presented }), 'warning');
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
    onOptimisticConsumeDraft,
    onFinalizeSubmittedDraft,
    onRestoreSubmittedDraft,
    supportsMultimodalImage,
    isLocalDaemon,
    sendingCommand,
    closePopovers,
    composerQuotes,
    removeComposerQuote,
    effectiveSessionId,
    effectiveTargetNodeId,
    router,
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
    authoritativeActiveTurnId,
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

  const submitQuickShell = React.useCallback(
    async (input: QuickShellSubmitInput): Promise<ComposerSubmitOutcome> => {
      const trimmedCommand = input.command.trim();
      if (!trimmedCommand || submittingLockRef.current) {
        return 'skipped';
      }

      const submitSessionId = effectiveSessionId ?? null;
      submittingLockRef.current = true;
      setSubmittingQuickShell(true);
      closePopovers();

      const cleanWorkingDir =
        (input.workingDir ?? '').trim() || effectiveWorkspaceRoot || fallbackWorkspaceRoot || '';
      const cleanWorkspaceRoot =
        (input.workspaceRoot ?? '').trim() ||
        effectiveWorkspaceRoot ||
        fallbackWorkspaceRoot ||
        cleanWorkingDir;

      try {
        // 1. 已有会话：直派 RunQuickShellCommand（附带期望段号；仅本地运行自动绕过 modelUnavailable）。
        if (effectiveSessionId) {
          if (input.autoContinueAi) {
            if (pendingModelSwitch && !isTurnRunning) {
              try {
                await pendingModelSwitch;
              } catch {
                pushToast(tComposer('submit.modelSwitchFailed'), 'error');
                return 'failed';
              }
              if (activeSessionIdRef.current !== submitSessionId) return 'skipped';
            } else if (modelUnavailable && !isTurnRunning) {
              pushToast(tComposer('submit.modelUnavailable'), 'error');
              return 'failed';
            }
          }

          const liveSession = useSessionStore.getState().view.session;
          const rawSegmentId =
            liveSession?.sessionId === effectiveSessionId ? liveSession.activeSegmentId : undefined;
          const expectedSegmentId =
            rawSegmentId !== undefined &&
            rawSegmentId !== null &&
            String(rawSegmentId).trim() !== '' &&
            String(rawSegmentId).trim() !== '0'
              ? rawSegmentId
              : undefined;

          const ack = await sendCommand(
            {
              sessionId: effectiveSessionId,
              clientCmdId: generateClientCmdId(),
              ...(expectedSegmentId !== undefined ? { expectedSegmentId } : {}),
              runQuickShell: {
                command: trimmedCommand,
                ...(cleanWorkingDir ? { workingDir: cleanWorkingDir } : {}),
                ...(cleanWorkspaceRoot ? { workspaceRoot: cleanWorkspaceRoot } : {}),
                source: 'QUICK_SHELL_SOURCE_BANG_COMPOSER',
                autoContinueAi: input.autoContinueAi,
              },
            },
            effectiveTargetNodeId ? { nodeId: effectiveTargetNodeId } : undefined,
          );
          if (ack?.status === 'COMMAND_ACK_STATUS_REJECTED') {
            throw new Error(ack.message || tComposer('submit.sendFailed'));
          }
          return 'sent';
        }

        // 2. 欢迎态 · 仅本地运行（autoContinueAi === false）：
        //    绕过 modelUnavailable，不创建空会话，直接走 BackgroundService.RunQuickShell 并展开右侧终端。
        if (!input.autoContinueAi) {
          const baseClient = getVerdorClient();
          const client =
            effectiveTargetNodeId && typeof baseClient.forNode === 'function'
              ? baseClient.forNode(effectiveTargetNodeId)
              : baseClient;
          if (typeof client.runQuickShell !== 'function') {
            pushToast(tComposer('submit.sendFailed'), 'warning');
            return 'failed';
          }
          const res = await client.runQuickShell({
            ...(cleanWorkspaceRoot ? { workspaceRoot: cleanWorkspaceRoot } : {}),
            ...(cleanWorkingDir ? { workingDir: cleanWorkingDir } : {}),
            command: trimmedCommand,
            source: 'QUICK_SHELL_SOURCE_BANG_COMPOSER',
          });
          const termStore = useTerminalStore.getState();
          if (cleanWorkspaceRoot) {
            void termStore
              .refreshTasks({
                workspaceRoot: cleanWorkspaceRoot,
                scope: 'TASK_SCOPE_WORKSPACE',
                includeHistorical: false,
              })
              .catch(() => {});
          }
          const ui = useUiStore.getState();
          ui.openModuleInPane(0, 'terminal');
          if (res?.task?.taskId) {
            termStore.setActiveTask(res.task.taskId);
            ui.selectItemForSheet(0, res.task.taskId);
          }
          return 'sent';
        }

        // 3. 欢迎态 · 运行后自动续答（autoContinueAi === true）：
        //    以 deferHarnessOpen: true 创建轻量会话（零引擎冷启动、零幽灵 <FirstMessage> 气泡），立即派发 RunQuickShellCommand。
        if (modelUnavailable) {
          pushToast(tComposer('submit.modelUnavailable'), 'error');
          return 'failed';
        }
        const projectState = useProjectStore.getState();
        const legacyDaemonMode = projectState.isNodeUnsupported(effectiveTargetNodeId);
        if (!legacyDaemonMode && projectState.draftSelectionWarning) {
          pushToast(projectState.draftSelectionWarning, 'warning');
          return 'skipped';
        }
        if (legacyDaemonMode && !cleanWorkspaceRoot) {
          pushToast(tComposer('submit.legacyWorkspaceRequired'), 'warning');
          return 'skipped';
        }

        const hasHarnessOptions =
          Boolean(selectedHarnessOptions) && Object.keys(selectedHarnessOptions ?? {}).length > 0;
        const draftTagIds = useSessionStore.getState().draftTagIds;
        const targetBucket =
          effectiveTargetNodeId && effectiveTargetNodeId !== projectState.activeNodeId
            ? projectState.byNode[effectiveTargetNodeId]
            : undefined;
        const draftRepoIdsForTarget = targetBucket?.draftRepoIds ?? projectState.draftRepoIds;
        const draftMountSpecsForTarget =
          targetBucket?.draftMountSpecs ?? projectState.draftMountSpecs;
        const quickShellMountFields = resolveDraftCreateSessionMounts(
          draftMountSpecsForTarget,
          draftRepoIdsForTarget,
          legacyDaemonMode,
          effectiveTargetNodeId,
        );

        const created = await createSession(
          {
            workspaceRoot: legacyDaemonMode ? cleanWorkspaceRoot : '',
            ...quickShellMountFields,
            ...(draftTagIds.length > 0 ? { initialTagIds: [...draftTagIds] } : {}),
            harnessKind: effectiveHarnessKind,
            ...(effectiveProviderId ? { providerId: effectiveProviderId } : {}),
            ...(effectiveAccountId ? { accountId: effectiveAccountId } : {}),
            ...(selectedModelProvider ? { modelProvider: selectedModelProvider } : {}),
            ...(selectedModelId ? { modelId: selectedModelId } : {}),
            ...(hasHarnessOptions ? { harnessOptions: selectedHarnessOptions } : {}),
            title: `$ ${trimmedCommand.slice(0, 44)}`,
            titleIsPreview: true,
            deferHarnessOpen: true,
          },
          undefined,
          effectiveTargetNodeId,
          { entranceMode: 'none' },
        );
        if (!legacyDaemonMode) projectState.clearDraftMounts(effectiveTargetNodeId || undefined);
        if (draftTagIds.length > 0) useSessionStore.getState().setDraftTagIds([]);

        const connState = useConnectionStore.getState();
        const createdNodeId =
          effectiveTargetNodeId ||
          connState.focusedNodeId ||
          connState.activeNodeId ||
          undefined;
        if (router && createdNodeId) {
          void router.navigate({
            to: '/nodes/$nodeId/sessions/$sessionId' as never,
            params: { nodeId: createdNodeId, sessionId: created.sessionId } as never,
          });
        }

        await applyDraftSkillSelection(
          created.sessionId,
          selectedSkillNames,
          availableSkillNames,
          createdNodeId,
        );

        const ack = await sendCommand(
          {
            sessionId: created.sessionId,
            clientCmdId: generateClientCmdId(),
            runQuickShell: {
              command: trimmedCommand,
              ...(cleanWorkingDir ? { workingDir: cleanWorkingDir } : {}),
              ...(cleanWorkspaceRoot ? { workspaceRoot: cleanWorkspaceRoot } : {}),
              source: 'QUICK_SHELL_SOURCE_BANG_COMPOSER',
              autoContinueAi: true,
            },
          },
          createdNodeId ? { nodeId: createdNodeId } : undefined,
        );
        if (ack?.status === 'COMMAND_ACK_STATUS_REJECTED') {
          throw new Error(ack.message || tComposer('submit.sendFailed'));
        }
        return 'sent';
      } catch (err) {
        if (isAuthRequiredError(err)) {
          onAuthRequired?.(err);
        }
        pushToast(presentError(err, tComposer('submit.sendFailed')).message, 'error');
        return 'failed';
      } finally {
        submittingLockRef.current = false;
        setSubmittingQuickShell(false);
      }
    },
    [
      availableSkillNames,
      closePopovers,
      createSession,
      effectiveAccountId,
      effectiveHarnessKind,
      effectiveProviderId,
      effectiveSessionId,
      effectiveTargetNodeId,
      effectiveWorkspaceRoot,
      fallbackWorkspaceRoot,
      isTurnRunning,
      modelUnavailable,
      onAuthRequired,
      pendingModelSwitch,
      pushToast,
      router,
      selectedHarnessOptions,
      selectedModelId,
      selectedModelProvider,
      selectedSkillNames,
      sendCommand,
    ],
  );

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
  const hasBlockingAskApproval = useSessionStore((s) => {
    if (!effectiveSessionId || s.view.session?.sessionId !== effectiveSessionId) return false;
    if (isSubSessionSummary(s.view.session)) return false;
    const primary = s.view.pendingApprovals.find((item) => !isElicitationApproval(item));
    return canApprovalAcceptDirectTextReply(primary);
  });
  const canSendRunning =
    !isTurnRunning ||
    followUpSupported ||
    isLocalQueueMode ||
    isAuthoritativeSlashDraft ||
    (hasBlockingAskApproval && externalFiles.length === 0);

  return {
    runningMode,
    setRunningMode,
    steerSupported,
    followUpSupported,
    isLocalQueueMode,
    canSendRunning,
    interrupting,
    sendingCommand,
    submittingQuickShell,
    handleToggleRunningMode,
    handleInterrupt,
    handleSubmit,
    submitQuickShell,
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
