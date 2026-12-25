/**
 * `[Renderer]` 开放通用 RFC 8628 OAuth Device Flow 授权引导卡 SDUI 原语（`kind: "device_auth_card"`）。
 *
 * @remarks
 * 承接 `design/0078` 与 `spec/0005` / `spec/0007` / `spec/0008`：
 * - 展示大号等宽一次性设备码、「复制设备码并打开浏览器」一键动作、倒计时/轮询提示；
 * - 支持已连接账号 `@accountLogin` 展示与断开连接操作；
 * - 提供默认折叠的手动访问令牌（PAT）输入保存备选入口，全链路零特定托管平台硬编码。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  KeyRound,
  LogOut,
} from 'lucide-react';
import { interpolateSafeText } from '../safeExpr';
import type { SduiNodeProps } from '../sduiStyles';
import type { SduiActionHandler } from './context';

// ==============================
// 导出设备码授权卡原语属性契约
// ==============================

/**
 * {@link SduiDeviceAuthCardNode} 组件输入属性。
 */
export interface SduiDeviceAuthCardProps extends Omit<SduiNodeProps, 'onAction'> {
  /** 动作派发回调。 */
  readonly onAction: SduiActionHandler;
  /** 已解析的节点 `propsJson` 字典。 */
  readonly props: Record<string, unknown>;
}

// ==============================
// 导出设备码授权卡原语组件
// ==============================

/**
 * `[Renderer]` 渲染通用 OAuth Device Flow 授权卡原语（`kind: "device_auth_card"`）。
 */
export const SduiDeviceAuthCardNode: React.FC<SduiDeviceAuthCardProps> = ({
  node,
  props,
  state,
  onStateChange,
  onAction,
}) => {
  const [copied, setCopied] = React.useState(false);
  const copiedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [patExpanded, setPatExpanded] = React.useState(props.status === 'no_client_id');
  const [localPat, setLocalPat] = React.useState('');

  React.useEffect(
    () => () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    },
    [],
  );

  const accountLogin = String(props.accountLogin ?? '').trim();
  const status = String(props.status ?? '').trim().toLowerCase();
  const isConnected = Boolean(accountLogin || props.connected === true || status === 'connected');
  const userCode = String(props.userCode ?? '').trim();
  const verificationUri = String(props.verificationUri ?? '').trim();
  const expiresInSec =
    typeof props.expiresInSec === 'number' ? Math.max(0, Math.trunc(props.expiresInSec)) : 0;
  const message =
    interpolateSafeText(String(props.message ?? node.text ?? ''), state) ||
    (isConnected ? '账号已连接' : '通过浏览器输入一次性设备码完成安全授权');

  const startActionId = String(props.startActionId ?? node.actionId ?? '').trim();
  const cancelActionId = String(props.cancelActionId ?? '').trim();
  const disconnectActionId = String(props.disconnectActionId ?? '').trim();
  const savePatActionId = String(props.savePatActionId ?? '').trim();
  const patStateKey = String(props.patStateKey ?? '').trim();
  const patValue =
    patStateKey && typeof state[patStateKey] === 'string' ? String(state[patStateKey]) : localPat;

  const handleCopyAndOpen = () => {
    if (userCode && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(userCode).catch(() => {});
      setCopied(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => {
        copiedTimerRef.current = null;
        setCopied(false);
      }, 1800);
    }
    if (verificationUri) {
      onAction({
        actionId: 'open_device_verification',
        actionKind: 'open_link',
        payloadJson: JSON.stringify({ url: verificationUri }),
      });
    }
  };

  return (
    <div
      data-sdui-node={node.id}
      data-sdui-kind="device_auth_card"
      data-auth-status={isConnected ? 'connected' : status || 'idle'}
      className="space-y-3 rounded-xl border border-border/80 bg-card p-3.5 text-[12px] select-none"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-semibold text-foreground">
          {interpolateSafeText(node.label, state) || '连接外部服务账号'}
        </span>
        {props.host ? (
          <span className="font-mono text-[10.5px] text-muted-foreground">
            {String(props.host)}
          </span>
        ) : null}
      </div>

      {isConnected ? (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2">
          <span className="truncate font-mono text-[12px] font-medium text-foreground">
            {accountLogin ? `@${accountLogin.replace(/^@/, '')}` : message}
          </span>
          {disconnectActionId ? (
            <button
              type="button"
              data-sdui-auth-disconnect="true"
              onClick={() =>
                onAction({
                  actionId: disconnectActionId,
                  actionKind: 'call_plugin_action',
                  payloadJson: '{}',
                })
              }
              className="inline-flex h-6.5 shrink-0 items-center gap-1 rounded-md border border-border bg-card px-2 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:text-destructive"
            >
              <LogOut className="size-3" strokeWidth={1.75} />
              <span>断开连接</span>
            </button>
          ) : null}
        </div>
      ) : userCode ? (
        <div className="space-y-2.5">
          <div
            data-slot="sdui-device-user-code"
            className="flex items-center justify-center rounded-lg border border-border bg-muted/45 py-2.5 font-mono text-[20px] font-semibold tracking-[0.14em] text-foreground select-text"
          >
            {userCode}
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">{message}</span>
            {expiresInSec > 0 ? (
              <span className="inline-flex shrink-0 items-center gap-1 font-mono tabular-nums">
                <Clock className="size-3" />
                {Math.ceil(expiresInSec / 60)}m
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-sdui-device-copy-open="true"
              onClick={handleCopyAndOpen}
              className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-[12px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
            >
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              <span>{String(props.copyAndOpenLabel ?? '复制设备码并打开浏览器')}</span>
            </button>
            {cancelActionId ? (
              <button
                type="button"
                onClick={() =>
                  onAction({
                    actionId: cancelActionId,
                    actionKind: 'call_plugin_action',
                    payloadJson: '{}',
                  })
                }
                className="inline-flex h-8 items-center rounded-md border border-border bg-card px-2.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
              >
                {String(props.cancelLabel ?? '取消')}
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <p className="leading-relaxed text-muted-foreground">{message}</p>
          {startActionId && status !== 'no_client_id' ? (
            <button
              type="button"
              data-sdui-device-start="true"
              onClick={() =>
                onAction({
                  actionId: startActionId,
                  actionKind: 'call_plugin_action',
                  payloadJson: '{}',
                })
              }
              className="inline-flex h-8 w-full items-center justify-center rounded-md bg-primary px-3 text-[12px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
            >
              {String(
                status === 'expired' || status === 'error' || status === 'denied'
                  ? (props.retryLabel ?? '重新获取设备码')
                  : (props.startLabel ?? '获取浏览器授权设备码'),
              )}
            </button>
          ) : null}
        </div>
      )}

      {!isConnected && props.allowManualPat !== false && savePatActionId ? (
        <div className="border-t border-border/60 pt-2">
          <button
            type="button"
            data-sdui-pat-toggle="true"
            onClick={() => setPatExpanded((v) => !v)}
            className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
          >
            {patExpanded ? (
              <ChevronDown className="size-3.5" />
            ) : (
              <ChevronRight className="size-3.5" />
            )}
            <KeyRound className="size-3" strokeWidth={1.75} />
            <span>{String(props.patToggleLabel ?? '改用个人访问令牌')}</span>
          </button>
          {patExpanded ? (
            <div className="mt-2 flex items-center gap-1.5">
              <input
                type="password"
                data-sdui-pat-input="true"
                value={patValue}
                onChange={(e) => {
                  setLocalPat(e.target.value);
                  if (patStateKey) onStateChange(patStateKey, e.target.value);
                }}
                placeholder={String(props.patPlaceholder ?? '粘贴访问令牌…')}
                className="h-7.5 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none select-text"
              />
              <button
                type="button"
                data-sdui-pat-save="true"
                disabled={!patValue.trim()}
                onClick={() => {
                  const clean = patValue.trim();
                  if (!clean) return;
                  onAction({
                    actionId: savePatActionId,
                    actionKind: 'call_plugin_action',
                    payloadJson: JSON.stringify({ token: clean, value: clean }),
                  });
                  setLocalPat('');
                }}
                className="inline-flex h-7.5 shrink-0 items-center rounded-md border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:border-emphasis/45 hover:text-emphasis disabled:cursor-not-allowed disabled:opacity-50"
              >
                {String(props.patSaveLabel ?? '保存令牌')}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
