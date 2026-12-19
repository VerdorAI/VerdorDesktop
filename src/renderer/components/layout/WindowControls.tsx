/**
 * `[Renderer]` Windows / Linux 无边框桌面窗口右上角自绘控制按钮组（最小化 / 最大化还原 / 隐藏至后台托盘）。
 */

import * as React from 'react';
import { Minus, X } from 'lucide-react';
import { isMacPlatform } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { detectRuntime, getVerdorClient } from '@/platform/runtime';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出 Props 契约与窗口控制组件
// ==============================

/**
 * {@link WindowControls} 组件属性。
 */
export interface WindowControlsProps {
  /**
   * 按钮尺寸档位：
   * - `'topbar'`：`size-8`（32px），对齐主顶栏右侧操作键；
   * - `'card'`：`size-7`（28px），对齐 RSide 浮卡顶栏右侧操作键。
   *
   * @defaultValue 'topbar'
   */
  readonly size?: 'topbar' | 'card';
  /**
   * 是否在控制组左侧绘制细分隔竖线（与同排业务图标按钮区隔）。
   *
   * @defaultValue true
   */
  readonly withDivider?: boolean;
  /** 可选追加至外层容器的自定义类名。 */
  readonly className?: string;
}

/**
 * 判断当前是否应展示 Windows / Linux 自绘窗口控制三键（仅非 macOS 的 Electron 桌面端返回 `true`）。
 */
export function shouldRenderCustomWindowControls(): boolean {
  return detectRuntime() === 'electron' && !isMacPlatform();
}

/**
 * `[Renderer]` Windows / Linux 无边框桌面窗口的右上角自绘最小化、最大化/还原与隐藏至后台控制组。
 *
 * @remarks
 * - 仅在 Windows / Linux Electron 运行时渲染；macOS（原生红绿灯）与纯 Web 端恒返回 `null`；
 * - 按钮容器强制声明 `WebkitAppRegion: 'no-drag'`，不阻断相邻标题栏空白区拖拽；
 * - 关闭键（`×`）调用 `closeWindow()`，由主进程拦截并隐藏至系统托盘（无托盘环境降级最小化），
 *   真正退出进程统一收口至托盘右键「退出幽篁」或显式退出快捷键。
 */
export const WindowControls: React.FC<WindowControlsProps> = ({
  size = 'topbar',
  withDivider = true,
  className,
}) => {
  const isWindowMaximized = useUiStore((s) => s.isWindowMaximized);
  const setWindowMaximized = useUiStore((s) => s.setWindowMaximized);

  const handleMinimize = React.useCallback(() => {
    void getVerdorClient().minimizeWindow?.().catch(() => {});
  }, []);

  const handleToggleMaximize = React.useCallback(() => {
    const client = getVerdorClient();
    if (typeof client.toggleMaximizeWindow !== 'function') return;
    void client
      .toggleMaximizeWindow()
      .then((maximized) => {
        setWindowMaximized(Boolean(maximized));
      })
      .catch(() => {});
  }, [setWindowMaximized]);

  const handleClose = React.useCallback(() => {
    void getVerdorClient().closeWindow?.().catch(() => {});
  }, []);

  if (!shouldRenderCustomWindowControls()) {
    return null;
  }

  const btnSizeClass = size === 'card' ? 'size-7' : 'size-8';

  return (
    <div
      data-slot="window-controls"
      data-size={size}
      data-no-drag="true"
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      className={cn('flex shrink-0 items-center gap-0.5 select-none', className)}
    >
      {withDivider ? (
        <span
          aria-hidden="true"
          className="mx-1 h-3.5 w-px shrink-0 bg-border/75"
        />
      ) : null}

      <button
        type="button"
        data-slot="window-control-minimize"
        aria-label="最小化窗口"
        title="最小化"
        onClick={handleMinimize}
        className={cn(
          'flex shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground',
          btnSizeClass,
        )}
      >
        <Minus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
      </button>

      <button
        type="button"
        data-slot="window-control-maximize"
        aria-label={isWindowMaximized ? '还原窗口' : '最大化窗口'}
        title={isWindowMaximized ? '还原' : '最大化'}
        onClick={handleToggleMaximize}
        className={cn(
          'flex shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground',
          btnSizeClass,
        )}
      >
        {isWindowMaximized ? (
          <svg
            className="size-3.5"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="2.75" y="5.25" width="8" height="8" rx="1.5" />
            <path d="M5.5 5.25V4.25A1.5 1.5 0 0 1 7 2.75h4.75a1.5 1.5 0 0 1 1.5 1.5V9a1.5 1.5 0 0 1-1.5 1.5h-1" />
          </svg>
        ) : (
          <svg
            className="size-3.5"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <rect x="3" y="3" width="10" height="10" rx="1.75" />
          </svg>
        )}
      </button>

      <button
        type="button"
        data-slot="window-control-close"
        aria-label="隐藏窗口到后台"
        title="隐藏到后台托盘（右键托盘图标可退出）"
        onClick={handleClose}
        className={cn(
          'flex shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-destructive/15 hover:text-destructive',
          btnSizeClass,
        )}
      >
        <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
      </button>
    </div>
  );
};
WindowControls.displayName = 'WindowControls';
