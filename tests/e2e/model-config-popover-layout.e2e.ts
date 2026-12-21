/**
 * `[E2E]` 双栏极简模型选择面板（ModelConfigPopover）双主题几何与展开态回归测试。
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
import type { ModelPickerLayoutSnapshot } from './helpers/model-config-popover-layout-page';

const helpersDir = path.join(__dirname, 'helpers');
let scratchDir = '';
let browser: Pick<LaunchedElectronSession, 'page' | 'close'> | undefined;

async function buildPickerTestPage(outDir: string): Promise<string> {
  await build({
    root: path.resolve(__dirname, '../..'),
    logLevel: 'error',
    build: {
      outDir,
      copyPublicDir: false,
      cssCodeSplit: false,
      rolldownOptions: {
        input: path.join(helpersDir, 'model-config-popover-layout-page.tsx'),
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
  scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-model-picker-layout-'));
  const webDir = path.join(scratchDir, 'web');
  const url = await buildPickerTestPage(webDir);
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
  await browser.page.setViewport(560, 560);
  await browser.page.send('Page.bringToFront');
  await waitFor(
    () =>
      browser!.page.evalJs<boolean>(
        `return Boolean(window.modelPickerLayoutTest && document.querySelector('[data-slot="model-config-popover"]'));`,
      ),
    8000,
    50,
    'modelPickerLayoutTest popover',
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

describe('ModelConfigPopover 双栏极简模型选择面板布局回归', () => {
  it('暗色与亮色双主题及展开态均零横向溢出、默认折叠更多模型且思考深度一键展开', async () => {
    const dark = await browser!.page.evalJs<ModelPickerLayoutSnapshot>(
      `return window.modelPickerLayoutTest.setTheme('dark');`,
    );
    await maybeCapture('model-picker-dark.png');
    expect(dark.scrollOverflowX).toBe(0);
    expect(dark.railW).toBeGreaterThanOrEqual(46);
    expect(dark.railW).toBeLessThanOrEqual(54);
    expect(dark.rowCount).toBe(4);
    expect(dark.hasMoreBtn).toBe(true);
    expect(dark.hasEffortTrigger).toBe(true);
    expect(dark.effortChoiceCount).toBe(0);
    expect(dark.hasFooterBar).toBe(true);

    const light = await browser!.page.evalJs<ModelPickerLayoutSnapshot>(
      `return window.modelPickerLayoutTest.setTheme('light');`,
    );
    await maybeCapture('model-picker-light.png');
    expect(light.scrollOverflowX).toBe(0);

    await browser!.page.evalJs<ModelPickerLayoutSnapshot>(
      `return window.modelPickerLayoutTest.setTheme('dark');`,
    );
    const expanded = await browser!.page.evalJs<ModelPickerLayoutSnapshot>(
      `return window.modelPickerLayoutTest.expandAll();`,
    );
    await maybeCapture('model-picker-expanded-dark.png');
    expect(expanded.scrollOverflowX).toBe(0);
    expect(expanded.rowCount).toBe(9);
    expect(expanded.effortChoiceCount).toBe(4);
  });
});
