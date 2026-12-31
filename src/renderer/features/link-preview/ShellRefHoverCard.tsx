/**
 * `[Renderer]` 快捷终端引用芯片（`{{ref:shell:<task_id>|<label>}}`）悬浮预览卡片组件模块（`design/0104`）。
 *
 * @remarks
 * 结合 {@link useTerminalStore} 内存任务摘要与平台 `getQuickShellTranscript` 只读接口呈现命令状态、
 * 退出码、行数与轻量清洗输出预览，并提供一键在右侧「终端」定位完整日志的入口。
 */

import * as React from 'react';
import { ArrowUpRight, SquareTerminal } from 'lucide-react';
import {
  isTaskStatusActive,
  isTaskStatusTerminal,
  type BackgroundTaskSummary__Output,
  type GetQuickShellTranscriptResponse__Output,
} from '@shared/types/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform';
import { useTerminalStore, type TerminalStoreState } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出快捷终端引用悬浮卡片契约
// ==============================

/**
 * {@link ShellRefHoverCard} 组件属性。
 */
export interface ShellRefHoverCardProps {
  /** 关联快捷终端任务 ID。 */
  readonly taskId: string;
  /** 可选显示标签（任务摘要尚未拉取时用作回退标题）。 */
  readonly label?: string;
  /** 可选目标运行节点 ID（多设备下定向读取清洗文本）。 */
  readonly targetNodeId?: string | null;
  /** 点击「在右侧终端查看完整输出」时的自定义回调；省略时默认打开右侧终端并选中任务。 */
  readonly onOpenInTerminal?: () => void;
  /** 追加至卡片根元素的自定义 CSS 类名。 */
  readonly className?: string;
}

// ==============================
// 私有任务检索与有界摘要缓存辅助
// ==============================

interface CachedTranscriptPreview {
  readonly content: string;
  readonly totalLines: number;
  readonly binaryOmitted: boolean;
  readonly fetchedAt: number;
  readonly terminal: boolean;
}

const MAX_PREVIEW_CACHE_ENTRIES = 32;
const RUNNING_PREVIEW_TTL_MS = 5_000;
const transcriptPreviewCache = new Map<string, CachedTranscriptPreview>();

function writePreviewCache(key: string, entry: CachedTranscriptPreview): void {
  if (transcriptPreviewCache.has(key)) {
    transcriptPreviewCache.delete(key);
  }
  transcriptPreviewCache.set(key, entry);
  while (transcriptPreviewCache.size > MAX_PREVIEW_CACHE_ENTRIES) {
    const oldestKey = transcriptPreviewCache.keys().next().value;
    if (oldestKey === undefined) break;
    transcriptPreviewCache.delete(oldestKey);
  }
}

function findTerminalTaskById(
  state: TerminalStoreState,
  taskId: string,
): BackgroundTaskSummary__Output | null {
  const cleanId = taskId.trim();
  if (!cleanId) return null;

  for (const task of state.tasks) {
    if (task.taskId === cleanId) return task;
  }
  for (const list of Object.values(state.sessionTasksBySessionId)) {
    for (const task of list) {
      if (task.taskId === cleanId) return task;
    }
  }
  for (const bucket of Object.values(state.byNode)) {
    for (const task of bucket.tasks) {
      if (task.taskId === cleanId) return task;
    }
    for (const list of Object.values(bucket.sessionTasksBySessionId)) {
      for (const task of list) {
        if (task.taskId === cleanId) return task;
      }
    }
  }
  return null;
}

function trimPreviewLines(raw: string, maxLines = 6): string {
  const normalized = raw.replace(/\r\n?/g, '\n').trimEnd();
  if (!normalized) return '';
  const lines = normalized.split('\n');
  if (lines.length <= maxLines) return normalized;
  return lines.slice(-maxLines).join('\n');
}

// ==============================
// 导出快捷终端引用悬浮卡片组件
// ==============================

/**
 * `[Renderer]` 面向 `shell:<task_id>` 行内芯片与链接的无头悬浮预览卡片。
 */
export function ShellRefHoverCard({
  taskId,
  label,
  targetNodeId,
  onOpenInTerminal,
  className,
}: ShellRefHoverCardProps) {
  const { t } = useAppTranslation('composer');
  const { t: tChat } = useAppTranslation('chat');
  const cleanTaskId = taskId.trim();
  const task = useTerminalStore((s) => findTerminalTaskById(s, cleanTaskId));
  const isRunning = isTaskStatusActive(task?.status);
  const isTerminal = isTaskStatusTerminal(task?.status);

  const cacheKey = `${(targetNodeId ?? '').trim() || 'default'}::${cleanTaskId}`;
  const initialCached = transcriptPreviewCache.get(cacheKey);
  const isCacheFresh = Boolean(
    initialCached &&
      (initialCached.terminal || Date.now() - initialCached.fetchedAt < RUNNING_PREVIEW_TTL_MS),
  );

  const [preview, setPreview] = React.useState<CachedTranscriptPreview | null>(
    isCacheFresh ? (initialCached ?? null) : null,
  );
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!cleanTaskId) return;
    const cached = transcriptPreviewCache.get(cacheKey);
    if (
      cached &&
      (cached.terminal || Date.now() - cached.fetchedAt < RUNNING_PREVIEW_TTL_MS)
    ) {
      setPreview(cached);
      return;
    }

    const baseClient = getVerdorClient();
    const cleanNode = (targetNodeId ?? '').trim();
    const client =
      cleanNode && typeof baseClient.forNode === 'function'
        ? baseClient.forNode(cleanNode)
        : baseClient;
    if (typeof client.getQuickShellTranscript !== 'function') {
      return;
    }

    let cancelled = false;
    setLoading(true);
    void client
      .getQuickShellTranscript({
        taskId: cleanTaskId,
        startLine: 1,
        lineCount: 24,
        maxBytes: 4096,
      })
      .then((res: GetQuickShellTranscriptResponse__Output) => {
        if (cancelled) return;
        const entry: CachedTranscriptPreview = {
          content: trimPreviewLines(res.content ?? '', 6),
          totalLines: Number(res.totalLines ?? 0) || 0,
          binaryOmitted: Boolean(res.binaryOmitted),
          fetchedAt: Date.now(),
          terminal: isTerminal,
        };
        writePreviewCache(cacheKey, entry);
        setPreview(entry);
      })
      .catch(() => {
        // 日志已被淘汰或旧核无此接口时仅展示摘要元信息，不弹出噪音报错。
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, cleanTaskId, isTerminal, targetNodeId]);

  const handleOpen = React.useCallback(() => {
    if (onOpenInTerminal) {
      onOpenInTerminal();
      return;
    }
    if (!cleanTaskId) return;
    useTerminalStore.getState().setActiveTask(cleanTaskId);
    const ui = useUiStore.getState();
    ui.openModuleInPane(0, 'terminal');
    ui.selectItemForSheet(0, cleanTaskId);
  }, [cleanTaskId, onOpenInTerminal]);

  const heading =
    task?.command?.trim() ||
    task?.title?.trim() ||
    label?.trim() ||
    t('quickShell.shellRefChipLabel');
  const totalLines = preview?.totalLines || task?.transcriptTotalLines || 0;
  const exitCode = task?.exitCode ?? 0;
  const statusLine = isRunning
    ? t('quickShell.shellRefHoverRunning')
    : t('quickShell.shellRefHoverExited', { code: exitCode, lines: totalLines });
  const isFailure = !isRunning && isTerminal && exitCode !== 0;

  return (
    <div
      data-slot="shell-ref-hover-card"
      data-task-id={cleanTaskId}
      className={cn(
        'popover-glass w-[min(368px,calc(100vw-24px))] max-w-[368px] overflow-hidden rounded-xl border border-[var(--popover-border,var(--border))] p-3 text-left text-[12px] text-popover-foreground select-none',
        className,
      )}
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden="true"
          className={cn(
            'mt-0.5 inline-flex shrink-0 items-center justify-center',
            isFailure
              ? 'text-destructive'
              : isRunning
                ? 'text-[var(--verdor-amber)]'
                : 'text-[var(--label-session,var(--emphasis))]',
          )}
        >
          <SquareTerminal className="size-4" strokeWidth={1.75} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-mono text-[12px] font-medium leading-[1.35] text-foreground">
            {heading}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-[1.35] text-muted-foreground">
            <span
              className={cn(
                'tabular-nums',
                isFailure && 'text-destructive',
                isRunning && 'text-[var(--verdor-amber)]',
              )}
            >
              {statusLine}
            </span>
          </div>
        </div>
      </div>

      {preview?.binaryOmitted ? (
        <div className="mt-2 rounded-lg bg-muted/55 px-2.5 py-2 text-[11px] text-muted-foreground">
          {tChat('nativeTools.quickShell.binaryOmittedHint')}
        </div>
      ) : preview?.content ? (
        <pre className="mt-2 max-h-[120px] overflow-auto rounded-lg bg-muted/55 px-2.5 py-2 font-mono text-[11px] leading-[1.45] text-foreground/85 select-text whitespace-pre-wrap break-all">
          {preview.content}
        </pre>
      ) : loading ? (
        <div className="mt-2 rounded-lg bg-muted/40 px-2.5 py-2 text-[11px] text-muted-foreground">
          {tChat('nativeTools.quickShell.noOutputYet')}
        </div>
      ) : null}

      <div className="mt-2.5 flex justify-end">
        <button
          type="button"
          data-slot="shell-ref-hover-open"
          onClick={handleOpen}
          className="inline-flex h-6 items-center gap-1 rounded-md bg-foreground/[0.06] px-2 text-[11.5px] font-medium leading-none text-foreground tx-fast hover:bg-foreground/[0.11] cursor-pointer"
        >
          <span>{t('quickShell.shellRefHoverOpen')}</span>
          <ArrowUpRight className="-mr-0.5 size-3" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
