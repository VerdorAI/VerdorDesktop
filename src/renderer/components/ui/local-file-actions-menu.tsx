/**
 * `[Renderer]` 共享本地文件操作无头菜单原语（`@base-ui/react/popover`，`BUG 0172`）。
 *
 * @remarks
 * 严守 `spec/0007`、`spec/0008`、`spec/0018` 与 `design/0057`：
 * - 无头一体式单表面浮层（零页眉底带、零脚栏、零 `@radix-ui/*`）；
 * - 开合与卸载严格同步 `useUiStore.adjustPopoverOpenCount` 以遮挡原生 `WebContentsView`，
 *   并按 `useIsInsideModal()` 自动绑定 `--z-popover` 或 `calc(var(--z-modal)+1)`；
 * - 远端节点、纯 Web SPA 或物理路径为空时静默返回 `null` 不占位。
 */

import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import { ExternalLink, FolderOpen, MoreHorizontal } from 'lucide-react';
import { useIsInsideModal } from '@/components/ui/modal-layer-context';
import { ActionTooltip } from '@/components/ui/tooltip';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  getRevealInFileManagerLabel,
  openLocalFileWithFeedback,
  revealLocalPathWithFeedback,
  useCanOpenLocalFiles,
} from '@/lib/localFileActions';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出紧凑 `...` 触发按钮菜单组件
// ==============================

/** {@link LocalFileActionsMenuButton} 属性契约。 */
export interface LocalFileActionsMenuButtonProps {
  /** 已经解析为本机真实绝对路径的目标文件或文件夹；为空时组件静默不渲染。 */
  readonly physicalPath: string | null;
  /** 目标是否为文件夹（文件夹仅显示「在文件管理器中显示」）。 */
  readonly isFolder?: boolean;
  /** 可选自定义触发按钮 `data-slot` 标识。 */
  readonly dataSlot?: string;
  /** 可选自定义触发按钮标题与无障碍标签。 */
  readonly label?: string;
  /** 可选触发按钮附加样式类名。 */
  readonly buttonClassName?: string;
  /** 菜单水平对齐方式（默认 `'end'`）。 */
  readonly align?: 'start' | 'center' | 'end';
  /** 可选追加至菜单顶部的扩展操作条目（如复制路径），即使在非本机环境也会呈现菜单入口。 */
  readonly extraItems?: readonly ContextMenuActionItem[];
  /** 可选浮层展开状态变更通知（如供 `FileHoverCard` 保持悬浮窗不提前关闭）。 */
  readonly onOpenChange?: (open: boolean) => void;
  /** 触发动作前可选回调（如关闭外层悬浮预览卡）。 */
  readonly onActionTriggered?: () => void;
}

/**
 * `[Renderer]` 顶部操作栏紧凑 `...` 本地文件操作菜单按钮（供 `FileHoverCard`、`FilePreviewSheet` 与 `GitDiffSheet` 共用）。
 */
export const LocalFileActionsMenuButton = React.memo(function LocalFileActionsMenuButton({
  physicalPath,
  isFolder = false,
  dataSlot = 'local-file-actions-trigger',
  label,
  buttonClassName,
  align = 'end',
  extraItems,
  onOpenChange,
  onActionTriggered,
}: LocalFileActionsMenuButtonProps) {
  const { t } = useAppTranslation('common');
  const resolvedLabel = label ?? t('ui.localFileMenu.moreActions');
  const canOpenLocal = useCanOpenLocalFiles();
  const insideModal = useIsInsideModal();
  const [open, setOpen] = React.useState(false);
  const popoverWasOpenRef = React.useRef(false);

  const syncOcclusion = React.useCallback((nextOpen: boolean) => {
    if (popoverWasOpenRef.current !== nextOpen) {
      popoverWasOpenRef.current = nextOpen;
      useUiStore.getState().adjustPopoverOpenCount(nextOpen ? 1 : -1);
    }
  }, []);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen);
      syncOcclusion(nextOpen);
      onOpenChange?.(nextOpen);
    },
    [onOpenChange, syncOcclusion],
  );

  const onOpenChangeRef = React.useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  React.useEffect(() => {
    return () => {
      if (popoverWasOpenRef.current) {
        popoverWasOpenRef.current = false;
        useUiStore.getState().adjustPopoverOpenCount(-1);
        onOpenChangeRef.current?.(false);
      }
    };
  }, []);

  const hasLocalActions = canOpenLocal && Boolean(physicalPath);
  const hasExtraItems = Boolean(extraItems && extraItems.length > 0);

  React.useEffect(() => {
    if (!hasLocalActions && !hasExtraItems && popoverWasOpenRef.current) {
      setOpen(false);
      syncOcclusion(false);
      onOpenChange?.(false);
    }
  }, [hasExtraItems, hasLocalActions, onOpenChange, syncOcclusion]);

  if (!hasLocalActions && !hasExtraItems) {
    return null;
  }

  const revealLabel = getRevealInFileManagerLabel();

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <ActionTooltip content={resolvedLabel} side="bottom" disabled={open}>
        <Popover.Trigger
          type="button"
          data-slot={dataSlot}
          aria-label={resolvedLabel}
          onClick={(event) => {
            event.stopPropagation();
          }}
          className={cn(
            'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground',
            open && 'bg-accent text-foreground',
            buttonClassName,
          )}
        >
          <MoreHorizontal className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </Popover.Trigger>
      </ActionTooltip>

      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align={align}
          sideOffset={6}
          collisionPadding={12}
          className={
            insideModal
              ? 'z-[calc(var(--z-modal)+1)] outline-none'
              : 'z-[var(--z-popover)] outline-none'
          }
        >
          <Popover.Popup
            role="menu"
            data-slot="local-file-actions-menu"
            className="popover-glass min-w-[208px] rounded-xl border border-border bg-popover p-1.5 text-[12.5px] text-popover-foreground shadow-[var(--shadow-menu)] outline-none select-none"
          >
            <div className="space-y-0.5">
              {hasExtraItems
                ? extraItems!.map((item) => {
                    if (item.kind === 'separator') {
                      return <div key={item.id} role="separator" className="my-1 h-px bg-border/80" />;
                    }
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        data-slot={item.dataSlot}
                        onClick={() => {
                          handleOpenChange(false);
                          onActionTriggered?.();
                          item.onSelect();
                        }}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-foreground outline-none tx-fast hover:bg-accent focus-visible:bg-accent"
                      >
                        {item.icon ? (
                          <span className="inline-flex shrink-0 text-muted-foreground" aria-hidden="true">
                            {item.icon}
                          </span>
                        ) : null}
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        {item.trailing ? (
                          <span className="shrink-0">{item.trailing}</span>
                        ) : null}
                      </button>
                    );
                  })
                : null}

              {hasExtraItems && hasLocalActions ? (
                <div role="separator" className="my-1 h-px bg-border/80" />
              ) : null}

              {hasLocalActions && physicalPath && !isFolder ? (
                <button
                  type="button"
                  role="menuitem"
                  data-slot="local-file-action-open-default"
                  onClick={() => {
                    handleOpenChange(false);
                    onActionTriggered?.();
                    void openLocalFileWithFeedback(physicalPath);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-foreground outline-none tx-fast hover:bg-accent focus-visible:bg-accent"
                >
                  <ExternalLink
                    className="size-3.5 shrink-0 text-muted-foreground"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span>{t('ui.localFileMenu.openWithDefaultApp')}</span>
                </button>
              ) : null}

              {hasLocalActions && physicalPath ? (
                <button
                  type="button"
                  role="menuitem"
                  data-slot="local-file-action-reveal"
                  onClick={() => {
                    handleOpenChange(false);
                    onActionTriggered?.();
                    void revealLocalPathWithFeedback(physicalPath);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-foreground outline-none tx-fast hover:bg-accent focus-visible:bg-accent"
                >
                  <FolderOpen
                    className="size-3.5 shrink-0 text-muted-foreground"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span>{revealLabel}</span>
                </button>
              ) : null}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
});

// ==============================
// 导出单实例受控右键浮层菜单组件
// ==============================

/** 单实例受控右键浮层中的菜单条目描述。 */
export type ContextMenuActionItem =
  | {
      readonly kind: 'separator';
      readonly id: string;
    }
  | {
      readonly kind: 'item';
      readonly id: string;
      readonly label: string;
      readonly icon?: React.ReactNode;
      readonly trailing?: React.ReactNode;
      readonly dataSlot?: string;
      readonly onSelect: () => void;
    };

/** {@link AnchoredContextMenu} 属性契约（用于虚拟列表顶层单实例右键菜单）。 */
export interface AnchoredContextMenuProps {
  /** 是否处于打开态。 */
  readonly open: boolean;
  /** 右键触发时的视口坐标 `(x, y)`。 */
  readonly anchorPoint: { readonly x: number; readonly y: number } | null;
  /** 可选顶行低对比度微标题（如当前文件名）。 */
  readonly caption?: string;
  /** 菜单条目列表。 */
  readonly items: readonly ContextMenuActionItem[];
  /** 开关状态变化回调。 */
  readonly onOpenChange: (open: boolean) => void;
}

/**
 * `[Renderer]` 基于 `@base-ui/react/popover` 虚拟坐标锚点的单实例受控右键菜单。
 *
 * @remarks
 * 专为绝对定位虚拟列表（如 `FileTree`）设计：顶层仅挂载一个实例，零逐行包装 DOM，
 * 彻底规避破坏抽屉动画 `rowElementsRef` 测量与高频重渲染。
 */
export const AnchoredContextMenu = React.memo(function AnchoredContextMenu({
  open,
  anchorPoint,
  caption,
  items,
  onOpenChange,
}: AnchoredContextMenuProps) {
  const insideModal = useIsInsideModal();
  const popoverWasOpenRef = React.useRef(false);

  const syncOcclusion = React.useCallback((nextOpen: boolean) => {
    if (popoverWasOpenRef.current !== nextOpen) {
      popoverWasOpenRef.current = nextOpen;
      useUiStore.getState().adjustPopoverOpenCount(nextOpen ? 1 : -1);
    }
  }, []);

  React.useEffect(() => {
    syncOcclusion(open && Boolean(anchorPoint));
  }, [anchorPoint, open, syncOcclusion]);

  React.useEffect(() => {
    return () => {
      if (popoverWasOpenRef.current) {
        popoverWasOpenRef.current = false;
        useUiStore.getState().adjustPopoverOpenCount(-1);
      }
    };
  }, []);

  const virtualAnchor = React.useMemo(() => {
    if (!anchorPoint) return undefined;
    const { x, y } = anchorPoint;
    return {
      getBoundingClientRect: () => ({
        x,
        y,
        top: y,
        left: x,
        right: x,
        bottom: y,
        width: 0,
        height: 0,
        toJSON: () => ({ x, y, width: 0, height: 0 }),
      }),
    };
  }, [anchorPoint]);

  if (!open || !anchorPoint || items.length === 0) {
    return null;
  }

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Portal>
        <Popover.Positioner
          anchor={virtualAnchor}
          positionMethod="fixed"
          side="bottom"
          align="start"
          sideOffset={4}
          collisionPadding={12}
          className={
            insideModal
              ? 'z-[calc(var(--z-modal)+1)] outline-none'
              : 'z-[var(--z-popover)] outline-none'
          }
        >
          <Popover.Popup
            role="menu"
            data-slot="anchored-context-menu"
            className="popover-glass min-w-[224px] max-w-[280px] rounded-xl border border-border bg-popover p-1.5 text-[12.5px] text-popover-foreground shadow-[var(--shadow-menu)] outline-none select-none"
          >
            {caption ? (
              <div className="truncate px-2.5 pt-0.5 pb-1 font-mono text-[11px] text-muted-foreground">
                {caption}
              </div>
            ) : null}
            <div className="space-y-0.5">
              {items.map((item) => {
                if (item.kind === 'separator') {
                  return <div key={item.id} role="separator" className="my-1 h-px bg-border/80" />;
                }
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitem"
                    data-slot={item.dataSlot}
                    onClick={() => {
                      onOpenChange(false);
                      item.onSelect();
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-foreground outline-none tx-fast hover:bg-accent focus-visible:bg-accent"
                  >
                    {item.icon ? (
                      <span className="inline-flex shrink-0 text-muted-foreground" aria-hidden="true">
                        {item.icon}
                      </span>
                    ) : null}
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
});
