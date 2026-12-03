import * as React from 'react';
import { IconBase, type IconBaseProps } from './IconBase';

// ==============================
// 导出 Props 类型与品牌徽标组件
// ==============================

/**
 * `[Renderer]` 幽篁（Verdor）品牌徽标图标属性。
 *
 * @remarks
 * 基于 {@link IconBaseProps} 并固定内置 `viewBox` 与竹叶矢量内容。
 */
export type VerdorBrandIconProps = Omit<IconBaseProps, 'children' | 'viewBox'>;

/**
 * `[Renderer]` 幽篁（Verdor）渐变竹叶品牌徽标图标。
 *
 * @remarks
 * 基于 {@link IconBase} 封装，内部使用 `React.useId()` 为 `<linearGradient>` 生成
 * 唯一标识，避免同屏渲染多个品牌徽标时发生 SVG ID 冲突；支持 `ref` 透传至 `<svg>`。
 *
 * @defaultValue `size = 20`
 *
 * @example
 * ```tsx
 * <VerdorBrandIcon size={24} label="幽篁桌面端" />
 * ```
 */
export const VerdorBrandIcon = React.forwardRef<SVGSVGElement, VerdorBrandIconProps>(
  ({ size = 20, ...props }, ref) => {
    const gradId = React.useId();
    return (
      <IconBase ref={ref} size={size} viewBox="0 0 24 24" {...props}>
        <defs>
          <linearGradient id={gradId} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#4da67e" />
            <stop offset="100%" stopColor="#2d6a4f" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="20" height="20" rx="6" fill={`url(#${gradId})`} />
        <path
          d="M12 5.75V18.25M12 10.6C14.6 9.9 16.2 8.2 16.9 6.5C14.7 6.9 13 8.1 12 10.6ZM12 13.7C9.4 13 7.8 11.3 7.1 9.6C9.3 10 11 11.2 12 13.7Z"
          stroke="#faf9f5"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </IconBase>
    );
  },
);
VerdorBrandIcon.displayName = 'VerdorBrandIcon';
