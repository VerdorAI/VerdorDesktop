/**
 * `[Renderer]` 开放通用顶栏账号头像弹出卡片原语（`button` 节点声明 `accountCardDataKey` 时激活）。
 *
 * @remarks
 * 承接 `design/0078` 与 `spec/0005` / `spec/0007` / `spec/0008` / `spec/0011`：
 * - 零特定托管平台硬编码：任何开放插件只要在顶栏账号按钮上声明 `accountCardDataKey`（如 `account:profile`），
 *   点击头像即可原地弹出轻量悬浮卡，展示用户基础档案、统计指标、权限范围与各资源桶实时 API 剩余额度；
 * - 严格按需懒加载：未展开浮层时零网络请求；点击刷新图标时带 `force: true` 穿透缓存获取最新配额；
 * - 使用宿主统一 `@/components/ui/popover`（`@base-ui/react`），严守零 `@radix-ui/*`、零硬编码 Hex 与零 `transition-all`。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  AlertTriangle,
  Building2,
  Clock,
  ExternalLink,
  Gauge,
  LogOut,
  Mail,
  MapPin,
  RefreshCw,
  Shield,
} from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useSduiDataSlice, useSduiHostContext, type SduiActionHandler } from './context';
import { extractInlineAvatarMap, SduiUserAvatar } from './SduiUserAvatar';

// ==============================
// 导出账号弹出卡属性与数据结构契约
// ==============================

/** 单条账号统计指标（如仓库数、关注者、关注中）。 */
export interface NormalizedAccountStatItem {
  readonly key: string;
  readonly label: string;
  readonly value: number;
}

/** 单个 API 资源桶的实时额度快照。 */
export interface NormalizedRateLimitItem {
  readonly resource: string;
  readonly label: string;
  readonly limit: number;
  readonly remaining: number;
  readonly used: number;
  readonly resetUnix: number;
}

/** 归一化后的通用账号基础信息与 API 额度切片载荷。 */
export interface NormalizedAccountProfilePayload {
  readonly connected: boolean;
  readonly login: string;
  readonly name?: string;
  readonly avatarUrl?: string;
  readonly avatarDataUrl?: string;
  readonly profileUrl?: string;
  readonly host?: string;
  readonly authMethod?: string;
  readonly authMethodLabel?: string;
  readonly bio?: string;
  readonly company?: string;
  readonly location?: string;
  readonly email?: string;
  readonly scopes: readonly string[];
  readonly stats: readonly NormalizedAccountStatItem[];
  readonly rateLimits: readonly NormalizedRateLimitItem[];
  readonly rateLimitCooldownUntilUnix?: number;
  readonly rateLimitCooldownReason?: string;
}

/** {@link SduiAccountPopoverButton} 输入属性。 */
export interface SduiAccountPopoverButtonProps {
  /** SDUI 节点 ID（保留 `data-sdui-node` 锚点兼容）。 */
  readonly nodeId: string;
  /** 顶栏按钮主展示文案（如 `@xiao_lfeng`）。 */
  readonly displayLabel: string;
  /** 触发按钮原生样式类名。 */
  readonly buttonClassName: string;
  /** 触发按钮是否禁用。 */
  readonly disabled?: boolean;
  /** 按需拉取账号基础信息与 API 额度的切片键（如 `account:profile`）。 */
  readonly accountCardDataKey: string;
  /** 可选已内联安全头像 Data URL。 */
  readonly avatarDataUrl?: string;
  /** 可选批量安全头像解析切片键（如 `avatars:resolve`）。 */
  readonly avatarResolveDataKey?: string;
  /** 可选头像解析目标（如 `account:self`）。 */
  readonly avatarResolveTarget?: string;
  /** 初始静态账号登录名（首帧 0ms 直出）。 */
  readonly accountLogin?: string;
  /** 初始静态服务主机名（如 `github.com`）。 */
  readonly accountHost?: string;
  /** 初始认证方式代码（如 `oauth_device` / `gh_cli` / `pat`）。 */
  readonly authMethod?: string;
  /** 初始认证方式展示标签。 */
  readonly authMethodLabel?: string;
  /** 可选个人主页外链 URL。 */
  readonly profileWebUrl?: string;
  /** 可选联动刷新的插件视图动作 ID（例如 `'refresh'`，点击头像卡片内刷新时同步刷新视图与账号配额）。 */
  readonly refreshActionId?: string;
  /** 可选联动刷新按钮提示文案。 */
  readonly refreshLabel?: string;
  /** 可选断开连接动作 ID。 */
  readonly disconnectActionId?: string;
  /** 可选断开连接按钮文案。 */
  readonly disconnectLabel?: string;
  /** SDUI 动作派发回调。 */
  readonly onAction: SduiActionHandler;
}

// ==============================
// 私有归一化与配额展示辅助函数
// ==============================

const SAFE_HTTP_URL_RE = /^https?:\/\//i;

function safeHttpUrl(raw: unknown): string | undefined {
  const s = String(raw ?? '').trim();
  return SAFE_HTTP_URL_RE.test(s) ? s : undefined;
}

function toSafeNonNegInt(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  return Math.max(0, Math.trunc(raw));
}

function normalizeAccountProfilePayload(raw: unknown): NormalizedAccountProfilePayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const scopes: string[] = [];
  if (Array.isArray(rec.scopes)) {
    for (const s of rec.scopes) {
      const clean = String(s ?? '').trim();
      if (clean && !scopes.includes(clean)) scopes.push(clean);
    }
  }
  const stats: NormalizedAccountStatItem[] = [];
  if (Array.isArray(rec.stats)) {
    for (const item of rec.stats) {
      if (!item || typeof item !== 'object') continue;
      const st = item as Record<string, unknown>;
      const label = String(st.label ?? '').trim();
      if (!label) continue;
      stats.push({
        key: String(st.key ?? label).trim() || label,
        label,
        value: toSafeNonNegInt(st.value),
      });
    }
  }
  const rateLimits: NormalizedRateLimitItem[] = [];
  if (Array.isArray(rec.rateLimits)) {
    for (const item of rec.rateLimits) {
      if (!item || typeof item !== 'object') continue;
      const rl = item as Record<string, unknown>;
      const limit = toSafeNonNegInt(rl.limit);
      if (limit <= 0) continue;
      const remaining = Math.min(limit, toSafeNonNegInt(rl.remaining));
      const used = toSafeNonNegInt(rl.used);
      const resource = String(rl.resource ?? '').trim() || `bucket-${rateLimits.length}`;
      const label = String(rl.label ?? resource).trim() || resource;
      const resetUnix = toSafeNonNegInt(rl.resetUnix);
      rateLimits.push({
        resource,
        label,
        limit,
        remaining,
        used,
        resetUnix,
      });
    }
  }
  const cooldownUntil = toSafeNonNegInt(rec.rateLimitCooldownUntilUnix);
  return {
    connected: rec.connected !== false,
    login: String(rec.login ?? '').trim(),
    ...(String(rec.name ?? '').trim() ? { name: String(rec.name).trim() } : {}),
    ...(String(rec.avatarUrl ?? '').trim() ? { avatarUrl: String(rec.avatarUrl).trim() } : {}),
    ...(String(rec.avatarDataUrl ?? '').trim()
      ? { avatarDataUrl: String(rec.avatarDataUrl).trim() }
      : {}),
    ...(safeHttpUrl(rec.profileUrl) ? { profileUrl: safeHttpUrl(rec.profileUrl) } : {}),
    ...(String(rec.host ?? '').trim() ? { host: String(rec.host).trim() } : {}),
    ...(String(rec.authMethod ?? '').trim() ? { authMethod: String(rec.authMethod).trim() } : {}),
    ...(String(rec.authMethodLabel ?? '').trim()
      ? { authMethodLabel: String(rec.authMethodLabel).trim() }
      : {}),
    ...(String(rec.bio ?? '').trim() ? { bio: String(rec.bio).trim() } : {}),
    ...(String(rec.company ?? '').trim() ? { company: String(rec.company).trim() } : {}),
    ...(String(rec.location ?? '').trim() ? { location: String(rec.location).trim() } : {}),
    ...(String(rec.email ?? '').trim() ? { email: String(rec.email).trim() } : {}),
    scopes,
    stats,
    rateLimits,
    ...(cooldownUntil > 0 ? { rateLimitCooldownUntilUnix: cooldownUntil } : {}),
    ...(String(rec.rateLimitCooldownReason ?? '').trim()
      ? { rateLimitCooldownReason: String(rec.rateLimitCooldownReason).trim() }
      : {}),
  };
}

function formatQuotaResetLabel(
  resetUnix: number,
  nowMs: number,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (!resetUnix || resetUnix <= 0) return '';
  const diffSec = resetUnix - Math.floor(nowMs / 1000);
  if (diffSec <= 0) return t('sdui.accountPopover.resetSoon');
  if (diffSec < 60) return t('sdui.accountPopover.resetLessThanMinute');
  if (diffSec < 3600) {
    return t('sdui.accountPopover.resetInMinutes', { minutes: Math.ceil(diffSec / 60) });
  }
  const dt = new Date(resetUnix * 1000);
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return t('sdui.accountPopover.resetAtTime', { time: `${hh}:${mm}` });
}

function resolveQuotaTone(remaining: number, limit: number): {
  readonly textClass: string;
  readonly barClass: string;
  readonly level: 'ok' | 'warn' | 'critical';
} {
  const ratio = limit > 0 ? remaining / limit : 0;
  if (remaining === 0 || ratio < 0.05) {
    return {
      textClass: 'text-destructive',
      barClass: 'bg-destructive',
      level: 'critical',
    };
  }
  if (ratio < 0.2) {
    return {
      textClass: 'text-[var(--verdor-amber)]',
      barClass: 'bg-[var(--verdor-amber)]',
      level: 'warn',
    };
  }
  return {
    textClass: 'text-[var(--verdor-done)]',
    barClass: 'bg-[var(--verdor-done)]',
    level: 'ok',
  };
}

function formatCountNumber(n: number): string {
  return n.toLocaleString('en-US');
}

// ==============================
// 导出顶栏账号弹出卡片触发按钮组件
// ==============================

/**
 * `[Renderer]` 渲染顶栏账号头像触发按钮及其弹出式基础信息与 API 额度卡片。
 */
export const SduiAccountPopoverButton: React.FC<SduiAccountPopoverButtonProps> = ({
  nodeId,
  displayLabel,
  buttonClassName,
  disabled,
  accountCardDataKey,
  avatarDataUrl,
  avatarResolveDataKey,
  avatarResolveTarget,
  accountLogin,
  accountHost,
  authMethod,
  authMethodLabel,
  profileWebUrl,
  refreshActionId,
  refreshLabel,
  disconnectActionId,
  disconnectLabel,
  onAction,
}) => {
  const { t } = useAppTranslation('rightSide');
  const { isRefreshing } = useSduiHostContext();
  const [open, setOpen] = React.useState(false);
  const [forceTick, setForceTick] = React.useState(0);
  const [refreshingView, setRefreshingView] = React.useState(false);
  const [disconnecting, setDisconnecting] = React.useState(false);
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const lastValidSliceRef = React.useRef<Record<string, unknown> | null>(null);
  const mountedRef = React.useRef(true);

  React.useEffect(
    () => () => {
      mountedRef.current = false;
    },
    [],
  );

  const dataParams = React.useMemo(
    () => (forceTick > 0 ? { force: true, _r: forceTick } : undefined),
    [forceTick],
  );

  // 仅在浮层展开时按需查询切片，平时零额外网络请求。
  const { data: sliceData, loading, errorReason, reload } = useSduiDataSlice<Record<string, unknown>>(
    open ? accountCardDataKey : undefined,
    dataParams,
  );

  React.useEffect(() => {
    if (sliceData && typeof sliceData === 'object') {
      lastValidSliceRef.current = sliceData;
    }
  }, [sliceData]);

  React.useEffect(() => {
    if (open) {
      setNowMs(Date.now());
    }
  }, [open, sliceData]);

  const activeSlice = sliceData ?? lastValidSliceRef.current;
  const profile = React.useMemo(
    () => normalizeAccountProfilePayload(activeSlice),
    [activeSlice],
  );
  const inlineAvatarMap = React.useMemo(
    () => extractInlineAvatarMap(activeSlice),
    [activeSlice],
  );

  const resolvedLogin = profile?.login || (accountLogin ?? '').replace(/^@/, '').trim();
  const resolvedName = profile?.name?.trim() || '';
  const resolvedHost = profile?.host || (accountHost ?? '').trim();
  const resolvedAuthMethod = profile?.authMethod || (authMethod ?? '').trim();
  const resolvedAuthMethodLabel = profile?.authMethodLabel || (authMethodLabel ?? '').trim();
  const resolvedProfileUrl = profile?.profileUrl || safeHttpUrl(profileWebUrl);
  const resolvedAvatarUrl =
    profile?.avatarDataUrl ||
    avatarDataUrl ||
    profile?.avatarUrl ||
    avatarResolveTarget;
  // 顶栏头像旁仅展示真实账号名（绝不展示「已连接」占位文案）；登录名尚未落库时仅展示头像。
  const triggerDisplayLabel = resolvedLogin
    ? `@${resolvedLogin}`
    : displayLabel.trim();
  const triggerAriaAccount = triggerDisplayLabel || resolvedHost || 'account';
  const hasHeadlineName = Boolean(
    resolvedName && resolvedName.toLowerCase() !== resolvedLogin.toLowerCase(),
  );
  const hasCooldown = Boolean(
    profile?.rateLimitCooldownUntilUnix &&
      profile.rateLimitCooldownUntilUnix * 1000 > nowMs,
  );
  const isInitialLoading = loading && !profile;
  const isRefreshBusy = loading || refreshingView || Boolean(isRefreshing);
  const refreshTooltip = refreshActionId
    ? t('sdui.accountPopover.refreshAllTitle')
    : refreshLabel || t('sdui.accountPopover.refreshTitle');

  const handleManualRefresh = () => {
    setNowMs(Date.now());
    setForceTick((n) => n + 1);
    reload();
    if (refreshActionId && !refreshingView) {
      setRefreshingView(true);
      void Promise.resolve(
        onAction({
          actionId: refreshActionId,
          actionKind: 'call_plugin_action',
          payloadJson: '{}',
        }),
      ).finally(() => {
        if (mountedRef.current) {
          setRefreshingView(false);
        }
      });
    }
  };

  const handleDisconnect = async () => {
    if (!disconnectActionId || disconnecting) return;
    setDisconnecting(true);
    try {
      const ok = await onAction({
        actionId: disconnectActionId,
        actionKind: 'call_plugin_action',
        payloadJson: '{}',
      });
      if (ok !== false) {
        setOpen(false);
      }
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            data-sdui-node={nodeId}
            data-sdui-account-popover-trigger="true"
            disabled={disabled}
            aria-label={t('sdui.accountPopover.triggerAria', { account: triggerAriaAccount })}
            className={cn('min-w-0 max-w-full', buttonClassName)}
          >
            <SduiUserAvatar
              name={triggerDisplayLabel || resolvedHost || 'G'}
              avatarUrl={avatarDataUrl || avatarResolveTarget}
              resolveDataKey={avatarResolveDataKey}
              size="xs"
            />
            {triggerDisplayLabel ? <span className="truncate">{triggerDisplayLabel}</span> : null}
          </button>
        }
      />

      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={6}
        data-slot="sdui-account-popover"
        className="w-72 overflow-hidden p-0 select-none"
      >
        {/* 头部：账号基础身份 + 外链主页 + 手动刷新 */}
        <div className="space-y-2.5 p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <SduiUserAvatar
                name={resolvedLogin || displayLabel}
                avatarUrl={resolvedAvatarUrl}
                resolveDataKey={avatarResolveDataKey}
                inlineAvatarMap={inlineAvatarMap}
                size="md"
                className="size-9 text-[13px]"
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <span
                    data-slot="sdui-account-display-name"
                    className="truncate text-[13px] font-semibold text-foreground select-text"
                  >
                    {hasHeadlineName
                      ? resolvedName
                      : resolvedLogin
                        ? `@${resolvedLogin}`
                        : displayLabel}
                  </span>
                  {resolvedAuthMethodLabel || resolvedAuthMethod ? (
                    <span
                      data-sdui-auth-method={resolvedAuthMethod || undefined}
                      className="shrink-0 rounded-sm border border-primary/30 bg-primary/10 px-1.5 py-px text-[10px] font-medium text-primary"
                    >
                      {resolvedAuthMethodLabel || resolvedAuthMethod}
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-1.5 truncate font-mono text-[11px] text-muted-foreground select-text">
                  {hasHeadlineName && resolvedLogin ? (
                    <span className="truncate">@{resolvedLogin}</span>
                  ) : null}
                  {hasHeadlineName && resolvedLogin && resolvedHost ? (
                    <span aria-hidden="true">·</span>
                  ) : null}
                  {resolvedHost ? <span className="truncate">{resolvedHost}</span> : null}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                data-sdui-account-refresh="true"
                data-sdui-refresh-busy={isRefreshBusy ? 'true' : undefined}
                disabled={isRefreshBusy}
                aria-busy={isRefreshBusy || undefined}
                title={refreshTooltip}
                aria-label={refreshTooltip}
                onClick={handleManualRefresh}
                className="flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground disabled:opacity-45"
              >
                <RefreshCw
                  className={cn('size-3.5', isRefreshBusy && 'motion-safe:animate-spin')}
                  strokeWidth={1.8}
                />
              </button>
              {resolvedProfileUrl ? (
                <button
                  type="button"
                  data-sdui-account-open-profile="true"
                  title={t('sdui.accountPopover.openProfileTitle')}
                  aria-label={t('sdui.accountPopover.openProfileTitle')}
                  onClick={() =>
                    void onAction({
                      actionId: 'open_account_profile',
                      actionKind: 'open_link',
                      payloadJson: JSON.stringify({ url: resolvedProfileUrl }),
                    })
                  }
                  className="flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground"
                >
                  <ExternalLink className="size-3.5" strokeWidth={1.8} />
                </button>
              ) : null}
            </div>
          </div>

          {/* 简介与扩展基础信息（公司 / 地区 / 公开邮箱） */}
          {profile?.bio ? (
            <p
              data-slot="sdui-account-bio"
              className="line-clamp-2 text-[11.5px] leading-relaxed text-muted-foreground select-text"
            >
              {profile.bio}
            </p>
          ) : null}

          {profile && (profile.company || profile.location || profile.email) ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              {profile.company ? (
                <span className="inline-flex min-w-0 items-center gap-1">
                  <Building2 className="size-3 shrink-0" strokeWidth={1.75} />
                  <span className="truncate select-text">{profile.company}</span>
                </span>
              ) : null}
              {profile.location ? (
                <span className="inline-flex min-w-0 items-center gap-1">
                  <MapPin className="size-3 shrink-0" strokeWidth={1.75} />
                  <span className="truncate select-text">{profile.location}</span>
                </span>
              ) : null}
              {profile.email ? (
                <span className="inline-flex min-w-0 items-center gap-1">
                  <Mail className="size-3 shrink-0" strokeWidth={1.75} />
                  <span className="truncate select-text">{profile.email}</span>
                </span>
              ) : null}
            </div>
          ) : null}

          {/* 账号数字统计条（仓库 / 关注者 / 关注中） */}
          {profile && profile.stats.length > 0 ? (
            <div
              data-slot="sdui-account-stats"
              className="grid grid-cols-3 gap-1.5 rounded-lg bg-muted/40 px-2 py-1.5"
            >
              {profile.stats.slice(0, 3).map((st) => (
                <div key={st.key} className="min-w-0 text-center">
                  <div className="font-mono text-[12px] font-semibold text-foreground tabular-nums">
                    {formatCountNumber(st.value)}
                  </div>
                  <div className="truncate text-[10px] text-muted-foreground">{st.label}</div>
                </div>
              ))}
            </div>
          ) : null}

          {/* 已授权范围标签 */}
          {profile && profile.scopes.length > 0 ? (
            <div data-slot="sdui-account-scopes" className="space-y-1">
              <div className="flex items-center gap-1 text-[10.5px] font-medium text-muted-foreground">
                <Shield className="size-3 shrink-0" strokeWidth={1.75} />
                <span>{t('sdui.accountPopover.scopesTitle')}</span>
              </div>
              <div className="flex flex-wrap gap-1">
                {profile.scopes.slice(0, 8).map((sc) => (
                  <span
                    key={sc}
                    className="rounded border border-border/70 bg-muted/35 px-1.5 py-px font-mono text-[10px] text-foreground/85"
                  >
                    {sc}
                  </span>
                ))}
                {profile.scopes.length > 8 ? (
                  <span className="rounded border border-border/60 px-1.5 py-px font-mono text-[10px] text-muted-foreground">
                    +{profile.scopes.length - 8}
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        {/* 中区：API 实时额度与重置倒计时 */}
        <div
          data-slot="sdui-account-quota-section"
          className="space-y-2 border-t border-border/60 bg-muted/20 px-3 py-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
              <Gauge className="size-3.5 shrink-0" strokeWidth={1.8} />
              <span>{t('sdui.accountPopover.quotaTitle')}</span>
            </span>
            {hasCooldown && profile?.rateLimitCooldownUntilUnix ? (
              <span
                data-slot="sdui-account-cooldown-badge"
                className="inline-flex items-center gap-1 rounded-sm bg-destructive/12 px-1.5 py-px text-[10px] font-medium text-destructive"
              >
                <AlertTriangle className="size-2.5 shrink-0" strokeWidth={2} />
                <span>
                  {t('sdui.accountPopover.cooldownActive', {
                    reset: formatQuotaResetLabel(profile.rateLimitCooldownUntilUnix, nowMs, t),
                  })}
                </span>
              </span>
            ) : null}
          </div>

          {isInitialLoading ? (
            <div className="space-y-2 py-0.5" aria-hidden="true">
              <div className="space-y-1">
                <div className="h-3 w-40 rounded bg-muted/60 animate-pulse" />
                <div className="h-1.5 w-full rounded-full bg-muted/50 animate-pulse" />
              </div>
              <div className="space-y-1">
                <div className="h-3 w-36 rounded bg-muted/55 animate-pulse" />
                <div className="h-1.5 w-full rounded-full bg-muted/45 animate-pulse" />
              </div>
            </div>
          ) : profile && profile.rateLimits.length > 0 ? (
            <div className="space-y-2">
              {profile.rateLimits.map((rl) => {
                const ratio = rl.limit > 0 ? Math.max(0, Math.min(1, rl.remaining / rl.limit)) : 0;
                const pct = Math.round(ratio * 100);
                const tone = resolveQuotaTone(rl.remaining, rl.limit);
                const resetLabel = formatQuotaResetLabel(rl.resetUnix, nowMs, t);
                return (
                  <div
                    key={rl.resource}
                    data-slot="sdui-account-quota-row"
                    data-quota-resource={rl.resource}
                    data-quota-level={tone.level}
                    className="space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate font-medium text-foreground/90">{rl.label}</span>
                      <span className="inline-flex shrink-0 items-center gap-1 font-mono tabular-nums">
                        <span className={cn('font-semibold', tone.textClass)}>
                          {formatCountNumber(rl.remaining)}
                        </span>
                        <span className="text-muted-foreground">
                          / {formatCountNumber(rl.limit)}
                        </span>
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn(
                          'h-full rounded-full transition-[width] duration-200 ease-out',
                          tone.barClass,
                        )}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    {resetLabel ? (
                      <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                        <span className="font-mono tabular-nums">
                          {t('sdui.accountPopover.remainingPercent', { percent: pct })}
                        </span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Clock className="size-2.5 shrink-0" strokeWidth={1.75} />
                          <span>{resetLabel}</span>
                        </span>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : errorReason ? (
            <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span>{t('sdui.accountPopover.quotaLoadFailed')}</span>
              <button
                type="button"
                onClick={handleManualRefresh}
                className="shrink-0 text-primary tx-fast cursor-pointer hover:underline"
              >
                {t('sdui.accountPopover.retryBtn')}
              </button>
            </div>
          ) : (
            <div className="text-[11px] text-muted-foreground">
              {t('sdui.accountPopover.quotaUnavailable')}
            </div>
          )}
        </div>

        {/* 底部操作栏：断开连接 */}
        {disconnectActionId ? (
          <div className="flex items-center justify-between gap-2 border-t border-border/60 px-3 py-2">
            <span className="truncate text-[10.5px] text-muted-foreground">
              {resolvedHost || t('sdui.accountPopover.connectedFooter')}
            </span>
            <button
              type="button"
              data-sdui-account-disconnect="true"
              disabled={disconnecting}
              onClick={() => void handleDisconnect()}
              className="inline-flex h-6.5 shrink-0 items-center gap-1 rounded-md border border-border/75 bg-background px-2 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:border-destructive/40 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-50"
            >
              <LogOut className="size-3" strokeWidth={1.8} />
              <span>{disconnectLabel || t('sdui.accountPopover.disconnectBtn')}</span>
            </button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
};
