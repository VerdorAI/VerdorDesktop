/**
 * `[Renderer]` 零第三方依赖纯 SVG 平滑资源微折线组件（`design/0101` · `spec/0008`）。
 *
 * @remarks
 * 全程仅接受 CSS 语义颜色变量（如 `var(--monitor-series-0)`），严禁硬编码 Hex；
 * 采样点不足 2 帧时呈现克制的静音基线占位，绝不伪造波动假数据。
 */

import * as React from 'react';
import { cn } from '@/lib/utils';

// ==============================
// 导出属性契约与 SVG 折线组件
// ==============================

/** {@link SparklineSvg} 组件属性。 */
export interface SparklineSvgProps {
  /** 实时采样点数组（由左向右递增）。 */
  readonly values: readonly number[];
  /** CSS 语义色变量（如 `'var(--monitor-series-0)'`）。 */
  readonly colorVar: string;
  /** 视图宽度（像素，仅作 SVG viewBox 参考）。 @defaultValue 180 */
  readonly width?: number;
  /** 视图高度（像素）。 @defaultValue 26 */
  readonly height?: number;
  /** 可选自定义纵轴上界下限（防止微小噪声被撑满整条高度）。 */
  readonly minCeiling?: number;
  /** 附加容器类名。 */
  readonly className?: string;
}

/** 依据数值序列计算 SVG 折线与柔雾面积路径。 */
function buildSparklinePaths(
  values: readonly number[],
  width: number,
  height: number,
  minCeiling: number,
): { readonly linePath: string; readonly areaPath: string; readonly lastX: number; readonly lastY: number } | null {
  if (values.length < 2) return null;
  const padY = 2.5;
  const usableH = Math.max(4, height - padY * 2);
  let peak = minCeiling;
  for (const v of values) {
    if (Number.isFinite(v) && v > peak) peak = v;
  }
  if (peak <= 0) peak = 1;

  const stepX = width / Math.max(1, values.length - 1);
  const points: Array<{ readonly x: number; readonly y: number }> = values.map((v, i) => {
    const clamped = Number.isFinite(v) && v > 0 ? v : 0;
    const x = i * stepX;
    const y = padY + usableH * (1 - Math.min(1, clamped / peak));
    return { x, y };
  });

  // 使用平滑二次中点插值（Quadratic Midpoint），兼顾零抖动与真实拐点
  let line = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const xc = (points[i].x + points[i + 1].x) / 2;
    const yc = (points[i].y + points[i + 1].y) / 2;
    line += ` Q ${points[i].x.toFixed(1)} ${points[i].y.toFixed(1)} ${xc.toFixed(1)} ${yc.toFixed(1)}`;
  }
  const last = points[points.length - 1];
  line += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;

  const area = `${line} L ${last.x.toFixed(1)} ${height.toFixed(1)} L ${points[0].x.toFixed(1)} ${height.toFixed(1)} Z`;
  return { linePath: line, areaPath: area, lastX: last.x, lastY: last.y };
}

/**
 * `[Renderer]` 轻量实时微折线 SVG（带柔底渐变与末帧呼吸圆点）。
 */
export const SparklineSvg: React.FC<SparklineSvgProps> = React.memo(
  ({ values, colorVar, width = 180, height = 26, minCeiling = 1, className }) => {
    const gradId = React.useId();
    const geom = React.useMemo(
      () => buildSparklinePaths(values, width, height, minCeiling),
      [height, minCeiling, values, width],
    );

    if (!geom) {
      return (
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
          className={cn('block w-full overflow-visible', className)}
          style={{ height }}
        >
          <line
            x1={0}
            y1={height - 3}
            x2={width}
            y2={height - 3}
            stroke="var(--monitor-track-bg)"
            strokeWidth={1.25}
            strokeDasharray="3 3"
          />
        </svg>
      );
    }

    return (
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        aria-hidden="true"
        className={cn('block w-full overflow-visible', className)}
        style={{ height }}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={colorVar} stopOpacity={0.22} />
            <stop offset="100%" stopColor={colorVar} stopOpacity={0} />
          </linearGradient>
        </defs>
        <path d={geom.areaPath} fill={`url(#${gradId})`} />
        <path
          d={geom.linePath}
          fill="none"
          stroke={colorVar}
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        <circle cx={geom.lastX} cy={geom.lastY} r={2} fill={colorVar} />
      </svg>
    );
  },
);
SparklineSvg.displayName = 'SparklineSvg';
