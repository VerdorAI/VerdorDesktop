import * as React from 'react';
import type { LiveActivityPhase } from '@/entities/timeline/index';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出实时工作态矢量动效组件属性
// ==============================

/**
 * {@link LiveActivitySvg} 组件属性。
 */
export interface LiveActivitySvgProps {
  /** 当前实况工作阶段，决定矢量图形与动画行为（后续可按动作类别持续扩展）。 */
  readonly phase: LiveActivityPhase;
  /** 图标像素尺寸，默认 `16`。 */
  readonly size?: number;
  /** 供辅助技术与悬浮提示读取的无障碍标题。 */
  readonly title?: string;
  /** 追加至根 `<svg>` 的样式类名。 */
  readonly className?: string;
}

// ==============================
// 导出可扩展的 5 态实时工作矢量动效图标
// ==============================

/**
 * `[Renderer]` 面向纯对话主区的统一可扩展实时工作态矢量动效组件（`design/0019`）。
 *
 * @remarks
 * - 按 `phase` 映射五种语义图形：`tool`（竹青旋环 + 呼吸核）、`thinking`（墨竹涟漪 + 巡轨节点）、
 *   `approval`（琥珀盾脉冲）、`stalled`（朱砂心电闪烁）、`idle`（竹印勾号）；
 * - 严格尊重 `useUiStore.resolvedMotionMode` 与窗口可见性 `isWindowVisible`，在精简/关闭动效或离屏态下自动静态降级。
 */
export const LiveActivitySvg: React.FC<LiveActivitySvgProps> = React.memo(
  function LiveActivitySvg({ phase, size = 16, title, className }) {
    const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
    const isWindowVisible = useUiStore((s) => s.isWindowVisible);
    const animate = resolvedMotionMode === 'full' && isWindowVisible;

    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 20 20"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role={title ? 'img' : undefined}
        aria-label={title}
        aria-hidden={title ? undefined : true}
        data-slot="live-activity-svg"
        data-phase={phase}
        data-animated={animate ? 'true' : 'false'}
        className={cn('shrink-0 overflow-visible', className)}
      >
        {phase === 'tool' ? (
          <>
            <circle
              cx="10"
              cy="10"
              r="7.25"
              stroke="var(--primary)"
              strokeOpacity="0.22"
              strokeWidth="1.6"
            />
            <g className={animate ? 'verdor-live-orbit' : undefined}>
              <circle
                cx="10"
                cy="10"
                r="7.25"
                stroke="var(--primary)"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeDasharray="15 31"
              />
            </g>
            <circle
              cx="10"
              cy="10"
              r="2.6"
              fill="var(--primary)"
              className={animate ? 'verdor-live-breathe' : undefined}
            />
          </>
        ) : null}

        {phase === 'thinking' ? (
          <>
            <circle
              cx="10"
              cy="10"
              r="6.8"
              stroke="var(--primary)"
              strokeWidth="1.35"
              strokeOpacity="0.32"
              className={animate ? 'verdor-live-ripple' : undefined}
            />
            <circle cx="10" cy="10" r="3.4" fill="var(--primary)" fillOpacity="0.22" />
            <circle cx="10" cy="10" r="2.1" fill="var(--primary)" />
            <g className={animate ? 'verdor-live-orbit-slow' : undefined}>
              <circle cx="10" cy="2.8" r="1.5" fill="var(--primary)" />
            </g>
          </>
        ) : null}

        {phase === 'approval' ? (
          <>
            <path
              d="M10 2.4L16.2 5.1V9.9C16.2 13.7 13.5 16.5 10 17.6C6.5 16.5 3.8 13.7 3.8 9.9V5.1L10 2.4Z"
              stroke="var(--verdor-amber)"
              strokeWidth="1.6"
              strokeLinejoin="round"
              fill="var(--verdor-amber)"
              fillOpacity="0.14"
              className={animate ? 'verdor-live-breathe' : undefined}
            />
            <circle cx="10" cy="10" r="2.1" fill="var(--verdor-amber)" />
          </>
        ) : null}

        {phase === 'stalled' ? (
          <>
            <circle
              cx="10"
              cy="10"
              r="7.4"
              stroke="var(--destructive)"
              strokeOpacity="0.26"
              strokeWidth="1.4"
            />
            <path
              d="M3.6 10H6.6L8.2 6.4L10.4 13.6L12.1 10H16.4"
              stroke="var(--destructive)"
              strokeWidth="1.65"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={animate ? 'verdor-live-blink' : undefined}
            />
          </>
        ) : null}

        {phase === 'idle' ? (
          <>
            <circle
              cx="10"
              cy="10"
              r="7.2"
              stroke="var(--primary)"
              strokeOpacity="0.34"
              strokeWidth="1.5"
              fill="var(--primary)"
              fillOpacity="0.08"
            />
            <path
              d="M6.8 10.2L9.1 12.5L13.5 7.7"
              stroke="var(--primary)"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        ) : null}
      </svg>
    );
  },
);
