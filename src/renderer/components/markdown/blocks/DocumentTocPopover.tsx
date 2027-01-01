/**
 * `[Renderer]` 文档精读目录大纲浮层组件（`@base-ui/react/popover`）。
 */

import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import { ListTree } from 'lucide-react';
import { PopoverSectionLabel } from '@/components/ui/headless-popover';
import { cn } from '@/lib/utils';
import { ActionTooltip } from '@/components/ui/tooltip';
import { useUiStore } from '@/stores/ui.store';
import type { TocHeading } from '../types';

// ==============================
// 导出 Props 类型定义
// ==============================

/**
 * `[Renderer]` {@link DocumentTocPopover} 属性契约。
 */
export interface DocumentTocPopoverProps {
  /** 从文档中抽取的 H1–H4 目录大纲列表（少于 3 项时不渲染）。 */
  readonly headings: readonly TocHeading[];
  /** 当前阅读视口对应的活跃章节锚点 ID。 */
  readonly activeHeadingId?: string | null;
  /** 点击目录章节时的跳转回调。 */
  readonly onSelectHeading?: (heading: TocHeading) => void;
  /** 可选附加到触发按钮的样式类名。 */
  readonly className?: string;
}

// ==============================
// 私有缩进映射表
// ==============================

const HEADING_INDENT_CLASS: Record<TocHeading['level'], string> = {
  1: 'pl-2.5 font-medium',
  2: 'pl-4',
  3: 'pl-6 text-[12px]',
  4: 'pl-8 text-[11.5px]',
};

// ==============================
// 导出文档目录浮层组件
// ==============================

/**
 * `[Renderer]` 基于 `@base-ui/react/popover` 的文档目录大纲浮层，开合与卸载均严格同步遮挡计数。
 */
export const DocumentTocPopover = React.memo(function DocumentTocPopover({
  headings,
  activeHeadingId,
  onSelectHeading,
  className,
}: DocumentTocPopoverProps) {
  const [open, setOpen] = React.useState(false);
  const popoverWasOpenRef = React.useRef(false);

  const syncPopoverOcclusion = React.useCallback((nextOpen: boolean) => {
    if (popoverWasOpenRef.current !== nextOpen) {
      popoverWasOpenRef.current = nextOpen;
      useUiStore.getState().adjustPopoverOpenCount(nextOpen ? 1 : -1);
    }
  }, []);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen);
      syncPopoverOcclusion(nextOpen);
    },
    [syncPopoverOcclusion],
  );

  // 组件卸载时释放仍处于打开态的 Popover 遮挡计数
  React.useEffect(() => {
    return () => {
      if (popoverWasOpenRef.current) {
        popoverWasOpenRef.current = false;
        useUiStore.getState().adjustPopoverOpenCount(-1);
      }
    };
  }, []);

  // 当标题数量缩减至不足 3 项并隐藏按钮时，主动复位遮挡计数
  React.useEffect(() => {
    if (headings.length < 3 && popoverWasOpenRef.current) {
      setOpen(false);
      syncPopoverOcclusion(false);
    }
  }, [headings.length, syncPopoverOcclusion]);

  const handleSelect = React.useCallback(
    (heading: TocHeading) => {
      onSelectHeading?.(heading);
      handleOpenChange(false);
    },
    [onSelectHeading, handleOpenChange],
  );

  if (headings.length < 3) {
    return null;
  }

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <ActionTooltip content="文档目录" side="bottom" disabled={open}>
        <Popover.Trigger
          data-slot="markdown-toc-trigger"
          aria-label="文档目录"
          className={cn(
            'inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground',
            open && 'bg-accent text-foreground',
            className,
          )}
        >
          <ListTree className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </Popover.Trigger>
      </ActionTooltip>

      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={12}
          className="z-[var(--z-popover)] outline-none"
        >
          <Popover.Popup
            data-slot="markdown-toc-popover"
            className="popover-glass flex max-h-[min(420px,calc(100vh-120px))] w-[min(300px,calc(100vw-32px))] flex-col overflow-hidden rounded-xl border border-[var(--popover-border)] p-1.5 text-popover-foreground outline-none select-none"
          >
            <PopoverSectionLabel
              title="文档目录"
              trailing={
                <span className="font-mono text-[11px] text-muted-foreground tabular">
                  {headings.length} 节
                </span>
              }
            />

            <nav aria-label="文档目录导航" className="mt-0.5 min-h-0 flex-1 overflow-y-auto">
              <ul className="space-y-0.5">
                {headings.map((heading) => {
                  const isActive = activeHeadingId === heading.id;
                  return (
                    <li key={heading.id}>
                      <button
                        type="button"
                        onClick={() => handleSelect(heading)}
                        aria-current={isActive ? 'location' : undefined}
                        className={cn(
                          'flex w-full items-center rounded-md py-1.5 pr-2.5 text-left text-[12.5px] leading-snug tx-fast cursor-pointer',
                          HEADING_INDENT_CLASS[heading.level],
                          isActive
                            ? 'bg-accent/70 font-medium text-emphasis'
                            : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                        )}
                      >
                        <span className="truncate">{heading.text}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
});
