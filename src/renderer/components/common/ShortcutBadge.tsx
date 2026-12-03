import * as React from 'react';
import { cn } from '@/lib/utils';

// ==============================
// 导出平台类型与 Props 定义
// ==============================

/**
 * `[Renderer]` {@link ShortcutBadge} 支持的按键符号目标操作系统平台。
 */
export type ShortcutPlatform = 'auto' | 'mac' | 'windows' | 'linux';

/**
 * `[Renderer]` {@link ShortcutBadge} 快捷键按键组徽标属性。
 */
export interface ShortcutBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  /** 按键组合描述：支持 `'+'` 分隔字符串（如 `'Mod+K'`）或独立按键标记数组（如 `['Mod', 'Shift', 'P']`）。 */
  keys: string | readonly string[];

  /**
   * 渲染按键符号的目标平台；`'auto'` 将基于运行环境自动探测是否为 Apple/macOS 平台。
   *
   * @defaultValue 'auto'
   */
  platform?: ShortcutPlatform;
}

// ==============================
// 私有平台探测与键名规范化工具
// ==============================

// 根据目标平台参数或宿主 navigator 特征判断是否按 macOS 符号渲染修饰键。
function detectIsMac(platform: ShortcutPlatform): boolean {
  if (platform === 'mac') return true;
  if (platform === 'windows' || platform === 'linux') return false;
  if (typeof navigator === 'undefined') return false;
  const source =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    navigator.platform ||
    navigator.userAgent ||
    '';
  return /mac|iphone|ipad|ipod/i.test(source);
}

// 将通用按键标记（如 mod/ctrl/alt/enter/arrowup）映射为对应平台的紧凑显示符号。
function formatKeyToken(token: string, isMac: boolean): string {
  const normalized = token.trim().toLowerCase();
  switch (normalized) {
    case 'mod':
    case 'cmdorctrl':
    case 'meta':
    case 'cmd':
    case 'command':
      return isMac ? '⌘' : 'Ctrl';
    case 'ctrl':
    case 'control':
      return isMac ? '⌃' : 'Ctrl';
    case 'alt':
    case 'option':
    case 'opt':
      return isMac ? '⌥' : 'Alt';
    case 'shift':
      return isMac ? '⇧' : 'Shift';
    case 'enter':
    case 'return':
      return '↵';
    case 'esc':
    case 'escape':
      return 'Esc';
    case 'backspace':
      return isMac ? '⌫' : 'Bksp';
    case 'tab':
      return isMac ? '⇥' : 'Tab';
    case 'up':
    case 'arrowup':
      return '↑';
    case 'down':
    case 'arrowdown':
      return '↓';
    case 'left':
    case 'arrowleft':
      return '←';
    case 'right':
    case 'arrowright':
      return '→';
    case 'space':
      return 'Space';
    default:
      return token.length === 1 ? token.toUpperCase() : token;
  }
}

// ==============================
// 导出快捷键徽标组件
// ==============================

/**
 * `[Renderer]` 按操作平台自动转换按键符号的 `<kbd>` 快捷键组合徽标。
 *
 * @remarks
 * - `Mod` / `CmdOrCtrl` 在 macOS 下渲染为 `⌘`，在 Windows/Linux 下渲染为 `Ctrl`；
 * - 若传入的 `keys` 拆解与裁剪后为空列表，组件返回 `null`；
 * - 当在无 `navigator` 的纯 Node 测试环境执行且 `platform='auto'` 时，安全回退为非 macOS 格式。
 *
 * @defaultValue `platform = 'auto'`
 *
 * @example
 * ```tsx
 * <ShortcutBadge keys="Mod+Shift+P" />
 * <ShortcutBadge keys={['Mod', 'Enter']} platform="mac" />
 * ```
 */
export function ShortcutBadge({
  keys,
  platform = 'auto',
  className,
  ...props
}: ShortcutBadgeProps) {
  const isMac = React.useMemo(() => detectIsMac(platform), [platform]);
  const tokens = React.useMemo(() => {
    const rawList: readonly string[] = typeof keys === 'string' ? keys.split('+') : keys;
    return rawList
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => formatKeyToken(item, isMac));
  }, [keys, isMac]);

  if (tokens.length === 0) return null;

  return (
    <span
      data-slot="shortcut-badge"
      className={cn('inline-flex items-center gap-0.5 select-none', className)}
      {...props}
    >
      {tokens.map((label, idx) => (
        <kbd
          key={`${label}-${idx}`}
          className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-muted/75 px-1.5 font-mono text-[11px] font-medium leading-none text-muted-foreground tabular"
        >
          {label}
        </kbd>
      ))}
    </span>
  );
}
