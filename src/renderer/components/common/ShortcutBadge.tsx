import * as React from 'react';
import { cn } from '@/lib/utils';

export type ShortcutPlatform = 'auto' | 'mac' | 'windows' | 'linux';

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

export interface ShortcutBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  /** Key combo as string (`"Mod+K"`) or token array (`["Mod", "Shift", "P"]`). */
  keys: string | readonly string[];
  platform?: ShortcutPlatform;
}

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
