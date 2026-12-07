/**
 * `[Renderer]` VerdorHub 唯一账号登录、注册、强制二次验证绑定（TOTP / Passkey + 10 组恢复码）
 * 与二步验证交互流程组件。
 */

import * as React from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  Fingerprint,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  UserPlus,
} from 'lucide-react';
import type {
  HubApi,
  HubMfaMethod,
  HubRuntimeConfig,
  HubServerPolicy,
  HubSessionSummary,
  HubTotpEnrollInfo,
} from '@shared/contracts/desktop-api';
import { AsyncActionButton } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import {
  copyHubText,
  createPasskeyCredentialJson,
  downloadRecoveryCodesText,
  formatHubErrorMessage,
  getPasskeyAssertionJson,
  isBrowserPasskeySupported,
} from './hub-passkey-browser';
import { TotpQrCode } from './TotpQrCode';

// ==============================
// 导出属性契约与内部辅助常量
// ==============================

/**
 * {@link HubAuthFlow} 组件输入属性。
 */
export interface HubAuthFlowProps {
  /** VerdorHub 客户端接口实现（来自 `getVerdorClient().hub`）。 */
  readonly hub: HubApi;
  /** 当前从宿主读取到的 Hub 会话摘要。 */
  readonly session: HubSessionSummary;
  /** 当前运行时的默认 Hub 配置与 Passkey 能力摘要。 */
  readonly runtimeConfig: HubRuntimeConfig;
  /** 完成全部登录与二次验证（并确认保存首次恢复码）后的回调。 */
  readonly onAuthenticated: (session: HubSessionSummary) => void;
  /** 会话阶段发生变化（如进入 `mfa_enroll` / `mfa_verify` 或重置回未登录）时的回调。 */
  readonly onSessionChanged?: (session: HubSessionSummary) => void;
  /** 可选附加样式类名。 */
  readonly className?: string;
}

type AuthStep = 'credentials' | 'mfa_enroll' | 'mfa_verify' | 'recovery_codes';
type CredentialMode = 'login' | 'register';
type EnrollMethodTab = 'totp' | 'passkey';
type VerifyMethodTab = 'totp' | 'passkey' | 'recovery';

const INPUT_CLASS =
  'flex h-9 w-full rounded-md border border-input bg-background px-3 text-[13px] text-foreground select-text placeholder:text-muted-foreground/70 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60';

const MONO_INPUT_CLASS =
  'flex h-10 w-full rounded-md border border-input bg-background px-3 font-mono text-[14px] tracking-[0.14em] text-foreground select-text placeholder:tracking-normal placeholder:font-sans placeholder:text-[13px] placeholder:text-muted-foreground/70 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60';

// ==============================
// 导出主认证与 MFA 流程组件
// ==============================

/**
 * `[Renderer]` VerdorHub 账号认证与强制二次验证全流程视图。
 */
export const HubAuthFlow: React.FC<HubAuthFlowProps> = ({
  hub,
  session,
  runtimeConfig,
  onAuthenticated,
  onSessionChanged,
  className,
}) => {
  const canUsePasskeyLocally = runtimeConfig.passkeySupported && isBrowserPasskeySupported();

  // 核心认证阶段与待确认恢复码缓存
  const [step, setStep] = React.useState<AuthStep>(() => resolveInitialStep(session));
  const [pendingSession, setPendingSession] = React.useState<HubSessionSummary | null>(null);
  const [recoveryCodes, setRecoveryCodes] = React.useState<readonly string[]>([]);
  const [recoverySavedConfirmed, setRecoverySavedConfirmed] = React.useState(false);
  const [copiedRecoveryAll, setCopiedRecoveryAll] = React.useState(false);

  // 登录 / 创建账号表单状态
  const [hubUrl, setHubUrl] = React.useState<string>(
    () => session.hubUrl || runtimeConfig.defaultHubUrl || '',
  );
  const [credentialMode, setCredentialMode] = React.useState<CredentialMode>('login');
  const [username, setUsername] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [policy, setPolicy] = React.useState<HubServerPolicy | null>(null);
  const [policyLoading, setPolicyLoading] = React.useState(false);
  const [policyError, setPolicyError] = React.useState<string | null>(null);

  // MFA 阶段动态状态
  const [availableMethods, setAvailableMethods] = React.useState<readonly HubMfaMethod[]>(
    () => session.availableMethods,
  );
  const [enrollTab, setEnrollTab] = React.useState<EnrollMethodTab>('totp');
  const [totpEnroll, setTotpEnroll] = React.useState<HubTotpEnrollInfo | null>(null);
  const [totpEnrollLoading, setTotpEnrollLoading] = React.useState(false);
  const [totpEnrollCode, setTotpEnrollCode] = React.useState('');
  const [copiedSecret, setCopiedSecret] = React.useState(false);
  const [passkeyLabel, setPasskeyLabel] = React.useState('当前浏览器通行密钥');

  // MFA 二步验证状态
  const [verifyTab, setVerifyTab] = React.useState<VerifyMethodTab>(() =>
    resolveDefaultVerifyTab(session.availableMethods, canUsePasskeyLocally),
  );
  const [verifyCode, setVerifyCode] = React.useState('');
  const [recoveryCodeInput, setRecoveryCodeInput] = React.useState('');

  // 通用错误提示与防竞态代次守卫
  const [error, setError] = React.useState<string | null>(null);
  const policyGenRef = React.useRef(0);
  const enrollGenRef = React.useRef(0);

  // 同步外部传入的默认 Hub 地址与会话阶段
  React.useEffect(() => {
    if (!hubUrl && runtimeConfig.defaultHubUrl) {
      setHubUrl(runtimeConfig.defaultHubUrl);
    }
  }, [hubUrl, runtimeConfig.defaultHubUrl]);

  // 仅当外部传入的 session.status 真正发生变化时同步阶段，避免内部流转时被旧 props 覆写
  const prevSessionStatusRef = React.useRef(session.status);
  React.useEffect(() => {
    const prevStatus = prevSessionStatusRef.current;
    prevSessionStatusRef.current = session.status;
    if (prevStatus === session.status) return;
    if (step === 'recovery_codes') return;
    if (session.status === 'mfa_enroll') {
      setStep('mfa_enroll');
      setAvailableMethods(session.availableMethods);
    } else if (session.status === 'mfa_verify') {
      setStep('mfa_verify');
      setAvailableMethods(session.availableMethods);
      setVerifyTab(resolveDefaultVerifyTab(session.availableMethods, canUsePasskeyLocally));
    } else if (session.status === 'unauthenticated') {
      setStep('credentials');
    }
  }, [canUsePasskeyLocally, session.availableMethods, session.status, step]);

  // 读取指定 Hub 实例的注册与 MFA 保护策略
  const loadServerPolicy = React.useCallback(
    async (targetUrl: string) => {
      const trimmed = targetUrl.trim();
      if (!trimmed) {
        setPolicy(null);
        setPolicyError(null);
        return;
      }
      const gen = ++policyGenRef.current;
      setPolicyLoading(true);
      setPolicyError(null);
      try {
        const nextPolicy = await hub.getServerPolicy(trimmed);
        if (policyGenRef.current !== gen) return;
        setPolicy(nextPolicy);
        const allowReg = canRegisterUnderPolicy(nextPolicy);
        if (!allowReg) {
          setCredentialMode('login');
        }
      } catch (err) {
        if (policyGenRef.current !== gen) return;
        setPolicy(null);
        setPolicyError(formatHubErrorMessage(err, '暂时无法读取该中继服务策略'));
      } finally {
        if (policyGenRef.current === gen) {
          setPolicyLoading(false);
        }
      }
    },
    [hub],
  );

  // 首次挂载时如已有预设 Hub 地址则自动拉取策略
  React.useEffect(() => {
    const initialUrl = (session.hubUrl || runtimeConfig.defaultHubUrl || '').trim();
    if (initialUrl) {
      void loadServerPolicy(initialUrl);
    }
  }, [loadServerPolicy, runtimeConfig.defaultHubUrl, session.hubUrl]);

  // 进入强制绑定 MFA 且选中 TOTP 时自动拉取二维码与手动密钥
  const fetchTotpEnrollInfo = React.useCallback(async () => {
    const gen = ++enrollGenRef.current;
    setTotpEnrollLoading(true);
    setError(null);
    try {
      const info = await hub.beginTotpEnroll();
      if (enrollGenRef.current !== gen) return;
      setTotpEnroll(info);
    } catch (err) {
      if (enrollGenRef.current !== gen) return;
      setError(formatHubErrorMessage(err, '生成验证器绑定二维码失败，请重试。'));
    } finally {
      if (enrollGenRef.current === gen) {
        setTotpEnrollLoading(false);
      }
    }
  }, [hub]);

  React.useEffect(() => {
    if (step === 'mfa_enroll' && enrollTab === 'totp' && !totpEnroll && !totpEnrollLoading) {
      void fetchTotpEnrollInfo();
    }
  }, [enrollTab, fetchTotpEnrollInfo, step, totpEnroll, totpEnrollLoading]);

  const allowRegistration = policy ? canRegisterUnderPolicy(policy) : true;
  const passkeyAvailableForEnroll = Boolean(canUsePasskeyLocally && policy?.passkeyEnabled);
  const passkeyAvailableForVerify = Boolean(
    canUsePasskeyLocally && availableMethods.includes('passkey'),
  );

  // 提交用户名密码登录或注册
  const handleSubmitCredentials = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setError(null);

    const trimmedUrl = hubUrl.trim();
    const trimmedUser = username.trim();
    if (!trimmedUrl) {
      setError('请先填写 VerdorHub 服务地址。');
      return;
    }
    if (!trimmedUser) {
      setError('请填写账号名称。');
      return;
    }
    if (!password) {
      setError('请填写账号密码。');
      return;
    }
    if (credentialMode === 'register') {
      if (password.length < 8) {
        setError('密码长度至少需要 8 位字符。');
        return;
      }
      if (password !== confirmPassword) {
        setError('两次输入的新密码不一致，请核对。');
        return;
      }
    }

    try {
      const result =
        credentialMode === 'register'
          ? await hub.register(trimmedUrl, trimmedUser, password)
          : await hub.login(trimmedUrl, trimmedUser, password);

      setPassword('');
      setConfirmPassword('');

      if (result.status === 'authenticated') {
        const latestSession = await hub.getSession().catch<HubSessionSummary>(() => ({
          authenticated: true,
          status: 'authenticated',
          hubUrl: result.hubUrl,
          profile: result.profile,
          availableMethods: [],
          mfaExpiresMs: null,
          mfaStatus: null,
          persistedInSecureStorage: false,
        }));
        onAuthenticated(latestSession);
        return;
      }

      const nextTransitionSession: HubSessionSummary = {
        authenticated: false,
        status: result.status,
        hubUrl: result.hubUrl,
        profile: result.profile,
        availableMethods: result.availableMethods,
        mfaExpiresMs: result.mfaExpiresMs,
        mfaStatus: null,
        persistedInSecureStorage: false,
      };
      setAvailableMethods(result.availableMethods);
      onSessionChanged?.(nextTransitionSession);

      if (result.status === 'mfa_enroll') {
        setTotpEnroll(null);
        setTotpEnrollCode('');
        setEnrollTab('totp');
        setStep('mfa_enroll');
      } else {
        setVerifyCode('');
        setRecoveryCodeInput('');
        setVerifyTab(resolveDefaultVerifyTab(result.availableMethods, canUsePasskeyLocally));
        setStep('mfa_verify');
      }
    } catch (err) {
      setError(
        formatHubErrorMessage(
          err,
          credentialMode === 'register'
            ? '创建账号未成功，请核对信息后重试。'
            : '登录未成功，请核对服务地址、账号与密码。',
        ),
      );
    }
  };

  // 确认 TOTP 绑定
  const handleConfirmTotpEnroll = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setError(null);
    const cleaned = totpEnrollCode.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleaned)) {
      setError('请输入验证器应用显示的 6 位数字动态码。');
      return;
    }

    try {
      const confirmed = await hub.confirmTotpEnroll(cleaned);
      setTotpEnrollCode('');
      if (confirmed.recoveryCodes.length > 0) {
        setPendingSession(confirmed.session);
        setRecoveryCodes(confirmed.recoveryCodes);
        setRecoverySavedConfirmed(false);
        setStep('recovery_codes');
      } else {
        onAuthenticated(confirmed.session);
      }
    } catch (err) {
      setError(formatHubErrorMessage(err, '验证码校验未通过，请确认设备时间准确后重试。'));
    }
  };

  // 强制绑定阶段使用浏览器 Passkey 生物识别绑定
  const handleEnrollPasskey = async () => {
    setError(null);
    const label = passkeyLabel.trim() || '当前浏览器通行密钥';
    try {
      const challenge = await hub.beginPasskeyRegister(label);
      const credentialJson = await createPasskeyCredentialJson(challenge.optionsJson);
      const registered = await hub.finishPasskeyRegister(
        challenge.challengeId,
        label,
        credentialJson,
      );
      if (registered.recoveryCodes.length > 0) {
        setPendingSession(registered.session);
        setRecoveryCodes(registered.recoveryCodes);
        setRecoverySavedConfirmed(false);
        setStep('recovery_codes');
      } else {
        onAuthenticated(registered.session);
      }
    } catch (err) {
      setError(formatHubErrorMessage(err, '生物识别通行密钥绑定未完成，请重试或改用验证器应用。'));
    }
  };

  // 二步验证：验证 6 位 TOTP 动态码
  const handleVerifyTotp = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setError(null);
    const cleaned = verifyCode.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleaned)) {
      setError('请输入 6 位数字动态码。');
      return;
    }
    try {
      const nextSession = await hub.verifyTotp(cleaned);
      setVerifyCode('');
      onAuthenticated(nextSession);
    } catch (err) {
      setError(formatHubErrorMessage(err, '动态码无效或已过期，请重新输入。'));
    }
  };

  // 二步验证：使用 Passkey 生物识别验证
  const handleVerifyPasskey = async () => {
    setError(null);
    try {
      const challenge = await hub.beginPasskeyLogin();
      const assertionJson = await getPasskeyAssertionJson(challenge.optionsJson);
      const nextSession = await hub.finishPasskeyLogin(challenge.challengeId, assertionJson);
      onAuthenticated(nextSession);
    } catch (err) {
      setError(formatHubErrorMessage(err, '通行密钥验证未完成，请重试或改用验证器动态码。'));
    }
  };

  // 二步验证：使用一次性恢复码
  const handleVerifyRecoveryCode = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setError(null);
    const cleaned = recoveryCodeInput.trim();
    if (!cleaned) {
      setError('请输入一次性恢复码。');
      return;
    }
    try {
      const nextSession = await hub.verifyRecoveryCode(cleaned);
      setRecoveryCodeInput('');
      onAuthenticated(nextSession);
    } catch (err) {
      setError(formatHubErrorMessage(err, '恢复码无效或已被使用，请核对后重试。'));
    }
  };

  // 取消 MFA 过渡态返回登录页
  const handleBackToLogin = async () => {
    setError(null);
    await hub.logout().catch(() => {});
    const resetSession: HubSessionSummary = {
      authenticated: false,
      status: 'unauthenticated',
      hubUrl: hubUrl.trim(),
      profile: null,
      availableMethods: [],
      mfaExpiresMs: null,
      mfaStatus: null,
      persistedInSecureStorage: false,
    };
    setTotpEnroll(null);
    setPendingSession(null);
    setRecoveryCodes([]);
    setStep('credentials');
    onSessionChanged?.(resetSession);
  };

  // 复制 TOTP 手动密钥
  const handleCopyTotpSecret = async () => {
    if (!totpEnroll?.secretBase32) return;
    const ok = await copyHubText(totpEnroll.secretBase32);
    if (ok) {
      setCopiedSecret(true);
      window.setTimeout(() => setCopiedSecret(false), 1800);
    }
  };

  // 复制全部 10 组恢复码
  const handleCopyAllRecoveryCodes = async () => {
    if (recoveryCodes.length === 0) return;
    const ok = await copyHubText(recoveryCodes.join('\n'));
    if (ok) {
      setCopiedRecoveryAll(true);
      window.setTimeout(() => setCopiedRecoveryAll(false), 1800);
    }
  };

  return (
    <div
      data-slot="hub-auth-flow"
      className={cn(
        'mx-auto w-full max-w-[520px] rounded-2xl border border-border bg-card p-6 shadow-sm select-none',
        className,
      )}
    >
      {/* 阶段 1：用户名密码登录 / 创建账号 */}
      {step === 'credentials' ? (
        <div data-slot="hub-auth-credentials" className="space-y-5">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-foreground">
                {credentialMode === 'register' ? '创建 VerdorHub 账号' : '登录 VerdorHub 账号'}
              </h2>
              {policy ? (
                <Badge
                  data-slot="hub-policy-mfa-badge"
                  variant={policy.mfaPolicy === 'required' ? 'default' : 'muted'}
                >
                  <ShieldCheck className="size-3" strokeWidth={1.75} />
                  {policy.mfaPolicy === 'required' ? '强制二次验证保护' : '可选二次验证'}
                </Badge>
              ) : null}
            </div>
            <p className="text-[12.5px] leading-relaxed text-muted-foreground">
              登录后可管理名下在线电脑、签发设备接入令牌，并直接以端到端加密方式进入远端工作台。
            </p>
          </div>

          {allowRegistration ? (
            <div className="flex rounded-lg bg-muted p-0.5">
              <button
                type="button"
                data-slot="hub-mode-login"
                onClick={() => {
                  setCredentialMode('login');
                  setError(null);
                }}
                className={cn(
                  'flex-1 rounded-md px-3 py-1.5 text-[12.5px] tx-fast cursor-pointer',
                  credentialMode === 'login'
                    ? 'bg-card font-medium text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                登录账号
              </button>
              <button
                type="button"
                data-slot="hub-mode-register"
                onClick={() => {
                  setCredentialMode('register');
                  setError(null);
                }}
                className={cn(
                  'flex-1 rounded-md px-3 py-1.5 text-[12.5px] tx-fast cursor-pointer',
                  credentialMode === 'register'
                    ? 'bg-card font-medium text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                创建账号
              </button>
            </div>
          ) : policy ? (
            <div
              data-slot="hub-registration-closed-notice"
              className="rounded-lg border border-border bg-muted/45 px-3 py-2 text-[12px] text-muted-foreground"
            >
              该服务已完成主账号初始化并关闭新注册，请使用已有账号登录。
            </div>
          ) : null}

          <form onSubmit={(e) => void handleSubmitCredentials(e)} className="space-y-3.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="hub-url-input" className="text-[12px] font-medium text-muted-foreground">
                  VerdorHub 服务地址
                </label>
                {hubUrl.trim() ? (
                  <button
                    type="button"
                    onClick={() => void loadServerPolicy(hubUrl)}
                    disabled={policyLoading}
                    className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground disabled:opacity-50"
                  >
                    <RefreshCw
                      className={cn('size-3', policyLoading && 'animate-spin')}
                      strokeWidth={1.75}
                    />
                    <span>检测服务策略</span>
                  </button>
                ) : null}
              </div>
              <input
                id="hub-url-input"
                type="url"
                data-slot="hub-url-input"
                value={hubUrl}
                disabled={!runtimeConfig.allowCustomHubUrl}
                onChange={(e) => setHubUrl(e.target.value)}
                onBlur={() => {
                  if (hubUrl.trim()) {
                    void loadServerPolicy(hubUrl);
                  }
                }}
                placeholder="https://hub.example.com"
                className={cn(INPUT_CLASS, 'font-mono text-[12.5px]')}
              />
              {!runtimeConfig.allowCustomHubUrl ? (
                <p className="text-[11.5px] text-muted-foreground">
                  当前部署已预设固定中继服务地址。
                </p>
              ) : null}
              {policyError ? (
                <p className="text-[11.5px] text-amber">{policyError}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="hub-username-input" className="text-[12px] font-medium text-muted-foreground">
                用户名
              </label>
              <input
                id="hub-username-input"
                type="text"
                autoComplete="username"
                data-slot="hub-username-input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="输入用户名"
                className={INPUT_CLASS}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="hub-password-input" className="text-[12px] font-medium text-muted-foreground">
                密码
              </label>
              <input
                id="hub-password-input"
                type="password"
                autoComplete={credentialMode === 'register' ? 'new-password' : 'current-password'}
                data-slot="hub-password-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={credentialMode === 'register' ? '至少 8 位字符' : '输入密码'}
                className={INPUT_CLASS}
              />
            </div>

            {credentialMode === 'register' ? (
              <div className="space-y-1.5">
                <label
                  htmlFor="hub-confirm-password-input"
                  className="text-[12px] font-medium text-muted-foreground"
                >
                  确认密码
                </label>
                <input
                  id="hub-confirm-password-input"
                  type="password"
                  autoComplete="new-password"
                  data-slot="hub-confirm-password-input"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="再次输入密码"
                  className={INPUT_CLASS}
                />
              </div>
            ) : null}

            {error ? (
              <div
                role="alert"
                data-slot="hub-auth-error"
                className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12.5px] text-destructive"
              >
                {error}
              </div>
            ) : null}

            <AsyncActionButton
              type="submit"
              variant="default"
              size="default"
              data-slot="hub-auth-submit-btn"
              className="w-full"
              loadingText={credentialMode === 'register' ? '正在创建账号…' : '正在登录…'}
              onClick={() => handleSubmitCredentials()}
            >
              {credentialMode === 'register' ? (
                <>
                  <UserPlus className="size-4" strokeWidth={1.75} />
                  <span>创建账号并继续</span>
                </>
              ) : (
                <span>登录并继续</span>
              )}
            </AsyncActionButton>
          </form>
        </div>
      ) : null}

      {/* 阶段 2：强制首次绑定二次验证（TOTP / 可选 Passkey） */}
      {step === 'mfa_enroll' ? (
        <div data-slot="hub-mfa-enroll" className="space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1">
              <Badge variant="amber">首次登录安全加固</Badge>
              <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-foreground">
                绑定二次验证方式
              </h2>
              <p className="text-[12.5px] leading-relaxed text-muted-foreground">
                当前服务已启用强制二次验证，请先绑定验证器应用或生物识别通行密钥，完成后将为您生成 10 组备用恢复码。
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void handleBackToLogin()}
            >
              <ArrowLeft className="size-3.5" strokeWidth={1.75} />
              返回
            </Button>
          </div>

          {passkeyAvailableForEnroll ? (
            <Tabs
              value={enrollTab}
              onValueChange={(next) => {
                setEnrollTab(next as EnrollMethodTab);
                setError(null);
              }}
            >
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="totp" data-slot="hub-enroll-tab-totp">
                  <Smartphone className="size-3.5" strokeWidth={1.75} />
                  验证器应用
                </TabsTrigger>
                <TabsTrigger value="passkey" data-slot="hub-enroll-tab-passkey">
                  <Fingerprint className="size-3.5" strokeWidth={1.75} />
                  生物识别通行密钥
                </TabsTrigger>
              </TabsList>

              <TabsContent value="totp" className="mt-4">
                <TotpEnrollSection
                  totpEnroll={totpEnroll}
                  loading={totpEnrollLoading}
                  code={totpEnrollCode}
                  copiedSecret={copiedSecret}
                  onCodeChange={setTotpEnrollCode}
                  onCopySecret={() => void handleCopyTotpSecret()}
                  onRetry={() => void fetchTotpEnrollInfo()}
                  onSubmit={handleConfirmTotpEnroll}
                />
              </TabsContent>

              <TabsContent value="passkey" className="mt-4 space-y-3.5">
                <div className="rounded-lg border border-border bg-muted/45 p-3.5 text-[12.5px] leading-relaxed text-muted-foreground">
                  使用当前设备的 Touch ID、Face ID、Windows Hello 或安全密钥作为二次验证因子，登录时轻触即可通过。
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="hub-enroll-passkey-label"
                    className="text-[12px] font-medium text-muted-foreground"
                  >
                    通行密钥名称
                  </label>
                  <input
                    id="hub-enroll-passkey-label"
                    type="text"
                    data-slot="hub-enroll-passkey-label"
                    value={passkeyLabel}
                    onChange={(e) => setPasskeyLabel(e.target.value)}
                    placeholder="例如：MacBook Touch ID"
                    className={INPUT_CLASS}
                  />
                </div>
                <AsyncActionButton
                  variant="default"
                  size="default"
                  data-slot="hub-enroll-passkey-btn"
                  className="w-full"
                  loadingText="请在系统弹窗中完成生物识别…"
                  onClick={handleEnrollPasskey}
                >
                  <Fingerprint className="size-4" strokeWidth={1.75} />
                  <span>使用生物识别通行密钥绑定</span>
                </AsyncActionButton>
              </TabsContent>
            </Tabs>
          ) : (
            <TotpEnrollSection
              totpEnroll={totpEnroll}
              loading={totpEnrollLoading}
              code={totpEnrollCode}
              copiedSecret={copiedSecret}
              onCodeChange={setTotpEnrollCode}
              onCopySecret={() => void handleCopyTotpSecret()}
              onRetry={() => void fetchTotpEnrollInfo()}
              onSubmit={handleConfirmTotpEnroll}
            />
          )}

          {error ? (
            <div
              role="alert"
              data-slot="hub-auth-error"
              className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12.5px] text-destructive"
            >
              {error}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* 阶段 3：首次绑定完成后的 10 组一次性恢复码保存确认 */}
      {step === 'recovery_codes' ? (
        <div data-slot="hub-recovery-codes-reveal" className="space-y-4">
          <div className="space-y-1">
            <Badge variant="default">二次验证绑定成功</Badge>
            <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-foreground">
              请立即保存您的 10 组一次性恢复码
            </h2>
            <p className="text-[12.5px] leading-relaxed text-muted-foreground">
              当您更换手机或无法使用验证器时，每组恢复码可用于紧急登录一次。出于安全原因，关闭本页后将无法再次查看这些明文恢复码。
            </p>
          </div>

          <div
            data-slot="hub-recovery-codes-grid"
            className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-muted/45 p-3.5"
          >
            {recoveryCodes.map((code, index) => (
              <div
                key={`${code}-${index}`}
                className="flex items-center justify-between rounded-md border border-border/80 bg-background px-2.5 py-1.5"
              >
                <span className="tabular text-[11px] text-muted-foreground">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <code className="select-text font-mono text-[13px] font-medium tracking-[0.06em] text-foreground">
                  {code}
                </code>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="hub-recovery-copy-all-btn"
              onClick={() => void handleCopyAllRecoveryCodes()}
            >
              {copiedRecoveryAll ? (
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
              data-slot="hub-recovery-download-btn"
              onClick={() =>
                downloadRecoveryCodesText(recoveryCodes, pendingSession?.profile?.username)
              }
            >
              <Download className="size-3.5" strokeWidth={1.75} />
              <span>下载文本</span>
            </Button>
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-background/60 px-3 py-2.5 text-[12.5px] text-foreground">
            <input
              type="checkbox"
              data-slot="hub-recovery-saved-checkbox"
              checked={recoverySavedConfirmed}
              onChange={(e) => setRecoverySavedConfirmed(e.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-primary cursor-pointer"
            />
            <span>我已妥善保存以上 10 组恢复码，知晓关闭后不再显示</span>
          </label>

          <Button
            type="button"
            variant="default"
            size="default"
            data-slot="hub-recovery-continue-btn"
            className="w-full"
            disabled={!recoverySavedConfirmed}
            onClick={() => {
              if (pendingSession) {
                onAuthenticated(pendingSession);
              }
            }}
          >
            进入账号与设备中心
          </Button>
        </div>
      ) : null}

      {/* 阶段 4：已绑定 MFA 的二步验证 */}
      {step === 'mfa_verify' ? (
        <div data-slot="hub-mfa-verify" className="space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1">
              <Badge variant="default">二次身份验证</Badge>
              <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-foreground">
                完成二次验证以登录
              </h2>
              <p className="text-[12.5px] leading-relaxed text-muted-foreground">
                密码已校验通过，请使用以下任意一种已启用的方式确认本次登录。
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void handleBackToLogin()}
            >
              <ArrowLeft className="size-3.5" strokeWidth={1.75} />
              重登
            </Button>
          </div>

          {passkeyAvailableForVerify ? (
            <div className="rounded-xl border border-primary/35 bg-primary/6 p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-[13px] font-medium text-foreground">
                <Fingerprint className="size-4 text-primary" strokeWidth={1.75} />
                <span>推荐使用生物识别通行密钥</span>
              </div>
              <AsyncActionButton
                variant="default"
                size="sm"
                data-slot="hub-verify-passkey-btn"
                className="w-full"
                loadingText="请在系统弹窗中确认生物识别…"
                onClick={handleVerifyPasskey}
              >
                <Fingerprint className="size-3.5" strokeWidth={1.75} />
                <span>使用生物识别通行密钥验证</span>
              </AsyncActionButton>
            </div>
          ) : availableMethods.includes('passkey') && !canUsePasskeyLocally ? (
            <div className="rounded-lg border border-border bg-muted/45 px-3 py-2 text-[12px] text-muted-foreground">
              当前环境不支持浏览器生物识别验证，请使用验证器动态码或一次性恢复码完成登录。
            </div>
          ) : null}

          <div className="flex rounded-lg bg-muted p-0.5">
            <button
              type="button"
              data-slot="hub-verify-tab-totp"
              onClick={() => {
                setVerifyTab('totp');
                setError(null);
              }}
              className={cn(
                'flex-1 rounded-md px-3 py-1.5 text-[12.5px] tx-fast cursor-pointer',
                verifyTab !== 'recovery'
                  ? 'bg-card font-medium text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              验证器 6 位动态码
            </button>
            <button
              type="button"
              data-slot="hub-verify-tab-recovery"
              onClick={() => {
                setVerifyTab('recovery');
                setError(null);
              }}
              className={cn(
                'flex-1 rounded-md px-3 py-1.5 text-[12.5px] tx-fast cursor-pointer',
                verifyTab === 'recovery'
                  ? 'bg-card font-medium text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              使用一次性恢复码
            </button>
          </div>

          {verifyTab === 'recovery' ? (
            <form onSubmit={(e) => void handleVerifyRecoveryCode(e)} className="space-y-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="hub-recovery-code-input"
                  className="text-[12px] font-medium text-muted-foreground"
                >
                  一次性恢复码
                </label>
                <input
                  id="hub-recovery-code-input"
                  type="text"
                  data-slot="hub-recovery-code-input"
                  value={recoveryCodeInput}
                  onChange={(e) => setRecoveryCodeInput(e.target.value)}
                  placeholder="例如：ABCD-EFGH"
                  className={MONO_INPUT_CLASS}
                />
              </div>
              <AsyncActionButton
                type="submit"
                variant="default"
                size="default"
                data-slot="hub-verify-recovery-submit-btn"
                className="w-full"
                loadingText="验证恢复码…"
                onClick={() => handleVerifyRecoveryCode()}
              >
                <KeyRound className="size-4" strokeWidth={1.75} />
                <span>验证恢复码并登录</span>
              </AsyncActionButton>
            </form>
          ) : (
            <form onSubmit={(e) => void handleVerifyTotp(e)} className="space-y-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="hub-verify-totp-input"
                  className="text-[12px] font-medium text-muted-foreground"
                >
                  验证器 6 位数字动态码
                </label>
                <input
                  id="hub-verify-totp-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                  data-slot="hub-verify-totp-input"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value)}
                  placeholder="输入 6 位数字动态码"
                  className={MONO_INPUT_CLASS}
                />
              </div>
              <AsyncActionButton
                type="submit"
                variant="default"
                size="default"
                data-slot="hub-verify-totp-submit-btn"
                className="w-full"
                loadingText="验证动态码…"
                onClick={() => handleVerifyTotp()}
              >
                <ShieldCheck className="size-4" strokeWidth={1.75} />
                <span>验证并登录</span>
              </AsyncActionButton>
            </form>
          )}

          {error ? (
            <div
              role="alert"
              data-slot="hub-auth-error"
              className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12.5px] text-destructive"
            >
              {error}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
HubAuthFlow.displayName = 'HubAuthFlow';

// ==============================
// 私有 TOTP 扫码绑定子区与状态辅助
// ==============================

interface TotpEnrollSectionProps {
  readonly totpEnroll: HubTotpEnrollInfo | null;
  readonly loading: boolean;
  readonly code: string;
  readonly copiedSecret: boolean;
  readonly onCodeChange: (value: string) => void;
  readonly onCopySecret: () => void;
  readonly onRetry: () => void;
  readonly onSubmit: (event?: React.FormEvent) => Promise<void>;
}

const TotpEnrollSection: React.FC<TotpEnrollSectionProps> = ({
  totpEnroll,
  loading,
  code,
  copiedSecret,
  onCodeChange,
  onCopySecret,
  onRetry,
  onSubmit,
}) => (
  <form onSubmit={(e) => void onSubmit(e)} className="space-y-4">
    <div className="flex flex-col items-center gap-4 rounded-xl border border-border bg-muted/35 p-4 sm:flex-row sm:items-start">
      {loading ? (
        <div className="flex size-[188px] shrink-0 items-center justify-center rounded-lg border border-border bg-card text-[12px] text-muted-foreground">
          正在生成二维码…
        </div>
      ) : totpEnroll ? (
        <TotpQrCode otpauthUri={totpEnroll.otpauthUri} size={172} />
      ) : (
        <div className="flex size-[188px] shrink-0 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-card p-3 text-center text-[12px] text-muted-foreground">
          <span>尚未获取到绑定二维码</span>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            重新获取
          </Button>
        </div>
      )}

      <div className="min-w-0 flex-1 space-y-2.5 text-[12.5px]">
        <div className="font-medium text-foreground">
          1. 使用验证器应用扫描二维码
        </div>
        <p className="leading-relaxed text-muted-foreground">
          支持 Apple 密码、1Password、Bitwarden、Google Authenticator 或 Microsoft Authenticator。
        </p>
        {totpEnroll?.secretBase32 ? (
          <div className="space-y-1">
            <div className="text-[11.5px] text-muted-foreground">无法扫码？可手动录入以下密钥：</div>
            <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-1.5">
              <code
                data-slot="hub-totp-manual-secret"
                className="select-text break-all font-mono text-[12px] text-foreground"
              >
                {totpEnroll.secretBase32}
              </code>
              <button
                type="button"
                onClick={onCopySecret}
                className="inline-flex shrink-0 items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                {copiedSecret ? (
                  <>
                    <Check className="size-3 text-primary" strokeWidth={2} />
                    <span>已复制</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-3" strokeWidth={1.75} />
                    <span>复制</span>
                  </>
                )}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>

    <div className="space-y-1.5">
      <label
        htmlFor="hub-enroll-totp-code"
        className="text-[12px] font-medium text-muted-foreground"
      >
        2. 输入验证器显示的 6 位数字动态码
      </label>
      <input
        id="hub-enroll-totp-code"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={8}
        data-slot="hub-enroll-totp-code-input"
        value={code}
        onChange={(e) => onCodeChange(e.target.value)}
        placeholder="输入 6 位数字动态码"
        className={MONO_INPUT_CLASS}
      />
    </div>

    <AsyncActionButton
      type="submit"
      variant="default"
      size="default"
      data-slot="hub-enroll-totp-confirm-btn"
      className="w-full"
      disabled={!totpEnroll}
      loadingText="正在验证并完成绑定…"
      onClick={() => onSubmit()}
    >
      <ShieldCheck className="size-4" strokeWidth={1.75} />
      <span>验证并完成绑定</span>
    </AsyncActionButton>
  </form>
);

function resolveInitialStep(session: HubSessionSummary): AuthStep {
  if (session.status === 'mfa_enroll') return 'mfa_enroll';
  if (session.status === 'mfa_verify') return 'mfa_verify';
  return 'credentials';
}

function resolveDefaultVerifyTab(
  methods: readonly HubMfaMethod[],
  canUsePasskeyLocally: boolean,
): VerifyMethodTab {
  if (methods.includes('totp')) return 'totp';
  if (canUsePasskeyLocally && methods.includes('passkey')) return 'passkey';
  if (methods.includes('recovery_code') && !methods.includes('totp')) return 'recovery';
  return 'totp';
}

function canRegisterUnderPolicy(policy: HubServerPolicy): boolean {
  if (policy.registrationMode === 'open') return true;
  if (policy.registrationMode === 'closed_single_owner') {
    return !policy.ownerInitialized;
  }
  return false;
}
