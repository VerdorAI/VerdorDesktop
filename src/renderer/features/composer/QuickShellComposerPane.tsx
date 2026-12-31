/**
 * `[Renderer]` 输入舱 `!` / `！` 终端直跑独立编辑与操作面板组件模块（`design/0104` · P0-14）。
 *
 * @remarks
 * - 使用与 `InlineRichEditor` 物理隔离的受控等宽 `<textarea data-slot="quick-shell-input">`，
 *   确保含 `@` 命令（如 `ssh git@github.com`、`curl -d @payload.json`、`pnpm add @scope/pkg`）
 *   100% 原样保留，且绝不写入 SQLite `session_drafts`；
 * - 在 `<textarea>` 内按 `Escape` 强制 `preventDefault()` + `stopPropagation()` 退回对话态，
 *   绝不穿透触发外层 `handleInterrupt()` 误杀在途 AI 回合；
 * - 工作目录快选与高危命令二次确认统一采用 `@base-ui/react/popover`，动效弹簧统一复用
 *   `@/lib/motion` 的 {@link SPRING_VELVET_CARD} / {@link SPRING_VELVET_DISMISS}。
 */

import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import { m } from 'motion/react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Folder,
  Loader2,
  Play,
  Sparkles,
  SquareTerminal,
  X,
} from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  resolveVelvetTransition,
  SPRING_VELVET_CARD,
  SPRING_VELVET_DISMISS,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import {
  detectQuickShellCommandRisk,
  type QuickShellCwdOption,
  type QuickShellRiskCheckResult,
} from './quickShellState';

// ==============================
// 导出终端直跑输入面板属性契约
// ==============================

/**
 * {@link QuickShellComposerPane} 组件属性。
 */
export interface QuickShellComposerPaneProps {
  /** 当前展示阶段（决定 Popover 弹出方向）。 */
  readonly mode: 'welcome' | 'chat';
  /** 受控命令正文（仅驻留内存 Map）。 */
  readonly command: string;
  /** 命令正文变更回调。 */
  readonly onCommandChange: (nextCommand: string) => void;
  /** 本会话 50 条内存命令历史（最新项位于索引 `0`）。 */
  readonly commandHistory: readonly string[];
  /** 可选多仓工作目录候选清单。 */
  readonly cwdOptions: readonly QuickShellCwdOption[];
  /** 当前选中的工作目录选项。 */
  readonly selectedCwd: QuickShellCwdOption | null;
  /** 切换当前工作目录回调。 */
  readonly onSelectCwd: (option: QuickShellCwdOption) => void;
  /** 占位提示中的目标 Shell 简称（如 `zsh` / `bash` / `pwsh`；空串走通用占位文案）。 */
  readonly shellName?: string;
  /** 是否在运行结束后自动交由助手继续回答（默认 `true`）。 */
  readonly autoContinueAi: boolean;
  /** 切换「运行后让助手继续回答」开关回调。 */
  readonly onToggleAutoContinue: () => void;
  /** 是否禁用输入与运行操作。 */
  readonly disabled?: boolean;
  /** 是否正在提交运行请求。 */
  readonly submitting?: boolean;
  /** 退出终端直跑并返回普通对话模式回调。 */
  readonly onExitMode: () => void;
  /** 提交运行命令回调。 */
  readonly onSubmitCommand: (command: string) => void;
}

// ==============================
// 私有光标行位置检测与平台加速键辅助
// ==============================

function isCaretOnFirstLine(value: string, selectionStart: number): boolean {
  return !value.slice(0, Math.max(0, selectionStart)).includes('\n');
}

function isCaretOnLastLine(value: string, selectionEnd: number): boolean {
  return !value.slice(Math.max(0, selectionEnd)).includes('\n');
}

function isMacLikePlatform(): boolean {
  if (typeof navigator === 'undefined') return true;
  return /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || '');
}

// ==============================
// 导出终端直跑输入面板组件
// ==============================

/**
 * `[Renderer]` 物理隔离的等宽终端直跑编辑区与底栏控件。
 */
export function QuickShellComposerPane({
  mode,
  command,
  onCommandChange,
  commandHistory,
  cwdOptions,
  selectedCwd,
  onSelectCwd,
  shellName = '',
  autoContinueAi,
  onToggleAutoContinue,
  disabled = false,
  submitting = false,
  onExitMode,
  onSubmitCommand,
}: QuickShellComposerPaneProps) {
  const { t } = useAppTranslation('composer');
  const { t: tChat } = useAppTranslation('chat');
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);

  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const isComposingRef = React.useRef(false);
  const historyIndexRef = React.useRef(-1);
  const stashedLiveDraftRef = React.useRef('');

  const [cwdPopoverOpen, setCwdPopoverOpen] = React.useState(false);
  const [pendingRiskConfirm, setPendingRiskConfirm] = React.useState<{
    readonly command: string;
    readonly risk: QuickShellRiskCheckResult;
  } | null>(null);

  const anyPopoverOpen = cwdPopoverOpen || Boolean(pendingRiskConfirm);
  React.useEffect(() => {
    if (!anyPopoverOpen) return;
    useUiStore.getState().setPopoverOpen(true);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [anyPopoverOpen]);

  // 切入终端直跑模式后立即聚焦等宽输入框，并将光标置于末尾。
  React.useEffect(() => {
    const el = textareaRef.current;
    if (!el || disabled) return;
    el.focus();
    const len = el.value.length;
    try {
      el.setSelectionRange(len, len);
    } catch {
      // 忽略受限测试环境中 setSelectionRange 异常
    }
  }, [disabled]);

  // 自适应等宽 textarea 高度（1–6 行）。
  React.useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    if (el.scrollHeight > 0) {
      el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
    }
  }, [command]);

  const trimmedCommand = command.trim();
  const canRun = Boolean(trimmedCommand) && !disabled && !submitting;
  const popSide = mode === 'welcome' ? 'bottom' : 'top';
  const toggleShortcutLabel = isMacLikePlatform() ? '⌘⇧A' : 'Ctrl+Shift+A';

  const placeholderText = shellName
    ? t('quickShell.placeholder', { shell: shellName })
    : t('quickShell.placeholderDefault');

  const requestDispatch = React.useCallback(() => {
    if (!canRun) return;
    const risk = detectQuickShellCommandRisk(trimmedCommand);
    if (risk.risky) {
      setPendingRiskConfirm({ command: trimmedCommand, risk });
      return;
    }
    historyIndexRef.current = -1;
    stashedLiveDraftRef.current = '';
    onSubmitCommand(trimmedCommand);
  }, [canRun, onSubmitCommand, trimmedCommand]);

  const confirmRiskyDispatch = React.useCallback(() => {
    if (!pendingRiskConfirm) return;
    const cmd = pendingRiskConfirm.command;
    setPendingRiskConfirm(null);
    historyIndexRef.current = -1;
    stashedLiveDraftRef.current = '';
    onSubmitCommand(cmd);
  }, [onSubmitCommand, pendingRiskConfirm]);

  const handleTextareaChange = React.useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      historyIndexRef.current = -1;
      if (pendingRiskConfirm) {
        setPendingRiskConfirm(null);
      }
      onCommandChange(e.target.value);
    },
    [onCommandChange, pendingRiskConfirm],
  );

  const handleTextareaKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (disabled) return;
      const native = e.nativeEvent as {
        isComposing?: boolean;
        keyCode?: number;
        stopImmediatePropagation?: () => void;
      };
      if (isComposingRef.current || native?.isComposing || e.key === 'Process' || e.keyCode === 229) {
        return;
      }

      // P0-14 红线：Escape 严格拦截并阻止冒泡，绝不穿透至外层 handleInterrupt() 中断在途 AI 回合！
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        native?.stopImmediatePropagation?.();
        if (pendingRiskConfirm) {
          setPendingRiskConfirm(null);
          return;
        }
        if (cwdPopoverOpen) {
          setCwdPopoverOpen(false);
          return;
        }
        onExitMode();
        return;
      }

      // 空态 Backspace 顺滑退回普通对话输入舱。
      if (
        e.key === 'Backspace' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        command.length === 0
      ) {
        e.preventDefault();
        e.stopPropagation();
        onExitMode();
        return;
      }

      // ⌘⇧A / Ctrl+Shift+A 快捷切换「运行后让助手继续回答」。
      if (
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'a'
      ) {
        e.preventDefault();
        e.stopPropagation();
        onToggleAutoContinue();
        return;
      }

      // ↑ / ↓ 50 条内存命令历史（仅当折叠光标处于首行 / 末行时触发，不干扰多行命令内部光标移动）。
      if (e.key === 'ArrowUp' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        const el = e.currentTarget;
        const start = el.selectionStart ?? 0;
        const end = el.selectionEnd ?? start;
        if (start === end && isCaretOnFirstLine(command, start) && commandHistory.length > 0) {
          e.preventDefault();
          const nextIdx = Math.min(historyIndexRef.current + 1, commandHistory.length - 1);
          if (historyIndexRef.current === -1) {
            stashedLiveDraftRef.current = command;
          }
          historyIndexRef.current = nextIdx;
          const nextCmd = commandHistory[nextIdx] ?? '';
          onCommandChange(nextCmd);
          return;
        }
      }

      if (e.key === 'ArrowDown' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        const el = e.currentTarget;
        const start = el.selectionStart ?? 0;
        const end = el.selectionEnd ?? start;
        if (start === end && isCaretOnLastLine(command, end) && historyIndexRef.current >= 0) {
          e.preventDefault();
          const nextIdx = historyIndexRef.current - 1;
          historyIndexRef.current = nextIdx;
          onCommandChange(nextIdx < 0 ? stashedLiveDraftRef.current : (commandHistory[nextIdx] ?? ''));
          return;
        }
      }

      // Enter 提交运行；Shift+Enter 允许输入多行 Shell 命令。
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        requestDispatch();
      }
    },
    [
      command,
      commandHistory,
      cwdPopoverOpen,
      disabled,
      onCommandChange,
      onExitMode,
      onToggleAutoContinue,
      pendingRiskConfirm,
      requestDispatch,
    ],
  );

  const enterTransition = resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_CARD, {
    isWindowVisible,
  });
  const exitTransition = resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_DISMISS, {
    isWindowVisible,
  });

  const canSelectCwd = cwdOptions.length > 1;

  return (
    <m.div
      key="quick-shell-pane"
      data-slot="quick-shell-composer-pane"
      initial={resolvedMotionMode === 'off' ? false : { opacity: 0, y: 3 }}
      animate={{ opacity: 1, y: 0, transition: enterTransition }}
      exit={{ opacity: 0, y: 2, transition: exitTransition }}
      className="w-full"
    >
      {/* 顶部轻盈模式徽标、多仓工作目录快选与退出入口（零硬横线） */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 pt-2.5 pb-1 sm:px-4">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            data-slot="quick-shell-mode-badge"
            className="inline-flex h-5 shrink-0 items-center gap-1 rounded-md bg-emphasis/12 px-1.5 text-[11px] font-medium text-emphasis select-none"
          >
            <SquareTerminal className="size-3 shrink-0" strokeWidth={1.9} aria-hidden="true" />
            <span>{t('quickShell.modeBadge')}</span>
          </span>

          {selectedCwd ? (
            canSelectCwd ? (
              <Popover.Root open={cwdPopoverOpen} onOpenChange={setCwdPopoverOpen}>
                <Popover.Trigger
                  type="button"
                  disabled={disabled || submitting}
                  data-slot="quick-shell-cwd-trigger"
                  aria-label={`${t('quickShell.cwdLabel')}：${selectedCwd.label}`}
                  title={selectedCwd.path}
                  className={cn(
                    'inline-flex h-5 max-w-[200px] items-center gap-1 rounded-md bg-muted/65 px-1.5 font-mono text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50',
                    cwdPopoverOpen && 'bg-accent text-foreground',
                  )}
                >
                  <Folder className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="truncate">{selectedCwd.label}</span>
                  <ChevronDown
                    className={cn(
                      'size-3 shrink-0 transition-transform duration-150',
                      cwdPopoverOpen && 'rotate-180',
                    )}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </Popover.Trigger>

                <Popover.Portal>
                  <Popover.Positioner
                    side={popSide}
                    align="start"
                    sideOffset={6}
                    collisionPadding={12}
                    className="z-[var(--z-popover)]"
                  >
                    <Popover.Popup
                      data-slot="quick-shell-cwd-popover"
                      className="composer-baseui-popup popover-glass w-[min(320px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border)] p-1.5 text-[12px] text-popover-foreground outline-none select-none"
                    >
                      <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                        {t('quickShell.cwdLabel')}
                      </div>
                      <div className="max-h-56 space-y-0.5 overflow-y-auto">
                        {cwdOptions.map((opt) => {
                          const isSelected = opt.id === selectedCwd.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              data-slot={`quick-shell-cwd-option-${opt.id}`}
                              aria-pressed={isSelected}
                              onClick={() => {
                                onSelectCwd(opt);
                                setCwdPopoverOpen(false);
                                textareaRef.current?.focus();
                              }}
                              className={cn(
                                'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent',
                                isSelected && 'bg-accent/70',
                              )}
                            >
                              <span className="min-w-0">
                                <span className="block truncate font-mono text-[11.5px] font-medium text-foreground">
                                  {opt.label}
                                </span>
                                <span className="block truncate font-mono text-[10.5px] text-muted-foreground">
                                  {opt.path}
                                </span>
                              </span>
                              {isSelected ? (
                                <Check
                                  className="size-3.5 shrink-0 text-emphasis"
                                  strokeWidth={1.9}
                                  aria-hidden="true"
                                />
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    </Popover.Popup>
                  </Popover.Positioner>
                </Popover.Portal>
              </Popover.Root>
            ) : (
              <span
                data-slot="quick-shell-cwd-readonly"
                title={selectedCwd.path}
                className="inline-flex h-5 max-w-[200px] items-center gap-1 rounded-md bg-muted/50 px-1.5 font-mono text-[11px] text-muted-foreground select-none"
              >
                <Folder className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className="truncate">{selectedCwd.label}</span>
              </span>
            )
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden text-[11px] text-muted-foreground/80 select-none sm:inline">
            {t('quickShell.historyHint')}
          </span>
          <button
            type="button"
            data-slot="quick-shell-exit-btn"
            aria-label={t('quickShell.exitModeAria')}
            title={t('quickShell.exitModeAria')}
            onClick={onExitMode}
            className="flex size-5 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <X className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* 物理隔离受控等宽命令编辑区（零 @ 芯片转义、零 session_drafts 持久化） */}
      <div className="flex items-start gap-2 px-4 pt-1.5 pb-2 sm:px-4.5">
        <span
          aria-hidden="true"
          className="mt-[3px] shrink-0 font-mono text-[14px] font-semibold leading-[1.65] text-emphasis select-none"
        >
          $
        </span>
        <textarea
          ref={textareaRef}
          data-slot="quick-shell-input"
          rows={1}
          value={command}
          disabled={disabled}
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          placeholder={placeholderText}
          aria-label={t('quickShell.modeBadge')}
          onChange={handleTextareaChange}
          onKeyDown={handleTextareaKeyDown}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            isComposingRef.current = false;
          }}
          className="min-h-[2lh] max-h-[160px] w-full flex-1 resize-none overflow-y-auto bg-transparent font-mono text-[13.5px] leading-[1.65] text-foreground placeholder:text-muted-foreground/70 outline-none select-text disabled:cursor-not-allowed disabled:opacity-60"
        />
      </div>

      {/* 底部极简操作行：左自动续答轻开关，右高危确认浮层 + 运行按钮 */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-0.5 pb-3 sm:px-3.5">
        <button
          type="button"
          role="switch"
          aria-checked={autoContinueAi}
          disabled={disabled || submitting}
          data-slot="quick-shell-auto-continue-toggle"
          title={toggleShortcutLabel}
          onClick={onToggleAutoContinue}
          className={cn(
            'inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[11.5px] font-medium tx-fast cursor-pointer select-none disabled:pointer-events-none disabled:opacity-50',
            autoContinueAi
              ? 'border-emphasis/35 bg-emphasis/10 text-emphasis hover:bg-emphasis/15'
              : 'border-border/80 bg-muted/45 text-muted-foreground hover:bg-accent hover:text-foreground',
          )}
        >
          <Sparkles className="size-3 shrink-0" strokeWidth={1.85} aria-hidden="true" />
          <span>
            {autoContinueAi ? t('quickShell.autoContinueLabel') : t('quickShell.localOnlyLabel')}
          </span>
          <span className="hidden font-mono text-[10px] opacity-70 sm:inline">
            {toggleShortcutLabel}
          </span>
        </button>

        <Popover.Root
          open={Boolean(pendingRiskConfirm)}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) {
              setPendingRiskConfirm(null);
            }
          }}
        >
          <Popover.Trigger
            type="button"
            disabled={!canRun}
            data-slot="quick-shell-run-btn"
            aria-label={t('quickShell.runButton')}
            onClick={(e) => {
              e.preventDefault();
              requestDispatch();
            }}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-primary px-2.5 text-[12px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 active:scale-95 disabled:pointer-events-none disabled:opacity-40"
          >
            {submitting ? (
              <Loader2 className="size-3.5 spin-slow" strokeWidth={2} aria-hidden="true" />
            ) : (
              <Play className="size-3 fill-current" strokeWidth={1.8} aria-hidden="true" />
            )}
            <span>{t('quickShell.runButton')}</span>
          </Popover.Trigger>

          <Popover.Portal>
            <Popover.Positioner
              side={popSide}
              align="end"
              sideOffset={8}
              collisionPadding={12}
              className="z-[var(--z-popover)]"
            >
              <Popover.Popup
                data-slot="quick-shell-risk-confirm-popover"
                className="composer-baseui-popup popover-glass w-[min(360px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border)] p-3 text-[12px] text-popover-foreground outline-none select-none"
              >
                {pendingRiskConfirm ? (
                  <div className="space-y-2.5">
                    <div className="flex items-start gap-2">
                      <AlertTriangle
                        className="mt-0.5 size-4 shrink-0 text-[var(--verdor-amber)]"
                        strokeWidth={1.85}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div className="font-medium text-foreground">
                          {tChat('nativeTools.quickShell.confirmDangerTitle')}
                        </div>
                        <p className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">
                          {pendingRiskConfirm.risk.kind === 'bidi'
                            ? tChat('nativeTools.quickShell.confirmBidiDesc')
                            : tChat('nativeTools.quickShell.confirmDangerDesc')}
                        </p>
                      </div>
                    </div>

                    <pre className="max-h-28 overflow-auto rounded-lg bg-muted/65 px-2.5 py-2 font-mono text-[11px] leading-[1.45] text-foreground select-text whitespace-pre-wrap break-all">
                      {pendingRiskConfirm.command}
                    </pre>

                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        data-slot="quick-shell-risk-cancel-btn"
                        onClick={() => {
                          setPendingRiskConfirm(null);
                          textareaRef.current?.focus();
                        }}
                        className="inline-flex h-7 items-center rounded-md border border-border/80 bg-muted/40 px-2.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                      >
                        {tChat('nativeTools.quickShell.confirmCancel')}
                      </button>
                      <button
                        type="button"
                        data-slot="quick-shell-risk-confirm-btn"
                        onClick={confirmRiskyDispatch}
                        className="inline-flex h-7 items-center rounded-md bg-destructive px-2.5 text-[11.5px] font-medium text-destructive-foreground tx-fast cursor-pointer hover:opacity-90"
                      >
                        {tChat('nativeTools.quickShell.confirmProceed')}
                      </button>
                    </div>
                  </div>
                ) : null}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      </div>
    </m.div>
  );
}
