/**
 * `[Renderer]` 侧边栏分组头状态色条说明悬停浮卡（`Z-30`）。
 *
 * @remarks
 * 基于 `@base-ui/react/preview-card` 实现，为侧边栏「等待关注」与「已完成待查看」组头的
 * 状态色点/计数器提供中文释义与实时分项计数：
 * - `scope === 'unread'`：解释固定绿色（`--verdor-done`，不随配色切换）的「已完成待查看」含义与数量；
 * - `scope === 'attention'`：解释待决色（待审批）与危险色（已失败）书脊说明与计数；
 * - 100% 使用语义 CSS Token 与 `z-[var(--z-popover)]`，接入浏览器避让与同进程透明子窗口 Portal 分流，不再触发原生浏览器冻结。
 */

import * as React from 'react';
import { PreviewCard } from '@base-ui/react/preview-card';
import {
  HoverCardOverlayContent,
  useHoverCardOverlayBridge,
} from '@/components/ui/OverlayPortalHoverSurface';
import { useIsInsideModal } from '@/components/ui/modal-layer-context';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link StatusColorLegendHoverCard} 组件属性。
 */
export interface StatusColorLegendHoverCardProps {
  /** 图例作用域：`'attention'` 展示需处理（待审批/决策、已失败），`'running'` 展示进行中，`'unread'` 展示藏蓝未读专项图例。 */
  scope: 'attention' | 'running' | 'unread';
  /** 各状态当前实时会话计数。 */
  counts: { approval: number; running: number; failed: number; unread: number };
  /** 触发悬停说明浮卡的组头色点或计数元素。 */
  children: React.ReactNode;
}

// ==============================
// 私有常量与图例元数据
// ==============================

const LEGEND_OPEN_DELAY_MS = 220;
const LEGEND_CLOSE_DELAY_MS = 140;

interface LegendRowSpec {
  readonly key: 'approval' | 'running' | 'failed' | 'unread';
  readonly label: string;
  readonly description: string;
  readonly barClassName: string;
  readonly count: number;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 侧边栏状态色条说明 HoverCard 组件。
 */
export const StatusColorLegendHoverCard: React.FC<StatusColorLegendHoverCardProps> = ({
  scope,
  counts,
  children,
}) => {
  const { t } = useAppTranslation('nav');
  const [open, setOpen] = React.useState(false);
  const wasOpenRef = React.useRef(false);
  const triggerNodeRef = React.useRef<HTMLSpanElement | null>(null);
  const insideModal = useIsInsideModal();

  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const editSessionModalId = useUiStore((s) => s.editSessionModalId);
  const blocked = Boolean(editSessionModalId);

  const syncHoverOcclusion = React.useCallback((nextOpen: boolean) => {
    if (wasOpenRef.current !== nextOpen) {
      wasOpenRef.current = nextOpen;
      useUiStore.getState().setHoverCardOpen(nextOpen);
    }
  }, []);

  React.useEffect(() => {
    if (blocked && (open || wasOpenRef.current)) {
      setOpen(false);
      syncHoverOcclusion(false);
    }
  }, [blocked, open, syncHoverOcclusion]);

  React.useEffect(() => {
    return () => {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        useUiStore.getState().setHoverCardOpen(false);
      }
    };
  }, []);

  const effectiveOpen = !blocked && open;

  const closeNow = React.useCallback(() => {
    setOpen(false);
    syncHoverOcclusion(false);
  }, [syncHoverOcclusion]);

  const overlayBridge = useHoverCardOverlayBridge({
    open: effectiveOpen,
    closeDelayMs: LEGEND_CLOSE_DELAY_MS,
    getTriggerElement: () => triggerNodeRef.current,
    onRequestClose: closeNow,
    minCorridorWidthPx: 296,
  });

  const handleOpenChange = React.useCallback(
    (
      nextOpen: boolean,
      eventDetails?: { readonly reason?: string; cancel?: () => void },
    ) => {
      if (!nextOpen && overlayBridge.shouldSuppressClose(eventDetails)) {
        return;
      }
      if (blocked && nextOpen) {
        setOpen(false);
        syncHoverOcclusion(false);
        return;
      }
      setOpen(nextOpen);
      syncHoverOcclusion(nextOpen);
    },
    [blocked, overlayBridge, syncHoverOcclusion],
  );

  const handleTriggerMouseEnter = React.useCallback(() => {
    overlayBridge.onTriggerEnter();
  }, [overlayBridge]);

  const handleTriggerMouseLeave = React.useCallback(() => {
    overlayBridge.onTriggerLeave();
  }, [overlayBridge]);

  const rows = React.useMemo<readonly LegendRowSpec[]>(() => {
    if (scope === 'unread') {
      return [
        {
          key: 'unread',
          label: t('sidebar.statusLegend.unreadLabel'),
          description: t('sidebar.statusLegend.unreadDesc'),
          barClassName: 'bg-[var(--verdor-done)]',
          count: counts.unread,
        },
      ];
    }
    if (scope === 'running') {
      return [
        {
          key: 'running',
          label: t('sidebar.statusLegend.runningLabel'),
          description: t('sidebar.statusLegend.runningDesc'),
          barClassName: 'bg-primary verdor-spine-running',
          count: counts.running,
        },
      ];
    }
    return [
      {
        key: 'approval',
        label: t('sidebar.statusLegend.approvalLabel'),
        description: t('sidebar.statusLegend.approvalDesc'),
        barClassName: 'bg-[var(--verdor-amber)]',
        count: counts.approval,
      },
      {
        key: 'failed',
        label: t('sidebar.statusLegend.failedLabel'),
        description: t('sidebar.statusLegend.failedDesc'),
        barClassName: 'bg-destructive',
        count: counts.failed,
      },
    ];
  }, [counts.approval, counts.failed, counts.running, counts.unread, scope, t]);

  const popupMotionClass =
    resolvedMotionMode === 'full'
      ? 'transition-[opacity,transform] duration-150 ease-[var(--ease-standard)] data-[starting-style]:opacity-0 data-[starting-style]:translate-y-0.5 data-[starting-style]:scale-[0.985] data-[ending-style]:opacity-0 data-[ending-style]:translate-y-0.5 data-[ending-style]:scale-[0.985]'
      : resolvedMotionMode === 'reduced'
        ? 'transition-opacity duration-100 ease-linear data-[starting-style]:opacity-0 data-[ending-style]:opacity-0'
        : '';

  return (
    <PreviewCard.Root open={blocked ? false : open} onOpenChange={handleOpenChange}>
      <PreviewCard.Trigger
        delay={LEGEND_OPEN_DELAY_MS}
        closeDelay={LEGEND_CLOSE_DELAY_MS}
        onMouseEnter={handleTriggerMouseEnter}
        onMouseLeave={handleTriggerMouseLeave}
        render={<span ref={triggerNodeRef} className="inline-flex items-center" />}
      >
        {children}
      </PreviewCard.Trigger>

      <PreviewCard.Portal>
        <PreviewCard.Positioner
          positionMethod="fixed"
          side="right"
          align="start"
          sideOffset={10}
          collisionPadding={overlayBridge.collisionPadding}
          className={insideModal ? 'z-[calc(var(--z-modal)+1)] outline-none' : 'z-[var(--z-popover)] outline-none'}
        >
          <PreviewCard.Popup
            className={cn(
              'outline-none',
              overlayBridge.isElevated ? 'pointer-events-none' : popupMotionClass,
            )}
          >
            <HoverCardOverlayContent
              open={effectiveOpen}
              bridge={overlayBridge}
              dataAttributes={{
                'data-slot': 'status-color-legend-hover-card',
                'data-scope': scope,
              }}
              className="popover-glass w-[268px] rounded-xl border border-[var(--popover-border,var(--border))] p-3.5 text-popover-foreground outline-none select-none"
            >
            <div className="mb-[11px] flex items-center justify-between leading-none">
              <span className="text-[11.5px] font-semibold text-foreground">
                {scope === 'unread'
                  ? t('sidebar.statusLegend.titleUnread')
                  : scope === 'running'
                    ? t('sidebar.statusLegend.titleRunning')
                    : t('sidebar.statusLegend.titleAttention')}
              </span>
              <span className="text-[10.5px] text-muted-foreground/75">
                {t('sidebar.statusLegend.sortedByPriority')}
              </span>
            </div>

            <div className="space-y-2.5">
              {rows.map((row) => (
                <div key={row.key} className="flex items-start gap-2.5">
                  <span
                    aria-hidden="true"
                    className={cn('mt-0.5 h-3.5 w-[3px] shrink-0 rounded-xs', row.barClassName)}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex min-h-[18px] items-center justify-between gap-2">
                      <span className="text-[12px] font-medium leading-[1.3] text-foreground">
                        {row.label}
                      </span>
                      <span
                        className={cn(
                          'font-mono text-[11px] leading-none tabular',
                          row.count > 0
                            ? 'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-sm bg-foreground/[0.065] px-[5px] font-semibold text-foreground'
                            : 'text-muted-foreground/65',
                        )}
                      >
                        {row.count}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] leading-[1.4] text-muted-foreground">
                      {row.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>
            </HoverCardOverlayContent>
          </PreviewCard.Popup>
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  );
};
StatusColorLegendHoverCard.displayName = 'StatusColorLegendHoverCard';
