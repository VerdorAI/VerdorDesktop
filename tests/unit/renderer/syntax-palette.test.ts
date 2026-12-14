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
      name: 'Biyori Bamboo Light (日和竹影)',
      anchors: {
        mode: 'light',
        background: '#faf9f5',
        foreground: '#1e1d1a',
        muted: '#eceae2',
        mutedForeground: '#6b6962',
        primary: '#1e4d3b',
        lapis: '#1d3c6e',
        amber: '#a96e1a',
        plum: '#6f4c7a',
        destructive: '#b84444',
      },
      enforceAA: true,
    },
    {
      name: 'Ink Bamboo Dark (墨竹夜露)',
      anchors: {
        mode: 'dark',
        background: '#141518',
        foreground: '#ecece9',
        muted: '#22252b',
        mutedForeground: '#93969e',
        primary: '#4a9976',
        lapis: '#5b84c4',
        amber: '#d49b3e',
        plum: '#b48bc2',
        destructive: '#d46262',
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
