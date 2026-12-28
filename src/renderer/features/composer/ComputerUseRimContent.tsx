/**
 * `[Renderer]` 输入舱顶沿 `DockedRim` 内的本地电脑控制统一交互内容（状态、单次确认与 120 秒交还条）。
 *
 * @remarks
 * 当 Verdor 主窗口位于前台可见时，取代外部顶层悬浮胶囊与输入舱外重复横幅，
 * 严格遵循 `spec/0007`、`spec/0008` 与 `design/0062` 将全部电脑控制交互统一收口至单一 `DockedRim` 托盘：
 * - 待确认动作或单帧画面预览：原地展开确认区，仅支持「仅这一次」或「拒绝」；
 * - 活跃控制中：单行状态轨提示正在操作的窗口并支持「接管」「停止」；
 * - 人工接管后 120 秒交还窗：实时倒计时并支持「交还并重新读取」「结束」。
 */

import * as React from 'react';
import { Check, Hand, Laptop, Play, Square, X } from 'lucide-react';
import type {
  ComputerConfirmDecision,
  ComputerConfirmRequest,
  ComputerHandbackHint,
  ComputerLeaseStatus,
} from '@shared/types/computer';
import { Button } from '@/components/ui/button';
import { DockedRimBody, DockedRimRow } from '@/components/ui/docked-rim';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 导出属性契约与本地校验辅助
// ==============================

const HANDBACK_TOTAL_WINDOW_SECONDS = 120;
const SAFE_PREVIEW_IMAGE_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

/** 首次授权按发起会话隔离；已绑定窗口的动作还须匹配当前租约。 */
export function selectComputerConfirmation(
  request: ComputerConfirmRequest | null,
  sessionId: string | null | undefined,
  lease: ComputerLeaseStatus | null,
): ComputerConfirmRequest | null {
  if (!request || !sessionId) return null;
  if (request.sessionId && request.sessionId !== sessionId) return null;
  if (request.actionKind === 'authorize_app') {
    return request.sessionId === sessionId ? request : null;
  }
  return lease?.sessionId === sessionId && lease.leaseId === request.leaseId ? request : null;
}

/** {@link ComputerUseRimContent} 组件属性（对应 `design/0062`）。 */
export interface ComputerUseRimContentProps {
  /** 当前活跃的电脑控制租约状态。 */
  readonly activeLease: ComputerLeaseStatus | null;
  /** 当前待用户本机显式裁决的动作或单帧画面确认请求。 */
  readonly pendingConfirm: ComputerConfirmRequest | null;
  /** 人工接管后的 120 秒交还控制权提醒。 */
  readonly handbackHint: ComputerHandbackHint | null;
  /** 正在提交控制动作或裁决时禁用重复点击。 */
  readonly submitting?: boolean;
  /** 提交「仅这一次」或「拒绝」回调。 */
  readonly onRespondConfirmation: (
    confirmId: string,
    decision: ComputerConfirmDecision,
  ) => void | Promise<void>;
  /** 点击「接管」回调。 */
  readonly onTakeover: (leaseId?: string) => void | Promise<void>;
  /** 点击「停止」回调。 */
  readonly onStop: (leaseId?: string) => void | Promise<void>;
  /** 点击「交还并重新读取」回调。 */
  readonly onConfirmHandback: (leaseId: string) => void | Promise<void>;
  /** 点击「结束」交还提醒回调。 */
  readonly onDismissHandback: (leaseId: string) => void | Promise<void>;
}

function computeRemainingSeconds(hint: ComputerHandbackHint, nowMs: number): number {
  if (
    typeof hint.expiresAtMs === 'number' &&
    Number.isFinite(hint.expiresAtMs) &&
    hint.expiresAtMs > 0
  ) {
    return Math.max(
      0,
      Math.min(HANDBACK_TOTAL_WINDOW_SECONDS, Math.ceil((hint.expiresAtMs - nowMs) / 1000)),
    );
  }
  return Math.max(0, Math.min(HANDBACK_TOTAL_WINDOW_SECONDS, Math.round(hint.remainingSeconds)));
}

function resolveSafePreviewImageUrl(rawUrl: string | undefined): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2_000_000) return null;
  return SAFE_PREVIEW_IMAGE_RE.test(trimmed) ? trimmed : null;
}

// ==============================
// 导出统一 DockedRim 内容组件
// ==============================

/**
 * `[Renderer]` 供 {@link ComposerDockedRim} 直接承载的电脑控制纯业务内容（不自包外层壳体）。
 */
export const ComputerUseRimContent: React.FC<ComputerUseRimContentProps> = ({
  activeLease,
  pendingConfirm,
  handbackHint,
  submitting = false,
  onRespondConfirmation,
  onTakeover,
  onStop,
  onConfirmHandback,
  onDismissHandback,
}) => {
  const { t } = useAppTranslation('composer');
  const [nowMs, setNowMs] = React.useState(() => Date.now());

  React.useEffect(() => {
    if (!handbackHint) return;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [handbackHint?.leaseId, handbackHint?.controlEpoch, handbackHint?.expiresAtMs]);

  // 1. 首次软件授权或待确认请求（最高优先级）
  if (pendingConfirm) {
    const isAppAuth = pendingConfirm.actionKind === 'authorize_app';
    const targetName = pendingConfirm.windowTitle
      ? `${pendingConfirm.appName} · ${pendingConfirm.windowTitle}`
      : pendingConfirm.appName;
    const previewUrl = resolveSafePreviewImageUrl(pendingConfirm.previewImageDataUrl);
    const confirmHeading = isAppAuth
      ? t('computerRim.confirmHeadingAppAuth')
      : pendingConfirm.actionKind === 'send_image'
        ? t('computerRim.confirmHeadingSendImage')
        : t('computerRim.confirmHeadingAction');
    const detailLine = isAppAuth
      ? pendingConfirm.actionLabel || t('computerRim.appAuthDefaultDetail')
      : [pendingConfirm.controlLabel, pendingConfirm.actionLabel]
          .filter(Boolean)
          .join(' · ');
    const footerHint = isAppAuth
      ? t('computerRim.footerHintAppAuth')
      : t('computerRim.footerHintOnce');
    const approveButtonLabel = isAppAuth
      ? t('computerRim.approveAppAuth')
      : t('computerRim.approveOnce');

    return (
      <div
        data-slot="computer-confirm-rim"
        data-confirm-id={pendingConfirm.confirmId}
        data-action-kind={pendingConfirm.actionKind}
        className="flex flex-col"
      >
        <DockedRimBody className="space-y-2 border-0 bg-transparent">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Laptop className="size-3.5 shrink-0 text-amber" strokeWidth={1.8} aria-hidden="true" />
              <span className="truncate text-[12.5px] font-semibold text-foreground">
                {confirmHeading}
              </span>
              <span className="truncate text-[11.5px] text-muted-foreground">
                「{targetName}」
              </span>
            </div>
            {activeLease ? (
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-[11.5px]"
                  disabled={submitting}
                  data-slot="computer-rim-takeover"
                  onClick={() => void onTakeover(pendingConfirm.leaseId)}
                >
                  <Hand className="size-3" strokeWidth={1.8} aria-hidden="true" />
                  <span>{t('computerRim.actionTakeover')}</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={submitting}
                  data-slot="computer-rim-stop"
                  className="h-6 px-2 text-[11.5px] text-destructive hover:text-destructive"
                  onClick={() => void onStop(pendingConfirm.leaseId)}
                >
                  <Square className="size-3" strokeWidth={1.8} aria-hidden="true" />
                  <span>{t('computerRim.actionStop')}</span>
                </Button>
              </div>
            ) : null}
          </div>

          {detailLine ? (
            <p className="text-[12px] leading-relaxed text-muted-foreground">{detailLine}</p>
          ) : null}

          {pendingConfirm.proposedValue !== undefined && pendingConfirm.proposedValue !== '' ? (
            <div
              data-slot="computer-confirm-proposed-value"
              className="max-h-[72px] overflow-y-auto rounded-md border border-border/70 bg-muted/70 px-2.5 py-1.5 text-[12px] leading-relaxed break-words text-foreground select-text"
            >
              {pendingConfirm.proposedValue}
            </div>
          ) : null}

          {previewUrl ? (
            <img
              data-slot="computer-confirm-preview"
              src={previewUrl}
              alt={t('computerRim.previewAlt')}
              className="max-h-[140px] w-full rounded-md border border-border/70 bg-muted/50 object-contain"
            />
          ) : null}
        </DockedRimBody>

        <DockedRimRow className="py-1.5">
          <span className="truncate text-[11.5px] text-muted-foreground">{footerHint}</span>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 px-2.5 text-[11.5px]"
              disabled={submitting}
              data-slot="computer-confirm-deny"
              onClick={() => void onRespondConfirmation(pendingConfirm.confirmId, 'deny')}
            >
              <X className="size-3" strokeWidth={1.8} aria-hidden="true" />
              <span>{t('computerRim.actionDeny')}</span>
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              className="h-6 px-2.5 text-[11.5px]"
              disabled={submitting}
              data-slot="computer-confirm-allow-once"
              onClick={() => void onRespondConfirmation(pendingConfirm.confirmId, 'allow_once')}
            >
              <Check className="size-3" strokeWidth={1.8} aria-hidden="true" />
              <span>{approveButtonLabel}</span>
            </Button>
          </div>
        </DockedRimRow>
      </div>
    );
  }

  // 2. 活跃控制中（含状态待核对与 Windows 管理员权限等待）
  if (activeLease) {
    const isUnknown = activeLease.state === 'unknown';
    const isAwaitingElevation = activeLease.reason === 'awaiting_elevation' && !isUnknown;
    const targetName = activeLease.windowTitle
      ? `${activeLease.appName} · ${activeLease.windowTitle}`
      : activeLease.appName;
    const statusText = isAwaitingElevation
      ? t('computerRim.statusAwaitingElevation')
      : isUnknown
      ? t('computerRim.statusUnknown', { target: targetName })
      : t('computerRim.statusActive', { target: targetName });

    return (
      <DockedRimRow
        data-slot="computer-active-rim"
        data-lease-id={activeLease.leaseId}
        data-control-state={activeLease.state}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            aria-hidden="true"
            className={cn(
              'size-2 shrink-0 rounded-full',
              isUnknown ? 'bg-destructive' : isAwaitingElevation ? 'bg-amber' : 'bg-primary',
            )}
          />
          <Laptop
            className={cn(
              'size-3.5 shrink-0',
              isUnknown ? 'text-destructive' : isAwaitingElevation ? 'text-amber' : 'text-emphasis',
            )}
            strokeWidth={1.8}
            aria-hidden="true"
          />
          <span className="truncate text-[12px] text-foreground">{statusText}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!isUnknown ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 px-2 text-[11.5px]"
              disabled={submitting}
              data-slot="computer-rim-takeover"
              onClick={() => void onTakeover(activeLease.leaseId)}
            >
              <Hand className="size-3" strokeWidth={1.8} aria-hidden="true" />
              <span>{t('computerRim.actionTakeover')}</span>
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={submitting}
            data-slot="computer-rim-stop"
            className="h-6 px-2 text-[11.5px] text-destructive hover:text-destructive"
            onClick={() => void onStop(activeLease.leaseId)}
          >
            <Square className="size-3" strokeWidth={1.8} aria-hidden="true" />
            <span>{t('computerRim.actionStop')}</span>
          </Button>
        </div>
      </DockedRimRow>
    );
  }

  // 3. 人工接管后 120 秒交还条
  if (handbackHint) {
    const remainingSeconds = computeRemainingSeconds(handbackHint, nowMs);
    const targetName = handbackHint.windowTitle
      ? `${handbackHint.appName} · ${handbackHint.windowTitle}`
      : handbackHint.appName;
    const statusText = handbackHint.settling
      ? t('computerRim.statusSettling', {
          target: targetName,
          remaining: remainingSeconds,
          total: HANDBACK_TOTAL_WINDOW_SECONDS,
        })
      : t('computerRim.statusReady', {
          target: targetName,
          remaining: remainingSeconds,
          total: HANDBACK_TOTAL_WINDOW_SECONDS,
        });

    return (
      <DockedRimRow
        data-slot="computer-handback-rim"
        data-lease-id={handbackHint.leaseId}
        data-settling={handbackHint.settling ? 'true' : 'false'}
        data-remaining-seconds={String(remainingSeconds)}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Laptop className="size-3.5 shrink-0 text-amber" strokeWidth={1.8} aria-hidden="true" />
          <span className="truncate text-[12px] text-foreground">{statusText}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="default"
            size="sm"
            className="h-6 px-2.5 text-[11.5px]"
            disabled={handbackHint.settling || submitting}
            data-slot="computer-handback-confirm"
            onClick={() => void onConfirmHandback(handbackHint.leaseId)}
          >
            <Play className="size-3" strokeWidth={1.8} aria-hidden="true" />
            <span>{t('computerRim.actionConfirmHandback')}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-[11.5px]"
            disabled={submitting}
            data-slot="computer-handback-dismiss"
            onClick={() => void onDismissHandback(handbackHint.leaseId)}
          >
            <X className="size-3" strokeWidth={1.8} aria-hidden="true" />
            <span>{t('computerRim.actionDismiss')}</span>
          </Button>
        </div>
      </DockedRimRow>
    );
  }

  return null;
};
ComputerUseRimContent.displayName = 'ComputerUseRimContent';
