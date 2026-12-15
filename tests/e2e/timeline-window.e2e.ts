/**
 * `[E2E]` design/0052 单层文档流虚拟视口（`FlowTimelineViewport`）120 / 1,000 步长会话性能基准与双主题回归。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  launchElectronWithCdp,
  waitFor,
  type LaunchedElectronSession,
} from './helpers/cdp-electron';
import type { HistorySample, TimelineSample } from './helpers/timeline-window-page';

const helpers = path.join(__dirname, 'helpers');
let scratch = '';
let browser: Pick<LaunchedElectronSession, 'page' | 'close'> | undefined;

async function buildPage(outDir: string) {
  await build({
    root: path.resolve(__dirname, '../..'),
    logLevel: 'error',
    build: {
      outDir,
      copyPublicDir: false,
      cssCodeSplit: false,
      rolldownOptions: {
        input: path.join(helpers, 'timeline-window-page.tsx'),
        output: { entryFileNames: 'page.js' },
      },
    },
  });
  const css = fs.readdirSync(path.join(outDir, 'assets')).find((file) => file.endsWith('.css'));
  if (!css) throw new Error('测试构建缺少 renderer 样式');
  const html = path.join(outDir, 'index.html');
  fs.writeFileSync(
    html,
    `<!doctype html><html lang="zh-CN" data-theme="light" data-motion="full"><head><meta charset="utf-8"><link rel="stylesheet" href="assets/${css}"></head><body><script type="module" src="page.js"></script></body></html>`,
  );
  return pathToFileURL(html).href;
}

beforeAll(async () => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-timeline-'));
  const web = path.join(scratch, 'web');
  const url = await buildPage(web);
  const profile = path.join(scratch, 'profile');
  browser = await launchElectronWithCdp({
    entryPath: path.join(helpers, 'pure-web-shell.cjs'),
    userDataDir: profile,
    extraArgs: [
      `--e2e-url=${url}`,
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ],
    urlMatcher: (target) => target.url === url,
  });
  await browser.page.setViewport(1100, 800);
  await browser.page.send('Page.bringToFront');
  await waitFor(
    () => browser!.page.evalJs<boolean>('return !!window.timelineTest;'),
    8000,
    50,
    'FlowTimelineViewport fixture',
  );
  expect(browser.page.exceptions).toEqual([]);
});

afterAll(async () => {
  try {
    await browser?.close();
  } finally {
    if (scratch) {
      await fs.promises.rm(scratch, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
    }
  }
});

describe('design/0052 · 单层文档流长会话虚拟视口性能与双主题回归', () => {
  for (const group of [false, true]) {
    it.each([120, 1000])(`${group ? '超长过程组拍平' : '完全折叠展开'} · %i 条`, async (size) => {
      const run = () =>
        browser!.page.evalJs<TimelineSample>(`return window.timelineTest.run(${size}, ${group});`);
      await run(); // 预热
      const samples: TimelineSample[] = [];
      for (let i = 0; i < 8; i += 1) {
        samples.push(await run());
      }
      const times = samples.map(({ paintMs }) => {
        if (paintMs === null) throw new Error('未观察到目标绘制');
        return paintMs;
      });
      const p95 = [...times].sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]!;
      const peakMounted = Math.max(...samples.map((s) => s.peakMounted));
      const totalOverlaps = samples.reduce((acc, s) => acc + s.overlapCount, 0);

      expect(browser!.page.exceptions).toEqual([]);
      // 120 / 1,000 步下峰值挂载节点恒定远小于总步数（受单层视口窗口约束）
      expect(peakMounted).toBeGreaterThan(0);
      expect(peakMounted).toBeLessThan(Math.min(size, 110));
      expect(totalOverlaps).toBe(0);
      expect(samples.every((s) => s.animations === 0)).toBe(true);
      expect(p95).toBeLessThanOrEqual(120);
    });
  }

  it('最近 10 条展开、离屏回收、详情状态恢复与往返滚动零叠压', async () => {
    const result = await browser!.page.evalJs<HistorySample>(
      'return window.timelineTest.readHistory(10);',
    );
    expect(result.recent).toHaveLength(10);
    expect(result.expandedHeight).toBeGreaterThan(30);
    expect(result.recycled).toBe(true);
    expect(result.restored).toBe(true);
    expect(result.drift).toBeLessThanOrEqual(2);
    expect(result.overlaps).toBe(0);
  });

  it('双主题 × 三套对话样式 × 三种展示模式全组合渲染与焦点保持', async () => {
    const ok = await browser!.page.evalJs<boolean>('return window.timelineTest.integrationChecks();');
    expect(ok).toBe(true);
  });
});
