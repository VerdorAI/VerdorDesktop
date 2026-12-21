/**
 * `[E2E]` 跨渠道模型切换高权重 Rim 与待发队列叠栈真实几何与防重叠回归测试。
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
import type { ContinuationRimLayoutSnapshot } from './helpers/continuation-rim-layout-page';

const helpersDir = path.join(__dirname, 'helpers');
let scratchDir = '';
let browser: Pick<LaunchedElectronSession, 'page' | 'close'> | undefined;

async function buildRimLayoutTestPage(outDir: string): Promise<string> {
  await build({
    root: path.resolve(__dirname, '../..'),
    logLevel: 'error',
    build: {
      outDir,
      copyPublicDir: false,
      cssCodeSplit: false,
      rolldownOptions: {
        input: path.join(helpersDir, 'continuation-rim-layout-page.tsx'),
        output: { entryFileNames: 'page.js' },
      },
    },
  });
  const cssFile = fs.readdirSync(path.join(outDir, 'assets')).find((file) => file.endsWith('.css'));
  if (!cssFile) throw new Error('测试构建缺少 renderer 样式');
  const htmlPath = path.join(outDir, 'index.html');
  fs.writeFileSync(
    htmlPath,
    `<!doctype html><html lang="zh-CN" class="dark" data-theme="dark" data-motion="off"><head><meta charset="utf-8"><link rel="stylesheet" href="assets/${cssFile}"></head><body><script type="module" src="page.js"></script></body></html>`,
  );
  return pathToFileURL(htmlPath).href;
}

async function maybeCapture(filename: string) {
  const dir = process.env.VERDOR_E2E_SCREENSHOT_DIR;
  if (!dir || !browser) return;
  fs.mkdirSync(dir, { recursive: true });
  const shot = (await browser.page.send('Page.captureScreenshot', {
    format: 'png',
  })) as { data: string };
  fs.writeFileSync(path.join(dir, filename), Buffer.from(shot.data, 'base64'));
}

beforeAll(async () => {
  scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-continuation-rim-layout-'));
  const webDir = path.join(scratchDir, 'web');
  const url = await buildRimLayoutTestPage(webDir);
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
  await browser.page.setViewport(1024, 640);
  await browser.page.send('Page.bringToFront');
  await waitFor(
    () => browser!.page.evalJs<boolean>('return !!window.continuationRimLayoutTest;'),
    8000,
    50,
    'continuationRimLayoutTest fixture',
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

describe('跨渠道切换复用单一高权重 Rim（不与待发队列叠加）回归', () => {
  it('切换态直接复用既有单一 Rim 不叠加队列，取消后队列平滑恢复，双主题与摘要审阅均零溢出', async () => {
    const darkWithQueue = await browser!.page.evalJs<ContinuationRimLayoutSnapshot>(
      `return window.continuationRimLayoutTest.renderScenario({
        theme: 'dark',
        phase: 'waiting_idle',
        withQueue: true,
        withContinuation: true,
        label: 'dark-with-queue',
      });`,
    );
    await maybeCapture('continuation-rim-queue-dark.png');
    expect(darkWithQueue.visibleRimCount).toBe(1);
    expect(darkWithQueue.continuationExists).toBe(true);
    expect(darkWithQueue.continuationSurface).toBe('glass');
    expect(darkWithQueue.queueExists).toBe(false);
    expect(darkWithQueue.continuationAboveComposer).toBe(true);
    expect(darkWithQueue.continuationHorizontalOverflowPx).toBe(0);
    expect(darkWithQueue.switchChecked).toBe(false);

    const lightReady = await browser!.page.evalJs<ContinuationRimLayoutSnapshot>(
      `return window.continuationRimLayoutTest.renderScenario({
        theme: 'light',
        phase: 'choose',
        withQueue: true,
        withContinuation: true,
        label: 'light-ready',
      });`,
    );
    await maybeCapture('continuation-rim-ready-light.png');
    expect(lightReady.visibleRimCount).toBe(1);
    expect(lightReady.continuationExists).toBe(true);
    expect(lightReady.queueExists).toBe(false);
    expect(lightReady.continuationAboveComposer).toBe(true);
    expect(lightReady.continuationHorizontalOverflowPx).toBe(0);
    expect(lightReady.switchChecked).toBe(false);

    const darkReview = await browser!.page.evalJs<ContinuationRimLayoutSnapshot>(
      `return window.continuationRimLayoutTest.renderScenario({
        theme: 'dark',
        phase: 'review_summary',
        withQueue: true,
        withContinuation: true,
        generatedSummaryText: '已完成工作区弹窗网格防溢出与顶栏基线修复，接下来继续核对跨渠道模型切换 Rim。',
        label: 'dark-review-summary',
      });`,
    );
    await maybeCapture('continuation-rim-review-dark.png');
    expect(darkReview.visibleRimCount).toBe(1);
    expect(darkReview.continuationExists).toBe(true);
    expect(darkReview.queueExists).toBe(false);
    expect(darkReview.continuationAboveComposer).toBe(true);
    expect(darkReview.continuationHorizontalOverflowPx).toBe(0);
    expect(darkReview.switchChecked).toBe(true);

    // 取消跨渠道切换后，既有待发队列立即恢复占用同一 Rim
    const queueRestored = await browser!.page.evalJs<ContinuationRimLayoutSnapshot>(
      `return window.continuationRimLayoutTest.renderScenario({
        theme: 'dark',
        withQueue: true,
        withContinuation: false,
        label: 'queue-restored-dark',
      });`,
    );
    await maybeCapture('continuation-rim-queue-restored-dark.png');
    expect(queueRestored.visibleRimCount).toBe(1);
    expect(queueRestored.continuationExists).toBe(false);
    expect(queueRestored.queueExists).toBe(true);

    expect(browser!.page.exceptions).toEqual([]);
  });
});
