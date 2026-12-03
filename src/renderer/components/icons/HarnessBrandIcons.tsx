import * as React from 'react';
import { IconBase, type IconBaseProps } from './IconBase';

// ==============================
// 导出类型与独立品牌图标原语
// ==============================

/**
 * `[Renderer]` 单个 Agent Harness 品牌图标通用属性。
 */
export type HarnessIconProps = Omit<IconBaseProps, 'children' | 'viewBox'>;

/**
 * `[Renderer]` 支持解析的 Harness 类型标识，兼容 Proto 枚举名与短别名。
 *
 * @remarks
 * 末尾保留 `(string & {})` 以兼顾 IDE 自动补全与未来新增 Harness 扩展名；
 * 未知字符串统一回退至 {@link GenericHarnessIcon}。
 */
export type HarnessIconKind =
  | 'HARNESS_KIND_BAMBOO'
  | 'HARNESS_KIND_CLAUDE_CODE'
  | 'HARNESS_KIND_CODEX'
  | 'HARNESS_KIND_PI'
  | 'HARNESS_KIND_ACP'
  | 'HARNESS_KIND_ANTIGRAVITY'
  | 'HARNESS_KIND_UNSPECIFIED'
  | 'bamboo'
  | 'claude'
  | 'claude_code'
  | 'codex'
  | 'pi'
  | 'generic'
  | (string & {});

/**
 * `[Renderer]` Bamboo（竹节）Harness 多色品牌图标。
 *
 * @defaultValue `size = 18`
 */
export const BambooHarnessIcon = React.forwardRef<SVGSVGElement, HarnessIconProps>(
  ({ size = 18, ...props }, ref) => {
    const gradId = React.useId();
    return (
      <IconBase ref={ref} size={size} viewBox="0 0 24 24" {...props}>
        <defs>
          <linearGradient id={gradId} x1="3" y1="2" x2="21" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#52b788" />
            <stop offset="100%" stopColor="#2d6a4f" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="20" height="20" rx="6" fill={`url(#${gradId})`} />
        <path d="M12 5.5V18.5" stroke="#faf9f5" strokeWidth="1.8" strokeLinecap="round" />
        <path d="M9.6 9.5H14.4M9.6 14.5H14.4" stroke="#d8f3dc" strokeWidth="1.35" strokeLinecap="round" />
        <path d="M12 9.4C14.4 8.6 16.1 7.3 17 5.9C15 6.2 13.2 7.4 12 9.4Z" fill="#faf9f5" />
        <path d="M12 14.4C9.6 13.6 7.9 12.3 7 10.9C9 11.2 10.8 12.4 12 14.4Z" fill="#d8f3dc" />
      </IconBase>
    );
  },
);
BambooHarnessIcon.displayName = 'BambooHarnessIcon';

/**
 * `[Renderer]` Claude Code Harness 多色品牌图标。
 *
 * @defaultValue `size = 18`
 */
export const ClaudeHarnessIcon = React.forwardRef<SVGSVGElement, HarnessIconProps>(
  ({ size = 18, ...props }, ref) => {
    const gradId = React.useId();
    return (
      <IconBase ref={ref} size={size} viewBox="0 0 24 24" {...props}>
        <defs>
          <linearGradient id={gradId} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#e08a5e" />
            <stop offset="100%" stopColor="#c4663b" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="20" height="20" rx="6" fill={`url(#${gradId})`} />
        <path
          d="M12 5.5V18.5M5.5 12H18.5M7.4 7.4L16.6 16.6M16.6 7.4L7.4 16.6"
          stroke="#fdf8f3"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <circle cx="12" cy="12" r="2.2" fill="#f7decb" />
      </IconBase>
    );
  },
);
ClaudeHarnessIcon.displayName = 'ClaudeHarnessIcon';

/**
 * `[Renderer]` Codex CLI Harness 多色品牌图标。
 *
 * @defaultValue `size = 18`
 */
export const CodexHarnessIcon = React.forwardRef<SVGSVGElement, HarnessIconProps>(
  ({ size = 18, ...props }, ref) => {
    const gradId = React.useId();
    return (
      <IconBase ref={ref} size={size} viewBox="0 0 24 24" {...props}>
        <defs>
          <linearGradient id={gradId} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#4e7a9e" />
            <stop offset="100%" stopColor="#2e4f6e" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="20" height="20" rx="6" fill={`url(#${gradId})`} />
        <path
          d="M8 9.2L11.2 12L8 14.8"
          stroke="#f5f8fb"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M12.5 15H16.5" stroke="#9dd1f0" strokeWidth="1.8" strokeLinecap="round" />
      </IconBase>
    );
  },
);
CodexHarnessIcon.displayName = 'CodexHarnessIcon';

/**
 * `[Renderer]` Pi Agent Harness 多色品牌图标。
 *
 * @defaultValue `size = 18`
 */
export const PiHarnessIcon = React.forwardRef<SVGSVGElement, HarnessIconProps>(
  ({ size = 18, ...props }, ref) => {
    const gradId = React.useId();
    return (
      <IconBase ref={ref} size={size} viewBox="0 0 24 24" {...props}>
        <defs>
          <linearGradient id={gradId} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#d49b4b" />
            <stop offset="100%" stopColor="#9e6b24" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="20" height="20" rx="6" fill={`url(#${gradId})`} />
        <path
          d="M7 8.5H17M10 8.5V16.2C10 16.9 9.5 17.4 8.8 17.5M14.2 8.5V15.6C14.2 16.8 15 17.4 16.2 17.1"
          stroke="#fbf8f1"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </IconBase>
    );
  },
);
PiHarnessIcon.displayName = 'PiHarnessIcon';

/**
 * `[Renderer]` 通用 / 未知 Harness 兜底多色图标。
 *
 * @defaultValue `size = 18`
 */
export const GenericHarnessIcon = React.forwardRef<SVGSVGElement, HarnessIconProps>(
  ({ size = 18, ...props }, ref) => {
    const gradId = React.useId();
    return (
      <IconBase ref={ref} size={size} viewBox="0 0 24 24" {...props}>
        <defs>
          <linearGradient id={gradId} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#7c7a72" />
            <stop offset="100%" stopColor="#52504a" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="20" height="20" rx="6" fill={`url(#${gradId})`} />
        <circle cx="9.2" cy="9.2" r="2" fill="#f2f1ec" />
        <circle cx="14.8" cy="14.8" r="2" fill="#d3d1c9" />
        <path
          d="M11.2 9.2H14.8V12.8M12.8 14.8H9.2V11.2"
          stroke="#faf9f5"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </IconBase>
    );
  },
);
GenericHarnessIcon.displayName = 'GenericHarnessIcon';

// ==============================
// 品牌映射解析与统一分发组件
// ==============================

/**
 * `[Renderer]` Harness 品牌图标组件构造器类型（支持透传 `ref` 至 `<svg>`）。
 */
export type HarnessIconComponent = React.ForwardRefExoticComponent<
  HarnessIconProps & React.RefAttributes<SVGSVGElement>
>;

/**
 * `[Renderer]` 将 Proto `HarnessKind` 枚举值或短别名映射为对应的多色品牌图标组件。
 *
 * @param kind - Harness 类型字符串、`null` 或 `undefined`
 * @returns 匹配的品牌图标组件引用；未识别或为空时返回 {@link GenericHarnessIcon}
 */
export function getHarnessBrandIcon(kind?: HarnessIconKind | null): HarnessIconComponent {
  const normalized = (kind ?? '').toLowerCase();
  if (normalized.includes('bamboo')) return BambooHarnessIcon;
  if (normalized.includes('claude')) return ClaudeHarnessIcon;
  if (normalized.includes('codex')) return CodexHarnessIcon;
  if (normalized === 'pi' || normalized.endsWith('_pi') || normalized.includes('pi_')) {
    return PiHarnessIcon;
  }
  return GenericHarnessIcon;
}

/**
 * `[Renderer]` 动态分发组件 {@link HarnessBrandIcon} 的属性。
 */
export interface HarnessBrandIconProps extends HarnessIconProps {
  /** 要渲染的 Harness 类型标识或短别名；为空时回退为通用图标。 */
  kind?: HarnessIconKind | null;
}

/**
 * `[Renderer]` 按 {@link HarnessBrandIconProps.kind | kind} 自动分发的 Harness 多色品牌图标。
 *
 * @remarks
 * 内部通过 {@link getHarnessBrandIcon} 解析目标图标组件，并完整透传 `ref` 与其余 SVG 属性。
 *
 * @example
 * ```tsx
 * <HarnessBrandIcon kind="HARNESS_KIND_CLAUDE_CODE" size={18} />
 * ```
 */
export const HarnessBrandIcon = React.forwardRef<SVGSVGElement, HarnessBrandIconProps>(
  ({ kind, ...props }, ref) => {
    const Icon = getHarnessBrandIcon(kind);
    return <Icon ref={ref} {...props} />;
  },
);
HarnessBrandIcon.displayName = 'HarnessBrandIcon';
