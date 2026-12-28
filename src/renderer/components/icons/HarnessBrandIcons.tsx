/**
 * `[Renderer]` Agent Harness 品牌图标统一分发入口。
 *
 * @remarks
 * 透出原生 SVG 原语（{@link BambooHarnessIcon}、{@link PiHarnessIcon}、{@link GenericHarnessIcon}
 * 及存量兼容原语），并将 {@link HarnessBrandIcon} 委托至 {@link AiBrandIcon} 以统一接入
 * `@lobehub/icons-static-svg` 品牌图标体系。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import { AiBrandIcon } from './AiBrandIcon';
import type { AiBrandId, AiBrandVariant } from './aiBrandRegistry';
import type { HarnessIconKind } from './NativeHarnessIcons';

export {
  BambooHarnessIcon,
  ClaudeHarnessIcon,
  CodexHarnessIcon,
  GenericHarnessIcon,
  PiHarnessIcon,
  getHarnessBrandIcon,
  type HarnessIconComponent,
  type HarnessIconKind,
  type HarnessIconProps,
} from './NativeHarnessIcons';

// ==============================
// 导出动态分发 Harness 品牌图标组件
// ==============================

/**
 * `[Renderer]` 动态分发组件 {@link HarnessBrandIcon} 的属性。
 */
export interface HarnessBrandIconProps {
  /** 要渲染的 Harness 类型标识或短别名；为空时回退为通用图标。 */
  readonly kind?: HarnessIconKind | null;
  /** 可选具名智能体 / Provider ID（用于精确区分 `gemini`、`opencode`、`cursor` 等品牌）。 */
  readonly providerId?: string | null;
  /** 可选显式品牌图标键（优先于 `providerId` 推断）。 */
  readonly iconKey?: string | null;
  /** 可选预解析的规范品牌 ID（由列表热路径透传，跳过重复 `resolveAiBrandId` 推断）。 */
  readonly resolvedBrandId?: AiBrandId | null;
  /** 图标宽高尺寸（像素）。 @defaultValue 18 */
  readonly size?: number;
  /** 视觉变体：默认 `'color'` 优先彩标，低噪状态栏可选 `'mono'`。 @defaultValue 'color' */
  readonly variant?: AiBrandVariant;
  /** 是否使用统一光学方框容器。 @defaultValue false */
  readonly framed?: boolean;
  /** 无障碍文本标签。 */
  readonly label?: string;
  /** 附加样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 按 {@link HarnessBrandIconProps.providerId | providerId} 与
 * {@link HarnessBrandIconProps.kind | kind} 自动分发的 Harness 品牌图标。
 *
 * @example
 * ```tsx
 * <HarnessBrandIcon kind="HARNESS_KIND_CLAUDE_CODE" size={18} />
 * <HarnessBrandIcon kind="HARNESS_KIND_ACP" providerId="gemini-cli" size={18} />
 * ```
 */
export const HarnessBrandIcon: React.FC<HarnessBrandIconProps> = React.memo(function HarnessBrandIcon({
  kind,
  providerId,
  iconKey,
  resolvedBrandId,
  size = 18,
  variant = 'color',
  framed = false,
  label,
  className,
}) {
  return (
    <AiBrandIcon
      brand={iconKey}
      resolvedBrandId={resolvedBrandId}
      providerId={providerId}
      harnessKind={kind}
      size={size}
      variant={variant}
      framed={framed}
      label={label}
      fallbackKind="generic"
      className={className}
    />
  );
});
HarnessBrandIcon.displayName = 'HarnessBrandIcon';
