/** 计划 0051 W3：沿用发布构建配置和无 preload Electron 壳，构建物及空白用户目录随测试清理。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchElectronWithCdp, waitFor, type LaunchedElectronSession } from './helpers/cdp-electron';
import type { HistorySample, TimelineSample } from './helpers/timeline-window-page';

const helpers = path.join(__dirname, 'helpers');
const baseline = process.env.TIMELINE_BASELINE === '1';
let scratch: string;
let browser: LaunchedElectronSession;

/** 在 JSX 求值处计数，含创建但从未提交到 DOM 的 TimelineStep。只变换测试构建内存中的源码。 */
async function buildPage(outDir: string) {
  await build({
    root: path.resolve(__dirname, '../..'),
    logLevel: 'error',
    plugins: [{
      name: 'timeline-step-counter',
      enforce: 'pre',
      transform(code, id) {
        if (!id.includes('/features/chat-timeline/') || !id.endsWith('.tsx')) return;
        return code.replace(/<TimelineStep\s+key=\{node\.id\}/g,
          '$& {...(window.timelineTest.counters.created++, window.timelineTest.counters.ids.add(node.id), {})}')
          .replace(/const \{ entering: _entering, \.\.\.motion \} = useTimelineEnterMotion\(enterDelayMs \?\? null\);/g,
            '$& if (_entering) window.timelineTest.counters.entering++;')
          .replace(/const enterMotion = useTimelineEnterMotion\(enterDelayMs\);/g,
            '$& if (enterMotion.entering) window.timelineTest.counters.entering++;');
      },
    }],
    build: {
      outDir, copyPublicDir: false, cssCodeSplit: false,
      rolldownOptions: {
        input: path.join(helpers, 'timeline-window-page.tsx'),
        output: { entryFileNames: 'page.js' },
      },
    },
  });
  const css = fs.readdirSync(path.join(outDir, 'assets')).find((file) => file.endsWith('.css'));
  if (!css) throw new Error('测试构建缺少 renderer 样式');
  const html = path.join(outDir, 'index.html');
  fs.writeFileSync(html, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="assets/${css}">
    <body><script type="module" src="page.js"></script></body>`);
  return pathToFileURL(html).href;
}

beforeAll(async () => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-timeline-'));
  const url = await buildPage(path.join(scratch, 'web'));
  browser = await launchElectronWithCdp({
    entryPath: path.join(helpers, 'pure-web-shell.cjs'),
    userDataDir: path.join(scratch, 'profile'),
    extraArgs: [`--e2e-url=${url}`, '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
    urlMatcher: (target) => target.url === url,
  });
  const { page } = browser;
  await page.setViewport(1100, 800);
  await page.send('Page.bringToFront');
  await waitFor(() => page.evalJs<boolean>('return !!window.timelineTest;'), 8000, 50, 'MessageTurn fixture');
  expect(page.exceptions).toEqual([]);
  console.info(os.cpus()[0]?.model, os.release(), await page.evalJs('return navigator.userAgent;'));
  if (!await page.evalJs('return window.timelineTest.probe();')) {
    // 没有观察能力时保留 CDP 录制供人工判读，不能报告零长任务。
    await page.send('Profiler.enable');
    await page.send('Profiler.start');
    try {
      await page.evalJs(`return window.timelineTest.run(1000, true, ${baseline});`);
    } finally {
      const { profile } = await page.send('Profiler.stop');
      const file = path.join(helpers, `timeline-${Date.now()}.cpuprofile`);
      fs.writeFileSync(file, JSON.stringify(profile));
      console.error(`longtask 不可用，留存 ${file}`);
    }
    throw new Error('longtask 探针未通过，需人工核查录制');
  }
});

afterAll(async () => {
  await browser?.close();
  if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
});

describe(baseline ? '旧工具组基线（非验收）' : 'W3 · 历史步骤窗口', () => {
  for (const group of baseline ? [true] : [false, true]) {
    it.each([120, 1000])(`${group ? '长工具组' : '完全折叠'} · %i 条`, async (size) => {
      const run = () => browser.page.evalJs<TimelineSample>(
        `return window.timelineTest.run(${size}, ${group}, ${baseline});`,
      );
      await run(); // 预热，不纳入分位数。
      const samples: TimelineSample[] = [];
      for (let i = 0; i < 20; i++) samples.push(await run());
      const times = samples.map(({ paintMs }) => {
        if (paintMs === null) throw new Error('未观察到目标绘制');
        return paintMs;
      });
      const p95 = [...times].sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1];
      const frames = samples.flatMap((sample) => sample.frames);
      const opening = frames.filter((frame) => frame.phase === 'open');
      const peak = Math.max(...frames.map((frame) => frame.mounted));
      const openPeak = Math.max(...opening.map((frame) => frame.mounted));
      const created = Math.max(...opening.map((frame) => frame.created));
      const openIds = Math.max(...samples.map((sample) => sample.openIds));
      const longTasks = samples.flatMap((sample) => sample.longTasks);
      console.info(JSON.stringify({ size, group, baseline, header: samples[0].header, times, p95,
        peak, openPeak, created, openIds, longTasks, windows: samples[0].windows }));
      expect(browser.page.exceptions).toEqual([]);
      expect(created).toBeGreaterThan(0);
      if (baseline) return;
      expect.soft(openPeak).toBe(30);
      expect.soft(peak).toBe(40);
      expect.soft(samples.flatMap((s) => s.windows).find((window) => !window.exact)).toBeUndefined();
      // 布局校正可重复创建同一行，按不同原始 ID 识别先构造整轮再缩小。
      expect(openIds).toBeGreaterThanOrEqual(30);
      expect(openIds).toBeLessThan(size);
      expect(samples.every((s) => !s.animations && !s.entering)).toBe(true);
      expect(p95).toBeLessThanOrEqual(100);
      expect.soft(longTasks).toEqual([]);
    });
  }

  it.skipIf(baseline)('最近 50 条 · 新旧交界不在尾部窗口时仍直接定位', async () => {
    const sample = await browser.page.evalJs<HistorySample>('return window.timelineTest.readHistory(50);');
    expect(sample.recent).toContain('tool-71');
    expect(sample.boundary).toBe(true);
  });

  it.skipIf(baseline)('最近 10 条 · 交界、变宽重测与详情回收恢复', async () => {
    const result = await browser.page.evalJs<HistorySample>('return window.timelineTest.readHistory();');
    expect(result.recent).toEqual(Array.from({ length: 10 }, (_, i) => `tool-${111 + i}`));
    expect.soft(result.boundary).toBe(true);
    expect.soft(result.expandedHeight).toBeGreaterThan(30);
    expect.soft(result.drift).toBeLessThanOrEqual(2);
    expect.soft(result.recycled).toBe(true);
    expect.soft(result.restored).toBe(true);
  });
});
