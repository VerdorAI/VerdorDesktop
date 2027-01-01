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
  SlidersHorizontal,
  Terminal,
} from 'lucide-react';
import { interpolateSafeText } from '../safeExpr';
import type { SduiNodeProps } from '../sduiStyles';
import type { SduiActionHandler } from './context';
import { SduiBlurReveal, useSduiBlurTransition } from './SduiBlurTransition';
import { SduiUserAvatar } from './SduiUserAvatar';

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
  const [clientIdExpanded, setClientIdExpanded] = React.useState(false);
  const [localClientId, setLocalClientId] = React.useState(String(props.oauthClientId ?? ''));
  const [busyAction, setBusyAction] = React.useState<string | null>(null);
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  React.useEffect(() => {
    setLocalClientId(String(props.oauthClientId ?? ''));
  }, [props.oauthClientId]);

  React.useEffect(() => {
    if (props.status === 'no_client_id') {
      setPatExpanded(true);
    }
  }, [props.status]);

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
  const accountAvatar = String(props.accountAvatar ?? '').trim();
  const avatarResolveDataKey =
    typeof props.avatarResolveDataKey === 'string' ? props.avatarResolveDataKey.trim() : undefined;
  const avatarResolveTarget =
    typeof props.avatarResolveTarget === 'string' ? props.avatarResolveTarget.trim() : undefined;
  const authMethod = String(props.authMethod ?? '').trim();
  const authMethodLabel = String(props.authMethodLabel ?? '').trim();
  const status = String(props.status ?? '').trim().toLowerCase();
  const isConnected =
    props.connected === false
      ? false
      : Boolean(accountLogin || props.connected === true || status === 'connected');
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
  const localCliAvailable = props.localCliAvailable === true;
  const localCliActionId = String(props.localCliActionId ?? '').trim();
  const localCliLabel = String(props.localCliLabel ?? '').trim() || '使用本机已登录账号';
  const saveOAuthClientIdActionId = String(props.saveOAuthClientIdActionId ?? '').trim();
  const patStateKey = String(props.patStateKey ?? '').trim();
  const patValue =
    patStateKey && typeof state[patStateKey] === 'string' ? String(state[patStateKey]) : localPat;

  React.useEffect(() => {
    if (isConnected) {
      setPatExpanded(false);
      setClientIdExpanded(false);
    }
  }, [isConnected]);

  const runAction = React.useCallback(
    async (actionKey: string, payload: Parameters<SduiActionHandler>[0]): Promise<boolean> => {
      if (busyAction) return false;
      setBusyAction(actionKey);
      try {
        const result = await Promise.resolve(onAction(payload));
        return result !== false;
      } finally {
        if (mountedRef.current) {
          setBusyAction(null);
        }
      }
    },
    [busyAction, onAction],
  );

  const handleSavePat = React.useCallback(async () => {
    const clean = patValue.trim();
    if (!clean || !savePatActionId || busyAction) return;
    const ok = await runAction(savePatActionId, {
      actionId: savePatActionId,
      actionKind: 'call_plugin_action',
      payloadJson: JSON.stringify({ token: clean, value: clean }),
    });
    if (ok && mountedRef.current) {
      setLocalPat('');
      if (patStateKey) onStateChange(patStateKey, '');
    }
  }, [busyAction, onStateChange, patStateKey, patValue, runAction, savePatActionId]);

  const handleSaveClientId = React.useCallback(async () => {
    if (!saveOAuthClientIdActionId || busyAction) return;
    const clean = localClientId.trim();
    await runAction(saveOAuthClientIdActionId, {
      actionId: saveOAuthClientIdActionId,
      actionKind: 'call_plugin_action',
      payloadJson: JSON.stringify({
        clientId: clean,
        value: clean,
      }),
    });
  }, [busyAction, localClientId, runAction, saveOAuthClientIdActionId]);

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

  const authStatePhase = isConnected ? 'connected' : userCode ? 'code' : status || 'idle';
  const authStateBlurRef = useSduiBlurTransition<HTMLDivElement>(authStatePhase, {
    radiusPx: 2.4,
    yPx: 0,
    fromOpacity: 0.36,
    durationMs: 190,
  });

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

      <div ref={authStateBlurRef} data-slot="sdui-device-auth-body">
      {isConnected ? (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {accountLogin ? (
              <SduiUserAvatar
                name={accountLogin}
                avatarUrl={accountAvatar || avatarResolveTarget}
                resolveDataKey={avatarResolveDataKey}
                size="sm"
              />
            ) : null}
            <span className="truncate font-mono text-[12px] font-medium text-foreground">
              {accountLogin ? `@${accountLogin.replace(/^@/, '')}` : message}
            </span>
            {authMethodLabel || authMethod ? (
              <span
                data-sdui-auth-method={authMethod || undefined}
                className="shrink-0 rounded-sm border border-emphasis/30 bg-emphasis/10 px-1.5 py-px text-[10px] font-medium text-emphasis"
              >
                {authMethodLabel || authMethod}
              </span>
            ) : null}
          </div>
          {disconnectActionId ? (
            <button
              type="button"
              data-sdui-auth-disconnect="true"
              disabled={busyAction !== null}
              onClick={() => {
                void runAction(disconnectActionId, {
                  actionId: disconnectActionId,
                  actionKind: 'call_plugin_action',
                  payloadJson: '{}',
                });
              }}
              className="inline-flex h-6.5 shrink-0 items-center gap-1 rounded-md border border-border bg-card px-2 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:text-destructive disabled:cursor-not-allowed disabled:opacity-50"
            >
              <LogOut className="size-3" strokeWidth={1.75} />
              <span>{String(props.disconnectLabel ?? '断开连接')}</span>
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
                disabled={busyAction !== null}
                onClick={() => {
                  void runAction(cancelActionId, {
                    actionId: cancelActionId,
                    actionKind: 'call_plugin_action',
                    payloadJson: '{}',
                  });
                }}
                className="inline-flex h-8 items-center rounded-md border border-border bg-card px-2.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
              >
                {String(props.cancelLabel ?? '取消')}
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="leading-relaxed text-muted-foreground">{message}</p>
          {startActionId && status !== 'no_client_id' ? (
            <button
              type="button"
              data-sdui-device-start="true"
              disabled={busyAction !== null}
              onClick={() => {
                void runAction(startActionId, {
                  actionId: startActionId,
                  actionKind: 'call_plugin_action',
                  payloadJson: '{}',
                });
              }}
              className="inline-flex h-8 w-full items-center justify-center rounded-md bg-primary px-3 text-[12px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {String(
                status === 'expired' || status === 'error' || status === 'denied'
                  ? (props.retryLabel ?? '重新获取设备码')
                  : (props.startLabel ?? '获取浏览器授权设备码'),
              )}
            </button>
          ) : null}
          {localCliAvailable && localCliActionId ? (
            <button
              type="button"
              data-sdui-local-cli-auth="true"
              disabled={busyAction !== null}
              onClick={() => {
                void runAction(localCliActionId, {
                  actionId: localCliActionId,
                  actionKind: 'call_plugin_action',
                  payloadJson: '{}',
                });
              }}
              className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-border bg-card px-3 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:border-emphasis/45 hover:text-emphasis disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Terminal className="size-3.5" strokeWidth={1.75} />
              <span className="truncate">{localCliLabel}</span>
            </button>
          ) : null}
        </div>
      )}
      </div>

      {!isConnected && props.allowManualPat !== false && savePatActionId ? (
        <div className="space-y-2 border-t border-border/60 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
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
            {saveOAuthClientIdActionId ? (
              <button
                type="button"
                data-sdui-oauth-client-toggle="true"
                onClick={() => setClientIdExpanded((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
              >
                <SlidersHorizontal className="size-3" strokeWidth={1.75} />
                <span>{String(props.oauthClientIdToggleLabel ?? '自定义 OAuth Client ID')}</span>
              </button>
            ) : null}
          </div>
          {patExpanded ? (
            <SduiBlurReveal
              animateOnMount
              radiusPx={2.2}
              yPx={0}
              fromOpacity={0.38}
              durationMs={180}
              className="flex items-center gap-1.5"
            >
              <input
                type="password"
                data-sdui-pat-input="true"
                disabled={busyAction !== null}
                value={patValue}
                onChange={(e) => {
                  setLocalPat(e.target.value);
                  if (patStateKey) onStateChange(patStateKey, e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleSavePat();
                  }
                }}
                placeholder={String(props.patPlaceholder ?? '粘贴访问令牌…')}
                className="h-7.5 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none select-text disabled:cursor-not-allowed disabled:opacity-50"
              />
              <button
                type="button"
                data-sdui-pat-save="true"
                disabled={!patValue.trim() || busyAction !== null}
                onClick={() => {
                  void handleSavePat();
                }}
                className="inline-flex h-7.5 shrink-0 items-center rounded-md border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:border-emphasis/45 hover:text-emphasis disabled:cursor-not-allowed disabled:opacity-50"
              >
                {String(props.patSaveLabel ?? '保存令牌')}
              </button>
            </SduiBlurReveal>
          ) : null}
          {clientIdExpanded && saveOAuthClientIdActionId ? (
            <SduiBlurReveal
              animateOnMount
              radiusPx={2.2}
              yPx={0}
              fromOpacity={0.38}
              durationMs={180}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                data-sdui-oauth-client-input="true"
                disabled={busyAction !== null}
                value={localClientId}
                onChange={(e) => setLocalClientId(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleSaveClientId();
                  }
                }}
                placeholder={String(props.oauthClientIdPlaceholder ?? '留空使用默认配置')}
                className="h-7.5 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none select-text disabled:cursor-not-allowed disabled:opacity-50"
              />
              <button
                type="button"
                data-sdui-oauth-client-save="true"
                disabled={busyAction !== null}
                onClick={() => {
                  void handleSaveClientId();
                }}
                className="inline-flex h-7.5 shrink-0 items-center rounded-md border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:border-emphasis/45 hover:text-emphasis disabled:cursor-not-allowed disabled:opacity-50"
              >
                {String(props.oauthClientIdSaveLabel ?? '应用')}
              </button>
            </SduiBlurReveal>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
