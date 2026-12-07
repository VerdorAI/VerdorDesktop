/**
 * `[Renderer]` VerdorHub 已登录管理视图分区三：账号信息、TOTP / Passkey 二次验证管理、
 * 恢复码重置、修改密码与退出登录面板。
 */

import * as React from 'react';
import {
  Check,
  Copy,
  Download,
  Fingerprint,
  KeyRound,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import type {
  HubApi,
  HubMfaStatus,
  HubRuntimeConfig,
  HubSessionSummary,
  HubTotpEnrollInfo,
} from '@shared/contracts/desktop-api';
import { AsyncActionButton } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  copyHubText,
  createPasskeyCredentialJson,
  downloadRecoveryCodesText,
  formatHubErrorMessage,
  formatHubTimestamp,
  isBrowserPasskeySupported,
} from './hub-passkey-browser';
import { TotpQrCode } from './TotpQrCode';

// ==============================
// 导出属性契约与内部样式常量
// ==============================

/**
 * {@link HubSecurityPanel} 组件输入属性。
 */
export interface HubSecurityPanelProps {
  /** VerdorHub 客户端接口实现。 */
  readonly hub: HubApi;
  /** 当前已登录的会话摘要。 */
  readonly session: HubSessionSummary;
  /** 当前账号的最新 MFA 状态；尚未加载完成时为 `null`。 */
  readonly mfaStatus: HubMfaStatus | null;
  /** 当前运行时 Hub 配置与环境能力。 */
  readonly runtimeConfig: HubRuntimeConfig;
  /** 刷新安全与 MFA 状态回调。 */
  readonly onRefreshStatus: () => Promise<void>;
  /** 退出登录回调。 */
  readonly onLogout: () => Promise<void>;
  /** 成功操作的温和提示回调。 */
  readonly onNotify?: (message: string) => void;
}

const INPUT_CLASS =
  'flex h-9 w-full rounded-md border border-input bg-background px-3 text-[13px] text-foreground select-text placeholder:text-muted-foreground/70 focus-visible:outline-none';

// ==============================
// 导出账号与二次验证安全面板组件
// ==============================

/**
 * `[Renderer]` VerdorHub「账号与二次验证安全」管理面板。
 */
export const HubSecurityPanel: React.FC<HubSecurityPanelProps> = ({
  hub,
  session,
  mfaStatus,
  runtimeConfig,
  onRefreshStatus,
  onLogout,
  onNotify,
}) => {
  const canUsePasskeyLocally = runtimeConfig.passkeySupported && isBrowserPasskeySupported();
  const canAddPasskey = Boolean(canUsePasskeyLocally && mfaStatus?.passkeyEnabled);

  const activeFactorCount =
    (mfaStatus?.totpEnabled ? 1 : 0) + (mfaStatus?.passkeys.length ?? 0);
  const mfaRequired = mfaStatus?.mfaPolicy === 'required';
  const canDisableTotp = Boolean(
    mfaStatus?.totpEnabled && (!mfaRequired || (mfaStatus.passkeys.length ?? 0) > 0),
  );
  const canDeleteAnyPasskey = !mfaRequired || activeFactorCount > 1;

  // TOTP 开启 / 关闭局部状态
  const [totpEnroll, setTotpEnroll] = React.useState<HubTotpEnrollInfo | null>(null);
  const [totpConfirmCode, setTotpConfirmCode] = React.useState('');
  const [copiedSecret, setCopiedSecret] = React.useState(false);
  const [disableTotpOpen, setDisableTotpOpen] = React.useState(false);
  const [disableTotpPassword, setDisableTotpPassword] = React.useState('');
  const [disableTotpCode, setDisableTotpCode] = React.useState('');
  const [totpError, setTotpError] = React.useState<string | null>(null);

  // Passkey 添加 / 删除局部状态
  const [passkeyLabel, setPasskeyLabel] = React.useState('');
  const [passkeyError, setPasskeyError] = React.useState<string | null>(null);

  // 恢复码重新生成与一次性明文展示状态
  const [regenOpen, setRegenOpen] = React.useState(false);
  const [regenPassword, setRegenPassword] = React.useState('');
  const [regenTotpCode, setRegenTotpCode] = React.useState('');
  const [revealedCodes, setRevealedCodes] = React.useState<readonly string[]>([]);
  const [copiedCodes, setCopiedCodes] = React.useState(false);
  const [regenError, setRegenError] = React.useState<string | null>(null);

  // 修改密码局部状态
  const [currentPassword, setCurrentPassword] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [confirmNewPassword, setConfirmNewPassword] = React.useState('');
  const [passwordError, setPasswordError] = React.useState<string | null>(null);

  // 1. TOTP 绑定与关闭动作
  const handleStartTotpEnroll = async () => {
    setTotpError(null);
    try {
      const info = await hub.beginTotpEnroll();
      setTotpEnroll(info);
      setTotpConfirmCode('');
    } catch (err) {
      setTotpError(formatHubErrorMessage(err, '生成验证器二维码失败，请重试。'));
    }
  };

  const handleConfirmTotpEnroll = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setTotpError(null);
    const cleaned = totpConfirmCode.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleaned)) {
      setTotpError('请输入验证器显示的 6 位数字动态码。');
      return;
    }
    try {
      const confirmed = await hub.confirmTotpEnroll(cleaned);
      setTotpEnroll(null);
      setTotpConfirmCode('');
      if (confirmed.recoveryCodes.length > 0) {
        setRevealedCodes(confirmed.recoveryCodes);
      }
      await onRefreshStatus();
      onNotify?.('已开启验证器应用二次验证');
    } catch (err) {
      setTotpError(formatHubErrorMessage(err, '验证码无效，请重试。'));
    }
  };

  const handleDisableTotp = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setTotpError(null);
    if (!disableTotpPassword) {
      setTotpError('请输入当前账号密码。');
      return;
    }
    const cleaned = disableTotpCode.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleaned)) {
      setTotpError('请输入当前验证器的 6 位数字动态码。');
      return;
    }
    try {
      await hub.disableTotp(disableTotpPassword, cleaned);
      setDisableTotpPassword('');
      setDisableTotpCode('');
      setDisableTotpOpen(false);
      await onRefreshStatus();
      onNotify?.('已关闭验证器应用二次验证');
    } catch (err) {
      setTotpError(formatHubErrorMessage(err, '无法关闭验证器，请核对密码与动态码。'));
    }
  };

  // 2. Passkey 添加与删除动作
  const handleAddPasskey = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setPasskeyError(null);
    const label = passkeyLabel.trim() || '当前设备通行密钥';
    try {
      const challenge = await hub.beginPasskeyRegister(label);
      const credentialJson = await createPasskeyCredentialJson(challenge.optionsJson);
      const res = await hub.finishPasskeyRegister(challenge.challengeId, label, credentialJson);
      setPasskeyLabel('');
      if (res.recoveryCodes.length > 0) {
        setRevealedCodes(res.recoveryCodes);
      }
      await onRefreshStatus();
      onNotify?.(`已添加通行密钥「${res.passkey.label}」`);
    } catch (err) {
      setPasskeyError(formatHubErrorMessage(err, '添加生物识别通行密钥未完成，请重试。'));
    }
  };

  const handleDeletePasskey = async (passkeyId: string, label: string) => {
    setPasskeyError(null);
    try {
      await hub.deletePasskey(passkeyId);
      await onRefreshStatus();
      onNotify?.(`已移除通行密钥「${label}」`);
    } catch (err) {
      setPasskeyError(formatHubErrorMessage(err, '无法移除该通行密钥。'));
    }
  };

  // 3. 重新生成 10 组一次性恢复码
  const handleRegenerateCodes = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setRegenError(null);
    if (!regenPassword && !regenTotpCode.trim()) {
      setRegenError('请填写当前密码或验证器动态码以确认身份。');
      return;
    }
    try {
      const nextCodes = await hub.regenerateRecoveryCodes(
        regenPassword,
        regenTotpCode.replace(/\s+/g, ''),
      );
      setRevealedCodes(nextCodes);
      setRegenPassword('');
      setRegenTotpCode('');
      setRegenOpen(false);
      await onRefreshStatus();
      onNotify?.('已重新生成 10 组一次性恢复码，旧恢复码已失效');
    } catch (err) {
      setRegenError(formatHubErrorMessage(err, '重新生成恢复码未成功，请核对凭据后重试。'));
    }
  };

  // 4. 修改密码
  const handleChangePassword = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setPasswordError(null);
    if (!currentPassword) {
      setPasswordError('请输入当前密码。');
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError('新密码长度至少需要 8 位字符。');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError('两次输入的新密码不一致。');
      return;
    }
    try {
      await hub.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      onNotify?.('账号密码已更新');
    } catch (err) {
      setPasswordError(formatHubErrorMessage(err, '修改密码未成功，请核对当前密码。'));
    }
  };

  return (
    <section data-slot="hub-security-panel" className="space-y-4 select-none">
      {/* 1. 账号摘要与退出登录 */}
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-slot="hub-security-username"
                className="text-[15px] font-semibold text-foreground"
              >
                {session.profile?.username || '已登录账号'}
              </span>
              {session.profile?.role ? (
                <Badge variant="muted">{session.profile.role === 'owner' ? '主账号' : session.profile.role}</Badge>
              ) : null}
              <Badge variant={mfaRequired ? 'default' : 'muted'}>
                <ShieldCheck className="size-3" strokeWidth={1.75} />
                {mfaRequired ? '已启用强制二次验证' : '二次验证可选'}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-muted-foreground">
              <span>
                服务地址：
                <code className="select-text font-mono text-[11.5px] text-foreground">
                  {session.hubUrl}
                </code>
              </span>
              {mfaStatus ? (
                <span className="tabular">
                  剩余恢复码：{mfaStatus.recoveryCodesRemaining} 组
                </span>
              ) : null}
            </div>
          </div>

          <AsyncActionButton
            variant="outline"
            size="sm"
            data-slot="hub-logout-btn"
            loadingText="退出中…"
            onClick={onLogout}
          >
            <LogOut className="size-3.5" strokeWidth={1.75} />
            <span>退出登录</span>
          </AsyncActionButton>
        </div>
      </div>

      {/* 一次性新生成的恢复码展示条 */}
      {revealedCodes.length > 0 ? (
        <div
          data-slot="hub-security-recovery-reveal"
          className="space-y-3 rounded-xl border border-primary/45 bg-primary/6 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="text-[13.5px] font-semibold text-foreground">
                  最新 10 组一次性恢复码
                </span>
                <Badge variant="amber">仅展示一次</Badge>
              </div>
              <p className="text-[12px] text-muted-foreground">
                请立即复制或下载保存，关闭本卡片后将无法再次查看明文。
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setRevealedCodes([])}
            >
              我已保存，收起
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-background/85 p-3 sm:grid-cols-5">
            {revealedCodes.map((code, idx) => (
              <code
                key={`${code}-${idx}`}
                className="select-text rounded-xs border border-border/70 bg-card px-2 py-1 text-center font-mono text-[12px] font-medium text-foreground"
              >
                {code}
              </code>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={async () => {
                const ok = await copyHubText(revealedCodes.join('\n'));
                if (ok) {
                  setCopiedCodes(true);
                  window.setTimeout(() => setCopiedCodes(false), 1800);
                }
              }}
            >
              {copiedCodes ? (
                <>
                  <Check className="size-3.5 text-primary" strokeWidth={2} />
                  <span>已复制全部</span>
                </>
              ) : (
                <>
                  <Copy className="size-3.5" strokeWidth={1.75} />
                  <span>复制全部</span>
                </>
              )}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                downloadRecoveryCodesText(revealedCodes, session.profile?.username)
              }
            >
              <Download className="size-3.5" strokeWidth={1.75} />
              <span>下载文本</span>
            </Button>
          </div>
        </div>
      ) : null}

      {/* 2. 验证器应用（TOTP） */}
      <div
        data-slot="hub-security-totp-card"
        className="space-y-3 rounded-xl border border-border bg-card p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Smartphone className="size-4 text-primary" strokeWidth={1.75} />
              <span className="text-[14px] font-semibold text-foreground">验证器应用（TOTP）</span>
              <Badge variant={mfaStatus?.totpEnabled ? 'default' : 'muted'}>
                {mfaStatus?.totpEnabled ? '已开启' : '未开启'}
              </Badge>
            </div>
            <p className="text-[12px] text-muted-foreground">
              全端通用的 6 位动态验证码，适用于桌面应用、网页端与命令行登录确认。
            </p>
          </div>

          {mfaStatus?.totpEnabled ? (
            canDisableTotp ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-slot="hub-totp-disable-toggle"
                onClick={() => {
                  setDisableTotpOpen((prev) => !prev);
                  setTotpError(null);
                }}
              >
                {disableTotpOpen ? '取消关闭' : '关闭验证器'}
              </Button>
            ) : (
              <span
                data-slot="hub-totp-last-factor-hint"
                className="text-[11.5px] text-muted-foreground"
              >
                最后一道验证方式不可解绑
              </span>
            )
          ) : !totpEnroll ? (
            <AsyncActionButton
              variant="default"
              size="sm"
              data-slot="hub-totp-start-enroll-btn"
              loadingText="准备中…"
              onClick={handleStartTotpEnroll}
            >
              开启验证器
            </AsyncActionButton>
          ) : null}
        </div>

        {/* 未开启时的内联绑定流程 */}
        {totpEnroll ? (
          <form
            onSubmit={(e) => void handleConfirmTotpEnroll(e)}
            className="space-y-3 border-t border-border pt-3.5"
          >
            <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
              <TotpQrCode otpauthUri={totpEnroll.otpauthUri} size={160} />
              <div className="min-w-0 flex-1 space-y-2.5 text-[12px]">
                <p className="text-muted-foreground">
                  扫描二维码或手动录入密钥，随后输入验证器显示的 6 位数字动态码完成开启。
                </p>
                <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-1.5">
                  <code className="select-text break-all font-mono text-[12px] text-foreground">
                    {totpEnroll.secretBase32}
                  </code>
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await copyHubText(totpEnroll.secretBase32);
                      if (ok) {
                        setCopiedSecret(true);
                        window.setTimeout(() => setCopiedSecret(false), 1800);
                      }
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    {copiedSecret ? '已复制' : '复制'}
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={8}
                    value={totpConfirmCode}
                    onChange={(e) => setTotpConfirmCode(e.target.value)}
                    placeholder="输入 6 位动态码"
                    className={cn(INPUT_CLASS, 'w-44 font-mono')}
                  />
                  <AsyncActionButton
                    type="submit"
                    variant="default"
                    size="sm"
                    loadingText="确认中…"
                    onClick={() => handleConfirmTotpEnroll()}
                  >
                    确认开启
                  </AsyncActionButton>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setTotpEnroll(null)}
                  >
                    取消
                  </Button>
                </div>
              </div>
            </div>
          </form>
        ) : null}

        {/* 已开启时的关闭确认表单 */}
        {disableTotpOpen ? (
          <form
            onSubmit={(e) => void handleDisableTotp(e)}
            className="space-y-3 border-t border-border pt-3.5"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-[12px] text-muted-foreground">当前账号密码</label>
                <input
                  type="password"
                  value={disableTotpPassword}
                  onChange={(e) => setDisableTotpPassword(e.target.value)}
                  placeholder="输入当前密码"
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1">
                <label className="text-[12px] text-muted-foreground">6 位验证器动态码</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={8}
                  value={disableTotpCode}
                  onChange={(e) => setDisableTotpCode(e.target.value)}
                  placeholder="输入 6 位动态码"
                  className={cn(INPUT_CLASS, 'font-mono')}
                />
              </div>
            </div>
            <div className="flex justify-end">
              <AsyncActionButton
                type="submit"
                variant="destructive"
                size="sm"
                loadingText="关闭中…"
                onClick={() => handleDisableTotp()}
              >
                确认关闭验证器
              </AsyncActionButton>
            </div>
          </form>
        ) : null}

        {totpError ? (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive">
            {totpError}
          </div>
        ) : null}
      </div>

      {/* 3. 生物识别通行密钥（Passkey） */}
      <div
        data-slot="hub-security-passkey-card"
        className="space-y-3 rounded-xl border border-border bg-card p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Fingerprint className="size-4 text-primary" strokeWidth={1.75} />
              <span className="text-[14px] font-semibold text-foreground">生物识别通行密钥</span>
              <Badge variant="muted" className="tabular">
                已绑定 {mfaStatus?.passkeys.length ?? 0} 把
              </Badge>
            </div>
            <p className="text-[12px] text-muted-foreground">
              在支持 HTTPS 的浏览器中，使用 Touch ID、Face ID、Windows Hello 或硬件安全密钥快速完成二次验证。
            </p>
          </div>
        </div>

        {/* 已绑定列表 */}
        {mfaStatus && mfaStatus.passkeys.length > 0 ? (
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-background/50">
            {mfaStatus.passkeys.map((pk) => (
              <div
                key={pk.passkeyId}
                data-slot={`hub-passkey-row-${pk.passkeyId}`}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
              >
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium text-foreground">{pk.label}</div>
                  <div className="text-[11.5px] text-muted-foreground tabular">
                    绑定于 {formatHubTimestamp(pk.createdAtMs)} · 最近使用：
                    {formatHubTimestamp(pk.lastUsedAtMs, '尚未使用')}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-slot={`hub-passkey-delete-${pk.passkeyId}`}
                  disabled={!canDeleteAnyPasskey}
                  title={
                    canDeleteAnyPasskey
                      ? '移除通行密钥'
                      : '当前服务要求至少保留一种二次验证方式'
                  }
                  onClick={() => void handleDeletePasskey(pk.passkeyId, pk.label)}
                  className="text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="size-3.5" strokeWidth={1.75} />
                  <span>移除</span>
                </Button>
              </div>
            ))}
          </div>
        ) : null}

        {/* 新增按钮或环境降级说明 */}
        {canAddPasskey ? (
          <form
            onSubmit={(e) => void handleAddPasskey(e)}
            className="flex flex-wrap items-center gap-2 pt-1"
          >
            <input
              type="text"
              data-slot="hub-add-passkey-label-input"
              value={passkeyLabel}
              onChange={(e) => setPasskeyLabel(e.target.value)}
              placeholder="为新通行密钥命名（如：MacBook Touch ID）"
              className={cn(INPUT_CLASS, 'min-w-[200px] flex-1')}
            />
            <AsyncActionButton
              type="submit"
              variant="outline"
              size="sm"
              data-slot="hub-add-passkey-btn"
              loadingText="请在系统弹窗确认…"
              onClick={() => handleAddPasskey()}
            >
              <Plus className="size-3.5" strokeWidth={1.75} />
              <span>添加生物识别通行密钥</span>
            </AsyncActionButton>
          </form>
        ) : (
          <div
            data-slot="hub-passkey-unavailable-hint"
            className="rounded-lg border border-border bg-muted/45 px-3 py-2 text-[12px] leading-relaxed text-muted-foreground"
          >
            {!mfaStatus?.passkeyEnabled
              ? '当前 VerdorHub 服务端尚未开启通行密钥域名配置，日常请继续使用验证器应用完成二次验证。'
              : '当前运行环境不支持浏览器生物识别通行密钥，请在 HTTPS 网页端添加或使用验证器应用完成验证。'}
          </div>
        )}

        {passkeyError ? (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive">
            {passkeyError}
          </div>
        ) : null}
      </div>

      {/* 4. 一次性恢复码管理 */}
      <div
        data-slot="hub-security-recovery-card"
        className="space-y-3 rounded-xl border border-border bg-card p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <KeyRound className="size-4 text-primary" strokeWidth={1.75} />
              <span className="text-[14px] font-semibold text-foreground">一次性恢复码</span>
              <Badge
                variant={(mfaStatus?.recoveryCodesRemaining ?? 0) <= 2 ? 'amber' : 'muted'}
                className="tabular"
              >
                剩余 {mfaStatus?.recoveryCodesRemaining ?? 0} 组
              </Badge>
            </div>
            <p className="text-[12px] text-muted-foreground">
              重新生成后将立即作废所有尚未使用的旧恢复码，并签发 10 组全新备用码。
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-slot="hub-regen-recovery-toggle"
            onClick={() => {
              setRegenOpen((prev) => !prev);
              setRegenError(null);
            }}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
            <span>{regenOpen ? '收起' : '重新生成 10 组恢复码'}</span>
          </Button>
        </div>

        {regenOpen ? (
          <form
            onSubmit={(e) => void handleRegenerateCodes(e)}
            className="space-y-3 border-t border-border pt-3.5"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-[12px] text-muted-foreground">当前账号密码</label>
                <input
                  type="password"
                  data-slot="hub-regen-password-input"
                  value={regenPassword}
                  onChange={(e) => setRegenPassword(e.target.value)}
                  placeholder="输入当前密码"
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1">
                <label className="text-[12px] text-muted-foreground">
                  验证器 6 位动态码（如已开启）
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={8}
                  data-slot="hub-regen-totp-input"
                  value={regenTotpCode}
                  onChange={(e) => setRegenTotpCode(e.target.value)}
                  placeholder="输入 6 位动态码"
                  className={cn(INPUT_CLASS, 'font-mono')}
                />
              </div>
            </div>
            {regenError ? (
              <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive">
                {regenError}
              </div>
            ) : null}
            <div className="flex justify-end">
              <AsyncActionButton
                type="submit"
                variant="default"
                size="sm"
                data-slot="hub-regen-recovery-submit-btn"
                loadingText="生成中…"
                onClick={() => handleRegenerateCodes()}
              >
                确认重新生成
              </AsyncActionButton>
            </div>
          </form>
        ) : null}
      </div>

      {/* 5. 修改密码 */}
      <form
        onSubmit={(e) => void handleChangePassword(e)}
        data-slot="hub-security-password-card"
        className="space-y-3 rounded-xl border border-border bg-card p-4"
      >
        <div className="flex items-center gap-2">
          <Lock className="size-4 text-primary" strokeWidth={1.75} />
          <span className="text-[14px] font-semibold text-foreground">修改登录密码</span>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <label className="text-[12px] text-muted-foreground">当前密码</label>
            <input
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="输入当前密码"
              className={INPUT_CLASS}
            />
          </div>
          <div className="space-y-1">
            <label className="text-[12px] text-muted-foreground">新密码</label>
            <input
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="至少 8 位字符"
              className={INPUT_CLASS}
            />
          </div>
          <div className="space-y-1">
            <label className="text-[12px] text-muted-foreground">确认新密码</label>
            <input
              type="password"
              autoComplete="new-password"
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
              placeholder="再次输入新密码"
              className={INPUT_CLASS}
            />
          </div>
        </div>

        {passwordError ? (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive">
            {passwordError}
          </div>
        ) : null}

        <div className="flex justify-end">
          <AsyncActionButton
            type="submit"
            variant="outline"
            size="sm"
            loadingText="保存中…"
            onClick={() => handleChangePassword()}
          >
            更新登录密码
          </AsyncActionButton>
        </div>
      </form>
    </section>
  );
};
HubSecurityPanel.displayName = 'HubSecurityPanel';
