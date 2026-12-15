/**
 * `[E2E]` design/0052 & BUG 0128 对话时间线单层文档流几何零叠压专项回归测试。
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
import type { NoOverlapReport } from './helpers/timeline-no-overlap-page';

const helpersDir = path.join(__dirname, 'helpers');
let scratchDir = '';
let browser: Pick<LaunchedElectronSession, 'page' | 'close'> | undefined;

async function buildNoOverlapPage(outDir: string): Promise<string> {
  await build({
    root: path.resolve(__dirname, '../..'),
    logLevel: 'error',
    build: {
      outDir,
      copyPublicDir: false,
      cssCodeSplit: false,
      rolldownOptions: {
        input: path.join(helpersDir, 'timeline-no-overlap-page.tsx'),
        output: { entryFileNames: 'page.js' },
      },
    },
  });
  const cssFile = fs.readdirSync(path.join(outDir, 'assets')).find((file) => file.endsWith('.css'));
  if (!cssFile) throw new Error('测试构建缺少 renderer 样式');
  const htmlPath = path.join(outDir, 'index.html');
  fs.writeFileSync(
    htmlPath,
    `<!doctype html><html lang="zh-CN" data-theme="light" data-motion="full"><head><meta charset="utf-8"><link rel="stylesheet" href="assets/${cssFile}"></head><body><script type="module" src="page.js"></script></body></html>`,
  );
  return pathToFileURL(htmlPath).href;
}

beforeAll(async () => {
  scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-no-overlap-'));
  const webDir = path.join(scratchDir, 'web');
  const url = await buildNoOverlapPage(webDir);
  const profileDir = path.join(scratchDir, 'profile');
  browser = await launchElectronWithCdp({
    entryPath: path.join(helpersDir, 'pure-web-shell.cjs'),
    userDataDir: profileDir,
    extraArgs: [
      `--e2e-url=${url}`,
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ],
    urlMatcher: (target) => target.url === url,
  });
  await browser.page.setViewport(1100, 820);
  await browser.page.send('Page.bringToFront');
  await waitFor(
    () => browser!.page.evalJs<boolean>('return !!window.noOverlapTest;'),
    8000,
    50,
    'noOverlapTest fixture',
  );
});

afterAll(async () => {
  try {
    await browser?.close();
  } finally {
    if (scratchDir) {
      await fs.promises.rm(scratchDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
    }
  }
});

describe('design/0052 & BUG 0128 · 对话时间线单层文档流几何零叠压专项回归', () => {
  it('长会话单层虚拟化、连续快击展开收起、高频中断续发与主走廊调宽全场景重叠数为 0', async () => {
    const report = await browser!.page.evalJs<NoOverlapReport>(
      'return window.noOverlapTest.runAllOverlapScenarios();',
    );
    expect(browser!.page.exceptions).toEqual([]);

    // 场景 1：> 60 块触发单层文档流虚拟化、零 position: absolute 堆叠、零重叠
    expect(report.s1.virtualized).toBe(true);
    expect(report.s1.visibleBlockCount).toBeGreaterThan(0);
    expect(report.s1.absoluteBlockCount).toBe(0);
    expect(report.s1.violations).toEqual([]);

    // 场景 2：连击展开/收起过程组全帧零重叠，真实收起高度归零、含错/活跃组均可收起，且头圆点/颈线与子步竖线全帧严格共轴、零缝隙衔接
    expect(report.s2Violations).toEqual([]);
    expect(report.committedGroupCollapsedActually).toBe(true);
    expect(report.committedGroupReexpandedActually).toBe(true);
    expect(report.activeTurnGroupCollapsedActually).toBe(true);
    expect(report.maxRailAxisDeltaPx).toBeLessThanOrEqual(0.5);
    expect(report.maxNeckJoinGapPx).toBeLessThanOrEqual(0.5);

    // 场景 3：连续 user_requested 中断 + 立刻续发 + 独立无框活态条 + 整行流光/模糊切换 + 结算后过程组永久保留左轨
    expect(report.s3Violations).toEqual([]);
    expect(report.s3DanglingRunningSpins).toBe(0);
    expect(report.liveIndicatorDetached).toBe(true);
    expect(report.legacyTailOrbAbsent).toBe(true);
    expect(report.liveRowShimmerActive).toBe(true);
    expect(report.liveIndicatorNoShimmer).toBe(true);
    expect(report.blurSwapTextPresent).toBe(true);
    expect(report.streamingProseStartsUnchained).toBe(true);
    expect(report.streamingProseHasNoDotInitially).toBe(true);
    expect(report.streamingProseUpgradedToChained).toBe(true);
    expect(report.tailTokenText).toContain('6.8k tokens');
    expect(report.finalProseDetached).toBe(true);
    expect(report.liveIndicatorAfterSettled).toBe(false);
    expect(report.settledGroupRetainsRail).toBe(true);

    // 场景 4：宽窄变化 + 日和竹影 Light / 墨竹夜露 Dark 双主题令牌 + 三档动效全帧零重叠
    expect(report.s4Violations).toEqual([]);
    expect(report.themeRailTokens.light?.bamboo).toBeTruthy();
    expect(report.themeRailTokens.dark?.bamboo).toBeTruthy();
    expect(report.themeRailTokens.light?.halo).not.toBe(report.themeRailTokens.dark?.halo);
  });
});
