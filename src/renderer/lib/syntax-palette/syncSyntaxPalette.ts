/**
 * `[Renderer]` 将 OKLCH 动态推导的 `--syn-*` 语法色盘同步写入 `document.documentElement`（`:root`）。
 *
 * @remarks
 * 由 `syncDocumentThemeAndMotion()` 在每次主题或配色切换时同步调用（零 `MutationObserver`），
 * 供 `<UnifiedCodeEditor />`、`<CodeSourcePreview />`、`<CodeBlock />`、`<DiffViewer />` 与 18 家族 CSS 渲染器 0ms 实时共享。
 * 主色为无彩色的配色（如琴漆朱批的浓墨 / 月白）通过 `--syntax-anchor-primary` 提供彩色锚点，缺省时回落 `--primary`。
 */

import {
  deriveSyntaxPalette,
  type DerivedSyntaxPalette,
  type ThemeAnchorColors,
} from './deriveSyntaxPalette';

// ==============================
// 导出 DOM 语法色盘同步与读取辅助
// ==============================

/** 从指定根节点计算样式读取当前活跃主题的 8 个语义锚点并同步写入 `--syn-*` 变量。 */
export function syncSyntaxPalette(
  mode: 'light' | 'dark',
  root?: HTMLElement | null,
): DerivedSyntaxPalette {
  const target =
    root ?? (typeof document !== 'undefined' ? document.documentElement : null);
  const anchors = readThemeAnchorsFromRoot(mode, target);
  const palette = deriveSyntaxPalette(anchors);

  if (target?.style) {
    for (const [key, value] of Object.entries(palette.cssVariables)) {
      target.style.setProperty(key, value);
    }
  }
  return palette;
}

// ==============================
// 私有样式表锚点提取辅助
// ==============================

function readThemeAnchorsFromRoot(
  mode: 'light' | 'dark',
  root: HTMLElement | null,
): ThemeAnchorColors {
  if (!root || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return buildDefaultAnchors(mode);
  }
  const styles = window.getComputedStyle(root);
  const readVar = (name: string): string => styles.getPropertyValue(name).trim();
  const defaults = buildDefaultAnchors(mode);

  return {
    mode,
    background: readVar('--background') || defaults.background,
    foreground: readVar('--foreground') || defaults.foreground,
    muted: readVar('--muted') || defaults.muted,
    mutedForeground: readVar('--muted-foreground') || defaults.mutedForeground,
    primary: readVar('--syntax-anchor-primary') || readVar('--primary') || defaults.primary,
    lapis: readVar('--verdor-lapis') || defaults.lapis,
    amber: readVar('--verdor-amber') || defaults.amber,
    plum: readVar('--verdor-plum') || defaults.plum,
    destructive: readVar('--destructive') || defaults.destructive,
  };
}

function buildDefaultAnchors(mode: 'light' | 'dark'): ThemeAnchorColors {
  if (mode === 'light') {
    return {
      mode: 'light',
      background: 'oklch(0.97 0.005 95)',
      foreground: 'oklch(0.23 0.008 270)',
      muted: 'oklch(0.93 0.008 95)',
      mutedForeground: 'oklch(0.49 0.008 270)',
      primary: 'oklch(0.40 0.065 255)',
      lapis: 'oklch(0.48 0.085 75)',
      amber: 'oklch(0.48 0.115 45)',
      plum: 'oklch(0.45 0.072 315)',
      destructive: 'oklch(0.50 0.14 25)',
    };
  }
  return {
    mode: 'dark',
    background: 'oklch(0.19 0.012 265)',
    foreground: 'oklch(0.93 0.004 265)',
    muted: 'oklch(0.25 0.012 265)',
    mutedForeground: 'oklch(0.67 0.014 265)',
    primary: 'oklch(0.77 0.06 260)',
    lapis: 'oklch(0.77 0.09 80)',
    amber: 'oklch(0.72 0.11 50)',
    plum: 'oklch(0.75 0.08 315)',
    destructive: 'oklch(0.66 0.15 23)',
  };
}
