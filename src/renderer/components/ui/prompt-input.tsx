/**
 * `[Renderer]` Prompt-Kit 风格多行对话输入舱复合原语（`design/0019`、`spec/0008`）。
 */

import * as React from 'react';
import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip';

// ==============================
// 私有上下文与内部状态读取辅助
// ==============================

// PromptInput 内部上下文共享载荷，仅在组件子树内部传递。
interface PromptInputContextValue {
  value: string;                                                   // 当前输入文本值（受控优先或非受控回退）
  setValue: (next: string) => void;                                // 同步更新本地态并通知外部 onValueChange
  isLoading: boolean;                                              // 标识是否处于发送/生成加载中
  disabled: boolean;                                               // 标识整个输入容器是否禁用
  maxHeight: number;                                               // 文本域自动扩高上限（像素）
  onSubmit?: () => void;                                           // 按 Enter 触发的提交回调
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;        // 内部维护的 textarea 引用，供点击容器空白聚焦
}

const PromptInputContext = React.createContext<PromptInputContextValue | null>(null);

// 读取 PromptInput 上下文；若子组件脱离 <PromptInput> 独立渲染则立即抛出边界错误。
function usePromptInputContext(): PromptInputContextValue {
  const ctx = React.useContext(PromptInputContext);
  if (!ctx) {
    throw new Error('PromptInput subcomponents must be rendered inside <PromptInput>.');
  }
  return ctx;
}

// ==============================
// 导出 Props 类型定义
// ==============================

/**
 * `[Renderer]` {@link PromptInput} 复合对话输入框根容器属性。
 */
export interface PromptInputProps extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * 受控模式下的输入文本值；传入后组件由外部驱动，不再使用内部状态存储。
   */
  value?: string;

  /**
   * 非受控模式下的初始输入文本。
   *
   * @defaultValue ''
   */
  defaultValue?: string;

  /** 输入文本变化回调，在受控与非受控模式下均会被触发。 */
  onValueChange?: (value: string) => void;

  /**
   * 标识后台推理或发送操作正在进行中（供子组件或外部状态感知）。
   *
   * @defaultValue false
   */
  isLoading?: boolean;

  /**
   * 是否整体禁用输入交互并应用降透明度样式（透传至 `data-disabled`）。
   *
   * @defaultValue false
   */
  disabled?: boolean;

  /**
   * {@link PromptInputTextarea} 自动扩高的最大高度（像素）。
   *
   * @defaultValue 220
   */
  maxHeight?: number;

  /** 当用户在 {@link PromptInputTextarea} 按下非组合态 `Enter` 键时触发的提交回调。 */
  onSubmit?: () => void;
}

/**
 * `[Renderer]` {@link PromptInputTextarea} 自适应多行输入区属性。
 */
export interface PromptInputTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  /**
   * 是否禁用基于内容滚动高度的自动伸缩（`useLayoutEffect`）。
   *
   * @defaultValue false
   */
  disableAutosize?: boolean;

  /**
   * 是否在非输入法合成（`!isComposing`）且未按住 `Shift` 时按 `Enter` 自动触发提交。
   *
   * @defaultValue true
   */
  submitOnEnter?: boolean;
}

/**
 * `[Renderer]` {@link PromptInputActions} 底部工具栏容器属性，继承原生 `<div>` 属性。
 */
export interface PromptInputActionsProps extends React.HTMLAttributes<HTMLDivElement> {}

/**
 * `[Renderer]` {@link PromptInputAction} 工具按钮提示包装属性。
 */
export interface PromptInputActionProps {
  /** 悬停提示内容；传入真值时内部自动使用 `TooltipProvider` + `Tooltip` 包裹子元素。 */
  tooltip?: React.ReactNode;

  /**
   * 悬停提示相对于触发按钮的弹出方位。
   *
   * @defaultValue 'top'
   */
  side?: 'top' | 'bottom' | 'left' | 'right';

  /** 传给内部 `TooltipContent` 或降级 `<span>` 包裹层的样式类名。 */
  className?: string;

  /** 单个可接收 `ref` 的操作按钮元素（当提供 `tooltip` 时作为 `TooltipTrigger` 的 `render` 目标）。 */
  children: React.ReactNode;
}

// ==============================
// 导出复合输入组件集合
// ==============================

/**
 * `[Renderer]` Prompt-Kit 风格对话提示词输入复合根容器。
 *
 * @remarks
 * 支持受控（`value` + `onValueChange`）与非受控（`defaultValue`）模式（注意切勿在运行期在受控与非受控间切换）。
 * 点击容器自身空白边距区域时会自动将焦点转移至内部 {@link PromptInputTextarea}；
 * 须搭配 {@link PromptInputTextarea}、{@link PromptInputActions} 与 {@link PromptInputAction} 在同一子树内使用。
 *
 * @defaultValue `defaultValue = ''`、`isLoading = false`、`disabled = false`、`maxHeight = 220`
 *
 * @example
 * ```tsx
 * <PromptInput value={prompt} onValueChange={setPrompt} onSubmit={handleSend}>
 *   <PromptInputTextarea placeholder="输入消息，Enter 发送，Shift+Enter 换行" />
 *   <PromptInputActions>
 *     <PromptInputAction tooltip="附加文件">
 *       <Button size="icon-sm" variant="ghost" aria-label="附加文件">
 *         <Paperclip className="size-4" />
 *       </Button>
 *     </PromptInputAction>
 *     <Button size="sm" onClick={handleSend}>发送</Button>
 *   </PromptInputActions>
 * </PromptInput>
 * ```
 */
const PromptInput = React.forwardRef<HTMLDivElement, PromptInputProps>(
  (
    {
      className,
      value: controlledValue,
      defaultValue = '',
      onValueChange,
      isLoading = false,
      disabled = false,
      maxHeight = 220,
      onSubmit,
      children,
      onClick,
      ...props
    },
    ref,
  ) => {
    const [uncontrolledValue, setUncontrolledValue] = React.useState(defaultValue);
    const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);

    const value = controlledValue !== undefined ? controlledValue : uncontrolledValue;
    const setValue = React.useCallback(
      (next: string) => {
        if (controlledValue === undefined) {
          setUncontrolledValue(next);
        }
        onValueChange?.(next);
      },
      [controlledValue, onValueChange],
    );

    // 缓存上下文对象引用，仅在状态或关键配置变化时重新分发给子树。
    const contextValue = React.useMemo<PromptInputContextValue>(
      () => ({
        value,
        setValue,
        isLoading,
        disabled,
        maxHeight,
        onSubmit,
        textareaRef,
      }),
      [value, setValue, isLoading, disabled, maxHeight, onSubmit],
    );

    return (
      <PromptInputContext.Provider value={contextValue}>
        <div
          ref={ref}
          data-slot="prompt-input"
          data-disabled={disabled ? 'true' : undefined}
          onClick={(e) => {
            onClick?.(e);
            if (e.target === e.currentTarget) {
              textareaRef.current?.focus();
            }
          }}
          className={cn(
            'rounded-xl border border-input bg-card px-4 pt-3.5 pb-2.5 shadow-[0_2px_10px_rgba(0,0,0,0.03)] tx-fast focus-within:border-ring/60',
            disabled && 'opacity-65',
            className,
          )}
          {...props}
        >
          {children}
        </div>
      </PromptInputContext.Provider>
    );
  },
);
PromptInput.displayName = 'PromptInput';

/**
 * `[Renderer]` {@link PromptInput} 内部自适应高度多行文本输入域。
 *
 * @remarks
 * 必须在 {@link PromptInput} 子树内渲染，否则会同步抛出错误。
 * 通过合并内部 `textareaRef` 与外部 `ref`，支持外部直接调用 `.focus()` / 读取选区；
 * 仅当 `submitOnEnter` 为 `true`、未按住 `Shift` 且 `!e.nativeEvent.isComposing`（排除中文/日文输入法选词确认）时触发 `onSubmit`。
 *
 * @defaultValue `disableAutosize = false`、`submitOnEnter = true`、`rows = 2`
 * @throws {Error} 当脱离 {@link PromptInput} 上下文独立渲染时同步抛出
 */
const PromptInputTextarea = React.forwardRef<HTMLTextAreaElement, PromptInputTextareaProps>(
  (
    {
      className,
      disableAutosize = false,
      submitOnEnter = true,
      onChange,
      onKeyDown,
      disabled: localDisabled,
      value: localValue,
      rows = 2,
      spellCheck = false,
      ...props
    },
    forwardedRef,
  ) => {
    const {
      value: ctxValue,
      setValue,
      disabled: ctxDisabled,
      maxHeight,
      onSubmit,
      textareaRef,
    } = usePromptInputContext();

    const effectiveValue = localValue !== undefined ? localValue : ctxValue;
    const effectiveDisabled = Boolean(localDisabled ?? ctxDisabled);

    const mergedRef = React.useCallback(
      (node: HTMLTextAreaElement | null) => {
        textareaRef.current = node;
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef, textareaRef],
    );

    React.useLayoutEffect(() => {
      if (disableAutosize) return;
      const el = textareaRef.current;
      if (!el) return;
      el.style.height = 'auto';
      const nextHeight = Math.min(el.scrollHeight, maxHeight);
      el.style.height = `${nextHeight}px`;
    }, [effectiveValue, disableAutosize, maxHeight, textareaRef]);

    return (
      <textarea
        ref={mergedRef}
        data-slot="prompt-input-textarea"
        rows={rows}
        spellCheck={spellCheck}
        value={effectiveValue}
        disabled={effectiveDisabled}
        onChange={(e) => {
          setValue(e.target.value);
          onChange?.(e);
        }}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (e.defaultPrevented) return;
          if (
            submitOnEnter &&
            e.key === 'Enter' &&
            !e.shiftKey &&
            !e.nativeEvent.isComposing
          ) {
            e.preventDefault();
            onSubmit?.();
          }
        }}
        className={cn(
          'w-full resize-none bg-transparent text-[14.5px] leading-relaxed text-foreground placeholder:text-muted-foreground/80 focus:outline-none disabled:cursor-not-allowed',
          className,
        )}
        {...props}
      />
    );
  },
);
PromptInputTextarea.displayName = 'PromptInputTextarea';

/**
 * `[Renderer]` {@link PromptInput} 底部操作按钮行容器。
 */
const PromptInputActions = React.forwardRef<HTMLDivElement, PromptInputActionsProps>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="prompt-input-actions"
      className={cn('mt-2 flex items-center justify-between gap-2', className)}
      {...props}
    />
  ),
);
PromptInputActions.displayName = 'PromptInputActions';

/**
 * `[Renderer]` {@link PromptInput} 工具栏单项操作包装器，可选附带 Tooltip 悬停提示。
 *
 * @remarks
 * 当提供 `tooltip` 时会自动创建隔离的 {@link TooltipProvider} 并通过 `TooltipTrigger render` 组合 `children`，
 * 因此 `children` 必须为单个可接收 `ref` 与 ARIA 事件 props 的 React 元素；未传 `tooltip` 时退化为轻量 `<span>`。
 *
 * @defaultValue `side = 'top'`
 */
const PromptInputAction = ({
  tooltip,
  side = 'top',
  className,
  children,
}: PromptInputActionProps) => {
  if (!tooltip) {
    return <span className={cn('inline-flex items-center', className)}>{children}</span>;
  }
  return (
    <TooltipProvider>
      <Tooltip>
        {React.isValidElement(children) ? (
          <TooltipTrigger render={children} />
        ) : (
          <TooltipTrigger>{children}</TooltipTrigger>
        )}
        <TooltipContent side={side} className={className}>
          {tooltip}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};
PromptInputAction.displayName = 'PromptInputAction';

export { PromptInput, PromptInputTextarea, PromptInputActions, PromptInputAction };
