/**
 * `[Renderer]` 多态实时工作态矢量微动效组件模块（对应 `design/0019`、`design/0052`、`design/0094` 与 `spec/0008`）。
 */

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
  /** 当前实况工作阶段，决定矢量图形与微动效形态（对齐 `design/0019` 与 `design/0052`）。 */
  readonly phase: LiveActivityPhase;
  /** 图标像素尺寸，默认 `16`。 */
  readonly size?: number;
  /**
   * 渲染配色模式：
   * - `'brand'`（默认）：沿用既有语义变量色（`--primary` / `--verdor-amber` / `--destructive`），用于心跳卡与遥测胶囊；
   * - `'currentColor'`：承接父容器文字色，供 `SemanticTailOrb` 统一表现中性色及审批琥珀/停滞朱砂色。
   */
  readonly tone?: 'brand' | 'currentColor';
  /** 供辅助技术与悬浮提示读取的无障碍标题。 */
  readonly title?: string;
  /** 追加至根 `<svg>` 的样式类名。 */
  readonly className?: string;
}

// ==============================
// 私有阶段归一化与配色映射辅助
// ==============================

function normalizeSvgPhase(phase: LiveActivityPhase): Exclude<LiveActivityPhase, 'tool'> {
  return phase === 'tool' ? 'running' : phase;
}

function resolveSvgStrokeColor(
  normalized: Exclude<LiveActivityPhase, 'tool'>,
  tone: 'brand' | 'currentColor',
): string {
  if (tone === 'currentColor') return 'currentColor';
  if (normalized === 'approval' || normalized === 'reconnecting') return 'var(--verdor-amber)';
  if (normalized === 'stalled' || normalized === 'disconnected') return 'var(--destructive)';
  if (normalized === 'waiting_async') return 'var(--muted-foreground)';
  return 'var(--primary)';
}

// ==============================
// 导出可扩展的多态实时工作矢量动效图标
// ==============================

/**
 * `[Renderer]` 面向对话主区与 `SemanticTailOrb` 的统一可扩展实时工作态矢量动效组件（`design/0019` · `design/0052`）。
 *
 * @remarks
 * - 支持全量细粒度阶段：`thinking`（思绪涟漪 + 巡轨节点）、`reading`（工作区扫描光束）、
 *   `editing`（动态笔锋）、`running`/`tool`（旋环核心）、`writing`（三柱流式声波）、
 *   `approval`（琥珀盾脉冲）、`stalled`（朱砂心电闪烁）、`idle`（竹印勾号）；
 * - 阶段切换时通过 `verdor-tail-svg-morph` 执行 `240ms` 柔焦微旋变形；
 * - 严格尊重 `useUiStore.resolvedMotionMode` 与窗口可见性 `isWindowVisible`，在精简/关闭动效或离屏态下自动静态降级。
 */
export const LiveActivitySvg: React.FC<LiveActivitySvgProps> = React.memo(
  function LiveActivitySvg({ phase, size = 16, tone = 'brand', title, className }) {
    const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
    const isWindowVisible = useUiStore((s) => s.isWindowVisible);
    const animate = resolvedMotionMode === 'full' && isWindowVisible;
    const normalized = normalizeSvgPhase(phase);
    const stroke = resolveSvgStrokeColor(normalized, tone);

    return (
      <svg
        key={normalized}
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
        className={cn(
          'shrink-0 overflow-visible',
          animate && 'verdor-tail-svg-morph',
          className,
        )}
      >
        {normalized === 'running' ? (
          <>
            <circle
              cx="10"
              cy="10"
              r="7.25"
              stroke={stroke}
              strokeOpacity="0.22"
              strokeWidth="1.6"
            />
            <g className={animate ? 'verdor-live-orbit' : undefined}>
              <circle
                cx="10"
                cy="10"
                r="7.25"
                stroke={stroke}
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeDasharray="15 31"
              />
            </g>
            <circle
              cx="10"
              cy="10"
              r="2.6"
              fill={stroke}
              className={animate ? 'verdor-live-breathe' : undefined}
            />
          </>
        ) : null}

        {normalized === 'thinking' ? (
          <>
            <circle
              cx="10"
              cy="10"
              r="6.8"
              stroke={stroke}
              strokeWidth="1.35"
              strokeOpacity="0.32"
              className={animate ? 'verdor-live-ripple' : undefined}
            />
            <circle cx="10" cy="10" r="3.4" fill={stroke} fillOpacity="0.22" />
            <circle cx="10" cy="10" r="2.1" fill={stroke} />
            <g className={animate ? 'verdor-live-orbit-slow' : undefined}>
              <circle cx="10" cy="2.8" r="1.5" fill={stroke} />
            </g>
          </>
        ) : null}

        {normalized === 'reading' ? (
          <>
            <rect
              x="4"
              y="3.2"
              width="12"
              height="13.6"
              rx="2.2"
              stroke={stroke}
              strokeWidth="1.45"
              strokeOpacity="0.72"
            />
            <line
              x1="6.4"
              y1="10"
              x2="13.6"
              y2="10"
              stroke={stroke}
              strokeWidth="1.65"
              strokeLinecap="round"
              className={animate ? 'verdor-svg-scan' : undefined}
            />
          </>
        ) : null}

        {normalized === 'editing' ? (
          <>
            <g className={animate ? 'verdor-svg-pen' : undefined}>
              <path
                d="M13.2 3.8L16.2 6.8L8.6 14.4L5 15L5.6 11.4L13.2 3.8Z"
                stroke={stroke}
                strokeWidth="1.45"
                strokeLinejoin="round"
              />
            </g>
            <line
              x1="4.5"
              y1="17"
              x2="15.5"
              y2="17"
              stroke={stroke}
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeOpacity="0.5"
            />
          </>
        ) : null}

        {normalized === 'writing' ? (
          <>
            <line
              x1="5.5"
              y1="6"
              x2="5.5"
              y2="14"
              stroke={stroke}
              strokeWidth="1.8"
              strokeLinecap="round"
              className={animate ? 'verdor-svg-bar-1' : undefined}
            />
            <line
              x1="10"
              y1="4.8"
              x2="10"
              y2="15.2"
              stroke={stroke}
              strokeWidth="1.8"
              strokeLinecap="round"
              className={animate ? 'verdor-svg-bar-2' : undefined}
            />
            <line
              x1="14.5"
              y1="6.5"
              x2="14.5"
              y2="13.5"
              stroke={stroke}
              strokeWidth="1.8"
              strokeLinecap="round"
              className={animate ? 'verdor-svg-bar-3' : undefined}
            />
          </>
        ) : null}

        {normalized === 'approval' ? (
          <>
            <path
              d="M10 2.4L16.2 5.1V9.9C16.2 13.7 13.5 16.5 10 17.6C6.5 16.5 3.8 13.7 3.8 9.9V5.1L10 2.4Z"
              stroke={stroke}
              strokeWidth="1.6"
              strokeLinejoin="round"
              fill={stroke}
              fillOpacity="0.14"
              className={animate ? 'verdor-live-breathe' : undefined}
            />
            <circle cx="10" cy="10" r="2.1" fill={stroke} />
          </>
        ) : null}

        {normalized === 'reconnecting' ? (
          <>
            <circle
              cx="10"
              cy="10"
              r="7.25"
              stroke={stroke}
              strokeOpacity="0.24"
              strokeWidth="1.5"
              strokeDasharray="3 3"
            />
            <g className={animate ? 'verdor-live-orbit' : undefined}>
              <path
                d="M10 2.75A7.25 7.25 0 0 1 16.5 6.8"
                stroke={stroke}
                strokeWidth="1.75"
                strokeLinecap="round"
              />
              <path
                d="M10 17.25A7.25 7.25 0 0 1 3.5 13.2"
                stroke={stroke}
                strokeWidth="1.75"
                strokeLinecap="round"
              />
            </g>
            <circle
              cx="10"
              cy="10"
              r="2.1"
              fill={stroke}
              className={animate ? 'verdor-live-breathe' : undefined}
            />
          </>
        ) : null}

        {normalized === 'disconnected' ? (
          <>
            <circle
              cx="10"
              cy="10"
              r="7.25"
              stroke={stroke}
              strokeOpacity="0.32"
              strokeWidth="1.5"
            />
            <path
              d="M7.2 7.2L12.8 12.8M12.8 7.2L7.2 12.8"
              stroke={stroke}
              strokeWidth="1.75"
              strokeLinecap="round"
            />
          </>
        ) : null}

        {normalized === 'stalled' ? (
          <>
            <circle
              cx="10"
              cy="10"
              r="7.4"
              stroke={stroke}
              strokeOpacity="0.26"
              strokeWidth="1.4"
            />
            <path
              d="M3.6 10H6.6L8.2 6.4L10.4 13.6L12.1 10H16.4"
              stroke={stroke}
              strokeWidth="1.65"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={animate ? 'verdor-live-blink' : undefined}
            />
          </>
        ) : null}

        {normalized === 'waiting_async' ? (
          <>
            <circle
              cx="10"
              cy="10"
              r="7.2"
              stroke={stroke}
              strokeOpacity="0.34"
              strokeWidth="1.45"
              strokeDasharray="3.2 2.8"
            />
            <circle
              cx="10"
              cy="10"
              r="3.2"
              fill={stroke}
              fillOpacity="0.22"
              className={animate ? 'verdor-live-breathe' : undefined}
            />
            <circle cx="10" cy="10" r="1.75" fill={stroke} />
          </>
        ) : null}

        {normalized === 'idle' ? (
          <>
            <circle
              cx="10"
              cy="10"
              r="7.2"
              stroke={stroke}
              strokeOpacity="0.34"
              strokeWidth="1.5"
              fill={stroke}
              fillOpacity="0.08"
            />
            <path
              d="M6.8 10.2L9.1 12.5L13.5 7.7"
              stroke={stroke}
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
