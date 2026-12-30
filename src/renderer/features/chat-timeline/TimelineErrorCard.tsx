/**
 * `[Renderer]` 挂载于对话时间轴或异常回合底部的单栏虚线错误/断连提示与一键重试卡片。
 *
 * @remarks
 * - 视觉语言与 {@link SessionRecapBar} 保持同源统一：单栏虚线边框圆角卡片（`rounded-xl border border-dashed`）
 *   + 顶栏摘要行 + 可折叠技术详情区 + 卡片正下方快捷操作按钮组；
 * - 严格遵守 `spec/0007`（L0–L2 仅展示自然中文摘要与引导动作，原始底层技术细节统一收纳于 L3 折叠区）与
 *   `spec/0008`（100% 语义 Token、正文/错误详情 `select-text` 与交互控件 `select-none`、零 `transition-all` /
 *   `ease-in`、`m.*` + `SPRING_VELVET_CARD` 动效）。
 */

import * as React from 'react';
import { m } from 'motion/react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  Loader2,
  PencilLine,
  RefreshCw,
  RotateCw,
  Undo2,
  WifiOff,
  X,
} from 'lucide-react';
import { sanitizeDiagnosticText } from '@shared/diagnostics';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentStructuredError } from '@/lib/presentError';
import { resolveVelvetTransition, SPRING_VELVET_CARD } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import type { TimelineSecondaryErrorItem } from './timelineErrorState';

// ==============================
// 导出属性契约与组件实现
// ==============================

/** {@link TimelineErrorCard} 组件输入属性。 */
export interface TimelineErrorCardProps {
  /** 主标题（面向用户的自然中文 L1 标题）。 */
  readonly title: string;
  /** 可选动作前缀（透传给 {@link presentError} 用于补齐缺省友好提示）。 */
  readonly errorAction?: string;
  /** 原始错误或中断描述文本（经 {@link presentError} 转译至 L2，原文脱敏后收纳于 L3 折叠详情）。 */
  readonly errorMessage?: string | null;
  /** 结构化错误原因码（客户端按当前语种本地渲染权威，支持热切语言立即重渲染）。 */
  readonly errorReason?: string | null;
  /** 伴随 `errorReason` 下发的白名单参数字典。 */
  readonly errorMetadata?: Readonly<Record<string, string>> | null;
  /** 视觉语义等级：`'destructive'` 用于失败/断连，`'amber'` 用于意外中断。 */
  readonly tone?: 'destructive' | 'amber';
  /** 左侧图标语义类型。 */
  readonly icon?: 'error' | 'disconnect' | 'warning';
  /** 一键直接重试发送回调（返回 `true` 表示已受理发出）。 */
  readonly onRetryDirect?: () => Promise<boolean> | boolean;
  /** 直接重试按钮文案，默认「直接重试」。 */
  readonly retryDirectLabel?: string;
  /** 外部阻断态下禁用直接重试按钮。 */
  readonly retryDirectDisabled?: boolean;
  /** 重新同步当前会话状态与连接流的回调。 */
  readonly onResync?: () => Promise<void> | void;
  /** 重新同步按钮文案，默认「重新同步」。 */
  readonly resyncLabel?: string;
  /** 将原内容填回输入框编辑后再发送的回调。 */
  readonly onFillComposer?: () => void;
  /** 填回输入框按钮文案，默认「填入输入框编辑」。 */
  readonly fillComposerLabel?: string;
  /** 撤回本条失败消息回调。 */
  readonly onRollback?: () => void;
  /** 关闭瞬时提示卡片回调。 */
  readonly onDismiss?: () => void;
  /** 收起当前已按需展开的历史失败卡片回调。 */
  readonly onCollapse?: () => void;
  /** 收纳在核心报错卡片内、默认折叠的较早异常列表（用户按需展开查看）。 */
  readonly secondaryErrors?: readonly TimelineSecondaryErrorItem[];
  /** 供单测与样式定位的根 `data-slot`，默认 `'timeline-error-card'`。 */
  readonly dataSlot?: string;
  /** 可选附加回合 ID 标记。 */
  readonly turnFailedId?: string;
  /** 可选附加未送达状态标记。 */
  readonly undelivered?: boolean;
  /** 由外层时间线顺序滑入统一编排时抑制自身重复入场动画（BUG 0207 · P1-2）。 */
  readonly suppressEntranceMotion?: boolean;
  /** 附加外层容器类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 仿 `SessionRecapBar` 单栏虚线样式的对话异常与一键重试卡片。
 */
export const TimelineErrorCard: React.FC<TimelineErrorCardProps> = ({
  title,
  errorAction,
  errorMessage,
  errorReason,
  errorMetadata,
  tone = 'destructive',
  icon = 'error',
  onRetryDirect,
  retryDirectLabel,
  retryDirectDisabled = false,
  onResync,
  resyncLabel,
  onFillComposer,
  fillComposerLabel,
  onRollback,
  onDismiss,
  onCollapse,
  secondaryErrors,
  dataSlot = 'timeline-error-card',
  turnFailedId,
  undelivered,
  suppressEntranceMotion = false,
  className,
}) => {
  const { t, i18n } = useAppTranslation(['chat', 'errors']);
  const effectiveRetryDirectLabel = retryDirectLabel ?? t('errors.card.retryDirect');
  const effectiveResyncLabel = resyncLabel ?? t('errors.card.resync');
  const effectiveFillComposerLabel = fillComposerLabel ?? t('errors.card.fillComposer');
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const [detailsExpanded, setDetailsExpanded] = React.useState(false);
  const [secondaryExpanded, setSecondaryExpanded] = React.useState(false);
  const [retryingDirect, setRetryingDirect] = React.useState(false);
  const [resyncing, setResyncing] = React.useState(false);
  const [copiedDetails, setCopiedDetails] = React.useState(false);
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const rawTrimmed = (errorMessage ?? '').trim();
  const reasonTrimmed = (errorReason ?? '').trim();
  const presented = React.useMemo(
    () =>
      reasonTrimmed || rawTrimmed
        ? presentStructuredError({
            errorReason: reasonTrimmed || undefined,
            errorMetadata,
            fallbackMessage: rawTrimmed || undefined,
            action: errorAction,
          })
        : null,
    [errorAction, errorMetadata, i18n.language, rawTrimmed, reasonTrimmed],
  );
  const friendlySummary = presented?.message || '';
  const sanitizedRaw = React.useMemo(
    () => (rawTrimmed ? sanitizeDiagnosticText(rawTrimmed).text : ''),
    [rawTrimmed],
  );
  const diagnosticCode = presented?.detail || '';
  const hasTechnicalDetails = Boolean(
    diagnosticCode || (sanitizedRaw && sanitizedRaw !== friendlySummary),
  );

  const isAmber = tone === 'amber';
  const collapseMotionClass =
    resolvedMotionMode === 'off'
      ? ''
      : resolvedMotionMode === 'reduced'
        ? 'transition-opacity duration-100 ease-out'
        : 'transition-[grid-template-rows,opacity] duration-200 ease-out';
  const cardTransition = resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_CARD);

  const LeadingIcon =
    icon === 'disconnect' ? WifiOff : icon === 'warning' ? AlertTriangle : AlertCircle;

  const handleRetryDirect = async () => {
    if (!onRetryDirect || retryDirectDisabled || retryingDirect) return;
    setRetryingDirect(true);
    try {
      await onRetryDirect();
    } finally {
      if (mountedRef.current) {
        setRetryingDirect(false);
      }
    }
  };

  const handleResync = async () => {
    if (!onResync || resyncing) return;
    setResyncing(true);
    try {
      await onResync();
    } finally {
      if (mountedRef.current) {
        setResyncing(false);
      }
    }
  };

  const handleCopyDetails = async () => {
    const content = [diagnosticCode, sanitizedRaw].filter(Boolean).join('\n');
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      if (mountedRef.current) {
        setCopiedDetails(true);
        setTimeout(() => {
          if (mountedRef.current) setCopiedDetails(false);
        }, 1600);
      }
    } catch {
      // 剪贴板不可用时静默忽略
    }
  };

  const hasActions = Boolean(onRetryDirect || onResync || onFillComposer || onRollback);
  const normalizedSecondaryErrors = secondaryErrors ?? [];
  const hasSecondaryErrors = normalizedSecondaryErrors.length > 0;

  return (
    <m.div
      role="alert"
      data-slot={dataSlot}
      data-presentation="timeline-error-dashed"
      data-turn-failed-id={turnFailedId}
      data-undelivered={undelivered === undefined ? undefined : undelivered ? 'true' : 'false'}
      initial={!suppressEntranceMotion && resolvedMotionMode === 'full' ? { opacity: 0, y: 6 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={cardTransition}
      className={cn('w-full space-y-2 select-none', className)}
    >
      {/* 1. 单栏虚线异常摘要框（与 SessionRecapBar 同源视觉语言） */}
      <div
        data-slot="timeline-error-dashed-frame"
        className={cn(
          'w-full rounded-xl border border-dashed px-3.5 py-2.5',
          isAmber
            ? 'border-amber/45 bg-amber/6'
            : 'border-destructive/40 bg-destructive/5',
        )}
      >
        <div className="flex min-h-6 items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <LeadingIcon
              className={cn(
                'mt-0.5 size-3.5 shrink-0',
                isAmber ? 'text-amber' : 'text-destructive',
              )}
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 space-y-0.5">
              <div
                className={cn(
                  'text-[12.5px] font-medium leading-snug',
                  isAmber ? 'text-foreground' : 'text-destructive',
                )}
              >
                {title}
              </div>
              {friendlySummary ? (
                <p
                  data-slot="timeline-error-summary"
                  className="select-text break-words text-[12px] leading-relaxed text-foreground/85"
                >
                  {friendlySummary}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {hasSecondaryErrors ? (
              <button
                type="button"
                data-slot="timeline-error-secondary-toggle"
                aria-expanded={secondaryExpanded}
                onClick={() => setSecondaryExpanded((prev) => !prev)}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
              >
                <span>
                  {secondaryExpanded
                    ? t('errors.card.collapseMoreErrors')
                    : t('errors.card.moreErrors', { count: normalizedSecondaryErrors.length })}
                </span>
                <ChevronDown
                  className={cn(
                    'size-3.5 transition-transform duration-150 ease-out',
                    secondaryExpanded && 'rotate-180',
                  )}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </button>
            ) : null}
            {hasTechnicalDetails ? (
              <button
                type="button"
                data-slot="timeline-error-details-toggle"
                aria-expanded={detailsExpanded}
                onClick={() => setDetailsExpanded((prev) => !prev)}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
              >
                <span>
                  {detailsExpanded ? t('errors.card.collapseDetails') : t('errors.card.viewDetails')}
                </span>
                <ChevronDown
                  className={cn(
                    'size-3.5 transition-transform duration-150 ease-out',
                    detailsExpanded && 'rotate-180',
                  )}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </button>
            ) : null}
            {onCollapse ? (
              <button
                type="button"
                data-slot="timeline-error-collapse-btn"
                onClick={onCollapse}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
              >
                <span>{t('errors.card.collapseFailedTurn')}</span>
              </button>
            ) : null}
            {onDismiss ? (
              <button
                type="button"
                data-slot="timeline-error-dismiss-btn"
                aria-label={t('errors.card.dismissAria')}
                onClick={onDismiss}
                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
              >
                <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>

        {hasSecondaryErrors ? (
          <div
            data-slot="timeline-error-secondary-collapse"
            data-expanded={secondaryExpanded ? 'true' : 'false'}
            aria-hidden={!secondaryExpanded}
            className={cn(
              'grid',
              collapseMotionClass,
              secondaryExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
            )}
          >
            <div className="overflow-hidden">
              <div
                data-slot="timeline-error-secondary-list"
                className="mt-2 space-y-1.5 rounded-lg border border-border/75 bg-card/80 px-2.5 py-2 text-[11.5px]"
              >
                {normalizedSecondaryErrors.map((item) => {
                  const itemTitle =
                    item.kind === 'undelivered'
                      ? t('errors.turnFailed.undelivered')
                      : item.kind === 'interrupted'
                        ? t('errors.turnFailed.interrupted')
                        : t('errors.turnFailed.failed');
                  const itemRaw = (item.errorMessage ?? '').trim();
                  const itemReason = (item.errorReason ?? '').trim();
                  const itemPresented =
                    itemReason || itemRaw
                      ? presentStructuredError({
                          errorReason: itemReason || undefined,
                          errorMetadata: item.errorMetadata,
                          fallbackMessage: itemRaw || undefined,
                        })
                      : null;
                  const itemSummary = itemPresented?.message || '';
                  return (
                    <div
                      key={item.id}
                      data-slot="timeline-error-secondary-item"
                      className="space-y-0.5 border-b border-border/50 pb-1.5 last:border-b-0 last:pb-0"
                    >
                      <div
                        className={cn(
                          'text-[11.5px] font-medium',
                          item.tone === 'amber' ? 'text-foreground' : 'text-destructive/90',
                        )}
                      >
                        {itemTitle}
                      </div>
                      {itemSummary ? (
                        <p className="select-text break-words text-[11.5px] leading-relaxed text-muted-foreground">
                          {itemSummary}
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : null}

        {hasTechnicalDetails ? (
          <div
            data-slot="timeline-error-details-collapse"
            data-expanded={detailsExpanded ? 'true' : 'false'}
            aria-hidden={!detailsExpanded}
            className={cn(
              'grid',
              collapseMotionClass,
              detailsExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
            )}
          >
            <div className="overflow-hidden">
              <div
                data-slot="timeline-error-details-body"
                className="mt-2 rounded-lg border border-border/75 bg-card/85 px-2.5 py-2 text-[11px] text-muted-foreground"
              >
                <div className="flex items-center justify-between gap-2 pb-1">
                  <span className="font-medium text-foreground/80">
                    {diagnosticCode || t('errors.card.errorDetails')}
                  </span>
                  <button
                    type="button"
                    data-slot="timeline-error-copy-btn"
                    onClick={() => void handleCopyDetails()}
                    className="inline-flex h-5 cursor-pointer items-center gap-1 rounded px-1.5 text-[10.5px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                  >
                    {copiedDetails ? (
                      <>
                        <Check className="size-3 text-emphasis" strokeWidth={1.9} aria-hidden="true" />
                        <span>{t('errors.card.copied')}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="size-3" strokeWidth={1.75} aria-hidden="true" />
                        <span>{t('errors.card.copyDetails')}</span>
                      </>
                    )}
                  </button>
                </div>
                {sanitizedRaw ? (
                  <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-muted-foreground select-text">
                    {sanitizedRaw}
                  </pre>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/* 2. 虚线框正下方的快捷恢复操作按钮组（与 SessionRecapBar 下一步推荐同款胶囊） */}
      {hasActions ? (
        <div
          data-slot="timeline-error-actions"
          role="group"
          aria-label={t('errors.card.recoveryActionsAria')}
          className="flex flex-wrap items-center gap-2"
        >
          {onRetryDirect ? (
            <button
              type="button"
              data-slot="turn-failed-direct-retry-btn"
              disabled={retryDirectDisabled || retryingDirect}
              onClick={() => void handleRetryDirect()}
              className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-emphasis/40 bg-emphasis/10 px-3 py-1.5 text-[12px] font-medium text-emphasis shadow-2xs tx-fast hover:bg-emphasis/16 disabled:cursor-not-allowed disabled:opacity-55"
            >
              {retryingDirect ? (
                <Loader2 className="size-3.5 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <RotateCw className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span>{retryingDirect ? t('errors.card.retrying') : effectiveRetryDirectLabel}</span>
            </button>
          ) : null}

          {onResync ? (
            <button
              type="button"
              data-slot="timeline-error-resync-btn"
              disabled={resyncing}
              onClick={() => void handleResync()}
              className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-border/85 bg-card/90 px-3 py-1.5 text-[12px] text-foreground shadow-2xs tx-fast hover:border-emphasis/45 hover:bg-accent/55 disabled:cursor-not-allowed disabled:opacity-55"
            >
              <RefreshCw
                className={cn('size-3.5 shrink-0 text-emphasis/85', resyncing && 'animate-spin')}
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span>{resyncing ? t('errors.card.resyncing') : effectiveResyncLabel}</span>
            </button>
          ) : null}

          {onFillComposer ? (
            <button
              type="button"
              data-slot="turn-failed-retry-btn"
              onClick={onFillComposer}
              className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-border/85 bg-card/90 px-3 py-1.5 text-[12px] text-foreground shadow-2xs tx-fast hover:border-emphasis/45 hover:bg-accent/55"
            >
              <PencilLine className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
              <span>{effectiveFillComposerLabel}</span>
            </button>
          ) : null}

          {onRollback ? (
            <button
              type="button"
              data-slot="turn-failed-rollback-btn"
              onClick={onRollback}
              className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-border/85 bg-card/90 px-3 py-1.5 text-[12px] text-muted-foreground shadow-2xs tx-fast hover:border-destructive/35 hover:bg-destructive/8 hover:text-destructive"
            >
              <Undo2 className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('errors.card.rollbackThis')}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </m.div>
  );
};
TimelineErrorCard.displayName = 'TimelineErrorCard';
