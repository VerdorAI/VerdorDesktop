import * as React from 'react';
import { AnimatePresence, m } from 'motion/react';
import { ChevronRight } from 'lucide-react';
import { clearInlineMotionFilter, createTimelineSuctionCollapsePreset } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出属性契约
// ==============================

/**
 * `[Renderer]` {@link TimelineRailLayout} 垂直时间轴引线槽位内部骨架属性。
 */
export interface TimelineRailLayoutProps {
  /** 左侧 20px 引线轨顶部的状态图标或交互图标按钮。 */
  icon: React.ReactNode;
  /** 是否在左侧图标下方继续绘制垂直 `1px bg-border` 连接线。 */
  showConnector?: boolean;
  /**
   * 当 `showConnector` 为 `true` 时右侧内容区底部留白密度：
   * - `'default'`：`pb-3.5`（常规时间轴步骤与里程碑）；
   * - `'compact'`：`pb-2.5`（可折叠工具组头部行）。
   *
   * @defaultValue 'default'
   */
  connectorSpacing?: 'default' | 'compact';
  /** 左侧图标容器是否标为纯装饰（当 `icon` 为交互按钮时设为 `false`）。 */
  iconDecorative?: boolean;
  /** 右侧内容区附加类名。 */
  contentClassName?: string;
  /** 右侧主体内容。 */
  children?: React.ReactNode;
}

/**
 * `[Renderer]` {@link TimelineRailItem} 完整单条垂直时间轴条目容器属性。
 */
export interface TimelineRailItemProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, 'children'>,
    TimelineRailLayoutProps {}

/**
 * `[Renderer]` {@link TimelineCollapsibleGroup} 可折叠垂直时间轴过程组原语属性。
 */
export interface TimelineCollapsibleGroupProps {
  /** 当前组是否处于折叠态。 */
  collapsed: boolean;
  /** 点击折叠/展开按钮或标题行时触发的回调。 */
  onToggle: React.MouseEventHandler<HTMLButtonElement>;
  /** 长工具组展开时，保留收起入口。 */
  sticky?: boolean;
  /** 折叠态时底部是否继续延伸垂直连接线（用于衔接后续里程碑或审批区）。 */
  showTrailingConnector?: boolean;
  /** 组标题文案（如 `'过程步骤'`）。 */
  title: React.ReactNode;
  /** 紧邻标题展示的步数微胶囊（如 `'3 项'`）。 */
  countLabel?: React.ReactNode;
  /** 紧邻计数胶囊的单行截断摘要文本。 */
  summary?: React.ReactNode;
  /** 折叠态时在右侧动作文字前展示的补充元信息槽位（如聚合 Diff 翻页计数）。 */
  collapsedMeta?: React.ReactNode;
  /** 展开态文案，默认 `'收起'`。 */
  collapseLabel?: string;
  /** 折叠态文案，默认 `'展开'`。 */
  expandLabel?: string;
  /** 可选组唯一标识，写入 `data-group-id`。 */
  groupId?: string;
  /** 展开后渲染的子步骤列表。 */
  children?: React.ReactNode;
  /** 附加到根节点的样式类名。 */
  className?: string;
}

// ==============================
// 导出垂直时间轴骨架与可折叠过程组原语
// ==============================

/**
 * `[Renderer]` 无卡片垂直时间轴双栏骨架（左 `20px` 图标列 + `1px` 连接竖线，右弹性内容列）。
 *
 * @remarks
 * 供需要外层自带 `m.div` 入场动效的时间轴组件（如 `GitTimelineItem`、`TimelineStep`）内嵌复用，
 * 避免各业务节点重复手写引线对齐几何参数。
 */
export const TimelineRailLayout: React.FC<TimelineRailLayoutProps> = ({
  icon,
  showConnector = false,
  connectorSpacing = 'default',
  iconDecorative = true,
  contentClassName,
  children,
}) => (
  <>
    <div className="flex w-5 shrink-0 flex-col items-center">
      <div
        className="mt-[3px] flex size-5 items-center justify-center"
        aria-hidden={iconDecorative ? 'true' : undefined}
      >
        {icon}
      </div>
      {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
    </div>

    <div
      className={cn(
        'min-w-0 flex-1',
        showConnector ? (connectorSpacing === 'compact' ? 'pb-2.5' : 'pb-3.5') : 'pb-0.5',
        contentClassName,
      )}
    >
      {children}
    </div>
  </>
);

/**
 * `[Renderer]` 标准无动效垂直时间轴条目容器（`role="listitem"` + `flex gap-3` + {@link TimelineRailLayout}）。
 */
export const TimelineRailItem = React.forwardRef<HTMLDivElement, TimelineRailItemProps>(
  (
    {
      icon,
      showConnector = false,
      connectorSpacing = 'default',
      iconDecorative = true,
      contentClassName,
      className,
      children,
      role = 'listitem',
      ...props
    },
    ref,
  ) => (
    <div ref={ref} role={role} className={cn('flex gap-3', className)} {...props}>
      <TimelineRailLayout
        icon={icon}
        showConnector={showConnector}
        connectorSpacing={connectorSpacing}
        iconDecorative={iconDecorative}
        contentClassName={contentClassName}
      >
        {children}
      </TimelineRailLayout>
    </div>
  ),
);
TimelineRailItem.displayName = 'TimelineRailItem';

/**
 * `[Renderer]` 垂直时间轴上的可折叠过程步骤组原语。
 *
 * @remarks
 * 在保持单条 `1px bg-border` 垂直引线不断裂的前提下，为连续常规过程步骤提供一键收起/展开控制：
 * - 展开时左轨自动从组头连向首个子步骤；
 * - 折叠时仅保留一行紧凑摘要（含计数胶囊与 `collapsedMeta`），若后续仍有里程碑则继续向下延伸引线。
 */
export const TimelineCollapsibleGroup = React.forwardRef<
  HTMLDivElement,
  TimelineCollapsibleGroupProps
>(
  (
    {
      collapsed,
      onToggle,
      sticky,
      showTrailingConnector = false,
      title,
      countLabel,
      summary,
      collapsedMeta,
      collapseLabel = '收起',
      expandLabel = '展开',
      groupId,
      children,
      className,
    },
    ref,
  ) => {
    const showHeaderConnector = !collapsed || showTrailingConnector;
    const toggleAriaLabel = collapsed ? `${expandLabel}过程步骤` : `${collapseLabel}过程步骤`;
    const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
    const isWindowVisible = useUiStore((s) => s.isWindowVisible);
    const bodyRef = React.useRef<HTMLDivElement | null>(null);
    const collapsePreset = React.useMemo(
      () => createTimelineSuctionCollapsePreset(resolvedMotionMode, isWindowVisible),
      [resolvedMotionMode, isWindowVisible],
    );

    return (
      <div
        ref={ref}
        data-slot="timeline-tool-group"
        data-group-id={groupId}
        data-collapsed={collapsed ? 'true' : 'false'}
        className={cn('flex flex-col', className)}
      >
        <div
          className={cn(
            'flex gap-3',
            sticky && !collapsed && 'sticky top-0 z-[var(--z-local-float)]',
          )}
        >
          <TimelineRailLayout
            showConnector={showHeaderConnector}
            connectorSpacing="compact"
            iconDecorative={false}
            icon={
              <button
                type="button"
                data-slot="timeline-tool-group-toggle"
                aria-expanded={!collapsed}
                onClick={onToggle}
                className="flex size-5 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground"
                title={toggleAriaLabel}
                aria-label={toggleAriaLabel}
              >
                <ChevronRight
                  className={cn(
                    'size-3.5 transition-transform duration-150',
                    !collapsed && 'rotate-90',
                  )}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </button>
            }
          >
            <button
              type="button"
              aria-expanded={!collapsed}
              onClick={onToggle}
              className="flex w-full items-center justify-between gap-2 rounded-md py-0.5 text-left text-[12px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground select-none"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="shrink-0 font-medium text-foreground/85">{title}</span>
                {countLabel ? (
                  <span className="inline-flex h-[18px] shrink-0 items-center rounded-full border border-border/80 bg-muted/65 px-1.5 font-mono text-[10px] leading-none text-muted-foreground tabular">
                    {countLabel}
                  </span>
                ) : null}
                {summary ? (
                  <span className="truncate text-[11.5px] text-muted-foreground/80">
                    {summary}
                  </span>
                ) : null}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {collapsed ? collapsedMeta : null}
                <span className="text-[11px] text-muted-foreground/75">
                  {collapsed ? expandLabel : collapseLabel}
                </span>
              </span>
            </button>
          </TimelineRailLayout>
        </div>

        <AnimatePresence initial={false}>
          {!collapsed ? (
            <m.div
              key="timeline-tool-group-body"
              ref={bodyRef}
              data-slot="timeline-tool-group-body"
              data-suction-collapse="true"
              initial={collapsePreset.initial}
              animate={collapsePreset.animate}
              exit={collapsePreset.exit}
              transition={collapsePreset.transition}
              style={collapsePreset.style}
              onAnimationComplete={() => clearInlineMotionFilter(bodyRef.current)}
              className="flex flex-col"
            >
              {children}
            </m.div>
          ) : null}
        </AnimatePresence>
      </div>
    );
  },
);
TimelineCollapsibleGroup.displayName = 'TimelineCollapsibleGroup';
