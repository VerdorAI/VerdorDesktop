/**
 * `[Renderer]` 开放幽篁无框布局与导航 SDUI 原语（`toolbar` / `segmented`）及紧凑列表聚合导出。
 *
 * @remarks
 * 承接 `design/0078` 与 `spec/0005` / `spec/0007` / `spec/0008`：
 * - 100% 消费双主题语义 CSS 变量，零硬编码色值、零 `transition-all`、零业务插件 ID 特判；
 * - `toolbar` 提供 `h-9`（compact）/ `h-10`（sheet）仅底发丝线无框顶栏；
 * - `segmented` 封装宿主 {@link SegmentedControl}，默认采用无框平铺自适应态（`tone="flat"`、`layout="adaptive"`）
 *   将外层容器样式与边距交由宿主 `div` 适配（避免嵌套盒框），同时保留连贯 Hover 滑板与丝绒弹簧 Active 滑块动效，
 *   支持 `clientOnly: true` 0ms 纯本地切页。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import type { PluginViewNodeDto } from '@shared/types/index';
import {
  SegmentedControl,
  type SegmentedControlLayout,
  type SegmentedControlRole,
  type SegmentedControlSize,
  type SegmentedControlTone,
} from '@/components/ui/segmented-control';
import { cn } from '@/lib/utils';
import { interpolateSafeText } from '../safeExpr';
import type { SduiNodeProps } from '../sduiStyles';
import { useSduiHostContext, type SduiActionHandler } from './context';
import { useSduiBlurTransition } from './SduiBlurTransition';

export { SduiCompactListNode, type SduiCompactListNodeProps } from './SduiCompactListNode';

const SDUI_SEGMENTED_TONES = new Set<SegmentedControlTone>([
  'default',
  'bordered',
  'sidebar',
  'primary',
  'surface',
  'flat',
]);

/** 解析 SDUI `segmented` / `tabs` 节点的色调变体；默认返回 `'flat'` 无框平铺态，避免嵌套盒框。 */
export function resolveSduiSegmentedTone(props: Record<string, unknown>): SegmentedControlTone {
  if (typeof props.tone === 'string' && SDUI_SEGMENTED_TONES.has(props.tone as SegmentedControlTone)) {
    return props.tone as SegmentedControlTone;
  }
  if (props.variant === 'boxed' || props.variant === 'contained') {
    return 'default';
  }
  return 'flat';
}

/** 解析 SDUI `segmented` / `tabs` 节点的布局模式；默认返回 `'adaptive'` 自适应平铺（顶栏或显式 `fullWidth: false` 时回落 `'inline'`）。 */
export function resolveSduiSegmentedLayout(
  props: Record<string, unknown>,
  inToolbar: boolean,
): SegmentedControlLayout {
  if (props.layout === 'grid' || props.layout === 'inline' || props.layout === 'adaptive') {
    return props.layout;
  }
  if (inToolbar || props.fullWidth === false) {
    return 'inline';
  }
  return 'adaptive';
}

const SduiToolbarContext = React.createContext(false);

/**
 * 读取当前节点是否正处于 {@link SduiToolbarNode} 无框顶栏内。
 *
 * @remarks
 * 顶栏本身已由底部发丝线与内容区隔离，子级按钮、选择器与角标据此自动切换为无框幽灵态，
 * 避免“框里套框”的视觉冗余。
 */
export function useSduiInToolbar(): boolean {
  return React.useContext(SduiToolbarContext);
}

// ==============================
// 导出无框顶栏与分段控制条属性契约
// ==============================

/**
 * {@link SduiToolbarNode} 无框顶栏属性。
 */
export interface SduiToolbarNodeProps {
  /** 视图节点定义。 */
  readonly node: PluginViewNodeDto;
  /** 已解析的 `propsJson` 字典。 */
  readonly props: Record<string, unknown>;
  /** 插值后的标签或标题文本。 */
  readonly titleText?: string;
  /** 子节点渲染内容。 */
  readonly children?: React.ReactNode;
}

/**
 * {@link SduiSegmentedNode} 无框分段控制条属性。
 */
export interface SduiSegmentedNodeProps extends Omit<SduiNodeProps, 'onAction'> {
  /** 动作派发回调。 */
  readonly onAction: SduiActionHandler;
  /** 已解析的 `propsJson` 字典。 */
  readonly props: Record<string, unknown>;
  /** 渲染激活子面板时的递归回调。 */
  readonly renderChildNode?: (child: PluginViewNodeDto, index: number) => React.ReactNode;
}

// ==============================
// 导出无框顶栏与分段控制条原语组件
// ==============================

/**
 * `[Renderer]` 渲染仅带底发丝线的无框工具顶栏（`kind: "toolbar"`）。
 */
export const SduiToolbarNode: React.FC<SduiToolbarNodeProps> = ({
  node,
  props,
  titleText,
  children,
}) => {
  const { slot, toolbarTrailing } = useSduiHostContext();
  const isSheetBar = slot === 'sheet' || props.variant === 'sheet' || props.size === 'sheet';
  const showHostTrailing = slot === 'compact' && Boolean(toolbarTrailing);

  const leadingContent =
    titleText && !React.Children.count(children) ? (
      <span className="truncate px-1 text-[12.5px] font-medium text-foreground">{titleText}</span>
    ) : (
      children
    );

  return (
    <SduiToolbarContext.Provider value={true}>
      <div
        data-sdui-node={node.id}
        data-sdui-kind="toolbar"
        className={cn(
          'flex shrink-0 items-center justify-between gap-1.5 border-b border-border/60 px-2 select-none',
          isSheetBar ? 'h-10' : 'h-9',
        )}
      >
        {showHostTrailing ? (
          <>
            <div className="flex min-w-0 flex-1 items-center gap-1.5">{leadingContent}</div>
            <div
              data-slot="sdui-toolbar-host-trailing"
              className="flex shrink-0 items-center"
            >
              {toolbarTrailing}
            </div>
          </>
        ) : (
          leadingContent
        )}
      </div>
    </SduiToolbarContext.Provider>
  );
};

/**
 * `[Renderer]` 渲染宿主同源丝绒分段控制条原语（`kind: "segmented"`）。
 */
export const SduiSegmentedNode: React.FC<SduiSegmentedNodeProps> = ({
  node,
  props,
  state,
  onStateChange,
  onAction,
  renderChildNode,
}) => {
  const stateKey = node.stateKey || `${node.id}_seg`;
  const rawOptions = Array.isArray(props.options)
    ? (props.options as Array<{
        value?: unknown;
        label?: unknown;
        count?: unknown;
        badge?: unknown;
        disabled?: unknown;
      }>)
    : [];
  const children = node.children ?? [];

  const options = React.useMemo(() => {
    if (rawOptions.length > 0) {
      return rawOptions
        .map((opt) => {
          const val = String(opt.value ?? '').trim();
          if (!val) return null;
          const labelText = interpolateSafeText(String(opt.label ?? val), state);
          const hasCount = typeof opt.count === 'number' && Number.isFinite(opt.count);
          const badgeText =
            typeof opt.badge === 'string' && opt.badge.trim() ? opt.badge.trim() : '';
          return {
            value: val,
            ariaLabel: labelText,
            disabled: Boolean(opt.disabled),
            dataAttributes: { 'data-sdui-segment': val },
            label:
              hasCount || badgeText ? (
                <span className="inline-flex items-center gap-1">
                  <span>{labelText}</span>
                  <span className="font-mono text-[10.5px] opacity-75 tabular-nums">
                    {hasCount ? String(opt.count) : badgeText}
                  </span>
                </span>
              ) : (
                labelText
              ),
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);
    }

    return children.map((ch) => {
      const text = interpolateSafeText(ch.label || ch.text || ch.id, state);
      return {
        value: ch.id,
        ariaLabel: text,
        dataAttributes: { 'data-sdui-segment': ch.id },
        label: text,
      };
    });
  }, [children, rawOptions, state]);

  const inToolbar = useSduiInToolbar();
  const rawValue = String(state[stateKey] ?? '').trim();
  const currentValue =
    rawValue && options.some((opt) => opt.value === rawValue)
      ? rawValue
      : (options[0]?.value ?? rawValue);
  const resolvedTone = resolveSduiSegmentedTone(props);
  const resolvedLayout = resolveSduiSegmentedLayout(props, inToolbar);
  const resolvedSize: SegmentedControlSize =
    props.size === 'xs' || props.size === 'sm' || props.size === 'md'
      ? props.size
      : inToolbar
        ? 'xs'
        : 'sm';
  const resolvedRole: SegmentedControlRole =
    props.role === 'group' || props.role === 'tablist' || props.role === 'radiogroup'
      ? props.role
      : children.length > 0
        ? 'tablist'
        : 'group';
  const isFlush = Boolean(props.flush) || inToolbar;

  const handleChange = React.useCallback(
    (nextVal: string) => {
      onStateChange(stateKey, nextVal);
      if (!node.clientOnly && node.actionId) {
        onAction({
          actionId: node.actionId,
          actionKind: node.actionKind || 'call_plugin_action',
          payloadJson: JSON.stringify({ value: nextVal, [stateKey]: nextVal }),
        });
      }
    },
    [node.actionId, node.actionKind, node.clientOnly, onAction, onStateChange, stateKey],
  );

  const activeChildPanel =
    children.length > 0 ? (children.find((ch) => ch.id === currentValue) ?? null) : null;
  const segmentedPanelBlurRef = useSduiBlurTransition<HTMLDivElement>(currentValue, {
    enabled: Boolean(activeChildPanel),
    radiusPx: 2.6,
    yPx: 0,
    fromOpacity: 0.34,
    durationMs: 200,
  });

  const useDynamicGrid = resolvedLayout === 'grid' && options.length > 1;
  const gridTrackStyle = React.useMemo<React.CSSProperties | undefined>(
    () =>
      useDynamicGrid
        ? ({
            '--sdui-seg-cols': String(options.length),
          } as React.CSSProperties)
        : undefined,
    [options.length, useDynamicGrid],
  );

  return (
    <div
      data-sdui-node={node.id}
      data-sdui-kind="segmented"
      style={gridTrackStyle}
      className={cn(
        resolvedLayout !== 'inline' && 'w-full',
        !activeChildPanel && 'shrink-0',
        'min-w-0',
        isFlush ? '' : 'px-2.5 py-1.5',
        activeChildPanel && 'space-y-2',
      )}
    >
      <SegmentedControl
        role={resolvedRole}
        tone={resolvedTone}
        value={currentValue}
        options={options}
        onChange={handleChange}
        ariaLabel={interpolateSafeText(node.label, state) || stateKey}
        size={resolvedSize}
        layout={resolvedLayout}
        className={cn(
          useDynamicGrid && 'w-full grid-cols-[repeat(var(--sdui-seg-cols),minmax(0,1fr))]',
        )}
      />
      {activeChildPanel && renderChildNode && (activeChildPanel.children?.length ?? 0) > 0 ? (
        <div ref={segmentedPanelBlurRef} data-slot="sdui-segmented-panel">
          {activeChildPanel.children!.map((sub, idx) => renderChildNode(sub, idx))}
        </div>
      ) : null}
    </div>
  );
};
