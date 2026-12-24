import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { isPackaged: false },
}));

import {
  NotchHelperClient,
  resolveNotchHelperExecutable,
} from '../../../src/main/notifications/notch-helper-client';

const FAKE_NOTCH_HELPER_PATH = path.resolve(
  process.cwd(),
  'native/notch-helper/fake/fake-notch-helper.mjs',
);

const tempDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-notch-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('NotchHelperClient · 安全定位校验与 NDJSON-RPC 通信', () => {
  it('非 macOS 平台直接拒绝解析灵动岛辅助程序', () => {
    expect(() =>
      resolveNotchHelperExecutable({
        platform: 'win32',
        arch: 'x64',
        isPackaged: false,
      }),
    ).toThrow(/仅支持 macOS/);
  });

  it('拒绝符号链接作为辅助程序或篡改后的 SHA-256 校验清单', () => {
    const tmp = makeTmpDir();
    const realFile = path.join(tmp, 'real-helper');
    fs.writeFileSync(realFile, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const symlinkPath = path.join(tmp, 'link-helper');
    fs.symlinkSync(realFile, symlinkPath);

    expect(() =>
      resolveNotchHelperExecutable({
        platform: 'darwin',
        arch: 'arm64',
        isPackaged: false,
        env: { VERDOR_NOTCH_HELPER_PATH: symlinkPath },
      }),
    ).toThrow(/符号链接/);

    // 打包态 SHA-256 完整性校验：正确通过，篡改拒绝
    const contentsDir = path.join(tmp, 'App.app', 'Contents');
    const helpersDir = path.join(contentsDir, 'Helpers');
    const resourcesDir = path.join(contentsDir, 'Resources');
    const notchResDir = path.join(resourcesDir, 'notch-helper');
    fs.mkdirSync(helpersDir, { recursive: true });
    fs.mkdirSync(notchResDir, { recursive: true });

    const binPath = path.join(helpersDir, 'verdor-notch-helper');
    const content = Buffer.from('#!/bin/sh\necho ok\n');
    fs.writeFileSync(binPath, content, { mode: 0o755 });
    const digest = crypto.createHash('sha256').update(content).digest('hex');

    const manifestPath = path.join(notchResDir, 'notch-helper-manifest.json');
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({ targets: { 'mac-arm64': { sha256: digest } } }),
    );

    const ok = resolveNotchHelperExecutable({
      platform: 'darwin',
      arch: 'arm64',
      isPackaged: true,
      resourcesPath: resourcesDir,
    });
    expect(ok.verifiedSha256).toBe(digest);

    fs.writeFileSync(
      manifestPath,
      JSON.stringify({ targets: { 'mac-arm64': { sha256: '0'.repeat(64) } } }),
    );
    expect(() =>
      resolveNotchHelperExecutable({
        platform: 'darwin',
        arch: 'arm64',
        isPackaged: true,
        resourcesPath: resourcesDir,
      }),
    ).toThrow(/完整性校验未通过/);
  });

  it('通过 fake-notch-helper 完成 handshake、presentToast、notch_action 回传与 shutdown 闭环', async () => {
    const client = new NotchHelperClient({
      platform: 'darwin',
      arch: 'arm64',
      isPackaged: false,
      env: {
        ...process.env,
        VERDOR_NOTCH_HELPER_PATH: FAKE_NOTCH_HELPER_PATH,
        FAKE_NOTCH_HAS_PHYSICAL: '1',
        FAKE_NOTCH_AUTO_ACTION: 'approve_once',
      },
    });

    const receivedActions: Array<{ actionId: string; approvalId?: string }> = [];
    const unsub = client.onAction((ev) => {
      receivedActions.push({ actionId: ev.actionId, approvalId: ev.approvalId });
    });

    const hs = await client.handshake('0.2.2');
    expect(hs.ok).toBe(true);
    expect(hs.hasPhysicalNotch).toBe(true);
    expect(hs.displayMode).toBe('physical_notch');
    expect(hs.notchWidthPt).toBe(220);

    await client.setPreferences({
      themePolarity: 'dark',
      colorPalette: 'moon',
      themeColors: {
        primary: '#f29cb8',
        primaryForeground: '#1a1014',
        amber: '#e5b454',
        destructive: '#e46c6c',
        destructiveForeground: '#f0a3a3',
        done: '#56c46b',
        foreground: '#f0ecee',
        mutedForeground: '#9e9398',
        surfaceTint: '#f29cb8',
      },
      motionMode: 'full',
      showLiveActivity: true,
      avoidMenuBarSides: true,
      pauseInFullscreen: true,
      hideDuringScreenShare: true,
      soundEnabled: true,
    });

    await client.presentToast({
      toastId: 't-1',
      notificationKey: 'approval:apr-99',
      level: 'warning',
      category: 'approvalPending',
      title: '需要你的确认',
      body: '修改文件',
      sessionId: 'sess-1',
      approvalId: 'apr-99',
      autoDismissMs: 0,
      actions: [
        { id: 'deny', label: '拒绝', style: 'danger' },
        { id: 'approve_once', label: '允许一次', style: 'primary' },
      ],
    });

    // 等待 fake helper 15ms 后发回 notch_action 事件
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(receivedActions).toEqual([{ actionId: 'approve_once', approvalId: 'apr-99' }]);

    unsub();
    await client.shutdown('test_complete');
  });

  it('Swift 原生灵动岛视图接入 qinqi / moon 双配色色板，无旧墨竹绿硬编码残留', () => {
    const notchViewPath = path.resolve(
      process.cwd(),
      'native/notch-helper/macos/Sources/VerdorNotchHelper/NotchView.swift',
    );
    const notchMainPath = path.resolve(
      process.cwd(),
      'native/notch-helper/macos/Sources/VerdorNotchHelper/NotchHelperMain.swift',
    );
    const viewSource = fs.readFileSync(notchViewPath, 'utf8');
    const mainSource = fs.readFileSync(notchMainPath, 'utf8');

    // 严禁残留旧墨竹绿 #4a9976 (74, 153, 118)
    expect(viewSource).not.toContain('verdorGreen');
    expect(viewSource).not.toMatch(/red:\s*74\s*\/\s*255/);

    // 双配色（琴漆朱批 + 月下竹影）、固定完成绿 (--verdor-done: #56C46B) 与动态插件色板 theme_colors 齐全
    expect(viewSource).toContain('NotchThemePalette');
    expect(viewSource).toContain('parseHexColor');
    expect(viewSource).toContain('static let qinqi');
    expect(viewSource).toContain('static let moon');
    expect(viewSource).toContain('#E8E5DE');
    expect(viewSource).toContain('#A3B8DA');
    expect(viewSource).toContain('#56C46B');
    expect(mainSource).toContain('color_palette');
    expect(mainSource).toContain('theme_colors');
  });
});
