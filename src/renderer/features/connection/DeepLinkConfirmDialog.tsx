/**
 * `[Renderer]` `verdor://` 外部魔术地址高危操作人工确认弹窗组件。
 *
 * @remarks
 * 严格遵循 `design/0047 §三.1`、`spec/0007`（零工程黑话自然语言表达）与 `spec/0008`
 * （`@base-ui/react` `Dialog`、100% 语义 Token、6 级 `--z-modal`、`user-select: none` 仅域名/前缀/指纹放行）：
 * - 凡涉及 `hub_pair`、`hub_login`、`connect` 的外部唤起，均必须经用户在此显式核对目标域名/端点后方可继续；
 * - `hub_pair` 仅展示脱敏前缀，完整一次性配对码绝不暴露至渲染层，确认时仅回传一次性凭证标识交由主进程兑牌；
 * - 取消或关闭时立即回调上层释放主进程暂存槽。
 */

import * as React from 'react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { AlertTriangle, ExternalLink, Globe, KeyRound, ShieldCheck } from 'lucide-react';
import type { VerdorDeepLinkEvent } from '@shared/contracts/apis/deep-link';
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
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { REMOTE_INPUT_CLASS } from './remoteNodeConfig';

// ==============================
// 导出确认弹窗事件类型与属性契约
// ==============================

/** 需要弹出人工确认对话框的 `verdor://` 魔术地址事件子集。 */
export type ConfirmableDeepLinkEvent = Extract<
  VerdorDeepLinkEvent,
  { readonly kind: 'hub_pair' | 'direct_pair' | 'hub_login' | 'connect' }
>;

/** {@link DeepLinkConfirmDialog} 组件属性。 */
export interface DeepLinkConfirmDialogProps {
  /** 当前待确认的魔术地址事件；为 `null` 时关闭弹窗。 */
  readonly event: ConfirmableDeepLinkEvent | null;
  /** 当前是否检测到可绑定的本机后台服务（用于 `hub_pair` 给出温和指引）。 */
  readonly hasPersistentLocalDaemon: boolean;
  /** 是否正在执行确认提交动作。 */
  readonly submitting?: boolean;
  /** 确认失败时向用户展示的自然语言错误提示。 */
  readonly error?: string | null;
  /** 本次 `hub_pair` / `direct_pair` 请求对应的主进程一次性槽是否已被消费（失败后提示用户重新发起）。 */
  readonly pairConsumed?: boolean;
  /** 点击确认执行 `hub_pair` 节点接入回调。 */
  readonly onConfirmHubPair: (requestId: string, clientName?: string) => Promise<void> | void;
  /** 点击确认执行 `direct_pair` 离线直连配对回调。 */
  readonly onConfirmDirectPair?: (requestId: string, alias?: string) => Promise<void> | void;
  /** 在 `hub_pair` 弹窗中改用账号登录的快捷引导回调。 */
  readonly onSwitchHubPairToLogin: (requestId: string, hubUrl: string) => void;
  /** 点击确认执行 `hub_login` 前往登录回调。 */
  readonly onConfirmHubLogin: (requestId: string, hubUrl: string) => void;
  /** 点击确认执行 `connect` 前往核对连接回调。 */
  readonly onConfirmConnect: (
    event: Extract<ConfirmableDeepLinkEvent, { readonly kind: 'connect' }>,
  ) => void;
  /** 取消、按 Escape 或关闭弹窗时的清理回调。 */
  readonly onDismiss: (requestId: string) => void;
}

// ==============================
// 导出魔术地址确认弹窗组件
// ==============================

/**
 * `[Renderer]` 外部 `verdor://` 链接安全核对与确认模态弹窗。
 */
export const DeepLinkConfirmDialog: React.FC<DeepLinkConfirmDialogProps> = ({
  event,
  hasPersistentLocalDaemon,
  submitting = false,
  error = null,
  pairConsumed = false,
  onConfirmHubPair,
  onConfirmDirectPair,
  onSwitchHubPairToLogin,
  onConfirmHubLogin,
  onConfirmConnect,
  onDismiss,
}) => {
  const { t } = useAppTranslation('nav');
  const [nodeLabel, setNodeLabel] = React.useState('');

  React.useEffect(() => {
    if (event?.kind === 'hub_pair' || event?.kind === 'direct_pair') {
      setNodeLabel(event.label ?? '');
    } else {
      setNodeLabel('');
    }
  }, [event]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && event && !submitting) {
      onDismiss(event.requestId);
    }
  };

  if (!event) {
    return null;
  }

  const headerMeta =
    event.kind === 'hub_pair'
      ? {
          icon: <KeyRound className="size-4 text-emphasis" strokeWidth={1.75} />,
          title: t('connection.deepLink.hubPairTitle'),
          description: t('connection.deepLink.hubPairDesc'),
        }
      : event.kind === 'direct_pair'
        ? {
            icon: <ShieldCheck className="size-4 text-emphasis" strokeWidth={1.75} />,
            title: t('connection.deepLink.directPairTitle'),
            description: t('connection.deepLink.directPairDescription'),
          }
        : event.kind === 'hub_login'
          ? {
              icon: <ExternalLink className="size-4 text-emphasis" strokeWidth={1.75} />,
              title: t('connection.deepLink.hubLoginTitle'),
              description: t('connection.deepLink.hubLoginDesc'),
            }
          : {
              icon: <Globe className="size-4 text-emphasis" strokeWidth={1.75} />,
              title: t('connection.deepLink.connectTitle'),
              description: t('connection.deepLink.connectDesc'),
            };

  return (
    <Dialog open={true} onOpenChange={handleOpenChange}>
      <DialogContent
        data-slot="deep-link-confirm-dialog"
        className="max-w-[460px] select-none"
        showCloseButton={!submitting}
        onEscapeKeyDown={(e) => {
          if (submitting) {
            e.preventDefault();
          }
        }}
      >
        <DialogHeader>
          <div className="flex items-center gap-2">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-emphasis/10">
              {headerMeta.icon}
            </span>
            <DialogTitle>{headerMeta.title}</DialogTitle>
          </div>
          <DialogDescription>{headerMeta.description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {event.kind === 'hub_pair' ? (
            <>
              <div className="space-y-2.5 rounded-xl border border-border bg-muted/45 p-3.5 text-[12.5px]">
                <div className="space-y-1">
                  <div className="text-[11.5px] text-muted-foreground">
                    {t('connection.deepLink.targetServiceUrl')}
                  </div>
                  <code
                    data-slot="deep-link-hub-url"
                    className="block select-text break-all rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-[12px] text-foreground"
                  >
                    {event.hubUrl}
                  </code>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <span className="text-[11.5px] text-muted-foreground">
                    {t('connection.deepLink.oneTimeCodePrefix')}
                  </span>
                  <code
                    data-slot="deep-link-code-prefix"
                    className="select-text rounded-md border border-border bg-background px-2 py-0.5 font-mono text-[11.5px] text-foreground"
                  >
                    {event.codePrefix}
                  </code>
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="deep-link-node-label"
                  className="text-[12px] text-muted-foreground"
                >
                  {t('connection.deepLink.localNodeNameLabel')}
                </label>
                <input
                  id="deep-link-node-label"
                  type="text"
                  data-slot="deep-link-node-label-input"
                  value={nodeLabel}
                  disabled={submitting || pairConsumed}
                  onChange={(e) => setNodeLabel(e.target.value)}
                  placeholder={t('connection.deepLink.localNodeNamePlaceholder')}
                  className={cn(REMOTE_INPUT_CLASS, 'select-text')}
                />
              </div>

              {!hasPersistentLocalDaemon ? (
                <div
                  data-slot="deep-link-local-daemon-hint"
                  className="flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2.5 text-[12px] leading-relaxed text-muted-foreground"
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-emphasis" strokeWidth={1.75} />
                  <span>{t('connection.deepLink.noLocalDaemonHint')}</span>
                </div>
              ) : null}
            </>
          ) : event.kind === 'direct_pair' ? (
            <>
              <div className="space-y-2.5 rounded-xl border border-border bg-muted/45 p-3.5 text-[12.5px]">
                <div className="space-y-1">
                  <div className="text-[11.5px] text-muted-foreground">
                    {t('connection.deepLink.directPairAddresses')}
                  </div>
                  <ul
                    data-slot="deep-link-direct-addrs"
                    className="space-y-1"
                  >
                    {event.addrs.map((addr) => (
                      <li key={addr}>
                        <code className="block select-text break-all rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-[12px] text-foreground">
                          {addr}
                        </code>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                    <ShieldCheck className="size-3.5 text-emphasis" strokeWidth={1.75} />
                    <span>{t('connection.deepLink.directPairFingerprint')}</span>
                  </div>
                  <code
                    data-slot="deep-link-direct-fingerprint"
                    className="block select-text break-all rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-[11.5px] text-foreground"
                  >
                    {event.certSha256}
                  </code>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <span className="text-[11.5px] text-muted-foreground">
                    {t('connection.deepLink.directPairCodePrefix')}
                  </span>
                  <code
                    data-slot="deep-link-code-prefix"
                    className="select-text rounded-md border border-border bg-background px-2 py-0.5 font-mono text-[11.5px] text-foreground"
                  >
                    {event.codePrefix}
                  </code>
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="deep-link-direct-alias"
                  className="text-[12px] text-muted-foreground"
                >
                  {t('connection.deepLink.directPairAliasLabel')}
                </label>
                <input
                  id="deep-link-direct-alias"
                  type="text"
                  data-slot="deep-link-direct-alias-input"
                  value={nodeLabel}
                  disabled={submitting || pairConsumed}
                  onChange={(e) => setNodeLabel(e.target.value)}
                  placeholder={t('connection.deepLink.directPairAliasPlaceholder')}
                  className={cn(REMOTE_INPUT_CLASS, 'select-text')}
                />
              </div>
            </>
          ) : event.kind === 'hub_login' ? (
            <div className="space-y-2 rounded-xl border border-border bg-muted/45 p-3.5 text-[12.5px]">
              <div className="text-[11.5px] text-muted-foreground">
                {t('connection.deepLink.targetHubUrl')}
              </div>
              <code
                data-slot="deep-link-hub-url"
                className="block select-text break-all rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-[12px] text-foreground"
              >
                {event.hubUrl}
              </code>
              <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                {t('connection.deepLink.hubLoginNote')}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 rounded-xl border border-border bg-muted/45 p-3.5 text-[12.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] text-muted-foreground">
                  {t('connection.deepLink.connectionMode')}
                </span>
                <span className="font-medium text-foreground">
                  {event.mode === 'hub'
                    ? t('connection.deepLink.modeHub')
                    : t('connection.deepLink.modeDirect')}
                </span>
              </div>
              {event.label ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] text-muted-foreground">
                    {t('connection.deepLink.deviceNote')}
                  </span>
                  <span className="truncate font-medium text-foreground">{event.label}</span>
                </div>
              ) : null}
              {event.endpoint ? (
                <div className="space-y-1">
                  <div className="text-[11.5px] text-muted-foreground">
                    {t('connection.deepLink.targetAddress')}
                  </div>
                  <code
                    data-slot="deep-link-connect-endpoint"
                    className="block select-text break-all rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-[12px] text-foreground"
                  >
                    {event.endpoint}
                  </code>
                </div>
              ) : null}
              {event.fingerprint ? (
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                    <ShieldCheck className="size-3.5 text-emphasis" strokeWidth={1.75} />
                    <span>{t('connection.deepLink.attachedFingerprint')}</span>
                  </div>
                  <code
                    data-slot="deep-link-connect-fingerprint"
                    className="block select-text break-all rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-[11.5px] text-foreground"
                  >
                    {event.fingerprint}
                  </code>
                </div>
              ) : null}
            </div>
          )}

          {error ? (
            <div
              role="alert"
              data-slot="deep-link-confirm-error"
              className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] leading-relaxed text-destructive"
            >
              <ErrorMessage error={error} />
            </div>
          ) : null}
        </div>

        <DialogFooter className="pt-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-slot="deep-link-cancel-btn"
            disabled={submitting}
            onClick={() => onDismiss(event.requestId)}
          >
            {pairConsumed ? t('connection.deepLink.close') : t('connection.deepLink.cancel')}
          </Button>

          {event.kind === 'hub_pair' ? (
            <>
              {!hasPersistentLocalDaemon ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-slot="deep-link-switch-login-btn"
                  disabled={submitting}
                  onClick={() => onSwitchHubPairToLogin(event.requestId, event.hubUrl)}
                >
                  {t('connection.deepLink.switchToAccountLogin')}
                </Button>
              ) : null}
              {!pairConsumed ? (
                <AsyncActionButton
                  variant="default"
                  size="sm"
                  data-slot="deep-link-confirm-btn"
                  loading={submitting}
                  loadingText={t('connection.deepLink.connecting')}
                  onClick={() =>
                    onConfirmHubPair(event.requestId, nodeLabel.trim() || undefined)
                  }
                >
                  {t('connection.deepLink.confirmPair')}
                </AsyncActionButton>
              ) : null}
            </>
          ) : event.kind === 'direct_pair' ? (
            !pairConsumed ? (
              <AsyncActionButton
                variant="default"
                size="sm"
                data-slot="deep-link-confirm-btn"
                loading={submitting}
                loadingText={t('connection.deepLink.connecting')}
                onClick={() =>
                  onConfirmDirectPair?.(event.requestId, nodeLabel.trim() || undefined)
                }
              >
                {t('connection.deepLink.directPairConfirm')}
              </AsyncActionButton>
            ) : null
          ) : event.kind === 'hub_login' ? (
            <Button
              type="button"
              variant="default"
              size="sm"
              data-slot="deep-link-confirm-btn"
              onClick={() => onConfirmHubLogin(event.requestId, event.hubUrl)}
            >
              {t('connection.deepLink.goToLogin')}
            </Button>
          ) : (
            <Button
              type="button"
              variant="default"
              size="sm"
              data-slot="deep-link-confirm-btn"
              onClick={() => onConfirmConnect(event)}
            >
              {t('connection.deepLink.goToVerifyAndConnect')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
DeepLinkConfirmDialog.displayName = 'DeepLinkConfirmDialog';
