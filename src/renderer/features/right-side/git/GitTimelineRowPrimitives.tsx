/**
 * `[Renderer]` Git 历史与对话记录共用的时间线泳道图、徽标、紧凑双行内容与搜索框共享原语。
 *
 * @remarks
 * 由 {@link GitHistoryView} 与 {@link CheckpointsTab} 共同复用，保持「历史」与「对话记录」
 * 在轨道几何（`LANE_WIDTH` / `GRAPH_PADDING_X` / `46px` 紧凑行高）、节点视觉、语义徽标、
 * 全宽悬停滑板与顶部搜索条上的 100% 视觉同源，避免两套风格割裂。
 */

import * as React from 'react';
import { Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ActionTooltip } from '@/components/ui/tooltip';
import {
  LANE_WIDTH,
  MAX_RENDERED_LANES,
  ROW_HEIGHT,
  clampLane,
  type CommitGraphRowLayout,
  type GraphCurveSegment,
} from './commitGraphLayout';

// ==============================
// 导出共享几何与样式常量
// ==============================

/** 泳道图左右内边距（px）。 */
export const GRAPH_PADDING_X = 4;

/** 窄栏/紧凑列表双行标准行高（px），对齐 Git 历史基线。 */
export const GIT_TIMELINE_COMPACT_ROW_HEIGHT = ROW_HEIGHT;

/** 单泳道线性时间线 SVG 固定宽度（px）。 */
export const GIT_TIMELINE_SINGLE_LANE_WIDTH = LANE_WIDTH + GRAPH_PADDING_X * 2;

/** 共享全宽悬停滑板样式类（配合 `useHoverPlate` 使用）。 */
export const GIT_TIMELINE_HOVER_PLATE_CLASS =
  'pointer-events-none absolute top-0 left-0 bg-accent/55 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out';

/** 共享紧凑行基础交互容器样式类。 */
export const GIT_TIMELINE_ROW_BASE_CLASS =
  'flex h-full w-full cursor-pointer items-stretch text-left tx-fast select-none outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring';

/** 共享时间线胶囊徽标语义色调枚举。 */
export type GitTimelineBadgeTone = 'head' | 'local' | 'remote' | 'tag';

const BADGE_TONE_CLASS: Readonly<Record<GitTimelineBadgeTone, string>> = {
  head: 'border-emphasis/40 bg-emphasis/14 text-emphasis',
  local: 'border-[var(--verdor-lapis)]/35 bg-[var(--verdor-lapis)]/12 text-[var(--verdor-lapis)]',
  remote: 'border-border bg-muted/60 text-muted-foreground',
  tag: 'border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/12 text-[var(--verdor-amber)]',
};

// ==============================
// 导出泳道颜色与 SVG 路径几何工具
// ==============================

/** 将色槽编号映射为双主题语义泳道颜色 CSS 变量。 */
export function laneColorVar(colorSlot: number): string {
  const normalized =
    ((Math.trunc(colorSlot) % MAX_RENDERED_LANES) + MAX_RENDERED_LANES) % MAX_RENDERED_LANES;
  return `var(--git-lane-${normalized})`;
}

/** 计算给定泳道在 SVG 中的中心横坐标（px）。 */
export function laneCenterX(lane: number): number {
  return clampLane(lane) * LANE_WIDTH + LANE_WIDTH / 2 + GRAPH_PADDING_X;
}

/** 构造单条泳道连线的 SVG Path 命令字符串。 */
export function buildSegmentPath(seg: GraphCurveSegment, rowHeight: number): string {
  const fromX = laneCenterX(seg.fromLane);
  const toX = laneCenterX(seg.toLane);
  const half = rowHeight / 2;

  switch (seg.kind) {
    case 'pass':
      return `M ${fromX} 0 L ${fromX} ${rowHeight}`;
    case 'incoming':
    case 'merge-in': {
      if (fromX === toX) {
        return `M ${toX} 0 L ${toX} ${half}`;
      }
      const c1y = Math.round(half * 0.55 * 10) / 10;
      const c2y = Math.round(half * 0.45 * 10) / 10;
      return `M ${fromX} 0 C ${fromX} ${c1y}, ${toX} ${c2y}, ${toX} ${half}`;
    }
    case 'outgoing':
    case 'fork-out': {
      if (fromX === toX) {
        return `M ${fromX} ${half} L ${fromX} ${rowHeight}`;
      }
      const c1y = Math.round((half + half * 0.55) * 10) / 10;
      const c2y = Math.round((half + half * 0.45) * 10) / 10;
      return `M ${fromX} ${half} C ${fromX} ${c1y}, ${toX} ${c2y}, ${toX} ${rowHeight}`;
    }
  }
}

/** 为单泳道线性时间线（如对话记录）构造兼容 {@link CommitGraphSvg} 的行布局。 */
export function buildLinearTimelineGraphLayout(opts: {
  readonly id?: string;
  readonly hasPrev: boolean;
  readonly hasNext: boolean;
  readonly colorSlot?: number;
  readonly isHollow?: boolean;
}): CommitGraphRowLayout {
  const colorSlot = opts.colorSlot ?? 0;
  const segments: GraphCurveSegment[] = [];
  if (opts.hasPrev) {
    segments.push({ kind: 'incoming', fromLane: 0, toLane: 0, colorSlot });
  }
  if (opts.hasNext) {
    segments.push({ kind: 'outgoing', fromLane: 0, toLane: 0, colorSlot });
  }
  return {
    hash: opts.id ?? '',
    lane: 0,
    colorSlot,
    maxLane: 0,
    isMerge: Boolean(opts.isHollow),
    isRoot: !opts.hasNext,
    isTruncatedParent: false,
    segments,
  };
}

// ==============================
// 导出共享泳道图 SVG 组件
// ==============================

/** {@link LocalChangesGraphSvg} 属性。 */
export interface LocalChangesGraphSvgProps {
  readonly lane: number;
  readonly colorSlot: number;
  readonly width: number;
  readonly rowHeight: number;
  readonly connectDown: boolean;
}

/** `[Renderer]` 顶部「本地未提交变更（HEAD*）」虚线圆环与向下连接线 SVG。 */
export const LocalChangesGraphSvg = React.memo(function LocalChangesGraphSvg({
  lane,
  colorSlot,
  width,
  rowHeight,
  connectDown,
}: LocalChangesGraphSvgProps) {
  const dotX = laneCenterX(lane);
  const dotY = rowHeight / 2;
  const strokeColor = laneColorVar(colorSlot);

  return (
    <svg
      data-slot="git-history-local-graph-svg"
      width={width}
      height={rowHeight}
      viewBox={`0 0 ${width} ${rowHeight}`}
      aria-hidden="true"
      className="block shrink-0"
    >
      {connectDown ? (
        <line
          x1={dotX}
          y1={dotY + 4}
          x2={dotX}
          y2={rowHeight}
          stroke={strokeColor}
          strokeWidth={1.5}
          strokeDasharray="2.5 2"
          strokeLinecap="round"
        />
      ) : null}
      <circle
        cx={dotX}
        cy={dotY}
        r={5.5}
        fill="none"
        stroke="var(--emphasis)"
        strokeOpacity={0.4}
        strokeWidth={1.25}
        strokeDasharray="2 1.8"
      />
      <circle
        cx={dotX}
        cy={dotY}
        r={3.1}
        fill="var(--card)"
        stroke="var(--emphasis)"
        strokeWidth={1.7}
      />
    </svg>
  );
});

/** {@link CommitGraphSvg} 属性。 */
export interface CommitGraphSvgProps {
  readonly layout: CommitGraphRowLayout;
  readonly width: number;
  readonly rowHeight: number;
  readonly isHead: boolean;
  /** 若顶部存在「本地未提交变更（HEAD*）」且当前行正是 HEAD 提交，则在上半部绘制虚线衔接至 HEAD 节点。 */
  readonly localIncomingColorSlot?: number | null;
  /** 若远端领先本地 HEAD 导致 HEAD 不在首行，则在 HEAD 上方的中间行对应泳道绘制虚线贯通线。 */
  readonly localPassThrough?: { readonly lane: number; readonly colorSlot: number } | null;
  /** 可选自定义 `data-slot`，默认 `'git-history-graph-svg'`。 */
  readonly dataSlot?: string;
}

/** `[Renderer]` Git 历史与对话记录共用的泳道连线与圆点节点 SVG。 */
export const CommitGraphSvg = React.memo(function CommitGraphSvg({
  layout,
  width,
  rowHeight,
  isHead,
  localIncomingColorSlot = null,
  localPassThrough = null,
  dataSlot = 'git-history-graph-svg',
}: CommitGraphSvgProps) {
  const dotX = laneCenterX(layout.lane);
  const dotY = rowHeight / 2;
  const dotColor = laneColorVar(layout.colorSlot);

  return (
    <svg
      data-slot={dataSlot}
      width={width}
      height={rowHeight}
      viewBox={`0 0 ${width} ${rowHeight}`}
      aria-hidden="true"
      className="block shrink-0"
    >
      {layout.segments.map((seg, idx) => (
        <path
          key={idx}
          d={buildSegmentPath(seg, rowHeight)}
          fill="none"
          stroke={laneColorVar(seg.colorSlot)}
          strokeWidth={1.5}
          strokeLinecap="round"
        />
      ))}
      {localPassThrough ? (
        <line
          data-slot="git-history-local-passthrough"
          x1={laneCenterX(localPassThrough.lane)}
          y1={0}
          x2={laneCenterX(localPassThrough.lane)}
          y2={rowHeight}
          stroke={laneColorVar(localPassThrough.colorSlot)}
          strokeWidth={1.5}
          strokeDasharray="2.5 2"
          strokeLinecap="round"
        />
      ) : null}
      {localIncomingColorSlot !== null ? (
        <line
          data-slot="git-history-local-incoming"
          x1={dotX}
          y1={0}
          x2={dotX}
          y2={Math.max(0, dotY - 5.75)}
          stroke={laneColorVar(localIncomingColorSlot)}
          strokeWidth={1.5}
          strokeDasharray="2.5 2"
          strokeLinecap="round"
        />
      ) : null}
      {layout.isTruncatedParent ? (
        <line
          x1={dotX}
          y1={dotY + 4}
          x2={dotX}
          y2={rowHeight}
          stroke={dotColor}
          strokeWidth={1.4}
          strokeDasharray="2 2.5"
          opacity={0.78}
        />
      ) : null}
      {isHead ? (
        <>
          <circle
            cx={dotX}
            cy={dotY}
            r={5.75}
            fill="none"
            stroke={dotColor}
            strokeOpacity={0.35}
            strokeWidth={1.75}
          />
          <circle
            cx={dotX}
            cy={dotY}
            r={3.2}
            fill={dotColor}
            stroke="var(--card)"
            strokeWidth={1.4}
          />
        </>
      ) : layout.isMerge ? (
        <>
          <circle
            cx={dotX}
            cy={dotY}
            r={3.9}
            fill="var(--card)"
            stroke={dotColor}
            strokeWidth={1.65}
          />
          <circle cx={dotX} cy={dotY} r={1.6} fill={dotColor} />
        </>
      ) : (
        <circle
          cx={dotX}
          cy={dotY}
          r={2.9}
          fill={dotColor}
          stroke="var(--card)"
          strokeWidth={1.2}
        />
      )}
    </svg>
  );
});

/** {@link CommitGraphContinuationRail} 属性。 */
export interface CommitGraphContinuationRailProps {
  /** 泳道编号（默认 `0`）。 */
  readonly lane?: number;
  /** 泳道色槽（默认 `0`）。 */
  readonly colorSlot?: number;
  /** 轨道容器宽度（px，默认 {@link GIT_TIMELINE_SINGLE_LANE_WIDTH}）。 */
  readonly width?: number;
  /** 下方是否还有后续节点（为 `false` 时在底部柔和收束）。 */
  readonly continuesBelow?: boolean;
}

/**
 * `[Renderer]` 展开态详情区域左侧的同源泳道延续竖线，与上方 {@link CommitGraphSvg} 在同一 `laneCenterX` 对齐。
 */
export const CommitGraphContinuationRail = React.memo(function CommitGraphContinuationRail({
  lane = 0,
  colorSlot = 0,
  width = GIT_TIMELINE_SINGLE_LANE_WIDTH,
  continuesBelow = true,
}: CommitGraphContinuationRailProps) {
  const x = laneCenterX(lane);
  const strokeColor = laneColorVar(colorSlot);

  return (
    <div
      aria-hidden="true"
      style={{ width }}
      className="relative shrink-0 self-stretch"
    >
      <svg
        width={width}
        height="100%"
        aria-hidden="true"
        className="block h-full w-full"
      >
        <line
          x1={x}
          y1={0}
          x2={x}
          y2="100%"
          stroke={strokeColor}
          strokeOpacity={continuesBelow ? 1 : 0.45}
          strokeWidth={1.5}
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
});

// ==============================
// 导出共享紧凑行内容、胶囊徽标与搜索框
// ==============================

/** {@link GitTimelineBadge} 属性。 */
export interface GitTimelineBadgeProps {
  readonly tone?: GitTimelineBadgeTone;
  readonly title?: string;
  readonly className?: string;
  readonly children: React.ReactNode;
}

/** `[Renderer]` 与 Git 历史分支/工作区标签 1:1 同源的紧凑语义胶囊。 */
export const GitTimelineBadge: React.FC<GitTimelineBadgeProps> = ({
  tone = 'head',
  title,
  className,
  children,
}) => (
  <span
    title={title}
    className={cn(
      'inline-flex shrink-0 items-center gap-0.5 rounded-sm border px-1 py-px font-mono text-[10px] font-medium leading-tight select-none',
      BADGE_TONE_CLASS[tone],
      className,
    )}
  >
    {children}
  </span>
);

/** {@link GitTimelineCompactRowContent} 属性。 */
export interface GitTimelineCompactRowContentProps {
  /** 左侧泳道图 SVG 节点。 */
  readonly graph: React.ReactNode;
  /** 第一行标题前置语义徽标（如分支标签、`工作区`、`最新`）。 */
  readonly leadingBadges?: React.ReactNode;
  /** 第一行单行截断主标题。 */
  readonly title: React.ReactNode;
  /** 主标题原生悬停完整文本。 */
  readonly titleTooltip?: string;
  /** 主标题是否强调加粗（如 HEAD / 最新 / 当前选中）。 */
  readonly emphasized?: boolean;
  /** 主标题是否允许文本拖选。 */
  readonly selectableTitle?: boolean;
  /** 第二行等宽次级元信息槽位。 */
  readonly meta: React.ReactNode;
}

/**
 * `[Renderer]` Git 历史与对话记录共用的 46px 紧凑双行内部排版原语。
 */
export const GitTimelineCompactRowContent: React.FC<GitTimelineCompactRowContentProps> = ({
  graph,
  leadingBadges,
  title,
  titleTooltip,
  emphasized = false,
  selectableTitle = false,
  meta,
}) => (
  <div className="flex min-w-0 flex-1 items-center gap-1.5 px-2">
    {graph}
    <div className="min-w-0 flex-1 overflow-hidden">
      <div className="flex min-w-0 items-center gap-1.5 leading-tight">
        {leadingBadges}
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-[12px] leading-tight',
            selectableTitle && 'select-text',
            emphasized ? 'font-medium text-foreground' : 'text-foreground/92',
          )}
          title={titleTooltip}
        >
          {title}
        </span>
      </div>
      <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[10.5px] leading-tight text-muted-foreground">
        {meta}
      </div>
    </div>
  </div>
);

/** {@link GitTimelineSearchInput} 属性。 */
export interface GitTimelineSearchInputProps {
  readonly value: string;
  readonly onChange: (nextValue: string) => void;
  readonly onClear: () => void;
  readonly placeholder: string;
  readonly ariaLabel: string;
  readonly clearLabel: string;
  readonly inputDataSlot?: string;
  readonly clearDataSlot?: string;
}

/** `[Renderer]` Git 历史与对话记录共用的顶部紧凑搜索框。 */
export const GitTimelineSearchInput: React.FC<GitTimelineSearchInputProps> = ({
  value,
  onChange,
  onClear,
  placeholder,
  ariaLabel,
  clearLabel,
  inputDataSlot,
  clearDataSlot,
}) => (
  <div className="relative flex min-w-0 flex-1 items-center">
    <Search
      className="pointer-events-none absolute left-2 size-3 text-muted-foreground"
      strokeWidth={1.75}
      aria-hidden="true"
    />
    <input
      type="text"
      data-slot={inputDataSlot}
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="h-6 w-full rounded-md bg-muted/55 pl-6.5 pr-6 text-[11px] text-foreground placeholder:text-muted-foreground outline-none select-text tx-fast focus:bg-muted/80 focus:ring-1 focus:ring-ring/50"
    />
    {value ? (
      <ActionTooltip content={clearLabel} side="bottom">
        <button
          type="button"
          data-slot={clearDataSlot}
          aria-label={clearLabel}
          onClick={onClear}
          className="absolute right-1 flex size-4 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
        >
          <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </ActionTooltip>
    ) : null}
  </div>
);
