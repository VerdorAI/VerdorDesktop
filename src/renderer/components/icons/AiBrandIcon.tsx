/**
 * `[Renderer]` 基于 `@lobehub/icons-static-svg` 的双通道 AI 品牌图标渲染组件。
 *
 * @remarks
 * 实现 `design/0026` 确立的双通道隔离渲染架构：
 * - **Tier 0 幽篁原生**：`bamboo` 委托本地原生 React SVG 组件；
 * - **多色标（`*-color.svg`）**：使用 `<img>` 独立 SVG 文档上下文渲染，100% 免疫同屏多实例
 *   `<linearGradient>` / `<mask>` DOM ID 碰撞，且零脚本解析风险；
 * - **单色标（`*.svg`）**：使用 CSS `mask-image` + `background-color: currentColor` 渲染，
 *   在各配色明暗主题下自动跟随前景语义色；
 * - **Tier 2 长尾按需**：同步展示轻量兜底占位，异步加载就绪后原地切入并带防串台取消守卫。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import { cn } from '@/lib/utils';
import {
  getAiBrandAsset,
  getSyncBrandRenderAsset,
  loadBrandRenderAsset,
  type AiBrandId,
  type AiBrandVariant,
  type ResolvedBrandRenderAsset,
} from './aiBrandRegistry';
import { resolveAiBrandId, resolveModelBrandId } from './aiBrandResolver';
import { BambooHarnessIcon, GenericHarnessIcon } from './NativeHarnessIcons';

// ==============================
// 导出组件属性契约
// ==============================

/**
 * {@link AiBrandIcon} 的输入属性。
 */
export interface AiBrandIconProps {
  /** 显式品牌 ID 或别名（优先级最高）。 */
  readonly brand?: AiBrandId | string | null;
  /** 可选预解析的规范品牌 ID（由列表热路径提前算好，跳过每行重复 `resolveAiBrandId` 匹配）。 */
  readonly resolvedBrandId?: AiBrandId | null;
  /** 具名智能体或模型服务商 ID。 */
  readonly providerId?: string | null;
  /** 底层 Proto `HarnessKind` 枚举或短别名。 */
  readonly harnessKind?: string | null;
  /** 模型 ID 或复合值。 */
  readonly modelId?: string | null;
  /** 可选协议风格提示。 */
  readonly apiStyle?: string | null;
  /** 是否允许回退至协议风格推断（默认 `false`）。 */
  readonly fallbackToApiStyle?: boolean;
  /**
   * 图标视觉变体：
   * - `'color'`：优先官方多色标，无多色标时自动切换单色 `currentColor` 通道；
   * - `'mono'`：强制单色 `currentColor` 通道（适合低噪状态栏与协议小标）。
   *
   * @defaultValue 'color'
   */
  readonly variant?: AiBrandVariant;
  /**
   * 图标视觉尺寸（像素）。
   *
   * @defaultValue 16
   */
  readonly size?: number;
  /**
   * 是否套用统一光学方框容器，使无底标与自带圆角底板的原生图标（`Bamboo`）
   * 在列表或矩阵表头并排时保持视觉体量一致。
   *
   * @defaultValue false
   */
  readonly framed?: boolean;
  /** 无障碍文本标签；省略时自动设置 `aria-hidden="true"`。 */
  readonly label?: string;
  /** 未知品牌兜底显示名（用于生成首字母圆角徽章）。 */
  readonly fallbackName?: string;
  /**
   * 未知品牌时的兜底样式：
   * - `'initial'`：低饱和度等宽首字母圆角徽章（默认）；
   * - `'generic'`：通用引擎图标 {@link GenericHarnessIcon}；
   * - `'none'`：不渲染任何节点（适合模型列表中未知私有自定义模型）。
   *
   * @defaultValue 'initial'
   */
  readonly fallbackKind?: 'initial' | 'generic' | 'none';
  /** 附加样式类名。 */
  readonly className?: string;
}

/**
 * {@link ModelBrandIcon} 的输入属性（专用于候选模型列表行）。
 */
export interface ModelBrandIconProps
  extends Omit<AiBrandIconProps, 'brand' | 'harnessKind' | 'fallbackKind'> {
  /** 候选模型值或模型 ID（优先按模型家族解析）。 */
  readonly modelId?: string | null;
  /** 可选所属服务商 ID（模型名未命中家族时兜底）。 */
  readonly modelProvider?: string | null;
  /** 未知模型兜底模式；默认 `'none'` 保持列表克制整洁。 */
  readonly fallbackKind?: 'initial' | 'generic' | 'none';
}

// ==============================
// 私有渲染辅助函数
// ==============================

function toSafeCssUrl(url: string): string {
  return `url("${url.replace(/["\\]/g, '\\$&')}")`;
}

function renderFallbackNode(
  fallbackKind: 'initial' | 'generic' | 'none',
  size: number,
  fallbackName: string | undefined,
  label: string | undefined,
  className: string | undefined,
): React.ReactElement | null {
  if (fallbackKind === 'none') return null;

  if (fallbackKind === 'generic') {
    return (
      <span
        data-slot="ai-brand-icon"
        data-brand-id="fallback"
        data-render-mode="fallback"
        className={className ? cn(NATIVE_WRAP_CLASS, className) : NATIVE_WRAP_CLASS}
      >
        <GenericHarnessIcon size={size} label={label} />
      </span>
    );
  }

  const initial = (fallbackName?.trim()[0] || 'A').toUpperCase();
  return (
    <span
      data-slot="ai-brand-icon"
      data-brand-id="fallback"
      data-render-mode="fallback"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(9, Math.round(size * 0.56)),
      }}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center rounded-sm border border-border/80 bg-muted font-mono font-semibold leading-none text-foreground/85',
        className,
      )}
    >
      {initial}
    </span>
  );
}

// ==============================
// 导出双通道 AI 品牌图标与模型家族图标组件
// ==============================

/**
 * `[Renderer]` 统一 AI 品牌、智能体、服务商与协议图标渲染组件。
 *
 * @example
 * ```tsx
 * <AiBrandIcon providerId="claude-code" size={16} framed />
 * <AiBrandIcon brand="mcp" variant="mono" size={16} className="text-emphasis" />
 * ```
 */
export const AiBrandIcon: React.FC<AiBrandIconProps> = React.memo(function AiBrandIcon({
  brand,
  resolvedBrandId,
  providerId,
  harnessKind,
  modelId,
  apiStyle,
  fallbackToApiStyle = false,
  variant = 'color',
  size = 16,
  framed = false,
  label,
  fallbackName,
  fallbackKind = 'initial',
  className,
}) {
  const brandId = React.useMemo(
    () =>
      resolvedBrandId !== undefined
        ? resolvedBrandId
        : resolveAiBrandId({
            brand,
            providerId,
            harnessKind,
            modelId,
            apiStyle,
            fallbackToApiStyle,
          }),
    [apiStyle, brand, fallbackToApiStyle, harnessKind, modelId, providerId, resolvedBrandId],
  );

  return (
    <AiBrandIconCore
      brandId={brandId}
      variant={variant}
      size={size}
      framed={framed}
      label={label}
      fallbackName={fallbackName ?? providerId ?? modelId ?? undefined}
      fallbackKind={fallbackKind}
      className={className}
    />
  );
});
AiBrandIcon.displayName = 'AiBrandIcon';

/**
 * `[Renderer]` 专用于候选模型列表行的模型家族品牌图标。
 *
 * @remarks
 * 优先根据 `modelId` 识别真实模型家族（如 `openrouter/anthropic/claude-sonnet-4` 显示 Claude 标），
 * 未知自定义私有模型默认不渲染首字母方块以维持列表克制与视觉整洁。
 */
export const ModelBrandIcon: React.FC<ModelBrandIconProps> = React.memo(function ModelBrandIcon({
  modelId,
  modelProvider,
  providerId,
  variant = 'color',
  size = 14,
  framed = false,
  label,
  fallbackName,
  fallbackKind = 'none',
  className,
}) {
  const brandId = React.useMemo(
    () => resolveModelBrandId(modelId, modelProvider ?? providerId),
    [modelId, modelProvider, providerId],
  );

  return (
    <AiBrandIconCore
      brandId={brandId}
      variant={variant}
      size={size}
      framed={framed}
      label={label}
      fallbackName={fallbackName ?? modelId ?? undefined}
      fallbackKind={fallbackKind}
      className={className}
    />
  );
});
ModelBrandIcon.displayName = 'ModelBrandIcon';

// ==============================
// 内部核心双通道渲染实现
// ==============================

interface AiBrandIconCoreProps {
  readonly brandId: AiBrandId | null;
  readonly variant: AiBrandVariant;
  readonly size: number;
  readonly framed: boolean;
  readonly label?: string;
  readonly fallbackName?: string;
  readonly fallbackKind: 'initial' | 'generic' | 'none';
  readonly className?: string;
}

const NATIVE_WRAP_CLASS = 'inline-flex shrink-0 items-center justify-center';
const IMG_BASE_CLASS = 'inline-block shrink-0 select-none object-contain';
const IMG_RING_CLASS = 'inline-block shrink-0 select-none object-contain rounded-[22%] ring-1 ring-inset ring-border/70';
const IMG_DARK_HIDDEN_CLASS = 'inline-block shrink-0 select-none object-contain dark:hidden';
const IMG_DARK_HIDDEN_RING_CLASS = 'inline-block shrink-0 select-none object-contain dark:hidden rounded-[22%] ring-1 ring-inset ring-border/70';
const MASK_BASE_CLASS = 'inline-block shrink-0 select-none';
const DUAL_WRAP_CLASS = 'inline-flex shrink-0 select-none items-center justify-center';

const AiBrandIconCore: React.FC<AiBrandIconCoreProps> = React.memo(function AiBrandIconCore({
  brandId,
  variant,
  size,
  framed,
  label,
  fallbackName,
  fallbackKind,
  className,
}) {
  const syncAsset = React.useMemo<ResolvedBrandRenderAsset | null>(
    () => (brandId ? getSyncBrandRenderAsset(brandId, variant) : null),
    [brandId, variant],
  );

  const [lazyState, setLazyState] = React.useState<{
    readonly key: string;
    readonly asset: ResolvedBrandRenderAsset | null;
  } | null>(null);

  const requestKey = brandId ? `${brandId}:${variant}` : '';

  React.useEffect(() => {
    if (!brandId || syncAsset) return;
    const entry = getAiBrandAsset(brandId);
    if (entry.tier !== 2) return;

    let cancelled = false;
    void loadBrandRenderAsset(brandId, variant).then((loaded) => {
      if (cancelled) return;
      setLazyState({ key: requestKey, asset: loaded });
    });

    return () => {
      cancelled = true;
    };
  }, [brandId, requestKey, syncAsset, variant]);

  if (!brandId) {
    return renderFallbackNode(fallbackKind, size, fallbackName, label, className);
  }

  const entry = getAiBrandAsset(brandId);

  // Tier 0：幽篁原生组件（Bamboo）
  if (entry.tier === 0) {
    return (
      <span
        data-slot="ai-brand-icon"
        data-brand-id={brandId}
        data-render-mode="native"
        className={className ? cn(NATIVE_WRAP_CLASS, className) : NATIVE_WRAP_CLASS}
      >
        <BambooHarnessIcon size={size} label={label} />
      </span>
    );
  }

  const resolvedAsset =
    syncAsset ?? (lazyState && lazyState.key === requestKey ? lazyState.asset : null);

  if (!resolvedAsset) {
    // Tier 2 异步加载中或加载失败时的静默无缝兜底（保持零布局偏移）
    return renderFallbackNode(
      fallbackKind,
      size,
      fallbackName ?? entry.displayName,
      label,
      className,
    );
  }

  const innerSize = framed ? Math.max(10, Math.round(size * 0.72)) : size;
  // 列表小图标（<= 20px）使用同步解码避免虚拟列表滚入首帧延后二次光栅补绘（BUG 0191）
  const imgDecoding: 'sync' | 'async' = innerSize <= 20 ? 'sync' : 'async';

  const renderMaskSpan = (maskUrl: string, extraClassName?: string, attachSlot = true) => {
    const cssMaskUrl = toSafeCssUrl(maskUrl);
    return (
      <span
        role={label ? 'img' : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
        data-slot={attachSlot && !framed ? 'ai-brand-icon' : undefined}
        data-brand-id={attachSlot && !framed ? brandId : undefined}
        data-render-mode="mask"
        style={{
          width: innerSize,
          height: innerSize,
          backgroundColor: 'currentColor',
          maskImage: cssMaskUrl,
          WebkitMaskImage: cssMaskUrl,
          maskRepeat: 'no-repeat',
          WebkitMaskRepeat: 'no-repeat',
          maskPosition: 'center',
          WebkitMaskPosition: 'center',
          maskSize: 'contain',
          WebkitMaskSize: 'contain',
        }}
        className={extraClassName ? cn(MASK_BASE_CLASS, extraClassName) : MASK_BASE_CLASS}
      />
    );
  };

  const glyphNode =
    resolvedAsset.mode === 'img' && resolvedAsset.darkMonoUrl ? (
      <span
        data-slot={framed ? undefined : 'ai-brand-icon'}
        data-brand-id={framed ? undefined : brandId}
        data-render-mode={framed ? undefined : 'img'}
        style={{ width: innerSize, height: innerSize }}
        className={!framed && className ? cn(DUAL_WRAP_CLASS, className) : DUAL_WRAP_CLASS}
      >
        <img
          src={resolvedAsset.url}
          width={innerSize}
          height={innerSize}
          alt={label ?? ''}
          aria-hidden={label ? undefined : true}
          draggable={false}
          decoding={imgDecoding}
          style={{ width: innerSize, height: innerSize }}
          className={resolvedAsset.needsLightRing ? IMG_DARK_HIDDEN_RING_CLASS : IMG_DARK_HIDDEN_CLASS}
        />
        {renderMaskSpan(resolvedAsset.darkMonoUrl, 'hidden dark:inline-block', false)}
      </span>
    ) : resolvedAsset.mode === 'img' ? (
      <img
        src={resolvedAsset.url}
        width={innerSize}
        height={innerSize}
        alt={label ?? ''}
        aria-hidden={label ? undefined : true}
        draggable={false}
        decoding={imgDecoding}
        data-slot={framed ? undefined : 'ai-brand-icon'}
        data-brand-id={framed ? undefined : brandId}
        data-render-mode={framed ? undefined : 'img'}
        style={{ width: innerSize, height: innerSize }}
        className={
          !framed && className
            ? cn(resolvedAsset.needsLightRing ? IMG_RING_CLASS : IMG_BASE_CLASS, className)
            : resolvedAsset.needsLightRing
              ? IMG_RING_CLASS
              : IMG_BASE_CLASS
        }
      />
    ) : (
      renderMaskSpan(resolvedAsset.url, !framed ? className : undefined)
    );

  if (!framed) {
    return glyphNode;
  }

  return (
    <span
      data-slot="ai-brand-icon"
      data-brand-id={brandId}
      data-render-mode={resolvedAsset.mode}
      style={{ width: size, height: size }}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center rounded-sm border border-border/65 bg-muted/45 text-foreground',
        className,
      )}
    >
      {glyphNode}
    </span>
  );
});
