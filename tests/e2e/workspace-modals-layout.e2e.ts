/**
 * `[E2E]` 工作区项目弹窗（ManageWorkspaceReposDialog / CreateWorkspaceDialog）真实几何防溢出回归测试。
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
import type { DialogLayoutSnapshot } from './helpers/workspace-modals-layout-page';

const helpersDir = path.join(__dirname, 'helpers');
let scratchDir = '';
let browser: Pick<LaunchedElectronSession, 'page' | 'close'> | undefined;

async function buildModalLayoutTestPage(outDir: string): Promise<string> {
  await build({
    root: path.resolve(__dirname, '../..'),
    logLevel: 'error',
    build: {
      outDir,
      copyPublicDir: false,
      cssCodeSplit: false,
      rolldownOptions: {
        input: path.join(helpersDir, 'workspace-modals-layout-page.tsx'),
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

function expectDialogStrictlyContained(snap: DialogLayoutSnapshot) {
  expect(snap.inlineFormVisible, `${snap.label} 应已展开原位添加表单`).toBe(true);
  expect(snap.rowCount, `${snap.label} 应渲染全部 10 个已登记项目`).toBe(10);
  expect(snap.dialogWidth, `${snap.label} 弹窗宽度不应超出 max-w-[480px]`).toBeLessThanOrEqual(481);
  expect(snap.dialogHorizontalOverflowPx, `${snap.label} 弹窗内容不应横向溢出`).toBe(0);
  expect(snap.repoListHorizontalOverflowPx, `${snap.label} 项目列表不应产生横向滚动`).toBe(0);
  expect(snap.dialogExceedsViewportRightPx, `${snap.label} 弹窗不应越出视口右边界`).toBe(0);
  expect(snap.dialogExceedsViewportBottomPx, `${snap.label} 弹窗不应越出视口底边界`).toBe(0);
  expect(snap.violations, `${snap.label} 内部所有表单/列表/按钮均应严格收敛于弹窗边框内`).toEqual([]);
}

async function maybeCaptureScreenshot(filename: string) {
  const targetDir = process.env.VERDOR_E2E_SCREENSHOT_DIR;
  if (!targetDir || !browser) return;
  fs.mkdirSync(targetDir, { recursive: true });
  const shot = (await browser.page.send('Page.captureScreenshot', {
    format: 'png',
  })) as { data: string };
  fs.writeFileSync(path.join(targetDir, filename), Buffer.from(shot.data, 'base64'));
}

beforeAll(async () => {
  scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-workspace-modals-layout-'));
  const webDir = path.join(scratchDir, 'web');
  const url = await buildModalLayoutTestPage(webDir);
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
  await browser.page.setViewport(1280, 820);
  await browser.page.send('Page.bringToFront');
  await waitFor(
    () => browser!.page.evalJs<boolean>('return !!window.workspaceModalsLayoutTest;'),
    8000,
    50,
    'workspaceModalsLayoutTest fixture',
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

describe('工作区项目弹窗真实几何防溢出回归（DialogContent grid-cols-1）', () => {
  it('ManageWorkspaceReposDialog 与 CreateWorkspaceDialog 在超长项目简介与展开原位表单时双主题零破框溢出', async () => {
    const manageDark = await browser!.page.evalJs<DialogLayoutSnapshot>(
      `return window.workspaceModalsLayoutTest.renderScenario({
        mode: 'manage',
        theme: 'dark',
        expandInlineAdd: true,
        label: 'manage-dark-expanded',
      });`,
    );
    await maybeCaptureScreenshot('manage-workspace-repos-dark.png');
    expectDialogStrictlyContained(manageDark);

    const manageLight = await browser!.page.evalJs<DialogLayoutSnapshot>(
      `return window.workspaceModalsLayoutTest.renderScenario({
        mode: 'manage',
        theme: 'light',
        expandInlineAdd: true,
        label: 'manage-light-expanded',
      });`,
    );
    await maybeCaptureScreenshot('manage-workspace-repos-light.png');
    expectDialogStrictlyContained(manageLight);

    const createDark = await browser!.page.evalJs<DialogLayoutSnapshot>(
      `return window.workspaceModalsLayoutTest.renderScenario({
        mode: 'create',
        theme: 'dark',
        expandInlineAdd: true,
        label: 'create-dark-expanded',
      });`,
    );
    expectDialogStrictlyContained(createDark);

    // 窄矮视口下弹窗依然被约束在视口之内且无横向溢出
    await browser!.page.setViewport(460, 620);
    const manageNarrow = await browser!.page.evalJs<DialogLayoutSnapshot>(
      `return window.workspaceModalsLayoutTest.renderScenario({
        mode: 'manage',
        theme: 'dark',
        expandInlineAdd: true,
        label: 'manage-narrow-460x620',
      });`,
    );
    expect(manageNarrow.dialogWidth).toBeLessThanOrEqual(428);
    expect(manageNarrow.dialogHorizontalOverflowPx).toBe(0);
    expect(manageNarrow.repoListHorizontalOverflowPx).toBe(0);
    expect(manageNarrow.dialogExceedsViewportRightPx).toBe(0);
    expect(manageNarrow.dialogExceedsViewportBottomPx).toBe(0);

    expect(browser!.page.exceptions).toEqual([]);
  });
});
