/**
 * `[Renderer]` 内置浏览器四层光学景深边框容器（`design/0061`）。
 *
 * @remarks
 * 在智能体受控、人类接管暂停、开发者工具互斥暂停或元素圈选标注状态下，
 * 为内嵌浏览器视口提供凹槽景深底座、柔和环境光晕与微距高光边框；
 * 空闲手工浏览态保持常规 6px 紧凑留白，严格保持单一几何归属，绝不与原生视图发生双重缩进。
 */

import * as React from 'react';
import type { BrowserControlState } from '@shared/types/browser';
import { cn } from '@/lib/utils';

// ==============================
// 导出景深框架属性与组件
// ==============================

export type BrowserDepthVisualMode =
  | 'idle'
  | 'agent_controlled'
  | 'paused_by_human'
  | 'paused_by_devtools'
  | 'annotating';

export interface BrowserDepthFrameProps {
  /** 当前展示的视觉状态（圈选标注优先于控制态显示）。 */
  readonly mode: BrowserDepthVisualMode;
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
    controlState === 'paused_by_human' ||
    controlState === 'paused_by_devtools'
  ) {
    return controlState;
  }
  return 'idle';
}

/**
 * `[Renderer]` 四层光学景深边框舞台：外层环境光晕 + 12px 凹槽景深槽 + 内层高光悬浮视口。
 */
export const BrowserDepthFrame: React.FC<BrowserDepthFrameProps> = ({
  mode,
  className,
  children,
}) => {
  const active = mode !== 'idle';

  return (
    <div
      data-slot="browser-depth-frame"
      data-dof-mode={mode}
      className={cn(
        'relative flex min-h-0 flex-1 flex-col overflow-hidden',
        active ? 'm-1.5 p-3 verdor-browser-dof-stage' : 'p-1.5',
        className,
      )}
    >
      {active ? <div aria-hidden="true" className="verdor-browser-dof-aura" /> : null}
      <div
        className={cn(
          'relative flex min-h-0 flex-1 flex-col overflow-hidden',
          active ? 'verdor-browser-dof-viewport' : 'rounded-lg',
        )}
      >
        {children}
      </div>
    </div>
  );
};
BrowserDepthFrame.displayName = 'BrowserDepthFrame';
