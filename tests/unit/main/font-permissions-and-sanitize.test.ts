import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DesktopPreferences } from '../../../src/shared/types/preferences';
import {
  DEFAULT_FONT_PREFERENCES,
  normalizeFontPreferences,
  sanitizeFontPreferenceValue,
  sanitizeFontPreferences,
  sanitizeSystemFontFamily,
} from '../../../src/shared/font-sanitize';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';
import {
  installAppSessionPermissions,
  isTrustedAppOrigin,
  type PermissionSessionLike,
  type PermissionWebContentsLike,
} from '../../../src/main/app/permissions';

const BASE_DEFAULTS: DesktopPreferences = {
  lastMode: null,
  lastWorkspaceRoot: '/workspace',
  sidebarWidth: 280,
  terminalHeight: 240,
  terminalOpen: false,
  clientId: 'desktop-test-client',
};

describe('font-sanitize 与 store-sanitize 防 CSS 注入白名单校验', () => {
  it('完整保留合法预设、中文/英文系统字体、三档代码字号与连字开关', () => {
    const sanitized = sanitizePreferences(
      {
        fonts: {
          ui: 'system:PingFang SC',
          prose: 'system:霞鹜文楷',
          code: 'preset:fira-code',
          uiFontSizePx: 14,
          proseFontSizePx: 17,
          codeFontSizePx: 14,
          codeScale: 'lg',
          codeLigatures: false,
        },
      },
      BASE_DEFAULTS,
    );

    expect(sanitized.fonts).toEqual({
      ui: 'system:PingFang SC',
      prose: 'system:霞鹜文楷',
      code: 'preset:fira-code',
      uiFontSizePx: 14,
      proseFontSizePx: 17,
      codeFontSizePx: 14,
      codeScale: 'lg',
      codeLigatures: false,
    });
  });

  it('严厉拦截 CSS 注入字符、换行控制符、超长名称、CSS 关键字与非法槽位值', () => {
    expect(sanitizeSystemFontFamily('Inter; background: url(https://evil.test)')).toBeNull();
    expect(sanitizeSystemFontFamily('Fira Code } body { display: none')).toBeNull();
    expect(sanitizeSystemFontFamily('Mono" /><script>')).toBeNull();
    expect(sanitizeSystemFontFamily('Mono\nInject')).toBeNull();
    expect(sanitizeSystemFontFamily('Mono\u0085NextLine')).toBeNull();
    expect(sanitizeFontPreferenceValue('code', 'system:Menlo\n')).toBeUndefined();
    expect(sanitizeSystemFontFamily('A'.repeat(81))).toBeNull();
    expect(sanitizeSystemFontFamily('inherit')).toBeNull();
    expect(sanitizeSystemFontFamily('expression')).toBeNull();
    expect(sanitizeSystemFontFamily('url')).toBeNull();
    expect(sanitizeSystemFontFamily('  PingFang   SC  ')).toBe('PingFang SC');

    const dirty = sanitizeFontPreferences({
      ui: 'inherit-ui',
      prose: 'preset:non-existent',
      code: 'inherit-ui',
      uiFontSizePx: 99,
      proseFontSizePx: 15.5,
      codeFontSizePx: 6,
      codeScale: 'xl',
      codeLigatures: 'yes',
      extraSecret: 'sk-should-drop',
    });
    expect(dirty).toBeUndefined();

    expect(normalizeFontPreferences(dirty)).toEqual(DEFAULT_FONT_PREFERENCES);
  });

  it('对旧版不含 fonts 字段的偏好保持 100% 向后兼容，且局部 fonts 补丁不覆盖兄弟字段', () => {
    const legacy = sanitizePreferences({ theme: 'light' }, BASE_DEFAULTS);
    expect(legacy.theme).toBe('light');
    expect(legacy.fonts).toBeUndefined();

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-font-store-'));
    try {
      const store = new DesktopStore({
        homeDir: tmpRoot,
        verdorRootDir: tmpRoot,
        desktopDir: path.join(tmpRoot, 'desktop'),
        desktopPreferencesFile: path.join(tmpRoot, 'desktop/preferences.json'),
        desktopProfilesFile: path.join(tmpRoot, 'desktop/profiles.json'),
        desktopWindowStateFile: path.join(tmpRoot, 'desktop/window-state.json'),
      } as never);
      store.updatePreferences({
        fonts: { ui: 'system:PingFang SC', code: 'preset:fira-code' },
      });
      const updated = store.updatePreferences({
        fonts: { codeScale: 'lg' },
      });
      expect(updated.fonts).toEqual({
        ui: 'system:PingFang SC',
        code: 'preset:fira-code',
        codeScale: 'lg',
      });
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('Electron 主进程同源 local-fonts 权限隔离', () => {
  function createMockSession() {
    let checkHandler: Parameters<PermissionSessionLike['setPermissionCheckHandler']>[0] = null;
    let requestHandler: Parameters<PermissionSessionLike['setPermissionRequestHandler']>[0] = null;
    const session: PermissionSessionLike = {
      setPermissionCheckHandler: vi.fn((fn) => {
        checkHandler = fn;
      }),
      setPermissionRequestHandler: vi.fn((fn) => {
        requestHandler = fn;
      }),
    };
    return {
      session,
      check: (
        wc: PermissionWebContentsLike | null,
        permission: string,
        origin: string,
        details: { requestingUrl?: string; securityOrigin?: string; isMainFrame?: boolean } = {},
      ) => checkHandler?.(wc as never, permission, origin, details) ?? false,
      request: (
        wc: PermissionWebContentsLike,
        permission: string,
        details: { requestingUrl?: string; securityOrigin?: string; isMainFrame?: boolean } = {},
      ) => {
        let granted = false;
        requestHandler?.(
          wc as never,
          permission,
          (ok) => {
            granted = ok;
          },
          details,
        );
        return granted;
      },
    };
  }

  it('打包态仅放行主窗口顶层入口 local-fonts 与剪贴板写入，严格拦截预览分区、非入口本地文件与子帧', () => {
    const rendererIndexPath = '/Applications/Verdor.app/Contents/Resources/app/dist/renderer/index.html';
    const mainWc: PermissionWebContentsLike = {
      isDestroyed: () => false,
      getURL: () => `file://${rendererIndexPath}`,
    };
    const embeddedBrowserWc: PermissionWebContentsLike = {
      isDestroyed: () => false,
      getURL: () => 'https://evil.example/page',
    };

    const defaultMock = createMockSession();
    const previewMock = createMockSession();
    const uninstall = installAppSessionPermissions({
      getMainWebContents: () => mainWc,
      devRendererUrl: null,
      rendererIndexPath,
      targetSession: defaultMock.session,
      previewSession: previewMock.session,
    });

    // 主窗口真实入口顶层帧允许 local-fonts 与 clipboard-sanitized-write
    expect(
      defaultMock.check(mainWc, 'local-fonts', 'file://', {
        requestingUrl: `file://${rendererIndexPath}#/settings`,
        isMainFrame: true,
      }),
    ).toBe(true);
    expect(
      defaultMock.request(mainWc, 'local-fonts', {
        requestingUrl: `file://${rendererIndexPath}`,
        isMainFrame: true,
      }),
    ).toBe(true);
    expect(
      defaultMock.check(mainWc, 'clipboard-sanitized-write', 'file://', {
        requestingUrl: `file://${rendererIndexPath}`,
        isMainFrame: true,
      }),
    ).toBe(true);

    // 明确拒绝主窗口内的非入口本地文件、子帧、插件 iframe 与外部网页
    expect(
      defaultMock.check(mainWc, 'local-fonts', 'file://', {
        requestingUrl: 'file:///tmp/untrusted.html',
        isMainFrame: true,
      }),
    ).toBe(false);
    expect(
      defaultMock.check(mainWc, 'local-fonts', 'file://', {
        requestingUrl: `file://${rendererIndexPath}`,
        isMainFrame: false,
      }),
    ).toBe(false);
    expect(
      defaultMock.check(mainWc, 'local-fonts', 'https://evil.example', {
        requestingUrl: 'https://evil.example/embed',
      }),
    ).toBe(false);
    expect(
      defaultMock.request(mainWc, 'local-fonts', {
        requestingUrl: 'verdor-plugin://demo-plugin/index.html',
      }),
    ).toBe(false);

    // 明确拒绝右侧独立预览分区 persist:verdor-preview 的任何 local-fonts 权限请求
    expect(
      previewMock.check(embeddedBrowserWc, 'local-fonts', 'https://evil.example', {
        requestingUrl: 'https://evil.example/page',
      }),
    ).toBe(false);
    expect(
      previewMock.request(embeddedBrowserWc, 'local-fonts', {
        requestingUrl: 'https://evil.example/page',
      }),
    ).toBe(false);

    // 明确拒绝其他敏感权限类型
    expect(defaultMock.check(mainWc, 'media', 'file://', { requestingUrl: `file://${rendererIndexPath}` })).toBe(false);
    expect(defaultMock.request(mainWc, 'geolocation', { requestingUrl: `file://${rendererIndexPath}` })).toBe(false);
    expect(defaultMock.check(mainWc, 'clipboard-read', 'file://', { requestingUrl: `file://${rendererIndexPath}` })).toBe(false);

    uninstall();
    expect(defaultMock.session.setPermissionCheckHandler).toHaveBeenLastCalledWith(null);
    expect(defaultMock.session.setPermissionRequestHandler).toHaveBeenLastCalledWith(null);
    expect(previewMock.session.setPermissionCheckHandler).toHaveBeenLastCalledWith(null);
    expect(previewMock.session.setPermissionRequestHandler).toHaveBeenLastCalledWith(null);
  });

  it('开发态仅允许匹配 devRendererUrl 同源的主窗口访问 local-fonts', () => {
    const devUrl = 'http://127.0.0.1:5173/';
    expect(
      isTrustedAppOrigin('http://127.0.0.1:5173', {
        devRendererUrl: devUrl,
        requestingUrl: 'http://127.0.0.1:5173/#/settings',
      }),
    ).toBe(true);
    expect(
      isTrustedAppOrigin('http://127.0.0.1:5174', {
        devRendererUrl: devUrl,
        requestingUrl: 'http://127.0.0.1:5174/',
      }),
    ).toBe(false);
    expect(
      isTrustedAppOrigin('https://evil.example', {
        devRendererUrl: devUrl,
        requestingUrl: 'https://evil.example/',
      }),
    ).toBe(false);
  });
});
