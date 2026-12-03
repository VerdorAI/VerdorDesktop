import * as React from 'react';
import type { HarnessKind } from '@shared/types/index';
import type { HarnessCapabilitySummary } from '@/entities/harness/capabilities';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import {
  buildPromptWithQuotes,
  extractMentionsFromPrompt,
  parseSlashCommandInput,
  type RunningSubmitMode,
} from './composerTriggers';

// ==============================
// 导出 Hook 契约与提交流程编排
// ==============================

/**
 * {@link useComposerSubmit} Hook 的入参配置。
 *
 * @internal
 */
export interface UseComposerSubmitOptions {
  /** 当前输入草稿全文。 */
  value: string;
  /** 更新输入草稿的受控状态写入函数（用于提交清空与失败时回滚正文）。 */
  setValue: React.Dispatch<React.SetStateAction<string>>;
  /** 当前生效的会话 ID；为 `null` / `undefined` 时进入草稿/新建会话模式。 */
  effectiveSessionId: string | null | undefined;
  /** 当前有效工作区根目录路径，新建会话时必填。 */
  effectiveWorkspaceRoot: string;
  /** 当前选定或绑定的 Harness 引擎类型。 */
  effectiveHarnessKind: HarnessKind;
  /** 当前对话轮次是否正在执行中，决定进入运行态 `Steer`/`FollowUp` 分支。 */
  isTurnRunning: boolean;
  /** 当前活跃 Harness 的能力评估汇总。 */
  capabilitySummary: HarnessCapabilitySummary;
  /** 关闭所有补全浮层的稳定回调。 */
  closePopovers: () => void;
  /** 可选自定义草稿提交处理器，存在时优先接管首条消息提交。 */
  onSubmitDraft?: (payload: {
    /** 已合并引用片段的最终提示词文本。 */
    prompt: string;
    /** 去重后的 `@mention` 路径列表。 */
    mentions: string[];
    /** 选定的 Harness 引擎类型。 */
    harnessKind: HarnessKind;
  }) => Promise<void> | void;
}

/**
 * {@link useComposerSubmit} Hook 的返回状态与操作句柄。
 *
 * @internal
 */
export interface UseComposerSubmitResult {
  /** 当前运行态投递模式（`'steer'` 或 `'follow_up'`）。 */
  readonly runningMode: RunningSubmitMode;
  /** 当前引擎能力评估是否允许 `Steer` 插队。 */
  readonly steerSupported: boolean;
  /** 当前引擎能力评估是否允许 `FollowUp` 排队。 */
  readonly followUpSupported: boolean;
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
  /** 统一提交处理入口：依次分发草稿建会、斜杠命令、运行态指令与标准轮次提交。 */
  readonly handleSubmit: () => Promise<void>;
}

/**
 * `[Renderer]` 管理输入栏提交路由、运行态 `Steer`/`FollowUp` 自动适配及轮次中断的自定义 Hook。
 *
 * @remarks
 * 依赖 `useSessionStore`、`useWorkspaceStore` 与 `useUiStore`（无需额外 React Context `Provider`）。
 * 具备以下行为与引用稳定性契约：
 * - 依据 `capabilitySummary` 自动切向唯一可用的运行态模式（防止单端能力不支持时发送按钮锁死）；
 * - `handleToggleRunningMode`、`handleInterrupt` 与 `handleSubmit` 均经 `useCallback` 稳定引用；
 * - 提交异常时自动回滚刚刚清空的草稿正文 `value` 并触发 `pushToast` 警告，确保用户输入不丢失。
 *
 * @param options - 提交流程配置选项，参见 {@link UseComposerSubmitOptions}
 * @returns 运行态模式状态、能力标志及稳定提交/中断动作回调
 * @internal
 */
export function useComposerSubmit({
  value,
  setValue,
  effectiveSessionId,
  effectiveWorkspaceRoot,
  effectiveHarnessKind,
  isTurnRunning,
  capabilitySummary,
  closePopovers,
  onSubmitDraft,
}: UseComposerSubmitOptions): UseComposerSubmitResult {
  const activeTurnId = useSessionStore((s) => s.view.activeTurnId);
  const sendingCommand = useSessionStore((s) => s.sendingCommand);
  const sendCommand = useSessionStore((s) => s.sendCommand);
  const createSession = useSessionStore((s) => s.createSession);

  const composerQuotes = useWorkspaceStore((s) => s.composerQuotes);
  const removeComposerQuote = useWorkspaceStore((s) => s.removeComposerQuote);
  const pushToast = useUiStore((s) => s.pushToast);

  const [runningMode, setRunningMode] = React.useState<RunningSubmitMode>('steer');
  const [interrupting, setInterrupting] = React.useState(false);

  const steerSupported = capabilitySummary.features.steer.supported;
  const followUpSupported = capabilitySummary.features.followUp.supported;

  // 若当前引擎仅支持 Steer 或 FollowUp 其中之一，自动回退选中可用项。
  React.useEffect(() => {
    if (runningMode === 'steer' && !steerSupported && followUpSupported) {
      setRunningMode('follow_up');
    } else if (runningMode === 'follow_up' && !followUpSupported && steerSupported) {
      setRunningMode('steer');
    }
  }, [runningMode, steerSupported, followUpSupported]);

  const handleToggleRunningMode = React.useCallback(() => {
    if (runningMode === 'steer') {
      if (followUpSupported) {
        setRunningMode('follow_up');
      } else if (capabilitySummary.features.followUp.reason) {
        pushToast(capabilitySummary.features.followUp.reason, 'warning');
      }
    } else {
      if (steerSupported) {
        setRunningMode('steer');
      } else if (capabilitySummary.features.steer.reason) {
        pushToast(capabilitySummary.features.steer.reason, 'warning');
      }
    }
  }, [
    runningMode,
    followUpSupported,
    steerSupported,
    capabilitySummary.features.followUp.reason,
    capabilitySummary.features.steer.reason,
    pushToast,
  ]);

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

  const handleSubmit = React.useCallback(async () => {
    const trimmed = value.trim();
    if (!trimmed || sendingCommand) return;

    closePopovers();

    const { finalPrompt, mergeMentions } = buildPromptWithQuotes(trimmed, composerQuotes);
    const removeSentQuotes = () => composerQuotes.forEach(({ id }) => removeComposerQuote(id));

    // 1. 草稿 / 欢迎态提交分支：尚无绑定会话时创建新会话或委托 onSubmitDraft 处理。
    if (!effectiveSessionId) {
      const mentions = mergeMentions(extractMentionsFromPrompt(trimmed));
      if (onSubmitDraft) {
        setValue('');
        await onSubmitDraft({
          prompt: finalPrompt,
          mentions,
          harnessKind: effectiveHarnessKind,
        });
        removeSentQuotes();
        return;
      }

      const projectState = useProjectStore.getState();
      const legacyDaemonMode = projectState.isNodeUnsupported();

      if (legacyDaemonMode && !effectiveWorkspaceRoot) {
        pushToast('当前守护进程需先选择一个项目工作区，再开始新对话', 'warning');
        return;
      }

      try {
        setValue('');
        const created = await createSession({
          workspaceRoot: legacyDaemonMode ? effectiveWorkspaceRoot : '',
          ...(legacyDaemonMode ? {} : { repoIds: [...projectState.draftRepoIds] }),
          harnessKind: effectiveHarnessKind,
          title: trimmed.slice(0, 48),
        });
        await sendCommand({
          sessionId: created.sessionId,
          submitTurn: { prompt: finalPrompt, mentions },
        });
        if (!legacyDaemonMode) {
          projectState.setDraftRepoIds([]);
        }
        removeSentQuotes();
      } catch (err) {
        setValue(trimmed);
        pushToast(err instanceof Error ? err.message : '创建会话失败', 'error');
      }
      return;
    }

    // 2. 斜杠命令路由分支：执行前按能力位图核查检查点类命令权限。
    const parsedSlash = parseSlashCommandInput(trimmed);
    if (parsedSlash) {
      if (
        (parsedSlash.name === 'undo' || parsedSlash.name === 'redo') &&
        !capabilitySummary.features.checkpointUndo.supported
      ) {
        pushToast(
          capabilitySummary.features.checkpointUndo.reason ||
            '当前 Harness 不支持检查点回滚',
          'warning',
        );
        return;
      }
      try {
        setValue('');
        await sendCommand({
          sessionId: effectiveSessionId,
          slashCommand: {
            name: parsedSlash.name,
            args: parsedSlash.args,
            rawInput: trimmed,
          },
        });
      } catch (err) {
        setValue(trimmed);
        pushToast(err instanceof Error ? err.message : '执行斜杠命令失败', 'error');
      }
      return;
    }

    // 3. 轮次运行态投递分支：按当前模式发送受能力门控的 Steer 插队或 FollowUp 追问指令。
    if (isTurnRunning) {
      if (runningMode === 'steer') {
        if (!steerSupported) {
          pushToast(
            capabilitySummary.features.steer.reason ||
              '当前 Harness 不支持运行中 Steer 插队',
            'warning',
          );
          return;
        }
        try {
          setValue('');
          await sendCommand({
            sessionId: effectiveSessionId,
            steer: { text: finalPrompt },
          });
          removeSentQuotes();
        } catch (err) {
          setValue(trimmed);
          pushToast(err instanceof Error ? err.message : '发送 Steer 指令失败', 'error');
        }
        return;
      }

      if (!followUpSupported) {
        pushToast(
          capabilitySummary.features.followUp.reason ||
            '当前 Harness 不支持 FollowUp 排队',
          'warning',
        );
        return;
      }
      try {
        setValue('');
        await sendCommand({
          sessionId: effectiveSessionId,
          followUp: { text: finalPrompt },
        });
        removeSentQuotes();
      } catch (err) {
        setValue(trimmed);
        pushToast(err instanceof Error ? err.message : '发送 FollowUp 消息失败', 'error');
      }
      return;
    }

    // 4. 空闲态标准轮次提交分支。
    const mentions = mergeMentions(extractMentionsFromPrompt(trimmed));
    try {
      setValue('');
      await sendCommand({
        sessionId: effectiveSessionId,
        submitTurn: {
          prompt: finalPrompt,
          mentions,
        },
      });
      removeSentQuotes();
    } catch (err) {
      setValue(trimmed);
      pushToast(err instanceof Error ? err.message : '发送消息失败', 'error');
    }
  }, [
    value,
    setValue,
    composerQuotes,
    removeComposerQuote,
    sendingCommand,
    closePopovers,
    effectiveSessionId,
    effectiveWorkspaceRoot,
    effectiveHarnessKind,
    onSubmitDraft,
    createSession,
    sendCommand,
    isTurnRunning,
    runningMode,
    steerSupported,
    followUpSupported,
    capabilitySummary.features.checkpointUndo,
    capabilitySummary.features.steer,
    capabilitySummary.features.followUp,
    pushToast,
  ]);

  const canSendRunning =
    !isTurnRunning ||
    (runningMode === 'steer' ? steerSupported : followUpSupported) ||
    value.trim().startsWith('/');

  return {
    runningMode,
    steerSupported,
    followUpSupported,
    canSendRunning,
    interrupting,
    sendingCommand,
    handleToggleRunningMode,
    handleInterrupt,
    handleSubmit,
  };
}
