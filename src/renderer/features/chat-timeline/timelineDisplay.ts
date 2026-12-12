import * as React from 'react';
import type { TimelineDisplayMode } from '@shared/types/preferences';
import type { TimelineTurn } from '@/entities/timeline';
import { useUiStore } from '@/stores/ui.store';
import type { ActivityTimelineNode } from './ActivityTimeline';
import { timelineRowBounds } from './TimelineWindow';

/** 外层轮次列表与轮内步骤窗口使用同一阈值。 */
export const VIRTUALIZATION_ITEM_THRESHOLD = 40;

/** 一轮可能被正文切成多段，整个轮次只消耗一次最近条数（设计 0052）。 */
export function projectActivities(
  segments: readonly ({ kind: string } | { kind: 'activity'; nodes: readonly ActivityTimelineNode[] })[],
  mode: TimelineDisplayMode,
  recentCount: number,
  expanded: boolean,
) {
  const activities = segments.filter((segment) => 'nodes' in segment);
  const total = activities.reduce((sum, segment) => sum + segment.nodes.length, 0);
  const hidden = mode === 'collapsed' ? total : mode === 'recent' ? Math.max(0, total - recentCount) : 0;
  const skipped = expanded ? 0 : hidden;
  let remaining = skipped;
  let boundary: string | undefined;
  let failures = 0;
  let running = false;
  const slices = new Map<readonly ActivityTimelineNode[], { nodes: readonly ActivityTimelineNode[]; offset: number }>();
  for (const { nodes } of activities) {
    const offset = Math.min(remaining, nodes.length);
    for (let i = 0; i < offset; i++) {
      const node = nodes[i];
      if (node.kind !== 'tool_call') continue;
      if (node.isError) failures++;
      if (node.status === 'running') running = true;
    }
    if (!boundary && offset < nodes.length) boundary = nodes[offset].id;
    slices.set(nodes, { nodes: offset ? nodes.slice(offset) : nodes, offset });
    remaining -= offset;
  }
  return { slices, total, hidden, failures, running, count: total - skipped, first: activities[0]?.nodes, boundary };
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

/** 只在对话视图内留存；外层虚拟列表回收 MessageTurn 时不丢失。 */
interface TurnDisplay {
  expanded: boolean;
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
    expanded: false, details: new Set(), collapsedGroups: new Set(),
  }, [turnId, mode, count, cache]);
  React.useLayoutEffect(() => { cache?.set(turnId, state); }, [cache, turnId, state]);
  const [, refresh] = React.useReducer(value => value + 1, 0);
  function toggle() {
    state.expanded = !state.expanded;
    state.collapsedGroups.clear();
    refresh();
  }
  return { mode, count, state, toggle };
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
