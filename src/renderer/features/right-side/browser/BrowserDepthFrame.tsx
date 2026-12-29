/**
 * `[Renderer]` 内置浏览器无内边框同心呼吸边光学微光容器（`design/0013`、`design/0061`、`design/0090`）。
 *
 * @remarks
 * 彻底废除历史遗留的嵌套内边框（`border`），改用 Arc 风格的极薄 `p-1`（`4px`）纯底色同心呼吸边与 `rounded-lg`（`8px`）
 * 同心圆角（与外层 `RightSideCard` `rounded-xl` / `12px` 边框同心贴合，避免 Electron 45 单值 `setBorderRadius` 下
 * 左下角直角刺穿或三内角生硬缺口）；仅在智能体受控、人类接管暂停、开发者工具互斥暂停或元素圈选标注状态下，
 * 通过贴边内向光学微光（`inset` 阴影）柔光提示，绝不制造双重边框。
 */

import * as React from 'react';
import type { BrowserControlState } from '@shared/types/browser';
import { cn } from '@/lib/utils';

// ==============================
// 导出景深框架属性与组件
// ==============================

/** 内置浏览器光学微光框架支持的视觉协作模式（含空闲、智能体受控/待命、人工/DevTools 暂停与元素圈选标注）。 */
export type BrowserDepthVisualMode =
  | 'idle'
  | 'agent_controlled'
  | 'agent_standby'
  | 'paused_by_human'
  | 'paused_by_devtools'
  | 'annotating';

/**
 * {@link BrowserDepthFrame} 组件属性。
 */
export interface BrowserDepthFrameProps {
  /** 当前展示的视觉状态（圈选标注优先于控制态显示）。 */
  readonly mode: BrowserDepthVisualMode;
  /** 当 Electron 原生 `WebContentsView` 与原生景深光幕同时活跃时抑制 DOM 重复辉光，避免双层叠影。 */
  readonly suppressDomGlow?: boolean;
  /** 可选自定义容器类名。 */
  readonly className?: string;
  /** 内部浏览器视口宿主节点。 */
  readonly children: React.ReactNode;
}

/** 根据受控态与元素标注开关解析景深边框模式。 */
export function resolveBrowserDepthMode(
  controlState: BrowserControlState | undefined,
  isAnnotating: boolean,
): BrowserDepthVisualMode {
  if (isAnnotating) return 'annotating';
  if (
    controlState === 'agent_controlled' ||
    controlState === 'agent_standby' ||
    controlState === 'paused_by_human' ||
    controlState === 'paused_by_devtools'
  ) {
    return controlState;
  }
  return 'idle';
}

/**
 * `[Renderer]` 无内边框极薄同心呼吸边浏览器视口容器（`p-1` + `rounded-lg` + `border-0`，受控态仅贴边施加内向光学微光）。
 */
export const BrowserDepthFrame: React.FC<BrowserDepthFrameProps> = ({
  mode,
  suppressDomGlow = false,
  className,
  children,
}) => {
  const active = mode !== 'idle' && !suppressDomGlow;

  return (
    <div
      data-slot="browser-depth-frame"
      data-dof-mode={mode}
      data-dom-glow-suppressed={suppressDomGlow ? 'true' : undefined}
      className={cn(
        'relative flex min-h-0 flex-1 flex-col overflow-hidden p-1',
        active && 'verdor-browser-dof-stage',
        className,
      )}
    >
      <div
        className={cn(
          'relative flex min-h-0 flex-1 flex-col overflow-hidden border-0 rounded-lg',
          active && 'verdor-browser-dof-viewport',
        )}
      >
        {children}
      </div>
    </div>
  );
};
BrowserDepthFrame.displayName = 'BrowserDepthFrame';
