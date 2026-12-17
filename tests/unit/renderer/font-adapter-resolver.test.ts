import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  BUNDLED_CODE_FONT_FAMILY,
  discoverSystemFonts,
  resetFontDiscoveryCache,
  resolveFontState,
  syncDocumentFonts,
} from '@/lib/fonts';
import {
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
  setVerdorClientForTests,
} from '@/platform/runtime';
import {
  patchPreferencesInStorage,
  readPreferencesFromStorage,
} from '@/platform/web/storage';
import { useUiStore } from '@/stores/ui.store';

function installFakeDocumentRoot() {
  const styles = new Map<string, string>();
  const attrs = new Map<string, string>();
  const fakeRoot = {
    style: {
      setProperty: (key: string, value: string) => styles.set(key, value),
      getPropertyValue: (key: string) => styles.get(key) ?? '',
    },
    setAttribute: (key: string, value: string) => attrs.set(key, value),
    getAttribute: (key: string) => attrs.get(key) ?? null,
    dataset: {} as Record<string, string>,
    classList: {
      toggle: vi.fn(),
    },
  };
  vi.stubGlobal('document', { documentElement: fakeRoot });
  return { styles, attrs };
}

afterEach(() => {
  resetFontDiscoveryCache();
  resetVerdorClientForTests();
  vi.unstubAllGlobals();
  useUiStore.getState().reset();
  vi.restoreAllMocks();
});

describe('lib/fonts resolveFontState 与 syncDocumentFonts', () => {
  it('默认代码栈内置 Verdor JetBrains Mono 与 CJK/Emoji 兜底，并精确映射三档尺度', () => {
    const initial = resolveFontState(undefined);
    expect(initial.code).toContain(`"${BUNDLED_CODE_FONT_FAMILY}"`);
    expect(initial.code).toContain('"PingFang SC"');
    expect(initial.code).toContain('"Apple Color Emoji"');
    expect(initial.code.endsWith('monospace')).toBe(true);
    expect(initial.isProseCustom).toBe(false);
    expect(initial.prose).toBe(initial.ui);
    expect(initial.codeFontSizePx).toBe(12);
    expect(initial.codeLineHeightPx).toBe(20);
    expect(initial.fileTreeRowHeightPx).toBe(28);
    expect(initial.codeLigatures).toBe(true);
    expect(initial.codeRevision).toBe(0);

    const sm = resolveFontState({ codeScale: 'sm' }, initial);
    expect(sm.codeFontSizePx).toBe(11);
    expect(sm.codeLineHeightPx).toBe(18);
    expect(sm.fileTreeRowHeightPx).toBe(26);
    expect(sm.codeRevision).toBe(1);

    const lg = resolveFontState({ codeScale: 'lg' }, sm);
    expect(lg.codeFontSizePx).toBe(13);
    expect(lg.codeLineHeightPx).toBe(22);
    expect(lg.fileTreeRowHeightPx).toBe(30);
    expect(lg.codeRevision).toBe(2);

    // 仅修改 UI 或 Prose 不递增 codeRevision
    const customProse = resolveFontState(
      { codeScale: 'lg', prose: 'preset:editorial-serif' },
      lg,
    );
    expect(customProse.isProseCustom).toBe(true);
    expect(customProse.prose).toContain('"Source Han Serif SC"');
    expect(customProse.prose.endsWith('serif')).toBe(true);
    expect(customProse.codeRevision).toBe(2);

    // 切换代码连字递增 codeRevision
    const noLigatures = resolveFontState(
      { codeScale: 'lg', prose: 'preset:editorial-serif', codeLigatures: false },
      customProse,
    );
    expect(noLigatures.codeLigatures).toBe(false);
    expect(noLigatures.codeRevision).toBe(3);
  });

  it('syncDocumentFonts 原子写入全部 CSS 变量与 data-* 标记', () => {
    const { styles, attrs } = installFakeDocumentRoot();
    const defaultState = resolveFontState(undefined);
    syncDocumentFonts(defaultState);

    expect(styles.get('--font-prose')).toBe('var(--font-ui)');
    expect(styles.get('--font-code')).toContain(`"${BUNDLED_CODE_FONT_FAMILY}"`);
    expect(styles.get('--code-font-size')).toBe('12px');
    expect(styles.get('--code-line-height')).toBe('20px');
    expect(styles.get('--code-font-ligatures')).toBe('contextual common-ligatures');
    expect(styles.get('--code-font-features')).toBe('"calt" 1, "liga" 1');
    expect(attrs.get('data-prose-font-custom')).toBe('false');
    expect(attrs.get('data-code-scale')).toBe('md');
    expect(attrs.get('data-code-ligatures')).toBe('on');

    const custom = resolveFontState(
      { prose: 'system:PingFang SC', codeScale: 'sm', codeLigatures: false },
      defaultState,
    );
    syncDocumentFonts(custom);
    expect(styles.get('--font-prose')).toContain('"PingFang SC"');
    expect(styles.get('--code-font-size')).toBe('11px');
    expect(styles.get('--code-line-height')).toBe('18px');
    expect(styles.get('--code-font-ligatures')).toBe('none');
    expect(styles.get('--code-font-features')).toBe('"calt" 0, "liga" 0');
    expect(attrs.get('data-prose-font-custom')).toBe('true');
    expect(attrs.get('data-code-scale')).toBe('sm');
    expect(attrs.get('data-code-ligatures')).toBe('off');
  });
});

describe('lib/fonts discoverSystemFonts 双栖降级与缓存', () => {
  it('浏览器不支持 queryLocalFonts 时诚实返回 unsupported 而不抛错', async () => {
    vi.stubGlobal('window', {});
    const res = await discoverSystemFonts({ interactive: true });
    expect(res).toEqual({ supported: false, permissionDenied: false, fonts: [] });
  });

  it('Electron 静默枚举并去重过滤私有隐藏字体；纯 Web 拒权时返回 permissionDenied', async () => {
    setSimulatedRuntimeOverride('electron');
    const queryLocalFonts = vi.fn(async () => [
      { family: '.SF NS' },
      { family: 'Fira Code' },
      { family: 'Fira Code' },
      { family: 'PingFang SC' },
      { family: 'Bad;Injection' },
    ]);
    vi.stubGlobal('window', { queryLocalFonts });

    const electronRes = await discoverSystemFonts();
    expect(electronRes.supported).toBe(true);
    expect(electronRes.permissionDenied).toBe(false);
    expect(electronRes.fonts.map((item) => item.family)).toEqual(['Fira Code', 'PingFang SC']);
    expect(electronRes.fonts.find((item) => item.family === 'Fira Code')?.isMonospace).toBe(true);

    // 切换纯 Web 且模拟拒权
    resetFontDiscoveryCache();
    setSimulatedRuntimeOverride('web');
    const deniedErr = new Error('User denied');
    deniedErr.name = 'NotAllowedError';
    const webQuery = vi.fn(async () => {
      throw deniedErr;
    });
    vi.stubGlobal('window', { queryLocalFonts: webQuery });

    // 非交互调用不弹窗
    const passive = await discoverSystemFonts({ interactive: false });
    expect(passive).toEqual({ supported: true, permissionDenied: false, fonts: [] });
    expect(webQuery).not.toHaveBeenCalled();

    // 交互调用捕获拒权
    const interactive = await discoverSystemFonts({ interactive: true });
    expect(interactive).toEqual({ supported: true, permissionDenied: true, fonts: [] });
  });
});

describe('useUiStore 字体动作与 Web localStorage 清洗持久化', () => {
  it('更新三域字体、代码字号、连字与恢复默认同步刷新 DOM 并调用 updatePreferences', async () => {
    const { styles, attrs } = installFakeDocumentRoot();
    const updatePreferences = vi.fn(async () => ({}) as never);
    setVerdorClientForTests({ updatePreferences } as unknown as VerdorClient);

    useUiStore.getState().setFontPreference('prose', 'preset:editorial-serif');
    expect(useUiStore.getState().resolvedFonts.isProseCustom).toBe(true);
    expect(attrs.get('data-prose-font-custom')).toBe('true');

    useUiStore.getState().setUiFontSizePx(15);
    expect(styles.get('--ui-font-size')).toBe('15px');
    expect(styles.get('--ui-font-delta')).toBe('2px');
    expect(attrs.get('data-ui-scale')).toBe('lg');
    expect(attrs.get('data-ui-font-size')).toBe('15');

    useUiStore.getState().setProseFontSizePx(18);
    expect(styles.get('--prose-font-size')).toBe('18px');
    expect(attrs.get('data-prose-font-size')).toBe('18');
    expect(useUiStore.getState().markdownScale).toBe('lg');

    useUiStore.getState().setCodeFontSizePx(15);
    expect(styles.get('--code-font-size')).toBe('15px');
    expect(styles.get('--code-line-height')).toBe('25px');

    useUiStore.getState().setCodeFontScale('lg');
    expect(styles.get('--code-font-size')).toBe('13px');
    expect(useUiStore.getState().resolvedFonts.fileTreeRowHeightPx).toBe(30);

    useUiStore.getState().setCodeLigatures(false);
    expect(attrs.get('data-code-ligatures')).toBe('off');

    useUiStore.getState().resetFontPreferences();
    expect(useUiStore.getState().fontPreferences).toEqual({
      ui: 'default',
      prose: 'inherit-ui',
      code: 'default',
      uiFontSizePx: 13,
      proseFontSizePx: 15,
      codeFontSizePx: 12,
      codeScale: 'md',
      codeLigatures: true,
    });
    expect(styles.get('--ui-font-delta')).toBe('0px');
    expect(attrs.get('data-ui-scale')).toBe('md');
    expect(attrs.get('data-prose-font-custom')).toBe('false');
    expect(updatePreferences).toHaveBeenCalledTimes(7);
  });

  it('纯 Web localStorage 读写自动过滤非法字体注入值', () => {
    const bag = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => bag.get(k) ?? null,
        setItem: (k: string, v: string) => {
          bag.set(k, v);
        },
      },
    });

    const patched = patchPreferencesInStorage({
      fonts: {
        ui: 'system:Inter;color:red' as never,
        prose: 'system:PingFang SC',
        code: 'preset:apple-mono',
        codeScale: 'sm',
        codeLigatures: false,
      },
    });
    expect(patched.fonts).toEqual({
      prose: 'system:PingFang SC',
      code: 'preset:apple-mono',
      codeScale: 'sm',
      codeLigatures: false,
    });

    const loaded = readPreferencesFromStorage();
    expect(loaded.fonts).toEqual(patched.fonts);

    // 局部更新 codeScale 保留既有 prose 与 code 兄弟字段
    const partial = patchPreferencesInStorage({
      fonts: { codeScale: 'lg' },
    });
    expect(partial.fonts).toEqual({
      prose: 'system:PingFang SC',
      code: 'preset:apple-mono',
      codeScale: 'lg',
      codeLigatures: false,
    });
  });
});
