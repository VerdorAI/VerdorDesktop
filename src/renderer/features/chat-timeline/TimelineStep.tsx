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
// 导出常量、Hook 契约与步骤组件
// ==============================

/** 单个时间轴步骤允许调度入场交错动画的最大延迟上限（毫秒）。 */
export const TIMELINE_MAX_DELAY_MS = 385;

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
 *
 * @remarks
 * 依赖 `useUiStore` 的 `resolvedMotionMode` 与 `isWindowVisible`（无需额外 `Provider`）；
 * 遵循 GPU 零常驻约束：
 * 1. 仅当 `enterDelayMs !== null`、动效未关闭且窗口可见时，挂接 `.tl-entering` 与 `--tl-delay`；
 * 2. 动画结束时通过稳定的 `onAnimationEnd`（`useCallback` 包装）立即移除 `.tl-entering`、
 *    内联 `will-change` 与 `--tl-delay`，令元素回归无滤镜零合成层状态；
 * 3. `reduced` 档位由全局样式自动退化为无模糊淡入；若窗口转入后台或动画被打断，兜底定时器会在
 *    `clampedDelay + durationMs + 80` 毫秒后自动清除状态并在卸载时注销定时器。
 *
 * @param enterDelayMs - 入场交错延迟（毫秒），上限钳制为 {@link TIMELINE_MAX_DELAY_MS}；传入 `null` 时禁用动画
 * @returns 包含动画类名、延迟样式与结束清理回调的对象，参见 {@link TimelineEnterMotionResult}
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
 *
 * @remarks
 * 通过 `kind` 字段做穷尽分支判定：`'thinking'` 对应模型推理思考步骤并携带 `isActive` 标识，
 * `'tool_call'` 对应普通文件读写、搜索或终端执行工具调用。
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

/**
 * `[Renderer]` 统一的单行可折叠活动时间轴步骤组件。
 *
 * @remarks
 * 采用 `[14px 图标] + [动词] + [目标路径/命令] + [耗时或 DiffFlipCounter]` 的单行排版，
 * 左侧通过 `1px bg-border` 细线连接相邻节点，绝不使用厚重工具卡片包裹内容。展开详情时，
 * 超过 12 行的工具输出交由 `CodeBlock` 渲染；编辑与读取类操作支持直接通过右侧入口在检查器中打开。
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
  const formattedTarget =
    verb === 'read' || verb === 'edit'
      ? formatProjectPathDisplay(tool.activity.target, currentSession, projectsById)
      : null;
  const targetText = formattedTarget
    ? truncatePath(formattedTarget.displayPath, 64)
    : tool.activity.target;
  const targetTitle = formattedTarget ? formattedTarget.fullPath : tool.activity.target;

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

// ==============================
// 私有图标选择与参数格式化辅助
// ==============================

// 根据步骤动词、执行状态与错误标志选取对应的 14px 状态图标。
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

// 尝试将工具 JSON 入参美化为缩进文本，非合法 JSON 时回退原始字符串。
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

// 依据思考文本长度粗略估算展示时长标签（钳制在 0.4s～28.0s 之间）。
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
