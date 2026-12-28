/**
 * `[Renderer]` 面向 macOS 原生灵动岛的动态主题色板采样器（兼容内置双配色与未来任意插件主题）。
 *
 * @remarks
 * 物理刘海硬件区域恒为纯黑 `#000000`，因此灵动岛内部始终需要暗底可读的高对比度语义色：
 * 1. 当界面处于暗色主题时，直接从 `document.documentElement` 计算样式读取全部语义变量；
 * 2. 当界面处于浅色主题时，挂载一次性离屏暗色探针节点（`.dark.theme-preview-dark[data-palette-preview]`）
 *    读取当前主题的暗色分支；若插件通过 `document.documentElement.style` 直接覆写内联 CSS 变量，则优先采纳内联值；
 * 3. 对所有采样色经 OKLCH 对比度校准（`clampContrastToHex`），确保即便未来某个第三方插件主题仅定义了浅色值或偏暗主色，
 *    在纯黑灵动岛上依然满足 WCAG AA 可读性与按钮高对比度，零硬编码、零重编 Swift 二进制。
 */

import {
  BUILTIN_NOTCH_THEME_COLORS,
  type NotchThemeColors,
} from '@shared/types/notifications';
import type { ColorPalette } from '@shared/types/preferences';
import {
  clampContrastToHex,
  contrastRatio,
  parseCssColor,
  srgbToHex,
  srgbToOklch,
  type RgbColor,
} from './syntax-palette';

// ==============================
// 导出常量与动态色板采样函数
// ==============================

/** 未来插件主题管理器更新主题样式后可派发的全局通知事件名，驱动灵动岛即时重新采样。 */
export const VERDOR_THEME_CHANGED_EVENT = 'verdor:theme-changed';

const BLACK_RGB: RgbColor = { r: 0, g: 0, b: 0 };
const DARK_INK_RGB: RgbColor = { r: 16 / 255, g: 16 / 255, b: 15 / 255 };
const LIGHT_INK_RGB: RgbColor = { r: 245 / 255, g: 244 / 255, b: 240 / 255 };

/** `[Renderer]` {@link sampleNotchThemeColors} 动态色板采样入参（`design/0073`）。 */
export interface SampleNotchThemeColorsOptions {
  readonly resolvedTheme: 'light' | 'dark';
  readonly colorPalette: ColorPalette;
  readonly root?: HTMLElement | null;
}

/**
 * 从当前 DOM 计算样式动态采样 9 项灵动岛暗底语义色（全部归一化为标准 `#rrggbb`）。
 *
 * @remarks
 * 在无 DOM 的 Node / SSR 环境中安全回退至对应内置配色的暗底基准色板。
 */
export function sampleNotchThemeColors(
  options: SampleNotchThemeColorsOptions,
): NotchThemeColors {
  const fallback =
    options.colorPalette === 'moon'
      ? BUILTIN_NOTCH_THEME_COLORS.moon
      : BUILTIN_NOTCH_THEME_COLORS.qinqi;
  const root =
    options.root ?? (typeof document !== 'undefined' ? document.documentElement : null);

  if (!root || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return fallback;
  }

  const rawTokens = readDarkSurfaceTokens(root, options.resolvedTheme, options.colorPalette);
  return normalizeTokensForBlackNotch(rawTokens, fallback);
}

// ==============================
// 私有 CSS 探针采样与 OKLCH 对比度保底辅助
// ==============================

interface RawNotchTokens {
  readonly primary: string;
  readonly primaryForeground: string;
  readonly amber: string;
  readonly destructive: string;
  readonly destructiveForeground: string;
  readonly done: string;
  readonly foreground: string;
  readonly mutedForeground: string;
  readonly surfaceTint: string;
}

function readDarkSurfaceTokens(
  root: HTMLElement,
  resolvedTheme: 'light' | 'dark',
  colorPalette: ColorPalette,
): RawNotchTokens {
  const readInlineOverride = (name: string): string =>
    root.style?.getPropertyValue(name)?.trim() ?? '';

  let probe: HTMLSpanElement | null = null;
  let sourceEl: HTMLElement = root;

  if (resolvedTheme !== 'dark' && typeof document !== 'undefined' && document.createElement) {
    const host = document.body ?? root;
    probe = document.createElement('span');
    probe.className = 'dark theme-preview-dark';
    probe.setAttribute('data-palette-preview', colorPalette);
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText =
      'position:fixed;width:0;height:0;overflow:hidden;pointer-events:none;visibility:hidden;';
    host.appendChild(probe);
    sourceEl = probe;
  }

  try {
    const computed = window.getComputedStyle(sourceEl);
    const readVar = (name: string): string => {
      // 插件直接通过 root.style.setProperty 覆写时优先尊重内联主题变量
      const inline = readInlineOverride(name);
      if (inline) return inline;
      return computed.getPropertyValue(name).trim();
    };

    const primary = readVar('--primary');
    const foreground = readVar('--foreground');

    return {
      primary,
      primaryForeground: readVar('--primary-foreground'),
      amber: readVar('--verdor-amber'),
      destructive: readVar('--destructive'),
      destructiveForeground: readVar('--diff-del-fg'),
      done: readVar('--verdor-done'),
      foreground,
      mutedForeground: readVar('--muted-foreground'),
      surfaceTint: readVar('--notch-surface-tint'),
    };
  } finally {
    probe?.remove();
  }
}

function normalizeTokensForBlackNotch(
  raw: RawNotchTokens,
  fallback: NotchThemeColors,
): NotchThemeColors {
  // primary 兼作黑底前景圆点与主按钮背景，取 >= 5.6:1 确保黑底与深色按钮字双向满足 WCAG AA
  const primary = ensureReadableOnBlack(raw.primary, fallback.primary, 5.6);
  const primaryRgb = parseCssColor(primary) ?? parseCssColor(fallback.primary)!;
  const primaryForeground = ensureReadableOnSurface(
    raw.primaryForeground,
    primaryRgb,
    fallback.primaryForeground,
    4.5,
  );
  const amber = ensureReadableOnBlack(raw.amber, fallback.amber, 4.8);
  const destructive = ensureReadableOnBlack(raw.destructive, fallback.destructive, 4.5);
  const destructiveForeground = ensureReadableOnBlack(
    raw.destructiveForeground || raw.destructive,
    fallback.destructiveForeground,
    6.5,
  );
  const done = ensureReadableOnBlack(raw.done, fallback.done, 4.8);
  const foreground = ensureReadableOnBlack(raw.foreground, fallback.foreground, 10.0);
  const mutedForeground = ensureReadableOnBlack(raw.mutedForeground, fallback.mutedForeground, 5.0);

  // 若主题显式声明 --notch-surface-tint 则独立校准；否则有彩度主色微染壳体，无彩主色落回主文字色
  let surfaceTint: string;
  if (raw.surfaceTint) {
    surfaceTint = ensureReadableOnBlack(raw.surfaceTint, fallback.surfaceTint, 4.5);
  } else {
    const primaryOklch = srgbToOklch(primaryRgb);
    surfaceTint = primaryOklch.c >= 0.025 ? primary : foreground;
  }

  return {
    primary,
    primaryForeground,
    amber,
    destructive,
    destructiveForeground,
    done,
    foreground,
    mutedForeground,
    surfaceTint,
  };
}

function ensureReadableOnBlack(
  raw: string,
  fallbackHex: string,
  minContrast: number,
): string {
  const parsed = parseCssColor(raw);
  if (!parsed) return fallbackHex;
  if (contrastRatio(parsed, BLACK_RGB) >= minContrast) {
    return srgbToHex(parsed);
  }
  return clampContrastToHex(srgbToOklch(parsed), BLACK_RGB, minContrast, {
    preferredDirection: 'lighter',
  });
}

function ensureReadableOnSurface(
  raw: string,
  surfaceRgb: RgbColor,
  fallbackHex: string,
  minContrast: number,
): string {
  const parsed = parseCssColor(raw);
  if (parsed && contrastRatio(parsed, surfaceRgb) >= minContrast) {
    return srgbToHex(parsed);
  }
  const fallbackRgb = parseCssColor(fallbackHex);
  if (fallbackRgb && contrastRatio(fallbackRgb, surfaceRgb) >= minContrast) {
    return fallbackHex;
  }
  const darkRatio = contrastRatio(DARK_INK_RGB, surfaceRgb);
  const lightRatio = contrastRatio(LIGHT_INK_RGB, surfaceRgb);
  return darkRatio >= lightRatio ? srgbToHex(DARK_INK_RGB) : srgbToHex(LIGHT_INK_RGB);
}
