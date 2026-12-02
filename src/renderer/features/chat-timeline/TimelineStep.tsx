import * as React from 'react';
import {
  AlertCircle,
  ChevronDown,
  FileDiff,
  FileText,
  FolderOpen,
  Lightbulb,
  Loader2,
  Pencil,
  Search,
  Terminal,
  Wrench,
} from 'lucide-react';
import { CodeBlock } from '@/components/common/CodeBlock';
import {
  ACTIVITY_VERB_LABELS,
  type ActivityVerbKind,
  type MessageTimelineItem,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { formatDurationMs, truncatePath } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { DiffFlipCounter } from './DiffFlipCounter';

export const TIMELINE_MAX_DELAY_MS = 385;

export interface TimelineEnterMotionResult {
  readonly entering: boolean;
  readonly className: string | undefined;
  readonly style: React.CSSProperties | undefined;
  readonly onAnimationEnd: (event: React.AnimationEvent<HTMLDivElement>) => void;
}

/**
 * Shared progressive Gaussian-blur entrance hook enforcing design/0006 §5.2 GPU rules:
 * 1. Only applies `.tl-entering` & `--tl-delay` when `enterDelayMs !== null` and motion is active.
 * 2. Immediately strips `.tl-entering`, inline `will-change`, and `--tl-delay` inside `onAnimationEnd`
 *    so the element settles at `filter: none` and releases its GPU compositor layer.
 * 3. `reduced` automatically uses non-blurred fade via `globals.css`; `off` or `!isWindowVisible`
 *    skips the animation class completely with zero compositor cost.
 */
export function useTimelineEnterMotion(enterDelayMs: number | null): TimelineEnterMotionResult {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);

  const shouldStart =
    enterDelayMs !== null && resolvedMotionMode !== 'off' && isWindowVisible;

  const [entering, setEntering] = React.useState<boolean>(shouldStart);
  const clampedDelay =
    enterDelayMs !== null
      ? Math.min(Math.max(0, Math.round(enterDelayMs)), TIMELINE_MAX_DELAY_MS)
      : 0;

  React.useEffect(() => {
    if (resolvedMotionMode === 'off' || !isWindowVisible) {
      setEntering(false);
    }
  }, [resolvedMotionMode, isWindowVisible]);

  // Safety fallback timer so an interrupted animation never leaves an element stuck invisible.
  React.useEffect(() => {
    if (!entering) return;
    const durationMs = resolvedMotionMode === 'reduced' ? 160 : 280;
    const timer = window.setTimeout(() => {
      setEntering(false);
    }, clampedDelay + durationMs + 80);
    return () => window.clearTimeout(timer);
  }, [entering, clampedDelay, resolvedMotionMode]);

  const onAnimationEnd = React.useCallback((event: React.AnimationEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    event.currentTarget.classList.remove('tl-entering');
    event.currentTarget.style.willChange = '';
    event.currentTarget.style.removeProperty('--tl-delay');
    setEntering(false);
  }, []);

  const style = React.useMemo<React.CSSProperties | undefined>(() => {
    if (!entering) return undefined;
    return { '--tl-delay': `${clampedDelay}ms` } as React.CSSProperties;
  }, [entering, clampedDelay]);

  return {
    entering,
    className: entering ? 'tl-entering' : undefined,
    style,
    onAnimationEnd,
  };
}

export type TimelineStepItem =
  | { readonly kind: 'thinking'; readonly item: MessageTimelineItem; readonly isActive: boolean }
  | { readonly kind: 'tool_call'; readonly item: ToolCallTimelineItem };

export interface TimelineStepProps {
  step: TimelineStepItem;
  showConnector: boolean;
  /** `null` skips progressive entrance (e.g. hydrated history or virtualized scroll reuse). */
  enterDelayMs: number | null;
  onOpenDiff?: (filePath?: string) => void;
  className?: string;
}

function renderVerbIcon(
  verb: ActivityVerbKind,
  isRunning: boolean,
  isError: boolean,
): React.ReactNode {
  if (isError) {
    return <AlertCircle className="size-3.5 text-destructive" strokeWidth={1.75} />;
  }
  if (isRunning) {
    return <Loader2 className="size-3.5 spin-slow text-primary" strokeWidth={1.75} />;
  }
  switch (verb) {
    case 'thinking':
      return <Lightbulb className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    case 'read':
      return <FileText className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    case 'search':
      return <Search className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    case 'edit':
      return <Pencil className="size-3.5 text-primary" strokeWidth={1.75} />;
    case 'exec':
      return <Terminal className="size-3.5 text-primary" strokeWidth={1.75} />;
    default:
      return <Wrench className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
  }
}

function formatInputPreview(inputJson: string): string {
  const trimmed = (inputJson || '').trim();
  if (!trimmed) return '';
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return trimmed;
  }
}

function estimateThinkingDurationLabel(text: string): string {
  const len = text.trim().length;
  if (len === 0) return '';
  const approxSec = Math.max(0.4, Math.min(28, len / 180));
  return `${approxSec.toFixed(1)} 秒`;
}

/**
 * Unified single-line collapsible ActivityTimeline step (`design/0006 §3.2`):
 * `[14px lucide icon] + [paired verb] + [target path/command] + [meta or DiffFlipCounter]`
 * Connected by a left `1px bg-border` hairline — never wrapped in heavy tool cards.
 */
export const TimelineStep = React.memo(function TimelineStep({
  step,
  showConnector,
  enterDelayMs,
  onOpenDiff,
  className,
}: TimelineStepProps) {
  const [expanded, setExpanded] = React.useState(false);
  const motion = useTimelineEnterMotion(enterDelayMs);

  if (step.kind === 'thinking') {
    const { item, isActive } = step;
    const verbText = isActive
      ? ACTIVITY_VERB_LABELS.thinking.active
      : ACTIVITY_VERB_LABELS.thinking.done;
    const hasDetails = item.text.trim().length > 0;
    const durationHint = !isActive ? estimateThinkingDurationLabel(item.text) : '';

    return (
      <div
        role="listitem"
        data-slot="timeline-step"
        data-step-verb="thinking"
        style={motion.style}
        onAnimationEnd={motion.onAnimationEnd}
        className={cn('group flex gap-3', motion.className, className)}
      >
        <div className="flex w-5 shrink-0 flex-col items-center">
          <div className="mt-[3px] flex size-5 items-center justify-center" aria-hidden="true">
            {renderVerbIcon('thinking', isActive, false)}
          </div>
          {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
        </div>

        <div className={cn('min-w-0 flex-1', showConnector ? 'pb-3.5' : 'pb-0.5')}>
          <button
            type="button"
            disabled={!hasDetails}
            onClick={() => hasDetails && setExpanded((prev) => !prev)}
            aria-expanded={hasDetails ? expanded : undefined}
            className={cn(
              'flex items-center gap-1.5 text-[13.5px] text-muted-foreground tx-fast',
              hasDetails && 'cursor-pointer hover:text-foreground',
            )}
          >
            <span className={cn('font-medium', isActive ? 'text-primary' : 'text-foreground/85')}>
              {verbText}
            </span>
            {durationHint ? <span className="text-[12.5px] tabular">{durationHint}</span> : null}
            {hasDetails ? (
              <ChevronDown
                className={cn(
                  'size-3.5 opacity-70 transition-transform duration-150',
                  expanded && 'rotate-180',
                )}
                strokeWidth={1.75}
              />
            ) : null}
          </button>

          {expanded && hasDetails ? (
            <div className="mt-2 whitespace-pre-wrap pl-0.5 text-[13px] leading-relaxed text-muted-foreground">
              {item.text}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  const tool = step.item;
  const isRunning = tool.status === 'running';
  const verb = tool.activity.verb;
  const verbText = isRunning ? tool.activity.verbLabel.active : tool.activity.verbLabel.done;
  const targetText =
    verb === 'read' || verb === 'edit'
      ? truncatePath(tool.activity.target, 64)
      : tool.activity.target;

  const durationText = !isRunning ? formatDurationMs(tool.durationMs) : '';
  const diffStats = tool.diffStats ?? tool.activity.diffStats;
  const filePath = tool.activity.filePath;
  const outputText = tool.output.trim();
  const inputText = formatInputPreview(tool.inputJson);
  const hasDetails = Boolean(outputText || inputText);

  const outputLineCount = outputText ? outputText.split('\n').length : 0;

  return (
    <div
      role="listitem"
      data-slot="timeline-step"
      data-step-verb={verb}
      style={motion.style}
      onAnimationEnd={motion.onAnimationEnd}
      className={cn('group flex gap-3', motion.className, className)}
    >
      <div className="flex w-5 shrink-0 flex-col items-center">
        <div className="mt-[3px] flex size-5 items-center justify-center" aria-hidden="true">
          {renderVerbIcon(verb, isRunning, tool.isError)}
        </div>
        {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
      </div>

      <div className={cn('min-w-0 flex-1', showConnector ? 'pb-3.5' : 'pb-0.5')}>
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={!hasDetails}
            onClick={() => hasDetails && setExpanded((prev) => !prev)}
            aria-expanded={hasDetails ? expanded : undefined}
            className={cn(
              'flex min-w-0 flex-1 items-center gap-2 text-left text-[13.5px] tx-fast',
              hasDetails && 'cursor-pointer hover:text-foreground',
            )}
          >
            <span
              className={cn(
                'shrink-0 font-medium',
                tool.isError
                  ? 'text-destructive'
                  : isRunning
                    ? 'text-primary'
                    : verb === 'read' || verb === 'search'
                      ? 'text-foreground/85'
                      : 'text-foreground',
              )}
            >
              {verbText}
            </span>
            {targetText ? (
              <span
                title={tool.activity.target}
                className="truncate font-mono text-[12.5px] text-muted-foreground"
              >
                {targetText}
              </span>
            ) : null}
            {tool.isError ? (
              <span className="shrink-0 text-[12px] text-destructive">失败</span>
            ) : null}
            {durationText ? (
              <span className="shrink-0 text-[12px] text-muted-foreground/80 tabular">
                {durationText}
              </span>
            ) : null}
            {hasDetails ? (
              <ChevronDown
                className={cn(
                  'size-3.5 shrink-0 text-muted-foreground/80 transition-transform duration-150',
                  expanded && 'rotate-180',
                )}
                strokeWidth={1.75}
              />
            ) : null}
          </button>

          {diffStats ? (
            <DiffFlipCounter
              added={diffStats.added}
              removed={diffStats.removed}
              filePath={filePath}
              onOpenDiff={onOpenDiff}
            />
          ) : filePath && (verb === 'edit' || verb === 'read') ? (
            <button
              type="button"
              data-open-diff={verb === 'edit' ? 'true' : undefined}
              data-open-file={verb === 'read' ? 'true' : undefined}
              onClick={(e) => {
                e.stopPropagation();
                if (verb === 'edit') {
                  if (onOpenDiff) {
                    onOpenDiff(filePath);
                  } else {
                    useWorkspaceStore.getState().openRightSideForDiff(filePath, 0);
                  }
                } else {
                  useWorkspaceStore.getState().openRightSideForFile(filePath, 0);
                }
              }}
              title={verb === 'edit' ? `在右侧查看 ${filePath} 变更` : `在右侧预览 ${filePath}`}
              aria-label={verb === 'edit' ? `在右侧查看 ${filePath} 变更` : `在右侧预览 ${filePath}`}
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity tx-fast cursor-pointer group-hover:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100"
            >
              {verb === 'edit' ? (
                <FileDiff className="size-3.5" strokeWidth={1.75} />
              ) : (
                <FolderOpen className="size-3.5" strokeWidth={1.75} />
              )}
            </button>
          ) : null}
        </div>

        {expanded && hasDetails ? (
          <div className="mt-2 space-y-2">
            {outputText ? (
              outputLineCount > 12 ? (
                <CodeBlock
                  code={outputText}
                  filename={filePath || tool.toolName}
                  showLineNumbers={false}
                  collapseThreshold={80}
                />
              ) : (
                <pre
                  className={cn(
                    'overflow-x-auto rounded-lg bg-muted/60 px-3 py-2 font-mono text-[12px] leading-[1.6] whitespace-pre-wrap',
                    tool.isError ? 'text-destructive' : 'text-muted-foreground',
                  )}
                >
                  {outputText}
                </pre>
              )
            ) : null}

            {!outputText && inputText ? (
              <pre className="overflow-x-auto rounded-lg bg-muted/60 px-3 py-2 font-mono text-[12px] leading-[1.6] text-muted-foreground whitespace-pre-wrap">
                {inputText}
              </pre>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
});
