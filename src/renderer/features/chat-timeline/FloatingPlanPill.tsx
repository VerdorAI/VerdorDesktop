import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import { AlertCircle, Check, ChevronDown, ChevronUp, ListChecks, Minus } from 'lucide-react';
import {
  DockedRim,
  DockedRimBody,
  DockedRimTrigger,
} from '@/components/ui/docked-rim';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import type { TimelineItem } from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出计划条目类型、提取器与组件属性
// ==============================

/** ACP / 会话执行计划步骤五态枚举（兼容 `update_steps` 的 `done` / `skipped` / `failed`）。 */
export type FloatingPlanEntryStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'skipped'
  | 'failed';

/**
 * 单条执行计划步骤结构（兼容 ACP `PlanEntry` 覆盖式快照语义）。
 */
export interface FloatingPlanEntry {
  /** 可选步骤唯一标识。 */
  readonly id?: string;
  /** 步骤展示文案（单行摘要与清单正文）。 */
  readonly content: string;
  /** 当前步骤执行状态。 */
  readonly status: FloatingPlanEntryStatus;
  /** 可选优先级标注（如 `'high'` / `'medium'` / `'low'`）。 */
  readonly priority?: string;
}

/**
 * {@link FloatingPlanPill} 顶部悬浮执行计划胶囊组件属性。
 */
export interface FloatingPlanPillProps {
  /** 待展示的有序执行计划步骤列表；空数组时组件不渲染。 */
  readonly entries: readonly FloatingPlanEntry[];
  /** 可选受控 Popover 展开状态（便于单测或外部联动）。 */
  readonly open?: boolean;
  /** Popover 展开/收起状态变更回调。 */
  readonly onOpenChange?: (open: boolean) => void;
  /** 附加到顶部居中悬浮外层容器的样式类名。 */
  readonly className?: string;
}

/**
 * {@link DockedPlanRimBar} 附着于输入卡片顶沿的向上展开式计划轨属性。
 */
export interface DockedPlanRimBarProps {
  /** 待展示的有序执行计划步骤列表；空数组时组件不渲染。 */
  readonly entries: readonly FloatingPlanEntry[];
  /** 可选受控展开状态（便于单测或外部联动）。 */
  readonly open?: boolean;
  /** 展开/收起状态变更回调。 */
  readonly onOpenChange?: (open: boolean) => void;
  /**
   * 是否以纯内容模式渲染（不自包 {@link DockedRim} 外壳，交由 `ComposerBar` 一体化顶沿托盘壳体统一承载，`BUG 0129`）。
   *
   * @defaultValue false
   */
  readonly bare?: boolean;
  /** 附加到顶沿计划轨容器的样式类名。 */
  readonly className?: string;
}

function summarizePlanEntries(entries: readonly FloatingPlanEntry[]) {
  const total = entries.length;
  let completed = 0;
  let skipped = 0;
  let failed = 0;
  let pending = 0;
  let inProgressCount = 0;
  let activeStep: FloatingPlanEntry | undefined;
  let failedStep: FloatingPlanEntry | undefined;
  for (const entry of entries) {
    if (entry.status === 'completed') {
      completed += 1;
    } else if (entry.status === 'skipped') {
      skipped += 1;
    } else if (entry.status === 'failed') {
      failed += 1;
      if (!failedStep) failedStep = entry;
    } else if (entry.status === 'in_progress') {
      inProgressCount += 1;
      if (!activeStep) activeStep = entry;
    } else {
      pending += 1;
    }
  }
  const effectiveTotal = total - skipped;
  const allSkipped = total > 0 && skipped === total;
  const hasFailed = failed > 0;
  const allDone = completed > 0 && failed === 0 && pending === 0 && inProgressCount === 0;
  const fallbackStep =
    activeStep ??
    failedStep ??
    entries.find((e) => e.status === 'pending') ??
    entries[entries.length - 1];
  return {
    doneCount: completed,
    totalCount: effectiveTotal > 0 ? effectiveTotal : total,
    entryCount: total,
    inProgressCount,
    allDone,
    allSkipped,
    hasFailed,
    currentStep: fallbackStep,
  };
}

const PLAN_TOOL_NAME_RE =
  /(?:^|[\s_.:/-])(plan|update_plan|plan_update|update_steps|set_steps|todo_write|write_todos|todowrite|set_plan)(?:$|[\s_.:/-])/i;

function normalizePlanStatus(raw: unknown): FloatingPlanEntryStatus {
  if (typeof raw !== 'string') return 'pending';
  const s = raw.trim().toLowerCase();
  if (s === 'completed' || s === 'done' || s === 'finished' || s === 'success') {
    return 'completed';
  }
  if (s === 'in_progress' || s === 'in-progress' || s === 'inprogress' || s === 'running' || s === 'active') {
    return 'in_progress';
  }
  if (s === 'skipped' || s === 'skip' || s === 'omitted' || s === 'cancelled' || s === 'canceled') {
    return 'skipped';
  }
  if (s === 'failed' || s === 'fail' || s === 'error' || s === 'errored') {
    return 'failed';
  }
  return 'pending';
}

function parsePlanEntriesCandidate(raw: unknown): {
  readonly recognized: boolean;
  readonly entries: FloatingPlanEntry[];
} {
  if (!raw || typeof raw !== 'object') {
    return { recognized: false, entries: [] };
  }
  const obj = raw as Record<string, unknown>;
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(obj.entries)
      ? obj.entries
      : Array.isArray(obj.plan)
        ? obj.plan
        : Array.isArray(obj.steps)
          ? obj.steps
          : Array.isArray(obj.todos)
            ? obj.todos
            : null;

  if (!list) {
    return { recognized: false, entries: [] };
  }

  const result: FloatingPlanEntry[] = [];
  for (let idx = 0; idx < list.length; idx++) {
    const item = list[idx];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const content =
      typeof rec.content === 'string'
        ? rec.content.trim()
        : typeof rec.title === 'string'
          ? rec.title.trim()
          : typeof rec.text === 'string'
            ? rec.text.trim()
            : typeof rec.step === 'string'
              ? rec.step.trim()
              : '';
    if (!content) continue;
    result.push({
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `plan-${idx}`,
      content,
      status: normalizePlanStatus(rec.status ?? rec.state),
      ...(typeof rec.priority === 'string' && rec.priority.trim()
        ? { priority: rec.priority.trim() }
        : {}),
    });
  }
  return { recognized: true, entries: result };
}

function parsePlanEntriesFromPlainText(rawText: string): FloatingPlanEntry[] {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const result: FloatingPlanEntry[] = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx].trim();
    if (!line) continue;

    // 匹配 Markdown 任务项：- [x] / - [-] / - [~] / - [ ]
    const checkboxMatch = line.match(/^(?:[-*+]\s+|\d+\.\s+)?\[([ xX\-~✓✔])\]\s+(.+)$/);
    if (checkboxMatch) {
      const mark = checkboxMatch[1];
      const content = checkboxMatch[2].trim();
      if (!content) continue;
      const status: FloatingPlanEntryStatus =
        mark === 'x' || mark === 'X' || mark === '✓' || mark === '✔'
          ? 'completed'
          : mark === '-' || mark === '~'
            ? 'in_progress'
            : 'pending';
      result.push({ id: `plan-txt-${idx}`, content, status });
      continue;
    }

    // 匹配结构化前缀：[completed] / [done] / [in_progress] / [pending] / [skipped] / [failed]
    const statusTagMatch = line.match(
      /^(?:[-*+]\s+|\d+\.\s+)?\[(completed|done|in_progress|in-progress|inprogress|pending|skipped|failed|error)\]\s+(.+)$/i,
    );
    if (statusTagMatch) {
      const content = statusTagMatch[2].trim();
      if (!content) continue;
      result.push({
        id: `plan-txt-${idx}`,
        content,
        status: normalizePlanStatus(statusTagMatch[1]),
      });
    }
  }

  return result;
}

/**
 * `[Renderer]` 从会话/轮次时间轴条目中提取最新一份全量覆盖的执行计划快照。
 *
 * @remarks
 * - 倒序扫描时间轴中由 ACP `Plan` / `update_plan` / `plan_update` / `todo_write` 等规划工具写入的载荷；
 * - **M06 空列表立即终止语义**：当最新计划事件显式提供空列表 `[]` 时立即停止向前扫描并返回 `[]`，
 *   绝不穿透回显已被清空的历史旧计划；
 * - 同时兼容 JSON 结构化条目与 `plan_update` Markdown 任务文本行。
 *
 * @param items - 当前会话的时间轴条目列表
 * @returns 归一化后的只读计划条目数组；无计划数据或最新快照为空时返回空数组
 */
export function extractSessionPlanEntries(
  items: readonly TimelineItem[],
): FloatingPlanEntry[] {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.kind === 'system' && item.noticeCode === 'plan_update') {
      const rawNotice = (
        item.noticeFallbackMessage ??
        item.text.replace(/^\[[a-z]+\]\s*/i, '')
      ).trim();
      if (!rawNotice) return [];
      return parsePlanEntriesFromPlainText(rawNotice);
    }
    if (item.kind !== 'tool_call') continue;
    if (item.isError) continue;
    if (!PLAN_TOOL_NAME_RE.test(item.toolName || '')) continue;

    for (const rawPayload of [item.output, item.inputJson]) {
      const trimmed = (rawPayload || '').trim();
      if (!trimmed) continue;

      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          const parsed: unknown = JSON.parse(trimmed);
          const candidate = parsePlanEntriesCandidate(parsed);
          if (candidate.recognized) {
            // M06：无论数组非空还是显式空列表 `[]`，只要命中最新计划快照立即停止向前扫描
            return candidate.entries;
          }
        } catch {
          // 流式工具入参尚未闭合时安全忽略
        }
        continue;
      }

      const textEntries = parsePlanEntriesFromPlainText(trimmed);
      if (textEntries.length > 0) {
        return textEntries;
      }
    }
  }
  return [];
}

/**
 * {@link FloatingPlanListContent} 计划 Popover 内部清单组件属性。
 */
export interface FloatingPlanListContentProps {
  readonly entries: readonly FloatingPlanEntry[];
  readonly doneCount: number;
  readonly totalCount: number;
  readonly allDone: boolean;
  readonly hasFailed?: boolean;
  readonly allSkipped?: boolean;
}

/**
 * `[Renderer]` 顶部悬浮执行计划 Popover 内部完整步骤清单（完成划除 / 进行中呼吸高亮 / 待办置灰 / 已跳过斜体 / 失败警示）。
 */
export const FloatingPlanListContent = React.memo(function FloatingPlanListContent({
  entries,
  doneCount,
  totalCount,
  allDone,
  hasFailed,
  allSkipped,
}: FloatingPlanListContentProps) {
  const { t } = useAppTranslation('chat');
  const resolvedHasFailed = hasFailed ?? entries.some((entry) => entry.status === 'failed');
  const resolvedAllSkipped =
    allSkipped ?? (entries.length > 0 && entries.every((entry) => entry.status === 'skipped'));
  return (
    <div data-slot="floating-plan-list-content" className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-muted-foreground">
          <ListChecks className="size-3.5 text-lapis" strokeWidth={1.8} />
          <span>{t('plan.title')}</span>
          <span className="font-mono text-[11px] tabular">
            {doneCount}/{totalCount}
          </span>
        </div>
        {allDone ? (
          <span className="text-[11px] font-medium text-primary">{t('plan.allDone')}</span>
        ) : resolvedHasFailed ? (
          <span className="text-[11px] font-medium text-destructive">{t('plan.hasFailed')}</span>
        ) : resolvedAllSkipped ? (
          <span className="text-[11px] text-muted-foreground">{t('plan.allSkipped')}</span>
        ) : (
          <span className="text-[11px] text-muted-foreground">{t('plan.inProgress')}</span>
        )}
      </div>

      <div
        role="list"
        aria-label={t('plan.stepsAria')}
        className="max-h-[320px] space-y-2 overflow-y-auto pl-0.5"
      >
        {entries.map((entry, idx) => {
          const isCompleted = entry.status === 'completed';
          const isInProgress = entry.status === 'in_progress';
          const isSkipped = entry.status === 'skipped';
          const isFailed = entry.status === 'failed';
          return (
            <div
              key={entry.id || `step-${idx}`}
              role="listitem"
              data-slot="floating-plan-step"
              data-step-status={entry.status}
              className={cn(
                'flex items-start gap-2.5 leading-snug',
                isCompleted
                  ? 'text-muted-foreground line-through decoration-muted-foreground/45'
                  : isSkipped
                    ? 'italic text-muted-foreground/70'
                    : isFailed
                      ? 'font-medium text-destructive'
                      : isInProgress
                        ? 'font-medium text-foreground'
                        : 'text-muted-foreground/85',
              )}
            >
              <span
                className="mt-0.5 flex size-4 shrink-0 items-center justify-center"
                aria-hidden="true"
              >
                {isCompleted ? (
                  <Check className="size-3.5 text-primary" strokeWidth={2.2} />
                ) : isSkipped ? (
                  <Minus className="size-3.5 text-muted-foreground/65" strokeWidth={2} />
                ) : isFailed ? (
                  <AlertCircle className="size-3.5 text-destructive" strokeWidth={2} />
                ) : isInProgress ? (
                  <span className="size-2 rounded-full bg-primary dot-running" />
                ) : (
                  <span className="size-2 rounded-full border border-muted-foreground/50" />
                )}
              </span>
              <span className="min-w-0 flex-1 break-words">{entry.content}</span>
              {isSkipped ? (
                <span className="shrink-0 text-[10.5px] not-italic text-muted-foreground/75">
                  {t('plan.stepSkipped')}
                </span>
              ) : isFailed ? (
                <span className="shrink-0 text-[10.5px] text-destructive/90">
                  {t('plan.stepFailed')}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
});

// ==============================
// 导出顶部悬浮执行计划胶囊组件
// ==============================

/**
 * `[Renderer]` 悬浮于对话主区顶部中央的单行执行计划胶囊（`design/0019 §5.2`）。
 *
 * @remarks
 * - **不打断阅读流**：以 `pointer-events-none absolute top-2.5 inset-x-0 z-20 flex justify-center`
 *   悬浮在消息流上方，不再在消息气泡间插入笨重大卡；
 * - **原生复用 `@base-ui/react/popover`**：常态单行呈现呼吸点/对勾、`计划`、当前步骤摘要与 `done/total`；
 *   点击向下展开完整步骤清单，并在开合时向 `useUiStore` 广播遮挡计数以保护 `WebContentsView`；
 * - **Hook 顺序严格合规**：所有 React Hook 均声明在任何早期 `return` 之前（遵循 `incidents/0004`）。
 */
export const FloatingPlanPill = React.memo(function FloatingPlanPill({
  entries,
  open: controlledOpen,
  onOpenChange,
  className,
}: FloatingPlanPillProps) {
  const { t } = useAppTranslation('chat');
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false);
  const popoverWasOpenRef = React.useRef(false);

  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;

  const syncPopoverOcclusion = React.useCallback((nextOpen: boolean) => {
    if (popoverWasOpenRef.current !== nextOpen) {
      popoverWasOpenRef.current = nextOpen;
      useUiStore.getState().setPopoverOpen(nextOpen);
    }
  }, []);

  React.useEffect(() => {
    return () => {
      if (popoverWasOpenRef.current) {
        popoverWasOpenRef.current = false;
        useUiStore.getState().setPopoverOpen(false);
      }
    };
  }, []);

  // 当计划条目被清空时主动复位 Popover 遮挡计数
  React.useEffect(() => {
    if (entries.length === 0 && popoverWasOpenRef.current) {
      syncPopoverOcclusion(false);
      if (!isControlled) {
        setUncontrolledOpen(false);
      }
    }
  }, [entries.length, isControlled, syncPopoverOcclusion]);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(nextOpen);
      }
      syncPopoverOcclusion(nextOpen);
      onOpenChange?.(nextOpen);
    },
    [isControlled, onOpenChange, syncPopoverOcclusion],
  );

  const {
    doneCount,
    totalCount,
    entryCount,
    inProgressCount,
    allDone,
    allSkipped,
    hasFailed,
    currentStep,
  } = React.useMemo(() => summarizePlanEntries(entries), [entries]);

  if (entryCount === 0) {
    return null;
  }

  const summaryText =
    currentStep?.content
      ? inProgressCount > 1
        ? `${currentStep.content} · ${t('plan.parallelSuffix', { count: inProgressCount })}`
        : currentStep.content
      : t('plan.runningFallback');

  return (
    <div
      data-slot="floating-plan-pill-container"
      className={cn(
        'pointer-events-none absolute top-2.5 inset-x-0 z-20 flex justify-center px-3',
        className,
      )}
    >
      <Popover.Root open={open} onOpenChange={handleOpenChange}>
        <Popover.Trigger
          data-slot="floating-plan-pill"
          data-plan-completed={allDone ? 'true' : 'false'}
          data-plan-open={open ? 'true' : 'false'}
          style={{ boxShadow: 'var(--shadow-popover)' }}
          className="pointer-events-auto inline-flex max-w-[min(520px,calc(100vw-32px))] items-center gap-2 rounded-full border border-border/85 bg-card/98 px-3.5 py-1.5 text-[12px] text-foreground tx-fast cursor-pointer hover:border-primary/45 hover:bg-card"
        >
          {allDone ? (
            <Check
              data-slot="plan-all-done-icon"
              className="size-3.5 shrink-0 text-primary"
              strokeWidth={2.2}
            />
          ) : hasFailed && inProgressCount === 0 ? (
            <AlertCircle
              data-slot="plan-failed-icon"
              className="size-3.5 shrink-0 text-destructive"
              strokeWidth={2}
            />
          ) : allSkipped ? (
            <Minus
              data-slot="plan-skipped-icon"
              className="size-3.5 shrink-0 text-muted-foreground"
              strokeWidth={2}
            />
          ) : (
            <span
              data-slot="plan-running-dot"
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full bg-primary dot-running"
            />
          )}

          <span className="shrink-0 font-medium text-foreground/90">{t('plan.shortLabel')}</span>

          <span
            data-slot="plan-current-summary"
            className="truncate text-muted-foreground"
            title={summaryText}
          >
            {summaryText}
          </span>

          <span
            data-slot="plan-progress-count"
            className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-foreground/85 tabular"
          >
            {doneCount}/{totalCount}
          </span>

          <ChevronDown
            className={cn(
              'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
              open && 'rotate-180',
            )}
            strokeWidth={1.75}
          />
        </Popover.Trigger>

        <Popover.Portal>
          <Popover.Positioner
            side="bottom"
            align="center"
            sideOffset={8}
            collisionPadding={12}
            className="z-[var(--z-popover)] outline-none"
          >
            <Popover.Popup
              data-slot="floating-plan-popover"
              className="popover-glass w-[min(440px,calc(100vw-24px))] rounded-xl border border-border p-3.5 text-[12.5px] text-popover-foreground outline-none"
            >
              <FloatingPlanListContent
                entries={entries}
                doneCount={doneCount}
                totalCount={totalCount}
                allDone={allDone}
                hasFailed={hasFailed}
                allSkipped={allSkipped}
              />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
});

/**
 * `[Renderer]` 停靠于输入卡片顶沿的向上展开式执行计划轨。
 *
 * @remarks
 * 承接会话执行计划展示，避免再在顶沿与时间轴内嵌审批卡重复堆叠状态条：
 * - 收起态仅占单行紧凑高度，展示「计划 · 当前步摘要 | done/total」；
 * - 点击顶沿条或触发器时在输入卡片正上方平滑展开完整编号清单（复用 {@link FloatingPlanListContent}），支持按 `Escape` 收起；
 * - 无计划条目时零高度隐藏。
 */
export const DockedPlanRimBar = React.memo(function DockedPlanRimBar({
  entries,
  open: controlledOpen,
  onOpenChange,
  bare = false,
  className,
}: DockedPlanRimBarProps) {
  const { t } = useAppTranslation('chat');
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(nextOpen);
      }
      onOpenChange?.(nextOpen);
    },
    [isControlled, onOpenChange],
  );

  React.useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handleOpenChange(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [handleOpenChange, open]);

  const {
    doneCount,
    totalCount,
    entryCount,
    inProgressCount,
    allDone,
    allSkipped,
    hasFailed,
    currentStep,
  } = React.useMemo(() => summarizePlanEntries(entries), [entries]);

  if (entryCount === 0) {
    return null;
  }

  const summaryText =
    currentStep?.content
      ? inProgressCount > 1
        ? `${currentStep.content} · ${t('plan.parallelSuffix', { count: inProgressCount })}`
        : currentStep.content
      : t('plan.runningFallback');

  const innerContent = (
    <>
      <VelvetCollapse open={open} lazyMount>
        <DockedRimBody data-slot="docked-plan-body">
          <FloatingPlanListContent
            entries={entries}
            doneCount={doneCount}
            totalCount={totalCount}
            allDone={allDone}
            hasFailed={hasFailed}
            allSkipped={allSkipped}
          />
        </DockedRimBody>
      </VelvetCollapse>

      <DockedRimTrigger
        data-slot="docked-plan-trigger"
        aria-expanded={open}
        onClick={() => handleOpenChange(!open)}
      >
        <span className="flex min-w-0 items-center gap-2">
          {allDone ? (
            <Check
              data-slot="docked-plan-all-done-icon"
              className="size-3.5 shrink-0 text-primary"
              strokeWidth={2.2}
              aria-hidden="true"
            />
          ) : hasFailed && inProgressCount === 0 ? (
            <AlertCircle
              data-slot="docked-plan-failed-icon"
              className="size-3.5 shrink-0 text-destructive"
              strokeWidth={2}
              aria-hidden="true"
            />
          ) : allSkipped ? (
            <Minus
              data-slot="docked-plan-skipped-icon"
              className="size-3.5 shrink-0 text-muted-foreground"
              strokeWidth={2}
              aria-hidden="true"
            />
          ) : (
            <span
              data-slot="docked-plan-running-dot"
              aria-hidden="true"
              className="size-1.5 shrink-0 rounded-full bg-primary dot-running"
            />
          )}
          <span className="shrink-0 font-medium text-foreground/90">{t('plan.shortLabel')}</span>
          <span className="text-muted-foreground/55" aria-hidden="true">
            ·
          </span>
          <span
            data-slot="docked-plan-current-summary"
            className="min-w-0 truncate text-muted-foreground"
            title={summaryText}
          >
            {summaryText}
          </span>
        </span>

        <span className="flex shrink-0 items-center gap-2">
          <span
            data-slot="docked-plan-progress-count"
            className="rounded-full bg-background/80 px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-foreground/85 tabular"
          >
            {doneCount}/{totalCount}
          </span>
          <ChevronUp
            className={cn(
              'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
              open && 'rotate-180',
            )}
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </span>
      </DockedRimTrigger>
    </>
  );

  if (bare) {
    return (
      <div
        data-slot="docked-plan-rim-bar"
        data-plan-open={open ? 'true' : 'false'}
        data-plan-completed={allDone ? 'true' : 'false'}
        className={className}
      >
        {innerContent}
      </div>
    );
  }

  return (
    <DockedRim
      data-slot="docked-plan-rim-bar"
      data-plan-open={open ? 'true' : 'false'}
      data-plan-completed={allDone ? 'true' : 'false'}
      className={className}
    >
      {innerContent}
    </DockedRim>
  );
});
