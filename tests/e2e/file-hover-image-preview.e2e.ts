/**
 * `[E2E]` FileHoverCard 图片预览与权限不足双居中展示双主题布局回归测试。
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
import type { FileHoverImageLayoutSnapshot } from './helpers/file-hover-image-preview-page';

const helpersDir = path.join(__dirname, 'helpers');
let scratchDir = '';
let browser: Pick<LaunchedElectronSession, 'page' | 'close'> | undefined;

async function buildTestPage(outDir: string): Promise<string> {
  await build({
    root: path.resolve(__dirname, '../..'),
    logLevel: 'error',
    build: {
      outDir,
      copyPublicDir: false,
      cssCodeSplit: false,
      rolldownOptions: {
        input: path.join(helpersDir, 'file-hover-image-preview-page.tsx'),
        output: { entryFileNames: 'page.js' },
      },
    },
  });
  const cssFile = fs.readdirSync(path.join(outDir, 'assets')).find((file) => file.endsWith('.css'));
  if (!cssFile) throw new Error('测试构建缺少 renderer 样式');
  const htmlPath = path.join(outDir, 'index.html');
  fs.writeFileSync(
    htmlPath,
    `<!doctype html><html lang="zh-CN" class="dark" data-theme="dark" data-motion="off"><head><meta charset="utf-8"><link rel="stylesheet" href="assets/${cssFile}"></head><body class="bg-background text-foreground antialiased"><script type="module" src="page.js"></script></body></html>`,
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
  scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-file-hover-image-'));
  const webDir = path.join(scratchDir, 'web');
  const url = await buildTestPage(webDir);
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
  await browser.page.setViewport(1020, 620);
  await browser.page.send('Page.bringToFront');
  await waitFor(
    () =>
      browser!.page.evalJs<boolean>(
        `return Boolean(window.fileHoverImageTest && document.querySelector('[data-slot="file-hover-image-preview"]')?.complete && document.querySelector('[data-slot="file-hover-unavailable"]'));`,
      ),
    8000,
    50,
    'fileHoverImageTest cards',
  );
});

afterAll(async () => {
  try {
    await browser?.close();
  } finally {
    if (scratchDir) {
      await fs.promises.rm(scratchDir, {
        recursive: true,
        force: true,
        maxRetries: 8,
        retryDelay: 150,
      });
    }
  }
});

describe('FileHoverCard 图片预览与权限拒绝双居中回归', () => {
  it('暗色与亮色双主题正确渲染图片预览且权限拒绝态水平垂直双居中', async () => {
    const dark = await browser!.page.evalJs<FileHoverImageLayoutSnapshot>(
      `return window.fileHoverImageTest.setTheme('dark');`,
    );
    await maybeCapture('file-hover-image-dark.png');
    expect(dark.imgNaturalW).toBe(480);
    expect(dark.imgNaturalH).toBe(280);
    expect(dark.imgRenderedW).toBeGreaterThan(200);
    expect(dark.imgRenderedH).toBeGreaterThan(100);
    expect(dark.imgFooterVisible).toBe(true);
    expect(dark.hasWrapToggleOnImage).toBe(false);
    expect(dark.hasWrapToggleOnPerm).toBe(false);
    expect(dark.permCenteredDeltaX).toBeLessThanOrEqual(4);
    expect(dark.permCenteredDeltaY).toBeLessThanOrEqual(24);

    const light = await browser!.page.evalJs<FileHoverImageLayoutSnapshot>(
      `return window.fileHoverImageTest.setTheme('light');`,
    );
    await maybeCapture('file-hover-image-light.png');
    expect(light.imgNaturalW).toBe(480);
    expect(light.imgFooterVisible).toBe(true);
    expect(light.permCenteredDeltaX).toBeLessThanOrEqual(4);
    expect(light.permCenteredDeltaY).toBeLessThanOrEqual(24);
  });
});
