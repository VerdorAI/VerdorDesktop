import * as React from 'react';
import {
  AlertTriangle,
  ArrowUp,
  AtSign,
  Check,
  ChevronDown,
  CornerDownRight,
  FileCode2,
  Slash,
  Square,
  X,
  Zap,
} from 'lucide-react';
import type {
  HarnessInfo__Output,
  HarnessKind,
  MentionCandidate__Output,
} from '@shared/types/index';
import { HarnessBrandIcon, type HarnessIconKind } from '@/components/icons/index';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  PromptInput,
  PromptInputAction,
  PromptInputActions,
  PromptInputTextarea,
} from '@/components/ui/prompt-input';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { MentionPopover, type MentionPopoverHandle } from './MentionPopover';
import {
  SlashCommandPopover,
  type SlashCommandEntry,
  type SlashCommandPopoverHandle,
} from './SlashCommandPopover';

export type RunningSubmitMode = 'steer' | 'follow_up';

export interface ComposerBarProps {
  /** Override active sessionId; defaults to `useSessionStore((s) => s.activeSessionId)`. */
  sessionId?: string | null;
  /** Override workspaceRoot for `@mention` completion. */
  workspaceRoot?: string;
  /** Selected harness kind when starting a brand-new draft session. */
  selectedHarnessKind?: HarnessKind;
  /** Called when the user switches harness (mainly in draft/welcome mode). */
  onHarnessChange?: (kind: HarnessKind) => void;
  /**
   * Optional custom submit handler (e.g. from Welcome empty state to create a new session
   * and immediately send the first prompt).
   */
  onSubmitDraft?: (payload: {
    prompt: string;
    mentions: string[];
    harnessKind: HarnessKind;
  }) => Promise<void> | void;
  placeholder?: string;
  autoFocus?: boolean;
  className?: string;
}

type ActiveTrigger =
  | { kind: 'mention'; start: number; end: number; query: string }
  | { kind: 'slash'; start: number; end: number; query: string }
  | null;

function detectTrigger(text: string, caret: number): ActiveTrigger {
  const before = text.slice(0, caret);

  // Leading slash command (must be at line start and no whitespace before caret).
  const slashMatch = before.match(/^\/([^\s/]*)$/);
  if (slashMatch) {
    return {
      kind: 'slash',
      start: 0,
      end: caret,
      query: slashMatch[1] ?? '',
    };
  }

  // `@mention` preceded by start-of-string or whitespace.
  const mentionMatch = before.match(/(?:^|\s)@([^\s@]*)$/);
  if (mentionMatch) {
    const query = mentionMatch[1] ?? '';
    const start = caret - query.length - 1;
    return {
      kind: 'mention',
      start,
      end: caret,
      query,
    };
  }

  return null;
}

function extractMentionsFromPrompt(text: string): string[] {
  const found = new Set<string>();
  const regex = /(?:^|\s)@([^\s@]+)/g;
  let match: RegExpExecArray | null = regex.exec(text);
  while (match) {
    const candidate = match[1]?.trim();
    if (candidate) {
      found.add(candidate);
    }
    match = regex.exec(text);
  }
  return Array.from(found);
}

function toHarnessIconKind(kind: HarnessKind | string | undefined): HarnessIconKind {
  if (typeof kind === 'string') return kind;
  switch (kind) {
    case 1:
      return 'HARNESS_KIND_BAMBOO';
    case 2:
      return 'HARNESS_KIND_CLAUDE_CODE';
    case 3:
      return 'HARNESS_KIND_CODEX';
    case 4:
      return 'HARNESS_KIND_PI';
    case 5:
      return 'HARNESS_KIND_ACP';
    case 6:
      return 'HARNESS_KIND_ANTIGRAVITY';
    default:
      return 'HARNESS_KIND_UNSPECIFIED';
  }
}

function parseSlashCommandInput(raw: string): { name: string; args: string[] } | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return null;
  const body = trimmed.slice(1).trim();
  if (!body) return null;
  const parts = body.split(/\s+/);
  const name = parts[0] ?? '';
  if (!name) return null;
  return { name, args: parts.slice(1) };
}

/**
 * Rounded Claude-inspired PromptInput composer bar (`design/0006` & v1 prototype L680–720).
 * Supports `@mention` file completion, `/slash` command completion with honest capability
 * gating, live `Steer` / `FollowUp` mode switching, Harness indicator/selector, and Interrupt.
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
  const activeTurnId = useSessionStore((s) => s.view.activeTurnId);
  const turnStatus = useSessionStore((s) => s.view.turnStatus);
  const activeTurnStatus = useSessionStore((s) => s.activeTurn?.status ?? null);
  const sendingCommand = useSessionStore((s) => s.sendingCommand);
  const sendCommand = useSessionStore((s) => s.sendCommand);
  const createSession = useSessionStore((s) => s.createSession);

  const harnesses = useConnectionStore((s) => s.connection.harnesses);
  const connectionStatus = useConnectionStore((s) => s.connection.status);

  const storeWorkspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const slashCommands = useWorkspaceStore((s) => s.slashCommands);
  const loadSlashCommands = useWorkspaceStore((s) => s.loadSlashCommands);
  const composerQuotes = useWorkspaceStore((s) => s.composerQuotes);
  const removeComposerQuote = useWorkspaceStore((s) => s.removeComposerQuote);
  const clearComposerQuotes = useWorkspaceStore((s) => s.clearComposerQuotes);

  const pushToast = useUiStore((s) => s.pushToast);

  const effectiveSessionId = propSessionId !== undefined ? propSessionId : storeActiveSessionId;
  const effectiveWorkspaceRoot =
    propWorkspaceRoot ||
    sessionSummary?.effectiveCwd ||
    sessionSummary?.workspaceRoot ||
    storeWorkspaceRoot ||
    draftWorkspaceRoot ||
    '';

  const isTurnRunning =
    Boolean(effectiveSessionId) &&
    (turnStatus === 'TURN_STATUS_RUNNING' || activeTurnStatus === 'running');

  const [value, setValue] = React.useState('');
  const [caretPos, setCaretPos] = React.useState(0);
  const [triggerDismissed, setTriggerDismissed] = React.useState(false);
  const [manualPopover, setManualPopover] = React.useState<'mention' | 'slash' | null>(null);
  const [runningMode, setRunningMode] = React.useState<RunningSubmitMode>('steer');
  const [harnessMenuOpen, setHarnessMenuOpen] = React.useState(false);
  const [localHarnessKind, setLocalHarnessKind] = React.useState<HarnessKind>(
    propSelectedHarnessKind ?? 'HARNESS_KIND_BAMBOO',
  );
  const [interrupting, setInterrupting] = React.useState(false);

  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const mentionPopoverRef = React.useRef<MentionPopoverHandle | null>(null);
  const slashPopoverRef = React.useRef<SlashCommandPopoverHandle | null>(null);

  React.useEffect(() => {
    if (propSelectedHarnessKind) {
      setLocalHarnessKind(propSelectedHarnessKind);
    }
  }, [propSelectedHarnessKind]);

  // Load slash commands when active session changes.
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

  const steerSupported = capabilitySummary.features.steer.supported;
  const followUpSupported = capabilitySummary.features.followUp.supported;

  // Automatically pick the available running mode if only one of Steer / FollowUp is supported.
  React.useEffect(() => {
    if (runningMode === 'steer' && !steerSupported && followUpSupported) {
      setRunningMode('follow_up');
    } else if (runningMode === 'follow_up' && !followUpSupported && steerSupported) {
      setRunningMode('steer');
    }
  }, [runningMode, steerSupported, followUpSupported]);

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
      const insertToken = `@${candidate.path} `;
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
    [value, caretPos, detectedTrigger, closePopovers, focusAndPlaceCaret],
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

    const activeQuotes = composerQuotes;
    const quotePrefix =
      activeQuotes.length > 0
        ? `${activeQuotes
            .map((q) => {
              const loc =
                q.startLine !== undefined
                  ? `${q.filePath}:L${q.startLine}${q.endLine && q.endLine !== q.startLine ? `-${q.endLine}` : ''}`
                  : q.filePath;
              return q.snippet ? `> [${loc}]\n\`\`\`\n${q.snippet}\n\`\`\`` : `@${loc}`;
            })
            .join('\n')}\n\n`
        : '';
    const finalPrompt = `${quotePrefix}${trimmed}`;
    const mergeMentions = (base: string[]): string[] => {
      const merged = new Set(base);
      for (const q of activeQuotes) {
        if (q.filePath) merged.add(q.filePath);
      }
      return Array.from(merged);
    };

    // 1. Draft / Welcome mode (no active session yet)
    if (!effectiveSessionId) {
      const mentions = mergeMentions(extractMentionsFromPrompt(trimmed));
      if (onSubmitDraft) {
        setValue('');
        clearComposerQuotes();
        await onSubmitDraft({
          prompt: finalPrompt,
          mentions,
          harnessKind: effectiveHarnessKind,
        });
        return;
      }

      if (!effectiveWorkspaceRoot) {
        pushToast('请先选择一个项目工作区，再开始新对话', 'warning');
        return;
      }

      try {
        setValue('');
        clearComposerQuotes();
        const created = await createSession({
          workspaceRoot: effectiveWorkspaceRoot,
          harnessKind: effectiveHarnessKind,
          title: trimmed.slice(0, 48),
        });
        await sendCommand({
          sessionId: created.sessionId,
          submitTurn: { prompt: finalPrompt, mentions },
        });
      } catch (err) {
        setValue(trimmed);
        pushToast(err instanceof Error ? err.message : '创建会话失败', 'error');
      }
      return;
    }

    // 2. Slash command routing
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

    // 3. Running turn: Steer or FollowUp (capability-gated)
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
            steer: { text: trimmed },
          });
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
          followUp: { text: trimmed },
        });
      } catch (err) {
        setValue(trimmed);
        pushToast(err instanceof Error ? err.message : '发送 FollowUp 消息失败', 'error');
      }
      return;
    }

    // 4. Standard idle turn submission
    const mentions = mergeMentions(extractMentionsFromPrompt(trimmed));
    try {
      setValue('');
      clearComposerQuotes();
      await sendCommand({
        sessionId: effectiveSessionId,
        submitTurn: {
          prompt: finalPrompt,
          mentions,
        },
      });
    } catch (err) {
      setValue(trimmed);
      pushToast(err instanceof Error ? err.message : '发送消息失败', 'error');
    }
  }, [
    value,
    composerQuotes,
    clearComposerQuotes,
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

  const canSendRunning =
    !isTurnRunning ||
    (runningMode === 'steer' ? steerSupported : followUpSupported) ||
    value.trim().startsWith('/');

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
          {composerQuotes.length > 0 ? (
            <div
              data-slot="composer-quote-bar"
              className="flex flex-wrap items-center gap-1.5 border-b border-border/70 px-3 pt-2.5 pb-2"
            >
              {composerQuotes.map((quote) => (
                <span
                  key={quote.id}
                  data-slot="composer-quote-chip"
                  title={quote.filePath}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-secondary/75 px-2 py-0.5 font-mono text-[11.5px] text-foreground"
                >
                  {quote.kind === 'code' ? (
                    <FileCode2 className="size-3 shrink-0 text-primary" strokeWidth={1.75} />
                  ) : (
                    <AtSign className="size-3 shrink-0 text-primary" strokeWidth={1.75} />
                  )}
                  <span className="max-w-[220px] truncate">{quote.label}</span>
                  <button
                    type="button"
                    onClick={() => removeComposerQuote(quote.id)}
                    aria-label={`移除引用 ${quote.label}`}
                    title="移除引用"
                    className="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    <X className="size-3" strokeWidth={1.75} />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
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

          <PromptInputActions>
            {/* Left controls: @mention, /slash, and running Steer/FollowUp toggle */}
            <div className="flex min-w-0 items-center gap-1">
              <PromptInputAction tooltip="引用工作区文件 (@)">
                <button
                  type="button"
                  onClick={() => handleTriggerButton('mention')}
                  disabled={isDisconnected}
                  aria-label="引用文件"
                  className={cn(
                    'flex size-8 items-center justify-center rounded-lg text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45',
                    mentionOpen && 'bg-accent text-foreground',
                  )}
                >
                  <AtSign className="size-4" strokeWidth={1.75} />
                </button>
              </PromptInputAction>

              <PromptInputAction tooltip="Slash 命令 (/)">
                <button
                  type="button"
                  onClick={() => handleTriggerButton('slash')}
                  disabled={isDisconnected}
                  aria-label="Slash 命令"
                  className={cn(
                    'flex size-8 items-center justify-center rounded-lg text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45',
                    slashOpen && 'bg-accent text-foreground',
                  )}
                >
                  <Slash className="size-3.5" strokeWidth={1.75} />
                </button>
              </PromptInputAction>

              {isTurnRunning ? (
                <PromptInputAction
                  tooltip={
                    runningMode === 'steer'
                      ? capabilitySummary.features.steer.reason ??
                        '点击切换为 FollowUp 追问排队'
                      : capabilitySummary.features.followUp.reason ??
                        '点击切换为 Steer 实时插队'
                  }
                >
                  <button
                    type="button"
                    onClick={handleToggleRunningMode}
                    data-slot="composer-steer-toggle"
                    className={cn(
                      'ml-1 inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] tx-fast cursor-pointer',
                      canSendRunning
                        ? 'bg-secondary/80 text-foreground hover:bg-accent'
                        : 'bg-muted/60 text-muted-foreground opacity-65',
                    )}
                  >
                    {runningMode === 'steer' ? (
                      <>
                        <Zap className="size-3 text-primary" strokeWidth={1.75} />
                        <span>Steer 插队</span>
                      </>
                    ) : (
                      <>
                        <CornerDownRight className="size-3 text-primary" strokeWidth={1.75} />
                        <span>FollowUp 排队</span>
                      </>
                    )}
                    {!canSendRunning ? (
                      <span className="text-[11px] text-amber">不支持</span>
                    ) : null}
                  </button>
                </PromptInputAction>
              ) : null}
            </div>

            {/* Right controls: Harness badge/selector, Interrupt button, Primary Send button */}
            <div className="flex shrink-0 items-center gap-2">
              <Popover open={harnessMenuOpen} onOpenChange={setHarnessMenuOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    data-slot="composer-harness-trigger"
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                    title={
                      capabilitySummary.degradedNotices.length > 0
                        ? `存在 ${capabilitySummary.degradedNotices.length} 项能力降级，点击查看`
                        : capabilitySummary.displayName
                    }
                  >
                    <HarnessBrandIcon kind={toHarnessIconKind(effectiveHarnessKind)} size={15} />
                    <span className="max-w-[130px] truncate">{capabilitySummary.displayName}</span>
                    {capabilitySummary.degradedNotices.length > 0 ? (
                      <span
                        className="size-1.5 rounded-full bg-amber"
                        aria-label="存在能力降级提示"
                      />
                    ) : null}
                    <ChevronDown className="size-3.5 opacity-75" strokeWidth={1.75} />
                  </button>
                </PopoverTrigger>

                <PopoverContent align="end" side="top" className="w-76 p-2">
                  <div className="px-2 py-1 text-[11.5px] font-medium text-muted-foreground">
                    {canSwitchHarness ? '选择会话 Harness' : '当前会话 Harness 与能力边界'}
                  </div>

                  {harnesses.length > 0 ? (
                    <div className="mt-1 space-y-0.5">
                      {harnesses.map((h) => {
                        const isSelected = h.kind === effectiveHarnessKind;
                        const disabled = !canSwitchHarness || !h.available;
                        return (
                          <button
                            key={h.id || String(h.kind)}
                            type="button"
                            disabled={disabled && !isSelected}
                            onClick={() => {
                              if (!canSwitchHarness || !h.available) return;
                              const nextKind = h.kind as HarnessKind;
                              setLocalHarnessKind(nextKind);
                              onHarnessChange?.(nextKind);
                              setHarnessMenuOpen(false);
                            }}
                            className={cn(
                              'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] tx-fast',
                              isSelected
                                ? 'bg-accent text-foreground'
                                : canSwitchHarness && h.available
                                  ? 'cursor-pointer text-foreground hover:bg-accent/70'
                                  : 'cursor-default opacity-55',
                            )}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <HarnessBrandIcon kind={h.kind} size={16} />
                              <span className="truncate font-medium">
                                {h.displayName || h.id}
                              </span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                              {!h.available ? '不可用' : h.version || ''}
                              {isSelected ? (
                                <Check className="size-3.5 text-primary" strokeWidth={1.75} />
                              ) : null}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  {capabilitySummary.degradedNotices.length > 0 ? (
                    <div className="mt-2 border-t border-border/80 pt-2">
                      <div className="mb-1 flex items-center gap-1.5 px-1 text-[11.5px] font-medium text-amber">
                        <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.75} />
                        <span>能力降级说明</span>
                      </div>
                      <ul className="space-y-1 px-1 text-[11.5px] leading-relaxed text-muted-foreground">
                        {capabilitySummary.degradedNotices.slice(0, 4).map((notice, i) => (
                          <li key={i}>· {notice}</li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <div className="mt-2 border-t border-border/80 px-1 pt-2 text-[11.5px] text-muted-foreground">
                      已支持全套幽篁原生能力（检查点、Steer/FollowUp、跨端审批）。
                    </div>
                  )}
                </PopoverContent>
              </Popover>

              {isTurnRunning ? (
                <PromptInputAction tooltip="中断当前轮次 (Esc)">
                  <button
                    type="button"
                    onClick={() => void handleInterrupt()}
                    disabled={interrupting}
                    aria-label="中断当前轮次"
                    data-slot="composer-interrupt-btn"
                    className="flex size-8 items-center justify-center rounded-xl border border-border bg-secondary text-foreground tx-fast cursor-pointer hover:bg-destructive/15 hover:text-destructive disabled:opacity-50"
                  >
                    <Square className="size-3.5 fill-current" strokeWidth={1.75} />
                  </button>
                </PromptInputAction>
              ) : null}

              <PromptInputAction
                tooltip={
                  isTurnRunning
                    ? runningMode === 'steer'
                      ? '发送 Steer 插队指令 (Enter)'
                      : '加入 FollowUp 队列 (Enter)'
                    : '发送消息 (Enter)'
                }
              >
                <button
                  type="button"
                  onClick={() => void handleSubmit()}
                  disabled={submitDisabled}
                  aria-label="发送"
                  data-slot="composer-send-btn"
                  className="flex size-8 items-center justify-center rounded-xl bg-primary text-primary-foreground tx-fast cursor-pointer hover:opacity-90 active:scale-95 disabled:pointer-events-none disabled:opacity-40"
                >
                  <ArrowUp className="size-4" strokeWidth={1.75} />
                </button>
              </PromptInputAction>
            </div>
          </PromptInputActions>
        </PromptInput>
      </div>
    </div>
  );
}
