/**
 * `[E2E]` 会话归档 V2 双主题（琴漆朱批 & 月下竹影 · 浅/暗）实机几何与交互守卫测试（`design/0042` / `plan/0085`）。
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
import type { ArchiveVisualSnapshot } from './helpers/archive-v2-visual-page';

const helpersDir = path.join(__dirname, 'helpers');
let scratchDir = '';
let browser: Pick<LaunchedElectronSession, 'page' | 'close'> | undefined;

async function buildVisualPage(outDir: string): Promise<string> {
  await build({
    root: path.resolve(__dirname, '../..'),
    logLevel: 'error',
    build: {
      outDir,
      copyPublicDir: false,
      cssCodeSplit: false,
      rolldownOptions: {
        input: path.join(helpersDir, 'archive-v2-visual-page.tsx'),
        output: { entryFileNames: 'page.js' },
      },
    },
  });
  const cssFile = fs.readdirSync(path.join(outDir, 'assets')).find((file) => file.endsWith('.css'));
  if (!cssFile) throw new Error('测试构建缺少 renderer 样式');
  const htmlPath = path.join(outDir, 'index.html');
  fs.writeFileSync(
    htmlPath,
    `<!doctype html><html lang="zh-CN" class="dark" data-palette="qinqi" data-theme="dark" data-motion="off"><head><meta charset="utf-8"><link rel="stylesheet" href="assets/${cssFile}"></head><body><script type="module" src="page.js"></script></body></html>`,
  );
  return pathToFileURL(htmlPath).href;
}

async function maybeCaptureScreenshot(filename: string) {
  const targetDir = process.env.VERDOR_E2E_SCREENSHOT_DIR;
  if (!targetDir || !browser) return;
  fs.mkdirSync(targetDir, { recursive: true });
  const shot = (await browser.page.send('Page.captureScreenshot', { format: 'png' })) as {
    data: string;
  };
  fs.writeFileSync(path.join(targetDir, filename), Buffer.from(shot.data, 'base64'));
}

function expectCleanGeometry(snap: ArchiveVisualSnapshot) {
  expect(snap.elementCount, `${snap.label} 应成功渲染内容`).toBeGreaterThan(10);
  expect(snap.horizontalOverflowPx, `${snap.label} 不应发生横向溢出`).toBe(0);
  expect(snap.exceedsViewportRightPx, `${snap.label} 不应越出视口右边界`).toBe(0);
  expect(snap.exceedsViewportBottomPx, `${snap.label} 不应越出视口底边界`).toBe(0);
}

beforeAll(async () => {
  scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-archive-v2-visual-'));
  const url = await buildVisualPage(path.join(scratchDir, 'web'));
  browser = await launchElectronWithCdp({
    entryPath: path.join(helpersDir, 'pure-web-shell.cjs'),
    userDataDir: path.join(scratchDir, 'profile'),
    extraArgs: [
      `--e2e-url=${url}`,
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ],
    urlMatcher: (target) => target.url === url,
  });
  await browser.page.setViewport(1280, 860);
  await browser.page.send('Page.bringToFront');
  await waitFor(
    () => browser!.page.evalJs<boolean>('return !!window.archiveV2VisualTest;'),
    8000,
    50,
    'archiveV2VisualTest fixture',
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

describe('会话归档 V2 实机双主题视觉与几何验收（琴漆朱批 & 月下竹影）', () => {
  it('四阶段常规确认、高危强删二次确认锁、批量汇总与 AI MCP 归档审批卡在四套配色下零溢出且符合安全门禁', async () => {
    const normalQinqiLight = await browser!.page.evalJs<ArchiveVisualSnapshot>(
      `return window.archiveV2VisualTest.renderScenario({ mode: 'single-normal', palette: 'qinqi', theme: 'light', label: 'normal-qinqi-light' });`,
    );
    await maybeCaptureScreenshot('archive-v2-normal-qinqi-light.png');
    expectCleanGeometry(normalQinqiLight);
    expect(normalQinqiLight.primaryButtonDisabled).toBe(false);

    const dangerMoonDark = await browser!.page.evalJs<ArchiveVisualSnapshot>(
      `return window.archiveV2VisualTest.renderScenario({ mode: 'single-danger', palette: 'moon', theme: 'dark', selectForceRemove: true, label: 'danger-moon-dark' });`,
    );
    await maybeCaptureScreenshot('archive-v2-danger-moon-dark.png');
    expectCleanGeometry(dangerMoonDark);
    expect(dangerMoonDark.primaryButtonDisabled).toBe(true);

    const batchQinqiDark = await browser!.page.evalJs<ArchiveVisualSnapshot>(
      `return window.archiveV2VisualTest.renderScenario({ mode: 'batch', palette: 'qinqi', theme: 'dark', label: 'batch-qinqi-dark' });`,
    );
    await maybeCaptureScreenshot('archive-v2-batch-qinqi-dark.png');
    expectCleanGeometry(batchQinqiDark);

    const mcpMoonLight = await browser!.page.evalJs<ArchiveVisualSnapshot>(
      `return window.archiveV2VisualTest.renderScenario({ mode: 'mcp-approval', palette: 'moon', theme: 'light', label: 'mcp-moon-light' });`,
    );
    await maybeCaptureScreenshot('archive-v2-mcp-moon-light.png');
    expectCleanGeometry(mcpMoonLight);
    expect(mcpMoonLight.hasAlwaysAllowButton).toBe(false);

    expect(browser!.page.exceptions).toEqual([]);
  });
});
