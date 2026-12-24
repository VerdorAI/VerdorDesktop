import { describe, expect, it } from 'vitest';
import {
  contrastRatio,
  deriveSyntaxPalette,
  parseCssColor,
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
