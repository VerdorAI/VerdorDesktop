/**
 * `[Renderer]` 智能体引擎二级详情设置视图（`design/0068`）。
 *
 * @remarks
 * 1:1 复刻幽篁原生设置页开纸视觉与组件原语（{@link SettingsGroupCard}、{@link SettingsRow}、
 * {@link SettingsSectionDivider}、{@link SettingsSelect}、{@link SettingsCheckbox}、{@link SegmentedControl}）：
 * - 本机优先零托管噪音：`hasSystemBinary && !managedVersion` 时完全隐藏托管版 UI；
 * - 双态一键迁移：`hasSystemBinary && managedVersion` 时展示温和迁移横幅并支持保留配置卸载托管副本；
 * - 多账号管理：独立账号列表、脱敏身份、单账号独立配额进度条、错峰刷新与登录/默认/重命名/退出/删除；
 * - 引擎专属设置：严格遵循用户要求——不设任何引擎级默认模型配置（模型选择统一遵循桌面端本地记忆）。
 */

import * as React from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpCircle,
  Check,
  ChevronDown,
  Download,
  ExternalLink,
  KeyRound,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Shuffle,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  accountScopeKey,
  DEFAULT_HARNESS_ACCOUNT_ID,
  normalizeAccountId,
  type CustomAcpProviderSummary__Output,
  type HarnessAccountSummary__Output,
  type HarnessCatalogVersionEntry__Output,
  type HarnessConfigSummary__Output,
  type HarnessInfo__Output,
  type HarnessInstallStage__Output,
  type HarnessIsolationMode,
  type ProviderQuotaSnapshotDto,
} from '@shared/types/index';
import { AsyncActionButton } from '@/components/common';
import { HarnessBrandIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { openExternalBrowserUrl } from '@/features/approval/AuthGuideCard';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { useUsageStore } from '@/stores/usage.store';
import {
  getEffectiveSettingsTargetNodeId,
  getSettingsScopedClient,
  useSettingsTargetNodeId,
} from '../settingsTargetNode';
import {
  AddEngineAccountDialog,
  DeleteEngineAccountDialog,
  EditEngineAccountDialog,
  MigrateManagedDialog,
} from './EngineAccountModals';
import {
  EngineThirdPartyModelsSection,
  supportsEngineThirdPartyModels,
} from './EngineThirdPartyModelsSection';
import { PiModelsContextSection } from './PiModelsContextSection';
import {
  SettingsCheckbox,
  SettingsGroupCard,
  SettingsRow,
  SettingsSectionDivider,
} from './SettingRow';
import { SettingsSelect } from './SettingsSelect';
import { isExternalEnvAuthHarness, supportsUnifiedAcpAuth } from './AcpProviderCard';
import { formatInstallStageLabel } from './modelProviderUtils';

// ==============================
// 导出属性契约与纯辅助函数
// ==============================

/** {@link EngineDetailView} 组件输入属性。 */
export interface EngineDetailViewProps {
  readonly harness: HarnessInfo__Output;
  readonly configEntry: HarnessConfigSummary__Output | null;
  readonly customMeta?: CustomAcpProviderSummary__Output | null;
  readonly catalogUpdate?: HarnessCatalogVersionEntry__Output | null;
  /** 可选：来自底栏或外部深链定位的目标模型 ID（`design/0069`）。 */
  readonly focusModelId?: string | null;
  readonly onBack: () => void;
  readonly onOpenAuth: (
    harness: HarnessInfo__Output,
    account?: { readonly accountId: string; readonly label: string },
  ) => void;
  readonly onEditCustom?: (meta: CustomAcpProviderSummary__Output) => void;
  readonly onMutated: () => void;
}

function resolveTightestRemainingPercent(snapshot?: ProviderQuotaSnapshotDto | null): number | null {
  if (!snapshot || snapshot.windows.length === 0) return null;
  let maxUsed = -1;
  for (const w of snapshot.windows) {
    if (Number.isFinite(w.usedPercent) && w.usedPercent > maxUsed) {
      maxUsed = w.usedPercent;
    }
  }
  if (maxUsed < 0) return null;
  return Math.max(0, Math.min(100, Math.round(100 - maxUsed)));
}

function resolveIsolationMode(entry: HarnessConfigSummary__Output | null): HarnessIsolationMode {
  if (entry?.isolationMode === 'HARNESS_ISOLATION_MODE_PASSTHROUGH') {
    return 'passthrough';
  }
  return 'verdor_managed';
}

function supportsMultiAccountEngine(harness: HarnessInfo__Output): boolean {
  const pid = harness.id.trim().toLowerCase();
  // Pi 直接读取本机配置与模型列表，不设计登录与多账号隔离。
  if (pid === 'pi' || harness.kind === 'HARNESS_KIND_PI') {
    return false;
  }
  if (harness.multiAccountSupport === 'HARNESS_MULTI_ACCOUNT_SUPPORT_NATIVE_ISOLATED_DIR') {
    return true;
  }
  // 严格尊重后端明确返回的 UNSUPPORTED / ENV_OVERRIDE，
  // 仅在旧版 Daemon 未填枚举（UNSPECIFIED / 缺失）时回退默认多账号引擎集合。
  if (
    harness.multiAccountSupport &&
    harness.multiAccountSupport !== 'HARNESS_MULTI_ACCOUNT_SUPPORT_UNSPECIFIED'
  ) {
    return false;
  }
  return pid === 'antigravity' || pid === 'codex' || pid === 'claude-code';
}

// ==============================
// 导出智能体引擎二级详情页组件
// ==============================

/**
 * `[Renderer]` 单个智能体引擎的完整二级配置视图。
 */
export const EngineDetailView: React.FC<EngineDetailViewProps> = ({
  harness,
  configEntry,
  customMeta,
  catalogUpdate,
  focusModelId = null,
  onBack,
  onOpenAuth,
  onEditCustom,
  onMutated,
}) => {
  const { t } = useAppTranslation('settings');
  const pushToast = useUiStore((s) => s.pushToast);

  const antigravityModeOptions = React.useMemo(
    () => [
      { value: '', label: t('components.engineDetail.options.followSessionDefault') },
      { value: 'chat', label: t('components.engineDetail.options.antigravityModeChat') },
      { value: 'agent', label: t('components.engineDetail.options.antigravityModeAgent') },
      { value: 'plan', label: t('components.engineDetail.options.antigravityModePlan') },
    ],
    [t],
  );
  const antigravityProtocolOptions = React.useMemo(
    () => [
      { value: '', label: t('components.engineDetail.options.antigravityProtocolStandard') },
      { value: 'stream-json', label: t('components.engineDetail.options.antigravityProtocolCompat') },
    ],
    [t],
  );
  const codexThoughtOptions = React.useMemo(
    () => [
      { value: '', label: t('components.engineDetail.options.followSessionDefault') },
      { value: 'low', label: t('components.engineDetail.options.thoughtLow') },
      { value: 'medium', label: t('components.engineDetail.options.thoughtMedium') },
      { value: 'high', label: t('components.engineDetail.options.thoughtHigh') },
      { value: 'xhigh', label: t('components.engineDetail.options.thoughtXhigh') },
    ],
    [t],
  );
  const claudePermissionOptions = React.useMemo(
    () => [
      { value: '', label: t('components.engineDetail.options.claudePermDefault') },
      { value: 'plan', label: t('components.engineDetail.options.claudePermPlan') },
      { value: 'acceptEdits', label: t('components.engineDetail.options.claudePermAcceptEdits') },
      { value: 'bypassPermissions', label: t('components.engineDetail.options.claudePermBypass') },
    ],
    [t],
  );
  const claudeThoughtOptions = React.useMemo(
    () => [
      { value: '', label: t('components.engineDetail.options.followSessionDefault') },
      { value: 'low', label: t('components.engineDetail.options.thoughtLow') },
      { value: 'medium', label: t('components.engineDetail.options.thoughtMedium') },
      { value: 'high', label: t('components.engineDetail.options.thoughtHigh') },
      { value: 'max', label: t('components.engineDetail.options.thoughtMax') },
    ],
    [t],
  );
  const piApprovalOptions = React.useMemo(
    () => [
      { value: '', label: t('components.engineDetail.options.piApprovalDefault') },
      { value: 'ask', label: t('components.engineDetail.options.piApprovalAsk') },
      { value: 'always', label: t('components.engineDetail.options.piApprovalAlways') },
      { value: 'never', label: t('components.engineDetail.options.piApprovalNever') },
    ],
    [t],
  );
  const settingsTargetNodeId = useSettingsTargetNodeId();
  const harnessesProbing = useConnectionStore((s) => s.harnessesProbing);
  const refreshHarnesses = useConnectionStore((s) => s.refreshHarnesses);

  const snapshotsByProvider = useUsageStore((s) => s.snapshotsByProvider);
  const refreshingIds = useUsageStore((s) => s.refreshingIds);
  const refreshQuota = useUsageStore((s) => s.refreshQuota);

  const providerId = harness.id.trim().toLowerCase();
  const isMultiAccount = supportsMultiAccountEngine(harness);
  const hasSystemBinary = Boolean(harness.hasSystemBinary);
  const hasManagedCopy = Boolean(harness.managedVersion);
  const isSystemOnly = hasSystemBinary && !hasManagedCopy;
  const isDualSource = hasSystemBinary && hasManagedCopy;
  const isManagedOnly = !hasSystemBinary && hasManagedCopy;

  const isEnabled = configEntry
    ? configEntry.enabled
    : harness.installState !== 'HARNESS_INSTALL_STATE_DISABLED';
  const isolationMode = resolveIsolationMode(configEntry);
  const currentOptions = React.useMemo(
    () => configEntry?.options ?? {},
    [configEntry?.options],
  );

  // 多账号列表状态（默认先用 HarnessInfo 内联摘要水合，进入详情页后自动拉取最新实时状态）
  const [liveAccounts, setLiveAccounts] = React.useState<readonly HarnessAccountSummary__Output[]>(
    () => harness.accounts ?? [],
  );
  const [liveDefaultAccountId, setLiveDefaultAccountId] = React.useState<string>(
    () => normalizeAccountId(harness.defaultAccountId || configEntry?.defaultAccountId),
  );
  const [accountsLoading, setAccountsLoading] = React.useState(false);

  // 弹窗状态
  const [addAccountOpen, setAddAccountOpen] = React.useState(false);
  const [editingAccount, setEditingAccount] = React.useState<HarnessAccountSummary__Output | null>(null);
  const [deletingAccount, setDeletingAccount] = React.useState<HarnessAccountSummary__Output | null>(null);
  const [migrateDialogOpen, setMigrateDialogOpen] = React.useState(false);
  const [unverifiedDialogOpen, setUnverifiedDialogOpen] = React.useState(false);
  const [unverifiedReason, setUnverifiedReason] = React.useState('');

  // 本地草稿与提交状态
  const [savingConfig, setSavingConfig] = React.useState(false);
  const [accountBusyId, setAccountBusyId] = React.useState<string | null>(null);
  const [binaryPathDraft, setBinaryPathDraft] = React.useState(configEntry?.binaryPath ?? '');
  const [textDrafts, setTextDrafts] = React.useState<Record<string, string>>({});
  const [technicalOpen, setTechnicalOpen] = React.useState(false);
  const [uninstalling, setUninstalling] = React.useState(false);

  // 托管安装流状态（仅在 !hasSystemBinary 时使用）
  const [installing, setInstalling] = React.useState(false);
  const [installStage, setInstallStage] = React.useState<HarnessInstallStage__Output>(
    'HARNESS_INSTALL_STAGE_UNSPECIFIED',
  );
  const [installProgress, setInstallProgress] = React.useState(0);
  const [installMessage, setInstallMessage] = React.useState('');
  const [installError, setInstallError] = React.useState<string | null>(null);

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

  React.useEffect(() => {
    setTextDrafts({
      add_dirs: currentOptions.add_dirs ?? '',
      add_dir: currentOptions.add_dir ?? '',
      extra_args: currentOptions.extra_args ?? '',
      allow_extensions: currentOptions.allow_extensions ?? '',
      session_dir: currentOptions.session_dir ?? '',
    });
  }, [currentOptions]);

  const fetchAccounts = React.useCallback(async () => {
    const client = getSettingsScopedClient(settingsTargetNodeId);
    if (typeof client.listHarnessAccounts !== 'function') {
      setLiveAccounts(harness.accounts ?? []);
      setLiveDefaultAccountId(
        normalizeAccountId(harness.defaultAccountId || configEntry?.defaultAccountId),
      );
      return;
    }
    setAccountsLoading(true);
    try {
      const res = await client.listHarnessAccounts({ providerId: harness.id });
      if (!mountedRef.current) return;
      setLiveAccounts(res.accounts ?? []);
      setLiveDefaultAccountId(normalizeAccountId(res.defaultAccountId));
    } catch {
      if (!mountedRef.current) return;
      setLiveAccounts(harness.accounts ?? []);
      setLiveDefaultAccountId(
        normalizeAccountId(harness.defaultAccountId || configEntry?.defaultAccountId),
      );
    } finally {
      if (mountedRef.current) {
        setAccountsLoading(false);
      }
    }
  }, [configEntry?.defaultAccountId, harness.accounts, harness.defaultAccountId, harness.id]);

  React.useEffect(() => {
    setLiveAccounts(harness.accounts ?? []);
    setLiveDefaultAccountId(
      normalizeAccountId(harness.defaultAccountId || configEntry?.defaultAccountId),
    );
    void fetchAccounts();
  }, [configEntry?.defaultAccountId, fetchAccounts, harness.accounts, harness.defaultAccountId, harness.id]);

  const updateConfig = React.useCallback(
    async (
      patch: {
        readonly enabled?: boolean;
        readonly binaryPath?: string;
        readonly defaultPermissionMode?: string;
        readonly isolationMode?: HarnessIsolationMode;
        readonly options?: Record<string, string>;
      },
      successMsg?: string,
    ) => {
      setSavingConfig(true);
      try {
        await getSettingsScopedClient(settingsTargetNodeId).updateHarnessConfig({
          kind: harness.kind,
          providerId: harness.id,
          ...patch,
        });
        if (successMsg) {
          pushToast(successMsg);
        }
        onMutated();
      } catch (err) {
        pushToast(presentError(err, t('components.engineDetail.errorSaveConfig')).message, 'error');
      } finally {
        setSavingConfig(false);
      }
    },
    [harness.id, harness.kind, onMutated, pushToast, t],
  );

  const patchOption = React.useCallback(
    async (key: string, value: string, successMsg?: string) => {
      const nextOpts: Record<string, string> = { ...currentOptions };
      const trimmed = value.trim();
      if (trimmed) {
        nextOpts[key] = trimmed;
      } else {
        delete nextOpts[key];
      }
      await updateConfig({ options: nextOpts }, successMsg);
    },
    [currentOptions, updateConfig],
  );

  const handleSetDefaultAccount = React.useCallback(
    async (account: HarnessAccountSummary__Output) => {
      const client = getSettingsScopedClient(settingsTargetNodeId);
      if (typeof client.setDefaultHarnessAccount !== 'function') return;
      setAccountBusyId(account.accountId);
      try {
        await client.setDefaultHarnessAccount({
          providerId: harness.id,
          accountId: account.accountId,
        });
        pushToast(
          t('components.engineDetail.toastDefaultAccountSet', {
            label: account.label || t('components.engineDetail.hostDefaultAccountLabel'),
          }),
        );
        await fetchAccounts();
        onMutated();
      } catch (err) {
        pushToast(
          presentError(err, t('components.engineDetail.errorSwitchDefaultAccount')).message,
          'error',
        );
      } finally {
        setAccountBusyId(null);
      }
    },
    [fetchAccounts, harness.id, onMutated, pushToast, t],
  );

  const handleLogoutAccount = React.useCallback(
    async (account?: HarnessAccountSummary__Output) => {
      const targetAccountId = account ? account.accountId : DEFAULT_HARNESS_ACCOUNT_ID;
      setAccountBusyId(targetAccountId);
      try {
        const res = await getSettingsScopedClient(settingsTargetNodeId).logoutHarness({
          providerId: harness.id,
          accountId: targetAccountId,
        });
        pushToast(
          res.message ||
            t('components.engineDetail.toastLoggedOut', {
              label: account?.label || harness.displayName,
            }),
        );
        await fetchAccounts();
        onMutated();
      } catch (err) {
        pushToast(presentError(err, t('components.engineDetail.errorLogout')).message, 'error');
      } finally {
        setAccountBusyId(null);
      }
    },
    [fetchAccounts, harness.displayName, harness.id, onMutated, pushToast, t],
  );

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

  const latestVersion = catalogUpdate?.latestVersion || harness.latestRegistryVersion || '';
  const hasUpgrade = Boolean(
    catalogUpdate?.hasUpdate ||
      (hasManagedCopy && latestVersion && harness.managedVersion && latestVersion !== harness.managedVersion),
  );

  const startManagedInstall = React.useCallback(
    async (allowUnverified = false) => {
      stopInstallStream();
      setInstalling(true);
      setInstallStage('HARNESS_INSTALL_STAGE_RESOLVING');
      setInstallProgress(0);
      setInstallMessage(t('components.engineDetail.installFetchingVersion'));
      setInstallError(null);

      const client = getSettingsScopedClient(getEffectiveSettingsTargetNodeId());
      const reqId = `detail-install-${harness.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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
              frame.message || t('components.engineDetail.unverifiedDefaultReason'),
            );
            setUnverifiedDialogOpen(true);
          } else if (frame.stage === 'HARNESS_INSTALL_STAGE_READY') {
            setInstallProgress(100);
            setInstalling(false);
            pushToast(t('components.engineDetail.toastInstallReady', { name: harness.displayName }));
            onMutated();
          } else if (frame.stage === 'HARNESS_INSTALL_STAGE_FAILED') {
            setInstalling(false);
            setInstallError(frame.message || t('components.engineDetail.installFailedFallback'));
          }
        }
        if (envelope.done) {
          setInstalling(false);
          if (envelope.error && envelope.errorCode !== 'CANCELLED') {
            setInstallError(
              presentError(
                envelope.error,
                t('components.engineDetail.installFailedContext'),
                envelope.errorCode,
              ).message,
            );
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

  const handleUninstallManagedOnly = React.useCallback(async () => {
    setUninstalling(true);
    try {
      const res = await getSettingsScopedClient(settingsTargetNodeId).uninstallHarness({
        providerId: harness.id,
      });
      pushToast(
        res.message ||
          t('components.engineDetail.toastUninstalledManaged', { name: harness.displayName }),
      );
      onMutated();
    } catch (err) {
      pushToast(
        presentError(err, t('components.engineDetail.errorUninstallManaged')).message,
        'error',
      );
    } finally {
      setUninstalling(false);
    }
  }, [harness.displayName, harness.id, onMutated, pushToast, t]);

  const effectiveAccounts: readonly HarnessAccountSummary__Output[] = React.useMemo(() => {
    if (liveAccounts.length > 0) return liveAccounts;
    return [
      {
        accountId: DEFAULT_HARNESS_ACCOUNT_ID,
        providerId: harness.id,
        label: t('components.engineDetail.hostDefaultAccountLabel'),
        kind: 'HARNESS_ACCOUNT_KIND_HOST_DEFAULT',
        authMode: 'oauth',
        enabled: true,
        isDefault: true,
        authState: harness.authState,
        maskedIdentity: '',
        planLabel: '',
        authMethods: harness.authMethods ?? [],
        supportsLogout: harness.supportsLogout,
        envKeys: [],
        authHint: '',
        createdUnixMs: '0',
        lastUsedUnixMs: '0',
      },
    ];
  }, [harness.authMethods, harness.authState, harness.id, harness.supportsLogout, liveAccounts, t]);

  const isRefreshingProvider = refreshingIds.includes(providerId);
  const isPiEngine = providerId === 'pi' || harness.kind === 'HARNESS_KIND_PI';
  const isExternalEnvAuth = isExternalEnvAuthHarness(harness);
  const canUseUnifiedAuth =
    !isPiEngine && !isExternalEnvAuth && (supportsUnifiedAcpAuth(harness) || isMultiAccount);
  const legacyNonDefaultAccounts = React.useMemo(
    () =>
      effectiveAccounts.filter(
        (account) => normalizeAccountId(account.accountId) !== DEFAULT_HARNESS_ACCOUNT_ID,
      ),
    [effectiveAccounts],
  );
  const showAccountsSection =
    !isExternalEnvAuth && (!isPiEngine || legacyNonDefaultAccounts.length > 0);
  const normalizedRunner = (harness.onDemandRunner || '').trim().toLowerCase();
  const configuredLaunchMode = currentOptions.launch_mode;
  const onDemandEnabled =
    configuredLaunchMode !== undefined
      ? normalizedRunner
        ? configuredLaunchMode.trim().toLowerCase() === normalizedRunner
        : Boolean(configuredLaunchMode.trim())
      : harness.installState === 'HARNESS_INSTALL_STATE_ON_DEMAND_ENABLED';

  const statusBadgeText = !isEnabled
    ? t('components.engineDetail.statusDisabled')
    : isSystemOnly || (isDualSource && harness.installedSource !== 'managed')
      ? t('components.engineDetail.statusSystemInstalled')
      : isManagedOnly || (isDualSource && harness.installedSource === 'managed')
        ? t('components.engineDetail.statusManaged')
        : onDemandEnabled
          ? t('components.engineDetail.statusOnDemand')
          : harness.available
            ? t('components.engineDetail.statusReady')
            : t('components.engineDetail.statusNotInstalled');

  const renderEngineSpecificSettings = () => {
    if (providerId === 'antigravity' || harness.kind === 'HARNESS_KIND_ANTIGRAVITY') {
      return (
        <SettingsGroupCard
          title={t('components.engineDetail.specific.antigravityTitle')}
          description={t('components.engineDetail.specific.antigravityDesc')}
          dataSlot="engine-specific-settings-antigravity"
        >
          <div className="space-y-0.5">
            <SettingsRow
              title={t('components.engineDetail.specific.antigravityModeTitle')}
              description={t('components.engineDetail.specific.antigravityModeDesc')}
            >
              <SettingsSelect
                ariaLabel={t('components.engineDetail.specific.antigravityModeAria')}
                value={currentOptions.mode ?? ''}
                disabled={savingConfig}
                options={antigravityModeOptions}
                onValueChange={(val) =>
                  void patchOption(
                    'mode',
                    val,
                    t('components.engineDetail.specific.toastModeSaved'),
                  )
                }
                dataSlot="engine-opt-antigravity-mode"
              />
            </SettingsRow>
            <SettingsRow
              title={t('components.engineDetail.specific.extraDirsTitle')}
              description={t('components.engineDetail.specific.antigravityDirsDesc')}
              vertical
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={textDrafts.add_dirs ?? ''}
                  onChange={(e) => setTextDrafts((p) => ({ ...p, add_dirs: e.target.value }))}
                  placeholder="/path/to/shared-docs, /path/to/assets"
                  className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={savingConfig}
                  onClick={() =>
                    void patchOption(
                      'add_dirs',
                      textDrafts.add_dirs ?? '',
                      t('components.engineDetail.specific.toastExtraDirsSaved'),
                    )
                  }
                >
                  {t('components.engineDetail.save')}
                </Button>
              </div>
            </SettingsRow>
            <SettingsRow
              title={t('components.engineDetail.specific.antigravityProtocolTitle')}
              description={t('components.engineDetail.specific.antigravityProtocolDesc')}
            >
              <SettingsSelect
                ariaLabel={t('components.engineDetail.specific.antigravityProtocolAria')}
                value={currentOptions.protocol ?? ''}
                disabled={savingConfig}
                options={antigravityProtocolOptions}
                onValueChange={(val) =>
                  void patchOption(
                    'protocol',
                    val,
                    t('components.engineDetail.specific.toastProtocolSaved'),
                  )
                }
                dataSlot="engine-opt-antigravity-protocol"
              />
            </SettingsRow>
          </div>
        </SettingsGroupCard>
      );
    }

    if (providerId === 'codex' || harness.kind === 'HARNESS_KIND_CODEX') {
      return (
        <SettingsGroupCard
          title={t('components.engineDetail.specific.codexTitle')}
          description={t('components.engineDetail.specific.codexDesc')}
          dataSlot="engine-specific-settings-codex"
        >
          <div className="space-y-0.5">
            <SettingsRow
              title={t('components.engineDetail.specific.codexThoughtTitle')}
              description={t('components.engineDetail.specific.codexThoughtDesc')}
            >
              <SettingsSelect
                ariaLabel={t('components.engineDetail.specific.codexThoughtAria')}
                value={currentOptions.thought_level ?? ''}
                disabled={savingConfig}
                options={codexThoughtOptions}
                onValueChange={(val) =>
                  void patchOption(
                    'thought_level',
                    val,
                    t('components.engineDetail.specific.toastReasoningEffortSaved'),
                  )
                }
                dataSlot="engine-opt-codex-thought"
              />
            </SettingsRow>
            <SettingsRow
              title={t('components.engineDetail.specific.extraDirsTitle')}
              description={t('components.engineDetail.specific.codexDirsDesc')}
              vertical
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={textDrafts.add_dir ?? ''}
                  onChange={(e) => setTextDrafts((p) => ({ ...p, add_dir: e.target.value }))}
                  placeholder="/path/to/common-lib"
                  className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={savingConfig}
                  onClick={() =>
                    void patchOption(
                      'add_dir',
                      textDrafts.add_dir ?? '',
                      t('components.engineDetail.specific.toastExtraDirsSaved'),
                    )
                  }
                >
                  {t('components.engineDetail.save')}
                </Button>
              </div>
            </SettingsRow>
            <SettingsRow
              title={t('components.engineDetail.specific.extraArgsTitle')}
              description={t('components.engineDetail.specific.codexExtraArgsDesc')}
              vertical
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={textDrafts.extra_args ?? ''}
                  onChange={(e) => setTextDrafts((p) => ({ ...p, extra_args: e.target.value }))}
                  placeholder={t('components.engineDetail.specific.extraArgsPlaceholder')}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={savingConfig}
                  onClick={() =>
                    void patchOption(
                      'extra_args',
                      textDrafts.extra_args ?? '',
                      t('components.engineDetail.specific.toastExtraArgsSaved'),
                    )
                  }
                >
                  {t('components.engineDetail.save')}
                </Button>
              </div>
            </SettingsRow>
          </div>
        </SettingsGroupCard>
      );
    }

    if (providerId === 'claude-code' || providerId === 'claude_code' || harness.kind === 'HARNESS_KIND_CLAUDE_CODE') {
      return (
        <SettingsGroupCard
          title={t('components.engineDetail.specific.claudeTitle')}
          description={t('components.engineDetail.specific.claudeDesc')}
          dataSlot="engine-specific-settings-claude"
        >
          <div className="space-y-0.5">
            <SettingsRow
              title={t('components.engineDetail.specific.claudePermTitle')}
              description={t('components.engineDetail.specific.claudePermDesc')}
            >
              <SettingsSelect
                ariaLabel={t('components.engineDetail.specific.claudePermAria')}
                value={configEntry?.defaultPermissionMode ?? ''}
                disabled={savingConfig}
                options={claudePermissionOptions}
                onValueChange={(val) =>
                  void updateConfig(
                    { defaultPermissionMode: val },
                    t('components.engineDetail.specific.toastPermissionSaved'),
                  )
                }
                dataSlot="engine-opt-claude-permission"
              />
            </SettingsRow>
            <SettingsRow
              title={t('components.engineDetail.specific.claudeThoughtTitle')}
              description={t('components.engineDetail.specific.claudeThoughtDesc')}
            >
              <SettingsSelect
                ariaLabel={t('components.engineDetail.specific.claudeThoughtAria')}
                value={currentOptions.thought_level ?? ''}
                disabled={savingConfig}
                options={claudeThoughtOptions}
                onValueChange={(val) =>
                  void patchOption(
                    'thought_level',
                    val,
                    t('components.engineDetail.specific.toastThinkingDepthSaved'),
                  )
                }
                dataSlot="engine-opt-claude-thought"
              />
            </SettingsRow>
            <SettingsRow
              title={t('components.engineDetail.specific.extraDirsTitle')}
              description={t('components.engineDetail.specific.claudeDirsDesc')}
              vertical
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={textDrafts.add_dir ?? ''}
                  onChange={(e) => setTextDrafts((p) => ({ ...p, add_dir: e.target.value }))}
                  placeholder="/path/to/reference"
                  className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={savingConfig}
                  onClick={() =>
                    void patchOption(
                      'add_dir',
                      textDrafts.add_dir ?? '',
                      t('components.engineDetail.specific.toastExtraDirsSaved'),
                    )
                  }
                >
                  {t('components.engineDetail.save')}
                </Button>
              </div>
            </SettingsRow>
            <SettingsRow
              title={t('components.engineDetail.specific.extraArgsTitle')}
              description={t('components.engineDetail.specific.claudeExtraArgsDesc')}
              vertical
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={textDrafts.extra_args ?? ''}
                  onChange={(e) => setTextDrafts((p) => ({ ...p, extra_args: e.target.value }))}
                  placeholder={t('components.engineDetail.specific.extraArgsPlaceholder')}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={savingConfig}
                  onClick={() =>
                    void patchOption(
                      'extra_args',
                      textDrafts.extra_args ?? '',
                      t('components.engineDetail.specific.toastExtraArgsSaved'),
                    )
                  }
                >
                  {t('components.engineDetail.save')}
                </Button>
              </div>
            </SettingsRow>
          </div>
        </SettingsGroupCard>
      );
    }

    if (providerId === 'pi' || harness.kind === 'HARNESS_KIND_PI') {
      return (
        <SettingsGroupCard
          title={t('components.engineDetail.specific.piTitle')}
          description={t('components.engineDetail.specific.piDesc')}
          dataSlot="engine-specific-settings-pi"
        >
          <div className="space-y-0.5">
            <SettingsRow
              title={t('components.engineDetail.specific.piApprovalTitle')}
              description={t('components.engineDetail.specific.piApprovalDesc')}
            >
              <SettingsSelect
                ariaLabel={t('components.engineDetail.specific.piApprovalAria')}
                value={currentOptions.approval_policy ?? ''}
                disabled={savingConfig}
                options={piApprovalOptions}
                onValueChange={(val) =>
                  void patchOption(
                    'approval_policy',
                    val,
                    t('components.engineDetail.specific.toastApprovalSaved'),
                  )
                }
                dataSlot="engine-opt-pi-approval"
              />
            </SettingsRow>
            <SettingsRow
              title={t('components.engineDetail.specific.piExtensionsTitle')}
              description={t('components.engineDetail.specific.piExtensionsDesc')}
              vertical
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={textDrafts.allow_extensions ?? ''}
                  onChange={(e) =>
                    setTextDrafts((p) => ({ ...p, allow_extensions: e.target.value }))
                  }
                  placeholder={t('components.engineDetail.specific.piExtensionsPlaceholder')}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={savingConfig}
                  onClick={() =>
                    void patchOption(
                      'allow_extensions',
                      textDrafts.allow_extensions ?? '',
                      t('components.engineDetail.specific.toastExtensionsSaved'),
                    )
                  }
                >
                  {t('components.engineDetail.save')}
                </Button>
              </div>
            </SettingsRow>
            <SettingsRow
              title={t('components.engineDetail.specific.piSessionDirTitle')}
              description={t('components.engineDetail.specific.piSessionDirDesc')}
              vertical
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={textDrafts.session_dir ?? ''}
                  onChange={(e) => setTextDrafts((p) => ({ ...p, session_dir: e.target.value }))}
                  placeholder={t('components.engineDetail.specific.piSessionDirPlaceholder')}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={savingConfig}
                  onClick={() =>
                    void patchOption(
                      'session_dir',
                      textDrafts.session_dir ?? '',
                      t('components.engineDetail.specific.toastSessionDirSaved'),
                    )
                  }
                >
                  {t('components.engineDetail.save')}
                </Button>
              </div>
            </SettingsRow>
          </div>
        </SettingsGroupCard>
      );
    }

    // 其他精选助手或自定义助手
    return (
      <SettingsGroupCard
        title={t('components.engineDetail.specific.genericTitle')}
        description={t('components.engineDetail.specific.genericDesc')}
        dataSlot="engine-specific-settings-generic"
      >
        <div className="space-y-0.5">
          {harness.isCustom && customMeta && onEditCustom ? (
            <SettingsRow
              title={t('components.engineDetail.specific.customLaunchTitle')}
              description={
                customMeta.command || t('components.engineDetail.specific.customLaunchFallback')
              }
            >
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onEditCustom(customMeta)}
              >
                <Pencil className="size-3.5" strokeWidth={1.75} />
                {t('components.engineDetail.specific.editLaunchConfig')}
              </Button>
            </SettingsRow>
          ) : null}

          {!hasSystemBinary && harness.supportsOnDemandLaunch && harness.onDemandRunner ? (
            <SettingsRow
              title={t('components.engineDetail.specific.onDemandTitle', {
                runner: harness.onDemandRunner,
              })}
              description={t('components.engineDetail.specific.onDemandDesc', {
                runner: harness.onDemandRunner,
              })}
            >
              <SettingsCheckbox
                variant="switch"
                data-slot="engine-detail-ondemand-toggle"
                checked={onDemandEnabled}
                disabled={savingConfig}
                onChange={(e) =>
                  void patchOption(
                    'launch_mode',
                    e.target.checked ? harness.onDemandRunner : '',
                    e.target.checked
                      ? t('components.engineDetail.specific.toastOnDemandEnabled')
                      : t('components.engineDetail.specific.toastOnDemandDisabled'),
                  )
                }
              />
            </SettingsRow>
          ) : null}

          {!harness.isCustom ? (
            <SettingsRow
              title={t('components.engineDetail.specific.extraDirsTitle')}
              description={t('components.engineDetail.specific.genericDirsDesc')}
              vertical
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={textDrafts.add_dirs ?? ''}
                  onChange={(e) => setTextDrafts((p) => ({ ...p, add_dirs: e.target.value }))}
                  placeholder="/path/to/extra-dir"
                  className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={savingConfig}
                  onClick={() =>
                    void patchOption(
                      'add_dirs',
                      textDrafts.add_dirs ?? '',
                      t('components.engineDetail.specific.toastExtraDirsSaved'),
                    )
                  }
                >
                  {t('components.engineDetail.save')}
                </Button>
              </div>
            </SettingsRow>
          ) : null}
        </div>
      </SettingsGroupCard>
    );
  };

  return (
    <div
      data-slot="engine-detail-view"
      data-engine-id={harness.id}
      className="flex flex-col gap-6"
    >
      {/* 顶部二级返回导航与引擎身份头 */}
      <div className="space-y-4 border-b border-border/80 pb-5 dark:border-input/80">
        <button
          type="button"
          data-slot="engine-detail-back-btn"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 -ml-2 text-[13px] font-medium text-muted-foreground tx-fast hover:bg-accent hover:text-foreground cursor-pointer"
        >
          <ArrowLeft className="size-3.5" strokeWidth={1.75} />
          <span>{t('components.engineDetail.backToEngines')}</span>
        </button>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <HarnessBrandIcon
              kind={String(harness.kind)}
              providerId={harness.id}
              iconKey={harness.iconKey}
              size={34}
              framed
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-[22px] font-semibold leading-7 tracking-[-0.02em] text-foreground">
                  {harness.displayName || harness.id}
                </h1>
                <span
                  data-slot="engine-detail-source-badge"
                  className={cn(
                    'rounded-md border px-2 py-0.5 text-[11px] font-medium',
                    isEnabled && harness.available
                      ? 'border-emphasis/30 bg-emphasis/10 text-emphasis'
                      : 'border-border bg-muted/60 text-muted-foreground',
                  )}
                >
                  {statusBadgeText}
                </span>
                {harness.version ? (
                  <span className="font-mono text-[11.5px] text-muted-foreground tabular">
                    v{harness.version}
                  </span>
                ) : null}
              </div>
              <p className="mt-1 text-[13px] text-muted-foreground">
                {isPiEngine
                  ? t('components.engineDetail.headerDescPi')
                  : isExternalEnvAuth
                    ? t('components.engineDetail.headerDescExternalEnv')
                    : t('components.engineDetail.headerDescDefault')}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <AsyncActionButton
              variant="outline"
              size="sm"
              loading={harnessesProbing}
              loadingText={t('components.engineDetail.probing')}
              onClick={async () => {
                await refreshHarnesses(true, settingsTargetNodeId ?? undefined);
                await fetchAccounts();
              }}
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
              {t('components.engineDetail.reprobe')}
            </AsyncActionButton>
            <label className="inline-flex items-center gap-2 rounded-lg border border-border/80 bg-card/60 px-2.5 py-1.5 text-[12px] font-medium text-foreground cursor-pointer">
              <span>
                {isEnabled
                  ? t('components.engineDetail.enabledLabel')
                  : t('components.engineDetail.statusDisabled')}
              </span>
              <SettingsCheckbox
                variant="switch"
                data-slot="engine-detail-enable-toggle"
                checked={isEnabled}
                disabled={savingConfig}
                onChange={(e) =>
                  void updateConfig(
                    { enabled: e.target.checked },
                    e.target.checked
                      ? t('components.engineDetail.toastEnabled', { name: harness.displayName })
                      : t('components.engineDetail.toastDisabled', { name: harness.displayName }),
                  )
                }
              />
            </label>
          </div>
        </div>
      </div>

      {/* 双态共存迁移提示条（仅 hasSystemBinary && managedVersion 显示） */}
      {isDualSource ? (
        <div
          data-slot="engine-detail-migrate-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber/35 bg-amber/8 px-4 py-3"
        >
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="text-[13px] font-medium text-foreground">
              {t('components.engineDetail.migrateBannerTitle', { name: harness.displayName })}
            </div>
            <p className="text-[12px] leading-5 text-muted-foreground">
              {t('components.engineDetail.migrateBannerDesc', { version: harness.managedVersion })}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-slot="engine-detail-migrate-btn"
            onClick={() => setMigrateDialogOpen(true)}
          >
            {t('components.engineDetail.migrateBannerButton')}
          </Button>
        </div>
      ) : null}

      {/* 分区 1（外部凭据态）：隐藏伪造登录按钮与认证状态徽标，展示真实凭据与运行环境配置指引 */}
      {isExternalEnvAuth ? (
        <>
          <SettingsGroupCard
            title={t('components.engineDetail.externalCredentials.title')}
            description={t('components.engineDetail.externalCredentials.description')}
            dataSlot="engine-detail-external-credentials-section"
          >
            <div
              data-slot="engine-detail-external-credentials-card"
              className="space-y-2.5 rounded-xl border border-border/80 bg-card/60 px-4 py-3.5"
            >
              <div className="flex items-center gap-2 text-[13px] font-medium text-foreground">
                <KeyRound className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
                <span>
                  {t('components.engineDetail.externalCredentials.guideHeading', {
                    name: harness.displayName || harness.id,
                  })}
                </span>
              </div>
              <ul className="list-disc space-y-1.5 pl-5 text-[12px] leading-relaxed text-muted-foreground select-text">
                <li>{t('components.engineDetail.externalCredentials.stepApiKey')}</li>
                <li>{t('components.engineDetail.externalCredentials.stepEngineEnv')}</li>
                <li>{t('components.engineDetail.externalCredentials.stepWebLogin')}</li>
              </ul>
              <p
                data-slot="engine-detail-external-credentials-runtime"
                className="border-t border-border/60 pt-2 text-[11.5px] leading-relaxed text-muted-foreground select-text"
              >
                {t('components.engineDetail.externalCredentials.runtimeNote')}
              </p>
            </div>
          </SettingsGroupCard>

          <SettingsSectionDivider />
        </>
      ) : null}

      {/* 分区 1：账号与额度（Pi 直接读取本机列表，不展示登录面板；仅当存在历史遗留独立条目时允许清理） */}
      {showAccountsSection ? (
        <>
          <SettingsGroupCard
            title={
              isPiEngine
                ? t('components.engineDetail.accounts.titlePiLegacy')
                : isMultiAccount
                  ? t('components.engineDetail.accounts.titleMulti', {
                      count: effectiveAccounts.length,
                    })
                  : t('components.engineDetail.accounts.titleSingle')
            }
            description={
              isPiEngine
                ? t('components.engineDetail.accounts.descPiLegacy')
                : isMultiAccount
                  ? t('components.engineDetail.accounts.descMulti')
                  : t('components.engineDetail.accounts.descSingle')
            }
            dataSlot="engine-detail-accounts-section"
            headerRight={
              isMultiAccount ? (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isRefreshingProvider || accountsLoading}
                    data-slot="engine-detail-refresh-quota-btn"
                    onClick={() => void refreshQuota(providerId, true)}
                  >
                    <RefreshCw
                      className={cn('size-3.5', isRefreshingProvider && 'spin-slow')}
                      strokeWidth={1.75}
                    />
                    <span>
                      {isRefreshingProvider
                        ? t('components.engineDetail.accounts.refreshingQuota')
                        : t('components.engineDetail.accounts.refreshQuota')}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    data-slot="engine-detail-add-account-btn"
                    onClick={() => setAddAccountOpen(true)}
                  >
                    <Plus className="size-3.5" strokeWidth={1.75} />
                    {t('components.engineDetail.accounts.addAccount')}
                  </Button>
                </div>
              ) : undefined
            }
          >
            <div
              data-slot="engine-detail-accounts-list"
              className="overflow-hidden rounded-xl border border-border/80 bg-card/60 divide-y divide-border/60"
            >
              {(isPiEngine ? legacyNonDefaultAccounts : effectiveAccounts).map((account) => {
            const aid = normalizeAccountId(account.accountId);
            const isDefaultAccount = aid === liveDefaultAccountId || account.isDefault;
            const isHostDefault = aid === DEFAULT_HARNESS_ACCOUNT_ID;
            const scopeKey = accountScopeKey(providerId, aid);
            const quotaSnap = snapshotsByProvider[scopeKey] ?? null;
            const remainingPct = resolveTightestRemainingPercent(quotaSnap);
            const isAuth = account.authState === 'HARNESS_AUTH_STATE_AUTHENTICATED';
            const busy = accountBusyId === aid;
            const isRefreshingOne = refreshingIds.includes(scopeKey);

            return (
              <div
                key={aid}
                data-slot={`engine-account-row-${aid}`}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 tx-fast hover:bg-accent/35"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-[13.5px] font-medium text-foreground">
                      {account.label ||
                        (isHostDefault
                          ? t('components.engineDetail.hostDefaultAccountLabel')
                          : aid)}
                    </span>
                    {isMultiAccount && isDefaultAccount ? (
                      <span
                        data-slot="engine-account-default-badge"
                        className="rounded-md border border-emphasis/30 bg-emphasis/10 px-1.5 py-0.5 text-[10.5px] font-medium text-emphasis"
                      >
                        {t('components.engineDetail.accounts.defaultBadge')}
                      </span>
                    ) : null}
                    {!account.enabled ? (
                      <span className="rounded-md border border-border bg-muted/60 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                        {t('components.engineDetail.statusDisabled')}
                      </span>
                    ) : null}
                    {!isPiEngine ? (
                      <span
                        className={cn(
                          'rounded-md border px-1.5 py-0.5 text-[10.5px]',
                          isAuth
                            ? 'border-emphasis/25 bg-emphasis/8 text-emphasis'
                            : 'border-amber/30 bg-amber/10 text-amber',
                        )}
                      >
                        {isAuth
                          ? t('components.engineDetail.accounts.authLoggedIn')
                          : account.kind === 'HARNESS_ACCOUNT_KIND_ENV_PROFILE'
                            ? t('components.engineDetail.accounts.authEnvProfile')
                            : t('components.engineDetail.accounts.authPending')}
                      </span>
                    ) : null}
                    {account.planLabel || quotaSnap?.planLabel ? (
                      <span className="rounded-md bg-muted/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                        {account.planLabel || quotaSnap?.planLabel}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground">
                    {account.maskedIdentity || quotaSnap?.maskedAccount ? (
                      <span className="truncate font-mono">
                        {account.maskedIdentity || quotaSnap?.maskedAccount}
                      </span>
                    ) : account.authHint ? (
                      <span className="truncate font-mono">{account.authHint}</span>
                    ) : (
                      <span>
                        {isHostDefault
                          ? t('components.engineDetail.accounts.hostDefaultDesc')
                          : account.kind === 'HARNESS_ACCOUNT_KIND_ENV_PROFILE'
                            ? t('components.engineDetail.accounts.envVarsConfigured', {
                                count: account.envKeys.length,
                              })
                            : t('components.engineDetail.accounts.isolatedDirDesc')}
                      </span>
                    )}

                    {remainingPct !== null ? (
                      <span className="inline-flex items-center gap-1.5 tabular">
                        <span>
                          {t('components.engineDetail.accounts.quotaRemaining', {
                            percent: remainingPct,
                          })}
                        </span>
                        <span className="h-1.5 w-14 overflow-hidden rounded-full bg-muted">
                          <span
                            style={{ width: `${remainingPct}%` }}
                            className={cn(
                              'block h-full rounded-full',
                              remainingPct <= 15
                                ? 'bg-destructive'
                                : remainingPct <= 30
                                  ? 'bg-amber'
                                  : 'bg-primary',
                            )}
                          />
                        </span>
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {isMultiAccount ? (
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      title={t('components.engineDetail.accounts.refreshAccountQuotaTitle')}
                      disabled={isRefreshingOne || isRefreshingProvider}
                      onClick={() => void refreshQuota(providerId, true, aid)}
                    >
                      <RefreshCw
                        className={cn('size-3.5', isRefreshingOne && 'spin-slow')}
                        strokeWidth={1.75}
                      />
                    </Button>
                  ) : null}

                  {canUseUnifiedAuth &&
                  account.kind !== 'HARNESS_ACCOUNT_KIND_ENV_PROFILE' &&
                  (isMultiAccount || isHostDefault) ? (
                    <Button
                      type="button"
                      size="sm"
                      variant={isAuth ? 'ghost' : 'outline'}
                      className="h-7 px-2 text-[12px]"
                      disabled={busy}
                      data-slot={`engine-account-auth-btn-${aid}`}
                      onClick={() =>
                        onOpenAuth(harness, {
                          accountId: aid,
                          label:
                            account.label ||
                            (isHostDefault
                              ? t('components.engineDetail.hostDefaultAccountLabel')
                              : aid),
                        })
                      }
                    >
                      <KeyRound className="size-3" strokeWidth={1.75} />
                      <span>
                        {isAuth
                          ? t('components.engineDetail.accounts.reauthButton')
                          : t('components.engineDetail.accounts.loginButton')}
                      </span>
                    </Button>
                  ) : null}

                  {isMultiAccount && !isDefaultAccount && account.enabled ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-[12px]"
                      disabled={busy}
                      data-slot={`engine-account-set-default-${aid}`}
                      onClick={() => void handleSetDefaultAccount(account)}
                    >
                      <Star className="size-3" strokeWidth={1.75} />
                      <span>{t('components.engineDetail.accounts.setDefaultButton')}</span>
                    </Button>
                  ) : null}

                  {isMultiAccount ? (
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      title={t('components.engineDetail.accounts.editAccountTitle')}
                      disabled={busy}
                      onClick={() => setEditingAccount(account)}
                    >
                      <Pencil className="size-3.5" strokeWidth={1.75} />
                    </Button>
                  ) : null}

                  {!isPiEngine && isAuth && account.supportsLogout ? (
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      title={t('components.engineDetail.accounts.logoutTitle')}
                      disabled={busy}
                      onClick={() => void handleLogoutAccount(account)}
                    >
                      <LogOut className="size-3.5" strokeWidth={1.75} />
                    </Button>
                  ) : null}

                  {!isHostDefault ? (
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      title={t('components.engineDetail.accounts.deleteAccountTitle')}
                      disabled={busy}
                      data-slot={`engine-account-delete-${aid}`}
                      onClick={() => setDeletingAccount(account)}
                    >
                      <Trash2 className="size-3.5 text-destructive" strokeWidth={1.75} />
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })}
            </div>
            {providerId === 'antigravity' && !isMultiAccount ? (
              <p
                data-slot="engine-antigravity-single-account-note"
                className="mt-2.5 rounded-lg border border-border/75 bg-muted/35 px-3 py-2 text-[12px] leading-relaxed text-muted-foreground"
              >
                {effectiveAccounts.length > 1
                  ? t('components.engineDetail.accounts.antigravitySingleNoteWithExtra')
                  : t('components.engineDetail.accounts.antigravitySingleNote')}
              </p>
            ) : null}
          </SettingsGroupCard>

          <SettingsSectionDivider />
        </>
      ) : null}

      {/* 分区 1.5：第三方模型与接口配置（Codex / Claude Code 双向同步编辑 + 上下文映射，BUG 0160 & design/0069） */}
      {supportsEngineThirdPartyModels(providerId) ? (
        <>
          <EngineThirdPartyModelsSection
            providerId={providerId}
            displayName={harness.displayName}
            accounts={effectiveAccounts}
            defaultAccountId={liveDefaultAccountId}
            focusModelId={focusModelId}
            onMutated={onMutated}
          />
          <SettingsSectionDivider />
        </>
      ) : null}

      {/* 分区 1.6：Pi Coding Agent 只读「本机模型与上下文映射」区块（design/0069） */}
      {isPiEngine ? (
        <>
          <PiModelsContextSection
            focusModelId={focusModelId}
            onMutated={onMutated}
          />
          <SettingsSectionDivider />
        </>
      ) : null}

      {/* 分区 2：引擎专属参数（零引擎级默认模型配置） */}
      {renderEngineSpecificSettings()}

      <SettingsSectionDivider />

      {/* 分区 3：隔离与接管模式（复刻高阶能力双卡切换器） */}
      <SettingsGroupCard
        title={t('components.engineDetail.isolation.title')}
        description={t('components.engineDetail.isolation.description')}
        dataSlot="engine-detail-isolation-section"
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              disabled={savingConfig}
              data-slot="engine-isolation-managed"
              onClick={() =>
                void updateConfig(
                  { isolationMode: 'verdor_managed' },
                  t('components.engineDetail.isolation.toastManaged'),
                )
              }
              className={cn(
                'rounded-lg border p-3 text-left tx-fast cursor-pointer',
                isolationMode === 'verdor_managed'
                  ? 'border-emphasis/45 bg-emphasis/8'
                  : 'border-border bg-secondary/35 hover:bg-accent/50',
              )}
            >
              <div className="flex items-center justify-between gap-2 text-[12.5px] font-medium text-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="size-3.5 text-emphasis" strokeWidth={1.75} />
                  <span>{t('components.engineDetail.isolation.managedTitle')}</span>
                </span>
                {isolationMode === 'verdor_managed' ? (
                  <Check className="size-3.5 text-emphasis" strokeWidth={2} />
                ) : null}
              </div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                {t('components.engineDetail.isolation.managedDesc')}
              </p>
            </button>

            <button
              type="button"
              disabled={savingConfig}
              data-slot="engine-isolation-passthrough"
              onClick={() =>
                void updateConfig(
                  { isolationMode: 'passthrough' },
                  t('components.engineDetail.isolation.toastPassthrough'),
                )
              }
              className={cn(
                'rounded-lg border p-3 text-left tx-fast cursor-pointer',
                isolationMode === 'passthrough'
                  ? 'border-emphasis/45 bg-emphasis/8'
                  : 'border-border bg-secondary/35 hover:bg-accent/50',
              )}
            >
              <div className="flex items-center justify-between gap-2 text-[12.5px] font-medium text-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Shuffle className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                  <span>{t('components.engineDetail.isolation.passthroughTitle')}</span>
                </span>
                {isolationMode === 'passthrough' ? (
                  <Check className="size-3.5 text-emphasis" strokeWidth={2} />
                ) : null}
              </div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                {t('components.engineDetail.isolation.passthroughDesc')}
              </p>
            </button>
          </div>

          {harness.capabilities ? (
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
              <span className="rounded-md border border-border/75 bg-muted/40 px-2 py-0.5">
                {t('components.engineDetail.isolation.skillIsolationBadge', {
                  status: harness.capabilities.supportsSkillIsolation
                    ? t('components.engineDetail.isolation.supported')
                    : t('components.engineDetail.isolation.followHost'),
                })}
              </span>
              <span className="rounded-md border border-border/75 bg-muted/40 px-2 py-0.5">
                {t('components.engineDetail.isolation.mcpOverrideBadge', {
                  status: harness.capabilities.supportsMcpOverride
                    ? t('components.engineDetail.isolation.supported')
                    : t('components.engineDetail.isolation.followHost'),
                })}
              </span>
            </div>
          ) : null}
        </div>
      </SettingsGroupCard>

      <SettingsSectionDivider />

      {/* 分区 4：程序来源与路径（严格遵循 4 态矩阵：本机单态零托管噪音） */}
      <SettingsGroupCard
        title={t('components.engineDetail.source.title')}
        description={
          isSystemOnly
            ? t('components.engineDetail.source.descSystemOnly')
            : t('components.engineDetail.source.descDefault')
        }
        dataSlot="engine-detail-source-section"
      >
        <div className="space-y-3">
          {/* 态 3：仅幽篁托管安装（本机未装） */}
          {isManagedOnly ? (
            <div
              data-slot="engine-detail-managed-only-bar"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-card/60 px-4 py-3"
            >
              <div className="space-y-0.5">
                <div className="text-[13px] font-medium text-foreground">
                  {t('components.engineDetail.source.managedOnlyTitle', {
                    version: harness.managedVersion,
                  })}
                </div>
                <div className="text-[11.5px] text-muted-foreground">
                  {hasUpgrade
                    ? t('components.engineDetail.source.managedUpgradeHint', {
                        version: latestVersion,
                      })
                    : t('components.engineDetail.source.managedFallbackHint')}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {hasUpgrade ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={installing}
                    onClick={() => void startManagedInstall(false)}
                  >
                    <ArrowUpCircle className="size-3.5" strokeWidth={1.75} />
                    {t('components.engineDetail.source.upgradeToButton', {
                      version: latestVersion,
                    })}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={uninstalling || installing}
                  onClick={() => void handleUninstallManagedOnly()}
                >
                  <Trash2 className="size-3.5" strokeWidth={1.75} />
                  {uninstalling
                    ? t('components.engineDetail.source.uninstalling')
                    : t('components.engineDetail.source.uninstallManaged')}
                </Button>
              </div>
            </div>
          ) : null}

          {/* 态 4：本机与托管均未安装 */}
          {!hasSystemBinary && !hasManagedCopy && !harness.isCustom ? (
            <div
              data-slot="engine-detail-uninstalled-bar"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-card/60 px-4 py-3"
            >
              <div className="space-y-0.5">
                <div className="text-[13px] font-medium text-foreground">
                  {t('components.engineDetail.source.uninstalledTitle')}
                </div>
                <div className="text-[11.5px] text-muted-foreground">
                  {t('components.engineDetail.source.uninstalledDesc')}
                </div>
              </div>
              {harness.supportsManagedInstall ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={installing}
                  data-slot="engine-detail-install-managed-btn"
                  onClick={() => void startManagedInstall(false)}
                >
                  <Download className="size-3.5" strokeWidth={1.75} />
                  {t('components.engineDetail.source.downloadManagedButton')}
                </Button>
              ) : null}
            </div>
          ) : null}

          {/* 安装流进度与错误 */}
          {installing ? (
            <div className="space-y-1.5 rounded-lg border border-emphasis/25 bg-emphasis/5 p-3">
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <span className="truncate font-medium text-foreground">
                  {installMessage || formatInstallStageLabel(installStage, t)}
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-emphasis tabular">{installProgress}%</span>
                  <button
                    type="button"
                    aria-label={t('components.engineDetail.source.cancelInstallAria')}
                    onClick={stopInstallStream}
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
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

          {installError ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
            >
              {presentError(installError).message}
            </div>
          ) : null}

          {/* 自定义程序路径（所有非 custom 引擎均支持覆写） */}
          {!harness.isCustom ? (
            <SettingsRow
              title={t('components.engineDetail.source.customBinaryTitle')}
              description={t('components.engineDetail.source.customBinaryDesc')}
              vertical
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={binaryPathDraft}
                  onChange={(e) => setBinaryPathDraft(e.target.value)}
                  placeholder={
                    harness.resolvedBinary ||
                    t('components.engineDetail.source.customBinaryPlaceholder')
                  }
                  data-slot="engine-detail-binary-path-input"
                  className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={savingConfig}
                  data-slot="engine-detail-binary-path-save"
                  onClick={() =>
                    void updateConfig(
                      { binaryPath: binaryPathDraft.trim() },
                      binaryPathDraft.trim()
                        ? t('components.engineDetail.source.toastBinarySaved')
                        : t('components.engineDetail.source.toastBinaryReset'),
                    )
                  }
                >
                  {t('components.engineDetail.source.savePathButton')}
                </Button>
              </div>
            </SettingsRow>
          ) : null}

          {/* 手动安装参考命令（仅未安装本机版或有参考命令且非本机单态时展示，或主页链接） */}
          {!isSystemOnly && harness.installHint ? (
            <div className="space-y-1.5 pt-1">
              <div className="text-[12px] text-muted-foreground">
                {t('components.engineDetail.source.manualInstallHint')}
              </div>
              <code className="block rounded-lg border border-border/75 bg-muted/40 px-3 py-2 font-mono text-[11.5px] text-foreground select-text">
                {harness.installHint}
              </code>
            </div>
          ) : null}

          {/* L3 折叠技术详情 */}
          <div className="pt-1">
            <button
              type="button"
              aria-expanded={technicalOpen}
              data-slot="engine-detail-tech-toggle"
              onClick={() => setTechnicalOpen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[12px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground cursor-pointer"
            >
              <span>{t('components.engineDetail.tech.toggleLabel')}</span>
              <ChevronDown
                className={cn(
                  'size-3.5 transition-transform duration-150',
                  technicalOpen && 'rotate-180',
                )}
                strokeWidth={1.75}
              />
            </button>
            {technicalOpen ? (
              <div
                data-slot="engine-detail-tech-panel"
                className="mt-2 space-y-1.5 rounded-lg border border-border/75 bg-muted/30 px-3 py-2.5 text-[11.5px] text-muted-foreground select-text"
              >
                <div className="flex justify-between gap-4">
                  <span>{t('components.engineDetail.tech.resolvedPathLabel')}</span>
                  <span className="truncate font-mono text-foreground">
                    {harness.resolvedBinary || t('components.engineDetail.tech.unresolved')}
                  </span>
                </div>
                <div className="flex justify-between gap-4">
                  <span>{t('components.engineDetail.tech.engineIdLabel')}</span>
                  <span className="font-mono text-foreground">{harness.id}</span>
                </div>
                {harness.homepageUrl ? (
                  <div className="flex justify-between gap-4">
                    <span>{t('components.engineDetail.tech.homepageLabel')}</span>
                    <button
                      type="button"
                      onClick={() => openExternalBrowserUrl(harness.homepageUrl)}
                      className="inline-flex items-center gap-1 text-emphasis hover:underline cursor-pointer"
                    >
                      <span>{t('components.engineDetail.tech.openDocs')}</span>
                      <ExternalLink className="size-3" strokeWidth={1.75} />
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </SettingsGroupCard>

      {/* 多账号与迁移弹窗集合 */}
      <AddEngineAccountDialog
        open={addAccountOpen}
        onOpenChange={setAddAccountOpen}
        harness={harness}
        onCreated={(created, shouldStartAuth) => {
          void fetchAccounts();
          onMutated();
          if (shouldStartAuth) {
            onOpenAuth(harness, {
              accountId: created.accountId,
              label: created.label,
            });
          }
        }}
      />

      <EditEngineAccountDialog
        open={editingAccount !== null}
        onOpenChange={(next) => {
          if (!next) setEditingAccount(null);
        }}
        harness={harness}
        account={editingAccount}
        onUpdated={() => {
          void fetchAccounts();
          onMutated();
        }}
      />

      <DeleteEngineAccountDialog
        open={deletingAccount !== null}
        onOpenChange={(next) => {
          if (!next) setDeletingAccount(null);
        }}
        harness={harness}
        account={deletingAccount}
        onDeleted={() => {
          void fetchAccounts();
          onMutated();
        }}
      />

      <MigrateManagedDialog
        open={migrateDialogOpen}
        onOpenChange={setMigrateDialogOpen}
        harness={harness}
        onMigrated={() => {
          void fetchAccounts();
          onMutated();
        }}
      />

      {/* UNVERIFIED_REQUIRED 二次确认对话框 */}
      <Dialog open={unverifiedDialogOpen} onOpenChange={setUnverifiedDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="size-4 text-amber" strokeWidth={2} />
              <span>{t('components.engineDetail.unverifiedDialogTitle')}</span>
            </DialogTitle>
            <DialogDescription>
              {unverifiedReason ||
                t('components.engineDetail.unverifiedDialogDesc', { name: harness.displayName })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setUnverifiedDialogOpen(false)}
            >
              {t('components.engineDetail.cancel')}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setUnverifiedDialogOpen(false);
                void startManagedInstall(true);
              }}
            >
              {t('components.engineDetail.unverifiedConfirmButton')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
EngineDetailView.displayName = 'EngineDetailView';
