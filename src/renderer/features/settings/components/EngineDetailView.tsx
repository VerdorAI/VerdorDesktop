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
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { useUsageStore } from '@/stores/usage.store';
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
import { supportsUnifiedAcpAuth } from './AcpProviderCard';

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

const ANTIGRAVITY_MODE_OPTIONS = [
  { value: '', label: '跟随会话默认' },
  { value: 'chat', label: '常规对话' },
  { value: 'agent', label: '智能体执行' },
  { value: 'plan', label: '先规划后执行' },
] as const;

const ANTIGRAVITY_PROTOCOL_OPTIONS = [
  { value: '', label: '标准协作协议（推荐）' },
  { value: 'stream-json', label: '兼容流模式' },
] as const;

const CODEX_THOUGHT_OPTIONS = [
  { value: '', label: '跟随会话默认' },
  { value: 'low', label: '轻度思考（低）' },
  { value: 'medium', label: '均衡思考（中）' },
  { value: 'high', label: '深度思考（高）' },
  { value: 'xhigh', label: '极限推理（极高）' },
] as const;

const CLAUDE_PERMISSION_OPTIONS = [
  { value: '', label: '默认（关键操作询问）' },
  { value: 'plan', label: '仅规划模式' },
  { value: 'acceptEdits', label: '自动接受文件编辑' },
  { value: 'bypassPermissions', label: '全自动执行（免审批）' },
] as const;

const CLAUDE_THOUGHT_OPTIONS = [
  { value: '', label: '跟随会话默认' },
  { value: 'low', label: '轻度思考（低）' },
  { value: 'medium', label: '均衡思考（中）' },
  { value: 'high', label: '深度思考（高）' },
  { value: 'max', label: '最大思考深度' },
] as const;

const PI_APPROVAL_OPTIONS = [
  { value: '', label: '跟随默认策略' },
  { value: 'ask', label: '写操作前询问' },
  { value: 'always', label: '始终确认' },
  { value: 'never', label: '自动执行' },
] as const;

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

function formatInstallStageLabel(stage: HarnessInstallStage__Output): string {
  switch (stage) {
    case 'HARNESS_INSTALL_STAGE_RESOLVING':
      return '解析版本信息…';
    case 'HARNESS_INSTALL_STAGE_DOWNLOADING':
      return '正在下载安装包…';
    case 'HARNESS_INSTALL_STAGE_VERIFYING':
      return '校验完整性…';
    case 'HARNESS_INSTALL_STAGE_EXTRACTING':
      return '正在解压文件…';
    case 'HARNESS_INSTALL_STAGE_INSTALLING_PACKAGES':
      return '正在安装依赖包…';
    case 'HARNESS_INSTALL_STAGE_READY':
      return '安装完成';
    case 'HARNESS_INSTALL_STAGE_FAILED':
      return '安装失败';
    default:
      return '准备安装…';
  }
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
  const pushToast = useUiStore((s) => s.pushToast);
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
        void getVerdorClient()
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
    const client = getVerdorClient();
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
        await getVerdorClient().updateHarnessConfig({
          kind: harness.kind,
          providerId: harness.id,
          ...patch,
        });
        if (successMsg) {
          pushToast(successMsg);
        }
        onMutated();
      } catch (err) {
        pushToast(presentError(err, '保存配置失败').message, 'error');
      } finally {
        setSavingConfig(false);
      }
    },
    [harness.id, harness.kind, onMutated, pushToast],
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
      const client = getVerdorClient();
      if (typeof client.setDefaultHarnessAccount !== 'function') return;
      setAccountBusyId(account.accountId);
      try {
        await client.setDefaultHarnessAccount({
          providerId: harness.id,
          accountId: account.accountId,
        });
        pushToast(`已将「${account.label || '本机默认账号'}」设为新对话默认账号`);
        await fetchAccounts();
        onMutated();
      } catch (err) {
        pushToast(presentError(err, '切换默认账号失败').message, 'error');
      } finally {
        setAccountBusyId(null);
      }
    },
    [fetchAccounts, harness.id, onMutated, pushToast],
  );

  const handleLogoutAccount = React.useCallback(
    async (account?: HarnessAccountSummary__Output) => {
      const targetAccountId = account ? account.accountId : DEFAULT_HARNESS_ACCOUNT_ID;
      setAccountBusyId(targetAccountId);
      try {
        const res = await getVerdorClient().logoutHarness({
          providerId: harness.id,
          accountId: targetAccountId,
        });
        pushToast(
          res.message ||
            `已退出「${account?.label || harness.displayName}」登录状态`,
        );
        await fetchAccounts();
        onMutated();
      } catch (err) {
        pushToast(presentError(err, '退出登录失败').message, 'error');
      } finally {
        setAccountBusyId(null);
      }
    },
    [fetchAccounts, harness.displayName, harness.id, onMutated, pushToast],
  );

  const stopInstallStream = React.useCallback(() => {
    const activeId = installReqIdRef.current;
    installReqIdRef.current = null;
    if (installUnsubRef.current) {
      installUnsubRef.current();
      installUnsubRef.current = null;
    }
    if (activeId) {
      void getVerdorClient()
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
      setInstallMessage('正在获取版本信息…');
      setInstallError(null);

      const client = getVerdorClient();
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
              frame.message ||
                '上游官方分发包未提供 SHA-256 校验摘要，请确认来源可信后再继续安装。',
            );
            setUnverifiedDialogOpen(true);
          } else if (frame.stage === 'HARNESS_INSTALL_STAGE_READY') {
            setInstallProgress(100);
            setInstalling(false);
            pushToast(`${harness.displayName} 已安装就绪`);
            onMutated();
          } else if (frame.stage === 'HARNESS_INSTALL_STAGE_FAILED') {
            setInstalling(false);
            setInstallError(frame.message || '安装失败，请稍后重试');
          }
        }
        if (envelope.done) {
          setInstalling(false);
          if (envelope.error && envelope.errorCode !== 'CANCELLED') {
            setInstallError(presentError(envelope.error, '安装失败', envelope.errorCode).message);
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
    [harness.displayName, harness.id, hasUpgrade, onMutated, pushToast, stopInstallStream],
  );

  const handleUninstallManagedOnly = React.useCallback(async () => {
    setUninstalling(true);
    try {
      const res = await getVerdorClient().uninstallHarness({ providerId: harness.id });
      pushToast(res.message || `已卸载 ${harness.displayName} 幽篁托管版`);
      onMutated();
    } catch (err) {
      pushToast(presentError(err, '卸载托管版失败').message, 'error');
    } finally {
      setUninstalling(false);
    }
  }, [harness.displayName, harness.id, onMutated, pushToast]);

  const effectiveAccounts: readonly HarnessAccountSummary__Output[] = React.useMemo(() => {
    if (liveAccounts.length > 0) return liveAccounts;
    return [
      {
        accountId: DEFAULT_HARNESS_ACCOUNT_ID,
        providerId: harness.id,
        label: '本机默认账号',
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
  }, [harness.authMethods, harness.authState, harness.id, harness.supportsLogout, liveAccounts]);

  const isRefreshingProvider = refreshingIds.includes(providerId);
  const isPiEngine = providerId === 'pi' || harness.kind === 'HARNESS_KIND_PI';
  const canUseUnifiedAuth = !isPiEngine && (supportsUnifiedAcpAuth(harness) || isMultiAccount);
  const legacyNonDefaultAccounts = React.useMemo(
    () =>
      effectiveAccounts.filter(
        (account) => normalizeAccountId(account.accountId) !== DEFAULT_HARNESS_ACCOUNT_ID,
      ),
    [effectiveAccounts],
  );
  const showAccountsSection = !isPiEngine || legacyNonDefaultAccounts.length > 0;
  const normalizedRunner = (harness.onDemandRunner || '').trim().toLowerCase();
  const configuredLaunchMode = currentOptions.launch_mode;
  const onDemandEnabled =
    configuredLaunchMode !== undefined
      ? normalizedRunner
        ? configuredLaunchMode.trim().toLowerCase() === normalizedRunner
        : Boolean(configuredLaunchMode.trim())
      : harness.installState === 'HARNESS_INSTALL_STATE_ON_DEMAND_ENABLED';

  const statusBadgeText = !isEnabled
    ? '已停用'
    : isSystemOnly || (isDualSource && harness.installedSource !== 'managed')
      ? '本机已安装'
      : isManagedOnly || (isDualSource && harness.installedSource === 'managed')
        ? '幽篁托管'
        : onDemandEnabled
          ? '按需启动'
          : harness.available
            ? '已就绪'
            : '未安装';

  const renderEngineSpecificSettings = () => {
    if (providerId === 'antigravity' || harness.kind === 'HARNESS_KIND_ANTIGRAVITY') {
      return (
        <SettingsGroupCard
          title="Antigravity 专属设置"
          description="仅调整引擎自身运行参数；对话选用的具体模型统一跟随桌面端最近选择。"
          dataSlot="engine-specific-settings-antigravity"
        >
          <div className="space-y-0.5">
            <SettingsRow
              title="默认对话模式"
              description="新建 Antigravity 对话时的初始交互形态。"
            >
              <SettingsSelect
                ariaLabel="选择 Antigravity 默认对话模式"
                value={currentOptions.mode ?? ''}
                disabled={savingConfig}
                options={ANTIGRAVITY_MODE_OPTIONS}
                onValueChange={(val) => void patchOption('mode', val, '已保存默认对话模式')}
                dataSlot="engine-opt-antigravity-mode"
              />
            </SettingsRow>
            <SettingsRow
              title="额外授权目录"
              description="允许读写主工作区之外的附加目录路径（多个路径用逗号分隔）。"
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
                  onClick={() => void patchOption('add_dirs', textDrafts.add_dirs ?? '', '已保存额外授权目录')}
                >
                  保存
                </Button>
              </div>
            </SettingsRow>
            <SettingsRow
              title="通信方式偏好"
              description="默认使用标准协作协议（支持实时审批与跨账号接续），仅排障时切换兼容模式。"
            >
              <SettingsSelect
                ariaLabel="选择 Antigravity 通信方式偏好"
                value={currentOptions.protocol ?? ''}
                disabled={savingConfig}
                options={ANTIGRAVITY_PROTOCOL_OPTIONS}
                onValueChange={(val) => void patchOption('protocol', val, '已更新通信方式偏好')}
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
          title="Codex 专属设置"
          description="配置推理力度与启动环境参数；模型选择统一遵循桌面端本地记忆。"
          dataSlot="engine-specific-settings-codex"
        >
          <div className="space-y-0.5">
            <SettingsRow
              title="默认推理力度"
              description="控制 Codex 任务的默认思考强度。"
            >
              <SettingsSelect
                ariaLabel="选择 Codex 默认推理力度"
                value={currentOptions.thought_level ?? ''}
                disabled={savingConfig}
                options={CODEX_THOUGHT_OPTIONS}
                onValueChange={(val) => void patchOption('thought_level', val, '已保存推理力度')}
                dataSlot="engine-opt-codex-thought"
              />
            </SettingsRow>
            <SettingsRow
              title="额外授权目录"
              description="允许 Codex 访问的额外本地目录路径（多个目录用逗号分隔）。"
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
                  onClick={() => void patchOption('add_dir', textDrafts.add_dir ?? '', '已保存额外授权目录')}
                >
                  保存
                </Button>
              </div>
            </SettingsRow>
            <SettingsRow
              title="附加启动参数"
              description="传递给本机 Codex 进程的额外命令行选项（高级用户按需填写）。"
              vertical
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={textDrafts.extra_args ?? ''}
                  onChange={(e) => setTextDrafts((p) => ({ ...p, extra_args: e.target.value }))}
                  placeholder="留空使用默认启动参数"
                  className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={savingConfig}
                  onClick={() => void patchOption('extra_args', textDrafts.extra_args ?? '', '已保存附加启动参数')}
                >
                  保存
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
          title="Claude Code 专属设置"
          description="配置默认权限策略与思考深度；模型选择统一遵循桌面端本地记忆。"
          dataSlot="engine-specific-settings-claude"
        >
          <div className="space-y-0.5">
            <SettingsRow
              title="默认权限策略"
              description="控制新建 Claude Code 对话时的文件修改与命令执行审批级别。"
            >
              <SettingsSelect
                ariaLabel="选择 Claude Code 默认权限策略"
                value={configEntry?.defaultPermissionMode ?? ''}
                disabled={savingConfig}
                options={CLAUDE_PERMISSION_OPTIONS}
                onValueChange={(val) =>
                  void updateConfig({ defaultPermissionMode: val }, '已保存默认权限策略')
                }
                dataSlot="engine-opt-claude-permission"
              />
            </SettingsRow>
            <SettingsRow
              title="默认思考深度"
              description="控制新建对话时的默认推理深度。"
            >
              <SettingsSelect
                ariaLabel="选择 Claude Code 默认思考深度"
                value={currentOptions.thought_level ?? ''}
                disabled={savingConfig}
                options={CLAUDE_THOUGHT_OPTIONS}
                onValueChange={(val) => void patchOption('thought_level', val, '已保存思考深度')}
                dataSlot="engine-opt-claude-thought"
              />
            </SettingsRow>
            <SettingsRow
              title="额外授权目录"
              description="主工作区外额外授权访问的目录路径（逗号分隔）。"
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
                  onClick={() => void patchOption('add_dir', textDrafts.add_dir ?? '', '已保存额外授权目录')}
                >
                  保存
                </Button>
              </div>
            </SettingsRow>
            <SettingsRow
              title="附加启动参数"
              description="启动 Claude Code 时追加的自定义参数（留空即使用默认）。"
              vertical
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={textDrafts.extra_args ?? ''}
                  onChange={(e) => setTextDrafts((p) => ({ ...p, extra_args: e.target.value }))}
                  placeholder="留空使用默认启动参数"
                  className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={savingConfig}
                  onClick={() => void patchOption('extra_args', textDrafts.extra_args ?? '', '已保存附加启动参数')}
                >
                  保存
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
          title="Pi Coding Agent 专属设置"
          description="配置扩展白名单、审批策略与会话存放路径；模型选择统一遵循桌面端本地记忆。"
          dataSlot="engine-specific-settings-pi"
        >
          <div className="space-y-0.5">
            <SettingsRow
              title="默认审批策略"
              description="控制执行外部工具或写入操作前的默认确认方式。"
            >
              <SettingsSelect
                ariaLabel="选择 Pi 默认审批策略"
                value={currentOptions.approval_policy ?? ''}
                disabled={savingConfig}
                options={PI_APPROVAL_OPTIONS}
                onValueChange={(val) => void patchOption('approval_policy', val, '已保存审批策略')}
                dataSlot="engine-opt-pi-approval"
              />
            </SettingsRow>
            <SettingsRow
              title="本机扩展白名单"
              description="在幽篁托管接管模式下允许保留加载的本机 Pi 扩展名称（逗号分隔）。"
              vertical
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={textDrafts.allow_extensions ?? ''}
                  onChange={(e) =>
                    setTextDrafts((p) => ({ ...p, allow_extensions: e.target.value }))
                  }
                  placeholder="留空则按隔离模式默认策略执行"
                  className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={savingConfig}
                  onClick={() =>
                    void patchOption('allow_extensions', textDrafts.allow_extensions ?? '', '已保存扩展白名单')
                  }
                >
                  保存
                </Button>
              </div>
            </SettingsRow>
            <SettingsRow
              title="自定义会话目录"
              description="可选指定 Pi 会话持久化目录，留空使用默认位置。"
              vertical
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={textDrafts.session_dir ?? ''}
                  onChange={(e) => setTextDrafts((p) => ({ ...p, session_dir: e.target.value }))}
                  placeholder="留空使用默认会话目录"
                  className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={savingConfig}
                  onClick={() =>
                    void patchOption('session_dir', textDrafts.session_dir ?? '', '已保存会话目录')
                  }
                >
                  保存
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
        title="助手运行设置"
        description="管理启动参数与按需拉起策略；具体模型统一跟随桌面端最近选择。"
        dataSlot="engine-specific-settings-generic"
      >
        <div className="space-y-0.5">
          {harness.isCustom && customMeta && onEditCustom ? (
            <SettingsRow
              title="启动命令与环境变量"
              description={customMeta.command || '自定义外部助手启动配置'}
            >
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onEditCustom(customMeta)}
              >
                <Pencil className="size-3.5" strokeWidth={1.75} />
                编辑启动配置
              </Button>
            </SettingsRow>
          ) : null}

          {!hasSystemBinary && harness.supportsOnDemandLaunch && harness.onDemandRunner ? (
            <SettingsRow
              title={`允许通过 ${harness.onDemandRunner} 按需拉起`}
              description={`当本机未安装时，首次对话通过 ${harness.onDemandRunner} 自动拉起运行。`}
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
                    e.target.checked ? '已开启按需拉起' : '已关闭按需拉起',
                  )
                }
              />
            </SettingsRow>
          ) : null}

          {!harness.isCustom ? (
            <SettingsRow
              title="额外授权目录"
              description="允许助手访问的附加本地目录路径（逗号分隔，留空仅访问当前项目）。"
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
                  onClick={() => void patchOption('add_dirs', textDrafts.add_dirs ?? '', '已保存额外授权目录')}
                >
                  保存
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
          <span>返回智能体引擎</span>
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
                      ? 'border-primary/30 bg-primary/10 text-primary'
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
                  ? '直接读取本机 Pi 模型与配置列表，无需在幽篁内登录；可管理专属运行参数、隔离接管模式与程序路径。'
                  : '管理该引擎的账号、专属运行参数、隔离接管模式与程序路径。'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <AsyncActionButton
              variant="outline"
              size="sm"
              loading={harnessesProbing}
              loadingText="探测中…"
              onClick={async () => {
                await refreshHarnesses(true);
                await fetchAccounts();
              }}
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
              重新探测
            </AsyncActionButton>
            <label className="inline-flex items-center gap-2 rounded-lg border border-border/80 bg-card/60 px-2.5 py-1.5 text-[12px] font-medium text-foreground cursor-pointer">
              <span>{isEnabled ? '已启用' : '已停用'}</span>
              <SettingsCheckbox
                variant="switch"
                data-slot="engine-detail-enable-toggle"
                checked={isEnabled}
                disabled={savingConfig}
                onChange={(e) =>
                  void updateConfig(
                    { enabled: e.target.checked },
                    e.target.checked ? `已启用 ${harness.displayName}` : `已停用 ${harness.displayName}`,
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
              检测到你的电脑已安装本机版 {harness.displayName}
            </div>
            <p className="text-[12px] leading-5 text-muted-foreground">
              当前仍保留一份幽篁托管副本（{harness.managedVersion}）。可一键将引擎参数与多账号列表保留给本机版，并安全清理托管目录。
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-slot="engine-detail-migrate-btn"
            onClick={() => setMigrateDialogOpen(true)}
          >
            迁移配置并移除托管版
          </Button>
        </div>
      ) : null}

      {/* 分区 1：账号与额度（Pi 直接读取本机列表，不展示登录面板；仅当存在历史遗留独立条目时允许清理） */}
      {showAccountsSection ? (
        <>
          <SettingsGroupCard
            title={
              isPiEngine
                ? '已移除的历史账号记录'
                : isMultiAccount
                  ? `账号与额度 · ${effectiveAccounts.length}`
                  : '账号与登录'
            }
            description={
              isPiEngine
                ? 'Pi 直接读取本机配置与模型列表，不再使用独立登录账号；以下历史记录可随时移除。'
                : isMultiAccount
                  ? '可按需添加多个独立账号；额度批量刷新自动错峰执行，避免触发上游限流。'
                  : '管理该助手的登录认证状态。'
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
                    <span>{isRefreshingProvider ? '错峰刷新中…' : '错峰刷新额度'}</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    data-slot="engine-detail-add-account-btn"
                    onClick={() => setAddAccountOpen(true)}
                  >
                    <Plus className="size-3.5" strokeWidth={1.75} />
                    添加账号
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
                      {account.label || (isHostDefault ? '本机默认账号' : aid)}
                    </span>
                    {isMultiAccount && isDefaultAccount ? (
                      <span
                        data-slot="engine-account-default-badge"
                        className="rounded-md border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10.5px] font-medium text-primary"
                      >
                        新对话默认
                      </span>
                    ) : null}
                    {!account.enabled ? (
                      <span className="rounded-md border border-border bg-muted/60 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                        已停用
                      </span>
                    ) : null}
                    {!isPiEngine ? (
                      <span
                        className={cn(
                          'rounded-md border px-1.5 py-0.5 text-[10.5px]',
                          isAuth
                            ? 'border-primary/25 bg-primary/8 text-primary'
                            : 'border-amber/30 bg-amber/10 text-amber',
                        )}
                      >
                        {isAuth ? '已登录' : account.kind === 'HARNESS_ACCOUNT_KIND_ENV_PROFILE' ? '密钥凭据' : '待登录'}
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
                          ? '沿用本机已有登录态'
                          : account.kind === 'HARNESS_ACCOUNT_KIND_ENV_PROFILE'
                            ? `已配置 ${account.envKeys.length} 项凭据变量`
                            : '独立隔离目录'}
                      </span>
                    )}

                    {remainingPct !== null ? (
                      <span className="inline-flex items-center gap-1.5 tabular">
                        <span>剩余 {remainingPct}%</span>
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
                      title="刷新此账号额度"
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
                          label: account.label || (isHostDefault ? '本机默认账号' : aid),
                        })
                      }
                    >
                      <KeyRound className="size-3" strokeWidth={1.75} />
                      <span>{isAuth ? '重新授权' : '登录'}</span>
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
                      <span>设为默认</span>
                    </Button>
                  ) : null}

                  {isMultiAccount ? (
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      title="编辑账号"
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
                      title="退出登录"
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
                      title="删除账号"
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
                当前系统上的 Google Antigravity 会统一使用本机登录态，暂不支持同时登录多个独立 Google 账号；请使用「本机默认账号」。
                {effectiveAccounts.length > 1
                  ? '上方已创建的独立账号可随时移除，不影响本机默认账号。'
                  : ''}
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
        title="配置隔离与接管模式"
        description="选择是否由幽篁统一注入技能与工具配置，或完全沿用本机原有配置文件。"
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
                  '已切换为幽篁托管接管模式',
                )
              }
              className={cn(
                'rounded-lg border p-3 text-left tx-fast cursor-pointer',
                isolationMode === 'verdor_managed'
                  ? 'border-primary/45 bg-primary/8'
                  : 'border-border bg-secondary/35 hover:bg-accent/50',
              )}
            >
              <div className="flex items-center justify-between gap-2 text-[12.5px] font-medium text-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="size-3.5 text-primary" strokeWidth={1.75} />
                  <span>Verdor 托管接管（推荐）</span>
                </span>
                {isolationMode === 'verdor_managed' ? (
                  <Check className="size-3.5 text-primary" strokeWidth={2} />
                ) : null}
              </div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                屏蔽外部杂乱的全局技能与 MCP 配置，统一由幽篁下发，同时保留账号登录态与第三方模型配置。
              </p>
            </button>

            <button
              type="button"
              disabled={savingConfig}
              data-slot="engine-isolation-passthrough"
              onClick={() =>
                void updateConfig(
                  { isolationMode: 'passthrough' },
                  '已切换为透传原有配置模式',
                )
              }
              className={cn(
                'rounded-lg border p-3 text-left tx-fast cursor-pointer',
                isolationMode === 'passthrough'
                  ? 'border-primary/45 bg-primary/8'
                  : 'border-border bg-secondary/35 hover:bg-accent/50',
              )}
            >
              <div className="flex items-center justify-between gap-2 text-[12.5px] font-medium text-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Shuffle className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                  <span>透传引擎原有配置</span>
                </span>
                {isolationMode === 'passthrough' ? (
                  <Check className="size-3.5 text-primary" strokeWidth={2} />
                ) : null}
              </div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                完全沿用外部引擎在本机已有的个人配置文件与扩展环境，适合保留既有习惯。
              </p>
            </button>
          </div>

          {harness.capabilities ? (
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
              <span className="rounded-md border border-border/75 bg-muted/40 px-2 py-0.5">
                技能隔离：{harness.capabilities.supportsSkillIsolation ? '已支持' : '沿用本机'}
              </span>
              <span className="rounded-md border border-border/75 bg-muted/40 px-2 py-0.5">
                工具接管：{harness.capabilities.supportsMcpOverride ? '已支持' : '沿用本机'}
              </span>
            </div>
          ) : null}
        </div>
      </SettingsGroupCard>

      <SettingsSectionDivider />

      {/* 分区 4：程序来源与路径（严格遵循 4 态矩阵：本机单态零托管噪音） */}
      <SettingsGroupCard
        title="程序来源与路径"
        description={
          isSystemOnly
            ? '当前直接使用你本机已安装的程序，可按需指定自定义可执行文件路径。'
            : '管理该引擎的可执行文件来源、自定义路径与手动安装参考。'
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
                  幽篁托管版本 · {harness.managedVersion}
                </div>
                <div className="text-[11.5px] text-muted-foreground">
                  {hasUpgrade
                    ? `发现新版本 ${latestVersion} 可升级。`
                    : '如后续在本机自行安装，幽篁将自动优先使用本机版并提供一键迁移。'}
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
                    升级至 {latestVersion}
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
                  {uninstalling ? '卸载中…' : '卸载托管版'}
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
                <div className="text-[13px] font-medium text-foreground">尚未检测到本机程序</div>
                <div className="text-[11.5px] text-muted-foreground">
                  推荐按照下方参考命令在本机安装；也可使用托管安装快速体验。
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
                  下载幽篁托管版
                </Button>
              ) : null}
            </div>
          ) : null}

          {/* 安装流进度与错误 */}
          {installing ? (
            <div className="space-y-1.5 rounded-lg border border-primary/25 bg-primary/5 p-3">
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <span className="truncate font-medium text-foreground">
                  {installMessage || formatInstallStageLabel(installStage)}
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-primary tabular">{installProgress}%</span>
                  <button
                    type="button"
                    aria-label="取消安装"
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
              title="自定义程序路径"
              description="留空时自动沿系统环境变量查找；填写绝对路径后优先使用你指定的程序。"
              vertical
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={binaryPathDraft}
                  onChange={(e) => setBinaryPathDraft(e.target.value)}
                  placeholder={harness.resolvedBinary || '留空自动查找本机程序'}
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
                      binaryPathDraft.trim() ? '已保存自定义程序路径' : '已恢复自动查找本机程序',
                    )
                  }
                >
                  保存路径
                </Button>
              </div>
            </SettingsRow>
          ) : null}

          {/* 手动安装参考命令（仅未安装本机版或有参考命令且非本机单态时展示，或主页链接） */}
          {!isSystemOnly && harness.installHint ? (
            <div className="space-y-1.5 pt-1">
              <div className="text-[12px] text-muted-foreground">本机手动安装参考命令：</div>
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
              <span>技术详情与诊断信息</span>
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
                  <span>当前解析路径</span>
                  <span className="truncate font-mono text-foreground">
                    {harness.resolvedBinary || '未解析'}
                  </span>
                </div>
                <div className="flex justify-between gap-4">
                  <span>引擎标识</span>
                  <span className="font-mono text-foreground">{harness.id}</span>
                </div>
                {harness.homepageUrl ? (
                  <div className="flex justify-between gap-4">
                    <span>官方主页</span>
                    <button
                      type="button"
                      onClick={() => openExternalBrowserUrl(harness.homepageUrl)}
                      className="inline-flex items-center gap-1 text-primary hover:underline cursor-pointer"
                    >
                      <span>打开文档</span>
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
              <span>确认继续安装未附带校验和的包</span>
            </DialogTitle>
            <DialogDescription>
              {unverifiedReason ||
                `${harness.displayName} 的上游官方分发条目未提供 SHA-256 校验和。若你信任该官方来源，可确认继续安装。`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setUnverifiedDialogOpen(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setUnverifiedDialogOpen(false);
                void startManagedInstall(true);
              }}
            >
              我了解风险，继续安装
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
EngineDetailView.displayName = 'EngineDetailView';
