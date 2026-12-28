/**
 * `[Renderer]` 协作子会话处于 AI 自动托管态时的底部只读观察舱与防误接管确认条模块（对应 `design/0044`、`spec/0008`）。
 */

import * as React from 'react';
import { ArrowLeft, MoreHorizontal, Sparkles } from 'lucide-react';
import { AsyncActionButton } from '@/components/common/AsyncActionButton';
import { DockedRim } from '@/components/ui/docked-rim';
import { CorridorColumn } from '@/app/layout/CorridorMotion';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { SubSessionApprovalRedirectRimContent } from './ComposerRimContents';

// ==============================
// 导出协作任务只读托管观察舱组件
// ==============================

/** {@link SubSessionManagedBar} 组件属性。 */
export interface SubSessionManagedBarProps {
  /** 所属主对话 ID（非空时展示高亮主按钮「返回主对话」）。 */
  readonly parentSessionId?: string;
  /** 当前协作任务是否仍在执行活跃回合。 */
  readonly isTurnRunning: boolean;
  /** 当前汇聚到主对话的待确认审批条数。 */
  readonly pendingApprovalCount?: number;
  /** 舞台最大宽度内联样式（与主聊天栏宽度对齐）。 */
  readonly maxWidthStyle?: React.CSSProperties;
  /** 右侧悬浮看板避让容器样式。 */
  readonly containerStyle?: React.CSSProperties;
  /** 点击「返回主对话」的回调。 */
  readonly onReturnToMain?: () => void;
  /** 确认临时介入的回调（`interruptActiveTurn` 为 true 时先中断当前输出再接管）。 */
  readonly onTakeover: (interruptActiveTurn: boolean) => Promise<void>;
  /** 附加样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 协作任务处于自动托管态时取代富文本编辑器的底部只读观察舱（`design/0044 §四重防接管漏斗`）。
 *
 * @remarks
 * - 默认彻底卸载 `<ComposerBar />`，主按钮固定为「返回主对话」；
 * - 「临时介入…」收敛于次级低对比 `⋯` 菜单内，点击展开内联轻确认条并优先提示回主对话说明。
 */
export const SubSessionManagedBar: React.FC<SubSessionManagedBarProps> = ({
  parentSessionId,
  isTurnRunning,
  pendingApprovalCount = 0,
  maxWidthStyle,
  containerStyle,
  onReturnToMain,
  onTakeover,
  className,
}) => {
  const { t } = useAppTranslation('chat');
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [submittingMode, setSubmittingMode] = React.useState<'pause' | 'interrupt' | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const menuRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [menuOpen]);

  const handleConfirmTakeover = React.useCallback(
    async (interruptActiveTurn: boolean) => {
      if (submittingMode) return;
      setErrorMsg(null);
      setSubmittingMode(interruptActiveTurn ? 'interrupt' : 'pause');
      try {
        await onTakeover(interruptActiveTurn);
        setConfirmOpen(false);
        setMenuOpen(false);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : t('subsession.takeoverFailed'));
      } finally {
        setSubmittingMode(null);
      }
    },
    [onTakeover, submittingMode, t],
  );

  const statusText = isTurnRunning
    ? t('subsession.managedRunning')
    : t('subsession.managedWaiting');

  return (
    <div
      data-slot="subsession-managed-bar-wrap"
      style={containerStyle}
      className={cn('w-full shrink-0 px-4 pb-4 pt-2 select-none', className)}
    >
      <CorridorColumn style={maxWidthStyle} className="mx-auto w-full space-y-2">
        {pendingApprovalCount > 0 ? (
          <div className="relative z-[1] -mb-2 w-full">
            <DockedRim
              tone="amber"
              role="status"
              data-slot="subsession-approval-redirect-banner"
              className="pb-2"
            >
              <SubSessionApprovalRedirectRimContent
                count={pendingApprovalCount}
                buttonDataSlot="subsession-approval-return-btn"
                onReturnToMain={parentSessionId && onReturnToMain ? onReturnToMain : undefined}
              />
            </DockedRim>
          </div>
        ) : null}

        {confirmOpen ? (
          <div
            role="region"
            aria-label={t('subsession.takeoverConfirmAria')}
            data-slot="subsession-takeover-confirm"
            className="rounded-xl border border-amber/35 bg-card/98 px-3.5 py-3 text-[12px] shadow-xs"
          >
            <p className="leading-relaxed text-foreground">
              {t('subsession.takeoverConfirmDesc')}
            </p>
            {errorMsg ? (
              <p className="mt-1.5 text-[11.5px] text-destructive" role="alert">
                {errorMsg}
              </p>
            ) : null}
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {parentSessionId && onReturnToMain ? (
                <button
                  type="button"
                  data-slot="subsession-confirm-return-btn"
                  onClick={onReturnToMain}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast hover:bg-primary/90"
                >
                  <ArrowLeft className="size-3.5" strokeWidth={1.8} />
                  <span>{t('subsession.returnToMain')}</span>
                </button>
              ) : null}
              <AsyncActionButton
                size="sm"
                variant="outline"
                data-slot="subsession-confirm-takeover-btn"
                loading={submittingMode === 'pause'}
                disabled={Boolean(submittingMode)}
                onClick={() => handleConfirmTakeover(false)}
                className="h-7 px-2.5 text-[11.5px]"
              >
                {isTurnRunning ? t('subsession.pauseAndTakeover') : t('subsession.confirmTakeover')}
              </AsyncActionButton>
              {isTurnRunning ? (
                <AsyncActionButton
                  size="sm"
                  variant="outline"
                  data-slot="subsession-confirm-interrupt-takeover-btn"
                  loading={submittingMode === 'interrupt'}
                  disabled={Boolean(submittingMode)}
                  onClick={() => handleConfirmTakeover(true)}
                  className="h-7 border-amber/40 px-2.5 text-[11.5px] text-amber hover:bg-amber/10"
                >
                  {t('subsession.interruptAndTakeover')}
                </AsyncActionButton>
              ) : null}
              <button
                type="button"
                data-slot="subsession-confirm-cancel-btn"
                disabled={Boolean(submittingMode)}
                onClick={() => {
                  setConfirmOpen(false);
                  setErrorMsg(null);
                }}
                className="ml-auto inline-flex h-7 cursor-pointer items-center rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:opacity-55"
              >
                {t('subsession.cancel')}
              </button>
            </div>
          </div>
        ) : null}

        <div
          role="status"
          data-slot="subsession-managed-bar"
          className="relative z-[2] flex min-h-12 items-center justify-between gap-3 rounded-2xl border border-border/80 bg-card/95 px-3.5 py-2 shadow-xs"
        >
          <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-muted-foreground">
            <span
              aria-hidden="true"
              className={cn(
                'inline-flex size-5 shrink-0 items-center justify-center rounded-full',
                isTurnRunning ? 'bg-emphasis/12 text-emphasis' : 'bg-muted text-muted-foreground',
              )}
            >
              <Sparkles className="size-3" strokeWidth={1.85} />
            </span>
            <span
              data-slot="subsession-managed-status"
              className="truncate font-medium text-foreground/90"
            >
              {statusText}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {parentSessionId && onReturnToMain ? (
              <button
                type="button"
                data-slot="subsession-return-main-btn"
                onClick={onReturnToMain}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 text-[12px] font-medium text-primary-foreground tx-fast hover:bg-primary/90"
              >
                <ArrowLeft className="size-3.5" strokeWidth={1.85} />
                <span>{t('subsession.returnToMain')}</span>
              </button>
            ) : null}

            <div ref={menuRef} className="relative">
              <button
                type="button"
                data-slot="subsession-more-menu-btn"
                aria-label={t('subsession.moreActionsAria')}
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((prev) => !prev)}
                className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-transparent text-muted-foreground tx-fast hover:border-border hover:bg-accent/60 hover:text-foreground"
              >
                <MoreHorizontal className="size-4" strokeWidth={1.75} />
              </button>

              {menuOpen ? (
                <div
                  role="menu"
                  data-slot="subsession-more-menu"
                  className="absolute bottom-full right-0 z-[var(--z-popover)] mb-1.5 min-w-[132px] rounded-lg border border-border bg-popover p-1 shadow-md"
                >
                  <button
                    type="button"
                    role="menuitem"
                    data-slot="subsession-open-takeover-btn"
                    onClick={() => {
                      setMenuOpen(false);
                      setConfirmOpen(true);
                    }}
                    className="flex w-full cursor-pointer items-center rounded-md px-2.5 py-1.5 text-left text-[12px] text-foreground tx-fast hover:bg-accent"
                  >
                    {t('subsession.takeoverMenuItem')}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </CorridorColumn>
    </div>
  );
};
SubSessionManagedBar.displayName = 'SubSessionManagedBar';
