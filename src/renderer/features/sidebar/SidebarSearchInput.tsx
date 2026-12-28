/**
 * `[Renderer]` 侧栏共享搜索输入框（支持有输入时一键清空、无输入时以 Lucide `Command` 图标 + 按键展示命令面板快捷键）。
 */

import * as React from 'react';
import { Command, Search, X } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatKeybindingHint, formatKeybindingTokens, isMacPlatform } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出组件属性契约
// ==============================

/** {@link SidebarSearchInput} 组件属性。 */
export interface SidebarSearchInputProps {
  /** 当前搜索词受控值。 */
  readonly value: string;
  /** 搜索词变更回调（包含清空操作）。 */
  readonly onChange: (nextValue: string) => void;
  /** 输入框占位提示文案。 */
  readonly placeholder: string;
  /** 输入框无障碍标签。 */
  readonly ariaLabel: string;
  /** 是否处于桌面集成侧栏模式（采用 `34px` 高度与透明底色以对齐活动栏首页入口）。 */
  readonly integrated?: boolean;
  /** 清空按钮自定义无障碍标签与悬浮提示；缺省复用 `common:actions.clearSearch`。 */
  readonly clearAriaLabel?: string;
  /** 快捷键按钮自定义悬浮提示；缺省仅使用无障碍标签与快捷键组合拼接。 */
  readonly commandPaletteTitle?: string;
  /** 快捷键按钮无障碍标签。 */
  readonly commandPaletteAriaLabel: string;
  /** 点击右侧快捷键按钮时打开全局命令面板的回调。 */
  readonly onOpenCommandPalette: () => void;
  /** 可选附加外层容器类名。 */
  readonly className?: string;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 幽篁全板块侧栏统一搜索框组件。
 *
 * @remarks
 * - **右侧互斥交互**：输入框存在任意字符（`value.length > 0`）时隐藏快捷键提示，原地切换为一键清空按钮（`X`），
 *   点击后立即清空内容并将焦点归还至输入框；内容为空时展示命令面板快捷键入口；
 * - **图标化快捷键**：macOS 下严禁直接拼接 Unicode `⌘` 符号与字母导致光学字号失衡，改为渲染
 *   Lucide `Command` 矢量图标与等宽键名水平对齐；Windows / Linux 下清晰展示 `Ctrl+K` 等标准组合键，
 *   并自动响应用户在设置中自定义的 `command-palette` 键位。
 */
export function SidebarSearchInput({
  value,
  onChange,
  placeholder,
  ariaLabel,
  integrated = false,
  clearAriaLabel,
  commandPaletteTitle,
  commandPaletteAriaLabel,
  onOpenCommandPalette,
  className,
}: SidebarSearchInputProps): React.JSX.Element {
  const { t: tCommon } = useAppTranslation('common');
  const inputRef = React.useRef<HTMLInputElement>(null);
  const customCommandCombo = useUiStore((s) => s.customKeybindings?.['command-palette']);
  const isMac = isMacPlatform();
  const combo = customCommandCombo || 'mod+k';

  const shortcutTokens = React.useMemo(
    () => formatKeybindingTokens(combo, isMac),
    [combo, isMac],
  );
  const shortcutPlainText = React.useMemo(
    () => formatKeybindingHint(combo, isMac) || (isMac ? '⌘K' : 'Ctrl+K'),
    [combo, isMac],
  );

  const hasValue = value.length > 0;
  const resolvedClearLabel = clearAriaLabel || tCommon('actions.clearSearch');
  const resolvedCommandTitle =
    commandPaletteTitle || `${commandPaletteAriaLabel} (${shortcutPlainText})`;

  const handleClear = React.useCallback(() => {
    onChange('');
    inputRef.current?.focus();
  }, [onChange]);

  return (
    <div className={cn('relative flex items-center', className)}>
      <Search
        className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
        strokeWidth={1.75}
        aria-hidden="true"
      />
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && hasValue) {
            event.stopPropagation();
            onChange('');
          }
        }}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className={cn(
          'w-full select-text border border-sidebar-border pl-8 text-[12.5px] text-foreground placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none',
          hasValue ? 'pr-8' : 'pr-12',
          integrated ? 'h-[34px] rounded-lg bg-transparent' : 'h-8 rounded-md bg-background',
        )}
      />
      {hasValue ? (
        <button
          type="button"
          data-slot="sidebar-search-clear"
          onClick={handleClear}
          title={resolvedClearLabel}
          aria-label={resolvedClearLabel}
          className="absolute right-1.5 flex size-6 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground select-none"
        >
          <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      ) : (
        <button
          type="button"
          data-slot="sidebar-search-shortcut"
          onClick={onOpenCommandPalette}
          title={resolvedCommandTitle}
          aria-label={commandPaletteAriaLabel}
          className="absolute right-2 inline-flex h-5 cursor-pointer items-center gap-[2px] rounded-sm px-1 font-mono text-[11px] font-medium leading-none text-muted-foreground/80 tx-fast hover:bg-sidebar-accent hover:text-foreground select-none"
        >
          {isMac ? (
            shortcutTokens.map((token, index) =>
              token === '⌘' ? (
                <Command
                  key={`cmd-${index}`}
                  data-slot="sidebar-search-shortcut-command-icon"
                  className="size-3 shrink-0"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              ) : (
                <span key={`${token}-${index}`} className="leading-none">
                  {token}
                </span>
              ),
            )
          ) : (
            <span className="leading-none">{shortcutTokens.join('+') || 'Ctrl+K'}</span>
          )}
        </button>
      )}
    </div>
  );
}
SidebarSearchInput.displayName = 'SidebarSearchInput';
