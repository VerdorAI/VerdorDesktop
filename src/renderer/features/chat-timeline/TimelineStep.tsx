/**
 * `[Renderer]` 对话时间轴单步工具调用与思考链展开节点组件及入场动效 Hook 模块。
 *
 * @remarks
 * 承接 `design/0052`（语义左轨中性图标与折叠步进）、`design/0015`（文件路径与变更 HoverCard 联动）、
 * `design/0086`（图片点击直开无感全屏查看器）、`design/0093`（与原生工具卡片族协同分流）及 `spec/0008`、`spec/0020`。
 */

import * as React from 'react';
import { m, type TargetAndTransition, type Transition } from 'motion/react';
import {
  AlertCircle,
  Bot,
  ChevronDown,
  ChevronsUpDown,
  CircleDot,
  FileText,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Lightbulb,
  ListChecks,
  Loader2,
  MessageCircleQuestion,
  MessageSquare,
  Pencil,
  Puzzle,
  Search,
  ShieldCheck,
  Terminal,
  Wrench,
} from 'lucide-react';
import { CodeBlock } from '@/components/common/CodeBlock';
import { isImageFilePath } from '@/components/common/mediaAssetLoader';
import { openMediaLightbox } from '@/components/common/mediaLightbox.store';
import { MountLabel } from '@/components/common/MountLabel';
import { VerdorMarkdown } from '@/components/markdown';
import { BlurSwapText } from '@/components/ui/blur-swap-text';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import {
  ACTIVITY_VERB_LABELS,
  resolveLocalizedVerbLabel,
  tChat,
  type ActivityVerbKind,
  type ExternalSubagentState,
  type MessageTimelineItem,
  type PluginToolIconKind,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  LinkHoverCard,
  classifyLinkTarget,
  extractEditChangeSetFromToolCall,
} from '@/features/link-preview';
import { useTerminalTasks } from '@/features/terminal/useTerminalTasks';
import { formatDurationMs, truncatePath } from '@/lib/format';
import {
  cancelElementMotion,
  clearInlineMotionFilter,
  clampTransientBlurPx,
  EASE_OUT_EXPO,
  TIMELINE_ENTER_BLUR_PX,
  TIMELINE_ENTER_DURATION_MS,
  TIMELINE_ENTER_Y_PX,
  createTransientBlurPreset,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { formatProjectPathDisplay, resolveSessionMounts, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { selectMergedTasksForContext, useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import {
  getProjectPathContextSnapshot,
  resolveWorkspacePathTarget,
} from '@/stores/workspace/pathResolver';
import {
  ArtifactSessionCard,
  extractArtifactSessionCardData,
} from '@/features/right-side/artifacts/ArtifactSessionCard';
import {
  formatPlanToolInlineSummary,
  InlinePlanStepChecklist,
  isTrivialPlanAckOutput,
  parsePlanToolSnapshot,
} from './FloatingPlanPill';
import { NativeToolStepCard, shouldRenderNativeToolCard } from './native-tools';
import { useSessionEffectiveWorkspaceRoot } from './sessionWorkspaceRootContext';
import { useDetailToggle } from './timelineDisplay';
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
  return /压缩上下文|context compacted/i.test(doneLabel);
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
 * {@link useTimelineEnterMotion} Hook 的返回状态与 `m.div` 动效绑定句柄。
 */
export interface TimelineEnterMotionResult {
  /** 是否仍处于入场动效激活窗口期。 */
  readonly entering: boolean;
  /** 绑定至 `m.div` 根节点的 Ref，用于动效完成或中止时即时回收内联 `filter` 与 `willChange`。 */
  readonly ref: React.RefObject<HTMLDivElement | null>;
  /** 传递给 `m.div` 的初始关键帧；历史静态帧、虚拟滚动复用或关闭动效时为 `false`。 */
  readonly initial: TargetAndTransition | false;
  /** 传递给 `m.div` 的目标终态关键帧；不触发入场动画时为 `undefined`。 */
  readonly animate: TargetAndTransition | undefined;
  /** 传递给 `m.div` 的过渡参数；不触发入场动画时为 `undefined`。 */
  readonly transition: Transition | undefined;
  /** 传递给 `m.div` 的 `onAnimationComplete` 回调，用于主动清理内联滤镜与合成层。 */
  readonly onAnimationComplete: () => void;
}

/** 仅同一行的目标补齐或切换时播放，不重挂工具行，不因输出增量反复触发。 */
function LiveFileTarget({ path, children }: { path: string; children: React.ReactNode }) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const previous = React.useRef(path);
  const enabled = useUiStore((s) => s.resolvedMotionMode === 'full' && s.isWindowVisible);
  React.useLayoutEffect(() => {
    const changed = previous.current !== path;
    previous.current = path;
    const el = ref.current;
    if (!el || !enabled || !changed || !path || !el.animate) return;
    // 不填充结束帧：动画结束或中断后立即回到静态样式，不残留 blur(0px)。
    const animation = el.animate(
      [
        { filter: `blur(${clampTransientBlurPx(2.5)}px)`, opacity: 0.35 },
        { filter: 'none', opacity: 1 },
      ],
      { duration: 180, easing: `cubic-bezier(${EASE_OUT_EXPO.join(',')})` },
    );
    return () => animation.cancel();
  }, [path, enabled]);
  if (!path) return null;
  return (
    <span
      ref={ref}
      data-slot="live-file-target"
      className="flex min-w-0 max-w-full flex-1 items-center gap-1.5 overflow-hidden"
    >
      {children}
    </span>
  );
}

/** 折叠时复用详情已有的可见文本。只观察活动行的宽度，新增文本从右侧进入，不滚动外层时间线。 */
function ThinkingPreview({ text, active }: { text: string; active: boolean }) {
  const viewport = React.useRef<HTMLSpanElement>(null);
  const content = React.useRef<HTMLSpanElement>(null);
  const animate = useUiStore((s) => s.resolvedMotionMode === 'full' && s.isWindowVisible);
  const preview = text.slice(-1024).replace(/\s+/g, ' ').trim();

  React.useLayoutEffect(() => {
    const box = viewport.current;
    const line = content.current;
    if (!active || !box || !line || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const offset = Math.min(0, box.clientWidth - line.scrollWidth);
      line.style.transform = `translateX(${offset}px)`;
    });
    observer.observe(box);
    observer.observe(line);
    return () => {
      observer.disconnect();
      line.style.removeProperty('transform');
    };
  }, [active]);

  return (
    <span
      ref={viewport}
      data-slot="timeline-thinking-preview"
      aria-hidden="true"
      className="min-w-0 flex-1 overflow-hidden text-left text-[12px] text-muted-foreground"
    >
      <span
        ref={content}
        className={cn(
          'block whitespace-nowrap',
          active ? 'w-max' : 'truncate',
          active && animate && 'transition-transform duration-150 ease-out',
        )}
      >
        {preview}
      </span>
    </span>
  );
}

/**
 * `[Renderer]` 管理时间轴条目渐进模糊入场动效与 GPU 合成层释放的自定义 Hook。
 *
 * @remarks
 * 基于 `motion/react` 与 {@link createTransientBlurPreset} 统一驱动：
 * - 当 `enterDelayMs === null`（历史静态帧或虚拟滚动复用）时直接返回 `initial: false` 与
 *   `animate: undefined`，零动画调度、零模糊、零位移开销；
 * - 当 `resolvedMotionMode === 'full'` 且窗口可见时播放 `radiusPx: 2.5`、`yPx: 6`、`durationMs: 240`
 *   渐进模糊入场，并在 `onAnimationComplete` 立即调用 {@link clearInlineMotionFilter}；
 * - 当 `resolvedMotionMode === 'reduced'` 时自动降级为 `<= 120ms` 零模糊零位移纯淡入；
 * - 当 `resolvedMotionMode === 'off'` 或窗口不可见时立即跳过/收敛动画并清理内联滤镜。
 */
export function useTimelineEnterMotion(enterDelayMs: number | null): TimelineEnterMotionResult {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const elementRef = React.useRef<HTMLDivElement | null>(null);

  const clampedDelay =
    enterDelayMs !== null
      ? Math.min(Math.max(0, Math.round(enterDelayMs)), TIMELINE_MAX_DELAY_MS)
      : 0;

  const preset = React.useMemo(
    () =>
      createTransientBlurPreset(resolvedMotionMode, {
        radiusPx: TIMELINE_ENTER_BLUR_PX,
        yPx: TIMELINE_ENTER_Y_PX,
        durationMs: TIMELINE_ENTER_DURATION_MS,
        delayMs: clampedDelay,
        isWindowVisible,
      }),
    [resolvedMotionMode, clampedDelay, isWindowVisible],
  );

  // 记录组件挂载时是否确实启动了入场动画，防止历史静态帧（enterDelayMs === null）产生无谓动画绑定。
  const animatedOnMountRef = React.useRef<boolean>(enterDelayMs !== null && preset.enabled);
  const [entering, setEntering] = React.useState<boolean>(animatedOnMountRef.current);

  React.useEffect(() => {
    if (!preset.enabled) {
      cancelElementMotion(elementRef.current);
      setEntering(false);
    }
  }, [preset.enabled]);

  React.useEffect(() => {
    if (!entering) {
      clearInlineMotionFilter(elementRef.current);
    }
  }, [entering]);

  const onAnimationComplete = React.useCallback(() => {
    clearInlineMotionFilter(elementRef.current);
    setEntering(false);
  }, []);

  if (!animatedOnMountRef.current || !preset.enabled) {
    return {
      entering: false,
      ref: elementRef,
      initial: false,
      animate: undefined,
      transition: undefined,
      onAnimationComplete,
    };
  }

  return {
    entering,
    ref: elementRef,
    initial: preset.initial,
    animate: preset.animate,
    transition: preset.transition,
    onAnimationComplete,
  };
}

// 静态行直接使用原生 div，不为每个预渲染步骤订阅动效配置或创建 Motion 实例。
function AnimatedStepRoot({ enterDelayMs, ...props }: React.ComponentProps<typeof m.div> & { enterDelayMs?: number }) {
  const { entering: _entering, ...motion } = useTimelineEnterMotion(enterDelayMs ?? null);
  return <m.div {...props} {...motion} />;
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
  /** 步骤离开虚拟窗口后仍能恢复详情。 */
  expandedDetails?: Set<string>;
  /** 是否在左侧图标下方继续绘制垂直 1px 时间轴连接线（`railMode === 'legacy'` 时生效）。 */
  showConnector: boolean;
  /**
   * 轨道布局模式（`design/0052`）：
   * - `'legacy'`（默认）：保留独立左 `w-5` 引线列，供独立时间轴与单测直调；
   * - `'semantic'`：左侧语义主轴由外层 `SemanticRailItem` / `SemanticSubStepItem` 承载，行内仅保留中性 Lucide 图标与内容。
   */
  railMode?: 'legacy' | 'semantic';
  /** 当前工具是否正等待用户在输入舱 `DockedRim` 审批（行尾展示柔和「等待确认」微标，不放操作按钮）。 */
  isWaitingApproval?: boolean;
  /** 详情折叠动画落定后的回调（通知单层虚拟化索引做一次权威高度回写）。 */
  onDetailSettled?: () => void;
  /** 渐进模糊入场交错延迟（毫秒）；传入 `null` 时跳过入场动画（如历史快照与虚拟滚动复用）。 */
  enterDelayMs: number | null;
  /** 点击 Diff 计数时的自定义回调。 */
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
  railMode = 'legacy',
  isWaitingApproval = false,
  onDetailSettled,
  enterDelayMs,
  onOpenDiff,
  expandedDetails,
  className,
}: TimelineStepProps) {
  const { t } = useAppTranslation('chat');
  const isSemanticRail = railMode === 'semantic';
  const [expanded, toggleDetails] = useDetailToggle(expandedDetails, step.item.id, 'details');
  const StepRoot = enterDelayMs === null ? 'div' : AnimatedStepRoot;
  const motionProps = enterDelayMs === null ? {} : { enterDelayMs };
  const currentSession = useSessionStore((s) => s.view.session);
  const activeSessionNodeId = useSessionStore((s) => s.activeSessionKey?.nodeId ?? undefined);
  const externalSubagents = useSessionStore((s) => s.view.externalSubagents);
  const projectsById = useProjectStore((s) => s.projectsById);
  const workspaceRoot = useSessionEffectiveWorkspaceRoot();

  const toolItem = step.kind === 'tool_call' ? step.item : null;
  const toolVerb = toolItem?.activity.verb;
  const childId = toolVerb === 'subsession' ? toolItem?.activity.subagent?.childId : undefined;
  const childCompleted = useSessionStore((s) => {
    if (!childId) return false;
    const child = s.subSessionsByParentId[s.view.session?.sessionId ?? '']?.find(
      (entry) => entry.sessionId === childId,
    );
    if (child?.subsessionState === 'failed' || child?.subsessionState === 'cancelled') return false;
    return child?.subsessionState === 'completed' || s.view.subSessionCompletions?.has(childId);
  });

  const linkedExternalSubagent = React.useMemo<ExternalSubagentState | null>(() => {
    if (!toolItem || toolVerb !== 'subagent') return null;
    const directId = (toolItem.linkedSubagentId || toolItem.activity.subagent?.childId || '').trim();
    if (directId) {
      const matched = externalSubagents.find((item) => item.subagentId === directId);
      if (matched) return matched;
    }
    if (toolItem.toolCallId) {
      const byParentTc = externalSubagents.find(
        (item) =>
          item.parentToolCallId === toolItem.toolCallId ||
          item.subagentId === `meta:${toolItem.toolCallId}` ||
          item.subagentId === `agy-subagent:${toolItem.toolCallId}` ||
          item.subagentId === `claude-task:${toolItem.toolCallId}` ||
          item.subagentId === `codex-collab:${toolItem.toolCallId}`,
      );
      if (byParentTc) return byParentTc;
    }
    return null;
  }, [externalSubagents, toolItem, toolVerb]);
  const rawFilePath = React.useMemo(() => {
    if (!toolItem || (toolVerb !== 'read' && toolVerb !== 'edit')) return '';
    const livePath = toolItem.status === 'running' ? toolItem.liveEditProgress?.targetPath?.trim() : '';
    if (livePath) return livePath;
    if (toolItem.activity.filePath) return toolItem.activity.filePath;
    const candidate = (toolItem.activity.target || '').trim();
    const rawToolName = (toolItem.toolName || '').trim();
    if (!candidate || candidate.toLowerCase() === rawToolName.toLowerCase()) {
      return '';
    }
    return candidate;
  }, [toolItem, toolVerb]);

  const sourcePath = rawFilePath || toolItem?.activity.filePath || toolItem?.activity.workingDirectory;
  const formattedTarget = React.useMemo(
    () => sourcePath ? formatProjectPathDisplay(sourcePath, currentSession, projectsById) : null,
    [sourcePath, currentSession, projectsById],
  );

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

  const extractedEditChangeSet = React.useMemo(() => {
    if (!toolItem || toolVerb !== 'edit') return undefined;
    return extractEditChangeSetFromToolCall(toolItem);
  }, [toolItem, toolVerb]);

  const openRightSideForEditedOrExternal = React.useCallback(
    (targetPath?: string) => {
      const cleanTarget = targetPath ?? rawFilePath;
      if (!cleanTarget) return;
      const wsState = useWorkspaceStore.getState();
      const projectCtx = getProjectPathContextSnapshot(currentSession, wsState.workspaceRoot);
      const resolved = resolveWorkspacePathTarget({
        rawPath: cleanTarget,
        workspaceRoot: projectCtx.focusWorkspaceRoot || wsState.workspaceRoot,
        mounts: projectCtx.mounts,
        activeMount: projectCtx.activeMount,
        projectionDirs: projectCtx.projectionDirs,
        registeredRepos: projectCtx.registeredRepos,
        allowRoot: false,
      });
      if (resolved.kind === 'resolved' && resolved.relativePath) {
        if (resolved.switchedMount && resolved.mountId && currentSession?.sessionId) {
          useProjectStore
            .getState()
            .setActiveMountForSession(currentSession.sessionId, resolved.mountId);
        }
        if (onOpenDiff) {
          onOpenDiff(resolved.relativePath);
        } else {
          wsState.openRightSideForDiff(resolved.relativePath, 0, {
            workspaceRoot: resolved.workspaceRoot,
          });
        }
        return;
      }
      if (isImageFilePath(cleanTarget)) {
        const name = cleanTarget.split(/[\\/]/).pop() || cleanTarget;
        openMediaLightbox([
          {
            id: `tl-step-img:${cleanTarget}`,
            kind: 'image',
            name,
            localPath: cleanTarget,
            workspaceRoot: workspaceRoot || undefined,
          },
        ]);
        return;
      }
      wsState.openRightSideForFile(cleanTarget, 0);
    },
    [currentSession, onOpenDiff, rawFilePath, workspaceRoot],
  );

  const handleOpenRightSideFileOrDiff = React.useCallback(
    (e?: React.MouseEvent<HTMLElement>) => {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      if (!rawFilePath) return;
      if (toolVerb === 'edit') {
        openRightSideForEditedOrExternal(rawFilePath);
        return;
      }
      if (isImageFilePath(rawFilePath)) {
        const name = rawFilePath.split(/[\\/]/).pop() || rawFilePath;
        openMediaLightbox([
          {
            id: `tl-step-img:${rawFilePath}`,
            kind: 'image',
            name,
            localPath: rawFilePath,
            workspaceRoot: workspaceRoot || undefined,
          },
        ]);
        return;
      }
      useWorkspaceStore.getState().openRightSideForFile(rawFilePath, 0);
    },
    [rawFilePath, toolVerb, openRightSideForEditedOrExternal, workspaceRoot],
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
      <StepRoot
        {...motionProps}
        role="listitem"
        data-slot="timeline-step"
        data-step-verb="thinking"
        className={cn('group flex', isSemanticRail ? 'flex-col' : 'gap-3', className)}
      >
        {!isSemanticRail ? (
          <div className="flex w-5 shrink-0 flex-col items-center">
            <div className="mt-[3px] flex size-5 items-center justify-center" aria-hidden="true">
              {renderVerbIcon('thinking', isActive, false)}
            </div>
            {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
          </div>
        ) : null}

        <div className={cn('min-w-0 flex-1', !isSemanticRail && (showConnector ? 'pb-3.5' : 'pb-0.5'))}>
          <button
            type="button"
            disabled={!hasDetails}
            onClick={toggleDetails}
            aria-expanded={hasDetails ? expanded : undefined}
            data-step-running={isActive ? 'true' : undefined}
            data-timeline-hover-row={hasDetails ? 'true' : undefined}
            className={cn(
              'group/step-row flex min-h-6 w-[calc(100%+0.375rem)] min-w-0 items-center gap-1.5 rounded-md py-0.5 pl-1.5 pr-1 -ml-1.5 text-left text-[13px] text-muted-foreground tx-fast',
              hasDetails && 'cursor-pointer hover:bg-accent/70 hover:text-foreground',
            )}
          >
            <span className="flex min-w-0 flex-1 items-center overflow-hidden">
              <span
                className={cn(
                  'inline-flex min-w-0 items-center gap-1.5 overflow-hidden',
                  hasDetails && !expanded ? 'w-full' : 'max-w-full',
                  isActive && 'verdor-step-shimmer-group',
                )}
              >
                {isSemanticRail ? (
                  <span
                    className={cn(
                      'inline-flex shrink-0 items-center',
                      isActive ? 'verdor-step-running-icon' : 'text-muted-foreground',
                    )}
                    aria-hidden="true"
                  >
                    {renderVerbIcon('thinking', false, false)}
                  </span>
                ) : null}
                <BlurSwapText
                  text={verbText}
                  className={cn(
                    'shrink-0 font-medium',
                    isActive ? 'verdor-step-text-shimmer' : 'text-foreground/90',
                  )}
                />
                {hasDetails && !expanded ? (
                  <ThinkingPreview text={item.text} active={isActive} />
                ) : null}
              </span>
            </span>
            {durationHint ? (
              <span className="shrink-0 text-[12px] tabular">
                {durationHint}
              </span>
            ) : null}
            {hasDetails ? (
              <ChevronDown
                className={cn(
                  'size-3.5 shrink-0 opacity-70 transition-transform duration-150',
                  expanded && 'rotate-180',
                )}
                strokeWidth={1.75}
              />
            ) : null}
          </button>

          {hasDetails ? (
            <VelvetCollapse
              open={expanded}
              lazyMount
              onSettled={() => onDetailSettled?.()}
              dataSlot="thinking-detail-collapse"
            >
              <div className="pt-[7px] pl-0.5">
                <VerdorMarkdown
                  profile="chat-thinking"
                  content={item.text}
                  isStreaming={isActive}
                  skipInitialStreamingMotion
                />
              </div>
            </VelvetCollapse>
          ) : null}
        </div>
      </StepRoot>
    );
  }

  const tool = step.item;
  const approvalTag = tool.approvalGranted ? <ApprovalGrantedTag /> : null;
  const waitingApprovalTag = isWaitingApproval ? <ApprovalWaitingTag /> : null;
  const isRunning = tool.status === 'running';
  const isAborted = tool.status === 'aborted';
  const verb = tool.activity.verb;

  // 分支 2：上下文压缩节点（固化为静态不可展开单行刻度）
  if (isCompactToolCall(tool)) {
    const compactSummary = deriveCompactSingleLineSummary(tool);
    return (
      <StepRoot
        {...motionProps}
        role="listitem"
        data-slot="timeline-step"
        data-step-verb="compact"
        data-step-expandable="false"
        className={cn('group flex', isSemanticRail ? 'flex-col' : 'gap-3', className)}
      >
        {!isSemanticRail ? (
          <div className="flex w-5 shrink-0 flex-col items-center">
            <div className="mt-[3px] flex size-5 items-center justify-center" aria-hidden="true">
              {isRunning ? (
                <Loader2 className="size-3.5 spin-slow text-lapis" strokeWidth={1.75} />
              ) : (
                <ChevronsUpDown className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
              )}
            </div>
            {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
          </div>
        ) : null}

        <div className={cn('min-w-0 flex-1', !isSemanticRail && (showConnector ? 'pb-3.5' : 'pb-0.5'))}>
          <div
            data-step-running={isRunning ? 'true' : undefined}
            className="flex min-h-6 w-[calc(100%+0.375rem)] min-w-0 items-center gap-1.5 rounded-md py-0.5 pl-1.5 pr-1 -ml-1.5 text-[13px] text-muted-foreground"
          >
            <span
              className={cn(
                'inline-flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden',
                isRunning && 'verdor-step-shimmer-group',
              )}
            >
              {isSemanticRail ? (
                <ChevronsUpDown
                  className={cn(
                    'size-3.5 shrink-0',
                    isRunning ? 'verdor-step-running-icon' : 'text-muted-foreground',
                  )}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              ) : null}
              <BlurSwapText
                text={isRunning ? t('activity.compact.active') : t('activity.compact.done')}
                className={cn(
                  'shrink-0 font-medium',
                  isRunning ? 'verdor-step-text-shimmer' : 'text-foreground/85',
                )}
              />
              {compactSummary ? (
                <span
                  data-slot="compact-summary"
                  title={compactSummary}
                  className={cn(
                    'truncate font-mono text-[12px] tabular',
                    isRunning ? 'verdor-step-text-shimmer-muted' : 'text-muted-foreground/90',
                  )}
                >
                  · {compactSummary}
                </span>
              ) : null}
            </span>
            {waitingApprovalTag}
            {approvalTag}
          </div>
        </div>
      </StepRoot>
    );
  }

  // 分支 2.2：服务端强类型原生工具元数据（design/0093，优先分发至 NativeToolStepCard；无 toolMeta 走原有兼容路径）
  if (shouldRenderNativeToolCard(tool.toolMeta)) {
    const card = (
      <NativeToolStepCard
        tool={tool}
        meta={tool.toolMeta}
        railMode={railMode}
        showConnector={showConnector}
        isWaitingApproval={isWaitingApproval}
        expandedDetails={expandedDetails}
        onDetailSettled={onDetailSettled}
        nodeId={activeSessionNodeId}
        sessionId={currentSession?.sessionId}
        className={className}
      />
    );
    return enterDelayMs === null ? (
      card
    ) : (
      <AnimatedStepRoot enterDelayMs={enterDelayMs}>{card}</AnimatedStepRoot>
    );
  }

  // 分支 2.5：子代理 / 子会话创建节点（过程时间轴仅安静表达「已创建子代理 / 已创建子会话」，所有交互统一收口到右侧实况看板）
  if (verb === 'subagent' || verb === 'subsession') {
    const isSubSession = verb === 'subsession';
    const subMeta = tool.activity.subagent;
    const extSub = isSubSession ? null : linkedExternalSubagent;
    const roleTitle =
      extSub?.title?.trim() ||
      subMeta?.role?.trim() ||
      subMeta?.agentType?.trim() ||
      (isSubSession ? t('activity.step.subsessionLabel') : t('activity.step.subagentLabel'));
    const typeTag = isSubSession
      ? subMeta?.isolatedWorktree
        ? t('activity.step.isolatedWorktree')
        : ''
      : subMeta?.agentType &&
          subMeta.agentType.trim().toLowerCase() !== roleTitle.trim().toLowerCase()
        ? subMeta.agentType.trim()
        : '';
    const promptFull = (subMeta?.prompt || extSub?.description || '').trim();
    const promptSummary = compactOneLineText(promptFull, 64);
    const localizedSubVerb = resolveLocalizedVerbLabel(verb, tool.activity.verbLabel);
    const subVerbText = isRunning ? localizedSubVerb.active : localizedSubVerb.done;
    const durationText = !isRunning ? formatDurationMs(tool.durationMs) : '';
    const childEntityId = (
      extSub?.subagentId ||
      tool.linkedSubagentId ||
      subMeta?.childId ||
      tool.id
    ).trim();

    return (
      <StepRoot
        {...motionProps}
        role="listitem"
        data-slot="timeline-step"
        data-step-verb={verb}
        data-step-expandable="false"
        data-subagent-id={!isSubSession ? childEntityId : undefined}
        data-subsession-id={isSubSession ? childEntityId : undefined}
        className={cn('group flex', isSemanticRail ? 'flex-col' : 'gap-3', className)}
      >
        {!isSemanticRail ? (
          <div className="flex w-5 shrink-0 flex-col items-center">
            <div className="mt-[3px] flex size-5 items-center justify-center" aria-hidden="true">
              {tool.isError ? (
                <AlertCircle className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
              ) : isRunning ? (
                <Loader2 className="size-3.5 spin-slow text-lapis" strokeWidth={1.75} />
              ) : isSubSession ? (
                <GitBranch className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
              ) : (
                <Bot className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
              )}
            </div>
            {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
          </div>
        ) : null}

        <div className={cn('min-w-0 flex-1', !isSemanticRail && (showConnector ? 'pb-3.5' : 'pb-0.5'))}>
          <div
            data-step-running={isRunning ? 'true' : undefined}
            className="flex min-h-6 w-[calc(100%+0.375rem)] min-w-0 items-center gap-1.5 rounded-md py-0.5 pl-1.5 pr-1 -ml-1.5 text-[13px]"
          >
            <span
              className={cn(
                'inline-flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden',
                isRunning && !tool.isError && 'verdor-step-shimmer-group',
              )}
            >
              {isSemanticRail ? (
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center',
                    isRunning && !tool.isError ? 'verdor-step-running-icon' : 'text-muted-foreground',
                  )}
                  aria-hidden="true"
                >
                  {isSubSession ? (
                    <GitBranch className="size-3.5" strokeWidth={1.75} />
                  ) : (
                    <Bot className="size-3.5" strokeWidth={1.75} />
                  )}
                </span>
              ) : null}
              <BlurSwapText
                text={subVerbText}
                className={cn(
                  'shrink-0 font-medium',
                  tool.isError
                    ? 'text-destructive'
                    : isRunning
                      ? 'verdor-step-text-shimmer'
                      : 'text-foreground/90',
                )}
              />

              <span
                data-slot={isSubSession ? 'subsession-step-title' : 'subagent-step-role'}
                className={cn(
                  'max-w-[14rem] min-w-0 truncate font-medium',
                  isRunning && !tool.isError ? 'verdor-step-text-shimmer' : 'text-foreground',
                )}
              >
                {roleTitle}
              </span>

              {typeTag ? (
                <span
                  data-slot={isSubSession ? 'subsession-step-tag' : 'subagent-step-type'}
                  className="shrink-0 rounded-md bg-muted/75 px-1.5 py-0.5 text-[11px] text-muted-foreground"
                >
                  {typeTag}
                </span>
              ) : null}

              {promptSummary && promptSummary !== roleTitle ? (
                <span
                  title={promptFull}
                  className={cn(
                    'min-w-0 flex-1 truncate text-[12.5px]',
                    isRunning && !tool.isError ? 'verdor-step-text-shimmer-muted' : 'text-muted-foreground',
                  )}
                >
                  · {promptSummary}
                </span>
              ) : null}
            </span>

            {tool.isError ? (
              <span className="shrink-0 text-[12px] text-destructive">{t('activity.step.failed')}</span>
            ) : tool.userStopped ? (
              <span data-slot="step-user-stopped-tag" className="shrink-0 rounded bg-muted px-1.5 text-[11px] text-muted-foreground">
                {t('activity.step.userStopped')}
              </span>
            ) : isAborted ? (
              <span data-slot="step-aborted-tag" className="shrink-0 rounded bg-muted px-1.5 text-[11px] text-muted-foreground">
                {t('activity.step.aborted')}
              </span>
            ) : childCompleted && !isRunning ? (
              <span data-slot="subsession-completed" className="shrink-0 text-xs text-emphasis">
                {t('activity.step.completed')}
              </span>
            ) : null}
            {waitingApprovalTag}
            {approvalTag}

            {durationText ? (
              <span
                data-slot="timeline-step-duration"
                className="ml-auto shrink-0 text-[12px] text-muted-foreground/80 tabular"
              >
                {durationText}
              </span>
            ) : null}
          </div>
        </div>
      </StepRoot>
    );
  }

  // 分支 2.8：产物创建 / 更新 / 导入卡片（识别 verdor_artifact_{create,update,import}，提取失败回退原工具行）
  const artifactCardData = extractArtifactSessionCardData(tool);
  if (artifactCardData) {
    const durationText = !isRunning ? formatDurationMs(tool.durationMs) : '';
    return (
      <StepRoot
        {...motionProps}
        role="listitem"
        data-slot="timeline-step"
        data-step-verb="artifact"
        data-step-expandable="false"
        className={cn('group flex', isSemanticRail ? 'flex-col' : 'gap-3', className)}
      >
        {!isSemanticRail ? (
          <div className="flex w-5 shrink-0 flex-col items-center">
            <div className="mt-[3px] flex size-5 items-center justify-center" aria-hidden="true">
              {renderVerbIcon(verb, isRunning, tool.isError)}
            </div>
            {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
          </div>
        ) : null}

        <div className={cn('min-w-0 flex-1', !isSemanticRail && (showConnector ? 'pb-3.5' : 'pb-0.5'))}>
          <div
            data-step-running={isRunning ? 'true' : undefined}
            className="flex min-w-0 flex-wrap items-center gap-2 py-0.5"
          >
            <ArtifactSessionCard data={artifactCardData} isRunning={isRunning} />
            {waitingApprovalTag}
            {approvalTag}
            {durationText ? (
              <span
                data-slot="timeline-step-duration"
                className="shrink-0 text-[11.5px] text-muted-foreground/80 tabular"
              >
                {durationText}
              </span>
            ) : null}
          </div>
        </div>
      </StepRoot>
    );
  }

  const localizedVerb = resolveLocalizedVerbLabel(
    verb,
    tool.activity.verbLabel,
    tool.activity.verbI18nKey,
  );
  const pluginToolIcon = tool.activity.pluginToolIcon;
  const verbText = isRunning ? localizedVerb.active : localizedVerb.done;
  const isReadOrEdit = verb === 'read' || verb === 'edit';
  const showsPath = isReadOrEdit || (verb !== 'exec' && tool.activity.target === tool.activity.filePath);
  // BUG 0141: read/edit 保留完整相对路径，交由 CSS 左侧省略按真实像素宽度动态适配，宽屏显示完整路径、窄屏保留文件名尾部。
  const targetText = isReadOrEdit
    ? (formattedTarget?.displayPath ?? '')
    : showsPath
      ? truncatePath(formattedTarget?.displayPath ?? '', 64)
      : tool.activity.target;
  const targetTitle = showsPath ? formattedTarget?.fullPath : tool.activity.target;
  const durationText = !isRunning ? formatDurationMs(tool.durationMs) : '';
  const diffStats = tool.diffStats ?? tool.activity.diffStats;
  const filePath = rawFilePath || tool.activity.filePath;

  // MCP 名称可能含 read_file / edit 等动词，运行中仍应允许手动查看调用参数。
  const isMcp = /^(?:mcp(?:__|_|[.:/]|$)|call_mcp_tool$|use_mcp_tool$|mcp_call$)/i.test(tool.toolName.trim());
  // 分支 3：文件读写只显示单行与实时增删统计，详情由悬浮卡和右侧面板承载。
  if (isReadOrEdit && !(isRunning && isMcp)) {
    return (
      <StepRoot
        {...motionProps}
        role="listitem"
        data-slot="timeline-step"
        data-step-verb={verb}
        data-step-expandable="false"
        className={cn('group flex', isSemanticRail ? 'flex-col' : 'gap-3', className)}
      >
        {!isSemanticRail ? (
          <div className="flex w-5 shrink-0 flex-col items-center">
            <div className="mt-[3px] flex size-5 items-center justify-center" aria-hidden="true">
              {renderVerbIcon(verb, isRunning, tool.isError)}
            </div>
            {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
          </div>
        ) : null}

        <div className={cn('min-w-0 flex-1', !isSemanticRail && (showConnector ? 'pb-3.5' : 'pb-0.5'))}>
          <div
            data-step-running={isRunning ? 'true' : undefined}
            data-timeline-hover-row={fileRoute && rawFilePath ? 'true' : undefined}
            className={cn(
              'group/step-row flex min-h-6 w-[calc(100%+0.375rem)] items-center justify-between gap-2 rounded-md py-0.5 pl-1.5 pr-1 -ml-1.5 tx-fast',
              fileRoute && rawFilePath && 'hover:bg-accent/70 has-[[data-popup-open]]:bg-accent/70',
            )}
          >
            {fileRoute && rawFilePath ? (
              <div className="flex min-w-0 flex-1 items-center overflow-hidden">
                <LinkHoverCard
                  key={rawFilePath}
                  href={rawFilePath}
                  route={fileRoute}
                  linkText={targetText}
                  patch={extractedPatch}
                  editChangeSet={extractedEditChangeSet}
                  workspaceRoot={workspaceRoot}
                  defaultSide="right"
                  defaultAlign="start"
                  bareTrigger
                  title={targetTitle}
                  triggerWrapperClassName="block min-w-0 max-w-full overflow-hidden w-full"
                  onLinkClick={handleOpenRightSideFileOrDiff}
                  onOpenInRightSide={() => handleOpenRightSideFileOrDiff()}
                  className="flex w-full min-w-0 max-w-full items-center gap-1.5 overflow-hidden text-[13px] text-muted-foreground tx-fast group-hover/step-row:text-foreground"
                >
                  <span
                    className={cn(
                      'inline-flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden',
                      isRunning && !tool.isError && 'verdor-step-shimmer-group',
                    )}
                  >
                    {isSemanticRail ? (
                      <span
                        className={cn(
                          'inline-flex shrink-0 items-center',
                          isRunning && !tool.isError ? 'verdor-step-running-icon' : 'text-muted-foreground',
                        )}
                        aria-hidden="true"
                      >
                        {renderVerbIcon(verb, false, tool.isError)}
                      </span>
                    ) : null}
                    <BlurSwapText
                      text={verbText}
                      className={cn(
                        'shrink-0 font-medium',
                        tool.isError
                          ? 'text-destructive'
                          : isRunning
                            ? 'verdor-step-text-shimmer'
                            : verb === 'read'
                              ? 'text-foreground/85'
                              : 'text-foreground/90',
                      )}
                    />
                    {formattedTarget?.fullPath ? (
                      <MountLabel
                        alias={formattedTarget.mountAlias}
                        labelSlot="timeline-step-project"
                        className="max-w-[min(12rem,max(2.5rem,calc(100%-9.5rem)))] group-hover/step-row:bg-background/60"
                      />
                    ) : null}
                    <LiveFileTarget path={formattedTarget?.fullPath ?? ''}>
                      <span
                        data-slot="timeline-step-path"
                        className="min-w-0 max-w-full flex-1 overflow-hidden"
                      >
                        <span
                          data-slot="timeline-step-path-text"
                          className={cn(
                            'block min-w-0 max-w-full flex-1 truncate text-left font-mono text-[12.5px] tx-fast',
                            isRunning && !tool.isError
                              ? 'verdor-step-text-shimmer-muted'
                              : 'text-muted-foreground group-hover/step-row:text-foreground',
                          )}
                          dir="rtl"
                        >
                          <bdi dir="ltr">{targetText}</bdi>
                        </span>
                      </span>
                    </LiveFileTarget>
                  </span>
                  {tool.isError ? (
                    <span
                      data-slot="step-error-tag"
                      className="shrink-0 whitespace-nowrap text-[12px] text-destructive"
                    >
                      {t('activity.step.failed')}
                    </span>
                  ) : tool.userStopped ? (
                    <span
                      data-slot="step-user-stopped-tag"
                      className="shrink-0 whitespace-nowrap rounded bg-muted px-1.5 text-[11px] text-muted-foreground"
                    >
                      {t('activity.step.userStopped')}
                    </span>
                  ) : isAborted ? (
                    <span
                      data-slot="step-aborted-tag"
                      className="shrink-0 whitespace-nowrap rounded bg-muted px-1.5 text-[11px] text-muted-foreground"
                    >
                      {t('activity.step.aborted')}
                    </span>
                  ) : null}
                  {waitingApprovalTag}
                </LinkHoverCard>
              </div>
            ) : (
              <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-[13px]">
                <span
                  className={cn(
                    'inline-flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden',
                    isRunning && !tool.isError && 'verdor-step-shimmer-group',
                  )}
                >
                  {isSemanticRail ? (
                    <span
                      className={cn(
                        'inline-flex shrink-0 items-center',
                        isRunning && !tool.isError ? 'verdor-step-running-icon' : 'text-muted-foreground',
                      )}
                      aria-hidden="true"
                    >
                      {renderVerbIcon(verb, false, tool.isError)}
                    </span>
                  ) : null}
                  <BlurSwapText
                    text={verbText}
                    className={cn(
                      'shrink-0 font-medium',
                      tool.isError
                        ? 'text-destructive'
                        : isRunning
                          ? 'verdor-step-text-shimmer'
                          : verb === 'read'
                            ? 'text-foreground/85'
                            : 'text-foreground/90',
                    )}
                  />
                  {formattedTarget?.fullPath ? (
                    <MountLabel
                      alias={formattedTarget.mountAlias}
                      labelSlot="timeline-step-project"
                      className="max-w-[min(12rem,max(2.5rem,calc(100%-9.5rem)))]"
                    />
                  ) : null}
                  <LiveFileTarget path={formattedTarget?.fullPath ?? ''}>
                    <span
                      data-slot="timeline-step-path-text"
                      title={targetTitle}
                      className={cn(
                        'block min-w-0 max-w-full flex-1 truncate text-left font-mono text-[12.5px]',
                        isRunning && !tool.isError ? 'verdor-step-text-shimmer-muted' : 'text-muted-foreground',
                      )}
                      dir="rtl"
                    >
                      <bdi dir="ltr">{targetText}</bdi>
                    </span>
                  </LiveFileTarget>
                </span>
                {tool.isError ? (
                  <span
                    data-slot="step-error-tag"
                    className="shrink-0 whitespace-nowrap text-[12px] text-destructive"
                  >
                    {t('activity.step.failed')}
                  </span>
                ) : tool.userStopped ? (
                  <span
                    data-slot="step-user-stopped-tag"
                    className="shrink-0 whitespace-nowrap rounded bg-muted px-1.5 text-[11px] text-muted-foreground"
                  >
                    {t('activity.step.userStopped')}
                  </span>
                ) : isAborted ? (
                  <span
                    data-slot="step-aborted-tag"
                    className="shrink-0 whitespace-nowrap rounded bg-muted px-1.5 text-[11px] text-muted-foreground"
                  >
                    {t('activity.step.aborted')}
                  </span>
                ) : null}
                {waitingApprovalTag}
              </div>
            )}

            {diffStats || durationText || approvalTag ? (
              <div
                data-slot="timeline-step-meta"
                className="flex shrink-0 items-center gap-2"
              >
                {diffStats ? (
                  <span
                    data-slot="timeline-step-diff"
                    className="inline-flex shrink-0 items-center"
                  >
                    {fileRoute && rawFilePath ? (
                      <LinkHoverCard
                        href={rawFilePath}
                        route={fileRoute}
                        linkText={targetText || rawFilePath}
                        patch={extractedPatch}
                        editChangeSet={extractedEditChangeSet}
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
                          onOpenDiff={openRightSideForEditedOrExternal}
                          asSpan
                        />
                      </LinkHoverCard>
                    ) : (
                      <DiffFlipCounter
                        added={diffStats.added}
                        removed={diffStats.removed}
                        filePath={filePath}
                        onOpenDiff={openRightSideForEditedOrExternal}
                      />
                    )}
                  </span>
                ) : null}

                {durationText ? (
                  <span
                    data-slot="timeline-step-duration"
                    className="shrink-0 text-[12px] text-muted-foreground/80 tabular"
                  >
                    {durationText}
                  </span>
                ) : null}
                {approvalTag}
              </div>
            ) : null}
          </div>
        </div>
      </StepRoot>
    );
  }

  // 分支 4：检索 / 执行 / 通用工具步骤（保留轻量可展开详情）
  const rawExecCommand =
    verb === 'exec' ? extractExecCommandText(tool.inputJson, tool.activity.target, tool.toolName) : '';
  const command = verb === 'exec'
    ? describeWorkspaceCommand(rawExecCommand || targetText, resolveSessionMounts(currentSession, projectsById),
        currentSession?.projectId ? projectsById[currentSession.projectId]?.projectionDir : undefined)
    : null;
  const allowDetails = !isRunning || verb === 'exec' || isMcp;
  const outputText = allowDetails ? tool.output.trim() : '';
  const execOutput = verb === 'exec' && outputText ? parseExecOutputDisplay(outputText) : null;
  const execOutputBody = execOutput ? execOutput.body : outputText;
  const execOutputLineCount = execOutputBody ? execOutputBody.split('\n').length : 0;
  const inputText = !allowDetails
    ? ''
    : verb === 'exec'
      ? rawExecCommand || formatInputPreview(tool.inputJson)
      : formatInputPreview(tool.inputJson);
  const planSnapshot =
    verb === 'plan' ? parsePlanToolSnapshot(tool.inputJson, tool.output) : null;
  const planInlineSummary = planSnapshot ? formatPlanToolInlineSummary(planSnapshot, t) : null;
  const effectiveTargetText = planInlineSummary ?? command?.summary ?? targetText;
  const effectiveTargetTitle = planInlineSummary ?? targetTitle;
  const showPlanOutput =
    Boolean(outputText) &&
    (!planSnapshot ||
      tool.isError ||
      (!planSnapshot.fromOutput && !isTrivialPlanAckOutput(outputText)));
  const hasPlanChecklistDetail = Boolean(planSnapshot && planSnapshot.entries.length > 0);
  const hasExecDetails = Boolean(rawExecCommand || outputText);
  const hasDetails =
    verb === 'plan' && planSnapshot
      ? hasPlanChecklistDetail || showPlanOutput
      : verb === 'exec'
        ? hasExecDetails
        : Boolean(outputText || inputText);
  const outputLineCount = outputText ? outputText.split('\n').length : 0;

  return (
    <StepRoot
      {...motionProps}
      role="listitem"
      data-slot="timeline-step"
      data-step-verb={verb}
      data-step-expandable={hasDetails ? 'true' : 'false'}
      className={cn('group flex', isSemanticRail ? 'flex-col' : 'gap-3', className)}
    >
      {!isSemanticRail ? (
        <div className="flex w-5 shrink-0 flex-col items-center">
          <div className="mt-[3px] flex size-5 items-center justify-center" aria-hidden="true">
            {renderVerbIcon(verb, isRunning, tool.isError, pluginToolIcon)}
          </div>
          {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
        </div>
      ) : null}

      <div className={cn('min-w-0 flex-1', !isSemanticRail && (showConnector ? 'pb-3.5' : 'pb-0.5'))}>
        <div
          data-step-running={isRunning ? 'true' : undefined}
          data-timeline-hover-row={hasDetails ? 'true' : undefined}
          className={cn(
            'group/step-row flex min-h-6 w-[calc(100%+0.375rem)] items-center justify-between gap-2 rounded-md py-0.5 pl-1.5 pr-1 -ml-1.5 tx-fast',
            hasDetails && 'hover:bg-accent/70',
          )}
        >
          <button
            type="button"
            disabled={!hasDetails}
            onClick={toggleDetails}
            aria-expanded={hasDetails ? expanded : undefined}
            className={cn(
              'flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-left text-[13px] tx-fast',
              hasDetails && 'cursor-pointer group-hover/step-row:text-foreground',
            )}
          >
            <span
              className={cn(
                'inline-flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden',
                isRunning && !tool.isError && 'verdor-step-shimmer-group',
              )}
            >
              {isSemanticRail ? (
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center',
                    isRunning && !tool.isError ? 'verdor-step-running-icon' : 'text-muted-foreground',
                  )}
                  aria-hidden="true"
                >
                  {renderVerbIcon(verb, false, tool.isError, pluginToolIcon)}
                </span>
              ) : null}
              <BlurSwapText
                text={verbText}
                className={cn(
                  'shrink-0 font-medium',
                  tool.isError
                    ? 'text-destructive'
                    : isRunning
                      ? 'verdor-step-text-shimmer'
                      : verb === 'search' || verb === 'plan'
                        ? 'text-foreground/85'
                        : 'text-foreground/90',
                )}
              />
              <MountLabel
                alias={command?.project ?? formattedTarget?.mountAlias}
                labelSlot="timeline-step-project"
                className="max-w-[min(12rem,max(2.5rem,calc(100%-9.5rem)))] group-hover/step-row:bg-background/60"
              />
              {effectiveTargetText ? (
                <span
                  title={effectiveTargetTitle}
                  className={cn(
                    'min-w-0 truncate',
                    verb === 'plan' ? 'text-[12.5px]' : 'font-mono text-[12px]',
                    isRunning && !tool.isError
                      ? 'verdor-step-text-shimmer-muted'
                      : 'text-muted-foreground group-hover/step-row:text-foreground',
                  )}
                >
                  {effectiveTargetText}
                </span>
              ) : null}
            </span>
            {tool.isError ? (
              <span className="shrink-0 text-[12px] text-destructive">{t('activity.step.failed')}</span>
            ) : tool.userStopped ? (
              <span data-slot="step-user-stopped-tag" className="shrink-0 rounded bg-muted px-1.5 text-[11px] text-muted-foreground">
                {t('activity.step.userStopped')}
              </span>
            ) : isAborted ? (
              <span data-slot="step-aborted-tag" className="shrink-0 rounded bg-muted px-1.5 text-[11px] text-muted-foreground">
                {t('activity.step.aborted')}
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

          <RegisteredTerminalAction tool={tool} rawCommand={rawExecCommand} />

          {diffStats || durationText || waitingApprovalTag || approvalTag ? (
            <div
              data-slot="timeline-step-meta"
              className="flex shrink-0 items-center gap-2"
            >
              {diffStats ? (
                <span
                  data-slot="timeline-step-diff"
                  className="inline-flex shrink-0 items-center"
                >
                  <DiffFlipCounter
                    added={diffStats.added}
                    removed={diffStats.removed}
                    filePath={filePath}
                    onOpenDiff={onOpenDiff}
                  />
                </span>
              ) : null}
              {durationText ? (
                <span
                  data-slot="timeline-step-duration"
                  className="shrink-0 text-[11.5px] text-muted-foreground/80 tabular"
                >
                  {durationText}
                </span>
              ) : null}
              {waitingApprovalTag}
              {approvalTag}
            </div>
          ) : null}
        </div>

        {hasDetails ? (
          <VelvetCollapse
            open={expanded}
            lazyMount
            onSettled={() => onDetailSettled?.()}
            dataSlot="tool-detail-collapse"
          >
            <div className="space-y-2 pt-[7px]">
              {verb === 'exec' ? (
                <div
                  data-slot="timeline-exec-detail"
                  className="overflow-hidden rounded-lg bg-muted/45"
                >
                  {rawExecCommand ? (
                    <div
                      className={cn(
                        'px-3 py-2',
                        execOutputBody && 'border-b border-border/50 bg-muted/55',
                      )}
                    >
                      <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground/80 select-none">
                        <span>{t('activity.step.execCommandLabel')}</span>
                        {execOutput?.exitCode !== null && execOutput?.exitCode !== undefined ? (
                          <span
                            data-slot="timeline-exec-exit-code"
                            className={cn(
                              'rounded px-1.5 py-0.5 font-mono text-[10.5px] leading-none tabular',
                              execOutput.exitCode === 0
                                ? 'bg-muted text-muted-foreground'
                                : 'bg-destructive/12 text-destructive',
                            )}
                          >
                            {t('activity.step.execExitCode', { code: execOutput.exitCode })}
                          </span>
                        ) : null}
                      </div>
                      <pre
                        data-slot="timeline-exec-command"
                        className="overflow-x-auto font-mono text-[12px] leading-[1.6] text-foreground/90 whitespace-pre-wrap break-all select-text"
                      >
                        {rawExecCommand}
                      </pre>
                    </div>
                  ) : null}
                  {execOutputBody ? (
                    <div className="px-3 py-2">
                      <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground/80 select-none">
                        <span>{t('activity.step.execOutputLabel')}</span>
                        {!rawExecCommand &&
                        execOutput?.exitCode !== null &&
                        execOutput?.exitCode !== undefined ? (
                          <span
                            data-slot="timeline-exec-exit-code"
                            className={cn(
                              'rounded px-1.5 py-0.5 font-mono text-[10.5px] leading-none tabular',
                              execOutput.exitCode === 0
                                ? 'bg-muted text-muted-foreground'
                                : 'bg-destructive/12 text-destructive',
                            )}
                          >
                            {t('activity.step.execExitCode', { code: execOutput.exitCode })}
                          </span>
                        ) : null}
                      </div>
                      {execOutputLineCount > 12 ? (
                        <CodeBlock
                          code={execOutputBody}
                          filename={filePath || tool.toolName}
                          showLineNumbers={false}
                          collapseThreshold={80}
                        />
                      ) : (
                        <pre
                          data-slot="timeline-exec-output"
                          className={cn(
                            'overflow-x-auto font-mono text-[12px] leading-[1.6] whitespace-pre-wrap select-text',
                            tool.isError ? 'text-destructive' : 'text-muted-foreground',
                          )}
                        >
                          {execOutputBody}
                        </pre>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : (
                <>
                  {planSnapshot && hasPlanChecklistDetail ? (
                    <InlinePlanStepChecklist snapshot={planSnapshot} />
                  ) : inputText && (verb === 'plan' || !outputText) ? (
                    <pre className="overflow-x-auto rounded-lg bg-muted/60 px-3 py-2 font-mono text-[12px] leading-[1.6] text-muted-foreground whitespace-pre-wrap select-text">
                      {inputText}
                    </pre>
                  ) : null}
                  {showPlanOutput ? (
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
                          'overflow-x-auto rounded-lg bg-muted/60 px-3 py-2 font-mono text-[12px] leading-[1.6] whitespace-pre-wrap select-text',
                          tool.isError ? 'text-destructive' : 'text-muted-foreground',
                        )}
                      >
                        {outputText}
                      </pre>
                    )
                  ) : null}
                </>
              )}
            </div>
          </VelvetCollapse>
        ) : null}
      </div>
    </StepRoot>
  );
});

/** 仅精简明确指向挂载根的字面量 cd；不执行 Shell 展开，也不修改原始工具参数。 */
function describeWorkspaceCommand(
  command: string,
  mounts: ReturnType<typeof resolveSessionMounts>,
  projectionDir?: string,
) {
  if (mounts.length < 2) return null;
  const prefix = /^\s*cd[ \t]+(?:--[ \t]+)?(?:"([^"$`\\\r\n]+)"|'([^'\r\n]+)'|([^\s;&|<>"'`$\\*?()]+))[ \t]*(?:&&|;(?!;)|\r?\n)\s*/.exec(command);
  if (!prefix) return null;
  const summary = command.slice(prefix[0].length);
  if (!summary || /(?:^|[;&|\n])\s*(?:cd|pushd|popd)(?:\s|$)/.test(summary)) return null;
  const directory = (prefix[1] ?? prefix[2] ?? prefix[3]).replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
  if (!directory || directory.startsWith('-') || directory.split('/').includes('..')) return null;
  const mount = mounts.find(({ mountAlias, activeTargetPath, originRootPath }) => {
    const root = activeTargetPath || originRootPath;
    if (!mountAlias || !root) return false;
    return directory === mountAlias || directory === root.replace(/\/+$/, '') ||
      (projectionDir && directory === `${projectionDir.replace(/\/+$/, '')}/${mountAlias}`);
  });
  return mount ? { project: mount.mountAlias, summary } : null;
}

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

/**
 * 渲染全部中性配色（`text-muted-foreground`）的 Lucide `1.75px` 活动图标（`design/0052` ADR：色彩语义唯一归口至左侧语义轨道）。
 */
export function renderVerbIcon(
  verb: ActivityVerbKind,
  isRunning: boolean,
  isError: boolean,
  pluginToolIcon?: PluginToolIconKind,
): React.ReactNode {
  if (isError) {
    return <AlertCircle className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
  }
  if (verb === 'question') {
    return <MessageCircleQuestion className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
  }
  if (isRunning) {
    return <Loader2 className="size-3.5 spin-slow text-emphasis" strokeWidth={1.75} />;
  }
  if (pluginToolIcon) {
    switch (pluginToolIcon) {
      case 'git-pull-request':
        return <GitPullRequest className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
      case 'circle-dot':
        return <CircleDot className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
      case 'git-commit-horizontal':
        return <GitCommitHorizontal className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
      case 'git-branch':
        return <GitBranch className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
      case 'message-square':
        return <MessageSquare className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
      case 'shield-check':
        return <ShieldCheck className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
      case 'puzzle':
        return <Puzzle className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    }
  }
  switch (verb) {
    case 'thinking':
      return <Lightbulb className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    case 'read':
      return <FileText className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    case 'search':
      return <Search className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    case 'edit':
      return <Pencil className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    case 'exec':
      return <Terminal className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    case 'plan':
      return <ListChecks className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    case 'subagent':
      return <Bot className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    case 'git_commit':
    case 'git_push':
    case 'git_switch_repo':
    case 'subsession':
      return <GitBranch className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    default:
      return <Wrench className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
  }
}

function compactOneLineText(raw: string, maxLen: number): string {
  const cleaned = (raw || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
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

/** 标识该工具调用已获授权放行的紧凑只读状态微标（`design/0052`）。 */
export function ApprovalGrantedTag() {
  const { t } = useAppTranslation('chat');
  return (
    <span data-slot="approval-granted" className="shrink-0 rounded bg-emphasis/10 px-1.5 text-[11px] text-emphasis">
      {t('activity.step.approvalGranted')}
    </span>
  );
}

/** 待输入舱顶沿 `DockedRim` 审批的对应工具行只读状态微标（`design/0052`：Timeline 不放交互按钮）。 */
export function ApprovalWaitingTag() {
  const { t } = useAppTranslation('chat');
  return (
    <span
      data-slot="approval-waiting"
      className="shrink-0 rounded bg-amber/10 px-1.5 py-0.5 text-[11px] font-medium text-amber"
    >
      {t('activity.step.approvalWaiting')}
    </span>
  );
}

function estimateThinkingDurationLabel(text: string): string {
  const len = text.trim().length;
  if (len === 0) return '';
  const approxSec = Math.max(0.4, Math.min(28, len / 180));
  return tChat('activity.step.approxSeconds', { seconds: approxSec.toFixed(1) });
}

function extractExecCommandText(inputJson: string, fallbackTarget: string, toolName: string): string {
  const trimmed = (inputJson || '').trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const rec = parsed as Record<string, unknown>;
        for (const key of ['command', 'cmd', 'CommandLine', 'script', 'Command']) {
          const val = rec[key];
          if (typeof val === 'string' && val.trim()) {
            return val.trim();
          }
        }
      }
    } catch {
      // 流式入参尚未闭合时回退至活动目标摘要
    }
  }
  const cleanTarget = (fallbackTarget || '').trim();
  if (cleanTarget && cleanTarget !== toolName) {
    return cleanTarget;
  }
  return '';
}

function parseExecOutputDisplay(rawOutput: string): {
  readonly exitCode: number | null;
  readonly body: string;
} {
  const normalized = rawOutput.replace(/\r\n/g, '\n').trim();
  const exitMatch = /^Command exited with code (-?\d+)\.?(?:\n+|$)/i.exec(normalized);
  if (!exitMatch) {
    return { exitCode: null, body: normalized };
  }
  const exitCode = Number.parseInt(exitMatch[1], 10);
  let rest = normalized.slice(exitMatch[0].length).replace(/^\n+/, '');
  const outputHeaderMatch = /^Command output:[ \t]*(?:\n|$)/i.exec(rest);
  if (outputHeaderMatch) {
    rest = rest.slice(outputHeaderMatch[0].length);
  }
  return {
    exitCode: Number.isFinite(exitCode) ? exitCode : null,
    body: rest.trim(),
  };
}

/** 仅当该命令已在右侧终端任务列表中真实登记时渲染「查看终端」直达按钮，未登记则保持行尾纯净。 */
function RegisteredTerminalAction({
  tool,
  rawCommand,
}: {
  readonly tool: ToolCallTimelineItem;
  readonly rawCommand: string;
}) {
  const { t } = useAppTranslation('chat');
  const { canonicalRoot, sessionId } = useTerminalTasks();
  const references = React.useMemo(
    () => new Set([tool.toolCallId, ...tool.inputJson.split(/[^\w-]+/), ...tool.output.split(/[^\w-]+/)]),
    [tool.toolCallId, tool.inputJson, tool.output],
  );
  const taskId = useTerminalStore((state) => {
    const tasks = selectMergedTasksForContext(state, sessionId, canonicalRoot);
    const byToolCallId = tool.toolCallId
      ? tasks.find((task) => task.toolCallId && task.toolCallId === tool.toolCallId)
      : undefined;
    if (byToolCallId) return byToolCallId.taskId;

    const referenced = tasks.find((task) => references.has(task.taskId));
    if (referenced || tool.activity.verb !== 'exec') return referenced?.taskId;

    const candidateCommand = rawCommand || tool.activity.target;
    if (!candidateCommand) return undefined;
    const matching = tasks.filter(
      (task) => task.scope === 'TASK_SCOPE_SESSION' && task.command === candidateCommand,
    );
    return matching.length === 1 ? matching[0].taskId : undefined;
  });

  if (!taskId) return null;

  return (
    <button
      type="button"
      data-slot="timeline-step-open-terminal"
      aria-label={t('activity.step.viewTerminalTitle')}
      title={t('activity.step.viewTerminalTitle')}
      onClick={(event) => {
        event.stopPropagation();
        useTerminalStore.getState().setActiveTask(taskId);
        const ui = useUiStore.getState();
        ui.openModuleInPane(0, 'terminal');
        ui.selectItemForSheet(0, taskId);
      }}
      className="shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-xs text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
    >
      {t('activity.step.viewTerminal')}
    </button>
  );
}
