import { describe, expect, it } from 'vitest';
import {
  contrastRatio,
  deriveSyntaxPalette,
  hueDistance,
  mixOklab,
  parseCssColor,
  srgbToOklch,
  type ThemeAnchorColors,
} from '@/lib/syntax-palette';

const HEX_RE = /^#[0-9a-f]{6}$/;

describe('syntax-palette · OKLCH 动态算色与 WCAG AA 对比度校准', () => {
  it.each<{
    name: string;
    anchors: ThemeAnchorColors;
    enforceAA: boolean;
  }>([
    {
      name: 'Moonlit Grove Light (月下竹影 · 月白)',
      anchors: {
        mode: 'light',
        background: '#f6f5f1',
        foreground: '#1d1e22',
        muted: '#eae8e2',
        mutedForeground: '#5d5e64',
        primary: '#2d4a6b',
        lapis: '#7f5a20',
        amber: '#944a22',
        plum: '#6a4f7c',
        destructive: '#ae3a3a',
      },
      enforceAA: true,
    },
    {
      name: 'Moonlit Grove Dark (月下竹影 · 夜黛)',
      anchors: {
        mode: 'dark',
        background: '#121419',
        foreground: '#e6e7ea',
        muted: '#1e2128',
        mutedForeground: '#8f939c',
        primary: '#a3b8da',
        lapis: '#d4af6e',
        amber: '#e3905f',
        plum: '#c4a3d6',
        destructive: '#e46c6c',
      },
      enforceAA: true,
    },
    {
      name: 'Lacquer & Seal Light (琴漆朱批 · 素笺，语法锚点取黛)',
      anchors: {
        mode: 'light',
        background: '#f7f6f3',
        foreground: '#1c1b19',
        muted: '#ebeae5',
        mutedForeground: '#5f5d58',
        primary: '#3c6194',
        uiPrimary: '#23211e',
        lapis: '#a43e28',
        amber: '#855712',
        plum: '#6a4f7c',
        destructive: '#a3303f',
      },
      enforceAA: true,
    },
    {
      name: 'Lacquer & Seal Dark (琴漆朱批 · 漆夜，语法锚点取黛)',
      anchors: {
        mode: 'dark',
        background: '#141413',
        foreground: '#eae8e3',
        muted: '#222220',
        mutedForeground: '#97948d',
        primary: '#86a6d6',
        uiPrimary: '#d4cfc4',
        lapis: '#e58266',
        amber: '#d9a24d',
        plum: '#c4a3d6',
        destructive: '#e26a7a',
      },
      enforceAA: true,
    },
    {
      name: 'Single-accent minimalist light theme (自动色轮衍生)',
      anchors: {
        mode: 'light',
        background: '#ffffff',
        foreground: '#18181b',
        muted: '#f4f4f5',
        mutedForeground: '#71717a',
        primary: '#2563eb',
      },
      enforceAA: true,
    },
    {
      name: 'Low-contrast oversaturated neon inputs on light canvas',
      anchors: {
        mode: 'light',
        background: '#fdfdf8',
        foreground: '#222222',
        muted: '#f0f0e8',
        mutedForeground: '#d0d0c0',
        primary: '#ffff00',
        lapis: '#00ffff',
        amber: '#ffee66',
        plum: '#ff88ff',
        destructive: '#ff9999',
      },
      enforceAA: true,
    },
    {
      name: 'Extreme dark obsidian canvas (#050507)',
      anchors: {
        mode: 'dark',
        background: '#050507',
        foreground: '#f5f5f5',
        muted: '#111116',
        mutedForeground: '#444450',
        primary: '#1b3d2f',
        lapis: '#142442',
        amber: '#50340a',
        plum: '#3a2244',
        destructive: '#591a1a',
      },
      enforceAA: true,
    },
    {
      name: 'Pathological mid-gray background (#777777) degrades without NaN',
      anchors: {
        mode: 'dark',
        background: '#777777',
        foreground: '#888888',
        muted: '#707070',
        mutedForeground: '#757575',
        primary: '#778877',
      },
      enforceAA: false,
    },
  ])('$name', ({ anchors, enforceAA }) => {
    const palette = deriveSyntaxPalette(anchors);
    const bgRgb = parseCssColor(palette.hexTokens.bg)!;
    expect(bgRgb).not.toBeNull();

    // 所有 hexTokens 均为合法 6 位 hex 且绝无 NaN
    for (const [key, hex] of Object.entries(palette.hexTokens)) {
      expect(hex, `${key} should be valid #rrggbb`).toMatch(HEX_RE);
      expect(hex).not.toContain('NaN');
    }

    // 至少输出 22+ 维 --syn-* CSS 变量
    expect(Object.keys(palette.cssVariables).length).toBeGreaterThanOrEqual(22);

    if (enforceAA) {
      const textKeys: Array<keyof typeof palette.hexTokens> = [
        'fg',
        'keyword',
        'control',
        'string',
        'stringSpecial',
        'number',
        'function',
        'type',
        'property',
        'variable',
        'variableSpecial',
        'decorator',
        'tag',
        'operator',
        'invalid',
      ];
      for (const k of textKeys) {
        const ratio = contrastRatio(parseCssColor(palette.hexTokens[k])!, bgRgb);
        expect(ratio, `${k} (${palette.hexTokens[k]}) contrast >= 4.5`).toBeGreaterThanOrEqual(4.5);
      }

      const mutedKeys: Array<keyof typeof palette.hexTokens> = [
        'comment',
        'punctuation',
        'gutterFg',
        'bracket1',
        'bracket2',
        'bracket3',
        'bracket4',
      ];
      for (const k of mutedKeys) {
        const ratio = contrastRatio(parseCssColor(palette.hexTokens[k])!, bgRgb);
        expect(ratio, `${k} (${palette.hexTokens[k]}) contrast >= 3.0`).toBeGreaterThanOrEqual(3.0);
      }
    }
  });
});

// ==============================
// 内置双配色的色相角色位、气质与 OKLab 中性混合回归
// ==============================

const BUILTIN_ANCHORS: Readonly<Record<string, ThemeAnchorColors>> = {
  qinqiLight: {
    mode: 'light',
    background: '#f7f6f3',
    foreground: '#1c1b19',
    muted: '#ebeae5',
    mutedForeground: '#5f5d58',
    primary: '#3c6194',
    uiPrimary: '#23211e',
    lapis: '#a43e28',
    amber: '#855712',
    plum: '#6a4f7c',
    destructive: '#a3303f',
  },
  qinqiDark: {
    mode: 'dark',
    background: '#141413',
    foreground: '#eae8e3',
    muted: '#222220',
    mutedForeground: '#97948d',
    primary: '#86a6d6',
    uiPrimary: '#d4cfc4',
    lapis: '#e58266',
    amber: '#d9a24d',
    plum: '#c4a3d6',
    destructive: '#e26a7a',
  },
  moonLight: {
    mode: 'light',
    background: '#f6f5f1',
    foreground: '#1d1e22',
    muted: '#eae8e2',
    mutedForeground: '#5d5e64',
    primary: '#2d4a6b',
    lapis: '#7f5a20',
    amber: '#944a22',
    plum: '#6a4f7c',
    destructive: '#ae3a3a',
  },
  moonDark: {
    mode: 'dark',
    background: '#121419',
    foreground: '#e6e7ea',
    muted: '#1e2128',
    mutedForeground: '#8f939c',
    primary: '#a3b8da',
    lapis: '#d4af6e',
    amber: '#e3905f',
    plum: '#c4a3d6',
    destructive: '#e46c6c',
  },
};

const hueOf = (hex: string): number => srgbToOklch(parseCssColor(hex)!).h;
const chromaOf = (hex: string): number => srgbToOklch(parseCssColor(hex)!).c;

describe('syntax-palette · 色相角色位与主题气质', () => {
  const ACCENT_ROLES = ['keyword', 'string', 'function', 'type', 'number', 'control'] as const;

  it.each(Object.entries(BUILTIN_ANCHORS))('%s：主彩色角色避开绿青带且两两拉开色相', (_name, anchors) => {
    const { hexTokens } = deriveSyntaxPalette(anchors);
    const hues = ACCENT_ROLES.map((role) => ({ role, hue: hueOf(hexTokens[role]) }));

    for (const { role, hue } of hues) {
      expect(hue > 110 && hue < 190, `${role} (${hexTokens[role]}) H=${hue.toFixed(0)} 落入绿青带`).toBe(false);
    }
    for (let i = 0; i < hues.length; i += 1) {
      for (let j = i + 1; j < hues.length; j += 1) {
        const gap = hueDistance(hues[i]!.hue, hues[j]!.hue);
        expect(gap, `${hues[i]!.role} ↔ ${hues[j]!.role} 色相差`).toBeGreaterThanOrEqual(25);
      }
    }
  });

  it('角色吸附主题锚点：琴漆朱批数字取朱批、月下竹影字符串取竹黄', () => {
    const qinqi = deriveSyntaxPalette(BUILTIN_ANCHORS.qinqiLight!);
    const moon = deriveSyntaxPalette(BUILTIN_ANCHORS.moonDark!);

    expect(hueDistance(hueOf(qinqi.hexTokens.number), hueOf('#a43e28'))).toBeLessThanOrEqual(8);
    expect(hueDistance(hueOf(moon.hexTokens.string), hueOf('#d4af6e'))).toBeLessThanOrEqual(8);
  });

  it('主色无彩的琴漆朱批走墨本克制：属性色与关键字彩度均低于主色有彩的月下竹影', () => {
    const qinqi = deriveSyntaxPalette(BUILTIN_ANCHORS.qinqiDark!);
    const moon = deriveSyntaxPalette({ ...BUILTIN_ANCHORS.qinqiDark!, uiPrimary: '#86a6d6' });

    expect(chromaOf(qinqi.hexTokens.property)).toBeLessThan(chromaOf(moon.hexTokens.property));
    expect(chromaOf(qinqi.hexTokens.keyword)).toBeLessThan(chromaOf(moon.hexTokens.keyword));
  });

  it('选区底色跟随关键字色相，不再借用副强调色', () => {
    const { hexTokens, cssVariables } = deriveSyntaxPalette(BUILTIN_ANCHORS.qinqiLight!);
    expect(cssVariables['--syn-selection']).toContain(hexTokens.keyword);
  });
});

describe('oklch · mixOklab 中性混合', () => {
  it('冷灰混竹黄只淡染为暖灰，不沿色相弧绕出粉紫', () => {
    const coolGray = { l: 0.6, c: 0.008, h: 270 };
    const bambooGold = { l: 0.78, c: 0.1, h: 80 };
    const mixed = mixOklab(coolGray, bambooGold, 0.5);

    expect(hueDistance(mixed.h, 80)).toBeLessThanOrEqual(10);
    expect(mixed.l).toBeCloseTo(0.69, 5);
  });

  it('黛蓝混竹黄趋向无彩而非途经青绿', () => {
    const indigo = { l: 0.45, c: 0.07, h: 255 };
    const bambooGold = { l: 0.5, c: 0.09, h: 80 };
    const mixed = mixOklab(indigo, bambooGold, 0.45);

    expect(mixed.c).toBeLessThan(0.03);
  });
});
