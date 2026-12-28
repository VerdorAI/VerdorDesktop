/**
 * `[Renderer]` 命令面板列表与搜索原语（封装 `cmdk` 与 `@/components/ui/dialog`，对应 `spec/0011`、`design/0007`）。
 */

import * as React from 'react';
import { Command as CommandPrimitive } from 'cmdk';
import { Search } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './dialog';

// ==============================
// 命令面板根容器与弹窗封装
// ==============================

/**
 * `[Renderer]` 命令面板复合根组件，封装 `cmdk` 实时模糊过滤与键盘上下导航。
 *
 * @remarks
 * 内部通过 `cmdk` 维护过滤词、高亮条目、键盘上下选择（支持 `loop` 循环）及回车执行；
 * 推荐配合 {@link CommandInput}、{@link CommandList}、{@link CommandEmpty}、
 * {@link CommandGroup}、{@link CommandItem}、{@link CommandSeparator} 与 {@link CommandShortcut} 组装，
 * 或直接使用内建模态容器的 {@link CommandDialog}。
 *
 * @example
 * ```tsx
 * <CommandDialog open={open} onOpenChange={setOpen}>
 *   <CommandInput placeholder="输入命令或搜索..." />
 *   <CommandList>
 *     <CommandEmpty>无匹配结果</CommandEmpty>
 *     <CommandGroup heading="常用操作">
 *       <CommandItem onSelect={() => console.log('new')}>
 *         新建会话
 *         <CommandShortcut>⌘N</CommandShortcut>
 *       </CommandItem>
 *     </CommandGroup>
 *   </CommandList>
 * </CommandDialog>
 * ```
 */
const Command = React.forwardRef<
  React.ComponentRef<typeof CommandPrimitive>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive>
>(({ className, ...props }, ref) => (
  <CommandPrimitive
    ref={ref}
    data-slot="command"
    className={cn(
      'flex size-full flex-col overflow-hidden rounded-xl bg-popover text-popover-foreground',
      className,
    )}
    {...props}
  />
));
Command.displayName = CommandPrimitive.displayName;

/**
 * `[Renderer]` {@link CommandDialog} 组件属性，继承 {@link Dialog} 根组件受控/非受控弹窗属性。
 */
export interface CommandDialogProps extends React.ComponentPropsWithoutRef<typeof Dialog> {
  /**
   * 仅供屏幕阅读器识别的弹窗无障碍标题（渲染于 `.sr-only` 区域）。
   *
   * @defaultValue '命令面板'
   */
  title?: string;

  /**
   * 仅供屏幕阅读器识别的弹窗无障碍描述（渲染于 `.sr-only` 区域）。
   *
   * @defaultValue '搜索会话、文件或快捷命令'
   */
  description?: string;

  /** 覆盖外层 {@link DialogContent} 的额外样式类名。 */
  className?: string;

  /** 传给内部 {@link Command} 容器的子组件（通常包含 {@link CommandInput} 与 {@link CommandList}）。 */
  children?: React.ReactNode;
}

/**
 * `[Renderer]` 基于 {@link Dialog} 封装的模态命令面板快捷容器。
 *
 * @remarks
 * 自动补齐 Base UI Dialog 必需的隐藏标题与描述以符合无障碍标准，隐藏右上角关闭按钮并透传 `open`/`onOpenChange`。
 *
 * @defaultValue `title = '命令面板'`、`description = '搜索会话、文件或快捷命令'`
 */
const CommandDialog = ({
  title,
  description,
  children,
  className,
  ...props
}: CommandDialogProps) => {
  const { t } = useAppTranslation('common');
  const resolvedTitle = title ?? t('ui.command.title');
  const resolvedDescription = description ?? t('ui.command.description');
  return (
    <Dialog {...props}>
      <DialogContent
        showCloseButton={false}
        className={cn('overflow-hidden p-0 shadow-xl', className)}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{resolvedTitle}</DialogTitle>
          <DialogDescription>{resolvedDescription}</DialogDescription>
        </DialogHeader>
        <Command className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group]]:px-1.5 [&_[cmdk-item]]:px-2.5 [&_[cmdk-item]]:py-2">
          {children}
        </Command>
      </DialogContent>
    </Dialog>
  );
};

// ==============================
// 命令面板子组件集合
// ==============================

/**
 * `[Renderer]` 命令面板顶部搜索输入框（附带放大镜图标与底部分隔线）。
 *
 * @remarks
 * `ref` 透传至内部 `cmdk` `<input>` 元素；支持通过 `value`/`onValueChange` 受控过滤。
 */
const CommandInput = React.forwardRef<
  React.ComponentRef<typeof CommandPrimitive.Input>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Input>
>(({ className, ...props }, ref) => (
  <div
    data-slot="command-input-wrapper"
    className="flex h-10 items-center gap-2 border-b border-border px-3"
  >
    <Search className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
    <CommandPrimitive.Input
      ref={ref}
      data-slot="command-input"
      className={cn(
        'flex h-full w-full bg-transparent text-[13.5px] text-foreground placeholder:text-muted-foreground/80 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  </div>
));
CommandInput.displayName = CommandPrimitive.Input.displayName;

/**
 * `[Renderer]` 命令结果可滚动列表容器，默认最大高度 `300px`。
 */
const CommandList = React.forwardRef<
  React.ComponentRef<typeof CommandPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.List>
>(({ className, ...props }, ref) => (
  <CommandPrimitive.List
    ref={ref}
    data-slot="command-list"
    className={cn('max-h-[300px] overflow-x-hidden overflow-y-auto p-1', className)}
    {...props}
  />
));
CommandList.displayName = CommandPrimitive.List.displayName;

/**
 * `[Renderer]` 搜索关键字无任何匹配项时展示的空状态占位组件。
 */
const CommandEmpty = React.forwardRef<
  React.ComponentRef<typeof CommandPrimitive.Empty>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Empty>
>(({ className, ...props }, ref) => (
  <CommandPrimitive.Empty
    ref={ref}
    data-slot="command-empty"
    className={cn('py-6 text-center text-[13px] text-muted-foreground', className)}
    {...props}
  />
));
CommandEmpty.displayName = CommandPrimitive.Empty.displayName;

/**
 * `[Renderer]` 命令选项分组容器，可通过 `heading` 属性渲染小号组标题。
 */
const CommandGroup = React.forwardRef<
  React.ComponentRef<typeof CommandPrimitive.Group>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Group>
>(({ className, ...props }, ref) => (
  <CommandPrimitive.Group
    ref={ref}
    data-slot="command-group"
    className={cn(
      'overflow-hidden p-1 text-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground',
      className,
    )}
    {...props}
  />
));
CommandGroup.displayName = CommandPrimitive.Group.displayName;

/**
 * `[Renderer]` 分组间的 1px 水平分隔线。
 */
const CommandSeparator = React.forwardRef<
  React.ComponentRef<typeof CommandPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Separator>
>(({ className, ...props }, ref) => (
  <CommandPrimitive.Separator
    ref={ref}
    data-slot="command-separator"
    className={cn('-mx-1 my-1 h-px bg-border', className)}
    {...props}
  />
));
CommandSeparator.displayName = CommandPrimitive.Separator.displayName;

/**
 * `[Renderer]` 单条可执行命令选项行，支持键盘选中态（`data-selected="true"`）与禁用态样式。
 */
const CommandItem = React.forwardRef<
  React.ComponentRef<typeof CommandPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Item>
>(({ className, ...props }, ref) => (
  <CommandPrimitive.Item
    ref={ref}
    data-slot="command-item"
    className={cn(
      'relative flex cursor-pointer select-none items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] text-foreground outline-none tx-fast data-[disabled=true]:pointer-events-none data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground data-[disabled=true]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0',
      className,
    )}
    {...props}
  />
));
CommandItem.displayName = CommandPrimitive.Item.displayName;

/**
 * `[Renderer]` {@link CommandItem} 右侧对齐的等宽快捷键提示标签。
 */
const CommandShortcut = ({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) => (
  <span
    data-slot="command-shortcut"
    className={cn('ml-auto font-mono text-[11px] tracking-wider text-muted-foreground', className)}
    {...props}
  />
);
CommandShortcut.displayName = 'CommandShortcut';

export {
  Command,
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandShortcut,
  CommandSeparator,
};
