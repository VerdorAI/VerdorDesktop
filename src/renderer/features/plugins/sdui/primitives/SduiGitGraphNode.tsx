/**
 * `[Renderer]` 开放宿主原生 Git 提交拓扑图 SDUI 原语（`kind: "git_graph"`）。
 *
 * @remarks
 * 承接 `design/0070`、`design/0078` 与 `spec/0005` / `spec/0008`：
 * - 100% 复用 {@link appendCommitsToGraphLayout} 与 {@link createInitialGraphCursor} 纯布局算法，
 *   泳道色彩消费双主题语义变量 `var(--git-lane-0)` 至 `var(--git-lane-7)`（零硬编码色值）；
 * - 支持 `'compact'`（紧凑单列）与 `'mirrored'`（`28px` 行高共享滚轴镜像双栏：左倒序贴合中缝 + 右 `280px` SVG 泳道与短哈希）；
 * - 悬停或点击「看变更」触发 `drillActionId`（或更新 `stateKey`）钻取单次提交差异。
 */

import * as React from 'react';
import { FileDiff } from 'lucide-react';
import {
  LANE_WIDTH,
  MAX_RENDERED_LANES,
  appendCommitsToGraphLayout,
  createInitialGraphCursor,
  type CommitGraphRowLayout,
  type GraphCurveSegment,
} from '@/features/right-side/git/commitGraphLayout';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { formatRelativeTimeIntl } from '@/lib/formatIntl';
import { cn } from '@/lib/utils';
import type { SduiNodeProps } from '../sduiStyles';
import { useSduiDataSlice } from './context';
import { parseSduiPollingConfig } from './pollingScheduler';
import { extractInlineAvatarMap, SduiUserAvatar } from './SduiUserAvatar';

// ==============================
// 导出提交拓扑条目契约
// ==============================

/**
 * `git_graph` 原语单条提交摘要结构。
 */
export interface SduiGitCommitItem {
  /** 完整提交 SHA。 */
  readonly hash: string;
  /** 7–8 位短 SHA。 */
  readonly shortHash: string;
  /** 父提交完整哈希列表（用于计算分叉与合并曲线）。 */
  readonly parentHashes: readonly string[];
  /** 提交首行标题。 */
  readonly subject: string;
  /** 作者显示名称。 */
  readonly authorName: string;
  /** 可选作者头像 URL 或安全 `data:image/*`。 */
  readonly authorAvatar?: string;
  /** 提交 Unix 秒级时间戳。 */
  readonly authorTimeUnix?: number;
  /** 关联分支或标签名称列表。 */
  readonly refs?: readonly string[];
  /** 是否为当前 `HEAD`。 */
  readonly isHead?: boolean;
  /** 是否为本地尚未推送至远端的提交。 */
  readonly unpushed?: boolean;
  /** 可选新增行数。 */
  readonly additions?: number;
  /** 可选删除行数。 */
  readonly deletions?: number;
}

// ==============================
// 私有 SVG 曲线与归一化辅助
// ==============================

const GRAPH_ROW_HEIGHT = 28;

function laneCenterX(lane: number): number {
  return lane * LANE_WIDTH + LANE_WIDTH / 2 + 4;
}

function laneColorVar(colorSlot: number): string {
  const safe = ((Math.trunc(colorSlot) % MAX_RENDERED_LANES) + MAX_RENDERED_LANES) % MAX_RENDERED_LANES;
  return `var(--git-lane-${safe})`;
}

function buildGraphSegmentPath(seg: GraphCurveSegment, rowHeight: number): string {
  const fromX = laneCenterX(seg.fromLane);
  const toX = laneCenterX(seg.toLane);
  const half = rowHeight / 2;

  switch (seg.kind) {
    case 'pass':
      return `M ${fromX} 0 L ${toX} ${rowHeight}`;
    case 'incoming':
    case 'merge-in': {
      if (fromX === toX) return `M ${fromX} 0 L ${fromX} ${half}`;
      const c1y = Math.round(half * 0.55 * 10) / 10;
      const c2y = Math.round(half * 0.45 * 10) / 10;
      return `M ${fromX} 0 C ${fromX} ${c1y}, ${toX} ${c2y}, ${toX} ${half}`;
    }
    case 'outgoing':
    case 'fork-out': {
      if (fromX === toX) return `M ${fromX} ${half} L ${fromX} ${rowHeight}`;
      const c1y = Math.round((half + half * 0.55) * 10) / 10;
      const c2y = Math.round((half + half * 0.45) * 10) / 10;
      return `M ${fromX} ${half} C ${fromX} ${c1y}, ${toX} ${c2y}, ${toX} ${rowHeight}`;
    }
  }
}

function normalizeCommitItems(raw: unknown): SduiGitCommitItem[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { commits?: unknown }).commits)
      ? (raw as { commits: unknown[] }).commits
      : [];
  const out: SduiGitCommitItem[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const hash = String(rec.hash ?? '').trim();
    if (!hash) continue;
    const shortHash = String(rec.shortHash ?? hash.slice(0, 7)).trim();
    const parentHashes = Array.isArray(rec.parentHashes)
      ? (rec.parentHashes as unknown[]).map((p) => String(p)).filter(Boolean)
      : [];
    const refs = Array.isArray(rec.refs)
      ? (rec.refs as unknown[]).map((r) => String(r)).filter(Boolean)
      : [];
    out.push({
      hash,
      shortHash,
      parentHashes,
      subject: String(rec.subject ?? ''),
      authorName: String(rec.authorName ?? ''),
      ...(typeof rec.authorAvatar === 'string' && rec.authorAvatar
        ? { authorAvatar: rec.authorAvatar }
        : {}),
      ...(typeof rec.authorTimeUnix === 'number' ? { authorTimeUnix: rec.authorTimeUnix } : {}),
      ...(refs.length > 0 ? { refs } : {}),
      ...(typeof rec.isHead === 'boolean' ? { isHead: rec.isHead } : {}),
      ...(typeof rec.unpushed === 'boolean' ? { unpushed: rec.unpushed } : {}),
      ...(typeof rec.additions === 'number' ? { additions: rec.additions } : {}),
      ...(typeof rec.deletions === 'number' ? { deletions: rec.deletions } : {}),
    });
  }
  return out;
}

const SduiCommitLaneSvg: React.FC<{
  readonly layout: CommitGraphRowLayout;
  readonly width: number;
  readonly isHead: boolean;
}> = React.memo(function SduiCommitLaneSvg({ layout, width, isHead }) {
  const dotX = laneCenterX(layout.lane);
  const dotY = GRAPH_ROW_HEIGHT / 2;
  const dotColor = laneColorVar(layout.colorSlot);

  return (
    <svg
      data-slot="sdui-git-graph-svg"
      width={width}
      height={GRAPH_ROW_HEIGHT}
      viewBox={`0 0 ${width} ${GRAPH_ROW_HEIGHT}`}
      aria-hidden="true"
      className="block shrink-0"
    >
      {layout.segments.map((seg, idx) => (
        <path
          key={idx}
          d={buildGraphSegmentPath(seg, GRAPH_ROW_HEIGHT)}
          fill="none"
          stroke={laneColorVar(seg.colorSlot)}
          strokeWidth={1.5}
          strokeLinecap="round"
        />
      ))}
      {isHead ? (
        <>
          <circle
            cx={dotX}
            cy={dotY}
            r={5.2}
            fill="none"
            stroke={dotColor}
            strokeOpacity={0.35}
            strokeWidth={1.6}
          />
          <circle cx={dotX} cy={dotY} r={3} fill={dotColor} stroke="var(--card)" strokeWidth={1.2} />
        </>
      ) : layout.isMerge ? (
        <>
          <circle
            cx={dotX}
            cy={dotY}
            r={3.6}
            fill="var(--card)"
            stroke={dotColor}
            strokeWidth={1.5}
          />
          <circle cx={dotX} cy={dotY} r={1.5} fill={dotColor} />
        </>
      ) : (
        <circle cx={dotX} cy={dotY} r={2.8} fill={dotColor} stroke="var(--card)" strokeWidth={1.2} />
      )}
    </svg>
  );
});

// ==============================
// 导出 Git 拓扑图原语组件
// ==============================

/**
 * {@link SduiGitGraphNode} 组件输入属性。
 */
export interface SduiGitGraphNodeProps extends SduiNodeProps {
  /** 已解析的节点 `propsJson` 字典。 */
  readonly props: Record<string, unknown>;
}

/**
 * `[Renderer]` 渲染宿主原生 28px 泳道拓扑图原语。
 */
export const SduiGitGraphNode: React.FC<SduiGitGraphNodeProps> = ({
  node,
  props,
  state,
  onStateChange,
  onAction,
}) => {
  const hoverPlate = useHoverPlate();
  const pollingConfig = React.useMemo(() => parseSduiPollingConfig(props.polling), [props.polling]);
  const { data: sliceData, loading } = useSduiDataSlice<unknown>(
    node.dataKey,
    props.dataParams as Record<string, unknown> | undefined,
    { polling: pollingConfig },
  );
  const inlineAvatarMap = React.useMemo(() => extractInlineAvatarMap(sliceData), [sliceData]);
  const avatarResolveDataKey =
    typeof props.avatarResolveDataKey === 'string' ? props.avatarResolveDataKey.trim() : undefined;

  const commits = React.useMemo(() => {
    const fromSlice = normalizeCommitItems(sliceData);
    return fromSlice.length > 0 ? fromSlice : normalizeCommitItems(props.commits);
  }, [props.commits, sliceData]);

  const mode = props.mode === 'mirrored' ? 'mirrored' : 'compact';
  const openViewIdPrefix =
    typeof props.openViewIdPrefix === 'string' ? props.openViewIdPrefix.trim() : '';
  const drillActionId =
    typeof props.drillActionId === 'string' && props.drillActionId
      ? props.drillActionId
      : node.actionId || '';
  const canDrillCommit = Boolean(drillActionId || openViewIdPrefix);
  const stateKey = node.stateKey || 'selected_commit';
  const selectedHash = typeof state[stateKey] === 'string' ? String(state[stateKey]) : '';

  React.useEffect(() => {
    hoverPlate.hide();
  }, [hoverPlate.hide, commits.length, mode]);

  const { layouts, svgWidth } = React.useMemo(() => {
    const graphInputs = commits.map((c) => ({
      hash: c.hash,
      parentHashes: [...c.parentHashes],
    }));
    const result = appendCommitsToGraphLayout(createInitialGraphCursor(), graphInputs, {
      hasMore: false,
    });
    let maxLane = 0;
    for (const row of result.layouts) {
      if (row.maxLane > maxLane) maxLane = row.maxLane;
    }
    return {
      layouts: result.layouts,
      svgWidth: Math.max(24, (maxLane + 1) * LANE_WIDTH + 8),
    };
  }, [commits]);

  const handleDrill = React.useCallback(
    (commit: SduiGitCommitItem) => {
      onStateChange(stateKey, commit.hash);
      if (openViewIdPrefix) {
        const commitRef = commit.shortHash || commit.hash;
        onAction({
          actionId: drillActionId || 'drill_commit',
          actionKind: 'open_sheet',
          payloadJson: JSON.stringify({
            viewId: `${openViewIdPrefix}${commitRef}`,
            optimisticTitle: `${commitRef} ${commit.subject}`.trim(),
            ...(commit.authorName ? { optimisticSubtitle: commit.authorName } : {}),
            hash: commit.hash,
            shortHash: commit.shortHash,
          }),
        });
        return;
      }
      if (!node.clientOnly && drillActionId) {
        onAction({
          actionId: drillActionId,
          actionKind: node.actionKind || 'call_plugin_action',
          payloadJson: JSON.stringify({
            hash: commit.hash,
            shortHash: commit.shortHash,
            [stateKey]: commit.hash,
          }),
        });
      }
    },
    [drillActionId, node.actionKind, node.clientOnly, onAction, onStateChange, openViewIdPrefix, stateKey],
  );

  if (commits.length === 0) {
    return (
      <div
        data-sdui-node={node.id}
        data-sdui-kind="git_graph"
        className="px-3.5 py-6 text-center text-[12px] text-muted-foreground select-none"
      >
        {loading ? '正在加载提交历史…' : '暂无提交记录'}
      </div>
    );
  }

  return (
    <div
      ref={hoverPlate.containerRef}
      onMouseLeave={hoverPlate.hide}
      data-sdui-node={node.id}
      data-sdui-kind="git_graph"
      data-graph-mode={mode}
      className="relative min-h-0 flex-1 overflow-y-auto select-none"
    >
      <div
        ref={hoverPlate.plateRef}
        data-slot="sdui-git-graph-hover-plate"
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 rounded-md bg-accent/55 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
      />
      {commits.map((commit, idx) => {
        const layout = layouts[idx]!;
        const isSelected = selectedHash === commit.hash;
        const timeText =
          commit.authorTimeUnix && commit.authorTimeUnix > 0
            ? formatRelativeTimeIntl(commit.authorTimeUnix * 1000, { style: 'short' })
            : '';
        const badges = [
          ...(commit.isHead ? ['HEAD'] : []),
          ...(commit.unpushed ? ['待推送'] : []),
          ...(commit.refs ?? []),
        ];

        if (mode === 'mirrored') {
          return (
            <div
              key={commit.hash}
              data-sdui-commit-row={commit.hash}
              data-selected={isSelected ? 'true' : undefined}
              onMouseEnter={(e) => hoverPlate.moveTo(e.currentTarget)}
              onClick={() => handleDrill(commit)}
              className={cn(
                'group relative z-[1] flex h-7 items-center text-[12px] tx-fast cursor-pointer',
                isSelected ? 'bg-accent text-foreground' : 'text-foreground/90',
              )}
            >
              {/* 左侧镜像信息区（分支/HEAD 徽标紧贴中缝） */}
              <div className="flex min-w-0 flex-1 items-center gap-2 px-3">
                {timeText ? (
                  <span className="w-14 shrink-0 truncate font-mono text-[10.5px] text-muted-foreground tabular-nums">
                    {timeText}
                  </span>
                ) : null}
                <span className="inline-flex w-24 shrink-0 items-center gap-1.5 text-[11.5px] text-muted-foreground">
                  <SduiUserAvatar
                    name={commit.authorName || '?'}
                    avatarUrl={commit.authorAvatar}
                    resolveDataKey={avatarResolveDataKey}
                    inlineAvatarMap={inlineAvatarMap}
                    size="xs"
                  />
                  <span className="min-w-0 truncate">{commit.authorName}</span>
                </span>
                <span className="min-w-0 flex-1 truncate text-[12px] text-foreground">
                  {commit.subject}
                </span>
                {badges.slice(0, 2).map((refName) => (
                  <span
                    key={refName}
                    className={cn(
                      'inline-flex shrink-0 items-center rounded border px-1.5 py-px font-mono text-[10px] leading-3.5',
                      refName === 'HEAD'
                        ? 'border-emphasis/40 bg-emphasis/14 text-emphasis'
                        : refName === '待推送'
                          ? 'border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/12 text-[var(--verdor-amber)]'
                          : 'border-border bg-muted/60 text-muted-foreground',
                    )}
                  >
                    {refName}
                  </span>
                ))}
              </div>

              {/* 右侧 280px 泳道与短 SHA + 钻取触发 */}
              <div className="flex h-7 w-[280px] shrink-0 items-center justify-between gap-2 border-l border-border/60 px-2.5">
                <div className="flex min-w-0 items-center gap-1.5">
                  <SduiCommitLaneSvg
                    layout={layout}
                    width={svgWidth}
                    isHead={Boolean(commit.isHead)}
                  />
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {commit.shortHash}
                  </span>
                </div>
                {canDrillCommit ? (
                  <button
                    type="button"
                    data-sdui-commit-drill={commit.hash}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDrill(commit);
                    }}
                    className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[10.5px] text-muted-foreground opacity-0 tx-fast cursor-pointer group-hover:opacity-100 focus:opacity-100 hover:bg-card hover:text-emphasis"
                  >
                    <FileDiff className="size-3" />
                    <span>看变更</span>
                  </button>
                ) : null}
              </div>
            </div>
          );
        }

        return (
          <div
            key={commit.hash}
            data-sdui-commit-row={commit.hash}
            data-selected={isSelected ? 'true' : undefined}
            onMouseEnter={(e) => hoverPlate.moveTo(e.currentTarget)}
            onClick={() => handleDrill(commit)}
            className={cn(
              'group relative z-[1] flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] transition-[background-color,color] duration-150 ease-out cursor-pointer',
              isSelected ? 'bg-accent text-foreground' : 'text-foreground/90',
            )}
          >
            {isSelected ? (
              <span
                aria-hidden="true"
                className="absolute inset-y-0 left-0 my-auto h-4 w-[2.5px] rounded-full bg-primary"
              />
            ) : null}
            <SduiCommitLaneSvg layout={layout} width={svgWidth} isHead={Boolean(commit.isHead)} />
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
              {commit.shortHash}
            </span>
            <span className="min-w-0 flex-1 truncate text-[12px] text-foreground">
              {commit.subject}
            </span>
            {badges.slice(0, 1).map((refName) => (
              <span
                key={refName}
                className={cn(
                  'inline-flex max-w-24 shrink-0 truncate rounded border px-1.5 py-px font-mono text-[10px] leading-3.5',
                  refName === 'HEAD'
                    ? 'border-emphasis/40 bg-emphasis/14 text-emphasis'
                    : 'border-border bg-muted/60 text-muted-foreground',
                )}
              >
                {refName}
              </span>
            ))}
            {canDrillCommit ? (
              <button
                type="button"
                data-sdui-commit-drill={commit.hash}
                onClick={(e) => {
                  e.stopPropagation();
                  handleDrill(commit);
                }}
                className="inline-flex h-5 shrink-0 items-center gap-0.5 rounded px-1.5 text-[10.5px] text-muted-foreground opacity-0 tx-fast cursor-pointer group-hover:opacity-100 focus:opacity-100 hover:bg-card hover:text-emphasis"
              >
                <span>看变更</span>
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
};
