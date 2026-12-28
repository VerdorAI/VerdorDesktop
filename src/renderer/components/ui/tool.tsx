/**
 * `[Renderer]` Prompt-Kit 风格工具调用折叠步进原语（`design/0019`、`design/0052`）。
 */

import * as React from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './collapsible';

// ==============================
// 导出状态类型与内部上下文定义
// ==============================

/**
 * `[Renderer]` 工具调用步骤的生命周期状态枚举。
 */
export type ToolStatus = 'pending' | 'running' | 'completed' | 'error';

// 工具调用复合组件内部共享的折叠态与执行状态上下文。
interface ToolContextValue {
  open: boolean;       // 当前工具参数/输出详情是否处于展开态
  status: ToolStatus;  // 工具调用当前执行状态，用于驱动色调与加载图标
}

const ToolContext = React.createContext<ToolContextValue>({
  open: false,
  status: 'completed',
});

// ==============================
// 导出 Props 类型定义
// ==============================

/**
 * `[Renderer]` {@link Tool} 工具调用折叠容器属性。
 */
export interface ToolProps {
  /**
   * 工具调用执行状态，控制触发器动词着色与运行中旋转图标展示。
   *
   * @defaultValue 'completed'
   */
  status?: ToolStatus;

  /** 受控展开状态；传入后优先于内部非受控状态，需配合 {@link ToolProps.onOpenChange | onOpenChange}。 */
  open?: boolean;

  /**
   * 非受控模式下的初始展开状态。
   *
   * @defaultValue false
   */
  defaultOpen?: boolean;

  /** 展开或收起状态切换回调。 */
  onOpenChange?: (open: boolean) => void;

  /** 根节点额外样式类名。 */
  className?: string;

  /** 内部组合的 {@link ToolTrigger} 与 {@link ToolContent} 子节点。 */
  children?: React.ReactNode;
}

/**
 * `[Renderer]` {@link ToolTrigger} 工具调用概要行触发器属性。
 */
export interface ToolTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** 自定义前置图标；当省略且处于 `'running'` 状态时会自动显示旋转加载图标。 */
  icon?: React.ReactNode;

  /** 工具动作动词（如 `读取`、`执行`、`写入`），依据 {@link ToolStatus} 动态着色。 */
  verb?: React.ReactNode;

  /** 目标路径、命令或简要参数展示（以等宽字体单行截断呈现）。 */
  target?: React.ReactNode;

  /** 右侧附加元信息（如耗时、退出码或行数统计）。 */
  meta?: React.ReactNode;

  /**
   * 是否隐藏末尾折叠旋转指示箭头。
   *
   * @defaultValue false
   */
  hideChevron?: boolean;
}

/**
 * `[Renderer]` {@link ToolContent} 工具详情内容区属性，继承原生 `<div>` 属性。
 */
export interface ToolContentProps extends React.HTMLAttributes<HTMLDivElement> {}

// ==============================
// 导出工具调用折叠复合组件
// ==============================

/**
 * `[Renderer]` Agent 工具调用时间线步骤折叠复合根组件。
 *
 * @remarks
 * 基于 {@link Collapsible} 封装，支持受控与非受控折叠态切换，并通过 `data-status` 标记状态；
 * 须与 {@link ToolTrigger} 及 {@link ToolContent} 组合使用，`ref` 透传至 {@link Collapsible} 根节点。
 *
 * @defaultValue `status = 'completed'`、`defaultOpen = false`
 *
 * @example
 * ```tsx
 * <Tool status="completed" defaultOpen={false}>
 *   <ToolTrigger verb="执行命令" target="pnpm run typecheck" meta="1.2s" />
 *   <ToolContent>退出码 0，无类型错误</ToolContent>
 * </Tool>
 * ```
 */
const Tool = React.forwardRef<HTMLDivElement, ToolProps>(
  (
    {
      status = 'completed',
      open: controlledOpen,
      defaultOpen = false,
      onOpenChange,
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

    const ctx = React.useMemo<ToolContextValue>(() => ({ open, status }), [open, status]);

    return (
      <ToolContext.Provider value={ctx}>
        <Collapsible
          ref={ref}
          data-slot="tool"
          data-status={status}
          open={open}
          onOpenChange={handleOpenChange}
          className={cn('min-w-0', className)}
        >
          {children}
        </Collapsible>
      </ToolContext.Provider>
    );
  },
);
Tool.displayName = 'Tool';

/**
 * `[Renderer]` {@link Tool} 折叠概要栏触发按钮，展示状态图标、动作动词、目标参数与元信息。
 *
 * @remarks
 * 传入自定义 `children` 时将替代默认的 `verb`/`target` 渲染；`ref` 透传至内部 `<button>` 元素。
 *
 * @defaultValue `hideChevron = false`
 */
const ToolTrigger = React.forwardRef<HTMLButtonElement, ToolTriggerProps>(
  ({ className, icon, verb, target, meta, hideChevron = false, children, ...props }, ref) => {
    const { open, status } = React.useContext(ToolContext);

    const verbColorClass =
      status === 'running'
        ? 'text-emphasis'
        : status === 'error'
          ? 'text-destructive'
          : 'text-foreground';

    return (
      <CollapsibleTrigger
        render={
          <button
            ref={ref}
            type="button"
            data-slot="tool-trigger"
            className={cn(
              'flex w-full min-w-0 items-center justify-between gap-2 rounded-md py-0.5 text-left text-[13.5px] tx-fast cursor-pointer hover:text-foreground',
              className,
            )}
            {...props}
          />
        }
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {status === 'running' && !icon ? (
            <Loader2 className="size-3.5 shrink-0 text-emphasis spin-slow" strokeWidth={1.75} />
          ) : icon ? (
            <span className="inline-flex shrink-0 items-center justify-center">{icon}</span>
          ) : null}
          {children ?? (
            <>
              {verb ? <span className={cn('shrink-0 font-medium', verbColorClass)}>{verb}</span> : null}
              {target ? (
                <span className="truncate font-mono text-[12.5px] text-muted-foreground">
                  {target}
                </span>
              ) : null}
            </>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {meta ? (
            <span className="font-mono text-[12px] text-muted-foreground/85 tabular">{meta}</span>
          ) : null}
          {!hideChevron ? (
            <ChevronDown
              className={cn(
                'size-3.5 shrink-0 text-muted-foreground tx-fast',
                open && 'rotate-180',
              )}
              strokeWidth={1.75}
            />
          ) : null}
        </span>
      </CollapsibleTrigger>
    );
  },
);
ToolTrigger.displayName = 'ToolTrigger';

/**
 * `[Renderer]` {@link Tool} 折叠展开后的等宽代码/输出内容容器，支持横向滚动。
 */
const ToolContent = React.forwardRef<HTMLDivElement, ToolContentProps>(
  ({ className, children, ...props }, ref) => (
    <CollapsibleContent data-slot="tool-content">
      <div
        ref={ref}
        className={cn(
          'mt-2 overflow-x-auto rounded-lg bg-muted/60 px-3 py-2 font-mono text-[12px] leading-[1.6] text-foreground',
          className,
        )}
        {...props}
      >
        {children}
      </div>
    </CollapsibleContent>
  ),
);
ToolContent.displayName = 'ToolContent';

export { Tool, ToolTrigger, ToolContent };
