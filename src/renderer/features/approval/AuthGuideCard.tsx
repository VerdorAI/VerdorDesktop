/**
 * `[Renderer]` 纯 GUI `AUTH_REQUIRED` 授权引导停靠卡与系统浏览器安全外跳工具模块（对应 `design/0019 §5.1`、`spec/0007`）。
 */

import * as React from 'react';
import { ExternalLink, KeyRound, Lock, RefreshCw } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 导出系统浏览器安全拉起工具与组件属性
// ==============================

interface VerdorExternalBridge {
  readonly openExternal?: (url: string) => Promise<unknown> | void;
}

/**
 * `[Renderer]` 按 `design/0019` 拍板结论默认优先通过系统默认浏览器打开外部安全 URL。
 *
 * @remarks
 * 仅允许 `https:` 与 `http:` 协议，拒绝 `javascript:`、`file:`、`data:` 等不安全协议；
 * 优先探测 `window.verdor.openExternal`（Electron 主进程直转 `shell.openExternal`），
 * 缺失时安全回退至 `window.open(url, '_blank', 'noopener,noreferrer')`（在 Electron 中同样由
 * `setWindowOpenHandler` 转交系统默认浏览器）。
 *
 * @param rawUrl - 目标外部授权或验证 URL
 * @returns 已合法发起外部打开请求时返回 `true`，被协议拦截或无运行环境时返回 `false`
 */
export function openExternalBrowserUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'https:' && protocol !== 'http:') {
    return false;
  }

  if (typeof window === 'undefined') {
    return false;
  }

  const safeHref = parsed.toString();
  const bridge = (window as unknown as { verdor?: VerdorExternalBridge }).verdor;
  if (bridge && typeof bridge.openExternal === 'function') {
    try {
      void bridge.openExternal(safeHref);
      return true;
    } catch {
      // 桥接调用异常时继续回退 window.open
    }
  }

  if (typeof window.open === 'function') {
    try {
      window.open(safeHref, '_blank', 'noopener,noreferrer');
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * {@link AuthGuideCard} 纯 GUI 未授权引导停靠卡片组件属性。
 */
export interface AuthGuideCardProps {
  /** 需要完成授权的具名 Provider 显示名称（如 `'Antigravity'`、`'Claude Code'`）。 */
  readonly providerName: string;
  /** 可选服务端返回的简要错误或说明文案（已剥离任何命令行引导）。 */
  readonly reason?: string;
  /** 可选 OAuth / 网页授权目标 URL；存在时优先经系统默认浏览器打开完成回调。 */
  readonly authUrl?: string;
  /** 是否正处于续发或等待授权回调状态。 @defaultValue `false` */
  readonly busy?: boolean;
  /** 自定义外部浏览器打开回调（常用于单测断言或主进程自定义桥接）；省略时调用 {@link openExternalBrowserUrl}。 */
  readonly onOpenExternalUrl?: (url: string) => boolean | Promise<boolean> | void;
  /** 可选：一键打开内置流式认证弹窗（`AcpAuthDialog`）的回调。 */
  readonly onStartInteractiveAuth?: () => void;
  /** 用户点击「已完成授权，立即续发」时的回调（保留原草稿直接续发）。 */
  readonly onResumeSubmit: () => Promise<void> | void;
  /** 用户点击「暂缓」收起引导卡时的回调（绝不清空草稿）。 */
  readonly onDismiss: () => void;
  /** 附加到卡片根容器的样式类名。 */
  readonly className?: string;
}

// ==============================
// 导出纯 GUI 授权引导停靠卡组件
// ==============================

/**
 * `[Renderer]` 遇到 `AUTH_REQUIRED` 时停靠于输入卡上方的纯 GUI 账号授权引导卡（`design/0019 §5.1`）。
 *
 * @remarks
 * - **草稿零丢失**：展示期间绝不清空输入框文本、行内 `@`/`#` 引用或待发附件；
 * - **默认优先系统浏览器完成 OAuth 回调**：充分复用用户系统浏览器已有登录态、Passkey 与密码管理器，
 *   绝不在界面贴出终端登录命令要求切去黑框；
 * - **一键原地续发**：浏览器回调完成后点击「已完成授权，立即续发」即可直接重发当前草稿。
 */
export const AuthGuideCard = React.memo(function AuthGuideCard({
  providerName,
  reason,
  authUrl,
  busy = false,
  onOpenExternalUrl,
  onStartInteractiveAuth,
  onResumeSubmit,
  onDismiss,
  className,
}: AuthGuideCardProps) {
  const { t } = useAppTranslation('chat');
  const [browserOpened, setBrowserOpened] = React.useState(false);
  const [resuming, setResuming] = React.useState(false);

  const authHost = React.useMemo(() => {
    if (!authUrl) return '';
    try {
      const parsed = new URL(authUrl.trim());
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.host;
      }
    } catch {
      return '';
    }
    return '';
  }, [authUrl]);

  const handleOpenBrowserAuth = React.useCallback(() => {
    if (!authUrl) return;
    if (onOpenExternalUrl) {
      void onOpenExternalUrl(authUrl);
      setBrowserOpened(true);
      return;
    }
    const ok = openExternalBrowserUrl(authUrl);
    if (ok) {
      setBrowserOpened(true);
    }
  }, [authUrl, onOpenExternalUrl]);

  const handleResume = React.useCallback(async () => {
    if (resuming || busy) return;
    setResuming(true);
    try {
      await onResumeSubmit();
    } finally {
      setResuming(false);
    }
  }, [resuming, busy, onResumeSubmit]);

  const isWorking = busy || resuming;

  return (
    <div
      role="region"
      aria-label={t('approval.authGuide.regionAria', { provider: providerName })}
      data-slot="auth-guide-card"
      data-draft-preserved="true"
      style={{ boxShadow: 'var(--shadow-float-composer)' }}
      className={cn(
        'space-y-3 rounded-lg border border-amber-soft bg-card p-3.5 text-foreground',
        className,
      )}
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden="true"
          className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-amber-soft text-amber"
        >
          <Lock className="size-4" strokeWidth={1.75} />
        </span>

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-foreground">
            <span>{t('approval.authGuide.title', { provider: providerName })}</span>
            <span
              data-slot="auth-draft-preserved-badge"
              className="rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-normal text-muted-foreground"
            >
              {t('approval.authGuide.draftPreservedBadge')}
            </span>
          </div>
          <p className="text-[12px] leading-relaxed text-muted-foreground">
            {reason?.trim()
              ? t('approval.authGuide.reasonSuffix', { reason: reason.trim() })
              : ''}
            {t('approval.authGuide.description')}
          </p>
          {authHost ? (
            <div className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <span>{t('approval.authGuide.targetHostLabel')}</span>
              <span
                data-slot="auth-guide-host"
                className="rounded border border-amber-soft bg-amber-soft px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber"
              >
                {authHost}
              </span>
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          data-slot="auth-guide-dismiss"
          onClick={onDismiss}
          disabled={isWorking}
          className="h-7 rounded-md border border-border px-2.5 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t('approval.authGuide.dismiss')}
        </button>

        {onStartInteractiveAuth ? (
          <button
            type="button"
            data-slot="auth-guide-start-auth"
            onClick={onStartInteractiveAuth}
            disabled={isWorking}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-emphasis/40 bg-emphasis/10 px-2.5 text-[12px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/16 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <KeyRound className="size-3.5" strokeWidth={1.75} />
            <span>{t('approval.authGuide.startAuth')}</span>
          </button>
        ) : authUrl && authHost ? (
          <button
            type="button"
            data-slot="auth-guide-open-browser"
            onClick={handleOpenBrowserAuth}
            disabled={isWorking}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-emphasis/40 bg-emphasis/10 px-2.5 text-[12px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/16 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ExternalLink className="size-3.5" strokeWidth={1.75} />
            <span>
              {browserOpened
                ? t('approval.authGuide.reopenBrowser')
                : t('approval.authGuide.openBrowser')}
            </span>
          </button>
        ) : null}

        <button
          type="button"
          data-slot="auth-guide-resume"
          onClick={() => void handleResume()}
          disabled={isWorking}
          className="inline-flex h-7 items-center gap-1.5 rounded-md bg-primary px-3 text-[12px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-55"
        >
          {isWorking ? <RefreshCw className="size-3.5 spin-slow" strokeWidth={1.75} /> : null}
          <span>
            {isWorking
              ? t('approval.authGuide.resuming')
              : t('approval.authGuide.resumeSubmit')}
          </span>
        </button>
      </div>
    </div>
  );
});
