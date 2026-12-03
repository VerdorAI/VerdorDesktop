import * as React from 'react';
import type {
  HarnessInfo__Output,
  HarnessKind,
  MentionCandidate__Output,
} from '@shared/types/index';
import { PromptInput, PromptInputTextarea } from '@/components/ui/prompt-input';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import {
  resolveActiveMountForSession,
  resolveSessionFocusWorkspaceRoot,
  resolveSessionMounts,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { ComposerAttachments } from './ComposerAttachments';
import { ComposerToolbar } from './ComposerToolbar';
import { detectTrigger, type RunningSubmitMode } from './composerTriggers';
import { MentionPopover, type MentionPopoverHandle } from './MentionPopover';
import {
  SlashCommandPopover,
  type SlashCommandEntry,
  type SlashCommandPopoverHandle,
} from './SlashCommandPopover';
import { useComposerSubmit } from './useComposerSubmit';

// ==============================
// 导出属性契约与主输入栏组件
// ==============================

export type { RunningSubmitMode };

/**
 * {@link ComposerBar} 组件的输入属性。
 */
export interface ComposerBarProps {
  /**
   * 显式指定目标会话 ID（受控覆盖）。
   * 未传入（`undefined`）时默认读取 `useSessionStore` 的 `activeSessionId`；传入 `null` 表示处于草稿/欢迎页状态。
   */
  sessionId?: string | null;
  /**
   * 显式覆盖 `@mention` 文件补全使用的工作区根目录路径。
   * 未传入时按「当前会话 `effectiveCwd` → `workspaceRoot` → `useWorkspaceStore.workspaceRoot` → `draftWorkspaceRoot`」顺序回退。
   */
  workspaceRoot?: string;
  /**
   * 草稿模式下受控预选的 Harness 引擎类型；未传入时由组件内部默认选用 `'HARNESS_KIND_BAMBOO'`。
   */
  selectedHarnessKind?: HarnessKind;
  /** 用户在草稿模式下从底部面板切换 Harness 引擎时触发的回调。 */
  onHarnessChange?: (kind: HarnessKind) => void;
  /**
   * 自定义草稿提交处理器（例如欢迎空态页拦截首条消息以创建新会话并立即下发指令）。
   * 传入本回调时将解除未连接状态对输入栏的强制禁用。
   */
  onSubmitDraft?: (payload: {
    /** 已合并顶部附着引用的最终提示词文本。 */
    prompt: string;
    /** 从提示词正文与附着引用中提取去重后的文件路径列表。 */
    mentions: string[];
    /** 提交时当前生效的 Harness 引擎类型。 */
    harnessKind: HarnessKind;
  }) => Promise<void> | void;
  /** 自定义空输入提示占位文本；未提供时依据运行状态与 `Steer`/`FollowUp` 支持情况动态生成。 */
  placeholder?: string;
  /**
   * 是否在挂载时自动聚焦内部 `<textarea>` 输入框。
   *
   * @defaultValue false
   */
  autoFocus?: boolean;
  /** 附加到最外层浮动输入容器的自定义样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 幽篁桌面端底置浮动 PromptInput 输入栏组件。
 *
 * @remarks
 * 集成工作区文件 `@mention` 补全（{@link MentionPopover}）、受 Harness 能力矩阵门控的
 * `/slash` 命令面板（{@link SlashCommandPopover}）、顶部引用芯片栏（{@link ComposerAttachments}）、
 * 以及运行态 `Steer` / `FollowUp` 提交切换与中断控制（由 {@link useComposerSubmit} 编排）。
 *
 * ## 交互与键盘焦点契约
 *
 * - 内部通过 {@link PromptInput} 的受控 `value` / `onValueChange` 驱动文本更新，并结合光标位置
 *   实时判定 `@` / `/` 触发上下文；
 * - 按键优先交由打开状态的 {@link MentionPopover} 或 {@link SlashCommandPopover} 命令式 Ref
 *   （`handleKeyDown`）消费 `ArrowUp` / `ArrowDown` / `Enter` / `Tab` / `Escape`，避免文本域
 *   丢失焦点或误提交；当文本为空且轮次运行中按下 `Escape` 时直接触发中断请求；
 * - 所有异步提交失败时会自动回滚已清空的草稿正文并通过全局 Toast 提示错误原因。
 *
 * @param props - 组件属性，参见 {@link ComposerBarProps}
 * @returns 输入栏根容器节点
 */
export function ComposerBar({
  sessionId: propSessionId,
  workspaceRoot: propWorkspaceRoot,
  selectedHarnessKind: propSelectedHarnessKind,
  onHarnessChange,
  onSubmitDraft,
  placeholder,
  autoFocus = false,
  className,
}: ComposerBarProps) {
  const storeActiveSessionId = useSessionStore((s) => s.activeSessionId);
  const draftWorkspaceRoot = useSessionStore((s) => s.draftWorkspaceRoot);
  const sessionSummary = useSessionStore((s) => s.view.session);
  const sessionCaps = useSessionStore((s) => s.view.capabilities);
  const turnStatus = useSessionStore((s) => s.view.turnStatus);
  const activeTurnStatus = useSessionStore((s) => s.activeTurn?.status ?? null);

  const harnesses = useConnectionStore((s) => s.connection.harnesses);
  const connectionStatus = useConnectionStore((s) => s.connection.status);

  const storeWorkspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const slashCommands = useWorkspaceStore((s) => s.slashCommands);
  const loadSlashCommands = useWorkspaceStore((s) => s.loadSlashCommands);
  const composerQuotes = useWorkspaceStore((s) => s.composerQuotes);
  const removeComposerQuote = useWorkspaceStore((s) => s.removeComposerQuote);

  const projectsById = useProjectStore((s) => s.projectsById);
  const activeMountIdBySession = useProjectStore((s) => s.activeMountIdBySession);

  const effectiveSessionId = propSessionId !== undefined ? propSessionId : storeActiveSessionId;
  const sessionMounts = React.useMemo(
    () => resolveSessionMounts(sessionSummary, projectsById),
    [projectsById, sessionSummary],
  );
  const activeSessionMount = React.useMemo(
    () => resolveActiveMountForSession(sessionSummary, projectsById, activeMountIdBySession),
    [activeMountIdBySession, projectsById, sessionSummary],
  );
  const sessionFocusRoot = sessionSummary
    ? resolveSessionFocusWorkspaceRoot(sessionSummary, projectsById, activeMountIdBySession)
    : '';
  const effectiveWorkspaceRoot =
    propWorkspaceRoot ||
    (sessionSummary ? sessionFocusRoot : storeWorkspaceRoot || draftWorkspaceRoot || '');

  const isTurnRunning =
    Boolean(effectiveSessionId) &&
    (turnStatus === 'TURN_STATUS_RUNNING' || activeTurnStatus === 'running');

  const [value, setValue] = React.useState('');
  const [caretPos, setCaretPos] = React.useState(0);
  const [triggerDismissed, setTriggerDismissed] = React.useState(false);
  const [manualPopover, setManualPopover] = React.useState<'mention' | 'slash' | null>(null);
  const [localHarnessKind, setLocalHarnessKind] = React.useState<HarnessKind>(
    propSelectedHarnessKind ?? 'HARNESS_KIND_BAMBOO',
  );

  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const mentionPopoverRef = React.useRef<MentionPopoverHandle | null>(null);
  const slashPopoverRef = React.useRef<SlashCommandPopoverHandle | null>(null);

  React.useEffect(() => {
    if (propSelectedHarnessKind) {
      setLocalHarnessKind(propSelectedHarnessKind);
    }
  }, [propSelectedHarnessKind]);

  // 活跃会话切换时拉取当前会话/节点可用的斜杠命令清单。
  React.useEffect(() => {
    if (!effectiveSessionId) return;
    void loadSlashCommands(effectiveSessionId);
  }, [effectiveSessionId, loadSlashCommands]);

  const effectiveHarnessKind: HarnessKind =
    (sessionSummary?.harnessKind as HarnessKind | undefined) ??
    propSelectedHarnessKind ??
    localHarnessKind;

  const activeHarnessInfo: HarnessInfo__Output | null = React.useMemo(() => {
    if (harnesses.length === 0) return null;
    return (
      harnesses.find((h) => h.kind === effectiveHarnessKind) ??
      harnesses.find((h) => h.available) ??
      harnesses[0] ??
      null
    );
  }, [harnesses, effectiveHarnessKind]);

  const capabilitySummary = React.useMemo(
    () => evaluateHarnessCapabilities(activeHarnessInfo, sessionCaps),
    [activeHarnessInfo, sessionCaps],
  );

  const detectedTrigger = React.useMemo(
    () => (triggerDismissed ? null : detectTrigger(value, caretPos)),
    [value, caretPos, triggerDismissed],
  );

  const mentionOpen =
    detectedTrigger?.kind === 'mention' || manualPopover === 'mention';
  const slashOpen =
    !mentionOpen && (detectedTrigger?.kind === 'slash' || manualPopover === 'slash');

  const mentionQuery = detectedTrigger?.kind === 'mention' ? detectedTrigger.query : '';
  const slashQuery = detectedTrigger?.kind === 'slash' ? detectedTrigger.query : '';

  const closePopovers = React.useCallback(() => {
    setTriggerDismissed(true);
    setManualPopover(null);
  }, []);

  const {
    runningMode,
    steerSupported,
    followUpSupported,
    canSendRunning,
    interrupting,
    sendingCommand,
    handleToggleRunningMode,
    handleInterrupt,
    handleSubmit,
  } = useComposerSubmit({
    value,
    setValue,
    effectiveSessionId,
    effectiveWorkspaceRoot,
    effectiveHarnessKind,
    isTurnRunning,
    capabilitySummary,
    closePopovers,
    onSubmitDraft,
  });

  const focusAndPlaceCaret = React.useCallback((nextPos: number) => {
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextPos, nextPos);
      setCaretPos(nextPos);
    });
  }, []);

  const handleSelectMention = React.useCallback(
    (candidate: MentionCandidate__Output) => {
      const normalizedPath = candidate.path.replace(/\\/g, '/').replace(/^\/+/, '');
      const mentionPath =
        sessionMounts.length >= 2 &&
        activeSessionMount?.mountAlias &&
        !normalizedPath.startsWith(`${activeSessionMount.mountAlias}/`)
          ? `${activeSessionMount.mountAlias}/${normalizedPath}`
          : candidate.path;
      const insertToken = `@${mentionPath} `;
      let nextValue: string;
      let nextCaret: number;

      if (detectedTrigger?.kind === 'mention') {
        nextValue =
          value.slice(0, detectedTrigger.start) +
          insertToken +
          value.slice(detectedTrigger.end);
        nextCaret = detectedTrigger.start + insertToken.length;
      } else {
        const prefix = value.slice(0, caretPos);
        const suffix = value.slice(caretPos);
        const needsSpace = prefix.length > 0 && !/\s$/.test(prefix);
        const token = (needsSpace ? ' ' : '') + insertToken;
        nextValue = prefix + token + suffix;
        nextCaret = prefix.length + token.length;
      }

      setValue(nextValue);
      closePopovers();
      focusAndPlaceCaret(nextCaret);
    },
    [
      activeSessionMount?.mountAlias,
      caretPos,
      closePopovers,
      detectedTrigger,
      focusAndPlaceCaret,
      sessionMounts.length,
      value,
    ],
  );

  const handleSelectSlash = React.useCallback(
    (command: SlashCommandEntry) => {
      if (!command.available) return;
      const token = `/${command.name} `;
      setValue(token);
      closePopovers();
      focusAndPlaceCaret(token.length);
    },
    [closePopovers, focusAndPlaceCaret],
  );

  const handleTriggerButton = React.useCallback(
    (kind: 'mention' | 'slash') => {
      const el = textareaRef.current;
      if (kind === 'mention') {
        if (mentionOpen) {
          closePopovers();
          return;
        }
        const pos = el?.selectionStart ?? value.length;
        const prefix = value.slice(0, pos);
        const suffix = value.slice(pos);
        const needsSpace = prefix.length > 0 && !/\s$/.test(prefix);
        const inserted = needsSpace ? ' @' : '@';
        const nextVal = prefix + inserted + suffix;
        setValue(nextVal);
        setTriggerDismissed(false);
        setManualPopover('mention');
        focusAndPlaceCaret(prefix.length + inserted.length);
      } else {
        if (slashOpen) {
          closePopovers();
          return;
        }
        if (!value.trim()) {
          setValue('/');
          setTriggerDismissed(false);
          setManualPopover('slash');
          focusAndPlaceCaret(1);
        } else {
          setTriggerDismissed(false);
          setManualPopover('slash');
          el?.focus();
        }
      }
    },
    [mentionOpen, slashOpen, value, closePopovers, focusAndPlaceCaret],
  );

  const handleTextareaKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (mentionOpen && mentionPopoverRef.current?.handleKeyDown(event)) {
        return;
      }
      if (slashOpen && slashPopoverRef.current?.handleKeyDown(event)) {
        return;
      }
      if (event.key === 'Escape' && isTurnRunning && !value.trim()) {
        event.preventDefault();
        void handleInterrupt();
      }
    },
    [mentionOpen, slashOpen, isTurnRunning, value, handleInterrupt],
  );

  const handleSelectHarness = React.useCallback(
    (nextKind: HarnessKind) => {
      setLocalHarnessKind(nextKind);
      onHarnessChange?.(nextKind);
    },
    [onHarnessChange],
  );

  const isDisconnected = connectionStatus !== 'connected' && !onSubmitDraft;
  const submitDisabled =
    !value.trim() || sendingCommand || isDisconnected || !canSendRunning;

  const computedPlaceholder =
    placeholder ??
    (isTurnRunning
      ? runningMode === 'steer'
        ? steerSupported
          ? '输入 Steer 纠偏指令实时插队，或按 Esc 中断当前轮次…'
          : '当前 Harness 不支持运行中插队，请等待完成或点击右侧停止按钮…'
        : followUpSupported
          ? '输入 FollowUp 追问内容，将在本轮结束后自动接续…'
          : '当前 Harness 不支持追问排队，请等待本轮完成…'
      : '回复幽篁，输入 @ 引用文件或 / 调用命令…');

  const canSwitchHarness = !effectiveSessionId && harnesses.length > 0;

  return (
    <div
      data-slot="composer-bar"
      className={cn(
        'composer-fade-mask relative z-[var(--z-local-float)] shrink-0 px-6 pb-5 pt-2',
        className,
      )}
    >
      <div className="relative mx-auto w-full max-w-[740px]">
        <MentionPopover
          ref={mentionPopoverRef}
          open={mentionOpen}
          workspaceRoot={effectiveWorkspaceRoot}
          mountAlias={sessionMounts.length >= 2 ? activeSessionMount?.mountAlias : undefined}
          query={mentionQuery}
          onSelect={handleSelectMention}
          onClose={closePopovers}
        />

        <SlashCommandPopover
          ref={slashPopoverRef}
          open={slashOpen}
          query={slashQuery}
          commands={slashCommands}
          harness={activeHarnessInfo}
          capabilities={sessionCaps}
          onSelect={handleSelectSlash}
          onClose={closePopovers}
        />

        <PromptInput
          value={value}
          onValueChange={(next) => {
            setValue(next);
            setTriggerDismissed(false);
            setManualPopover(null);
          }}
          isLoading={sendingCommand}
          disabled={isDisconnected}
          onSubmit={() => void handleSubmit()}
          className="shadow-[var(--shadow-float-composer)]"
        >
          <ComposerAttachments quotes={composerQuotes} onRemoveQuote={removeComposerQuote} />

          <PromptInputTextarea
            ref={textareaRef}
            autoFocus={autoFocus}
            rows={2}
            placeholder={computedPlaceholder}
            onKeyDown={handleTextareaKeyDown}
            onChange={(e) => {
              setCaretPos(e.target.selectionStart ?? e.target.value.length);
            }}
            onClick={(e) => {
              setCaretPos(e.currentTarget.selectionStart ?? value.length);
            }}
            onKeyUp={(e) => {
              if (
                e.key === 'ArrowLeft' ||
                e.key === 'ArrowRight' ||
                e.key === 'Home' ||
                e.key === 'End'
              ) {
                setCaretPos(e.currentTarget.selectionStart ?? value.length);
              }
            }}
          />

          <ComposerToolbar
            isDisconnected={isDisconnected}
            mentionOpen={mentionOpen}
            slashOpen={slashOpen}
            isTurnRunning={isTurnRunning}
            runningMode={runningMode}
            canSendRunning={canSendRunning}
            capabilitySummary={capabilitySummary}
            onTriggerButton={handleTriggerButton}
            onToggleRunningMode={handleToggleRunningMode}
            canSwitchHarness={canSwitchHarness}
            harnesses={harnesses}
            effectiveHarnessKind={effectiveHarnessKind}
            onSelectHarness={handleSelectHarness}
            interrupting={interrupting}
            onInterrupt={() => void handleInterrupt()}
            submitDisabled={submitDisabled}
            onSubmit={() => void handleSubmit()}
          />
        </PromptInput>
      </div>
    </div>
  );
}
