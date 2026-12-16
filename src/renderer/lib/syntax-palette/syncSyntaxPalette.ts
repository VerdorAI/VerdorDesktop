/**
 * `[Renderer]` 将 OKLCH 动态推导的 `--syn-*` 语法色盘同步写入 `document.documentElement`（`:root`）。
 *
 * @remarks
 * 由 `syncDocumentThemeAndMotion()` 在每次主题切换时同步调用（零 `MutationObserver`），
 * 供 `<UnifiedCodeEditor />`、`<CodeSourcePreview />`、`<CodeBlock />`、`<DiffViewer />` 与 18 家族 CSS 渲染器 0ms 实时共享。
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
    primary: readVar('--primary') || defaults.primary,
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
      background: 'oklch(0.982 0.006 95)',
      foreground: 'oklch(0.23 0.006 85)',
      muted: 'oklch(0.935 0.01 92)',
      mutedForeground: 'oklch(0.52 0.012 88)',
      primary: 'oklch(0.39 0.068 162)',
      lapis: 'oklch(0.36 0.088 258)',
      amber: 'oklch(0.57 0.115 72)',
      plum: 'oklch(0.45 0.072 325)',
      destructive: 'oklch(0.52 0.135 24)',
    };
  }
  return {
    mode: 'dark',
    background: 'oklch(0.195 0.006 260)',
    foreground: 'oklch(0.94 0.005 95)',
    muted: 'oklch(0.26 0.01 260)',
    mutedForeground: 'oklch(0.67 0.014 265)',
    primary: 'oklch(0.63 0.095 162)',
    lapis: 'oklch(0.62 0.105 256)',
    amber: 'oklch(0.73 0.118 76)',
    plum: 'oklch(0.69 0.085 322)',
    destructive: 'oklch(0.62 0.145 24)',
  };
}
