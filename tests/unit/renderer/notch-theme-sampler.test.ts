import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  sanitizeNotchThemeColors,
  type NotchThemeColors,
} from '../../../src/shared/types/notifications';
import { sampleNotchThemeColors } from '../../../src/renderer/lib/notchThemeSampler';
import {
  contrastRatio,
  parseCssColor,
  type RgbColor,
} from '../../../src/renderer/lib/syntax-palette';

const BLACK: RgbColor = { r: 0, g: 0, b: 0 };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sanitizeNotchThemeColors · 严格 #rrggbb 白名单校验', () => {
  const valid: NotchThemeColors = {
    primary: '#F29CB8',
    primaryForeground: '#1A1014',
    amber: '#E5B454',
    destructive: '#E46C6C',
    destructiveForeground: '#F0A3A3',
    done: '#56C46B',
    foreground: '#F0ECEE',
    mutedForeground: '#9E9398',
    surfaceTint: '#F29CB8',
  };

  it('合法 9 项十六进制色归一化为小写', () => {
    const out = sanitizeNotchThemeColors(valid);
    expect(out).toEqual({
      primary: '#f29cb8',
      primaryForeground: '#1a1014',
      amber: '#e5b454',
      destructive: '#e46c6c',
      destructiveForeground: '#f0a3a3',
      done: '#56c46b',
      foreground: '#f0ecee',
      mutedForeground: '#9e9398',
      surfaceTint: '#f29cb8',
    });
  });

  it('拒绝非法颜色语法、短写 Hex 或缺失字段', () => {
    expect(sanitizeNotchThemeColors(null)).toBeNull();
    expect(sanitizeNotchThemeColors({ ...valid, primary: 'rgb(1,2,3)' })).toBeNull();
    expect(sanitizeNotchThemeColors({ ...valid, primary: '#fff' })).toBeNull();
    expect(sanitizeNotchThemeColors({ ...valid, primary: '#123456; evil' })).toBeNull();
    const { done: _dropped, ...missing } = valid;
    expect(sanitizeNotchThemeColors(missing)).toBeNull();
  });
});

describe('sampleNotchThemeColors · 内置双配色与未来插件主题动态采样', () => {
  it('无 DOM 环境下按内置配色返回标准暗底基准色板', () => {
    const qinqi = sampleNotchThemeColors({ resolvedTheme: 'light', colorPalette: 'qinqi' });
    const moon = sampleNotchThemeColors({ resolvedTheme: 'dark', colorPalette: 'moon' });
    expect(qinqi.primary).toBe('#d4cfc4');
    expect(qinqi.done).toBe('#56c46b');
    expect(moon.primary).toBe('#a3b8da');
    expect(moon.amber).toBe('#e3905f');
  });

  it('兼容未来插件主题：自动采纳自定义主色，对黑底偏暗色自动 OKLCH 提亮并保证按钮高对比度', () => {
    const cssVars: Record<string, string> = {
      '--primary': '#3c1a6e', // 插件定义的偏暗靛紫色（在黑底对比度不足，应自动提亮）
      '--primary-foreground': '#221133', // 故意给个极暗文字，应被对比度守卫自动修正
      '--verdor-amber': '#e5b454',
      '--destructive': '#c94a5a',
      '--diff-del-fg': '#f2a2ac',
      '--verdor-done': '#56c46b',
      '--foreground': '#efeaf5',
      '--muted-foreground': '#9c92ad',
    };

    const fakeRoot = {
      style: {
        getPropertyValue: (name: string) => cssVars[name] ?? '',
      },
    } as unknown as HTMLElement;

    vi.stubGlobal('window', {
      getComputedStyle: () => ({
        getPropertyValue: (name: string) => cssVars[name] ?? '',
      }),
    });

    const sampled = sampleNotchThemeColors({
      resolvedTheme: 'dark',
      colorPalette: 'qinqi',
      root: fakeRoot,
    });

    // 1. 偏暗的插件紫被自动提亮，在纯黑灵动岛底上满足 >= 4.8:1
    expect(sampled.primary).not.toBe('#3c1a6e');
    const primaryRgb = parseCssColor(sampled.primary)!;
    expect(contrastRatio(primaryRgb, BLACK)).toBeGreaterThanOrEqual(4.8);

    // 2. 主按钮文字与主按钮底色满足 >= 4.5:1
    const btnFgRgb = parseCssColor(sampled.primaryForeground)!;
    expect(contrastRatio(btnFgRgb, primaryRgb)).toBeGreaterThanOrEqual(4.5);

    // 3. 高彩度插件主色作为壳体微染基色
    expect(sampled.surfaceTint).toBe(sampled.primary);

    // 4. 完成态固定绿色保留
    expect(sampled.done).toBe('#56c46b');
  });
});
