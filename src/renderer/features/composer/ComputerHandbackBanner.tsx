/**
 * `[Renderer]` 人工接管后输入框上方的 120 秒电脑控制权交还提醒横幅。
 *
 * @remarks
 * 复用通用 {@link ControlStatusPill} 光学胶囊原语；当上一步操作尚未安全收敛（`settling === true`）时，
 * 显式禁用「交还并重新读取」按钮并说明原因，收敛完成且仍在 120 秒窗内时允许一键交还并重读窗口画面。
 */

import * as React from 'react';
import { Laptop, Play, X } from 'lucide-react';
import type { ComputerHandbackHint } from '@shared/types/computer';
import {
  ControlStatusPill,
  type ControlStatusPillAction,
} from '@/components/ui/ControlStatusPill';
import { useAppTranslation } from '@/i18n/useAppTranslation';

// ==============================
// 导出 120 秒交还提醒横幅属性与组件
// ==============================

/** {@link ComputerHandbackBanner} 组件属性（对应 `design/0062`）。 */
export interface ComputerHandbackBannerProps {
  /** 当前活跃的人工接管交还提醒元数据。 */
  readonly hint: ComputerHandbackHint;
  /** 正在提交交还或结束请求时置为 `true`。 */
  readonly submitting?: boolean;
  /** 点击「交还并重新读取」回调。 */
  readonly onConfirmHandback: (leaseId: string) => void | Promise<void>;
  /** 点击「结束」回调。 */
  readonly onDismissHandback: (leaseId: string) => void | Promise<void>;
}

const HANDBACK_TOTAL_WINDOW_SECONDS = 120;

function computeRemainingSeconds(hint: ComputerHandbackHint, nowMs: number): number {
  if (typeof hint.expiresAtMs === 'number' && Number.isFinite(hint.expiresAtMs) && hint.expiresAtMs > 0) {
    return Math.max(
      0,
      Math.min(HANDBACK_TOTAL_WINDOW_SECONDS, Math.ceil((hint.expiresAtMs - nowMs) / 1000)),
    );
  }
  return Math.max(0, Math.min(HANDBACK_TOTAL_WINDOW_SECONDS, Math.round(hint.remainingSeconds)));
}

/**
 * `[Renderer]` 输入栏顶部的 120 秒电脑控制权交还提示横幅。
 */
export const ComputerHandbackBanner: React.FC<ComputerHandbackBannerProps> = ({
  hint,
  submitting = false,
  onConfirmHandback,
  onDismissHandback,
}) => {
  const { t } = useAppTranslation('composer');
  const [nowMs, setNowMs] = React.useState(() => Date.now());

  React.useEffect(() => {
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [hint.leaseId, hint.controlEpoch, hint.expiresAtMs]);

  const remainingSeconds = computeRemainingSeconds(hint, nowMs);
  const targetName = hint.windowTitle ? `${hint.appName} · ${hint.windowTitle}` : hint.appName;
  const statusText = hint.settling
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

  const actions: ControlStatusPillAction[] = [
    {
      id: 'confirm-handback',
      label: t('computerRim.actionConfirmHandback'),
      icon: <Play className="size-3" strokeWidth={1.8} aria-hidden="true" />,
      variant: 'primary',
      disabled: hint.settling || submitting,
      dataSlot: 'computer-handback-confirm',
      onClick: () => void onConfirmHandback(hint.leaseId),
    },
    {
      id: 'dismiss-handback',
      label: t('computerRim.actionDismiss'),
      icon: <X className="size-3" strokeWidth={1.8} aria-hidden="true" />,
      variant: 'default',
      disabled: submitting,
      dataSlot: 'computer-handback-dismiss',
      onClick: () => void onDismissHandback(hint.leaseId),
    },
  ];

  return (
    <div
      data-slot="computer-handback-banner"
      data-lease-id={hint.leaseId}
      data-settling={hint.settling ? 'true' : 'false'}
      data-remaining-seconds={remainingSeconds}
      className="flex w-full justify-center"
    >
      <ControlStatusPill
        tone="paused_by_human"
        dataSlot="computer-handback-pill"
        leadingIcon={
          <Laptop className="size-3.5 shrink-0 text-amber" strokeWidth={1.8} aria-hidden="true" />
        }
        statusText={statusText}
        actions={actions}
      />
    </div>
  );
};
ComputerHandbackBanner.displayName = 'ComputerHandbackBanner';
