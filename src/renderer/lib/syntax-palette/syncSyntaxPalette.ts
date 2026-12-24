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

/** 从指定根节点计算样式读取当前活跃主题的语义锚点并同步写入 `--syn-*` 变量。 */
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
    uiPrimary: readVar('--primary') || defaults.uiPrimary,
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
      background: 'oklch(0.973 0.004 85)',
      foreground: 'oklch(0.22 0.005 75)',
      muted: 'oklch(0.935 0.006 90)',
      mutedForeground: 'oklch(0.48 0.008 80)',
      primary: 'oklch(0.48 0.09 258)',
      uiPrimary: 'oklch(0.48 0.09 258)',
      lapis: 'oklch(0.48 0.13 35)',
      amber: 'oklch(0.50 0.10 75)',
      plum: 'oklch(0.45 0.072 315)',
      destructive: 'oklch(0.50 0.14 25)',
    };
  }
  return {
    mode: 'dark',
    background: 'oklch(0.19 0.002 100)',
    foreground: 'oklch(0.93 0.006 85)',
    muted: 'oklch(0.25 0.003 100)',
    mutedForeground: 'oklch(0.67 0.008 85)',
    primary: 'oklch(0.72 0.07 258)',
    uiPrimary: 'oklch(0.72 0.07 258)',
    lapis: 'oklch(0.70 0.12 40)',
    amber: 'oklch(0.75 0.12 75)',
    plum: 'oklch(0.75 0.08 315)',
    destructive: 'oklch(0.66 0.15 23)',
  };
}
