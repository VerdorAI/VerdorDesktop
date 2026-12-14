import * as React from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  AlertCircle,
  Check,
  ChevronRight,
  Copy,
  CornerDownRight,
  Eye,
  FileCode2,
  FileText,
  GitFork,
  History,
  Image as ImageIcon,
  Layers,
  MessageCircleQuestion,
  MessageSquareText,
  RotateCcw,
  Terminal,
  Zap,
} from 'lucide-react';
import type {
  HarnessCapabilities__Output,
  RollbackMode,
  TurnCheckpointSummary__Output,
} from '@shared/types/index';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TimelineRailItem } from '@/components/ui/timeline-rail';
import { evaluateHarnessFeature } from '@/entities/harness/capabilities';
import type {
  LiveActivityPhase,
  MessageTimelineItem,
  TimelineAttachment,
  TimelineItem,
  TimelineTurn,
  ToolCallTimelineItem,
} from '@/entities/timeline/index';
import {
  isApprovalAllowed,
  isAskUserQuestionToolName,
  parseAskUserQuestionInput,
  parseAskUserQuestionReplyMessage,
  stripRedundantAskQuestionFallbackText,
  type ParsedAskQuestionReply,
  type ParsedAskUserQuestion,
} from '@/features/approval/index';
import {
  SPRING_VELVET_CARD,
  clearInlineMotionFilter,
  createTimelineSuctionCollapsePreset,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore, type ChatStageStyle } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { VerdorMarkdown } from '@/components/markdown';
import { ActivityTimeline, type ActivityTimelineNode } from './ActivityTimeline';
import { AssistantProse } from './AssistantProse';
import { resolveContinuationChannelLabel } from './ContinuationMarkerRow';
import { projectActivities, useTimelinePosition, useTurnDisplay, VIRTUALIZATION_ITEM_THRESHOLD } from './timelineDisplay';
import { useTimelineMotionBudget } from './useTimelineMotionBudget';

// ==============================
// 导出前置上下文变更解析器与属性契约
// ==============================

/**
 * 解析自用户消息开头的前置上下文变更摘要与纯净正文（`design/0027 §4`）。
 */
export interface ParsedContextDeltaPrefix {
  /** 去除外层方括号与前缀标签后的变更摘要文本。 */
  readonly summary: string;
  /** 经顿号/逗号拆解计算出的净变更条目数量（至少为 `1`）。 */
  readonly count: number;
  /** 剥离前置提示与紧随换行后的用户纯净正文。 */
  readonly body: string;
}

const CONTEXT_DELTA_PREFIX_RE =
  /^[ \t]*【本轮上下文变更[：:]\s*([^】]+)】(?:[ \t]*\r?\n+([\s\S]*)|[ \t]*)$/;

/**
 * 解析拼接在用户消息首部的 `【本轮上下文变更：…】` 前置提示。
 *
 * @remarks
 * 支持双换行（`\n\n`）、单换行（`\n`）与 `\r\n` 换行格式；未命中前置标记时返回 `null`。
 */
export function parseContextDeltaPrefix(text: string): ParsedContextDeltaPrefix | null {
  if (!text) return null;
  const match = CONTEXT_DELTA_PREFIX_RE.exec(text);
  if (!match) return null;

  const summary = match[1].trim();
  if (!summary) return null;

  const parts = summary
    .split(/[、，,；;]+/)
    .map((segment) => segment.trim())
    .filter(Boolean);

  return {
    summary,
    count: Math.max(1, parts.length),
    body: match[2] ?? '',
  };
}

/**
 * {@link MessageTurn} 组件的输入属性。
 */
export interface MessageTurnProps {
  /** 单轮对话时间轴快照，包含用户消息、思考、工具调用、助手正文与系统提示。 */
  turn: TimelineTurn;
  /**
   * 标识当前轮次是否正在实时流式生成中。
   * 仅在 `true` 时，末尾助手段落开启增量流式 Markdown 补全，且隐藏底部的复制/检查点操作栏。
   *
   * @defaultValue false
   */
  isActiveTurn?: boolean;
  /**
   * 标识当前轮次是否为整段对话的最末一轮，用于在尚未收到回答前展示交互式问答选择卡。
   *
   * @defaultValue false
   */
  isLatestTurn?: boolean;
  /**
   * 已有阻塞式待审批项覆盖的问题工具 ID 集合（兼容保留；实时问答卡统一由输入舱顶沿 DockedRim 承接）。
   */
  blockedQuestionToolIds?: ReadonlySet<string>;
  /**
   * 下一轮是否直接以交互式问答回执开场；为 `true` 时自动收敛本轮末尾冗余的提问工具步骤（bugs/0092）。
   */
  hasSubsequentAskReply?: boolean;
  /**
   * 非阻塞时间线问答卡提交用户选择时的自定义回调（兼容保留）。
   */
  onSubmitQuestionReply?: (replyPrompt: string, toolCallId: string) => Promise<void> | void;
  /**
   * 标识是否源于历史快照回放或虚拟列表重挂载，用于抑制渐进模糊入场动画重复触发。
   *
   * @defaultValue false
   */
  isHydrated?: boolean;
  /** 会话级共享已动画步骤 ID 集合，用于跨虚拟滚动卸载/重挂载去重动画。 */
  animatedStepIds?: Set<string>;
  /** 当前会话所在节点/引擎的能力位图，用于门控「检查点」等特性按钮。 */
  capabilities?: HarnessCapabilities__Output | null;
  /** 点击任意文件变更计数时触发的自定义回调；未传入时回退打开右侧检查器 Diff 视图。 */
  onOpenDiff?: (filePath?: string) => void;
  /** 点击底部「检查点」操作按钮时触发的自定义回调；未传入时默认打开右侧工作区检查器。 */
  onOpenCheckpoints?: () => void;
  /** 是否允许从该轮次的用户消息处分叉开启新对话。 */
  canFork?: boolean;
  /** 点击「从此处分叉新对话」时触发的回调（传入所在轮次与候选用户消息正文）。 */
  onForkFromTurn?: (turn: TimelineTurn, userText?: string) => void;
  /** 是否允许原位回退至此轮对话并重新编辑（受 `supportsConversationRollback` 与空闲状态门控）。 */
  canRollback?: boolean;
  /** 是否允许将工作区文件还原至此轮执行前检查点（受 `supportsCheckpointUndo` 与空闲状态门控）。 */
  canRollbackFiles?: boolean;
  /** 当前轮次对应的服务端检查点摘要（含累计变更文件数与增删行统计）。 */
  checkpointSummary?: TurnCheckpointSummary__Output | null;
  /** 选择回退模式后触发的回调（支持同时回退对话与文件、仅回退对话或仅还原文件）。 */
  onRollbackToTurn?: (turn: TimelineTurn, mode?: RollbackMode) => void;
  /** 纯对话主区当前生效的视觉风格（`design/0019`）。 */
  chatStageStyle?: ChatStageStyle;
  /** 活跃轮次当前推导出的实时工作阶段（仅精密手账左时间码列使用）。 */
  livePhase?: LiveActivityPhase;
  /** 可选渠道显示名映射表（用于按轮次真实 `segmentProviderId` / `segmentHarnessKind` 渲染署名）。 */
  providerDisplayNames?: ReadonlyMap<string, string>;
  /** 附加到 `<article>` 根节点的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 单轮对话时间轴渲染器（经 `React.memo` 冻结已提交轮次）。
 *
 * @remarks
 * 遵循「无气泡画布」排版设计：
 * - 用户提示词置于暖色圆角底块（`bg-secondary rounded-lg`）并内联渲染轻量化 Markdown 链接；
 * - 助手正文通过 {@link AssistantProse} 直接铺陈在画布上，无额外卡片边框；
 * - 连续的思考（`thinking`）、工具调用（`tool_call`）与已裁决审批（`approval_resolved`）条目
 *   自动归并为一个统一的 {@link ActivityTimeline} 垂直时间轴；
 * - 轮次结束且存在助手文本时，展示底部轻量复制回复与受能力门控的检查点入口；若受限上下文中
 *   `navigator.clipboard` 不可用，复制异常会被静默忽略以免阻塞 UI。
 */
export const MessageTurn = React.memo(function MessageTurn({
  turn,
  isActiveTurn = false,
  isLatestTurn = false,
  isHydrated = false,
  animatedStepIds,
  blockedQuestionToolIds: _blockedQuestionToolIds,
  hasSubsequentAskReply = false,
  onSubmitQuestionReply: _onSubmitQuestionReply,
  capabilities,
  onOpenDiff,
  onOpenCheckpoints,
  canFork = false,
  onForkFromTurn,
  canRollback = false,
  canRollbackFiles = false,
  checkpointSummary = null,
  onRollbackToTurn,
  chatStageStyle = 'quiet-tactile',
  livePhase,
  providerDisplayNames,
  className,
}: MessageTurnProps) {
  const [copied, setCopied] = React.useState(false);
  const [rollbackMenuOpen, setRollbackMenuOpen] = React.useState(false);

  const segments = React.useMemo(
    () =>
      groupTurnSegments(turn.items, {
        turnStatus: turn.status,
        isLatestTurn,
        hasSubsequentAskReply,
      }),
    [turn.items, turn.status, isLatestTurn, hasSubsequentAskReply],
  );
  const { mode, count, state, version, toggle } = useTurnDisplay(turn.turnId);
  const activity = React.useMemo(
    () => projectActivities(segments, mode, count, state.expandedSegments),
    [segments, mode, count, state.expandedSegments, version],
  );
  const position = useTimelinePosition();
  const articleRef = React.useRef<HTMLElement>(null);
  const localAnimatedStepIdsRef = React.useRef<Set<string>>(new Set());
  const effectiveAnimatedStepIds = animatedStepIds ?? localAnimatedStepIdsRef.current;
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const segmentCollapsePreset = React.useMemo(
    () => createTimelineSuctionCollapsePreset(resolvedMotionMode, isWindowVisible),
    [resolvedMotionMode, isWindowVisible],
  );
  useTimelineMotionBudget(articleRef, turn, isActiveTurn && !isHydrated, effectiveAnimatedStepIds);

  const turnAskQuestions = React.useMemo<readonly ParsedAskUserQuestion[]>(() => {
    const list: ParsedAskUserQuestion[] = [];
    for (const item of turn.items) {
      if (item.kind !== 'tool_call') continue;
      const parsed = parseAskUserQuestionInput(item.toolName, item.inputJson);
      if (parsed) list.push(parsed);
    }
    return list;
  }, [turn.items]);

  const assistantPlainText = React.useMemo(() => {
    return turn.items
      .filter((item): item is MessageTimelineItem => item.kind === 'assistant')
      .map((item) =>
        turnAskQuestions.length > 0
          ? stripRedundantAskQuestionFallbackText(item.text, turnAskQuestions)
          : item.text,
      )
      .filter((text) => text.trim().length > 0)
      .join('\n\n')
      .trim();
  }, [turn.items, turnAskQuestions]);

  const checkpointEval = React.useMemo(
    () => evaluateHarnessFeature(capabilities ?? null, 'checkpointUndo'),
    [capabilities],
  );

  const handleCopyReply = React.useCallback(async () => {
    if (!assistantPlainText) return;
    try {
      await navigator.clipboard.writeText(assistantPlainText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // 在无权限或非安全上下文的嵌入宿主中，剪贴板 API 可能被拒，静默忽略。
    }
  }, [assistantPlainText]);

  const handleOpenCheckpoints = React.useCallback(() => {
    if (!checkpointEval.supported && !canRollbackFiles) return;
    setRollbackMenuOpen(false);
    if (onOpenCheckpoints) {
      onOpenCheckpoints();
      return;
    }
    useWorkspaceStore.getState().openRightSideForCheckpoint(turn.turnId, 0);
  }, [canRollbackFiles, checkpointEval.supported, onOpenCheckpoints, turn.turnId]);

  const showFooterActions = !isActiveTurn && assistantPlainText.length > 0;

  if (segments.length === 0) {
    return null;
  }

  const isEditorial = chatStageStyle === 'editorial-study';
  const isPrecision = chatStageStyle === 'precision-workbench';
  const turnClock = formatTurnShortClock(turn.startedUnixMs);

  // 严格按该轮次自身记录的 segmentProviderId / segmentHarnessKind 推导署名，绝不借用会话当前新渠道覆写旧轮次。
  const hasSegmentAttribution = Boolean(
    (turn.segmentProviderId && turn.segmentProviderId.trim()) ||
      (turn.segmentHarnessKind &&
        turn.segmentHarnessKind.trim() &&
        turn.segmentHarnessKind !== 'HARNESS_KIND_UNSPECIFIED'),
  );
  const segmentChannelLabel = hasSegmentAttribution
    ? resolveContinuationChannelLabel(
        turn.segmentProviderId,
        turn.segmentHarnessKind,
        providerDisplayNames,
      )
    : null;
  const firstAssistantSegmentIndex = segmentChannelLabel
    ? segments.findIndex((seg) => seg.kind === 'assistant' || seg.kind === 'activity')
    : -1;

  const renderPrecisionRow = (
    key: string,
    tag: 'USER' | 'LIVE' | 'WAIT' | 'STALL' | 'DONE' | 'SYS',
    content: React.ReactNode,
  ) => (
    <div
      key={key}
      className="grid grid-cols-1 gap-y-1.5 sm:grid-cols-[78px_minmax(0,1fr)] sm:gap-x-3"
    >
      <div
        data-slot="precision-timecode-gutter"
        className="flex items-center gap-1.5 pt-0.5 font-mono text-[10.5px] leading-tight tabular sm:flex-col sm:items-end sm:gap-0.5 sm:text-right"
      >
        <span
          className={cn(
            'font-semibold tracking-[0.04em]',
            tag === 'LIVE'
              ? 'text-primary'
              : tag === 'WAIT'
                ? 'text-amber'
                : tag === 'STALL'
                  ? 'text-destructive'
                  : 'text-muted-foreground/80',
          )}
        >
          {tag}
        </span>
        <span className="text-[10px] text-muted-foreground/65">{turnClock}</span>
      </div>
      <div className="min-w-0">{content}</div>
    </div>
  );

  const assistantTag: 'LIVE' | 'WAIT' | 'STALL' | 'DONE' = isActiveTurn
    ? livePhase === 'approval'
      ? 'WAIT'
      : livePhase === 'stalled'
        ? 'STALL'
        : 'LIVE'
    : 'DONE';

  return (
    <article
      ref={articleRef}
      data-slot="message-turn"
      data-turn-id={turn.turnId}
      data-turn-status={turn.status}
      data-chat-style={chatStageStyle}
      data-segment-id={turn.segmentId !== undefined ? String(turn.segmentId) : undefined}
      data-segment-provider-id={turn.segmentProviderId || undefined}
      className={cn('flex flex-col gap-4', className)}
    >
      {turn.requestedModel && (
        <div data-slot="requested-model" className="select-text break-all text-xs text-muted-foreground">
          请求模型：{turn.requestedModel.modelProvider} · {turn.requestedModel.modelId}
        </div>
      )}
      {segments.map((seg, idx) => {
        const attributionNode =
          segmentChannelLabel && idx === firstAssistantSegmentIndex ? (
            <div
              key={`attr-${turn.turnId}`}
              data-slot="turn-channel-attribution"
              data-provider-id={turn.segmentProviderId || undefined}
              data-segment-id={turn.segmentId !== undefined ? String(turn.segmentId) : undefined}
              className={cn(
                'flex flex-wrap items-baseline gap-1.5 text-[12px] leading-snug select-none',
                isPrecision && 'sm:pl-[90px]',
              )}
            >
              <span className="font-semibold text-primary">{segmentChannelLabel}</span>
              {turn.requestedModel?.modelId ? (
                <span className="text-[11.5px] text-muted-foreground">
                  {turn.requestedModel.modelId}
                </span>
              ) : null}
            </div>
          ) : null;
        if (seg.kind === 'user') {
          const deltaPrefix = parseContextDeltaPrefix(seg.item.text);
          const askReply =
            !seg.item.attachments?.length
              ? parseAskUserQuestionReplyMessage(deltaPrefix ? deltaPrefix.body : seg.item.text)
              : null;

          // AskUserQuestion 提交完毕后的答复属于独立语义的问答确认块，不作为普通用户输入气泡呈现。
          if (askReply) {
            const receiptNode = (
              <AskQuestionReplyReceipt
                key={seg.item.id}
                reply={askReply}
                contextDelta={deltaPrefix}
              />
            );
            return isPrecision ? renderPrecisionRow(seg.item.id, 'DONE', receiptNode) : receiptNode;
          }

          const forkCandidateText = deltaPrefix ? deltaPrefix.body : seg.item.text;
          const effectiveCanConv = checkpointSummary
            ? checkpointSummary.canRollbackConversation && canRollback
            : canRollback;
          const effectiveCanFiles = checkpointSummary
            ? checkpointSummary.canRollbackFiles && (canRollbackFiles || checkpointEval.supported)
            : canRollbackFiles || checkpointEval.supported;
          const effectiveCanBoth = effectiveCanConv && effectiveCanFiles;
          const showRollbackBtn =
            (effectiveCanConv || effectiveCanFiles) && Boolean(onRollbackToTurn) && !isActiveTurn;
          const showForkBtn = canFork && Boolean(onForkFromTurn);
          const filesChanged = checkpointSummary?.cumulativeFilesChanged ?? 0;
          const additions = checkpointSummary?.cumulativeAdditions ?? 0;
          const deletions = checkpointSummary?.cumulativeDeletions ?? 0;

          const selectRollbackMode = (mode: RollbackMode) => {
            setRollbackMenuOpen(false);
            onRollbackToTurn?.(turn, mode);
          };

          const renderForkButton = (alignClassName: string) =>
            showRollbackBtn || showForkBtn ? (
              <div className={cn('mt-1 flex items-center gap-1', alignClassName)}>
                {showRollbackBtn ? (
                  <Popover open={rollbackMenuOpen} onOpenChange={setRollbackMenuOpen}>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        data-slot="user-turn-rollback-btn"
                        title="回退对话或还原工作区文件至此轮"
                        className={cn(
                          'inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-muted-foreground transition-opacity duration-150 select-none group-hover:opacity-100 focus-visible:opacity-100 hover:bg-accent hover:text-foreground cursor-pointer',
                          rollbackMenuOpen ? 'bg-accent text-foreground opacity-100' : 'opacity-0',
                        )}
                      >
                        <RotateCcw className="size-3" strokeWidth={1.75} />
                        <span>回退至此</span>
                      </button>
                    </PopoverTrigger>
                    <PopoverContent
                      align="end"
                      sideOffset={6}
                      data-slot="turn-rollback-popover"
                      className="w-[268px] p-1.5 select-none"
                    >
                      {(effectiveCanFiles || checkpointSummary) ? (
                        <div
                          data-slot="turn-rollback-summary"
                          className="mb-1 flex items-center justify-between gap-2 rounded-md bg-muted/55 px-2.5 py-1.5 text-[11.5px]"
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate font-medium text-foreground">
                              {filesChanged > 0 ? `影响 ${filesChanged} 个文件` : '工作区无文件变动'}
                            </span>
                            {filesChanged > 0 ? (
                              <span className="shrink-0 font-mono text-[10.5px] tabular">
                                <span className="text-emerald">+{additions}</span>
                                <span className="text-muted-foreground"> / </span>
                                <span className="text-destructive">-{deletions}</span>
                              </span>
                            ) : null}
                          </div>
                          {effectiveCanFiles ? (
                            <button
                              type="button"
                              data-slot="turn-rollback-preview-diff-btn"
                              onClick={handleOpenCheckpoints}
                              className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-primary tx-fast hover:bg-primary/10 cursor-pointer"
                            >
                              <Eye className="size-3" strokeWidth={1.75} />
                              <span>预览变更</span>
                            </button>
                          ) : null}
                        </div>
                      ) : null}

                      <div role="menu" aria-label="回退方式" className="flex flex-col gap-0.5">
                        <button
                          type="button"
                          role="menuitem"
                          data-slot="turn-rollback-mode-both"
                          disabled={!effectiveCanBoth}
                          onClick={() => selectRollbackMode('ROLLBACK_MODE_CONVERSATION_AND_FILES')}
                          className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left tx-fast hover:bg-accent disabled:pointer-events-none disabled:opacity-45 cursor-pointer"
                        >
                          <RotateCcw className="mt-0.5 size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
                          <div className="min-w-0 flex-1">
                            <div className="text-[12.5px] font-medium text-foreground">
                              回退对话与文件
                            </div>
                            <div className="text-[11px] leading-snug text-muted-foreground">
                              撤回此轮起对话并还原修改的文件
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          role="menuitem"
                          data-slot="turn-rollback-mode-chat"
                          disabled={!effectiveCanConv}
                          onClick={() => selectRollbackMode('ROLLBACK_MODE_CONVERSATION_ONLY')}
                          className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left tx-fast hover:bg-accent disabled:pointer-events-none disabled:opacity-45 cursor-pointer"
                        >
                          <MessageSquareText
                            className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                            strokeWidth={1.75}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-[12.5px] font-medium text-foreground">
                              仅回退对话
                            </div>
                            <div className="text-[11px] leading-snug text-muted-foreground">
                              重编辑此轮发言，保留当前磁盘文件
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          role="menuitem"
                          data-slot="turn-rollback-mode-files"
                          disabled={!effectiveCanFiles}
                          onClick={() => selectRollbackMode('ROLLBACK_MODE_FILES_ONLY')}
                          className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left tx-fast hover:bg-accent disabled:pointer-events-none disabled:opacity-45 cursor-pointer"
                        >
                          <FileCode2
                            className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                            strokeWidth={1.75}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-[12.5px] font-medium text-foreground">
                              仅还原文件
                            </div>
                            <div className="text-[11px] leading-snug text-muted-foreground">
                              还原文件至本轮前，保留全部对话记录
                            </div>
                          </div>
                        </button>
                      </div>
                    </PopoverContent>
                  </Popover>
                ) : null}
                {showForkBtn ? (
                  <button
                    type="button"
                    data-slot="user-turn-fork-btn"
                    onClick={() => onForkFromTurn?.(turn, forkCandidateText)}
                    title="从该条用户消息分叉开启新对话"
                    className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-muted-foreground opacity-0 transition-opacity duration-150 select-none group-hover:opacity-100 focus-visible:opacity-100 hover:bg-accent hover:text-foreground cursor-pointer"
                  >
                    <GitFork className="size-3" strokeWidth={1.75} />
                    <span>从此处分叉新对话</span>
                  </button>
                ) : null}
              </div>
            ) : null;

          if (isPrecision) {
            return renderPrecisionRow(
              seg.item.id,
              'USER',
              <div className="group">
                <div
                  data-slot="user-message"
                  className="rounded-lg border border-border/75 bg-secondary/75 px-3.5 py-2.5 text-[14px] leading-[1.6] text-foreground break-words"
                >
                  <UserMessageContent text={seg.item.text} attachments={seg.item.attachments} mentions={seg.item.mentions} />
                </div>
                {renderForkButton('justify-start')}
              </div>,
            );
          }
          if (isEditorial) {
            return (
              <div key={seg.item.id} className="group flex flex-col items-stretch">
                <div
                  data-slot="user-message"
                  className="w-full rounded-r-lg border-l-2 border-primary/55 bg-secondary/55 px-4 py-2.5 text-[14.5px] leading-[1.68] text-foreground break-words"
                >
                  <UserMessageContent text={seg.item.text} attachments={seg.item.attachments} mentions={seg.item.mentions} />
                </div>
                {renderForkButton('justify-end')}
              </div>
            );
          }
          return (
            <div key={seg.item.id} className="group flex flex-col items-end">
              <div
                data-slot="user-message"
                className="max-w-[82%] rounded-lg border border-border/60 bg-secondary px-4 py-2.5 text-[14.5px] leading-[1.6] text-foreground break-words"
              >
                <UserMessageContent text={seg.item.text} attachments={seg.item.attachments} mentions={seg.item.mentions} />
              </div>
              {renderForkButton('justify-end')}
            </div>
          );
        }

        if (seg.kind === 'steer' || seg.kind === 'follow_up') {
          const askReply = parseAskUserQuestionReplyMessage(seg.item.text);
          if (askReply) {
            const receiptNode = <AskQuestionReplyReceipt key={seg.item.id} reply={askReply} />;
            return isPrecision ? renderPrecisionRow(seg.item.id, 'DONE', receiptNode) : receiptNode;
          }
          const isSteer = seg.kind === 'steer';
          const node = (
            <div className="max-w-[78%] rounded-lg border border-border/80 bg-secondary/75 px-3.5 py-2 text-[13.5px] leading-[1.55] text-foreground">
              <div className="mb-1 flex items-center gap-1 text-[11.5px] font-medium text-primary">
                {isSteer ? (
                  <>
                    <Zap className="size-3" strokeWidth={1.75} />
                    <span>Steer 插队</span>
                  </>
                ) : (
                  <>
                    <CornerDownRight className="size-3" strokeWidth={1.75} />
                    <span>FollowUp 追问</span>
                  </>
                )}
              </div>
              <div className="break-words">
                <UserMessageContent text={seg.item.text} mentions={seg.item.mentions} />
              </div>
            </div>
          );
          if (isPrecision) {
            return renderPrecisionRow(seg.item.id, 'USER', node);
          }
          return (
            <div key={seg.item.id} className="flex justify-end">
              {node}
            </div>
          );
        }

        if (seg.kind === 'assistant') {
          const cleanedText =
            turnAskQuestions.length > 0
              ? stripRedundantAskQuestionFallbackText(seg.item.text, turnAskQuestions)
              : seg.item.text;
          if (!cleanedText.trim()) {
            return null;
          }
          const prose = (
            <AssistantProse
              key={seg.item.id}
              text={cleanedText}
              isStreaming={isActiveTurn && idx === segments.length - 1}
            />
          );
          const rendered = isPrecision ? renderPrecisionRow(seg.item.id, assistantTag, prose) : prose;
          return attributionNode ? (
            <React.Fragment key={`wrap-${seg.item.id}`}>
              {attributionNode}
              {rendered}
            </React.Fragment>
          ) : (
            rendered
          );
        }

        if (seg.kind === 'activity') {
          const segSlice = activity.slices.get(seg.nodes)!;
          const { nodes, offset, expanded: segExpanded } = segSlice;
          const showToggle = segSlice.hidden > 0;
          if (!showToggle && !nodes.length) return null;
          const timeline = nodes.length ? (
            <ActivityTimeline
              key={seg.id}
              nodes={nodes}
              offset={offset}
              windowed={activity.count > VIRTUALIZATION_ITEM_THRESHOLD}
              controlled={segSlice.hidden > 0}
              isHydrated={isHydrated}
              animatedStepIds={effectiveAnimatedStepIds}
              suctionFold={mode === 'recent' || mode === 'collapsed'}
              details={state.details}
              collapsedGroups={state.collapsedGroups}
              isTurnActive={isActiveTurn && idx === segments.length - 1}
              chatStageStyle={chatStageStyle}
              onOpenDiff={onOpenDiff}
            />
          ) : null;
          const isQuiet = !isPrecision && !isEditorial;
          const primaryTitle = mode === 'recent'
            ? segExpanded ? '过程步骤' : `展开更早的 ${segSlice.hidden} 条`
            : '过程步骤';
          const countPill = mode === 'recent'
            ? `共 ${segSlice.total} 项`
            : `共 ${segSlice.total} 条`;
          const actionHint = mode === 'recent'
            ? segExpanded ? `只显示最近 ${count} 条` : '查看全部'
            : segExpanded ? '收起过程步骤' : '展开';
          const handleToggleDisplay: React.MouseEventHandler<HTMLButtonElement> = ({ currentTarget }) => {
            const scope =
              currentTarget.closest<HTMLElement>('[data-slot="activity-segment"]') ??
              articleRef.current!;
            position(
              currentTarget,
              scope,
              !segExpanded,
              mode === 'recent' && segSlice.boundary
                ? { id: segSlice.boundary, edge: 'boundary' }
                : undefined,
            );
            toggle(seg.id);
          };
          const toggleNode = showToggle ? (
            isQuiet ? (
              <button
                type="button"
                data-slot="timeline-display-toggle"
                data-segment-id={seg.id}
                data-display-mode={mode}
                aria-expanded={segExpanded}
                className={cn(
                  'group flex w-full cursor-pointer items-stretch gap-3 text-left text-[12px] text-muted-foreground tx-fast select-none hover:text-foreground',
                  segExpanded && 'sticky top-0 z-10 bg-background',
                )}
                onClick={handleToggleDisplay}
              >
                <span className="flex w-5 shrink-0 flex-col items-center" aria-hidden="true">
                  <span className="mt-[3px] flex size-5 items-center justify-center rounded text-muted-foreground tx-fast group-hover:bg-accent/70 group-hover:text-foreground">
                    <ChevronRight
                      className={cn('size-3.5 transition-transform duration-150', segExpanded && 'rotate-90')}
                      strokeWidth={1.75}
                    />
                  </span>
                  {nodes.length > 0 ? (
                    <span
                      className={cn(
                        'my-1 w-px flex-1',
                        mode === 'recent' && !segExpanded
                          ? 'border-l border-dashed border-border'
                          : 'bg-border',
                      )}
                    />
                  ) : null}
                </span>
                <span
                  className={cn(
                    'flex min-w-0 flex-1 items-center justify-between gap-2 rounded-md py-0.5 pr-1',
                    nodes.length > 0 ? 'pb-2.5' : 'pb-0.5',
                  )}
                >
                  <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="truncate font-medium text-foreground/85">{primaryTitle}</span>
                    <TimelineFoldCountPill hiddenCount={segSlice.hidden} label={countPill} />
                    {segSlice.running ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10.5px] font-medium text-primary">
                        <span aria-hidden="true" className="size-1.5 rounded-full bg-primary dot-running" />
                        执行中
                      </span>
                    ) : null}
                    {segSlice.failures > 0 ? (
                      <span className="inline-flex shrink-0 items-center rounded-full bg-destructive/10 px-1.5 py-0.5 text-[10.5px] font-medium text-destructive">
                        有 {segSlice.failures} 条失败
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-[11px] text-muted-foreground/75 tx-fast group-hover:text-foreground/80">
                    {actionHint}
                  </span>
                </span>
              </button>
            ) : (
              <button
                type="button"
                data-slot="timeline-display-toggle"
                data-segment-id={seg.id}
                data-display-mode={mode}
                aria-expanded={segExpanded}
                className={cn(
                  'group flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-border/65 bg-card/55 px-2.5 py-1.5 text-left text-[12px] text-muted-foreground tx-fast select-none hover:border-border hover:text-foreground',
                  segExpanded && 'sticky top-0 z-10 bg-background',
                )}
                onClick={handleToggleDisplay}
              >
                <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <ChevronRight
                    aria-hidden="true"
                    className={cn('size-3.5 shrink-0 transition-transform duration-150', segExpanded && 'rotate-90')}
                    strokeWidth={1.75}
                  />
                  <span className="truncate font-medium text-foreground/85">{primaryTitle}</span>
                  <TimelineFoldCountPill hiddenCount={segSlice.hidden} label={countPill} />
                  {segSlice.running ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10.5px] font-medium text-primary">
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-primary dot-running" />
                      执行中
                    </span>
                  ) : null}
                  {segSlice.failures > 0 ? (
                    <span className="inline-flex shrink-0 items-center rounded-full bg-destructive/10 px-1.5 py-0.5 text-[10.5px] font-medium text-destructive">
                      有 {segSlice.failures} 条失败
                    </span>
                  ) : null}
                </span>
                <span className="shrink-0 text-[11px] text-muted-foreground/75 tx-fast group-hover:text-foreground/80">
                  {actionHint}
                </span>
              </button>
            )
          ) : null;

          const animatedTimeline =
            mode === 'collapsed' ? (
              <AnimatePresence initial={false}>
                {timeline ? (
                  <m.div
                    key={`seg-body-${seg.id}`}
                    data-slot="timeline-suction-segment-body"
                    initial={segmentCollapsePreset.initial}
                    animate={segmentCollapsePreset.animate}
                    exit={segmentCollapsePreset.exit}
                    transition={segmentCollapsePreset.transition}
                    style={segmentCollapsePreset.style}
                    onAnimationComplete={(def) => {
                      void def;
                      const host = articleRef.current?.querySelector<HTMLElement>(
                        `[data-segment-id="${seg.id}"] [data-slot="timeline-suction-segment-body"]`,
                      );
                      clearInlineMotionFilter(host ?? null);
                    }}
                  >
                    {timeline}
                  </m.div>
                ) : null}
              </AnimatePresence>
            ) : (
              timeline
            );

          const body = (
            <div
              data-slot="activity-segment"
              data-segment-id={seg.id}
              className={cn('flex flex-col', !isQuiet && showToggle && timeline && 'gap-1.5')}
            >
              {toggleNode}
              {animatedTimeline}
            </div>
          );

          return (
            <React.Fragment key={seg.id}>
              {attributionNode}
              {isPrecision ? renderPrecisionRow(seg.id, assistantTag, body) : body}
            </React.Fragment>
          );
        }

        if (seg.kind === 'slash') {
          const slashNode = (
            <div
              key={seg.item.id}
              data-slot="slash-output"
              className="space-y-1.5 rounded-lg border border-border/80 bg-muted/45 px-3.5 py-2.5 text-[13px]"
            >
              <div className="flex items-center gap-1.5 font-mono text-[12px] font-medium text-foreground">
                <Terminal className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                <span>/{seg.item.command || 'command'}</span>
                {seg.item.isError ? (
                  <span className="text-destructive">执行失败</span>
                ) : null}
              </div>
              {seg.item.text ? (
                <pre
                  className={cn(
                    'overflow-x-auto font-mono text-[12px] leading-[1.6] whitespace-pre-wrap',
                    seg.item.isError ? 'text-destructive' : 'text-muted-foreground',
                  )}
                >
                  {seg.item.text}
                </pre>
              ) : null}
            </div>
          );
          return isPrecision ? renderPrecisionRow(seg.item.id, 'SYS', slashNode) : slashNode;
        }

        // 系统提示消息分支
        const systemNode = (
          <div
            key={seg.item.id}
            data-slot="system-notice"
            className={cn(
              'flex items-center gap-2 text-[12.5px]',
              seg.item.isError ? 'text-destructive' : 'text-muted-foreground',
            )}
          >
            {seg.item.isError ? (
              <AlertCircle className="size-3.5 shrink-0" strokeWidth={1.75} />
            ) : null}
            <span>{seg.item.text}</span>
          </div>
        );
        return isPrecision ? renderPrecisionRow(seg.item.id, 'SYS', systemNode) : systemNode;
      })}

      {showFooterActions ? (
        <div
          data-slot="turn-actions"
          className={cn(
            'flex items-center gap-1 pt-0.5 text-muted-foreground',
            isPrecision && 'sm:pl-[90px]',
          )}
        >
          <button
            type="button"
            onClick={() => void handleCopyReply()}
            title={copied ? '已复制回复' : '复制回复'}
            aria-label="复制回复"
            className="flex h-7 items-center gap-1 rounded-md px-1.5 text-[12px] tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            {copied ? (
              <>
                <Check className="size-3.5 text-primary" strokeWidth={1.75} />
                <span className="text-primary">已复制</span>
              </>
            ) : (
              <Copy className="size-3.5" strokeWidth={1.75} />
            )}
          </button>

          <button
            type="button"
            onClick={handleOpenCheckpoints}
            disabled={!checkpointEval.supported && !canRollbackFiles}
            title={
              checkpointEval.supported || canRollbackFiles
                ? '在右侧预览本轮检查点与文件变更'
                : '当前对话暂无文件检查点'
            }
            className={cn(
              'flex h-7 items-center gap-1 rounded-md px-2 text-[12px] tx-fast select-none',
              checkpointEval.supported || canRollbackFiles
                ? 'cursor-pointer hover:bg-accent hover:text-foreground'
                : 'cursor-not-allowed opacity-45',
            )}
          >
            <History className="size-3.5" strokeWidth={1.75} />
            <span>检查点</span>
          </button>
        </div>
      ) : null}
    </article>
  );
});

// 格式化精密手账时间码列使用的短时标（HH:MM）。
function formatTurnShortClock(unixMs: number): string {
  if (!Number.isFinite(unixMs) || unixMs <= 0) return '--:--';
  const date = new Date(unixMs);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

// ==============================
// 私有用户消息前置变更折叠条与分段归并辅助
// ==============================

function formatUserAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const UserMessageAttachments: React.FC<{ readonly attachments: readonly TimelineAttachment[] }> = ({
  attachments,
}) => {
  if (attachments.length === 0) return null;
  return (
    <div data-slot="user-message-attachments" className="flex flex-wrap items-center gap-2 select-none">
      {attachments.map((att, idx) => {
        const isImage =
          att.kind === 'ATTACHMENT_KIND_IMAGE' ||
          att.mimeType.toLowerCase().startsWith('image/');
        const sizeLabel = formatUserAttachmentSize(att.sizeBytes);
        const localPath = (att.localPath ?? '').trim();
        const isInteractiveFile = Boolean(localPath);
        const cardBody = (
          <>
            {isImage && att.thumbnailDataUrl ? (
              <img
                src={att.thumbnailDataUrl}
                alt={att.name}
                className="size-10 shrink-0 rounded-lg border border-border/70 object-cover"
              />
            ) : (
              <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border/70 bg-card text-muted-foreground">
                {isImage ? (
                  <ImageIcon className="size-4 text-primary" strokeWidth={1.75} />
                ) : (
                  <FileText className="size-4" strokeWidth={1.75} />
                )}
              </div>
            )}
            <div className="min-w-0 leading-tight">
              <div className="max-w-[180px] truncate font-medium text-foreground">{att.name}</div>
              <div className="font-mono text-[10px] text-muted-foreground">
                {[att.kind === 'ATTACHMENT_KIND_FILE_LINK' ? '本地路径' : isImage ? '图片' : '文件', sizeLabel]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
          </>
        );
        if (isInteractiveFile) {
          return (
            <button
              key={`${att.name}-${idx}`}
              type="button"
              data-slot="user-message-attachment"
              data-open-file="true"
              data-attachment-kind={att.kind}
              title={`在右侧预览 ${localPath}`}
              aria-label={`在右侧预览 ${localPath}`}
              onClick={() => useWorkspaceStore.getState().openRightSideForFile(localPath, 0)}
              className="flex max-w-full cursor-pointer items-center gap-2 rounded-md border border-border/75 bg-background/65 py-1.5 pr-2.5 pl-1.5 text-left text-[11.5px] tx-fast hover:border-border hover:bg-accent/65"
            >
              {cardBody}
            </button>
          );
        }
        return (
          <div
            key={`${att.name}-${idx}`}
            data-slot="user-message-attachment"
            title={att.localPath || att.name}
            className="flex max-w-full items-center gap-2 rounded-md border border-border/75 bg-background/65 py-1.5 pr-2.5 pl-1.5 text-[11.5px]"
          >
            {cardBody}
          </div>
        );
      })}
    </div>
  );
};

const UserMessageContent: React.FC<{
  readonly text: string;
  readonly attachments?: readonly TimelineAttachment[];
  readonly mentions?: readonly string[];
}> = ({ text, attachments, mentions }) => {
  const [expanded, setExpanded] = React.useState(false);
  const parsed = React.useMemo(() => parseContextDeltaPrefix(text), [text]);
  const hasAttachments = Boolean(attachments && attachments.length > 0);

  if (!parsed) {
    return (
      <div className={hasAttachments && text.trim() ? 'space-y-2' : undefined}>
        {hasAttachments && attachments ? <UserMessageAttachments attachments={attachments} /> : null}
        {text.trim() ? <VerdorMarkdown profile="chat-user" content={text} mentions={mentions} /> : null}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {hasAttachments && attachments ? <UserMessageAttachments attachments={attachments} /> : null}
      <div data-slot="user-context-delta" className="space-y-1.5">
        <button
          type="button"
          aria-expanded={expanded}
          data-slot="user-context-delta-toggle"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border/70 bg-background/55 px-2.5 py-1 text-left text-[11.5px] leading-tight text-muted-foreground tx-fast cursor-pointer hover:bg-background/85 hover:text-foreground"
        >
          <Layers className="size-3 shrink-0 opacity-75" strokeWidth={1.75} aria-hidden="true" />
          <span className="truncate tabular">已随本轮同步 {parsed.count} 项上下文变更</span>
          <ChevronRight
            className={cn(
              'size-3 shrink-0 opacity-75 transition-transform duration-150 ease-[var(--ease-standard)]',
              expanded ? 'rotate-90' : '',
            )}
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </button>

        {expanded ? (
          <div
            data-slot="user-context-delta-detail"
            className="select-text rounded-lg border border-border/65 bg-background/50 px-2.5 py-1.5 text-[12px] leading-relaxed text-muted-foreground"
          >
            {parsed.summary}
          </div>
        ) : null}
      </div>

      {parsed.body ? <VerdorMarkdown profile="chat-user" content={parsed.body} mentions={mentions} /> : null}
    </div>
  );
};

// 按渲染形态分组后的单轮内部片段联合类型。
type TurnSegment =
  | { readonly kind: 'user'; readonly item: MessageTimelineItem } // 用户输入提示词气泡
  | { readonly kind: 'steer'; readonly item: MessageTimelineItem } // 运行中插队纠偏指令
  | { readonly kind: 'follow_up'; readonly item: MessageTimelineItem } // 运行中追问排队消息
  | { readonly kind: 'assistant'; readonly item: MessageTimelineItem } // 助手 Markdown 正文段落
  | { readonly kind: 'slash'; readonly item: MessageTimelineItem } // 斜杠命令执行输出块
  | { readonly kind: 'system'; readonly item: MessageTimelineItem } // 会话系统/错误提示行
  | { readonly kind: 'activity'; readonly id: string; readonly nodes: ActivityTimelineNode[] }; // 连续合并的活动时间轴组

// 判断时间轴条目是否应归并至统一 ActivityTimeline 垂直轴中。
function isActivityItem(item: TimelineItem): item is ActivityTimelineNode {
  return (
    item.kind === 'thinking' ||
    item.kind === 'tool_call' ||
    item.kind === 'approval_resolved'
  );
}

// 问答确认提交后的单一时间轴留痕节点：与幽篁无卡片时间轴美学融为一体（零厚重大灰框、零粗边框，bugs/0092）。
const AskQuestionReplyReceipt = React.memo(function AskQuestionReplyReceipt({
  reply,
  contextDelta,
}: {
  reply: ParsedAskQuestionReply;
  contextDelta?: ParsedContextDeltaPrefix | null;
}) {
  const [collapsed, setCollapsed] = React.useState(false);
  const canToggle = reply.items.length > 2;

  return (
    <TimelineRailItem
      data-slot="ask-question-reply-card"
      showConnector={false}
      connectorSpacing="compact"
      icon={
        <MessageCircleQuestion
          className="size-3.5 text-primary"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      }
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5 py-0.5 text-[12.5px] leading-snug select-none">
          <span className="font-medium text-foreground/90">已确认问答</span>
          <span className="inline-flex h-[18px] shrink-0 items-center rounded-full border border-border/80 bg-muted/65 px-1.5 font-mono text-[10px] leading-none text-muted-foreground tabular">
            共 {reply.items.length} 项
          </span>
          {contextDelta ? (
            <span
              className="truncate text-[11px] text-muted-foreground/80"
              title={contextDelta.summary}
            >
              · 上下文变更 {contextDelta.count} 项
            </span>
          ) : null}
          {canToggle ? (
            <button
              type="button"
              aria-expanded={!collapsed}
              onClick={() => setCollapsed((prev) => !prev)}
              className="ml-auto inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <span>{collapsed ? '展开回答' : '收起'}</span>
            </button>
          ) : null}
        </div>

        {!collapsed ? (
          <dl className="mt-1 space-y-1.5 border-l border-border/80 pl-3">
            {reply.items.map((entry, idx) => (
              <div
                key={`${idx}-${entry.question}`}
                data-slot="ask-question-reply-item"
                className="space-y-0.5 text-[12.5px] leading-snug"
              >
                <dt className="text-[11.5px] text-muted-foreground">
                  {reply.items.length > 1 ? (
                    <span className="mr-1 font-mono text-[10.5px] text-muted-foreground/75 tabular">
                      {idx + 1}.
                    </span>
                  ) : null}
                  {entry.question}
                </dt>
                <dd className="select-text font-medium text-foreground whitespace-pre-wrap break-words">
                  {entry.answer}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
    </TimelineRailItem>
  );
});

/**
 * 折叠栏计数胶囊：当部分折叠模式新增被向上吸入的步骤时，触发一次轻克制的 `SPRING_VELVET_CARD` 承接脉冲。
 */
const TimelineFoldCountPill = React.memo(function TimelineFoldCountPill({
  hiddenCount,
  label,
}: {
  readonly hiddenCount: number;
  readonly label: string;
}) {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const prevHiddenRef = React.useRef<number>(hiddenCount);
  const [pulseCount, setPulseCount] = React.useState(0);

  React.useEffect(() => {
    const prev = prevHiddenRef.current;
    prevHiddenRef.current = hiddenCount;
    if (hiddenCount > prev && effectiveMode === 'full') {
      setPulseCount((v) => v + 1);
    }
  }, [hiddenCount, effectiveMode]);

  const baseClass =
    'inline-flex h-[18px] shrink-0 items-center rounded-full border border-border/80 bg-muted/65 px-1.5 font-mono text-[10px] leading-none text-muted-foreground tabular';

  if (effectiveMode !== 'full' || pulseCount === 0) {
    return (
      <span data-slot="timeline-fold-count-pill" className={baseClass}>
        {label}
      </span>
    );
  }

  return (
    <m.span
      key={pulseCount}
      data-slot="timeline-fold-count-pill"
      initial={{ scale: 1.09 }}
      animate={{ scale: 1 }}
      transition={SPRING_VELVET_CARD}
      className={baseClass}
    >
      {label}
    </m.span>
  );
});

function isQuestionToolItem(item: TimelineItem): item is ToolCallTimelineItem {
  return (
    item.kind === 'tool_call' &&
    (item.activity.verb === 'question' || isAskUserQuestionToolName(item.toolName))
  );
}

// 将扁平的 Turn 条目列表按连续性聚合成渲染片段，保证相邻活动节点共享同一条纵向引线。
function groupTurnSegments(
  items: readonly TimelineItem[],
  options?: {
    readonly turnStatus?: TimelineTurn['status'];
    readonly isLatestTurn?: boolean;
    readonly hasSubsequentAskReply?: boolean;
  },
): TurnSegment[] {
  const segments: TurnSegment[] = [];
  let currentActivity: ActivityTimelineNode[] | null = null;

  const flushActivity = () => {
    if (currentActivity && currentActivity.length > 0) {
      segments.push({
        kind: 'activity',
        id: `act-${currentActivity[0].id}`,
        nodes: currentActivity,
      });
      currentActivity = null;
    }
  };

  // 检测本轮是否已有问答回执（或下一轮直接以问答回执开场），用于收敛冗余的「提问中 / 已提问」步骤行（bugs/0092）。
  const hasInlineAskReply = items.some((item) => {
    if (item.kind === 'user') {
      if (item.attachments?.length) return false;
      const deltaPrefix = parseContextDeltaPrefix(item.text);
      return Boolean(parseAskUserQuestionReplyMessage(deltaPrefix ? deltaPrefix.body : item.text));
    }
    if (item.kind === 'steer' || item.kind === 'follow_up') {
      return Boolean(parseAskUserQuestionReplyMessage(item.text));
    }
    return false;
  });
  const suppressQuestionTools = hasInlineAskReply || Boolean(options?.hasSubsequentAskReply);

  // 先索引整轮，审批与操作可能被正文隔开，且到达顺序不固定；同时按 toolCallId 去重重复的 question 工具项。
  const callCounts = new Map<string, number>();
  const granted = new Set<string>();
  const suppressedQuestionToolIds = new Set<string>();
  const lastQuestionIdxByCallId = new Map<string, number>();

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    if (isQuestionToolItem(item)) {
      if (item.toolCallId.trim()) {
        lastQuestionIdxByCallId.set(item.toolCallId, i);
      }
      const isPendingLatest = Boolean(options?.isLatestTurn && item.status !== 'completed');
      if (suppressQuestionTools || isPendingLatest) {
        if (item.toolCallId.trim()) {
          suppressedQuestionToolIds.add(item.toolCallId);
        }
        continue;
      }
    }
    if (item.kind === 'tool_call' && item.toolCallId.trim()) {
      callCounts.set(item.toolCallId, (callCounts.get(item.toolCallId) ?? 0) + 1);
    }
    if (item.kind === 'approval_resolved' && isApprovalAllowed(item.decision) && item.toolCallId) {
      granted.add(item.toolCallId);
    }
  }
  // 只有确实能原位展示的授权才收起审计行。缺失、未命中或歧义 ID 均保留原记录。
  for (const id of granted) {
    if (callCounts.get(id) !== 1) granted.delete(id);
  }

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    if (item.kind === 'approval_resolved') {
      if (item.toolCallId && suppressedQuestionToolIds.has(item.toolCallId)) continue;
      if (granted.has(item.toolCallId) && isApprovalAllowed(item.decision)) continue;
    }
    if (isQuestionToolItem(item)) {
      // 1. 已被同轮或下一轮「已确认问答」回执承接的提问步骤彻底收敛，杜绝多条割裂展示
      if (suppressQuestionTools) continue;
      // 2. 实时待回答态已收口至输入舱顶沿 DockedRim 弹出托盘，不在时间轴内残留「提问中 …」
      if (options?.isLatestTurn && item.status !== 'completed') continue;
      // 3. 同一 toolCallId 若存在多条记录（如旧 running + 新 completed），只保留末条
      if (item.toolCallId.trim() && lastQuestionIdxByCallId.get(item.toolCallId) !== i) continue;
    }

    if (isActivityItem(item)) {
      if (!currentActivity) {
        currentActivity = [];
      }
      let normalized: ActivityTimelineNode =
        item.kind === 'tool_call' && granted.has(item.toolCallId)
          ? { ...item, approvalGranted: true }
          : item;
      // 历史或已结束轮次中未收敛的提问节点绝不残留「提问中」状态
      if (
        normalized.kind === 'tool_call' &&
        isQuestionToolItem(normalized) &&
        normalized.status !== 'completed' &&
        options?.turnStatus !== 'running'
      ) {
        normalized = { ...normalized, status: 'completed' };
      }
      currentActivity.push(normalized);
      continue;
    }

    flushActivity();

    switch (item.kind) {
      case 'user':
        segments.push({ kind: 'user', item });
        break;
      case 'steer':
        segments.push({ kind: 'steer', item });
        break;
      case 'follow_up':
        segments.push({ kind: 'follow_up', item });
        break;
      case 'assistant':
        segments.push({ kind: 'assistant', item });
        break;
      case 'slash':
        segments.push({ kind: 'slash', item });
        break;
      case 'system':
        segments.push({ kind: 'system', item });
        break;
    }
  }

  flushActivity();
  return segments;
}
