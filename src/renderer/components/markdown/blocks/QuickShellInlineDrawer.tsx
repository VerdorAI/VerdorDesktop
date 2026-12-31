/**
 * `[Renderer]` Markdown Shell 代码块快捷运行动作条与内联 PTY 抽屉（`design/0104`）。
 *
 * @remarks
 * - 严格按标准 Shell 语言白名单与受信任 Profile 门控（`chat-prose` / `chat-user` / `file-reader`），
 *   流式未闭合、缺失 `quick_shell.v1` 能力位、非受信任宿主（`plugin-sdui` / `file-hover`）或嵌套预览中恒不展示；
 * - 对折叠/截断代码块、隐藏 BiDi 控制字符、高危破坏性命令及 `console`/`shellsession` 交互记录
 *   自动弹出基于 `@base-ui/react` `<Popover>` 的可编辑命令确认护栏；
 * - 内联抽屉状态持久化在 `useTerminalStore.inlineQuickShellByBlockKey`，抗虚拟列表滚动卸载；
 * - 复用 `<VelvetCollapse>` + 固定高度拖拽容器（`160–420px`，默认 `200px`）+ `<XtermViewport enableWebgl={false} embedded chromeMode="embedded" />`；
 * - 「在右侧终端打开」执行零断流接流交接，退出后提供「让助手继续回答」「附带说明追问」「收起」三项决策动作。
 */

import * as React from 'react';
import {
  AlertTriangle,
  CornerDownRight,
  ExternalLink,
  MessageSquarePlus,
  Play,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import {
  isTaskStatusTerminal,
  type BackgroundTaskSummary__Output,
  type QuickShellSource,
} from '@shared/types/index';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import { emitInsertShellRef } from '@/features/composer/quickShellBridge';
import { acquireTerminalWatch } from '@/features/terminal/useKeepAliveXterm';
import { XtermViewport } from '@/features/terminal/XtermViewport';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { EXTERNAL_WORKSPACE_ROOT } from '@/stores/workspace/helpers';
import type { MarkdownProfileId } from '../types';

// ==============================
// 导出语言白名单、安全确认规则与纯辅助函数
// ==============================

/** 允许显示快捷运行按钮的标准 Shell 围栏语言白名单（全小写）。 */
export const QUICK_SHELL_ALLOWED_LANGUAGES: ReadonlySet<string> = new Set([
  'bash',
  'sh',
  'shell',
  'zsh',
  'fish',
  'powershell',
  'pwsh',
  'ps1',
  'cmd',
  'bat',
  'console',
  'shellsession',
]);

/** 允许显示快捷运行按钮的受信任 Markdown Profile 白名单。 */
export const QUICK_SHELL_TRUSTED_PROFILES: ReadonlySet<MarkdownProfileId> = new Set([
  'chat-prose',
  'chat-user',
  'file-reader',
]);

/** 交互式会话摘录语言（需剥离提示符并弹出可编辑预览确认）。 */
const CONSOLE_SESSION_LANGUAGES: ReadonlySet<string> = new Set(['console', 'shellsession']);

/** 隐藏双向文字方向控制字符与零宽字符正则（防 Trojan Source 视觉欺骗）。 */
const BIDI_AND_INVISIBLE_CHARS_RE = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u200B-\u200D\uFEFF]/;

/** 高危破坏性命令启发式规则表（仅作为人机防误触护栏，不等同安全沙箱）。 */
const HIGH_RISK_COMMAND_PATTERNS: readonly RegExp[] = [
  /\brm\s+(?:-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|--recursive\b[^\n]*--force|--force\b[^\n]*--recursive)\b/i,
  /\bsudo\b/i,
  /\bmkfs(?:\.[a-z0-9]+)?\b/i,
  /\bdd\s+if=/i,
  /\b(?:curl|wget)\b[^|\n]*\|\s*(?:ba|z|da|a)?sh\b/i,
  /\bchmod\s+-R\s+777\b/i,
  /\bchown\s+-R\b/i,
  /\bgit\s+push\b[^\n]*(?:--force\b|-f\b)/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\b(?:shutdown|reboot|halt|poweroff)\b/i,
  />\s*\/dev\/(?:sd|nvme|disk)/i,
  /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,
];

/** 触发前置确认护栏的具体原因枚举。 */
export type QuickShellGuardReason = 'folded' | 'bidi' | 'danger' | 'console';

/** 前置确认护栏判定结果。 */
export interface QuickShellGuardResult {
  readonly requiresConfirm: boolean;
  readonly reasons: readonly QuickShellGuardReason[];
  readonly suggestedCommand: string;
  readonly isDangerous: boolean;
  readonly hasBidi: boolean;
  readonly isConsole: boolean;
  readonly isFolded: boolean;
}

/** 判断语言标识是否属于支持快捷运行的标准 Shell 围栏。 */
export function isQuickShellLanguageSupported(language?: string): boolean {
  const norm = (language ?? '').trim().toLowerCase();
  return norm.length > 0 && QUICK_SHELL_ALLOWED_LANGUAGES.has(norm);
}

/** 判断当前 Markdown Profile 是否允许渲染快捷运行入口。 */
export function isQuickShellProfileTrusted(profileId?: MarkdownProfileId): boolean {
  return Boolean(profileId && QUICK_SHELL_TRUSTED_PROFILES.has(profileId));
}

/** 判断语言标识是否为 `console` / `shellsession` 交互记录。 */
export function isConsoleSessionLanguage(language?: string): boolean {
  const norm = (language ?? '').trim().toLowerCase();
  return norm.length > 0 && CONSOLE_SESSION_LANGUAGES.has(norm);
}

/** 检测命令文本中是否包含隐藏的 BiDi 方向控制符或零宽字符。 */
export function hasHiddenBidiChars(code: string): boolean {
  return BIDI_AND_INVISIBLE_CHARS_RE.test(code);
}

/** 检测命令文本是否命中高危破坏性命令模式。 */
export function isHighRiskShellCommand(code: string): boolean {
  return HIGH_RISK_COMMAND_PATTERNS.some((pattern) => pattern.test(code));
}

/**
 * 从 `console` / `shellsession` 混排文本中提取 `$ ` / `% ` / `> ` / `# ` 命令行正文。
 * 若未识别到提示符行，回退原始去首尾空白文本。
 */
export function extractConsoleShellCommands(code: string): string {
  const lines = code.replace(/\r\n/g, '\n').split('\n');
  const extracted: string[] = [];
  let inContinuation = false;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (inContinuation) {
      extracted.push(rawLine);
      inContinuation = trimmed.endsWith('\\');
      continue;
    }
    const promptMatch = /^\s*(?:\$|%|>|#)\s+(.*)$/.exec(rawLine);
    if (promptMatch) {
      const cmdPart = promptMatch[1] ?? '';
      extracted.push(cmdPart);
      inContinuation = cmdPart.trim().endsWith('\\');
    }
  }
  const result = extracted.join('\n').trim();
  return result || code.trim();
}

/**
 * 综合评估代码块是否需经前置确认浮层护栏再运行。
 */
export function evaluateQuickShellGuard({
  code,
  language,
  isFolded = false,
}: {
  readonly code: string;
  readonly language?: string;
  readonly isFolded?: boolean;
}): QuickShellGuardResult {
  const isConsole = isConsoleSessionLanguage(language);
  const rawSuggested = isConsole ? extractConsoleShellCommands(code) : code.trim();
  const hasBidi = hasHiddenBidiChars(code) || hasHiddenBidiChars(rawSuggested);
  const cleanedSuggested = hasBidi
    ? rawSuggested.replace(new RegExp(BIDI_AND_INVISIBLE_CHARS_RE.source, 'g'), '')
    : rawSuggested;
  const isDangerous = isHighRiskShellCommand(cleanedSuggested) || isHighRiskShellCommand(code);

  const reasons: QuickShellGuardReason[] = [];
  if (hasBidi) reasons.push('bidi');
  if (isDangerous) reasons.push('danger');
  if (isConsole) reasons.push('console');
  if (isFolded) reasons.push('folded');

  return {
    requiresConfirm: reasons.length > 0,
    reasons,
    suggestedCommand: cleanedSuggested,
    isDangerous,
    hasBidi,
    isConsole,
    isFolded,
  };
}

/**
 * 过滤工作目录哨兵值，杜绝将 `EXTERNAL_WORKSPACE_ROOT` 传给后台 Shell RPC。
 */
export function sanitizeQuickShellDir(dir?: string | null): string {
  const trimmed = (dir ?? '').trim();
  if (!trimmed || trimmed === EXTERNAL_WORKSPACE_ROOT) {
    return '';
  }
  return trimmed;
}

// ==============================
// 私有任务查找与高度限幅辅助
// ==============================

const DEFAULT_DRAWER_HEIGHT_PX = 200;
const MIN_DRAWER_HEIGHT_PX = 160;
const MAX_DRAWER_HEIGHT_PX = 420;

function findTaskById(
  state: Pick<
    ReturnType<typeof useTerminalStore.getState>,
    'tasks' | 'sessionTasksBySessionId' | 'byNode'
  >,
  taskId?: string,
  nodeId?: string,
): BackgroundTaskSummary__Output | undefined {
  if (!taskId) return undefined;
  const searchBucket = (
    tasks: readonly BackgroundTaskSummary__Output[] | undefined,
    bySession: Readonly<Record<string, readonly BackgroundTaskSummary__Output[]>> | undefined,
  ): BackgroundTaskSummary__Output | undefined => {
    if (tasks) {
      for (const t of tasks) {
        if (t.taskId === taskId) return t;
      }
    }
    if (bySession) {
      for (const list of Object.values(bySession)) {
        for (const t of list) {
          if (t.taskId === taskId) return t;
        }
      }
    }
    return undefined;
  };
  const cleanNode = (nodeId ?? '').trim();
  if (cleanNode && state.byNode?.[cleanNode]) {
    const bucket = state.byNode[cleanNode];
    const hit = searchBucket(bucket?.tasks, bucket?.sessionTasksBySessionId);
    if (hit) return hit;
  }
  const topHit = searchBucket(state.tasks, state.sessionTasksBySessionId);
  if (topHit) return topHit;
  if (state.byNode) {
    for (const bucket of Object.values(state.byNode)) {
      const hit = searchBucket(bucket?.tasks, bucket?.sessionTasksBySessionId);
      if (hit) return hit;
    }
  }
  return undefined;
}

function getScopedClient(nodeId?: string) {
  const client = getVerdorClient();
  const clean = (nodeId ?? '').trim();
  if (clean && clean !== 'default' && typeof client.forNode === 'function') {
    return client.forNode(clean);
  }
  return client;
}

function formatShortCommandLabel(command: string): string {
  const singleLine = command.replace(/\s+/g, ' ').trim();
  return singleLine.length > 48 ? `${singleLine.slice(0, 45)}…` : singleLine;
}

// ==============================
// 导出代码块顶栏动作组件
// ==============================

/** {@link QuickShellCodeBlockHeaderActions} 属性契约。 */
export interface QuickShellCodeBlockHeaderActionsProps {
  /** 抗虚拟列表卸载的稳定代码块键。 */
  readonly blockKey: string;
  /** 代码块原始正文。 */
  readonly code: string;
  /** 代码块语言标识。 */
  readonly language?: string;
  /** 代码块当前是否处于折叠/限高未展开态。 */
  readonly isFolded?: boolean;
  /** 所属节点 ID。 */
  readonly nodeId?: string;
  /** 所属会话 ID（文件精读无会话时可为空）。 */
  readonly sessionId?: string;
  /** 运行命令时的工作目录。 */
  readonly workingDir?: string;
  /** 工作区根目录。 */
  readonly workspaceRoot?: string;
  /** 来源场景标识。 */
  readonly source: QuickShellSource;
  /** 关联消息 ID。 */
  readonly sourceMessageId?: string;
  /** 当前文档内确定性围栏索引。 */
  readonly sourceBlockIndex?: number;
  /** 当前会话是否允许运行/写入。 */
  readonly isSessionWritable?: boolean;
  /** 节点是否支持 `quick_shell.v1` 能力位。 */
  readonly supportsQuickShell?: boolean;
  /** 当前块是否处于流式生成态。 */
  readonly isStreamingBlock?: boolean;
  /** 是否使用紧凑尺寸。 */
  readonly compact?: boolean;
}

/**
 * `[Renderer]` 嵌入 `<CodeBlock headerActions>` 的快捷运行 / 停止按钮与前置确认 Popover。
 */
export const QuickShellCodeBlockHeaderActions: React.FC<QuickShellCodeBlockHeaderActionsProps> =
  React.memo(function QuickShellCodeBlockHeaderActions({
    blockKey,
    code,
    language,
    isFolded = false,
    nodeId,
    sessionId,
    workingDir,
    workspaceRoot,
    source,
    sourceMessageId,
    sourceBlockIndex,
    isSessionWritable = true,
    supportsQuickShell = false,
    isStreamingBlock = false,
  }) {
    const { t } = useAppTranslation(['chat', 'common']);
    const slot = useTerminalStore((s) => s.inlineQuickShellByBlockKey[blockKey]);
    const task = useTerminalStore((s) => findTaskById(s, slot?.taskId, nodeId ?? slot?.nodeId));
    const [starting, setStarting] = React.useState(false);
    const [confirmOpen, setConfirmOpen] = React.useState(false);
    const [editedCommand, setEditedCommand] = React.useState('');

    const guard = React.useMemo(
      () => evaluateQuickShellGuard({ code, language, isFolded }),
      [code, language, isFolded],
    );

    if (!supportsQuickShell || isStreamingBlock || !code.trim()) {
      return null;
    }

    const isRunning = task?.status === 'TASK_STATUS_RUNNING';
    const hasRunBefore = Boolean(slot?.taskId);
    const isReadOnlyDisabled = Boolean(sessionId) && isSessionWritable === false;

    const executeCommand = async (rawCommand: string) => {
      const cmd = rawCommand.trim();
      if (!cmd || starting) return;
      const client = getScopedClient(nodeId);
      if (typeof client.runQuickShell !== 'function') {
        useUiStore.getState().pushToast(t('chat:nativeTools.quickShell.failed'));
        return;
      }
      setStarting(true);
      setConfirmOpen(false);
      try {
        const safeWorkingDir = sanitizeQuickShellDir(workingDir);
        const safeWorkspaceRoot = sanitizeQuickShellDir(workspaceRoot);
        const res = await client.runQuickShell({
          ...(sessionId ? { sessionId } : {}),
          ...(safeWorkspaceRoot ? { workspaceRoot: safeWorkspaceRoot } : {}),
          ...(safeWorkingDir ? { workingDir: safeWorkingDir } : {}),
          command: cmd,
          shellHint: language || '',
          source,
          ...(sourceMessageId ? { sourceMessageId } : {}),
          ...(sourceBlockIndex !== undefined ? { sourceBlockIndex } : {}),
          cols: 80,
          rows: 14,
        });
        const created = res?.task;
        if (!created?.taskId) {
          throw new Error(t('chat:nativeTools.quickShell.failed'));
        }
        const termStore = useTerminalStore.getState();
        termStore.upsertSessionTask(created, nodeId);
        termStore.setInlineQuickShellSlot(blockKey, {
          taskId: created.taskId,
          open: true,
          heightPx: slot?.heightPx ?? DEFAULT_DRAWER_HEIGHT_PX,
          sessionId,
          nodeId,
          handedOffToRightSide: false,
        });
        void termStore.ensureWatchTask(created.taskId, nodeId);
      } catch (err) {
        useUiStore.getState().pushToast(presentError(err).message);
      } finally {
        setStarting(false);
      }
    };

    const handleStop = () => {
      if (!task?.taskId) return;
      void useTerminalStore.getState().killTask(task.taskId, false).catch((err) => {
        useUiStore.getState().pushToast(presentError(err).message);
      });
    };

    if (isRunning) {
      return (
        <button
          type="button"
          data-slot="quick-shell-stop-btn"
          onClick={handleStop}
          aria-label={t('common:quickShell.stop')}
          title={t('common:quickShell.stop')}
          className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] font-medium text-destructive tx-fast cursor-pointer hover:bg-destructive/10"
        >
          <Square className="size-3 fill-current" strokeWidth={1.75} aria-hidden="true" />
          <span>{t('common:quickShell.stop')}</span>
        </button>
      );
    }

    if (isReadOnlyDisabled) {
      return (
        <button
          type="button"
          data-slot="quick-shell-run-btn"
          disabled
          title={t('chat:nativeTools.quickShell.readOnlyDisabled')}
          aria-label={t('common:quickShell.run')}
          className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground/45 cursor-not-allowed"
        >
          <Play className="size-3" strokeWidth={1.75} aria-hidden="true" />
          <span>{t('common:quickShell.run')}</span>
        </button>
      );
    }

    const triggerLabel = hasRunBefore ? t('common:quickShell.runAgain') : t('common:quickShell.run');
    const triggerButton = (
      <button
        type="button"
        data-slot="quick-shell-run-btn"
        disabled={starting}
        onClick={
          guard.requiresConfirm
            ? () => {
                setEditedCommand(guard.suggestedCommand);
              }
            : () => {
                void executeCommand(guard.suggestedCommand);
              }
        }
        aria-label={triggerLabel}
        title={triggerLabel}
        className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-muted/60 hover:text-emphasis disabled:opacity-50"
      >
        {hasRunBefore ? (
          <RotateCcw className="size-3" strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <Play className="size-3" strokeWidth={1.75} aria-hidden="true" />
        )}
        <span>{triggerLabel}</span>
      </button>
    );

    if (!guard.requiresConfirm) {
      return triggerButton;
    }

    const confirmTitle = guard.isDangerous
      ? t('chat:nativeTools.quickShell.confirmDangerTitle')
      : t('chat:nativeTools.quickShell.confirmRunTitle');
    const confirmDesc = guard.hasBidi
      ? t('chat:nativeTools.quickShell.confirmBidiDesc')
      : guard.isDangerous
        ? t('chat:nativeTools.quickShell.confirmDangerDesc')
        : guard.isConsole
          ? t('chat:nativeTools.quickShell.confirmConsoleDesc')
          : t('chat:nativeTools.quickShell.confirmRunDesc');

    return (
      <Popover
        open={confirmOpen}
        onOpenChange={(nextOpen) => {
          if (nextOpen) {
            setEditedCommand(guard.suggestedCommand);
          }
          setConfirmOpen(nextOpen);
        }}
      >
        <PopoverTrigger asChild>{triggerButton}</PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={6}
          data-slot="quick-shell-confirm-popover"
          className="w-[340px] max-w-[90vw] p-3 select-none"
        >
          <div className="flex items-start gap-2">
            {guard.isDangerous || guard.hasBidi ? (
              <AlertTriangle
                className="mt-0.5 size-4 shrink-0 text-destructive"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            ) : (
              <Play
                className="mt-0.5 size-4 shrink-0 text-emphasis"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            )}
            <div className="min-w-0 flex-1 space-y-1">
              <div className="text-xs font-medium text-foreground">{confirmTitle}</div>
              <p className="text-[11.5px] leading-relaxed text-muted-foreground">{confirmDesc}</p>
            </div>
          </div>

          <textarea
            data-slot="quick-shell-confirm-command"
            value={editedCommand}
            onChange={(e) => setEditedCommand(e.target.value)}
            rows={Math.min(6, Math.max(2, editedCommand.split('\n').length))}
            spellCheck={false}
            className="mt-2.5 w-full resize-y rounded-md border border-border bg-muted/40 px-2.5 py-1.5 font-mono text-[11.5px] leading-relaxed text-foreground outline-none focus:border-emphasis select-text"
          />

          <div className="mt-2.5 flex items-center justify-end gap-1.5">
            <button
              type="button"
              data-slot="quick-shell-confirm-cancel"
              onClick={() => setConfirmOpen(false)}
              className="inline-flex h-7 items-center rounded-md px-2.5 text-xs text-muted-foreground tx-fast cursor-pointer hover:bg-muted hover:text-foreground"
            >
              {t('chat:nativeTools.quickShell.confirmCancel')}
            </button>
            <button
              type="button"
              data-slot="quick-shell-confirm-proceed"
              disabled={!editedCommand.trim() || starting}
              onClick={() => void executeCommand(editedCommand)}
              className={cn(
                'inline-flex h-7 items-center rounded-md px-2.5 text-xs font-medium tx-fast cursor-pointer disabled:opacity-50',
                guard.isDangerous || guard.hasBidi
                  ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90'
                  : 'bg-primary text-primary-foreground hover:bg-primary/90',
              )}
            >
              {t('chat:nativeTools.quickShell.confirmProceed')}
            </button>
          </div>
        </PopoverContent>
      </Popover>
    );
  });

// ==============================
// 导出代码块内联快捷终端抽屉组件
// ==============================

/** {@link QuickShellInlineDrawer} 属性契约。 */
export interface QuickShellInlineDrawerProps {
  /** 抗虚拟列表卸载的稳定代码块键。 */
  readonly blockKey: string;
  /** 所属节点 ID。 */
  readonly nodeId?: string;
  /** 所属会话 ID（存在时允许交由助手继续回答或附带说明追问）。 */
  readonly sessionId?: string;
  /** 当前会话是否可写。 */
  readonly isSessionWritable?: boolean;
  /** 抽屉开合或拖拽高度落定后通知外层虚拟列表刷新高度。 */
  readonly onLayoutSettled?: () => void;
}

/**
 * `[Renderer]` 紧贴 `<CodeBlock>` 底部的内联 PTY 快捷终端抽屉（`design/0104`）。
 */
export const QuickShellInlineDrawer: React.FC<QuickShellInlineDrawerProps> = React.memo(
  function QuickShellInlineDrawer({
    blockKey,
    nodeId,
    sessionId,
    isSessionWritable = true,
    onLayoutSettled,
  }) {
    const { t } = useAppTranslation(['chat', 'common', 'rightSide']);
    const slot = useTerminalStore((s) => s.inlineQuickShellByBlockKey[blockKey]);
    const task = useTerminalStore((s) => findTaskById(s, slot?.taskId, nodeId ?? slot?.nodeId));
    const connectionStatus = useConnectionStore((s) => s.connection.status);
    const [continuing, setContinuing] = React.useState(false);
    const [continued, setContinued] = React.useState(false);
    const dragStateRef = React.useRef<{ startY: number; startHeight: number } | null>(null);

    const handleResizePointerDown = React.useCallback(
      (event: React.PointerEvent<HTMLDivElement>) => {
        if (!slot) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        dragStateRef.current = {
          startY: event.clientY,
          startHeight: slot.heightPx,
        };
      },
      [slot],
    );

    const handleResizePointerMove = React.useCallback(
      (event: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragStateRef.current;
        if (!drag) return;
        const nextHeight = Math.max(
          MIN_DRAWER_HEIGHT_PX,
          Math.min(MAX_DRAWER_HEIGHT_PX, Math.round(drag.startHeight + (event.clientY - drag.startY))),
        );
        useTerminalStore.getState().updateInlineQuickShellSlot(blockKey, { heightPx: nextHeight });
      },
      [blockKey],
    );

    const handleResizePointerUp = React.useCallback(
      (event: React.PointerEvent<HTMLDivElement>) => {
        if (!dragStateRef.current) return;
        dragStateRef.current = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        onLayoutSettled?.();
      },
      [onLayoutSettled],
    );

    if (!slot || !task) {
      return null;
    }

    const isRunning = task.status === 'TASK_STATUS_RUNNING';
    const isTerminal = isTaskStatusTerminal(task.status);
    const isExitedOk =
      task.status === 'TASK_STATUS_EXITED' && (!task.hasExitCode || task.exitCode === 0);
    const canAttach = connectionStatus === 'connected';
    const effectiveSessionId = sessionId || slot.sessionId || task.sessionId || '';

    const statusLabel = isRunning
      ? t('chat:nativeTools.quickShell.running')
      : isExitedOk
        ? t('chat:nativeTools.quickShell.exitedOk')
        : task.status === 'TASK_STATUS_EXITED'
          ? t('chat:nativeTools.quickShell.exitedWithCode', { code: task.exitCode })
          : task.status === 'TASK_STATUS_KILLED' || task.status === 'TASK_STATUS_CANCELLED'
            ? t('chat:nativeTools.quickShell.stopped')
            : t('chat:nativeTools.quickShell.failed');

    const handleOpenInRightTerminal = () => {
      // 零断流接流交接：运行态先持桥接引用保活 watchCount >= 1 → 打开右侧终端选中任务 → 再收起内联抽屉
      const releaseBridge = isRunning
        ? acquireTerminalWatch(slot.taskId, nodeId ?? slot.nodeId)
        : null;
      useTerminalStore.getState().setActiveTask(slot.taskId);
      const ui = useUiStore.getState();
      ui.openModuleInPane(0, 'terminal');
      ui.selectItemForSheet(0, slot.taskId);
      useTerminalStore.getState().updateInlineQuickShellSlot(blockKey, {
        open: false,
        handedOffToRightSide: true,
      });
      if (releaseBridge) {
        window.setTimeout(() => {
          releaseBridge();
        }, 350);
      }
    };

    const handleContinueWithAssistant = async () => {
      if (!effectiveSessionId || !isSessionWritable || continuing) return;
      setContinuing(true);
      try {
        await useSessionStore.getState().sendCommand({
          sessionId: effectiveSessionId,
          continueQuickShell: {
            taskId: slot.taskId,
          },
        });
        setContinued(true);
      } catch (err) {
        useUiStore.getState().pushToast(presentError(err).message);
      } finally {
        setContinuing(false);
      }
    };

    const handleAskWithNote = () => {
      if (!effectiveSessionId) return;
      emitInsertShellRef({
        sessionId: effectiveSessionId,
        taskId: slot.taskId,
        label: formatShortCommandLabel(task.command || task.title || slot.taskId),
      });
    };

    const handleCollapse = () => {
      useTerminalStore.getState().updateInlineQuickShellSlot(blockKey, {
        open: false,
        handedOffToRightSide: false,
      });
    };

    const handleRestoreInline = () => {
      useTerminalStore.getState().updateInlineQuickShellSlot(blockKey, {
        open: true,
        handedOffToRightSide: false,
      });
    };

    if (!slot.open) {
      return (
        <div
          data-slot="quick-shell-inline-collapsed-bar"
          className="flex items-center justify-between gap-2 border-t border-border/70 bg-muted/25 px-3 py-1.5 text-[11px] text-muted-foreground select-none"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              aria-hidden="true"
              className={cn(
                'size-1.5 shrink-0 rounded-full',
                isRunning
                  ? 'bg-primary dot-running'
                  : isExitedOk
                    ? 'bg-[var(--verdor-done)]'
                    : 'bg-destructive',
              )}
            />
            <span className="truncate">{statusLabel}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-slot="quick-shell-restore-inline"
              onClick={handleRestoreInline}
              className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-muted hover:text-foreground"
            >
              {t('common:quickShell.expand')}
            </button>
            <button
              type="button"
              data-slot="quick-shell-open-terminal"
              onClick={handleOpenInRightTerminal}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-emphasis tx-fast cursor-pointer hover:bg-emphasis/10"
            >
              <ExternalLink className="size-3" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('chat:nativeTools.quickShell.openInTerminal')}</span>
            </button>
          </div>
        </div>
      );
    }

    return (
      <VelvetCollapse
        open={slot.open}
        onSettled={() => onLayoutSettled?.()}
        dataSlot="quick-shell-inline-drawer"
        className="border-t border-border/70"
      >
        <div className="flex flex-col bg-muted/15">
          {/* 抽屉顶部轻量状态栏 */}
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] text-muted-foreground select-none">
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                aria-hidden="true"
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  isRunning
                    ? 'bg-primary dot-running'
                    : isExitedOk
                      ? 'bg-[var(--verdor-done)]'
                      : 'bg-destructive',
                )}
              />
              <span className="font-medium text-foreground/85">{statusLabel}</span>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                data-slot="quick-shell-open-terminal"
                onClick={handleOpenInRightTerminal}
                className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-muted/70 hover:text-foreground"
              >
                <ExternalLink className="size-3" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('chat:nativeTools.quickShell.openInTerminal')}</span>
              </button>
              <button
                type="button"
                data-slot="quick-shell-collapse"
                onClick={handleCollapse}
                aria-label={t('common:quickShell.collapse')}
                title={t('common:quickShell.collapse')}
                className="inline-flex size-5 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-muted/70 hover:text-foreground"
              >
                <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* 固定高度内嵌 PTY 视口容器（enableWebgl=false 禁止抢占主终端槽位） */}
          <div
            data-slot="quick-shell-inline-viewport"
            style={{ height: `${slot.heightPx}px` }}
            className="relative w-full overflow-hidden"
          >
            <XtermViewport
              task={task}
              nodeId={nodeId ?? slot.nodeId}
              visible={slot.open}
              allowRemoteResize={slot.open && !slot.handedOffToRightSide}
              enableWebgl={false}
              embedded
              chromeMode="embedded"
              canAttach={canAttach}
            />
          </div>

          {/* 底部拖拽调节高度把手（160–420px） */}
          <div
            role="separator"
            aria-orientation="horizontal"
            data-slot="quick-shell-resize-handle"
            onPointerDown={handleResizePointerDown}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            className="flex h-2 w-full cursor-ns-resize items-center justify-center bg-transparent hover:bg-muted/50 select-none"
          >
            <span className="h-[2px] w-8 rounded-full bg-border/80" aria-hidden="true" />
          </div>

          {/* 退出后三项决策底栏（无上下文自动注入，全由用户显式决定） */}
          {isTerminal ? (
            <div
              data-slot="quick-shell-post-exit-bar"
              className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-card/60 px-3 py-1.5 text-[11px] select-none"
            >
              <span className="text-muted-foreground">
                {continued
                  ? t('chat:nativeTools.quickShell.continuedByAssistant')
                  : t('chat:nativeTools.quickShell.localOnlyDone')}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {effectiveSessionId && isSessionWritable ? (
                  <>
                    <button
                      type="button"
                      data-slot="quick-shell-continue-assistant"
                      disabled={continuing || continued}
                      onClick={() => void handleContinueWithAssistant()}
                      className="inline-flex h-6 items-center gap-1 rounded-md bg-primary/12 px-2 text-[11px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-primary/18 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <CornerDownRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
                      <span>{t('chat:nativeTools.quickShell.continueWithAssistant')}</span>
                    </button>
                    <button
                      type="button"
                      data-slot="quick-shell-ask-with-note"
                      onClick={handleAskWithNote}
                      className="inline-flex h-6 items-center gap-1 rounded-md border border-border/80 bg-background/80 px-2 text-[11px] text-foreground tx-fast cursor-pointer hover:bg-muted"
                    >
                      <MessageSquarePlus className="size-3" strokeWidth={1.75} aria-hidden="true" />
                      <span>{t('chat:nativeTools.quickShell.askWithNote')}</span>
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  data-slot="quick-shell-post-collapse"
                  onClick={handleCollapse}
                  className="inline-flex h-6 items-center rounded-md px-2 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-muted hover:text-foreground"
                >
                  {t('common:quickShell.collapse')}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </VelvetCollapse>
    );
  },
);
