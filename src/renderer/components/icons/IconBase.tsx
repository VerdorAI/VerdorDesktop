/**
 * `[Renderer]` 多色自定义 SVG 图标容器基座（保留内部多色填充与渐变，严禁覆写为单一 `currentColor`）。
 */

import * as React from 'react';
import { cn } from '@/lib/utils';

// ==============================
// 导出 Props 类型与基础图标组件
// ==============================

/**
 * `[Renderer]` 多色 SVG 图标容器属性。
 *
 * @remarks
 * 继承标准 SVG 元素属性并剔除 `width`、`height` 与 `children`，
 * 统一通过 {@link IconBaseProps.size | size} 同步控制宽高。
 */
export interface IconBaseProps
  extends Omit<React.SVGProps<SVGSVGElement>, 'width' | 'height' | 'children'> {
  /**
   * 图标宽高尺寸（像素数值或 CSS 长度字符串）。
   *
   * @defaultValue 20
   */
  size?: number | string;

  /**
   * SVG 坐标系视图框定义。
   *
   * @defaultValue '0 0 24 24'
   */
  viewBox?: string;

  /**
   * 无障碍文本标签；提供时设置 `role="img"` 与 `aria-label`，
   * 省略时自动标记 `aria-hidden="true"` 视为纯装饰图标。
   */
  label?: string;

  /** 内部多色矢量路径、渐变定义与图形节点。 */
  children: React.ReactNode;
}

/**
 * `[Renderer]` 多色 SVG 图标基础包装容器。
 *
 * @remarks
 * 严格保留内部填充、描边与 `<linearGradient>` 等原始多色色彩，不强制施加
 * `currentColor` 覆盖；支持 React 19 / `forwardRef` 透传底层 `<svg>` 元素引用。
 *
 * @example
 * ```tsx
 * <IconBase size={20} label="状态徽标">
 *   <circle cx="12" cy="12" r="9" fill="#2d4a6b" />
 * </IconBase>
 * ```
 */
export const IconBase = React.forwardRef<SVGSVGElement, IconBaseProps>(
  ({ size = 20, viewBox = '0 0 24 24', label, className, children, ...props }, ref) => (
    <svg
      ref={ref}
      width={size}
      height={size}
      viewBox={viewBox}
      fill="none"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn('inline-block shrink-0 select-none', className)}
      {...props}
    >
      {children}
    </svg>
  ),
);
IconBase.displayName = 'IconBase';
