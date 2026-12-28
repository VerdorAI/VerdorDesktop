/**
 * `[Renderer]` Prompt-Kit 风格思考过程（Reasoning）折叠面板原语（`design/0019`、`design/0052`）。
 */

import * as React from 'react';
import { ChevronDown, Lightbulb, Loader2 } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './collapsible';

// ==============================
// 私有上下文定义
// ==============================

// 推理面板内部共享状态，供触发器同步旋转箭头与流式旋转图标。
interface ReasoningContextValue {
  open: boolean;       // 当前推理详情是否处于展开状态
  isStreaming: boolean; // 模型思考流是否正在输出
}

const ReasoningContext = React.createContext<ReasoningContextValue>({
  open: false,
  isStreaming: false,
});

// ==============================
// 导出 Props 类型定义
// ==============================

/**
 * `[Renderer]` {@link Reasoning} 推理过程折叠容器属性。
 */
export interface ReasoningProps {
  /** 受控展开状态；传入后优先于内部非受控状态，需配合 {@link ReasoningProps.onOpenChange | onOpenChange} 使用。 */
  open?: boolean;

  /**
   * 非受控模式下的初始展开状态。
   *
   * @defaultValue false
   */
  defaultOpen?: boolean;

  /** 展开或收起状态切换回调。 */
  onOpenChange?: (open: boolean) => void;

  /**
   * 是否处于实时流式思考阶段；为 `true` 时触发器切换为高亮旋转指示图标与 `思考中` 标题。
   *
   * @defaultValue false
   */
  isStreaming?: boolean;

  /** 根节点额外样式类名。 */
  className?: string;

  /** 内部组合的 {@link ReasoningTrigger} 与 {@link ReasoningContent} 节点。 */
  children?: React.ReactNode;
}

/**
 * `[Renderer]` {@link ReasoningTrigger} 触发按钮属性。
 */
export interface ReasoningTriggerProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** 自定义状态标签；省略时依据流式状态自动显示 `'思考中'` 或 `'已思考'`。 */
  label?: React.ReactNode;

  /** 可选耗时或字数补充标签（以 `tabular` 等宽数字呈现）。 */
  durationLabel?: React.ReactNode;

  /**
   * 是否隐藏左侧状态图标（流式旋转图标或静态灯泡图标）。
   *
   * @defaultValue false
   */
  hideIcon?: boolean;
}

/**
 * `[Renderer]` {@link ReasoningContent} 推理文本展示区属性，继承原生 `<div>` 属性。
 */
export interface ReasoningContentProps extends React.HTMLAttributes<HTMLDivElement> {}

// ==============================
// 导出推理展示复合组件
// ==============================

/**
 * `[Renderer]` 模型思考与推理过程（Chain-of-Thought）可折叠展示根组件。
 *
 * @remarks
 * 基于 {@link Collapsible} 封装，支持受控（`open` + `onOpenChange`）与非受控（`defaultOpen`）切换，
 * 并通过 `data-streaming` 暴露流式生成标识；`ref` 透传至 {@link Collapsible} 根节点。
 *
 * @defaultValue `defaultOpen = false`、`isStreaming = false`
 *
 * @example
 * ```tsx
 * <Reasoning isStreaming={streaming} defaultOpen={false}>
 *   <ReasoningTrigger durationLabel="2.4s" />
 *   <ReasoningContent>{reasoningText}</ReasoningContent>
 * </Reasoning>
 * ```
 */
const Reasoning = React.forwardRef<HTMLDivElement, ReasoningProps>(
  (
    {
      open: controlledOpen,
      defaultOpen = false,
      onOpenChange,
      isStreaming = false,
      className,
      children,
    },
    ref,
  ) => {
    const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
    const open = controlledOpen !== undefined ? controlledOpen : uncontrolledOpen;

    const handleOpenChange = React.useCallback(
      (next: boolean) => {
        if (controlledOpen === undefined) {
          setUncontrolledOpen(next);
        }
        onOpenChange?.(next);
      },
      [controlledOpen, onOpenChange],
    );

    const ctx = React.useMemo<ReasoningContextValue>(
      () => ({ open, isStreaming }),
      [open, isStreaming],
    );

    return (
      <ReasoningContext.Provider value={ctx}>
        <Collapsible
          ref={ref}
          data-slot="reasoning"
          data-streaming={isStreaming ? 'true' : undefined}
          open={open}
          onOpenChange={handleOpenChange}
          className={cn('min-w-0', className)}
        >
          {children}
        </Collapsible>
      </ReasoningContext.Provider>
    );
  },
);
Reasoning.displayName = 'Reasoning';

/**
 * `[Renderer]` {@link Reasoning} 折叠面板触发按钮，内置思考状态图标、耗时标签与旋转箭头。
 *
 * @remarks
 * 若传入自定义 `children`，将替换默认的标签与耗时文本但保留左右图标与折叠语义；
 * `ref` 透传至内部 `<button>` 元素。
 *
 * @defaultValue `hideIcon = false`
 */
const ReasoningTrigger = React.forwardRef<HTMLButtonElement, ReasoningTriggerProps>(
  ({ className, label, durationLabel, hideIcon = false, children, ...props }, ref) => {
    const { t } = useAppTranslation('common');
    const { open, isStreaming } = React.useContext(ReasoningContext);

    return (
      <CollapsibleTrigger
        render={
          <button
            ref={ref}
            type="button"
            data-slot="reasoning-trigger"
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md py-0.5 text-left text-[13.5px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground',
              className,
            )}
            {...props}
          />
        }
      >
        {!hideIcon ? (
          isStreaming ? (
            <Loader2 className="size-3.5 shrink-0 text-emphasis spin-slow" strokeWidth={1.75} />
          ) : (
            <Lightbulb className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          )
        ) : null}
        {children ?? (
          <>
            <span className={cn('font-medium', isStreaming ? 'text-emphasis' : 'text-foreground/85')}>
              {label ?? (isStreaming ? t('ui.reasoning.thinking') : t('ui.reasoning.thought'))}
            </span>
            {durationLabel ? (
              <span className="text-[12.5px] text-muted-foreground tabular">{durationLabel}</span>
            ) : null}
          </>
        )}
        <ChevronDown
          className={cn(
            'size-3.5 shrink-0 opacity-70 tx-fast',
            open && 'rotate-180',
          )}
          strokeWidth={1.75}
        />
      </CollapsibleTrigger>
    );
  },
);
ReasoningTrigger.displayName = 'ReasoningTrigger';

/**
 * `[Renderer]` {@link Reasoning} 折叠展开后的思考正文容器，保留换行与自动断词排版。
 */
const ReasoningContent = React.forwardRef<HTMLDivElement, ReasoningContentProps>(
  ({ className, children, ...props }, ref) => (
    <CollapsibleContent data-slot="reasoning-content">
      <div
        ref={ref}
        className={cn(
          'mt-2 pl-0.5 text-[13px] leading-relaxed text-muted-foreground whitespace-pre-wrap break-words',
          className,
        )}
        {...props}
      >
        {children}
      </div>
    </CollapsibleContent>
  ),
);
ReasoningContent.displayName = 'ReasoningContent';

export { Reasoning, ReasoningTrigger, ReasoningContent };
