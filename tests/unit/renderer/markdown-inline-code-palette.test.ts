import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// ==============================
// 私有 CSS 令牌读取与 WCAG 对比度辅助
// ==============================

const THEME_DIR = resolve(process.cwd(), 'src/renderer/styles/themes');
const THEME_FILES = [
  'moon-grove-light.css',
  'moon-grove-dark.css',
  'qinqi-seal-light.css',
  'qinqi-seal-dark.css',
] as const;

type Rgb = readonly [number, number, number];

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

// ==============================
// 行内代码配色回归
// ==============================

describe('行内代码（反引号）在双配色明暗主题下保持可辨识', () => {
  it.each(THEME_FILES)('%s：行内代码文字在画布与卡片淡染底上满足 AA，且与正文拉开色差', (file) => {
    const css = readFileSync(resolve(THEME_DIR, file), 'utf8');
    const fg = parseHex(readToken(css, 'md-inline-code-fg'));
    const tint = readToken(css, 'md-inline-code-bg');
    const body = parseHex(readToken(css, 'foreground'));

    for (const surface of ['background', 'card']) {
      const shown = compositeRgba(tint, parseHex(readToken(css, surface)));
      expect(contrast(fg, shown)).toBeGreaterThanOrEqual(4.5);
    }
    // 与正文颜色不能过于接近（旧实现复用 --primary，琴漆朱批下与正文完全同色）
    const hueGap = Math.max(...fg.map((c, i) => Math.abs(c - body[i])));
    expect(hueGap).toBeGreaterThanOrEqual(40);
  });

  it('Markdown 正文、Markdown 编辑器与输入框统一消费行内代码令牌，不再复用主色', () => {
    const markdownCss = readFileSync(resolve(process.cwd(), 'src/renderer/styles/markdown.css'), 'utf8');
    const composerCss = readFileSync(
      resolve(process.cwd(), 'src/renderer/features/composer/composer-editor.css'),
      'utf8',
    );
    const inlineRule = /:not\(pre\) > code:not\(\[class\*="language-"\]\) \{([^}]+)\}/.exec(markdownCss)?.[1] ?? '';
    const editorRule = /\.verdor-md-edit-tok-code \{([^}]+)\}/.exec(markdownCss)?.[1] ?? '';
    const composerRule = /::highlight\(composer-md-code\) \{([^}]+)\}/.exec(composerCss)?.[1] ?? '';

    for (const rule of [inlineRule, editorRule, composerRule]) {
      expect(rule).toContain('var(--md-inline-code-fg)');
      expect(rule).toContain('var(--md-inline-code-bg)');
      expect(rule).not.toContain('var(--primary)');
    }
  });
});
