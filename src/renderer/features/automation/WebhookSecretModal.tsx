/**
 * `[Renderer]` 外部回调（Webhook）一次性明文密钥展示弹窗（`design/0065`）。
 *
 * @remarks
 * 明文密钥仅在创建外部回调计划或轮换密钥后展示这一次；关闭后内存中即刻销毁，界面不再回显明文。
 */

import * as React from 'react';
import { Check, Copy, KeyRound, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAppTranslation } from '@/i18n/useAppTranslation';

/** {@link WebhookSecretModal} 组件输入属性。 */
export interface WebhookSecretModalProps {
  /** 弹窗是否处于打开状态。 */
  readonly open: boolean;
  /** 对应自动化计划标题。 */
  readonly scheduleTitle: string;
  /** 服务端一次性返回的外部回调明文密钥（弹窗关闭后由调用方清零）。 */
  readonly webhookSecret: string;
  /** 外部回调触发接口路径。 */
  readonly endpointPath: string;
  /** 是否来自轮换密钥操作（为 `false` 时表示新建计划首次生成）。 */
  readonly isRotation?: boolean;
  /** 确认并关闭弹窗回调。 */
  readonly onClose: () => void;
}

/**
 * `[Renderer]` 外部回调一次性明文密钥确认弹窗（无 header/footer 一体式单表面）。
 */
export const WebhookSecretModal: React.FC<WebhookSecretModalProps> = ({
  open,
  scheduleTitle,
  webhookSecret,
  endpointPath,
  isRotation = false,
  onClose,
}) => {
  const { t } = useAppTranslation('market');
  const [copiedSecret, setCopiedSecret] = React.useState(false);
  const [copiedPath, setCopiedPath] = React.useState(false);

  React.useEffect(() => {
    if (!open) {
      setCopiedSecret(false);
      setCopiedPath(false);
    }
  }, [open]);

  const copyText = React.useCallback(async (text: string, target: 'secret' | 'path') => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      if (target === 'secret') {
        setCopiedSecret(true);
        window.setTimeout(() => setCopiedSecret(false), 1800);
      } else {
        setCopiedPath(true);
        window.setTimeout(() => setCopiedPath(false), 1800);
      }
    } catch {
      // 忽略剪贴板受限环境错误，用户可手动选中文本复制
    }
  }, []);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        data-slot="automation-webhook-secret-modal"
        className="max-w-md gap-4 p-6 select-none"
      >
        <div className="space-y-1.5 pr-7">
          <DialogTitle className="flex items-center gap-2 text-[15.5px] font-medium">
            <KeyRound className="size-4 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
            <span>
              {isRotation
                ? t('automation.webhookModal.titleRotated')
                : t('automation.webhookModal.titleCreated')}
            </span>
          </DialogTitle>
          <DialogDescription className="text-[12.5px] leading-relaxed text-muted-foreground">
            {t('automation.webhookModal.description', {
              title: scheduleTitle || t('automation.webhookModal.untitledSchedule'),
            })}
          </DialogDescription>
        </div>

        <div className="space-y-3.5">
          <div className="flex items-start gap-2 rounded-xl bg-amber/10 px-3.5 py-2.5 text-[12px] leading-relaxed text-foreground">
            <ShieldAlert
              className="mt-0.5 size-4 shrink-0 text-amber"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span>{t('automation.webhookModal.warning')}</span>
          </div>

          <div className="space-y-1.5">
            <div className="text-[12px] font-medium text-muted-foreground">
              {t('automation.webhookModal.secretLabel')}
            </div>
            <div className="flex items-center gap-2 rounded-xl bg-muted/45 px-3 py-2">
              <code
                data-slot="automation-webhook-secret-value"
                className="min-w-0 flex-1 break-all font-mono text-[12.5px] text-foreground select-text"
              >
                {webhookSecret}
              </code>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-slot="automation-copy-secret-btn"
                onClick={() => void copyText(webhookSecret, 'secret')}
                className="h-7 shrink-0 px-2"
              >
                {copiedSecret ? (
                  <Check className="size-3.5 text-emphasis" strokeWidth={2} />
                ) : (
                  <Copy className="size-3.5" strokeWidth={1.75} />
                )}
                <span>
                  {copiedSecret
                    ? t('automation.webhookModal.copied')
                    : t('automation.webhookModal.copy')}
                </span>
              </Button>
            </div>
          </div>

          {endpointPath ? (
            <div className="space-y-1.5">
              <div className="text-[12px] font-medium text-muted-foreground">
                {t('automation.webhookModal.endpointLabel')}
              </div>
              <div className="flex items-center gap-2 rounded-xl bg-muted/45 px-3 py-2">
                <code className="min-w-0 flex-1 break-all font-mono text-[12px] text-foreground select-text">
                  {endpointPath}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void copyText(endpointPath, 'path')}
                  className="h-7 shrink-0 px-2"
                >
                  {copiedPath ? (
                    <Check className="size-3.5 text-emphasis" strokeWidth={2} />
                  ) : (
                    <Copy className="size-3.5" strokeWidth={1.75} />
                  )}
                  <span>
                    {copiedPath
                      ? t('automation.webhookModal.copied')
                      : t('automation.webhookModal.copy')}
                  </span>
                </Button>
              </div>
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-end pt-1">
          <Button
            type="button"
            variant="default"
            size="sm"
            data-slot="automation-secret-done-btn"
            onClick={onClose}
          >
            {t('automation.webhookModal.doneBtn')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
WebhookSecretModal.displayName = 'WebhookSecretModal';
