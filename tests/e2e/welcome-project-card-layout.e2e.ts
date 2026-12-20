/**
 * `[E2E]` 首页欢迎舞台「素笺双栏」工作区与项目选择卡真实布局与防溢出专项回归测试。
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
import type {
  LayoutSnapshot,
  WelcomeCardLayoutReport,
} from './helpers/welcome-project-card-layout-page';

const helpersDir = path.join(__dirname, 'helpers');
let scratchDir = '';
let browser: Pick<LaunchedElectronSession, 'page' | 'close'> | undefined;

async function buildLayoutTestPage(outDir: string): Promise<string> {
  await build({
    root: path.resolve(__dirname, '../..'),
    logLevel: 'error',
    build: {
      outDir,
      copyPublicDir: false,
      cssCodeSplit: false,
      rolldownOptions: {
        input: path.join(helpersDir, 'welcome-project-card-layout-page.tsx'),
        output: { entryFileNames: 'page.js' },
      },
    },
  });
  const cssFile = fs.readdirSync(path.join(outDir, 'assets')).find((file) => file.endsWith('.css'));
  if (!cssFile) throw new Error('测试构建缺少 renderer 样式');
  const htmlPath = path.join(outDir, 'index.html');
  fs.writeFileSync(
    htmlPath,
    `<!doctype html><html lang="zh-CN" class="dark" data-theme="dark" data-motion="full"><head><meta charset="utf-8"><link rel="stylesheet" href="assets/${cssFile}"></head><body><script type="module" src="page.js"></script></body></html>`,
  );
  return pathToFileURL(htmlPath).href;
}

function expectNoHorizontalOverflow(snap: LayoutSnapshot) {
  expect(snap.cardHorizontalOverflowPx, `${snap.label} 卡片不应横向溢出`).toBe(0);
  expect(snap.wsListHorizontalOverflowPx, `${snap.label} 工作区列表不应横向溢出`).toBe(0);
  expect(snap.wsListHorizontalScrollbarPx, `${snap.label} 工作区列表不应出现横向滚动条`).toBe(0);
  if (snap.rosterExists) {
    expect(snap.rosterHorizontalOverflowPx, `${snap.label} 花名册不应横向溢出`).toBe(0);
    expect(snap.rosterHorizontalScrollbarPx, `${snap.label} 花名册不应出现横向滚动条`).toBe(0);
    expect(snap.rosterClippedItems, `${snap.label} 花名册条目不应被视口裁切`).toEqual([]);
    expect(snap.rosterOverlappingPairs, `${snap.label} 花名册条目不应彼此叠压`).toEqual([]);
  }
}

beforeAll(async () => {
  scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-welcome-card-layout-'));
  const webDir = path.join(scratchDir, 'web');
  const url = await buildLayoutTestPage(webDir);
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
    () => browser!.page.evalJs<boolean>('return !!window.welcomeCardLayoutTest;'),
    8000,
    50,
    'welcomeCardLayoutTest fixture',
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

describe('design/0074 · 首页工作区与项目选择卡真实几何防溢出与响应式回归', () => {
  it('11 格 4 行无多余滚动条、超量纵向滚动零横向溢出、窄容器查询平滑降列且双主题零裁切', async () => {
    const report = await browser!.page.evalJs<WelcomeCardLayoutReport>(
      'return window.welcomeCardLayoutTest.runAllLayoutScenarios();',
    );
    expect(browser!.page.exceptions).toEqual([]);

    // 全场景零横向溢出、零横向滚动条、零条目裁切、零叠压
    for (const snap of [
      report.s1Dark,
      report.s1Light,
      report.s2OverflowScroll,
      report.s3Narrow520,
      report.s3Narrow420,
      report.s3Narrow300,
      report.s4Wide1080,
      report.s4NoPresets,
      report.s4CollapsedNarrow,
      report.s5MultiSelectLayout,
    ]) {
      expectNoHorizontalOverflow(snap);
    }

    // 场景 1（双主题复现 10 项目 + 添加项目 = 11 格 = 4 行）：完整落入视口，零横向/零纵向滚动条，3 列且光学对齐
    for (const snap of [report.s1Dark, report.s1Light]) {
      expect(snap.railSideBySideWithPane).toBe(true);
      expect(snap.rosterColumnCount).toBe(3);
      expect(snap.rosterItemCount).toBe(11);
      expect(snap.rosterVerticalOverflowPx).toBe(0);
      expect(snap.rosterVerticalScrollbarPx).toBe(0);
      expect(snap.firstColDotAlignDeltaPx).not.toBeNull();
      expect(snap.firstColDotAlignDeltaPx!).toBeLessThanOrEqual(1);
      expect(snap.railToRosterRow1AlignDeltaPx).not.toBeNull();
      expect(snap.railToRosterRow1AlignDeltaPx!).toBeLessThanOrEqual(1);
    }

    // 场景 2（16 项目 + 添加项目 = 17 格，6 个工作区）：正常触发纵向滚动、末列距滚动条有留白，行高不被压缩且仍零横向滚动条
    expect(report.s2OverflowScroll.railSideBySideWithPane).toBe(true);
    expect(report.s2OverflowScroll.rosterColumnCount).toBe(3);
    expect(report.s2OverflowScroll.rosterVerticalOverflowPx).toBeGreaterThan(0);
    expect(report.s2OverflowScroll.rosterMinRightClearancePx).toBeGreaterThanOrEqual(4);
    expect(report.s2OverflowScroll.rosterMinItemHeightPx).toBeGreaterThanOrEqual(27);
    expect(report.s2OverflowScroll.wsListVerticalOverflowPx).toBeGreaterThan(0);
    expect(report.s2OverflowScroll.wsMinItemHeightPx).toBeGreaterThanOrEqual(27);
    expect(report.s2OverflowScroll.wsMinRightClearancePx).toBeGreaterThanOrEqual(4);

    // 场景 3（宽桌面视口 1100px 下被挤压为 520px / 420px / 300px）：容器查询生效，依次折为上下结构与 3 / 2 / 1 列
    expect(report.s3Narrow520.railStackedAbovePane).toBe(true);
    expect(report.s3Narrow520.rosterColumnCount).toBe(3);
    expect(report.s3Narrow520.rosterVerticalOverflowPx).toBe(0);

    expect(report.s3Narrow420.railStackedAbovePane).toBe(true);
    expect(report.s3Narrow420.rosterColumnCount).toBe(2);

    expect(report.s3Narrow300.railStackedAbovePane).toBe(true);
    expect(report.s3Narrow300.rosterColumnCount).toBe(1);

    // 场景 4（1080px 宽廊、无预设全宽态、420px 折叠单行条）
    expect(report.s4Wide1080.railSideBySideWithPane).toBe(true);
    expect(report.s4Wide1080.rosterColumnCount).toBe(3);
    expect(report.s4Wide1080.rosterVerticalOverflowPx).toBe(0);

    expect(report.s4NoPresets.railExists).toBe(false);
    expect(report.s4NoPresets.rosterColumnCount).toBe(3);
    expect(report.s4NoPresets.rosterVerticalOverflowPx).toBe(0);
    expect(report.s4NoPresets.firstColDotAlignDeltaPx).not.toBeNull();
    expect(report.s4NoPresets.firstColDotAlignDeltaPx!).toBeLessThanOrEqual(1);

    expect(report.s4CollapsedNarrow.rosterExists).toBe(false);

    // 场景 5（虚拟工作区原生多选交互）：直接连续点击多组工作区按并集叠加，反选单组保留其他已选工作区共享成员
    expect(report.multiSelectTrace.afterDesktop.draftRepoIds).toEqual([
      'r-desktop',
      'r-daemon',
      'r-doc',
    ]);
    expect(report.multiSelectTrace.afterDesktop.includedWorkspaceIds).toEqual(['ws-desktop']);

    expect(report.multiSelectTrace.afterDesktopAndMobile.draftRepoIds).toEqual([
      'r-desktop',
      'r-daemon',
      'r-doc',
      'r-mobile',
    ]);
    expect(report.multiSelectTrace.afterDesktopAndMobile.includedWorkspaceIds).toEqual([
      'ws-desktop',
      'ws-mobile',
    ]);

    expect(report.multiSelectTrace.afterThreeWorkspaces.draftRepoIds).toEqual([
      'r-desktop',
      'r-daemon',
      'r-doc',
      'r-mobile',
      'r-plugins',
      'r-sdk',
    ]);
    expect(report.multiSelectTrace.afterThreeWorkspaces.includedWorkspaceIds).toEqual([
      'ws-desktop',
      'ws-mobile',
      'ws-plugin',
    ]);

    expect(report.multiSelectTrace.afterUncheckMobile.draftRepoIds).toEqual([
      'r-desktop',
      'r-daemon',
      'r-doc',
      'r-plugins',
      'r-sdk',
    ]);
    expect(report.multiSelectTrace.afterUncheckMobile.includedWorkspaceIds).toEqual([
      'ws-desktop',
      'ws-plugin',
    ]);

    // 场景 6（展开 ↔ 折叠丝绒动效采样）：存在真实中间过渡帧、无过冲回弹、落稳释放 height: auto、连击打断可安全复原
    const motion = report.collapseMotionTrace;
    expect(motion.expandedHeightBefore).toBeGreaterThan(motion.collapsedHeightSettled + 80);

    const collapseMidFrames = motion.collapseSamples.filter(
      (h) => h < motion.expandedHeightBefore - 6 && h > motion.collapsedHeightSettled + 6,
    );
    expect(collapseMidFrames.length, '收起过程必须经过真实平滑中间高度帧').toBeGreaterThanOrEqual(2);
    expect(Math.min(...motion.collapseSamples)).toBeGreaterThanOrEqual(
      motion.collapsedHeightSettled - 1.5,
    );
    expect(motion.collapsedInlineHeightAfterSettle).toBe('');

    const expandMidFrames = motion.expandSamples.filter(
      (h) => h > motion.collapsedHeightSettled + 6 && h < motion.expandedHeightSettled - 6,
    );
    expect(expandMidFrames.length, '展开过程必须经过真实平滑中间高度帧').toBeGreaterThanOrEqual(2);
    expect(Math.max(...motion.expandSamples)).toBeLessThanOrEqual(
      motion.expandedHeightSettled + 2,
    );
    expect(motion.expandedInlineHeightAfterSettle).toBe('');
    expect(Math.abs(motion.expandedHeightSettled - motion.expandedHeightBefore)).toBeLessThanOrEqual(1);

    // 连击打断后无卡死高度、恢复展开态并释放内联 height
    expect(motion.afterRapidToggleCollapsedAttr).toBe('false');
    expect(motion.afterRapidToggleInlineHeight).toBe('');
    expect(Math.abs(motion.afterRapidToggleHeight - motion.expandedHeightBefore)).toBeLessThanOrEqual(1);

    // 零动效档即时落位且不残留内联 height
    expect(motion.offModeInlineHeight).toBe('');
    expect(Math.abs(motion.offModeCollapsedHeight - motion.collapsedHeightSettled)).toBeLessThanOrEqual(1);

    // 场景 7（折叠单行书签条未选中 vs 已选中）：整卡等高、外框圆角与输入舱统一为 12px（rounded-xl），且全行垂直中线对齐
    const { empty: colEmpty, selected: colSelected } = report.collapsedAlignment;
    expect(Math.abs(colEmpty.cardHeightPx - colSelected.cardHeightPx)).toBeLessThanOrEqual(0.5);
    expect(colEmpty.cardBorderRadiusPx).toBe(12);
    expect(colSelected.cardBorderRadiusPx).toBe(12);
    expect(colEmpty.kickerDeltaPx).toBeLessThanOrEqual(1.5);
    expect(colEmpty.maxWsLabelDeltaPx).toBeLessThanOrEqual(1.5);
    expect(colSelected.kickerDeltaPx).toBeLessThanOrEqual(1.5);
    expect(colSelected.maxWsLabelDeltaPx).toBeLessThanOrEqual(1.5);

    // 可选视觉走查截图（仅当显式指定 VERDOR_WELCOME_CARD_SHOT_DIR 时写入，日常测试无副作用）
    const shotDir = process.env.VERDOR_WELCOME_CARD_SHOT_DIR;
    if (shotDir) {
      fs.mkdirSync(shotDir, { recursive: true });
      for (const preset of [
        'repro-dark',
        'repro-light',
        'scroll-dark',
        'narrow-dark',
        'collapsed-empty-dark',
      ] as const) {
        await browser!.page.evalJs(
          `return window.welcomeCardLayoutTest.renderVisualPreset(${JSON.stringify(preset)});`,
        );
        const shot = (await browser!.page.send('Page.captureScreenshot', {
          format: 'png',
        })) as { data?: string };
        if (shot.data) {
          fs.writeFileSync(path.join(shotDir, `${preset}.png`), Buffer.from(shot.data, 'base64'));
        }
      }
    }
  });
});
