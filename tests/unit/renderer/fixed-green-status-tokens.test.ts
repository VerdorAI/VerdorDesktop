import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// ==============================
// 私有 CSS 令牌读取与色彩辅助
// ==============================

const THEME_DIR = resolve(process.cwd(), 'src/renderer/styles/themes');

/** 琴漆朱批是全部语义令牌的基底；月下竹影仅作覆盖层。 */
const BASE_THEMES = {
  light: {
    file: 'qinqi-seal-light.css',
    surfaces: ['#f7f6f3', '#fdfdfb', '#ffffff', '#ebeae5', '#e4e2dc', '#efeeea', '#f6f5f1', '#fcfbf9', '#eae8e2', '#e3e1da', '#eeede8'],
  },
  dark: {
    file: 'qinqi-seal-dark.css',
    surfaces: ['#141413', '#1b1b19', '#1f1f1d', '#242422', '#2a2a27', '#0e0e0d', '#121419', '#181a20', '#1c1e25', '#20232a', '#262931', '#0d0e12'],
  },
} as const;
const OVERRIDE_THEMES = ['moon-grove-light.css', 'moon-grove-dark.css'] as const;

type Rgb = readonly [number, number, number];

function readTheme(file: string): string {
  return readFileSync(resolve(THEME_DIR, file), 'utf8');
}

function readToken(css: string, name: string): string {
  const match = new RegExp(`--${name}:\\s*([^;]+);`).exec(css);
  if (!match) throw new Error(`missing --${name}`);
  return match[1].trim();
}

function parseHex(hex: string): Rgb {
  const value = hex.replace('#', '');
  return [0, 2, 4].map((i) => Number.parseInt(value.slice(i, i + 2), 16)) as unknown as Rgb;
}

/** 把 `rgba(r, g, b, a)` 叠加到不透明底色上，得到实际呈现的底色。 */
function compositeRgba(rgba: string, base: Rgb): Rgb {
  const [r, g, b, a] = rgba.match(/[\d.]+/g)!.map(Number);
  return [r, g, b].map((c, i) => c * a + base[i] * (1 - a)) as unknown as Rgb;
}

function luminance(rgb: Rgb): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** HSL 色相（0–360°）。 */
function hue([r, g, b]: Rgb): number {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

// ==============================
// 「完成 / 新增 = 绿」固定色回归
// ==============================

/** 不随配色切换的固定绿色令牌：Diff 新增与已完成待查看。 */
const FIXED_GREEN_TOKENS = ['diff-add-fg', 'verdor-done'] as const;

describe('Diff 新增与已完成待查看遵循「绿」约定，不随配色切换', () => {
  it.each(Object.entries(BASE_THEMES))('%s 基底：固定绿色令牌均为绿色，且在两套配色的全部表面上满足 AA', (_, theme) => {
    const css = readTheme(theme.file);
    for (const token of FIXED_GREEN_TOKENS) {
      const fg = parseHex(readToken(css, token));
      const h = hue(fg);
      expect(h).toBeGreaterThanOrEqual(100);
      expect(h).toBeLessThanOrEqual(160);
      for (const surface of theme.surfaces) {
        expect(contrast(fg, parseHex(surface))).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it.each(Object.entries(BASE_THEMES))('%s 基底：Diff 新增文字在新增淡染底上仍满足 AA', (_, theme) => {
    const css = readTheme(theme.file);
    const fg = parseHex(readToken(css, 'diff-add-fg'));
    const tint = readToken(css, 'diff-add-bg');

    expect(hue(compositeRgba(tint, [0, 0, 0]))).toBeCloseTo(hue(fg), -1);
    for (const surface of theme.surfaces) {
      expect(contrast(fg, compositeRgba(tint, parseHex(surface)))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(OVERRIDE_THEMES)('%s：月下竹影不得覆盖固定绿色令牌，直接继承琴漆朱批基底', (file) => {
    const css = readTheme(file);
    expect(css).not.toMatch(/--diff-add-(fg|bg)\s*:/);
    expect(css).not.toMatch(/--verdor-done\s*:/);
  });

  it('翻页计数器与时间线 / 检查点的 +N 统一消费 --diff-add-fg，不再借用主色', () => {
    const sources = [
      'src/renderer/components/ui/diff-flip-counter.tsx',
      'src/renderer/features/chat-timeline/MessageTurnParts.tsx',
      'src/renderer/features/workspace-inspector/CheckpointsTab.tsx',
    ].map((path) => readFileSync(resolve(process.cwd(), path), 'utf8'));

    expect(sources[0]).toContain('colorClassName="text-diff-add-fg"');
    expect(sources[0]).not.toContain('colorClassName="text-primary"');
    for (const source of sources.slice(1)) {
      expect(source).not.toContain('text-emerald');
      expect(source).toMatch(/text-diff-add-fg">\+\{/);
    }
  });

  it('已完成待查看的书脊、圆点、图例与工作区节点统一消费 --verdor-done，不再借用副色', () => {
    const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

    expect(read('src/renderer/features/sidebar/SidebarSessionRow.tsx')).toMatch(/indicator === 'unread'\s*\?\s*'done'/);
    expect(read('src/renderer/features/sidebar/projectTreeHelpers.ts')).toMatch(
      /unread: \{\s*className: '[^']*bg-\[var\(--verdor-done\)\]',\s*spineClassName: 'bg-\[var\(--verdor-done\)\]'/,
    );
    expect(read('src/renderer/features/sidebar/SessionDetailHoverCard.tsx')).toMatch(/unread: \{\s*tone: 'done'/);
    expect(read('src/renderer/features/projects/WorkspaceOverviewView.tsx')).toContain("visualStatus === 'unread' && 'text-done'");
    for (const path of [
      'src/renderer/features/projects/WorkspaceSidebarPanel.tsx',
      'src/renderer/features/projects/WorkspaceRelationBoard.tsx',
      'src/renderer/features/projects/WorkspaceOverviewView.tsx',
    ]) {
      expect(read(path)).not.toMatch(/unread'\)?\s*(return|\?)\s*'(lapis|var\(--verdor-lapis\))'/);
    }
  });
});
