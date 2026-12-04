import * as React from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronsUpDown,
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
import { VerdorMarkdown } from '@/components/markdown';
import {
  ACTIVITY_VERB_LABELS,
  type ActivityVerbKind,
  type MessageTimelineItem,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { LinkHoverCard, classifyLinkTarget } from '@/features/link-preview';
import { useTerminalTasks } from '@/features/terminal/useTerminalTasks';
import { formatDurationMs, truncatePath } from '@/lib/format';
import { cn } from '@/lib/utils';
import { formatProjectPathDisplay, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { DiffFlipCounter } from './DiffFlipCounter';

// ==============================
// 导出常量、工具识别与 Hook 契约
// ==============================

/** 单个时间轴步骤允许调度入场交错动画的最大延迟上限（毫秒）。 */
export const TIMELINE_MAX_DELAY_MS = 385;

const COMPACT_TOOL_NAME_RE = /(?:^|[_.:-])(compact|compress_context|context_compact|compact_context)(?:$|[_.:-])/i;

/**
 * 判断工具调用步骤是否属于上下文压缩刻度（`design/0019 §5.5`）。
 *
 * @remarks
 * `compact` 节点在时间轴中固化为不可展开的静态单行刻度，不提供折叠箭头或手风琴详情块。
 */
export function isCompactToolCall(tool: ToolCallTimelineItem): boolean {
  if (COMPACT_TOOL_NAME_RE.test(tool.toolName || '')) return true;
  const doneLabel = tool.activity.verbLabel?.done ?? '';
  return doneLabel.includes('压缩上下文');
}

/**
 * 尝试从编辑类工具调用的 `output` 或 `inputJson` 中提取 Unified Diff 补丁文本供 `<PatchDiff>` 渲染。
 */
export function extractPatchFromToolCall(tool: ToolCallTimelineItem): string | undefined {
  const candidates: string[] = [];
  if (tool.output?.trim()) {
    candidates.push(tool.output);
  }
  if (tool.inputJson?.trim()) {
    try {
      const parsed = JSON.parse(tool.inputJson) as Record<string, unknown>;
      for (const key of ['patch', 'diff', 'unified_diff', 'unifiedDiff']) {
        if (typeof parsed[key] === 'string' && parsed[key].trim()) {
          candidates.push(parsed[key]);
        }
      }
    } catch {
      // 忽略流式未闭合 JSON
    }
  }

  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (
      /^diff --git /m.test(trimmed) ||
      (/^---\s+/m.test(trimmed) && /^\+\+\+\s+/m.test(trimmed) && /^@@\s+/m.test(trimmed))
    ) {
      return trimmed;
    }
  }
  return undefined;
}

/**
 * {@link useTimelineEnterMotion} Hook 的返回状态与动画句柄。
 */
export interface TimelineEnterMotionResult {
  /** 是否仍处于入场动效激活窗口期。 */
  readonly entering: boolean;
  /** 入场期间附带的 `.tl-entering` CSS 类名；动画结束后为 `undefined`。 */
  readonly className: string | undefined;
  /** 携带 `--tl-delay` 自定义属性的内联样式对象；静止期为 `undefined`。 */
  readonly style: React.CSSProperties | undefined;
  /** 必须绑定到动画根元素上的稳定 `onAnimationEnd` 回调，用于主动释放 GPU 合成层。 */
  readonly onAnimationEnd: (event: React.AnimationEvent<HTMLDivElement>) => void;
}

/**
 * `[Renderer]` 管理时间轴条目渐进模糊入场动效与 GPU 合成层释放的自定义 Hook。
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

  // 安全兜底定时器：防止切后台或样式被中断导致元素长期滞留在透明不可见状态。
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

/**
 * {@link TimelineStep} 支持渲染的步骤负载辨析联合类型。
 */
export type TimelineStepItem =
  | { readonly kind: 'thinking'; readonly item: MessageTimelineItem; readonly isActive: boolean }
  | { readonly kind: 'tool_call'; readonly item: ToolCallTimelineItem };

/**
 * {@link TimelineStep} 组件的输入属性。
 */
export interface TimelineStepProps {
  /** 待渲染的单步活动数据（思考或工具调用）。 */
  step: TimelineStepItem;
  /** 是否在左侧图标下方继续绘制垂直 1px 时间轴连接线。 */
  showConnector: boolean;
  /** 渐进模糊入场交错延迟（毫秒）；传入 `null` 时跳过入场动画（如历史快照与虚拟滚动复用）。 */
  enterDelayMs: number | null;
  /** 点击 Diff 计数或编辑步骤跳转图标时的自定义回调。 */
  onOpenDiff?: (filePath?: string) => void;
  /** 附加到最外层 `role="listitem"` 节点的样式类名。 */
  className?: string;
}

// ==============================
// 导出活动时间轴步骤组件
// ==============================

/**
 * `[Renderer]` 统一的单行活动时间轴步骤组件（`design/0019 §5.4` & `§5.5`）。
 *
 * @remarks
 * - **`read` / `edit` 去展开化 + 右侧优先 HoverCard**：取消行内手风琴展开，文件路径与 `DiffFlipCounter`
 *   包裹在 `LinkHoverCard(defaultSide="right", defaultAlign="start")` 中，点击直达 Right Side，
 *   手机端 `<768px` 与粗指针自动禁显悬浮窗；
 * - **`compact` 静态单行刻度**：上下文压缩步骤无折叠按钮与展开态，仅展示单行等宽摘要；
 * - **Hook 顺序严格合规**：全部 React Hook 均位于任何条件 `return` 之前（遵循 `incidents/0004`）。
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
  const currentSession = useSessionStore((s) => s.view.session);
  const projectsById = useProjectStore((s) => s.projectsById);
  const workspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);

  const toolItem = step.kind === 'tool_call' ? step.item : null;
  const toolVerb = toolItem?.activity.verb;
  const rawFilePath = toolItem?.activity.filePath || (toolVerb === 'read' || toolVerb === 'edit' ? toolItem?.activity.target : '') || '';

  const formattedTarget = React.useMemo(() => {
    if (!toolItem || (toolVerb !== 'read' && toolVerb !== 'edit')) return null;
    return formatProjectPathDisplay(toolItem.activity.target, currentSession, projectsById);
  }, [toolItem, toolVerb, currentSession, projectsById]);

  const fileRoute = React.useMemo(() => {
    if (!rawFilePath || (toolVerb !== 'read' && toolVerb !== 'edit')) return null;
    const classified = classifyLinkTarget(rawFilePath);
    if (classified.kind === 'incomplete') return null;
    return classified;
  }, [rawFilePath, toolVerb]);

  const extractedPatch = React.useMemo(() => {
    if (!toolItem || toolVerb !== 'edit') return undefined;
    return extractPatchFromToolCall(toolItem);
  }, [toolItem, toolVerb]);

  const handleOpenRightSideFileOrDiff = React.useCallback(
    (e?: React.MouseEvent<HTMLElement>) => {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      if (!rawFilePath) return;
      if (toolVerb === 'edit') {
        if (onOpenDiff) {
          onOpenDiff(rawFilePath);
        } else {
          useWorkspaceStore.getState().openRightSideForDiff(rawFilePath, 0);
        }
        return;
      }
      useWorkspaceStore.getState().openRightSideForFile(rawFilePath, 0);
    },
    [rawFilePath, toolVerb, onOpenDiff],
  );

  // 分支 1：深度推理 / 思考步骤（保留轻量折叠）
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
            <div className="mt-2 pl-0.5">
              <VerdorMarkdown
                profile="chat-thinking"
                content={item.text}
                isStreaming={isActive}
              />
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  const tool = step.item;
  const isRunning = tool.status === 'running';
  const verb = tool.activity.verb;

  // 分支 2：上下文压缩节点（固化为静态不可展开单行刻度）
  if (isCompactToolCall(tool)) {
    const compactSummary = deriveCompactSingleLineSummary(tool);
    return (
      <div
        role="listitem"
        data-slot="timeline-step"
        data-step-verb="compact"
        data-step-expandable="false"
        style={motion.style}
        onAnimationEnd={motion.onAnimationEnd}
        className={cn('group flex gap-3', motion.className, className)}
      >
        <div className="flex w-5 shrink-0 flex-col items-center">
          <div className="mt-[3px] flex size-5 items-center justify-center" aria-hidden="true">
            {isRunning ? (
              <Loader2 className="size-3.5 spin-slow text-primary" strokeWidth={1.75} />
            ) : (
              <ChevronsUpDown className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
            )}
          </div>
          {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
        </div>

        <div className={cn('min-w-0 flex-1', showConnector ? 'pb-3.5' : 'pb-0.5')}>
          <div className="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground">
            <span className={cn('shrink-0 font-medium', isRunning ? 'text-primary' : 'text-foreground/80')}>
              {isRunning ? '压缩上下文中' : '已压缩上下文'}
            </span>
            {compactSummary ? (
              <span
                data-slot="compact-summary"
                title={compactSummary}
                className="truncate font-mono text-[12px] text-muted-foreground/90 tabular"
              >
                · {compactSummary}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  const verbText = isRunning ? tool.activity.verbLabel.active : tool.activity.verbLabel.done;
  const targetText = formattedTarget
    ? truncatePath(formattedTarget.displayPath, 64)
    : tool.activity.target;
  const targetTitle = formattedTarget ? formattedTarget.fullPath : tool.activity.target;
  const durationText = !isRunning ? formatDurationMs(tool.durationMs) : '';
  const diffStats = tool.diffStats ?? tool.activity.diffStats;
  const filePath = tool.activity.filePath;
  const isReadOrEdit = verb === 'read' || verb === 'edit';

  // 分支 3：read 与 edit 节点去展开化，改为右侧优先 LinkHoverCard + 点击直达 Right Side
  if (isReadOrEdit) {
    return (
      <div
        role="listitem"
        data-slot="timeline-step"
        data-step-verb={verb}
        data-step-expandable="false"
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
            <div className="flex min-w-0 flex-1 items-center gap-2 text-[13.5px]">
              <span
                className={cn(
                  'shrink-0 font-medium',
                  tool.isError
                    ? 'text-destructive'
                    : isRunning
                      ? 'text-primary'
                      : verb === 'read'
                        ? 'text-foreground/85'
                        : 'text-foreground',
                )}
              >
                {verbText}
              </span>

              {targetText ? (
                fileRoute && rawFilePath ? (
                  <LinkHoverCard
                    href={rawFilePath}
                    route={fileRoute}
                    linkText={targetText}
                    patch={extractedPatch}
                    workspaceRoot={workspaceRoot}
                    defaultSide="right"
                    defaultAlign="start"
                    bareTrigger
                    title={targetTitle}
                    onLinkClick={handleOpenRightSideFileOrDiff}
                    onOpenInRightSide={() => handleOpenRightSideFileOrDiff()}
                    className="min-w-0 truncate rounded px-1 py-0.5 font-mono text-[12.5px] text-muted-foreground tx-fast hover:bg-accent/70 hover:text-foreground"
                  >
                    <span className="truncate">{targetText}</span>
                  </LinkHoverCard>
                ) : (
                  <span
                    title={targetTitle}
                    className="truncate font-mono text-[12.5px] text-muted-foreground"
                  >
                    {targetText}
                  </span>
                )
              ) : null}

              {tool.isError ? (
                <span className="shrink-0 text-[12px] text-destructive">失败</span>
              ) : null}
              {durationText ? (
                <span className="shrink-0 text-[12px] text-muted-foreground/80 tabular">
                  {durationText}
                </span>
              ) : null}
            </div>

            {diffStats ? (
              fileRoute && rawFilePath ? (
                <LinkHoverCard
                  href={rawFilePath}
                  route={fileRoute}
                  linkText={targetText || rawFilePath}
                  patch={extractedPatch}
                  workspaceRoot={workspaceRoot}
                  defaultSide="right"
                  defaultAlign="start"
                  bareTrigger
                  onLinkClick={handleOpenRightSideFileOrDiff}
                  onOpenInRightSide={() => handleOpenRightSideFileOrDiff()}
                  className="shrink-0"
                >
                  <DiffFlipCounter
                    added={diffStats.added}
                    removed={diffStats.removed}
                    filePath={filePath || rawFilePath}
                    onOpenDiff={onOpenDiff}
                    asSpan
                  />
                </LinkHoverCard>
              ) : (
                <DiffFlipCounter
                  added={diffStats.added}
                  removed={diffStats.removed}
                  filePath={filePath}
                  onOpenDiff={onOpenDiff}
                />
              )
            ) : rawFilePath ? (
              <button
                type="button"
                data-open-diff={verb === 'edit' ? 'true' : undefined}
                data-open-file={verb === 'read' ? 'true' : undefined}
                onClick={handleOpenRightSideFileOrDiff}
                title={verb === 'edit' ? `在右侧查看 ${rawFilePath} 变更` : `在右侧预览 ${rawFilePath}`}
                aria-label={verb === 'edit' ? `在右侧查看 ${rawFilePath} 变更` : `在右侧预览 ${rawFilePath}`}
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
        </div>
      </div>
    );
  }

  // 分支 4：检索 / 执行 / 通用工具步骤（保留轻量可展开详情）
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
                    : verb === 'search'
                      ? 'text-foreground/85'
                      : 'text-foreground',
              )}
            >
              {verbText}
            </span>
            {targetText ? (
              <span
                title={targetTitle}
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

          <OpenTerminalAction tool={tool} />
          {diffStats ? (
            <DiffFlipCounter
              added={diffStats.added}
              removed={diffStats.removed}
              filePath={filePath}
              onOpenDiff={onOpenDiff}
            />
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

// ==============================
// 私有图标选择与摘要提取辅助
// ==============================

function deriveCompactSingleLineSummary(tool: ToolCallTimelineItem): string {
  const fromTarget = tool.activity.target?.trim();
  if (fromTarget && fromTarget !== tool.toolName) {
    return fromTarget;
  }
  const firstLine = (tool.output || '')
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean);
  return firstLine || '';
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
      return <FileText className="size-3.5 text-lapis" strokeWidth={1.75} />;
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

function OpenTerminalAction({ tool }: { tool: ToolCallTimelineItem }) {
  const { canonicalRoot, sessionId } = useTerminalTasks();
  const references = React.useMemo(
    () => new Set([tool.toolCallId, ...tool.inputJson.split(/[^\w-]+/), ...tool.output.split(/[^\w-]+/)]),
    [tool.toolCallId, tool.inputJson, tool.output],
  );
  const taskId = useTerminalStore((state) => {
    const tasks = state.tasks.filter((task) =>
      task.scope === 'TASK_SCOPE_SESSION'
        ? Boolean(sessionId && task.sessionId === sessionId)
        : Boolean(canonicalRoot && task.workspaceRoot === canonicalRoot),
    );
    const referenced = tasks.find((task) => references.has(task.taskId));
    if (referenced || tool.activity.verb !== 'exec') return referenced?.taskId;

    const matching = tasks.filter((task) =>
      task.scope === 'TASK_SCOPE_SESSION' && task.command === tool.activity.target,
    );
    return matching.length === 1 ? matching[0].taskId : undefined;
  });

  if (!taskId && tool.activity.verb !== 'exec') return null;

  return (
    <button
      type="button"
      aria-label="在右侧查看终端"
      title="在右侧查看终端"
      onClick={() => {
        if (taskId) useTerminalStore.getState().setActiveTask(taskId);
        useUiStore.getState().openModuleInPane(0, 'terminal');
      }}
      className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
    >
      <Terminal className="size-3.5" strokeWidth={1.75} />
    </button>
  );
}
