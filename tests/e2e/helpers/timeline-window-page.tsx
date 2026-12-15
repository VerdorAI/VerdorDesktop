/**
 * `[E2E Helper]` design/0052 单层文档流虚拟视口（`FlowTimelineViewport`）120 / 1,000 步长会话性能与交互夹具。
 */
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { domAnimation, LazyMotion } from 'motion/react';
import type { TimelineTurn } from '@/entities/timeline/types';
import { FlowTimelineBlockView } from '@/features/chat-timeline/FlowTimelineBlockView';
import {
  FlowTimelineViewport,
  type FlowTimelineViewportHandle,
} from '@/features/chat-timeline/FlowTimelineViewport';
import { MessageTurn } from '@/features/chat-timeline/MessageTurn';
import {
  estimateTimelineBlockHeight,
  flattenTurnToBlocks,
  type TimelineRenderBlock,
} from '@/features/chat-timeline/timelineBlocks';
import { TimelinePreferencesRow } from '@/features/settings/sections/AppearanceSection';
import { useUiStore, type ChatStageStyle } from '@/stores/ui.store';
import '@/styles/globals.css';

const host = document.createElement('div');
host.style.cssText = 'display:flex;flex-direction:column;width:960px;height:632px;overflow:hidden;';
document.body.append(host);
const root = createRoot(host);

function fixture(size: number, withDetail = false): TimelineTurn {
  const turnId = `history-${size}`;
  return {
    turnId,
    status: 'completed',
    startedUnixMs: 1,
    items: Array.from({ length: size }, (_, index) => {
      const target = `sample-${index + 1}.ts`;
      const search = withDetail && index === 110;
      return {
        kind: 'tool_call',
        turnId,
        id: `tool-${index + 1}`,
        toolCallId: String(index + 1),
        toolName: search ? 'grep' : 'read_file',
        inputJson: JSON.stringify({ path: target }),
        timestampUnixMs: index + 1,
        status: 'completed',
        isError: false,
        output: 'sample output\n'.repeat(12),
        activity: search
          ? { verb: 'search', verbLabel: { active: '搜索中', done: '已搜索' }, target }
          : { verb: 'read', verbLabel: { active: '读取中', done: '已读取' }, target },
      };
    }),
  };
}

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const tasks: PerformanceEntry[] = [];
const observer = new PerformanceObserver((list) => tasks.push(...list.getEntries()));

async function probe() {
  if (!PerformanceObserver.supportedEntryTypes.includes('longtask')) return false;
  observer.observe({ type: 'longtask' });
  await frame();
  const start = performance.now();
  while (performance.now() - start < 65) {
    /* intentional long task */
  }
  await frame();
  await frame();
  return [...tasks, ...observer.takeRecords()].some((entry) => entry.duration >= 60);
}

const counters = { created: 0, entering: 0, ids: new Set<string>() };
const selector = '[data-timeline-node]';
const step = '[data-slot="timeline-step"]';
let sequence = 0;

function FlowPerfHarness({
  turn,
  chatStageStyle,
  initialCollapsedGroup,
}: {
  readonly turn: TimelineTurn;
  readonly chatStageStyle: ChatStageStyle;
  readonly initialCollapsedGroup: boolean;
}) {
  const mode = useUiStore((s) => s.timelineDisplayMode);
  const recentCount = useUiStore((s) => s.timelineRecentCount);
  const viewportRef = React.useRef<FlowTimelineViewportHandle | null>(null);
  const [expandedSegments, setExpandedSegments] = React.useState<Set<string>>(() => new Set());
  const [collapsedGroups, setCollapsedGroups] = React.useState<Set<string>>(() =>
    initialCollapsedGroup ? new Set([`tool-group:${turn.items[0]?.id ?? ''}`]) : new Set(),
  );
  const detailsRef = React.useRef<Set<string>>(new Set());

  const blocks = React.useMemo(
    () =>
      flattenTurnToBlocks(turn, {
        mode,
        recentCount,
        expandedSegments,
        collapsedGroups,
        isActiveTurn: false,
        isLatestTurn: true,
      }),
    [turn, mode, recentCount, expandedSegments, collapsedGroups],
  );

  const handleToggleSegment = React.useCallback((_turnId: string, segmentId: string) => {
    setExpandedSegments((prev) => {
      const next = new Set(prev);
      if (next.has(segmentId)) next.delete(segmentId);
      else next.add(segmentId);
      return next;
    });
  }, []);

  const handleToggleToolGroup = React.useCallback((_turnId: string, groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }, []);

  const getKey = React.useCallback((b: TimelineRenderBlock) => b.key, []);
  const renderBlock = React.useCallback(
    (b: TimelineRenderBlock) => (
      <FlowTimelineBlockView
        block={b}
        isHydrated
        chatStageStyle={chatStageStyle}
        expandedDetails={detailsRef.current}
        onToggleSegment={handleToggleSegment}
        onToggleToolGroup={handleToggleToolGroup}
        onBlockSettled={() => viewportRef.current?.notifyBlockSettled()}
      />
    ),
    [chatStageStyle, handleToggleSegment, handleToggleToolGroup],
  );

  return (
    <LazyMotion features={domAnimation} strict>
      <FlowTimelineViewport
        viewportRef={viewportRef}
        blocks={blocks}
        getKey={getKey}
        estimateHeight={estimateTimelineBlockHeight}
        renderBlock={renderBlock}
        className="h-full"
      />
    </LazyMotion>
  );
}

function countOverlaps(): number {
  const blocks = Array.from(host.querySelectorAll<HTMLElement>('[data-slot="flow-timeline-block"]'))
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.height > 0.5);
  let overlaps = 0;
  for (let i = 1; i < blocks.length; i += 1) {
    if (blocks[i - 1]!.bottom - blocks[i]!.top > 0.5) overlaps += 1;
  }
  return overlaps;
}

async function run(size: number, group: boolean, baseline = false) {
  void baseline;
  const toggleSelector = group
    ? '[data-slot="semantic-group-header"], [data-slot="timeline-tool-group-toggle"]'
    : '[data-slot="timeline-display-toggle"]';
  const findToggle = () => {
    const el = host.querySelector<HTMLElement>(toggleSelector);
    if (!el) throw new Error(`找不到 ${toggleSelector}`);
    return el;
  };

  useUiStore.setState({
    timelineDisplayMode: group ? 'all' : 'collapsed',
    timelineRecentCount: 10,
    resolvedMotionMode: 'full',
  });
  host.style.width = '960px';
  host.style.height = '632px';

  root.render(
    <FlowPerfHarness
      key={++sequence}
      turn={fixture(size)}
      chatStageStyle={group ? 'quiet-tactile' : 'editorial-study'}
      initialCollapsedGroup={group}
    />,
  );
  await frame();
  await frame();
  await document.fonts.ready;

  if (host.querySelector(step)) {
    throw new Error('展开前不应提前挂载步骤节点');
  }

  tasks.length = 0;
  observer.takeRecords();
  counters.created = counters.entering = 0;
  counters.ids.clear();

  const start = performance.now();
  findToggle().click();

  let paintMs: number | null = null;
  let peakMounted = 0;
  let overlapCount = 0;
  const phases = ['open', 'head', 'middle', 'tail'] as const;
  const scrollEl = () => host.querySelector<HTMLElement>('[data-timeline-scroll]')!;

  for (const phase of phases) {
    if (phase === 'head') scrollEl().scrollTop = 0;
    if (phase === 'middle') scrollEl().scrollTop = Math.floor(scrollEl().scrollHeight / 2);
    if (phase === 'tail') scrollEl().scrollTop = scrollEl().scrollHeight;
    for (let i = 0; i < 4; i += 1) {
      await frame();
      const rows = host.querySelectorAll<HTMLElement>(selector);
      peakMounted = Math.max(peakMounted, rows.length);
      overlapCount += countOverlaps();
      if (phase === 'open' && paintMs === null && rows.length > 0 && i >= 1) {
        paintMs = performance.now() - start;
      }
    }
  }

  const finish = performance.now();
  await frame();
  const longTasks = [...tasks, ...observer.takeRecords()]
    .filter((e) => e.startTime + e.duration > start && e.startTime < finish && e.duration > 50)
    .map(({ startTime, duration }) => ({ ms: startTime - start, duration }));

  const animations = document.getAnimations().filter((a) => {
    const target = (a.effect as KeyframeEffect | null)?.target;
    return Boolean(target?.matches(`${step}, ${selector}`) && a.playState === 'running');
  }).length;

  return {
    paintMs,
    peakMounted,
    overlapCount,
    animations,
    entering: counters.entering,
    longTasks,
    openIds: counters.ids.size,
  };
}

async function readHistory(count = 10) {
  useUiStore.setState({ timelineDisplayMode: 'recent', timelineRecentCount: count });
  host.style.height = '632px';
  host.style.width = '960px';
  root.render(
    <FlowPerfHarness
      key={++sequence}
      turn={fixture(120, true)}
      chatStageStyle="quiet-tactile"
      initialCollapsedGroup={false}
    />,
  );
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await frame();
  };
  await settle();
  const recent = Array.from(host.querySelectorAll<HTMLElement>(selector), (r) => r.dataset.timelineNode);
  const toggle = host.querySelector<HTMLElement>('[data-slot="timeline-display-toggle"]')!;
  toggle.click();
  await settle();

  const scrollEl = host.querySelector<HTMLElement>('[data-timeline-scroll]')!;
  scrollEl.scrollTop = scrollEl.scrollHeight;
  await settle();

  const row = (id: number) => host.querySelector<HTMLElement>(`[data-timeline-node="tool-${id}"]`);
  const detailBtn = () => row(111)?.querySelector<HTMLElement>('[aria-expanded]');
  detailBtn()?.click();
  await settle();
  const expandedHeight = row(111)?.getBoundingClientRect().height ?? 0;

  const anchorBefore = row(105)?.getBoundingClientRect().top ?? 0;
  const savedTop = scrollEl.scrollTop;
  scrollEl.scrollTop = 0;
  await settle();
  const recycled = !row(111);
  scrollEl.scrollTop = savedTop;
  await settle();
  const restored = detailBtn()?.getAttribute('aria-expanded') === 'true';
  const anchorAfter = row(105)?.getBoundingClientRect().top ?? 0;
  const drift = Math.abs(anchorAfter - anchorBefore);
  const overlaps = countOverlaps();

  return { recent, expandedHeight, drift, recycled, restored, overlaps };
}

async function integrationChecks() {
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await frame();
  };
  const find = (query: string) => {
    const el = host.querySelector<HTMLElement>(query);
    if (!el) throw new Error(`缺少控件 ${query}`);
    return el;
  };
  const sample = fixture(20);

  for (const theme of ['light', 'dark']) {
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle('dark', theme === 'dark');
    for (const chatStageStyle of ['quiet-tactile', 'editorial-study', 'precision-workbench'] as const) {
      for (const timelineDisplayMode of ['all', 'recent', 'collapsed'] as const) {
        useUiStore.setState({ timelineDisplayMode, timelineRecentCount: 5 });
        root.render(
          <LazyMotion features={domAnimation} strict>
            <div style={{ overflowY: 'auto', height: '600px' }}>
              <TimelinePreferencesRow focused={false} />
              <MessageTurn turn={sample} isHydrated chatStageStyle={chatStageStyle} />
            </div>
          </LazyMotion>,
        );
        await settle();
        const expected = timelineDisplayMode === 'all' ? 20 : timelineDisplayMode === 'recent' ? 5 : 0;
        const actual = host.querySelectorAll(selector).length;
        if (actual !== expected) {
          throw new Error(`${theme}/${chatStageStyle}/${timelineDisplayMode}: expected ${expected}, got ${actual}`);
        }
        if (timelineDisplayMode === 'collapsed') {
          const control = find('[data-slot="timeline-display-toggle"]');
          control.focus();
          control.click();
          await settle();
          if (control.getAttribute('aria-expanded') !== 'true') {
            throw new Error('collapsed 展开后 aria-expanded 应为 true');
          }
        }
      }
    }
  }
  document.documentElement.classList.remove('dark');
  document.documentElement.dataset.theme = 'light';
  return true;
}

Object.assign(window, { timelineTest: { run, probe, counters, readHistory, integrationChecks } });
export type HistorySample = Awaited<ReturnType<typeof readHistory>>;
export type TimelineSample = Awaited<ReturnType<typeof run>>;
