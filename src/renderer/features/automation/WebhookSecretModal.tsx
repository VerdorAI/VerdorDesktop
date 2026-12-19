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
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export interface WebhookSecretModalProps {
  readonly open: boolean;
  readonly scheduleTitle: string;
  readonly webhookSecret: string;
  readonly endpointPath: string;
  readonly isRotation?: boolean;
  readonly onClose: () => void;
}

/**
 * `[Renderer]` 外部回调一次性明文密钥确认弹窗。
 */
export const WebhookSecretModal: React.FC<WebhookSecretModalProps> = ({
  open,
  scheduleTitle,
  webhookSecret,
  endpointPath,
  isRotation = false,
  onClose,
}) => {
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
      <DialogContent data-slot="automation-webhook-secret-modal" className="max-w-md select-none">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="size-4 text-primary" strokeWidth={1.75} aria-hidden="true" />
            <span>{isRotation ? '外部回调新密钥已生成' : '外部回调密钥已生成'}</span>
          </DialogTitle>
          <DialogDescription>
            计划「{scheduleTitle || '未命名计划'}」的外部回调密钥仅在此展示一次，关闭窗口后将无法再次查看明文。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="rounded-lg border border-amber/30 bg-amber/10 px-3 py-2.5 text-[12px] leading-relaxed text-foreground">
            <div className="flex items-start gap-2">
              <ShieldAlert
                className="mt-0.5 size-4 shrink-0 text-amber"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span>
                请立即妥善保存此密钥。如果遗失，可随时在计划详情页点击「轮换密钥」重新签发。
              </span>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[12px] font-medium text-muted-foreground">一次性回调密钥</div>
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2">
              <code
                data-slot="automation-webhook-secret-value"
                className="min-w-0 flex-1 break-all font-mono text-[12.5px] text-foreground select-text"
              >
                {webhookSecret}
              </code>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-slot="automation-copy-secret-btn"
                onClick={() => void copyText(webhookSecret, 'secret')}
              >
                {copiedSecret ? (
                  <Check className="size-3.5 text-primary" strokeWidth={2} />
                ) : (
                  <Copy className="size-3.5" strokeWidth={1.75} />
                )}
                <span>{copiedSecret ? '已复制' : '复制'}</span>
              </Button>
            </div>
          </div>

          {endpointPath ? (
            <div className="space-y-1.5">
              <div className="text-[12px] font-medium text-muted-foreground">回调端点路径</div>
              <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2">
                <code className="min-w-0 flex-1 break-all font-mono text-[12px] text-foreground select-text">
                  {endpointPath}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void copyText(endpointPath, 'path')}
                >
                  {copiedPath ? (
                    <Check className="size-3.5 text-primary" strokeWidth={2} />
                  ) : (
                    <Copy className="size-3.5" strokeWidth={1.75} />
                  )}
                  <span>{copiedPath ? '已复制' : '复制'}</span>
                </Button>
              </div>
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="default"
            size="sm"
            data-slot="automation-secret-done-btn"
            onClick={onClose}
          >
            我已保存并关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
WebhookSecretModal.displayName = 'WebhookSecretModal';
