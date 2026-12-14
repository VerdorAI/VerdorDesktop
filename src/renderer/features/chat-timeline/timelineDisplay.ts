import * as React from 'react';
import type { TimelineDisplayMode } from '@shared/types/preferences';
import type { TimelineTurn } from '@/entities/timeline';
import { useUiStore } from '@/stores/ui.store';
import type { ActivityTimelineNode } from './ActivityTimeline';
import { timelineRowBounds } from './TimelineWindow';

/** 外层轮次列表与轮内步骤窗口使用同一阈值。 */
export const VIRTUALIZATION_ITEM_THRESHOLD = 40;

/** 单个 `activity` 过程段的独立投影结果（按对话正文自然隔离，见 BUG 0104 / design/0052）。 */
export interface ActivitySegmentProjection {
  readonly nodes: readonly ActivityTimelineNode[];
  readonly offset: number;
  readonly total: number;
  readonly hidden: number;
  readonly failures: number;
  readonly running: boolean;
  readonly boundary?: string;
  readonly expanded: boolean;
}

/**
 * 按被对话内容（助手正文、`steer`、`follow_up`、`slash` 等）自然隔开的 `activity` 段各自独立计算可见范围：
 * - `collapsed`：每段在原位折叠为各自的「过程步骤 · 共 K 条」摘要；
 * - `recent`：每段独立应用最近 `recentCount` 条裁剪，不跨正文合并或悬空；
 * - `expanded` 支持整轮布尔值或按 `seg.id` 索引的独立展开集合。
 */
export function projectActivities(
  segments: readonly ({ kind: string } | { kind: 'activity'; id?: string; nodes: readonly ActivityTimelineNode[] })[],
  mode: TimelineDisplayMode,
  recentCount: number,
  expanded: boolean | ReadonlySet<string>,
) {
  const activities = segments.filter(
    (segment): segment is { kind: 'activity'; id?: string; nodes: readonly ActivityTimelineNode[] } =>
      'nodes' in segment,
  );
  let total = 0;
  let hidden = 0;
  let visibleCount = 0;
  let failures = 0;
  let running = false;
  let boundary: string | undefined;
  const slices = new Map<readonly ActivityTimelineNode[], ActivitySegmentProjection>();

  activities.forEach((segment, index) => {
    const { nodes } = segment;
    const segId = segment.id ?? `activity-${index}`;
    const segTotal = nodes.length;
    const segHidden =
      mode === 'collapsed'
        ? segTotal
        : mode === 'recent'
          ? Math.max(0, segTotal - recentCount)
          : 0;
    const segExpanded = typeof expanded === 'boolean' ? expanded : expanded.has(segId);
    const segOffset = segExpanded ? 0 : segHidden;

    let segFailures = 0;
    let segRunning = false;
    for (let i = 0; i < segOffset; i++) {
      const node = nodes[i];
      if (node.kind !== 'tool_call') continue;
      if (node.isError) segFailures++;
      if (node.status === 'running') segRunning = true;
    }

    const segBoundary = segOffset < nodes.length ? nodes[segOffset].id : undefined;
    const segVisible = segOffset ? nodes.slice(segOffset) : nodes;

    slices.set(nodes, {
      nodes: segVisible,
      offset: segOffset,
      total: segTotal,
      hidden: segHidden,
      failures: segFailures,
      running: segRunning,
      boundary: segBoundary,
      expanded: segExpanded,
    });

    total += segTotal;
    hidden += segHidden;
    visibleCount += segVisible.length;
    failures += segFailures;
    if (segRunning) running = true;
    if (!boundary && segBoundary) boundary = segBoundary;
  });

  return {
    slices,
    total,
    hidden,
    failures,
    running,
    count: visibleCount,
    first: activities[0]?.nodes,
    boundary,
  };
}

/** 同一 Git 节点可同时展开文件清单和输出；每个开关独立保存在轮级缓存中。 */
export function useDetailToggle(cache: Set<string> | undefined, nodeId: string, section: string) {
  const key = `${section}:${nodeId}`;
  const [open, setOpen] = React.useState(() => cache?.has(key) ?? false);
  const toggle = () => {
    if (open) cache?.delete(key);
    else cache?.add(key);
    setOpen(!open);
  };
  return [open, toggle] as const;
}

/** 只在对话视图内留存；外层虚拟列表回收 MessageTurn 时不丢失（支持按活动段独立展开）。 */
interface TurnDisplay {
  expandedSegments: Set<string>;
  details: Set<string>;
  collapsedGroups: Set<string>;
}

export const TimelineDisplayContext = React.createContext<Map<string, TurnDisplay> | null>(null);

export function useTimelineDisplayCache(sessionId: string | null, turns: readonly TimelineTurn[]) {
  const mode = useUiStore(s => s.timelineDisplayMode);
  const count = useUiStore(s => s.timelineRecentCount);
  const cache = React.useMemo(() => new Map<string, TurnDisplay>(), [sessionId, mode, count]);
  const previous = React.useRef(turns);
  React.useEffect(() => {
    if (cache.size) {
      const retained = new Set(turns.map(turn => turn.turnId));
      for (const turn of previous.current) {
        if (!retained.has(turn.turnId)) cache.delete(turn.turnId);
      }
    }
    previous.current = turns;
  }, [turns, cache]);
  return cache;
}

export function useTurnDisplay(turnId: string) {
  const cache = React.useContext(TimelineDisplayContext);
  const mode = useUiStore(s => s.timelineDisplayMode);
  const count = useUiStore(s => s.timelineRecentCount);
  const state = React.useMemo<TurnDisplay>(() => cache?.get(turnId) ?? {
    expandedSegments: new Set(), details: new Set(), collapsedGroups: new Set(),
  }, [turnId, mode, count, cache]);
  React.useLayoutEffect(() => { cache?.set(turnId, state); }, [cache, turnId, state]);
  const [version, refresh] = React.useReducer(value => value + 1, 0);
  function toggle(segmentId: string) {
    if (state.expandedSegments.has(segmentId)) {
      state.expandedSegments.delete(segmentId);
    } else {
      state.expandedSegments.add(segmentId);
    }
    state.collapsedGroups.clear();
    refresh();
  }
  return { mode, count, state, version, toggle };
}

/** 展开后先按占位高度定位，再在外层虚拟列表完成测量后校正。用户输入始终优先。 */
export function useTimelinePosition() {
  const pending = React.useRef<{
    root: HTMLElement; scope: HTMLElement; control: HTMLElement; expanding: boolean;
    target?: { id: string; edge: 'boundary' | 'end' };
  } | null>(null);
  const originalTop = React.useRef(0);
  const cancel = React.useRef<() => void>(() => {});
  React.useLayoutEffect(() => () => cancel.current(), []);
  React.useLayoutEffect(() => {
    const request = pending.current;
    if (!request) return;
    pending.current = null;
    const { root, scope, control, expanding, target } = request;
    const controller = new AbortController();
    let frame = 0;
    let passes = 0;
    const finish = () => {
      cancelAnimationFrame(frame);
      controller.abort();
      delete root.dataset.timelinePositioning;
    };
    cancel.current = finish;
    root.dataset.timelinePositioning = 'true';
    for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
      root.addEventListener(event, finish, { signal: controller.signal, passive: true });
    }
    const align = () => {
      if (!scope.isConnected || !control.isConnected) return finish();
      const top = root.getBoundingClientRect().top;
      const box = control.getBoundingClientRect();
      let delta = box.top - top - originalTop.current;
      if (expanding) {
        const stages = scope.matches('[data-slot="message-turn"]')
          ? scope.querySelectorAll<HTMLElement>('[data-slot="activity-timeline"]') : null;
        const end = stages?.[stages.length - 1] ?? scope;
        const row = target && timelineRowBounds(scope, target.id);
        const height = root.clientHeight;
        const desired = row && target?.edge === 'boundary'
          ? row.top - top - height * 0.65
          : (row?.bottom ?? end.getBoundingClientRect().bottom) - top - height;
        delta = Math.max(delta, desired);
      }
      if (Math.abs(delta) > 1) root.scrollTop += delta;
      if (++passes < 5) frame = requestAnimationFrame(align);
      else finish();
    };
    align();
  });
  return (control: HTMLElement, scope: HTMLElement, expanding: boolean, target?: { id: string; edge: 'boundary' | 'end' }) => {
    cancel.current();
    const root = control.closest<HTMLElement>('[data-timeline-scroll]');
    if (!root) return;
    if (expanding) originalTop.current = control.getBoundingClientRect().top - root.getBoundingClientRect().top;
    pending.current = { root, scope, control, expanding, target };
    control.focus({ preventScroll: true });
  };
}
