/**
 * `[Renderer]` TOFU 远端设备静态公钥变更（疑似篡改或重装）高危安全阻断弹窗。
 *
 * @remarks
 * 对应设计与规范见 `design/0004`、`design/0033` 与 `spec/0004`。
 * 当 `hub.connectNode` 检测到远端守护进程下发的公钥与本地已钉扎指纹不一致时，
 * 系统立即阻断连接并弹出本组件。默认聚焦与主安全动作为「取消连接」；仅当用户在目标电脑
 * 核对设备指纹并显式勾选风险确认复选框后，才解锁「更新信任并重新连接」高危操作。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import { Check, Copy, ShieldAlert, Terminal } from 'lucide-react';
import type { HubPubKeyMismatchDetail } from '@shared/contracts/desktop-api';
import { AsyncActionButton } from '@/components/common';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { copyHubText } from './hubHelpers';

// ==============================
// 导出属性契约与组件实现
// ==============================

/**
 * {@link PubKeyMismatchDialog} 组件输入属性。
 */
export interface PubKeyMismatchDialogProps {
  /** 是否显示阻断弹窗。 */
  readonly open: boolean;
  /** 结构化的公钥不一致详情；无告警时为 `null`。 */
  readonly mismatch: HubPubKeyMismatchDetail | null;
  /** 可选的人类可读设备名称（如主机名）。 */
  readonly deviceName?: string;
  /** 是否正在执行更新信任后的重连请求。 */
  readonly reconnecting?: boolean;
  /** 可选的重连失败错误提示。 */
  readonly error?: string | null;
  /** 点击取消、关闭弹窗或按下 Escape 时的回调。 */
  readonly onCancel: () => void;
  /** 用户勾选核对确认并点击高危确认按钮时的回调。 */
  readonly onConfirmTrust: (mismatch: HubPubKeyMismatchDetail) => Promise<void> | void;
}

/**
 * `[Renderer]` 设备身份指纹变更安全警告与二次确认阻断弹窗。
 */
export const PubKeyMismatchDialog: React.FC<PubKeyMismatchDialogProps> = ({
  open,
  mismatch,
  deviceName,
  reconnecting = false,
  error,
  onCancel,
  onConfirmTrust,
}) => {
  const [confirmed, setConfirmed] = React.useState(false);
  const [copiedCmd, setCopiedCmd] = React.useState(false);

  const mismatchKey = mismatch
    ? `${mismatch.hubUrl}::${mismatch.daemonId}::${mismatch.actualPubKeyB64}`
    : '';

  React.useEffect(() => {
    setConfirmed(false);
    setCopiedCmd(false);
  }, [open, mismatchKey]);

  const handleCopyCommand = async () => {
    const ok = await copyHubText('verdor identity');
    if (ok) {
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    }
  };

  if (!mismatch) {
    return null;
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !reconnecting) {
          onCancel();
        }
      }}
    >
      <DialogContent
        data-slot="pubkey-mismatch-dialog"
        className="max-w-[520px] select-none"
        showCloseButton={!reconnecting}
      >
        <DialogHeader>
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border border-destructive/30 bg-destructive/10 text-destructive"
            >
              <ShieldAlert className="size-5" strokeWidth={1.75} />
            </span>
            <div className="min-w-0 flex-1 space-y-1">
              <DialogTitle>设备身份指纹已变更，已自动阻止连接</DialogTitle>
              <DialogDescription>
                {deviceName ? `目标设备「${deviceName}」` : '目标远端设备'}
                本次返回的加密身份指纹与本机此前记录的不一致。这通常意味着目标电脑重装了服务或重置了密钥，但也可能存在中间人篡改风险。
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {/* 双指纹对照区 */}
        <div
          data-slot="pubkey-mismatch-fingerprints"
          className="space-y-2.5 rounded-lg border border-destructive/30 bg-destructive/6 p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
            <span className="text-muted-foreground">本地已记录指纹</span>
            <code
              data-slot="pubkey-expected-fingerprint"
              className="select-text rounded-sm border border-border bg-background px-2 py-0.5 font-mono text-[13px] font-semibold tracking-[0.06em] text-foreground"
            >
              {mismatch.expectedFingerprint}
            </code>
          </div>
          <div className="h-px bg-border/70" />
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
            <span className="font-medium text-destructive">本次收到的新指纹</span>
            <code
              data-slot="pubkey-actual-fingerprint"
              className="select-text rounded-sm border border-destructive/40 bg-background px-2 py-0.5 font-mono text-[13px] font-semibold tracking-[0.06em] text-destructive"
            >
              {mismatch.actualFingerprint}
            </code>
          </div>
        </div>

        {/* 宿主机核对指引 */}
        <div className="space-y-2 rounded-lg border border-border bg-muted/45 px-3.5 py-3 text-[12.5px] leading-relaxed text-muted-foreground">
          <div className="flex items-center gap-1.5 font-medium text-foreground">
            <Terminal className="size-3.5 text-emphasis" strokeWidth={1.75} />
            <span>如何安全核对设备指纹</span>
          </div>
          <p>
            请在目标电脑的终端运行以下命令，核对输出的 8 位设备指纹是否与上方「本次收到的新指纹」完全一致：
          </p>
          <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-1.5">
            <code className="select-text font-mono text-[12px] text-foreground">
              verdor identity
            </code>
            <button
              type="button"
              onClick={() => void handleCopyCommand()}
              className="inline-flex shrink-0 items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              {copiedCmd ? (
                <>
                  <Check className="size-3 text-emphasis" strokeWidth={2} />
                  <span>已复制</span>
                </>
              ) : (
                <>
                  <Copy className="size-3" strokeWidth={1.75} />
                  <span>复制命令</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* 显式二次确认勾选 */}
        <label
          data-slot="pubkey-mismatch-confirm-label"
          className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-card px-3.5 py-2.5 text-[12.5px] leading-relaxed text-foreground tx-fast hover:bg-accent/40"
        >
          <input
            type="checkbox"
            data-slot="pubkey-mismatch-checkbox"
            checked={confirmed}
            disabled={reconnecting}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-destructive cursor-pointer"
          />
          <span>我已核对确认该设备重装或更换了密钥，更新本地信任</span>
        </label>

        {error ? (
          <div
            role="alert"
            data-slot="pubkey-mismatch-error"
            className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
          >
            {presentError(error).message}
          </div>
        ) : null}

        <DialogFooter className="pt-1">
          <AsyncActionButton
            variant="destructive"
            size="sm"
            data-slot="pubkey-mismatch-trust-btn"
            disabled={!confirmed || reconnecting}
            loading={reconnecting}
            loadingText="正在更新信任并连接…"
            onClick={() => onConfirmTrust(mismatch)}
          >
            更新信任并重新连接
          </AsyncActionButton>
          <Button
            type="button"
            variant="default"
            size="sm"
            autoFocus
            data-slot="pubkey-mismatch-cancel-btn"
            disabled={reconnecting}
            onClick={onCancel}
          >
            取消连接
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
PubKeyMismatchDialog.displayName = 'PubKeyMismatchDialog';
