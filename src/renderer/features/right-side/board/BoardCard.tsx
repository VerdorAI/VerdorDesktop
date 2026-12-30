/**
 * `[Renderer]` 实况看板基础卡片外壳、二级已完成折叠区与共享样式常量。
 *
 * @remarks
 * 对应设计与规范见 `design/0011`、`spec/0008` 与 `spec/0015`；
 * 统一规范悬浮光学分卡与内嵌素笺分卡的顶栏结构、拖拽排序手柄及 `VelvetCollapse` 折叠动画。
 */

import { useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, ChevronDown, GripVertical, type LucideIcon } from 'lucide-react';
import { BlurMorphSurface } from '@/components/ui/blur-morph-surface';
import { BlurSwapText } from '@/components/ui/blur-swap-text';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 导出共享看板样式原语
// ==============================

/** 看板内行级次要操作按钮的统一交互与语义样式类。 */
export const boardActionClass =
  'inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-colors duration-150 hover:bg-accent/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-45';

/** 看板卡片内紧凑单行列表项的标准布局样式类。 */
export const boardRowClass = 'flex min-w-0 items-center gap-2 py-2 first:pt-1.5 last:pb-1.5';

/** 看板条目内辅助状态/来源微标的统一样式类。 */
export const boardBadgeClass =
  'shrink-0 rounded-sm bg-muted/85 px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground';

// ==============================
// 私有组件属性定义
// ==============================

interface BoardCardProps {
  icon?: LucideIcon;
  title: string;
  aside?: ReactNode;
  badge?: ReactNode;
  liveTone?: 'primary' | 'amber' | null;
  embedded?: boolean;
  overlay?: boolean;
  collapsible?: boolean;
  open?: boolean;
  onToggle?: () => void;
  ariaLabel?: string;
  overflowVisible?: boolean;
  dataSlot?: string;
  /** 跨会话切换交叉高斯模糊触发键；外壳与静态模块头保持静止，仅内部动态内容做交叉模糊与平滑卡高过渡。 */
  morphKey?: string;
  /** 慢网门禁期（`>180ms`）内部轻柔待同步态标记。 */
  syncPending?: boolean;
  children?: ReactNode;
}

// ==============================
// 导出看板卡片与折叠区组件
// ==============================

/**
 * `[Renderer]` 实况看板独立模块化活动 Card 外壳（`design/0011 v2` · `spec/0015`）。
 *
 * @remarks
 * - 悬浮态与内嵌态均严格按模块切开为独立闭合 Card（悬浮 `rounded-xl` 光学分卡，内嵌 `rounded-lg` 素笺分卡）；
 * - 静音双端顶栏（`h-9`）：左轴对齐 `[14px 图标 + 12.5px 标题 + 11px 等宽总计数]`，
 *   右轴展示高信号实时微标、柔和折角与常态轻显的六点拖拽手柄；
 * - 折叠/拖拽按钮铺满整头，手柄设 `pointer-events-none` 确保零拖拽盲区，独立动作徽标（如 `:5173`）
 *   挂 `data-no-sort-drag="true"` 隔离点击。
 */
export function BoardCard({
  icon: Icon,
  title,
  aside,
  badge,
  liveTone,
  embedded,
  overlay,
  collapsible,
  open = true,
  onToggle,
  ariaLabel,
  dataSlot,
  morphKey,
  syncPending = false,
  children,
}: BoardCardProps) {
  const { t } = useAppTranslation('rightSide');
  const cardRef = useRef<HTMLElement | null>(null);
  const [cancelHeightSeq, setCancelHeightSeq] = useState(0);
  const expanded = !collapsible || open;

  const handleToggle = () => {
    setCancelHeightSeq((seq) => seq + 1);
    onToggle?.();
  };

  return (
    <section
      ref={cardRef}
      data-slot={dataSlot}
      data-board-surface={embedded ? 'embedded' : overlay ? 'overlay' : 'column'}
      data-board-sync-pending={syncPending ? 'true' : undefined}
      className={cn(
        '@container relative min-w-0 p-1.5 text-card-foreground select-none',
        embedded
          ? 'rounded-lg board-card-embedded'
          : overlay
            ? 'rounded-xl board-card-overlay'
            : 'rounded-xl board-card-floating',
      )}
    >
      <div
        data-board-header=""
        title={collapsible ? t('board.dragSortHint') : undefined}
        className="group/header relative flex h-9 min-w-0 items-center gap-1.5 rounded-md px-2 transition-colors duration-150 hover:bg-accent/55 focus-within:bg-accent/55"
      >
        {collapsible && (
          <button
            type="button"
            data-board-toggle=""
            aria-expanded={expanded}
            aria-label={ariaLabel ?? (open ? t('board.collapseCard', { title }) : t('board.expandCard', { title }))}
            aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"
            onClick={handleToggle}
            className="absolute inset-0 touch-none cursor-grab rounded-[inherit] focus-visible:outline-2 focus-visible:outline-primary active:cursor-grabbing"
          />
        )}
        {Icon && (
          <Icon
            className="pointer-events-none size-3.5 shrink-0 text-muted-foreground/85 transition-colors duration-150 group-hover/header:text-foreground"
            aria-hidden
          />
        )}
        <h3 className="pointer-events-none shrink-0 text-[12.5px] font-medium tracking-[-0.01em] text-foreground">
          {title}
        </h3>
        {aside !== undefined && aside !== null && (
          <span
            data-board-sync-layer=""
            className="pointer-events-none shrink-0 font-mono text-[11px] text-muted-foreground/80 tabular-nums"
          >
            {typeof aside === 'string' || typeof aside === 'number' ? (
              <BlurSwapText text={String(aside)} blurPx={2.2} />
            ) : (
              aside
            )}
          </span>
        )}
        <span className="ml-auto inline-flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
          {liveTone && (
            <span
              aria-hidden
              data-board-sync-layer=""
              className={cn(
                'pointer-events-none size-1.5 shrink-0 rounded-full',
                liveTone === 'amber' ? 'bg-amber' : 'bg-primary',
              )}
            />
          )}
          {badge && (
            <span
              data-no-sort-drag="true"
              data-board-sync-layer=""
              className="relative z-[1] inline-flex min-w-0 items-center"
            >
              {badge}
            </span>
          )}
          {collapsible && (
            <ChevronDown
              className={cn(
                'pointer-events-none size-3.5 shrink-0 text-muted-foreground/55 transition-transform duration-150 ease-out group-hover/header:text-muted-foreground motion-reduce:transition-none',
                expanded && 'rotate-180',
              )}
              aria-hidden
            />
          )}
          {collapsible && (
            <GripVertical
              aria-hidden
              className="pointer-events-none size-3.5 shrink-0 text-muted-foreground/40 transition-colors duration-150 group-hover/header:text-foreground/80"
            />
          )}
        </span>
      </div>
      <VelvetCollapse open={expanded} lazyMount>
        <div
          inert={!expanded}
          className="min-w-0 pt-0.5 pb-0.5"
          onPointerDown={() => setCancelHeightSeq((seq) => seq + 1)}
        >
          <BlurMorphSurface
            morphKey={morphKey}
            enabled={expanded}
            heightTargetRef={cardRef}
            cancelHeightSeq={cancelHeightSeq}
          >
            {children}
          </BlurMorphSurface>
        </div>
      </VelvetCollapse>
    </section>
  );
}

/** 智能体、终端与状态共用的二级折叠区。首次展开前不挂载历史行及其预览组件。 */
export function BoardCompleted({ count, children }: { count: number; children: ReactNode }) {
  const { t } = useAppTranslation('rightSide');
  const [open, setOpen] = useState(false);
  if (!count) return null;
  return (
    <div data-slot="board-completed" className="mt-0.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-md px-2 text-[11.5px] text-muted-foreground transition-colors duration-150 hover:bg-accent/55 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
      >
        <CheckCircle2 className="size-3 shrink-0 opacity-75" aria-hidden />
        <span>{t('board.completedSection')}</span>
        <span className="font-mono text-[10.5px] opacity-80 tabular-nums">{count}</span>
        <ChevronDown
          className={cn(
            'ml-auto size-3.5 opacity-60 transition-transform duration-150 ease-out motion-reduce:transition-none',
            open && 'rotate-180',
          )}
          aria-hidden
        />
      </button>
      <VelvetCollapse open={open} lazyMount>
        <div inert={!open} className="pt-0.5">
          {children}
        </div>
      </VelvetCollapse>
    </div>
  );
}

/** 独立展示时使用的空态；看板聚合层不挂载空分区。 */
export function BoardEmpty({ children }: { children: ReactNode }) {
  return <p className="px-2 py-1.5 text-xs leading-relaxed text-muted-foreground">{children}</p>;
}
