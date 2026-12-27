/**
 * `[Renderer]` 单个外部编码助手管理卡片组件（支持一键托管安装/升级、卸载、认证登出、自定义路径与按需开关）。
 *
 * @remarks
 * 严格遵循 `spec/0007`（自然中文、零协议黑话）与 `spec/0008`（有边框卡片零左侧双竖线、语义色 Token、零 `transition-all`）。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import {
  AlertTriangle,
  ArrowUpCircle,
  ChevronRight,
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  LogOut,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CustomAcpProviderSummary__Output,
  HarnessCatalogVersionEntry__Output,
  HarnessConfigSummary__Output,
  HarnessInfo__Output,
  HarnessInstallStage__Output,
  HarnessKind,
} from '@shared/types/index';
import { HarnessBrandIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { openExternalBrowserUrl } from '@/features/approval/AuthGuideCard';
import { resolveKnownProviderAuthMode } from '@/features/composer/providerCatalog';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import {
  getEffectiveSettingsTargetNodeId,
  getSettingsScopedClient,
} from '../settingsTargetNode';
import { SettingsCheckbox } from './SettingRow';
import { formatInstallStageLabel, type SettingsTranslateFn } from './modelProviderUtils';

// ==============================
// 导出属性契约与辅助映射
// ==============================

/** {@link AcpProviderCard} 组件输入属性。 */
export interface AcpProviderCardProps {
  /** 守护进程探测到的助手信息。 */
  readonly harness: HarnessInfo__Output;
  /** 可选对应的配置摘要条目（含自定义路径与选项）。 */
  readonly configEntry?: HarnessConfigSummary__Output | null;
  /** 可选对应的自定义助手脱敏元数据（仅 `isCustom` 项）。 */
  readonly customMeta?: CustomAcpProviderSummary__Output | null;
  /** 可选最新目录版本检查结果。 */
  readonly catalogUpdate?: HarnessCatalogVersionEntry__Output | null;
  /** 可选：该引擎当前尚未识别上下文上限的模型数量（> 0 时展示温和琥珀微标，`design/0069`）。 */
  readonly unmatchedModelCount?: number;
  /** 点击「登录」按钮时打开统一流式认证弹窗的回调。 */
  readonly onOpenAuth: (harness: HarnessInfo__Output) => void;
  /** 点击进入二级引擎详情设置页的回调（传入时卡片以纯粹的一级概览行渲染，零内联展开表单）。 */
  readonly onOpenDetail?: (harness: HarnessInfo__Output) => void;
  /** 点击「编辑」自定义助手的回调。 */
  readonly onEditCustom?: (meta: CustomAcpProviderSummary__Output) => void;
  /** 配置或安装状态变更后触发的刷新回调。 */
  readonly onMutated: () => void;
}

const NATIVE_UNSUPPORTED_AUTH_IDS = new Set([
  'bamboo',
  'pi',
  'claude-code',
  'claude_code',
  'codex',
]);

const NATIVE_UNSUPPORTED_AUTH_KINDS = new Set<string>([
  'HARNESS_KIND_BAMBOO',
  'HARNESS_KIND_PI',
  'HARNESS_KIND_CLAUDE_CODE',
  'HARNESS_KIND_CODEX',
]);

/**
 * 判断指定助手是否通过外部环境变量或本机命令（如 `DEEPSEEK_API_KEY` / `dsh web`）独立提供凭据，
 * 不在幽篁内展示伪造的统一登录按钮与认证状态徽标。
 */
export function isExternalEnvAuthHarness(
  harness: Pick<HarnessInfo__Output, 'id' | 'kind' | 'displayName' | 'isCustom'>,
): boolean {
  return resolveKnownProviderAuthMode(harness) === 'external-env';
}

/**
 * 判断指定助手是否支持服务端统一流式认证与退出动作（仅 `antigravity`、支持统一认证的精选 ACP 助手与 `custom:*` 支持，
 * 排除原生直连引擎及外部环境变量鉴权引擎）。
 */
export function supportsUnifiedAcpAuth(harness: HarnessInfo__Output): boolean {
  const idLower = (harness.id || '').trim().toLowerCase();
  if (harness.isCustom || idLower.startsWith('custom:')) {
    return true;
  }
  if (idLower === 'antigravity' || harness.kind === 'HARNESS_KIND_ANTIGRAVITY') {
    return true;
  }
  if (isExternalEnvAuthHarness(harness)) {
    return false;
  }
  if (
    NATIVE_UNSUPPORTED_AUTH_IDS.has(idLower) ||
    NATIVE_UNSUPPORTED_AUTH_KINDS.has(String(harness.kind))
  ) {
    return false;
  }
  return true;
}

function getInstallSourceBadge(
  harness: HarnessInfo__Output,
  t: SettingsTranslateFn,
): {
  readonly label: string;
  readonly tone: 'primary' | 'amber' | 'muted';
} {
  switch (harness.installState) {
    case 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED':
      return { label: t('components.acpProvider.sourceSystemInstalled'), tone: 'primary' };
    case 'HARNESS_INSTALL_STATE_MANAGED_INSTALLED':
      return { label: t('components.acpProvider.sourceManaged'), tone: 'primary' };
    case 'HARNESS_INSTALL_STATE_ON_DEMAND_ENABLED':
      return { label: t('components.acpProvider.sourceOnDemand'), tone: 'amber' };
    case 'HARNESS_INSTALL_STATE_DISABLED':
      return { label: t('components.acpProvider.sourceDisabled'), tone: 'muted' };
    case 'HARNESS_INSTALL_STATE_NOT_INSTALLED':
      return { label: t('components.acpProvider.sourceNotInstalled'), tone: 'muted' };
    default:
      return harness.available
        ? { label: t('components.acpProvider.sourceSystemInstalled'), tone: 'primary' }
        : { label: t('components.acpProvider.sourceNotInstalled'), tone: 'muted' };
  }
}

// ==============================
// 导出外部编码助手管理卡片组件
// ==============================

/**
 * `[Renderer]` 单个外部编码助手的生态管理卡片（零左侧双竖线）。
 */
export const AcpProviderCard: React.FC<AcpProviderCardProps> = ({
  harness,
  configEntry,
  customMeta,
  catalogUpdate,
  unmatchedModelCount = 0,
  onOpenAuth,
  onOpenDetail,
  onEditCustom,
  onMutated,
}) => {
  const { t } = useAppTranslation('settings');
  const pushToast = useUiStore((s) => s.pushToast);

  const [advancedOpen, setAdvancedOpen] = React.useState(false);
  const [binaryPathDraft, setBinaryPathDraft] = React.useState(configEntry?.binaryPath ?? '');
  const [savingConfig, setSavingConfig] = React.useState(false);
  const [uninstalling, setUninstalling] = React.useState(false);
  const [loggingOut, setLoggingOut] = React.useState(false);
  const [deletingCustom, setDeletingCustom] = React.useState(false);

  // 流式托管安装状态
  const [installing, setInstalling] = React.useState(false);
  const [installStage, setInstallStage] = React.useState<HarnessInstallStage__Output>(
    'HARNESS_INSTALL_STAGE_UNSPECIFIED',
  );
  const [installProgress, setInstallProgress] = React.useState(0);
  const [installMessage, setInstallMessage] = React.useState('');
  const [installError, setInstallError] = React.useState<string | null>(null);
  const [unverifiedDialogOpen, setUnverifiedDialogOpen] = React.useState(false);
  const [unverifiedReason, setUnverifiedReason] = React.useState('');

  const installReqIdRef = React.useRef<string | null>(null);
  const installUnsubRef = React.useRef<(() => void) | null>(null);
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (installUnsubRef.current) {
        installUnsubRef.current();
        installUnsubRef.current = null;
      }
      if (installReqIdRef.current) {
        void getSettingsScopedClient()
          .installHarnessStreamCancel(installReqIdRef.current)
          .catch(() => {});
        installReqIdRef.current = null;
      }
    };
  }, []);

  React.useEffect(() => {
    setBinaryPathDraft(configEntry?.binaryPath ?? '');
  }, [configEntry?.binaryPath]);

  const sourceBadge = getInstallSourceBadge(harness, t);
  const hasManagedCopy = Boolean(harness.managedVersion);
  const isManagedInstalled =
    hasManagedCopy || harness.installState === 'HARNESS_INSTALL_STATE_MANAGED_INSTALLED';
  const isInstalled =
    harness.available ||
    harness.installState === 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED' ||
    harness.installState === 'HARNESS_INSTALL_STATE_MANAGED_INSTALLED' ||
    harness.installState === 'HARNESS_INSTALL_STATE_ON_DEMAND_ENABLED';
  const isPiEngine =
    (harness.id || '').trim().toLowerCase() === 'pi' || harness.kind === 'HARNESS_KIND_PI';
  const isExternalEnvAuth = isExternalEnvAuthHarness(harness);
  const canUseUnifiedAuth = supportsUnifiedAcpAuth(harness);
  const canSwitchSource = Boolean(harness.hasSystemBinary && hasManagedCopy);

  const latestVersion = catalogUpdate?.latestVersion || harness.latestRegistryVersion || '';
  const hasUpgrade = Boolean(
    catalogUpdate?.hasUpdate ||
      (hasManagedCopy && latestVersion && harness.managedVersion && latestVersion !== harness.managedVersion),
  );
  const displayVersion = harness.version || harness.managedVersion || '';

  const normalizedRunner = (harness.onDemandRunner || '').trim().toLowerCase();
  const configuredLaunchMode = configEntry?.options?.launch_mode;
  const onDemandEnabled =
    configuredLaunchMode !== undefined
      ? normalizedRunner
        ? configuredLaunchMode.trim().toLowerCase() === normalizedRunner
        : Boolean(configuredLaunchMode.trim())
      : harness.installState === 'HARNESS_INSTALL_STATE_ON_DEMAND_ENABLED';

  const configuredPreferSource = (configEntry?.options?.prefer_source ?? '').trim().toLowerCase();
  const preferSource: 'system' | 'managed' =
    configuredPreferSource === 'managed' ||
    (!configuredPreferSource && harness.installState === 'HARNESS_INSTALL_STATE_MANAGED_INSTALLED')
      ? 'managed'
      : 'system';

  const isEnabled = configEntry ? configEntry.enabled : harness.installState !== 'HARNESS_INSTALL_STATE_DISABLED';

  const stopInstallStream = React.useCallback(() => {
    const activeId = installReqIdRef.current;
    installReqIdRef.current = null;
    if (installUnsubRef.current) {
      installUnsubRef.current();
      installUnsubRef.current = null;
    }
    if (activeId) {
      void getSettingsScopedClient()
        .installHarnessStreamCancel(activeId)
        .catch(() => {});
    }
    setInstalling(false);
  }, []);

  const startInstall = React.useCallback(
    async (allowUnverified = false) => {
      stopInstallStream();
      setInstalling(true);
      setInstallStage('HARNESS_INSTALL_STAGE_RESOLVING');
      setInstallProgress(0);
      setInstallMessage(t('components.acpProvider.installFetchingVersion'));
      setInstallError(null);

      const targetNodeId = getEffectiveSettingsTargetNodeId();
      const client = getSettingsScopedClient(targetNodeId);
      const reqId = `install-${harness.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      installReqIdRef.current = reqId;

      const unsub = client.onHarnessInstallFrame((envelope) => {
        if (!mountedRef.current || envelope.requestId !== installReqIdRef.current) return;

        const frame = envelope.frame;
        if (frame) {
          setInstallStage(frame.stage);
          if (frame.progressPercent > 0) {
            setInstallProgress(Math.min(100, frame.progressPercent));
          }
          if (frame.message) {
            setInstallMessage(frame.message);
          }

          if (frame.errorCode === 'UNVERIFIED_REQUIRED') {
            setInstalling(false);
            setUnverifiedReason(
              frame.message || t('components.acpProvider.unverifiedDefaultReason'),
            );
            setUnverifiedDialogOpen(true);
          } else if (frame.stage === 'HARNESS_INSTALL_STAGE_READY') {
            setInstallProgress(100);
            setInstalling(false);
            pushToast(t('components.acpProvider.toastInstallReady', { name: harness.displayName }));
            void useConnectionStore
              .getState()
              .refreshHarnesses(true, targetNodeId ?? undefined)
              .catch(() => {});
            onMutated();
          } else if (frame.stage === 'HARNESS_INSTALL_STAGE_FAILED') {
            setInstalling(false);
            setInstallError(frame.message || t('components.acpProvider.installFailedFallback'));
          }
        }

        if (envelope.done) {
          setInstalling(false);
          if (envelope.error && envelope.errorCode !== 'CANCELLED') {
            if (
              envelope.errorCode === 'UNVERIFIED_REQUIRED' ||
              envelope.error.includes('UNVERIFIED_REQUIRED')
            ) {
              setUnverifiedReason(envelope.error);
              setUnverifiedDialogOpen(true);
            } else {
              setInstallError(
                presentError(
                  envelope.error,
                  t('components.acpProvider.installFailedContext'),
                  envelope.errorCode,
                ).message,
              );
            }
          }
          if (installUnsubRef.current) {
            installUnsubRef.current();
            installUnsubRef.current = null;
          }
          installReqIdRef.current = null;
        }
      });

      installUnsubRef.current = unsub;

      try {
        await client.installHarnessStreamStart(
          {
            providerId: harness.id,
            forceReinstall: hasUpgrade,
            allowUnverified,
          },
          reqId,
        );
      } catch (err) {
        if (!mountedRef.current) return;
        stopInstallStream();
        setInstallError(err instanceof Error ? err.message : String(err));
      }
    },
    [harness.displayName, harness.id, hasUpgrade, onMutated, pushToast, stopInstallStream, t],
  );

  const handleUninstall = React.useCallback(async () => {
    if (uninstalling) return;
    setUninstalling(true);
    setInstallError(null);
    try {
      const res = await getSettingsScopedClient().uninstallHarness({ providerId: harness.id });
      if (!mountedRef.current) return;
      if (res.uninstalled) {
        pushToast(t('components.acpProvider.toastUninstalled', { name: harness.displayName }));
        onMutated();
      } else {
        setInstallError(res.message || t('components.acpProvider.uninstallFailedFallback'));
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setInstallError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mountedRef.current) setUninstalling(false);
    }
  }, [harness.displayName, harness.id, onMutated, pushToast, t, uninstalling]);

  const handleLogout = React.useCallback(async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    setInstallError(null);
    try {
      const res = await getSettingsScopedClient().logoutHarness({ providerId: harness.id });
      if (!mountedRef.current) return;
      if (res.loggedOut) {
        pushToast(t('components.acpProvider.toastLoggedOut', { name: harness.displayName }));
        onMutated();
      } else {
        setInstallError(res.message || t('components.acpProvider.logoutFailedFallback'));
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setInstallError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mountedRef.current) setLoggingOut(false);
    }
  }, [harness.displayName, harness.id, loggingOut, onMutated, pushToast, t]);

  const handleSaveBinaryPath = React.useCallback(async () => {
    if (savingConfig) return;
    setSavingConfig(true);
    setInstallError(null);
    try {
      await getSettingsScopedClient().updateHarnessConfig({
        kind: (harness.kind || 'HARNESS_KIND_ACP') as HarnessKind,
        providerId: harness.id,
        binaryPath: binaryPathDraft.trim(),
      });
      if (!mountedRef.current) return;
      pushToast(t('components.acpProvider.toastBinaryPathUpdated', { name: harness.displayName }));
      onMutated();
    } catch (err) {
      if (!mountedRef.current) return;
      setInstallError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mountedRef.current) setSavingConfig(false);
    }
  }, [binaryPathDraft, harness.displayName, harness.id, harness.kind, onMutated, pushToast, savingConfig, t]);

  const handleToggleOnDemand = React.useCallback(
    async (checked: boolean) => {
      if (savingConfig) return;
      setSavingConfig(true);
      setInstallError(null);
      try {
        const nextOptions: Record<string, string> = {
          ...(configEntry?.options ?? {}),
          launch_mode: checked ? normalizedRunner || (harness.onDemandRunner || '').trim() : '',
        };
        delete nextOptions.allow_on_demand;
        await getSettingsScopedClient().updateHarnessConfig({
          kind: (harness.kind || 'HARNESS_KIND_ACP') as HarnessKind,
          providerId: harness.id,
          options: nextOptions,
        });
        if (!mountedRef.current) return;
        pushToast(
          checked
            ? t('components.acpProvider.toastOnDemandEnabled', {
                name: harness.displayName,
                runner: harness.onDemandRunner || 'npx/uvx',
              })
            : t('components.acpProvider.toastOnDemandDisabled', { name: harness.displayName }),
        );
        onMutated();
      } catch (err) {
        if (!mountedRef.current) return;
        setInstallError(err instanceof Error ? err.message : String(err));
      } finally {
        if (mountedRef.current) setSavingConfig(false);
      }
    },
    [
      configEntry?.options,
      harness.displayName,
      harness.id,
      harness.kind,
      harness.onDemandRunner,
      normalizedRunner,
      onMutated,
      pushToast,
      savingConfig,
      t,
    ],
  );

  const handlePreferSourceChange = React.useCallback(
    async (nextSource: 'system' | 'managed') => {
      if (savingConfig || nextSource === preferSource) return;
      setSavingConfig(true);
      setInstallError(null);
      try {
        await getSettingsScopedClient().updateHarnessConfig({
          kind: (harness.kind || 'HARNESS_KIND_ACP') as HarnessKind,
          providerId: harness.id,
          options: {
            ...(configEntry?.options ?? {}),
            prefer_source: nextSource,
          },
        });
        if (!mountedRef.current) return;
        pushToast(
          nextSource === 'managed'
            ? t('components.acpProvider.toastPreferManaged', { name: harness.displayName })
            : t('components.acpProvider.toastPreferSystem', { name: harness.displayName }),
        );
        onMutated();
      } catch (err) {
        if (!mountedRef.current) return;
        setInstallError(err instanceof Error ? err.message : String(err));
      } finally {
        if (mountedRef.current) setSavingConfig(false);
      }
    },
    [
      configEntry?.options,
      harness.displayName,
      harness.id,
      harness.kind,
      onMutated,
      preferSource,
      pushToast,
      savingConfig,
      t,
    ],
  );

  const handleToggleEnabled = React.useCallback(
    async (checked: boolean) => {
      if (savingConfig) return;
      setSavingConfig(true);
      setInstallError(null);
      try {
        await getSettingsScopedClient().updateHarnessConfig({
          kind: (harness.kind || 'HARNESS_KIND_ACP') as HarnessKind,
          providerId: harness.id,
          enabled: checked,
        });
        if (!mountedRef.current) return;
        pushToast(
          checked
            ? t('components.acpProvider.toastEnabled', { name: harness.displayName })
            : t('components.acpProvider.toastDisabled', { name: harness.displayName }),
        );
        onMutated();
      } catch (err) {
        if (!mountedRef.current) return;
        setInstallError(err instanceof Error ? err.message : String(err));
      } finally {
        if (mountedRef.current) setSavingConfig(false);
      }
    },
    [harness.displayName, harness.id, harness.kind, onMutated, pushToast, savingConfig, t],
  );

  const handleDeleteCustom = React.useCallback(async () => {
    if (deletingCustom) return;
    setDeletingCustom(true);
    setInstallError(null);
    try {
      await getSettingsScopedClient().deleteCustomAcpProvider({ providerId: harness.id });
      if (!mountedRef.current) return;
      pushToast(t('components.acpProvider.toastCustomDeleted', { name: harness.displayName }));
      onMutated();
    } catch (err) {
      if (!mountedRef.current) return;
      setInstallError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mountedRef.current) setDeletingCustom(false);
    }
  }, [deletingCustom, harness.displayName, harness.id, onMutated, pushToast, t]);

  const isSystemOnly = Boolean(harness.hasSystemBinary && !hasManagedCopy);
  const isDualSource = Boolean(harness.hasSystemBinary && hasManagedCopy);
  const accountCount = Math.max(
    harness.accounts?.length ?? 0,
    configEntry?.accountCount ?? 0,
  );
  const defaultAccountLabel = React.useMemo(() => {
    const accounts = harness.accounts ?? [];
    if (accounts.length < 2) return '';
    const defId = (harness.defaultAccountId || configEntry?.defaultAccountId || 'default').toLowerCase();
    const matched = accounts.find((a) => (a.accountId || 'default').toLowerCase() === defId) ?? accounts[0];
    return matched?.label || '';
  }, [configEntry?.defaultAccountId, harness.accounts, harness.defaultAccountId]);

  // 二级钻取模式：一级列表仅作纯粹信息展示，点击整行或「详情设置」进入独立引擎设置页（design/0068）。
  if (onOpenDetail) {
    return (
      <div
        data-slot="acp-provider-card"
        data-provider-id={harness.id}
        role="button"
        tabIndex={0}
        onClick={() => onOpenDetail(harness)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpenDetail(harness);
          }
        }}
        className="group flex flex-col justify-center rounded-xl border border-border/60 bg-card/85 px-3.5 py-3 tx-fast hover:border-border hover:bg-card cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/50"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <HarnessBrandIcon
              kind={String(harness.kind)}
              providerId={harness.id}
              iconKey={harness.iconKey}
              size={22}
              framed
              className="shrink-0"
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-[13.5px] font-medium text-foreground">
                  {harness.displayName || harness.id}
                </span>
                {!isEnabled ? (
                  <span className="rounded-md border border-border bg-muted/60 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                    {t('components.acpProvider.sourceDisabled')}
                  </span>
                ) : null}
                {isDualSource ? (
                  <span
                    data-slot="acp-provider-migrate-badge"
                    className="rounded-md border border-amber/35 bg-amber/10 px-1.5 py-0.5 text-[10.5px] font-medium text-amber"
                  >
                    {t('components.acpProvider.migrateToLocalBadge')}
                  </span>
                ) : null}
                {!isSystemOnly && hasUpgrade ? (
                  <span
                    data-slot="acp-provider-upgrade-badge"
                    className="inline-flex items-center gap-1 rounded-md border border-amber/35 bg-amber/10 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-amber"
                  >
                    <ArrowUpCircle className="size-3" strokeWidth={1.75} />
                    <span>{t('components.acpProvider.upgradeBadge', { version: latestVersion })}</span>
                  </span>
                ) : null}
                {unmatchedModelCount > 0 ? (
                  <span
                    data-slot="acp-provider-unmatched-models-badge"
                    className="rounded-md border border-amber/35 bg-amber/10 px-1.5 py-0.5 text-[10.5px] font-medium text-amber"
                  >
                    {t('components.acpProvider.unmatchedModelsBadge', { count: unmatchedModelCount })}
                  </span>
                ) : null}
              </div>

              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] text-muted-foreground">
                {displayVersion ? (
                  <>
                    <span className="font-mono text-[11px] text-muted-foreground/90 tabular">
                      {displayVersion}
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                ) : null}
                <span
                  data-slot="acp-provider-source-badge"
                  className={cn(
                    sourceBadge.tone === 'primary'
                      ? 'text-muted-foreground'
                      : sourceBadge.tone === 'amber'
                        ? 'text-amber'
                        : 'text-muted-foreground/75',
                  )}
                >
                  {sourceBadge.label}
                </span>

                {isInstalled &&
                !isPiEngine &&
                !isExternalEnvAuth &&
                harness.authState === 'HARNESS_AUTH_STATE_AUTHENTICATED' ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      data-slot="acp-provider-auth-badge"
                      className="inline-flex items-center gap-1 text-emphasis"
                    >
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
                      {t('components.acpProvider.authLoggedIn')}
                    </span>
                  </>
                ) : isInstalled &&
                  !isPiEngine &&
                  !isExternalEnvAuth &&
                  harness.authState === 'HARNESS_AUTH_STATE_REQUIRED' ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      data-slot="acp-provider-auth-badge"
                      className="inline-flex items-center gap-1 text-amber"
                    >
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-amber" />
                      {t('components.acpProvider.authPending')}
                    </span>
                  </>
                ) : null}

                {accountCount >= 2 ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span data-slot="acp-provider-account-count" className="text-foreground/80">
                      {defaultAccountLabel
                        ? t('components.acpProvider.accountCountWithDefault', {
                            count: accountCount,
                            label: defaultAccountLabel,
                          })
                        : t('components.acpProvider.accountCount', { count: accountCount })}
                    </span>
                  </>
                ) : null}
              </div>
            </div>
          </div>

          <div
            className="flex shrink-0 items-center gap-1.5"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {harness.isCustom && customMeta && onEditCustom ? (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={t('components.acpProvider.editAria', { name: harness.displayName })}
                onClick={() => onEditCustom(customMeta)}
              >
                <Pencil className="size-3.5" strokeWidth={1.75} />
              </Button>
            ) : null}
            {harness.isCustom ? (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                disabled={deletingCustom}
                aria-label={t('components.acpProvider.deleteAria', { name: harness.displayName })}
                onClick={() => void handleDeleteCustom()}
              >
                <Trash2 className="size-3.5 text-destructive" strokeWidth={1.75} />
              </Button>
            ) : null}
            <button
              type="button"
              data-slot="acp-provider-detail-btn"
              onClick={() => onOpenDetail(harness)}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-muted-foreground tx-fast group-hover:text-foreground hover:bg-accent cursor-pointer"
            >
              <span>{t('components.acpProvider.detailSettingsButton')}</span>
              <ChevronRight className="size-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div
        data-slot="acp-provider-card"
        data-provider-id={harness.id}
        className={cn(
          'flex flex-col justify-center rounded-xl border border-border/60 bg-card/85 px-3.5 py-3 tx-fast hover:border-border hover:bg-card',
          advancedOpen && 'lg:col-span-2',
        )}
      >
        {/* Kettu 式紧凑主行：左（品牌图标 + 名称 + 单行版本/来源摘要） / 右（更新胶囊 + 紧凑动作 + > 下钻箭头） */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <HarnessBrandIcon
              kind={String(harness.kind)}
              providerId={harness.id}
              iconKey={harness.iconKey}
              size={22}
              framed
              className="shrink-0"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[13.5px] font-medium text-foreground">
                  {harness.displayName || harness.id}
                </span>
                {harness.homepageUrl ? (
                  <button
                    type="button"
                    title={t('components.acpProvider.openWebsiteTitle')}
                    aria-label={t('components.acpProvider.openWebsiteAria', {
                      name: harness.displayName,
                    })}
                    onClick={() => openExternalBrowserUrl(harness.homepageUrl)}
                    className="inline-flex shrink-0 items-center text-muted-foreground/65 tx-fast hover:text-foreground cursor-pointer"
                  >
                    <ExternalLink className="size-3" strokeWidth={1.75} />
                  </button>
                ) : null}
                {unmatchedModelCount > 0 ? (
                  <span
                    data-slot="acp-provider-unmatched-models-badge"
                    className="rounded-md border border-amber/35 bg-amber/10 px-1.5 py-0.5 text-[10.5px] font-medium text-amber"
                  >
                    {t('components.acpProvider.unmatchedModelsBadge', { count: unmatchedModelCount })}
                  </span>
                ) : null}
              </div>

              {/* 单行精简版本 / 来源 / 认证摘要 */}
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] text-muted-foreground">
                {displayVersion ? (
                  <span className="font-mono text-[11px] text-muted-foreground/90 tabular">
                    {displayVersion}
                  </span>
                ) : null}
                {displayVersion ? <span aria-hidden="true">·</span> : null}
                <span
                  data-slot="acp-provider-source-badge"
                  className={cn(
                    sourceBadge.tone === 'primary'
                      ? 'text-muted-foreground'
                      : sourceBadge.tone === 'amber'
                        ? 'text-amber'
                        : 'text-muted-foreground/75',
                  )}
                >
                  {sourceBadge.label}
                </span>

                {isInstalled &&
                !isPiEngine &&
                !isExternalEnvAuth &&
                harness.authState === 'HARNESS_AUTH_STATE_AUTHENTICATED' ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      data-slot="acp-provider-auth-badge"
                      className="inline-flex items-center gap-1 text-emphasis"
                    >
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
                      {t('components.acpProvider.authLoggedIn')}
                    </span>
                  </>
                ) : isInstalled &&
                  !isPiEngine &&
                  !isExternalEnvAuth &&
                  harness.authState === 'HARNESS_AUTH_STATE_REQUIRED' ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      data-slot="acp-provider-auth-badge"
                      className="inline-flex items-center gap-1 text-amber"
                    >
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-amber" />
                      {t('components.acpProvider.authRequired')}
                    </span>
                  </>
                ) : null}
              </div>
            </div>
          </div>

          {/* 右侧精简状态胶囊 + 动作按钮 + 下钻箭头 */}
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
            {hasUpgrade ? (
              <span
                data-slot="acp-provider-upgrade-badge"
                className="inline-flex items-center gap-1 rounded-md border border-amber/35 bg-amber/10 px-2 py-0.5 font-mono text-[10.5px] font-medium text-amber"
              >
                <ArrowUpCircle className="size-3" strokeWidth={1.75} />
                <span>{t('components.acpProvider.upgradeBadge', { version: latestVersion })}</span>
              </span>
            ) : null}

            {harness.supportsManagedInstall &&
            !isSystemOnly &&
            (!hasManagedCopy || hasUpgrade) ? (
              <Button
                type="button"
                size="sm"
                variant={hasUpgrade ? 'default' : 'outline'}
                disabled={installing}
                data-slot="acp-provider-install-btn"
                className="h-7 px-2.5 text-[12px]"
                onClick={() => void startInstall(false)}
              >
                {installing ? (
                  <Loader2 className="size-3 spin-slow" strokeWidth={1.75} />
                ) : (
                  <Download className="size-3" strokeWidth={1.75} />
                )}
                <span>
                  {hasUpgrade
                    ? t('components.acpProvider.upgradeButton')
                    : isInstalled
                      ? t('components.acpProvider.installManagedButton')
                      : t('components.acpProvider.installButton')}
                </span>
              </Button>
            ) : null}

            {isInstalled && canUseUnifiedAuth ? (
              <Button
                type="button"
                size="sm"
                variant={
                  harness.authState === 'HARNESS_AUTH_STATE_REQUIRED' ? 'default' : 'outline'
                }
                disabled={installing}
                data-slot="acp-provider-auth-btn"
                className="h-7 px-2.5 text-[12px]"
                onClick={() => onOpenAuth(harness)}
              >
                <KeyRound className="size-3" strokeWidth={1.75} />
                <span>
                  {harness.authState === 'HARNESS_AUTH_STATE_AUTHENTICATED'
                    ? t('components.acpProvider.reloginButton')
                    : t('components.acpProvider.loginButton')}
                </span>
              </Button>
            ) : null}

            {isInstalled &&
            canUseUnifiedAuth &&
            harness.supportsLogout &&
            harness.authState === 'HARNESS_AUTH_STATE_AUTHENTICATED' ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={loggingOut}
                data-slot="acp-provider-logout-btn"
                className="h-7 px-2 text-[12px]"
                onClick={() => void handleLogout()}
              >
                <LogOut className="size-3" strokeWidth={1.75} />
                <span>
                  {loggingOut
                    ? t('components.acpProvider.loggingOutButton')
                    : t('components.acpProvider.logoutButton')}
                </span>
              </Button>
            ) : null}

            {isManagedInstalled ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={uninstalling || installing}
                data-slot="acp-provider-uninstall-btn"
                className="h-7 px-2 text-[11.5px] text-muted-foreground"
                onClick={() => void handleUninstall()}
              >
                <Trash2 className="size-3 text-muted-foreground" strokeWidth={1.75} />
                <span>
                  {uninstalling
                    ? t('components.acpProvider.uninstallingButton')
                    : t('components.acpProvider.uninstallManagedButton')}
                </span>
              </Button>
            ) : null}

            {harness.isCustom && customMeta && onEditCustom ? (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={t('components.acpProvider.editAria', { name: harness.displayName })}
                onClick={() => onEditCustom(customMeta)}
              >
                <Pencil className="size-3.5" strokeWidth={1.75} />
              </Button>
            ) : null}

            {harness.isCustom ? (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                disabled={deletingCustom}
                aria-label={t('components.acpProvider.deleteAria', { name: harness.displayName })}
                onClick={() => void handleDeleteCustom()}
              >
                <Trash2 className="size-3.5 text-destructive" strokeWidth={1.75} />
              </Button>
            ) : null}

            <button
              type="button"
              aria-expanded={advancedOpen}
              aria-label={t('components.acpProvider.expandAdvancedAria', {
                name: harness.displayName,
              })}
              data-slot="acp-provider-advanced-toggle"
              onClick={() => setAdvancedOpen((prev) => !prev)}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground/75 tx-fast hover:bg-accent hover:text-foreground cursor-pointer"
            >
              <ChevronRight
                className={cn(
                  'size-3.5 transition-transform duration-150',
                  advancedOpen && 'rotate-90',
                )}
                strokeWidth={1.75}
              />
            </button>
          </div>
        </div>

        {/* 自定义助手脱敏环境变量键名展示 */}
        {harness.isCustom && customMeta ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-border/40 pt-2 text-[11px] text-muted-foreground">
            <span className="truncate font-mono">{customMeta.command}</span>
            {customMeta.envKeys.length > 0 ? (
              <span className="inline-flex flex-wrap items-center gap-1">
                {customMeta.envKeys.map((k) => (
                  <span
                    key={k}
                    data-slot="custom-provider-env-key"
                    className="rounded bg-muted/80 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                  >
                    {k}
                  </span>
                ))}
              </span>
            ) : null}
          </div>
        ) : null}

        {/* 本机系统版与幽篁托管版共存时的优先来源切换 */}
        {canSwitchSource ? (
          <div
            data-slot="acp-provider-source-switch"
            className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/80 bg-muted/30 px-2.5 py-1.5"
          >
            <span className="text-[11.5px] text-muted-foreground">
              {t('components.acpProvider.dualSourcePrompt', { version: harness.managedVersion })}
            </span>
            <SegmentedControl
              role="radiogroup"
              tone="primary"
              size="xs"
              ariaLabel={t('components.acpProvider.preferSourceAria', {
                name: harness.displayName,
              })}
              value={preferSource}
              disabled={savingConfig}
              onChange={(next) => void handlePreferSourceChange(next)}
              options={[
                {
                  value: 'system',
                  label: t('components.acpProvider.preferSystemOption'),
                  dataSlot: 'acp-provider-prefer-system',
                },
                {
                  value: 'managed',
                  label: t('components.acpProvider.preferManagedOption'),
                  dataSlot: 'acp-provider-prefer-managed',
                },
              ]}
            />
          </div>
        ) : null}

        {/* 流式托管安装进度条 */}
        {installing ? (
          <div
            data-slot="acp-provider-install-progress"
            className="mt-3 space-y-1.5 rounded-md border border-emphasis/25 bg-emphasis/5 p-2.5"
          >
            <div className="flex items-center justify-between gap-2 text-[11.5px]">
              <span className="truncate font-medium text-foreground">
                {installMessage || formatInstallStageLabel(installStage, t)}
              </span>
              <div className="flex shrink-0 items-center gap-2">
                <span className="font-mono text-[11px] text-emphasis tabular">
                  {installProgress}%
                </span>
                <button
                  type="button"
                  aria-label={t('components.acpProvider.cancelInstallAria')}
                  onClick={stopInstallStream}
                  className="inline-flex items-center text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="size-3.5" strokeWidth={1.75} />
                </button>
              </div>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                style={{ width: `${Math.max(4, installProgress)}%` }}
                className="h-full rounded-full bg-primary transition-[width] duration-200 ease-out"
              />
            </div>
          </div>
        ) : null}

        {/* 错误提示 */}
        {installError ? (
          <div
            role="alert"
            data-slot="acp-provider-error"
            className="mt-2.5 flex items-start justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/8 px-2.5 py-2 text-[11.5px] text-destructive"
          >
            <span className="min-w-0 flex-1 break-words">{presentError(installError).message}</span>
            <button
              type="button"
              aria-label={t('components.acpProvider.dismissErrorAria')}
              onClick={() => setInstallError(null)}
              className="shrink-0 hover:opacity-80 cursor-pointer"
            >
              <X className="size-3.5" strokeWidth={1.75} />
            </button>
          </div>
        ) : null}

        {/* 可展开的高级配置区：自定义程序路径、按需拉起显式开关、启停与手动安装提示 */}
        {advancedOpen ? (
          <div
            data-slot="acp-provider-advanced-panel"
            className="mt-3 space-y-3 border-t border-border/70 pt-3"
          >
            {/* 自定义可执行文件路径 */}
            {!harness.isCustom ? (
              <div className="space-y-1.5">
                <div className="text-[11.5px] font-medium text-foreground">
                  {t('components.acpProvider.customBinaryLabel')}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={binaryPathDraft}
                    onChange={(e) => setBinaryPathDraft(e.target.value)}
                    placeholder={
                      harness.resolvedBinary || t('components.acpProvider.customBinaryPlaceholder')
                    }
                    className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={savingConfig}
                    onClick={() => void handleSaveBinaryPath()}
                  >
                    {t('components.acpProvider.savePathButton')}
                  </Button>
                </div>
              </div>
            ) : null}

            {/* 显式按需拉起开关（npx / uvx，默认关闭） */}
            {harness.supportsOnDemandLaunch && harness.onDemandRunner ? (
              <label className="flex items-center justify-between gap-3 rounded-lg border border-border/75 bg-muted/30 px-3 py-2.5 cursor-pointer">
                <div>
                  <div className="text-[12.5px] font-medium text-foreground">
                    {t('components.acpProvider.onDemandTitle', { runner: harness.onDemandRunner })}
                  </div>
                  <div className="text-[11.5px] text-muted-foreground">
                    {t('components.acpProvider.onDemandDesc', { runner: harness.onDemandRunner })}
                  </div>
                </div>
                <SettingsCheckbox
                  variant="switch"
                  data-slot="acp-provider-ondemand-toggle"
                  checked={onDemandEnabled}
                  disabled={savingConfig}
                  onChange={(e) => void handleToggleOnDemand(e.target.checked)}
                />
              </label>
            ) : null}

            {/* 启用 / 停用开关 */}
            <label className="flex items-center justify-between gap-3 rounded-lg border border-border/75 bg-muted/30 px-3 py-2.5 cursor-pointer">
              <div>
                <div className="text-[12.5px] font-medium text-foreground">
                  {t('components.acpProvider.enableInPickerTitle')}
                </div>
                <div className="text-[11.5px] text-muted-foreground">
                  {t('components.acpProvider.enableInPickerDesc')}
                </div>
              </div>
              <SettingsCheckbox
                variant="switch"
                checked={isEnabled}
                disabled={savingConfig}
                onChange={(e) => void handleToggleEnabled(e.target.checked)}
              />
            </label>

            {/* 手动安装命令提示 */}
            {harness.installHint ? (
              <div className="space-y-1">
                <div className="text-[11px] text-muted-foreground">
                  {t('components.acpProvider.manualInstallHint')}
                </div>
                <code className="block rounded-md border border-border/70 bg-muted/40 px-2.5 py-1.5 font-mono text-[11px] text-foreground select-text">
                  {harness.installHint}
                </code>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* UNVERIFIED_REQUIRED 二次确认对话框 */}
      <Dialog open={unverifiedDialogOpen} onOpenChange={setUnverifiedDialogOpen}>
        <DialogContent data-slot="acp-unverified-confirm-dialog" className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="size-4 text-amber" strokeWidth={2} />
              <span>{t('components.acpProvider.unverifiedDialogTitle')}</span>
            </DialogTitle>
            <DialogDescription>
              {(unverifiedReason && !presentError(unverifiedReason).detail && unverifiedReason) ||
                t('components.acpProvider.unverifiedDialogDesc', { name: harness.displayName })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setUnverifiedDialogOpen(false)}
            >
              {t('components.acpProvider.cancel')}
            </Button>
            <Button
              type="button"
              size="sm"
              data-slot="acp-unverified-confirm-btn"
              onClick={() => {
                setUnverifiedDialogOpen(false);
                void startInstall(true);
              }}
            >
              {t('components.acpProvider.unverifiedConfirmButton')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
AcpProviderCard.displayName = 'AcpProviderCard';
