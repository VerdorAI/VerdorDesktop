/**
 * `[Renderer]` 对话时间线轮次共享子零件（用户消息气泡、回退/分叉控制、问答回执、渠道署名、底栏操作与活态微流槽）。
 *
 * @remarks
 * 由 {@link FlowTimelineBlockView}（单层扁平块虚拟视口渲染路径）与 {@link MessageTurn}（单轮聚合渲染路径）共享，
 * 避免循环依赖并保证历史块与活跃轮次视觉与交互 100% 单一真源（`design/0052`）。
 */

import * as React from 'react';
import { m } from 'motion/react';
import {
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
  Zap,
} from 'lucide-react';
import type {
  HarnessCapabilities__Output,
  RollbackMode,
  TurnCheckpointSummary__Output,
} from '@shared/types/index';
import { VerdorMarkdown } from '@/components/markdown';
import { useMagicSendGenieTarget } from '@/components/ui/magic-send-genie';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TimelineRailItem } from '@/components/ui/timeline-rail';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import { evaluateHarnessFeature } from '@/entities/harness/capabilities';
import type {
  LiveActivityPhase,
  MessageTimelineItem,
  TimelineAttachment,
  TimelineTurn,
} from '@/entities/timeline/index';
import {
  parseAskUserQuestionReplyMessage,
  type ParsedAskQuestionReply,
} from '@/features/approval/index';
import { resolveEffectiveMotionMode, SPRING_VELVET_CARD } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore, type ChatStageStyle } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { resolveContinuationChannelLabel } from './ContinuationMarkerRow';

// ==============================
// 导出前置上下文变更解析器与格式化辅助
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

/** 格式化精密手账时间码列使用的短时标（`HH:MM`）。 */
export function formatTurnShortClock(unixMs: number): string {
  if (!Number.isFinite(unixMs) || unixMs <= 0) return '--:--';
  const date = new Date(unixMs);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/** 根据活跃态与实况阶段推导精密手账时间码标签。 */
export function resolvePrecisionAssistantTag(
  isActiveTurn: boolean,
  livePhase?: LiveActivityPhase,
): 'LIVE' | 'WAIT' | 'STALL' | 'DONE' {
  if (!isActiveTurn) return 'DONE';
  if (livePhase === 'approval') return 'WAIT';
  if (livePhase === 'stalled') return 'STALL';
  return 'LIVE';
}

/** 渲染精密手账左侧等宽时间码双列布局。 */
export function renderPrecisionRow(
  key: string,
  tag: 'USER' | 'LIVE' | 'WAIT' | 'STALL' | 'DONE' | 'SYS',
  turnClock: string,
  content: React.ReactNode,
): React.ReactElement {
  return (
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
}

// ==============================
// 导出用户消息、回执、署名与底栏操作组件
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
                  <ImageIcon className="size-4 text-muted-foreground" strokeWidth={1.75} />
                ) : (
                  <FileText className="size-4 text-muted-foreground" strokeWidth={1.75} />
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

export const UserMessageContent: React.FC<{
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

        <VelvetCollapse open={expanded} lazyMount dataSlot="user-context-delta-collapse">
          <div
            data-slot="user-context-delta-detail"
            className="select-text rounded-lg border border-border/65 bg-background/50 px-2.5 py-1.5 text-[12px] leading-relaxed text-muted-foreground"
          >
            {parsed.summary}
          </div>
        </VelvetCollapse>
      </div>

      {parsed.body ? <VerdorMarkdown profile="chat-user" content={parsed.body} mentions={mentions} /> : null}
    </div>
  );
};

/** 问答确认提交后的单一时间轴留痕节点（对齐 `bugs/0092` 与 `design/0052` 青金石蓝语义左轨里程碑，与 Git 提交同色系）。 */
export const AskQuestionReplyReceipt = React.memo(function AskQuestionReplyReceipt({
  reply,
  contextDelta,
  railMode = 'legacy',
}: {
  readonly reply: ParsedAskQuestionReply;
  readonly contextDelta?: ParsedContextDeltaPrefix | null;
  readonly railMode?: 'legacy' | 'semantic';
}) {
  const [collapsed, setCollapsed] = React.useState(false);
  const canToggle = reply.items.length > 2;
  const isSemanticRail = railMode === 'semantic';

  const body = (
    <div data-slot={isSemanticRail ? 'ask-question-reply-card' : undefined} className="min-w-0">
      <div className="flex min-h-[22px] flex-wrap items-center gap-1.5 text-[13px] leading-snug select-none">
        {isSemanticRail ? (
          <MessageCircleQuestion
            className="size-3.5 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        ) : null}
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

      <VelvetCollapse open={!collapsed} dataSlot="ask-question-reply-body">
        <dl className="space-y-1.5 border-l border-border/80 pt-1 pl-3">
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
      </VelvetCollapse>
    </div>
  );

  if (isSemanticRail) {
    return body;
  }

  return (
    <TimelineRailItem
      data-slot="ask-question-reply-card"
      showConnector={false}
      connectorSpacing="compact"
      icon={
        <MessageCircleQuestion
          className="size-3.5 text-muted-foreground"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      }
    >
      {body}
    </TimelineRailItem>
  );
});

/** 首条占位与真实回合共用气泡内容盒。 */
export function userBubbleClassName(style: ChatStageStyle): string {
  if (style === 'precision-workbench') {
    return 'rounded-lg border border-border/75 bg-secondary/75 px-3.5 py-2.5 text-[14px] leading-[1.6] text-foreground break-words';
  }
  if (style === 'editorial-study') {
    return 'w-full rounded-r-lg border-l-2 border-primary/55 bg-secondary/55 px-4 py-2.5 text-[14.5px] leading-[1.68] text-foreground break-words';
  }
  return 'max-w-[82%] rounded-lg border border-border/60 bg-secondary px-4 py-2.5 text-[14.5px] leading-[1.6] text-foreground break-words';
}

/** 用户消息气泡及悬停分叉/三模回退弹出菜单。 */
export const UserMessageBlock = React.memo(function UserMessageBlock({
  turn,
  item,
  chatStageStyle,
  isActiveTurn = false,
  capabilities,
  canFork = false,
  onForkFromTurn,
  canRollback = false,
  canRollbackFiles = false,
  checkpointSummary = null,
  onRollbackToTurn,
  onOpenCheckpoints,
}: {
  readonly turn: TimelineTurn;
  readonly item: MessageTimelineItem;
  readonly chatStageStyle: ChatStageStyle;
  readonly isActiveTurn?: boolean;
  readonly capabilities?: HarnessCapabilities__Output | null;
  readonly canFork?: boolean;
  readonly onForkFromTurn?: (turn: TimelineTurn, userText?: string) => void;
  readonly canRollback?: boolean;
  readonly canRollbackFiles?: boolean;
  readonly checkpointSummary?: TurnCheckpointSummary__Output | null;
  readonly onRollbackToTurn?: (turn: TimelineTurn, mode?: RollbackMode) => void;
  readonly onOpenCheckpoints?: () => void;
}) {
  const [rollbackMenuOpen, setRollbackMenuOpen] = React.useState(false);
  const checkpointEval = React.useMemo(
    () => evaluateHarnessFeature(capabilities ?? null, 'checkpointUndo'),
    [capabilities],
  );

  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const userBubbleRef = React.useRef<HTMLDivElement | null>(null);
  const deltaPrefix = parseContextDeltaPrefix(item.text);
  const askReply = !item.attachments?.length
    ? parseAskUserQuestionReplyMessage(deltaPrefix ? deltaPrefix.body : item.text)
    : null;
  const forkCandidateText = deltaPrefix ? deltaPrefix.body : item.text;
  useMagicSendGenieTarget(userBubbleRef, activeSessionId, forkCandidateText, !askReply);
  const isPrecision = chatStageStyle === 'precision-workbench';
  const isEditorial = chatStageStyle === 'editorial-study';
  const turnClock = formatTurnShortClock(turn.startedUnixMs);

  if (askReply) {
    const receiptNode = <AskQuestionReplyReceipt reply={askReply} contextDelta={deltaPrefix} />;
    return isPrecision ? renderPrecisionRow(item.id, 'DONE', turnClock, receiptNode) : receiptNode;
  }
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

  const handleOpenCheckpoints = () => {
    if (!checkpointEval.supported && !canRollbackFiles) return;
    setRollbackMenuOpen(false);
    if (onOpenCheckpoints) {
      onOpenCheckpoints();
      return;
    }
    useWorkspaceStore.getState().openRightSideForCheckpoint(turn.turnId, 0);
  };

  const selectRollbackMode = (mode: RollbackMode) => {
    setRollbackMenuOpen(false);
    onRollbackToTurn?.(turn, mode);
  };

  const renderActions = (alignClassName: string) =>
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
              {effectiveCanFiles || checkpointSummary ? (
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
                    <div className="text-[12.5px] font-medium text-foreground">回退对话与文件</div>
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
                    <div className="text-[12.5px] font-medium text-foreground">仅回退对话</div>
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
                    <div className="text-[12.5px] font-medium text-foreground">仅还原文件</div>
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
      item.id,
      'USER',
      turnClock,
      <div className="group">
        <div
          ref={userBubbleRef}
          data-slot="user-message"
          className={userBubbleClassName(chatStageStyle)}
        >
          <UserMessageContent
            text={item.text}
            attachments={item.attachments}
            mentions={item.mentions}
          />
        </div>
        {renderActions('justify-start')}
      </div>,
    );
  }
  if (isEditorial) {
    return (
      <div className="group flex flex-col items-stretch">
        <div
          ref={userBubbleRef}
          data-slot="user-message"
          className={userBubbleClassName(chatStageStyle)}
        >
          <UserMessageContent
            text={item.text}
            attachments={item.attachments}
            mentions={item.mentions}
          />
        </div>
        {renderActions('justify-end')}
      </div>
    );
  }
  return (
    <div className="group flex flex-col items-end">
      <div
        ref={userBubbleRef}
        data-slot="user-message"
        className={userBubbleClassName(chatStageStyle)}
      >
        <UserMessageContent
          text={item.text}
          attachments={item.attachments}
          mentions={item.mentions}
        />
      </div>
      {renderActions('justify-end')}
    </div>
  );
});

/** Steer 插队 / FollowUp 追问消息块。 */
export const SteerOrFollowUpBlock = React.memo(function SteerOrFollowUpBlock({
  turn,
  item,
  subKind,
  chatStageStyle,
}: {
  readonly turn: TimelineTurn;
  readonly item: MessageTimelineItem;
  readonly subKind: 'steer' | 'follow_up';
  readonly chatStageStyle: ChatStageStyle;
}) {
  const isPrecision = chatStageStyle === 'precision-workbench';
  const turnClock = formatTurnShortClock(turn.startedUnixMs);
  const askReply = parseAskUserQuestionReplyMessage(item.text);
  if (askReply) {
    const receiptNode = <AskQuestionReplyReceipt reply={askReply} />;
    return isPrecision ? renderPrecisionRow(item.id, 'DONE', turnClock, receiptNode) : receiptNode;
  }

  const isSteer = subKind === 'steer';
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
        <UserMessageContent text={item.text} mentions={item.mentions} />
      </div>
    </div>
  );
  if (isPrecision) {
    return renderPrecisionRow(item.id, 'USER', turnClock, node);
  }
  return <div className="flex justify-end">{node}</div>;
});

/** 渠道归属署名头（严格按轮次自身 `segmentProviderId` / `segmentHarnessKind` 渲染）。 */
export const TurnChannelAttribution = React.memo(function TurnChannelAttribution({
  turn,
  chatStageStyle,
  providerDisplayNames,
}: {
  readonly turn: TimelineTurn;
  readonly chatStageStyle: ChatStageStyle;
  readonly providerDisplayNames?: ReadonlyMap<string, string>;
}) {
  const hasSegmentAttribution = Boolean(
    (turn.segmentProviderId && turn.segmentProviderId.trim()) ||
      (turn.segmentHarnessKind &&
        turn.segmentHarnessKind.trim() &&
        turn.segmentHarnessKind !== 'HARNESS_KIND_UNSPECIFIED'),
  );
  if (!hasSegmentAttribution) return null;
  const label = resolveContinuationChannelLabel(
    turn.segmentProviderId,
    turn.segmentHarnessKind,
    providerDisplayNames,
  );
  if (!label) return null;

  return (
    <div
      data-slot="turn-channel-attribution"
      data-provider-id={turn.segmentProviderId || undefined}
      data-segment-id={turn.segmentId !== undefined ? String(turn.segmentId) : undefined}
      className={cn(
        'mb-1.5 flex flex-wrap items-baseline gap-1.5 text-[12px] leading-snug select-none',
        chatStageStyle === 'precision-workbench' && 'sm:pl-[90px]',
      )}
    >
      <span className="font-semibold text-primary">{label}</span>
      {turn.requestedModel?.modelId ? (
        <span className="text-[11.5px] text-muted-foreground">{turn.requestedModel.modelId}</span>
      ) : null}
    </div>
  );
});

/** 轮次尾部轻量操作栏（复制回复 + 预览检查点）。 */
export const TurnFooterActions = React.memo(function TurnFooterActions({
  turn,
  assistantPlainText,
  chatStageStyle,
  capabilities,
  canRollbackFiles = false,
  onOpenCheckpoints,
}: {
  readonly turn: TimelineTurn;
  readonly assistantPlainText: string;
  readonly chatStageStyle: ChatStageStyle;
  readonly capabilities?: HarnessCapabilities__Output | null;
  readonly canRollbackFiles?: boolean;
  readonly onOpenCheckpoints?: () => void;
}) {
  const [copied, setCopied] = React.useState(false);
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
      // 无权限或非安全上下文静默忽略
    }
  }, [assistantPlainText]);

  const handleOpenCheckpoints = React.useCallback(() => {
    if (!checkpointEval.supported && !canRollbackFiles) return;
    if (onOpenCheckpoints) {
      onOpenCheckpoints();
      return;
    }
    useWorkspaceStore.getState().openRightSideForCheckpoint(turn.turnId, 0);
  }, [canRollbackFiles, checkpointEval.supported, onOpenCheckpoints, turn.turnId]);

  return (
    <div
      data-slot="turn-actions"
      className={cn(
        'flex items-center gap-1 pt-0.5 text-muted-foreground',
        chatStageStyle === 'precision-workbench' && 'sm:pl-[90px]',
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
  );
});

/** 折叠栏计数胶囊：当 `recent` 模式新增被吸纳的步骤时触发一次克制 `SPRING_VELVET_CARD` 脉冲。 */
export const TimelineFoldCountPill = React.memo(function TimelineFoldCountPill({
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

/** 全折叠模式下的活态动作微流轮播槽（Live Ticker：新动作自下 `+10px` 柔焦顶入，对齐 `design/0052` §2.3B）。 */
export const LiveCollapsedTicker = React.memo(function LiveCollapsedTicker({
  tickerKey,
  text,
}: {
  readonly tickerKey: string;
  readonly text: string;
}) {
  if (!text) return null;
  return (
    <span
      data-slot="timeline-live-ticker"
      className="relative inline-flex h-[18px] min-w-0 flex-1 items-center overflow-hidden"
    >
      <span
        key={tickerKey}
        className="verdor-live-ticker-in block min-w-0 truncate text-[12px] text-muted-foreground"
      >
        {text}
      </span>
    </span>
  );
});
