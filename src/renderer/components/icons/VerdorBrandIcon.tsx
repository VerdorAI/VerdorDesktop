/**
 * `[Renderer]` 幽篁（Verdor）官方超椭圆品牌徽标图标组件（`spec/0004`、`design/0007`）。
 */

import * as React from 'react';
import verdorLogoUrl from '@/assets/icons/verdor-logo.png';
import { IconBase, type IconBaseProps } from './IconBase';

// ==============================
// 导出 Props 类型与品牌徽标组件
// ==============================

/**
 * `[Renderer]` 幽篁（Verdor）品牌徽标图标属性。
 *
 * @remarks
 * 基于 {@link IconBaseProps} 并固定内置 `viewBox` 与品牌视觉图形载体。
 */
export type VerdorBrandIconProps = Omit<IconBaseProps, 'children' | 'viewBox'>;

/**
 * `[Renderer]` 幽篁（Verdor）官方品牌徽标图标。
 *
 * @remarks
 * 基于 {@link IconBase} 封装，渲染自标准超椭圆透明底品牌图标资产（`@/assets/icons/verdor-logo.png`），
 * 保持在桌面侧栏（`20px`）、欢迎舞台（`38px`）与连接页（`18px`–`24px`）全场景下的色彩与圆角一致；
 * 支持 `ref` 透传至底层 `<svg>` 元素。
 *
 * @defaultValue `size = 20`
 *
 * @example
 * ```tsx
 * <VerdorBrandIcon size={24} label="幽篁桌面端" />
 * ```
 */
export const VerdorBrandIcon = React.forwardRef<SVGSVGElement, VerdorBrandIconProps>(
  ({ size = 20, ...props }, ref) => (
    <IconBase ref={ref} size={size} viewBox="0 0 24 24" {...props}>
      <image
        href={verdorLogoUrl}
        x="0"
        y="0"
        width="24"
        height="24"
        preserveAspectRatio="xMidYMid meet"
      />
    </IconBase>
  ),
);
VerdorBrandIcon.displayName = 'VerdorBrandIcon';
