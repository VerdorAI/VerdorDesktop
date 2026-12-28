/**
 * `[Renderer]` 跨平台快捷键物理键帽徽标与无边框纯图标组组件（自动区分 macOS 与 Windows / Linux 键符）。
 */

import * as React from 'react';
import {
  ArrowBigUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowRightToLine,
  ArrowUp,
  Command,
  CornerDownLeft,
  Option,
  Space,
} from 'lucide-react';
import { parseKeyCombo } from '@/lib/keybindings';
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

/**
 * `[Renderer]` {@link BareShortcutIcons} 无外层框裸快捷键图标组属性。
 */
export interface BareShortcutIconsProps extends React.HTMLAttributes<HTMLSpanElement> {
  /** 标准化组合键字符串（如 `'enter'`、`'shift+enter'`、`'tab'`、`'mod+s'`）。 */
  readonly combo: string;
  /**
   * 渲染修饰键符号的目标平台；默认自动探测当前宿主平台。
   *
   * @defaultValue 'auto'
   */
  readonly platform?: ShortcutPlatform;
  /** 附加到单个 Lucide 按键图标的尺寸/描边样式类名（默认 `size-3`）。 */
  readonly iconClassName?: string;
}

/**
 * `[Renderer]` 无外层 `<kbd>` 背景框与边框的轻量裸快捷键图标组。
 *
 * @remarks
 * 适用于按钮内部已具备自身容器边界的场景（如交互问答底栏按钮）：
 * 优先以对应按键语义的 Lucide 图标呈现（`Shift` → `ArrowBigUp`、`Enter` → `CornerDownLeft`、
 * `Tab` → `ArrowRightToLine`、方向键、空格、`Command`/`Option`），其余字母或功能键则以轻量裸等宽文本直接呈现。
 */
export function BareShortcutIcons({
  combo,
  platform = 'auto',
  iconClassName,
  className,
  ...props
}: BareShortcutIconsProps) {
  const isMac = React.useMemo(() => detectIsMac(platform), [platform]);
  const parsed = React.useMemo(() => parseKeyCombo(combo), [combo]);

  if (!parsed.key) return null;

  const iconCls = cn('size-3 shrink-0', iconClassName);
  const nodes: React.ReactNode[] = [];

  if (parsed.ctrl || (parsed.mod && !isMac)) {
    nodes.push(
      <span key="ctrl" className="font-mono text-[10.5px] leading-none">
        {isMac ? '⌃' : 'Ctrl'}
      </span>,
    );
  }
  if (parsed.alt) {
    nodes.push(
      isMac ? (
        <Option key="alt" className={iconCls} strokeWidth={2} aria-hidden="true" />
      ) : (
        <span key="alt" className="font-mono text-[10.5px] leading-none">
          Alt
        </span>
      ),
    );
  }
  if (parsed.shift) {
    nodes.push(<ArrowBigUp key="shift" className={iconCls} strokeWidth={2} aria-hidden="true" />);
  }
  if (parsed.meta || (parsed.mod && isMac)) {
    nodes.push(<Command key="meta" className={iconCls} strokeWidth={2} aria-hidden="true" />);
  }

  switch (parsed.key) {
    case 'enter':
    case 'return':
      nodes.push(
        <CornerDownLeft key="key" className={iconCls} strokeWidth={2} aria-hidden="true" />,
      );
      break;
    case 'tab':
      nodes.push(
        <ArrowRightToLine key="key" className={iconCls} strokeWidth={2} aria-hidden="true" />,
      );
      break;
    case 'arrowright':
      nodes.push(<ArrowRight key="key" className={iconCls} strokeWidth={2} aria-hidden="true" />);
      break;
    case 'arrowleft':
      nodes.push(<ArrowLeft key="key" className={iconCls} strokeWidth={2} aria-hidden="true" />);
      break;
    case 'arrowup':
      nodes.push(<ArrowUp key="key" className={iconCls} strokeWidth={2} aria-hidden="true" />);
      break;
    case 'arrowdown':
      nodes.push(<ArrowDown key="key" className={iconCls} strokeWidth={2} aria-hidden="true" />);
      break;
    case 'space':
      nodes.push(<Space key="key" className={iconCls} strokeWidth={2} aria-hidden="true" />);
      break;
    case 'escape':
      nodes.push(
        <span key="key" className="font-mono text-[10.5px] leading-none">
          Esc
        </span>,
      );
      break;
    default:
      nodes.push(
        <span key="key" className="font-mono text-[11px] leading-none">
          {parsed.key.length === 1 ? parsed.key.toUpperCase() : parsed.key}
        </span>,
      );
      break;
  }

  return (
    <span
      data-slot="bare-shortcut-icons"
      aria-hidden="true"
      className={cn(
        'inline-flex items-center gap-0.5 leading-none opacity-75 select-none',
        className,
      )}
      {...props}
    >
      {nodes}
    </span>
  );
}
