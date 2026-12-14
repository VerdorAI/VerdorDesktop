import * as React from 'react';
import type { HarnessKind, TurnAttachmentInput } from '@shared/types/index';
import type { HarnessCapabilitySummary } from '@/entities/harness/capabilities';
import { getVerdorClient } from '@/platform/runtime';
import { useProjectStore } from '@/stores/project.store';
import { useArchiveActions } from '@/features/archive/ArchiveProvider';
import { useArchiveStore } from '@/stores/archive.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import type { ExternalAttachmentItem } from './ComposerAttachments';
import { prepareExternalAttachmentsForSubmit } from './attachmentTransfer';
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
  /** 当前选定或绑定的 Harness 引擎类型。 */
  effectiveHarnessKind: HarnessKind;
  /** 当前选定或绑定的规范助手标识（如 `'gemini'`、`'kimi-code'`、`'custom:my-agent'`）。 */
  effectiveProviderId?: string;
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
  /** 关闭所有补全浮层的稳定回调。 */
  closePopovers: () => void;
  /** 输入栏上方托盘中待随本轮发送的外部图片与文件列表。 */
  externalFiles?: readonly ExternalAttachmentItem[];
  /** 发送成功后清空外部附件托盘并释放预览 URL 的回调。 */
  isDraftCurrent?: () => boolean;
  onClearExternalFiles?: () => void;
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

/**
 * 判断异常是否属于需要纯 GUI 授权引导的 `AUTH_REQUIRED` 错误。
 */
export function isAuthRequiredError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return AUTH_REQUIRED_ERR_PATTERN.test(msg);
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
  effectiveHarnessKind,
  effectiveProviderId,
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
  closePopovers,
  externalFiles = [],
  isDraftCurrent,
  onClearExternalFiles,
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
  const sendingCommand = useSessionStore((s) => s.sendingCommand) && !pendingModelSwitch;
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

  const realtimeDeliveryEnabled = useUiStore((s) => s.realtimeDeliveryEnabled);
  const daemonFollowUp = realtimeDeliveryEnabled && sessionCaps?.daemonFollowUp === true;
  const steerSupported = daemonFollowUp ? sessionCaps.supportsSteer : capabilitySummary.features.steer.supported;
  const followUpSupported = daemonFollowUp || capabilitySummary.features.followUp.supported;
  // 新端由服务端持有队列；旧端才由本机队列实现下一轮优先。
  const latestDraft = React.useRef({ draftMarkup, externalFiles });
  latestDraft.current = { draftMarkup, externalFiles };
  // BUG 0097: 当会话空闲且存在待用户决策的非阻塞 ask_question 时，用户输入视为直接回答当前提问，
  // 严禁因 hasLocalQueue === true 被塞到旧队列尾部并卡死。
  const isAnsweringIdleQuestion = !isTurnRunning && hasPendingAskQuestion;
  const isLocalQueueMode =
    !daemonFollowUp && Boolean(onLocalQueueEnqueue) && !isAnsweringIdleQuestion && (isTurnRunning || hasLocalQueue);
  const runningMode: RunningSubmitMode = daemonFollowUp || isLocalQueueMode ? preferredRunningMode : 'follow_up';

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
    const priority = intent === 'alternate' ? runningMode === 'follow_up' : runningMode === 'steer';
    const insertNext = isLocalQueueMode && priority;
    const rawMarkup = draftMarkup.trim();
    const plainText = markupToPlainPrompt(rawMarkup).trim();
    const hasExternalFiles = externalFiles.length > 0;
    // H08：文字与外部附件均为空，或命中提交并发锁时立即返回 'skipped'，严禁清空草稿！
    if ((!plainText && !hasExternalFiles) || sendingCommand || submittingLockRef.current) {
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
    const restoreDraftIfSameSession = () => {
      if (activeSessionIdRef.current === submitSessionId) {
        setDraftWithSync(rawMarkup, submitSessionId);
      }
    };

    try {
      // 0. 本机内建指令 `/clear-draft`：无需发往后端，直接清空草稿与附件。
      const parsedSlash = plainText ? parseSlashCommandInput(plainText) : null;
      if (parsedSlash?.name === 'clear-draft') {
        if (onClearDraft) {
          onClearDraft();
        } else {
          setDraftWithSync('', submitSessionId);
          onClearExternalFiles?.();
        }
        pushToast('已清空当前草稿与附件');
        return 'sent';
      }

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
        if (parsedSlash) {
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

      const { finalPrompt, mergeMentions } = buildPromptWithQuotes(plainText, composerQuotes);
      const mentions = Array.from(
        new Set([...mergeMentions(extractMentionsFromMarkup(rawMarkup)), ...extraWorkspaceMentions]),
      );
      const removeSentQuotes = () => composerQuotes.forEach(({ id }) => removeComposerQuote(id));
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
            pushToast(err instanceof Error ? err.message : '发起新对话失败', 'error');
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
            ...(selectedModelProvider ? { modelProvider: selectedModelProvider } : {}),
            ...(selectedModelId ? { modelId: selectedModelId } : {}),
            ...(hasHarnessOptions ? { harnessOptions: selectedHarnessOptions } : {}),
            title: fallbackTitle,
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
          pushToast(err instanceof Error ? err.message : '创建会话失败', 'error');
          return 'failed';
        }
      }

      // 2. 斜杠命令路由分支：执行前按能力位图对称核查 /undo 与 /redo 可用性。
      if (parsedSlash) {
        const undoRedoSupported =
          capabilitySummary.features.checkpointUndo.supported ||
          Boolean(sessionCaps?.supportsCheckpointUndo) ||
          Boolean(sessionCaps?.supportsConversationRollback);
        if ((parsedSlash.name === 'undo' || parsedSlash.name === 'redo') && !undoRedoSupported) {
          pushToast('当前对话暂不支持撤销与重做', 'warning');
          return 'skipped';
        }
        try {
          setDraftWithSync('', submitSessionId);
          await sendCommand({
            sessionId: effectiveSessionId,
            slashCommand: {
              name: parsedSlash.name,
              args: parsedSlash.args,
              rawInput: plainText,
            },
          });
          return 'sent';
        } catch (err) {
          restoreDraftIfSameSession();
          if (isAuthRequiredError(err)) {
            onAuthRequired?.(err);
          }
          pushToast(err instanceof Error ? err.message : '执行斜杠命令失败', 'error');
          return 'failed';
        }
      }

      const modelOverride = {
        ...(includeModelOverrideInTurn && selectedModelProvider ? { modelProvider: selectedModelProvider } : {}),
        ...(includeModelOverrideInTurn && selectedModelId ? { modelId: selectedModelId } : {}),
      };
      // 3. 附件不可走纯文字指令；后续排队消息也不可越过本机队首（回答空闲态非阻塞提问除外，BUG 0097）。
      if (isTurnRunning || (!daemonFollowUp && hasLocalQueue && !isAnsweringIdleQuestion)) {
        if (!daemonFollowUp && (isLocalQueueMode || hasLocalQueue)) {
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

        const steer = daemonFollowUp && priority;
        if (steer ? !steerSupported : !followUpSupported) {
          pushToast(steer ? '当前不支持同轮纠偏，草稿已保留，可手动选择追问' : '当前不支持追问', 'warning');
          return 'skipped';
        }
        if (daemonFollowUp && !activeTurnId) {
          pushToast('当前轮次尚未同步，草稿已保留', 'warning');
          return 'skipped';
        }
        // BUG 0096: 服务端队列完整保留正文、@引用、附件与模型覆盖，绝不静默丢弃字段。
        const effectiveModelOverride = confirmedModel ?? modelOverride;
        const command = {
          text: finalPrompt,
          ...(daemonFollowUp ? { expectedTurnId: activeTurnId } : {}),
          ...(mentions.length > 0 ? { mentions } : {}),
          ...(preparedAttachments.length > 0 ? { attachments: preparedAttachments } : {}),
          ...(effectiveModelOverride.modelProvider
            ? { modelProvider: effectiveModelOverride.modelProvider }
            : {}),
          ...(effectiveModelOverride.modelId ? { modelId: effectiveModelOverride.modelId } : {}),
        };
        try {
          const ack = await sendCommand({
            sessionId: effectiveSessionId,
            ...(daemonFollowUp ? { clientCmdId: crypto.randomUUID() } : {}),
            ...(steer ? { steer: command } : { followUp: command }),
          });
          if (ack?.status === 'COMMAND_ACK_STATUS_REJECTED') {
            pushToast(`未发送，草稿已保留：${ack.message || '请求被拒绝'}`, 'warning');
            return 'failed';
          }
          if (daemonFollowUp && ack?.status !== 'COMMAND_ACK_STATUS_ACCEPTED' &&
              ack?.status !== 'COMMAND_ACK_STATUS_DUPLICATE') {
            pushToast('投递结果未知，草稿已保留，请核对队列后再操作', 'warning');
            return 'failed';
          }
          if (matchesDraft()) {
            setDraftWithSync('', submitSessionId);
            removeSentQuotes();
            clearSentExternalFiles();
          }
          if (!daemonFollowUp) return 'queued';
          pushToast('请求已受理，投递结果以会话事件为准');
          return 'queued';
        } catch (err) {
          if (isAuthRequiredError(err)) onAuthRequired?.(err);
          const detail = err instanceof Error ? err.message : String(err);
          pushToast(`投递结果未知，草稿已保留，请先核对会话：${detail}`, 'warning');
          return 'failed';
        }
      }

      // 4. 空闲态标准轮次提交分支（H04：仅当用户显式切换过模型时才附带模型覆盖字段）。
      try {
        // 带附件时保留完整快照直到回执，避免切走后失败丢正文或回滚覆盖新输入。
        if (!hasExternalFiles) setDraftWithSync('', submitSessionId);
        const ack = await sendCommand({
          sessionId: effectiveSessionId,
          submitTurn: {
            prompt: finalPrompt,
            mentions,
            ...(preparedAttachments.length > 0 ? { attachments: preparedAttachments } : {}),
            ...(confirmedModel ?? modelOverride),
            ...(isAnsweringIdleQuestion ? { isDecisionReply: true } : {}),
          },
        });
        if (ack?.status === 'COMMAND_ACK_STATUS_REJECTED') {
          throw new Error(ack.message || '发送消息失败');
        }
        if (hasExternalFiles && matchesDraft()) setDraftWithSync('', submitSessionId);
        removeSentQuotes();
        clearSentExternalFiles();
        return 'sent';
      } catch (err) {
        if (!hasExternalFiles) restoreDraftIfSameSession();
        if (isAuthRequiredError(err) && (!hasExternalFiles || matchesDraft())) {
          onAuthRequired?.(err);
        }
        pushToast(err instanceof Error ? err.message : '发送消息失败', 'error');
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
    selectedModelProvider,
    selectedModelId,
    includeModelOverrideInTurn,
    pendingModelSwitch,
    modelUnavailable,
    selectedHarnessOptions,
    selectedSkillNames,
    availableSkillNames,
    effectiveWorkspaceRoot,
    createSession,
    sendCommand,
    onAuthRequired,
    capabilitySummary.features.checkpointUndo,
    runningMode,
    steerSupported,
    activeTurnId,
    daemonFollowUp,
    sessionCaps,
    isTurnRunning,
    isLocalQueueMode,
    hasLocalQueue,
    onLocalQueueEnqueue,
    followUpSupported,
  ]);

  const plainTrimmed = markupToPlainPrompt(draftMarkup).trim();
  const canSendRunning =
    !isTurnRunning ||
    followUpSupported ||
    isLocalQueueMode ||
    plainTrimmed.startsWith('/');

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
