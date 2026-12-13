/** 设计 0052 §3.3：在隔离 Web 壳里只挂载一轮历史工具调用，不启动应用或连接守护进程。 */
import { createRoot } from 'react-dom/client';
import { TimelinePreferencesRow } from '@/features/settings/sections/AppearanceSection';
import { MessageTurn } from '@/features/chat-timeline/MessageTurn';
import type { TimelineTurn } from '@/entities/timeline/types';
import { useUiStore } from '@/stores/ui.store';
import '@/styles/globals.css';

const host = document.createElement('div');
host.dataset.timelineScroll = '';
document.body.append(host);
const root = createRoot(host);
const style = document.createElement('style');
// 仅规范样本几何，不覆盖定位、占位高度、动效或滚动行为。
style.textContent = `
  [data-timeline-scroll] { overflow-y:auto; width:960px; height:600px; overflow-anchor:none }
  [data-slot="message-turn"], [data-slot="activity-timeline"] { row-gap:0 !important }
  [data-editorial-journal] { border:0 !important; padding:0 !important }
  [data-timeline-node]:not(:has([aria-expanded="true"])),
  [data-slot="timeline-step"]:not(:has([aria-expanded="true"])) {
    box-sizing:border-box; height:30px !important; padding-block:0 !important; flex-shrink:0;
  }
  [data-slot="timeline-display-toggle"], [data-slot="timeline-tool-group"] > :first-child {
    height:32px !important; padding-block:0 !important;
  }
`;
document.head.append(style);

function fixture(size: number, withDetail = false): TimelineTurn {
  const turnId = `history-${size}`;
  return {
    turnId, status: 'completed', startedUnixMs: 1,
    items: Array.from({ length: size }, (_, index) => {
      const target = `sample-${index + 1}.ts`;
      // 文件读取行跳转预览；用搜索行覆盖可展开的多行输出。
      const search = withDetail && index === 110;
      return {
        kind: 'tool_call', turnId, id: `tool-${index + 1}`, toolCallId: String(index + 1),
        toolName: search ? 'grep' : 'read_file', inputJson: JSON.stringify({ path: target }),
        timestampUnixMs: index + 1, status: 'completed', isError: false,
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

/** 用独立任务验证浏览器确实能交付 longtask，探针不计入性能样本。 */
async function probe() {
  if (!PerformanceObserver.supportedEntryTypes.includes('longtask')) return false;
  observer.observe({ type: 'longtask' });
  await frame();
  const start = performance.now();
  while (performance.now() - start < 65) { /* intentional long task */ }
  await frame();
  await frame();
  return [...tasks, ...observer.takeRecords()].some((entry) => entry.duration >= 60);
}

const counters = { created: 0, entering: 0, ids: new Set<string>() };
const selector = '[data-timeline-node]';
const step = '[data-slot="timeline-step"]';
let sequence = 0;

/** 每个测量阶段都采集真实矩形和原始 ID。基线只报告旧 DOM 数，不把它当作验收成功。 */
async function run(size: number, group: boolean, baseline = false) {
  const toggle = group ? '[data-slot="timeline-tool-group-toggle"]' : '[data-slot="timeline-display-toggle"]';
  const button = () => {
    const element = host.querySelector<HTMLElement>(toggle);
    if (!element) throw new Error(`找不到 ${toggle}，当前步骤数 ${host.querySelectorAll(step).length}`);
    return element;
  };
  useUiStore.setState({ timelineDisplayMode: group ? 'all' : 'collapsed', timelineRecentCount: 10 });
  host.style.width = '960px';
  host.style.height = '632px';
  root.render(<MessageTurn key={++sequence} turn={fixture(size)} isHydrated
    chatStageStyle={group ? 'quiet-tactile' : 'editorial-study'} />);
  await frame();
  await frame();
  await document.fonts.ready;
  if (group && button().getAttribute('aria-expanded') === 'true') {
    button().click();
    await frame();
    await frame();
  }
  if (host.querySelector(step) || host.querySelector(selector)) throw new Error('展开前已有步骤挂载');
  const control = group ? button().closest('[data-slot="timeline-tool-group"]')!.firstElementChild! : button();
  const header = control.getBoundingClientRect().bottom - host.getBoundingClientRect().top;
  if (!(header > 0 && header + 600 <= innerHeight)) throw new Error(`控制栏高度异常 ${header}`);
  host.style.height = `${header + 600}px`;
  await frame();
  await frame();
  tasks.length = 0;
  observer.takeRecords();
  counters.created = counters.entering = 0;
  counters.ids.clear();
  const frames: { phase: string; ms: number; mounted: number; created: number; first?: string; last?: string }[] = [];
  const start = performance.now();
  button().click();
  const windows: { phase: string; expected: number; mounted: number; exact: boolean }[] = [];
  let paintMs: number | null = null;
  let animations = 0;
  let openIds = 0;
  const phases = baseline ? ['open'] : ['open', 'middle', 'head', 'tail', 'head', 'tail'];
  for (const phase of phases) {
    if (phase === 'middle') host.scrollTop -= 600;
    if (phase === 'head') host.scrollTop = 0;
    if (phase === 'tail') host.scrollTop = host.scrollHeight;
    const end = phase === 'head' ? 20 : phase === 'middle' ? size - 20 : size;
    const first = Math.max(1, end - 29);
    const last = Math.min(size, end + 10);
    let stable = 0;
    const deadline = performance.now() + 1500;
    while (stable < (phase === 'open' ? 6 : 4)) {
      await frame();
      const rows = Array.from(host.querySelectorAll<HTMLElement>(baseline ? step : selector));
      const top = host.getBoundingClientRect().top + header;
      const rects = rows.map((row) => row.getBoundingClientRect());
      const visible = rows.filter((_, i) => rects[i].bottom > top && rects[i].top < top + 600);
      const ms = performance.now() - start;
      if (phase === 'open') openIds = counters.ids.size;
      frames.push({ phase, ms, mounted: rows.length, created: counters.created,
        first: visible.at(0)?.dataset.timelineNode, last: visible.at(-1)?.dataset.timelineNode });
      animations += document.getAnimations().filter((animation) => {
        const target = (animation.effect as KeyframeEffect | null)?.target;
        // 只检查步骤外壳、节点和差异翻页；文件预览按钮的 hover 渐显不属于步骤入场。
        if (!target?.matches(`${step}, ${selector}, [data-slot="diff-flip-counter"] .flip-num`) ||
            animation.playState !== 'running') return false;
        if (!baseline) {
          const effect = animation.effect as KeyframeEffect;
          throw new Error(`静态步骤意外播放动画 ${target.outerHTML.slice(0, 180)}：${JSON.stringify(effect.getKeyframes())}`);
        }
        return true;
      }).length;
      const aligned = visible.length === 20 && visible.every((row, i) =>
        row.dataset.timelineNode === `tool-${end - 19 + i}` && row.checkVisibility({ opacityProperty: true }));
      const correct = baseline ? rows.length === size : aligned && host.querySelectorAll(step).length === rows.length;
      const exact = rows.length === last - first + 1 &&
        rows.every((row, i) => row.dataset.timelineNode === `tool-${first + i}` && rects[i].height === 30 &&
          Math.abs(rects[i].top - top - (first + i - end + 19) * 30) < 0.5);
      if (phase === 'open' && !stable && visible.length && !aligned && !baseline) {
        throw new Error(`展开首屏错误 ${JSON.stringify({ header, frame: frames.at(-1), top: rects[0]?.top })}`);
      }
      // 第二个 rAF 确认目标已跨过一次绘制机会，不将 React commit 时间当成绘制时间。
      if (phase === 'open' && stable === 1 && correct && paintMs === null) paintMs = ms;
      stable = correct ? stable + 1 : 0;
      // 目标绘制与预渲染数量分别验收；有额外挂载也要采完双向滚动和时间数据。
      if (stable === (phase === 'open' ? 6 : 4)) {
        windows.push({ phase, expected: last - first + 1, mounted: rows.length, exact });
      }
      if (performance.now() > deadline) throw new Error(`窗口未稳定 ${JSON.stringify({
        header, height: host.clientHeight, scroll: host.scrollTop, frames: frames.slice(-3), first: rects[0], last: rects.at(-1),
      })}`);
    }
  }
  const finish = performance.now();
  await frame();
  await frame();
  const longTasks = [...tasks, ...observer.takeRecords()]
    .filter((entry) => entry.startTime + entry.duration > start && entry.startTime < finish && entry.duration > 50)
    .map(({ startTime, duration }) => ({ ms: startTime - start, duration }));
  button().click();
  await frame();
  await frame();
  if (host.querySelector(step) || host.querySelector(selector)) throw new Error('收起后仍有步骤挂载');
  return { frames, windows, paintMs, animations, entering: counters.entering, longTasks, header, openIds };
}

/** 最近模式展开后检查新旧边界，随后让变高详情真正离屏卸载，再返回检查状态。 */
async function readHistory(count = 10) {
  host.scrollTop = 0;
  useUiStore.setState({ timelineDisplayMode: 'recent', timelineRecentCount: count });
  host.style.height = '632px';
  host.style.width = '960px';
  root.render(<MessageTurn key={++sequence} turn={fixture(120, true)} isHydrated chatStageStyle="editorial-study" />);
  const settle = async () => {
    for (let i = 0; i < 8; i++) await frame();
  };
  await settle();
  const recent = Array.from(host.querySelectorAll<HTMLElement>(selector), (row) => row.dataset.timelineNode);
  const toggle = host.querySelector<HTMLElement>('[data-slot="timeline-display-toggle"]')!;
  const row = (id: number) => host.querySelector<HTMLElement>(`[data-timeline-node="tool-${id}"]`);
  const visible = (id: number) => {
    const rect = row(id)?.getBoundingClientRect();
    return !!rect && rect.top >= toggle.getBoundingClientRect().bottom && rect.bottom <= host.getBoundingClientRect().bottom;
  };
  toggle.click();
  await settle();
  const boundary = visible(120 - count) && visible(121 - count);
  if (count !== 10) return { recent, boundary, expandedHeight: 0, drift: 0, recycled: false, restored: false };
  const detail = () => row(111)?.querySelector<HTMLElement>('[aria-expanded]');
  detail()?.click();
  await settle();
  const expandedHeight = row(111)!.getBoundingClientRect().height;
  const anchor = () => row(105)!.getBoundingClientRect().top;
  const before = anchor();
  host.style.width = '460px';
  await settle();
  const drift = Math.abs(anchor() - before);
  const position = host.scrollTop;
  host.scrollTop = 0;
  await settle();
  const recycled = visible(1) && !row(111);
  host.scrollTop = position;
  await settle();
  const restored = detail()?.getAttribute('aria-expanded') === 'true' && row(111)!.getBoundingClientRect().height > 30;
  return { recent, boundary, expandedHeight, drift, recycled, restored };
}

/** 在同一根节点切换真实偏好、追加步骤，复验合并后的授权标签和 Git 详情。 */
async function integrationChecks() {
  const settle = async () => { for (let i = 0; i < 7; i++) await frame(); };
  const find = (query: string) => {
    const el = host.querySelector<HTMLElement>(query);
    if (!el) throw new Error(`缺少控件 ${query}`);
    return el;
  };
  const ids = () => Array.from(host.querySelectorAll<HTMLElement>(selector), el => el.dataset.timelineNode).join(',');
  const check = (value: boolean, label: string) => { if (!value) throw new Error(`${label}: ${ids()}`); };
  const sample = fixture(20);
  const approval = {
    kind: 'approval_resolved', turnId: sample.turnId, id: 'grant', timestampUnixMs: 21,
    approvalId: 'approval-20', toolCallId: '20', decision: 'APPROVAL_DECISION_KIND_ALLOW',
    resolvedByClientId: 'test', reason: '',
  } as const;
  useUiStore.setState({ timelineDisplayMode: 'all', timelineRecentCount: 5 });
  host.style.width = '460px';
  host.scrollTop = 0;
  const show = (length: number) => root.render(<>
    <TimelinePreferencesRow focused={false} />
    <MessageTurn isActiveTurn turn={{ ...sample, status: 'running', items: [
      ...sample.items.slice(0, length), ...(length === 20 ? [approval] : []),
    ] }} />
  </>);
  show(18);
  await settle();
  find('input[value="recent"]').click();
  await settle();
  check(ids() === 'tool-14,tool-15,tool-16,tool-17,tool-18', '最近 5 条');
  show(19);
  await settle();
  check(ids().startsWith('tool-15,'), '追加第 19 条');
  const toggle = '[data-slot="timeline-display-toggle"]';
  find(toggle).click();
  await settle();
  show(20);
  await settle();
  check(host.querySelectorAll(selector).length === 20, '临时展开后继续追加');
  find(toggle).click();
  await settle();
  check(ids() === 'tool-16,tool-17,tool-18,tool-19,tool-20', '授权不重复占用最近条数');
  find('[data-timeline-node="tool-20"] [data-slot="approval-granted"]');
  find('input[value="collapsed"]').click();
  await settle();
  check(!ids() && !!find(toggle).textContent?.includes('20 条'), '折叠摘要去重');

  const long = fixture(120);
  const git: TimelineTurn = { ...long, items: long.items.map((item, index) =>
    index === 110 && item.kind === 'tool_call' ? {
      ...item, output: '附带的发布日志', gitEvent: { kind: 'git_commit', commit: {
        hash: '1234567', shortHash: '1234567', summary: '检查历史记录',
        changedFiles: ['a', 'b', 'c', 'd'].map(path => ({ path, status: 'added' as const })),
      } },
    } : item,
  ) };
  useUiStore.setState({ timelineDisplayMode: 'collapsed' });
  root.render(<MessageTurn turn={git} isHydrated />);
  await settle();
  find(toggle).click();
  await settle();
  const files = '[data-slot="git-changed-files"] button';
  const output = '[data-slot="git-commit-details"] button';
  find(files).click();
  find(output).click();
  await settle();
  host.scrollTop = 0;
  await settle();
  check(!host.querySelector(files), 'Git 行离屏回收');
  host.scrollTop = host.scrollHeight;
  await settle();
  check([files, output].every(query => find(query).getAttribute('aria-expanded') === 'true'), '恢复文件清单与命令输出');

  // 取消固定行高的性能夹具，在真实主题和窄屏排版下复核交互。
  style.disabled = true;
  try {
    for (const theme of ['light', 'dark']) {
      document.documentElement.dataset.theme = theme;
      document.documentElement.classList.toggle('dark', theme === 'dark');
      for (const chatStageStyle of ['quiet-tactile', 'editorial-study', 'precision-workbench'] as const) {
        for (const timelineDisplayMode of ['all', 'recent', 'collapsed'] as const) {
          useUiStore.setState({ timelineDisplayMode, timelineRecentCount: 5 });
          root.render(<MessageTurn turn={sample} isHydrated chatStageStyle={chatStageStyle} />);
          await frame();
          await frame();
          const expected = timelineDisplayMode === 'all' ? 20 : timelineDisplayMode === 'recent' ? 5 : 0;
          check(host.querySelectorAll(selector).length === expected, `${theme}/${chatStageStyle}/${timelineDisplayMode}`);
          if (!expected) {
            const control = find(toggle);
            control.focus();
            control.click();
            await settle();
            check(document.activeElement === control && control.getAttribute('aria-expanded') === 'true', '展开后焦点');
          }
        }
      }
    }
  } finally {
    style.disabled = false;
    document.documentElement.classList.remove('dark');
    document.documentElement.dataset.theme = 'light';
  }
  return true;
}

Object.assign(window, { timelineTest: { run, probe, counters, readHistory, integrationChecks } });
export type HistorySample = Awaited<ReturnType<typeof readHistory>>;
export type TimelineSample = Awaited<ReturnType<typeof run>>;
