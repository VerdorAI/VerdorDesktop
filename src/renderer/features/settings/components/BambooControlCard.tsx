/**
 * `[Renderer]` 设置页「高阶能力」卡片：Bamboo 对话与平台内置高阶能力双角色总控卡（`design/0030`、`design/0067`、`design/0080`）。
 *
 * @remarks
 * 当前实现共享 Bamboo 服务商与密钥池，分角色独立启停与路由（`design/0092` 规划的多引擎外部零存储槽拆分尚未落地）：
 * - 角色 A：作为对话智能体使用（`HARNESS_KIND_BAMBOO` 开关 + 主力默认模型 + 默认思考深度）；
 * - 角色 B：作为平台内置高阶能力（总开关 + 显式指定的轻量模型 + AI 输出语言覆盖 + 实测调用 + 按服务端自省门控的子能力勾选 + 脱敏调用记录）。
 *
 * 严格遵循 `design/0067`（显式模型 + 显式勾选 + 实时试测与脱敏可观测性）、
 * `spec/0007` 条款 7（无可用服务商时隐藏不可用下拉框，仅展示温和引导与快捷按钮）
 * 以及 `incidents/0008` 切节点 `(nodeKey, requestGenRef)` 竞态守卫。
 */

import * as React from 'react';
import {
  isAiOutputLocalePreference,
  normalizeAiOutputLocalePreference,
  type AiOutputLocalePreference,
} from '@shared/i18n/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Zap,
} from 'lucide-react';
import type {
  BambooCapabilitiesInput,
  GetConfigSummaryResponse__Output,
  GetPlatformAICapabilityStatusResponse__Output,
  ModelProviderSummary__Output,
  PlatformAIActivityEntry__Output,
  TestCapabilityModelResponse__Output,
} from '@shared/types/index';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { AiBrandIcon } from '@/components/icons';
import { Badge, Button } from '@/components/ui';
import { rememberDraftModelPreference } from '@/features/composer/providerCatalog';
import { formatDurationMs, formatRelativeTime, formatTokenCount } from '@/lib/format';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { getSettingsScopedClient } from '../settingsTargetNode';
import {
  SettingsCheckbox,
  SettingsGroupCard,
  SettingsRow,
  SettingsSegmentedControl,
  SettingsSwitch,
} from './SettingRow';
import {
  SettingsSelect,
  type SettingsSelectGroup,
  type SettingsSelectOption,
} from './SettingsSelect';
import {
  formatPlatformActivityStatusMeta,
  formatPlatformActivityTriggerLabel,
  formatPlatformCapabilityLabel,
  getBambooThinkingOptions,
  isConfigRpcUnimplemented,
  isProviderReady,
  normalizeBambooThinkingLevel,
  resolveSupportedPlatformCapabilityFeatures,
  type BambooThinkingLevel,
} from './modelProviderUtils';

// ==============================
// 导出组件属性契约
// ==============================

/** {@link BambooControlCard} 组件输入属性。 */
export interface BambooControlCardProps {
  /** 当前活跃节点稳定键，用于跨节点切换竞态保护。 */
  readonly nodeKey: string;
  /** 当前节点脱敏配置摘要（加载中或失败时为 `null`）。 */
  readonly summary: GetConfigSummaryResponse__Output | null;
  /** 摘要是否正在初次加载。 */
  readonly loading?: boolean;
  /** 是否处于搜索命中聚焦态。 */
  readonly focused?: boolean;
  /** 点击「添加服务商」快捷引导按钮时的回调。 */
  readonly onOpenAddProvider: () => void;
  /** 任意配置写入成功后的同步刷新回调。 */
  readonly onConfigMutated: (nextSummary?: GetConfigSummaryResponse__Output) => void;
}

// ==============================
// 私有试测结果状态类型
// ==============================

interface CapabilityTestResultState {
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly message: string;
  readonly detail?: string;
}

// ==============================
// 导出 Bamboo 双角色总控卡组件
// ==============================

/**
 * `[Renderer]` Bamboo 对话角色与平台内置高阶能力双角色总控卡组件。
 */
export const BambooControlCard: React.FC<BambooControlCardProps> = ({
  nodeKey,
  summary,
  loading = false,
  focused = false,
  onOpenAddProvider,
  onConfigMutated,
}) => {
  const { t } = useAppTranslation('settings');
  const pushToast = useUiStore((s) => s.pushToast);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);

  const [savingChatToggle, setSavingChatToggle] = React.useState(false);
  const [savingChatDefaults, setSavingChatDefaults] = React.useState(false);
  const [savingThinkingLevel, setSavingThinkingLevel] = React.useState(false);
  const [savingCapabilities, setSavingCapabilities] = React.useState(false);
  const [unsupportedNotice, setUnsupportedNotice] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const [testingCapabilityModel, setTestingCapabilityModel] = React.useState(false);
  const [capabilityTestResult, setCapabilityTestResult] =
    React.useState<CapabilityTestResultState | null>(null);
  const [testRpcUnsupported, setTestRpcUnsupported] = React.useState(false);

  const [activityOpen, setActivityOpen] = React.useState(false);
  const [loadingActivity, setLoadingActivity] = React.useState(false);
  const [activityError, setActivityError] = React.useState<string | null>(null);
  const [activityUnsupported, setActivityUnsupported] = React.useState(false);
  const [activityStatus, setActivityStatus] =
    React.useState<GetPlatformAICapabilityStatusResponse__Output | null>(null);

  // BUG 0111：严格分离节点失效代次与各独立异步槽位 token，并发操作与切节点互不踩踏。
  const mountedRef = React.useRef(true);
  const nodeEpochRef = React.useRef(0);
  const chatToggleGenRef = React.useRef(0);
  const chatDefaultsGenRef = React.useRef(0);
  const thinkingLevelGenRef = React.useRef(0);
  const capabilitiesGenRef = React.useRef(0);
  const testGenRef = React.useRef(0);
  const activityGenRef = React.useRef(0);
  const activeNodeKeyRef = React.useRef(nodeKey);

  React.useEffect(() => {
    mountedRef.current = true;
    activeNodeKeyRef.current = nodeKey;
    nodeEpochRef.current += 1;
    setSavingChatToggle(false);
    setSavingChatDefaults(false);
    setSavingThinkingLevel(false);
    setSavingCapabilities(false);
    setUnsupportedNotice(false);
    setActionError(null);
    setTestingCapabilityModel(false);
    setCapabilityTestResult(null);
    setTestRpcUnsupported(false);
    setActivityOpen(false);
    setLoadingActivity(false);
    setActivityError(null);
    setActivityUnsupported(false);
    setActivityStatus(null);
    return () => {
      mountedRef.current = false;
      nodeEpochRef.current += 1;
    };
  }, [nodeKey]);

  const readyProviders = React.useMemo<ModelProviderSummary__Output[]>(() => {
    const list = summary?.providers ?? [];
    return list.filter(isProviderReady);
  }, [summary]);

  const modelGroups = React.useMemo<readonly SettingsSelectGroup[]>(
    () =>
      readyProviders.map((provider) => ({
        id: provider.providerId,
        label: provider.displayName || provider.providerId,
        icon: (
          <AiBrandIcon
            brand={provider.presetId || undefined}
            providerId={provider.providerId}
            fallbackName={provider.displayName || provider.providerId}
            size={13}
          />
        ),
        options: (provider.models ?? []).map((model) => ({
          value: `${provider.providerId}::${model.id}`,
          label: model.name || model.id,
          description: model.name && model.name !== model.id ? model.id : undefined,
        })),
      })),
    [readyProviders],
  );

  const hasReadyProvider = readyProviders.length > 0;

  const readyModelKeys = React.useMemo(() => {
    const set = new Set<string>();
    for (const provider of readyProviders) {
      for (const model of provider.models ?? []) {
        set.add(`${provider.providerId}::${model.id}`);
      }
    }
    return set;
  }, [readyProviders]);

  const bambooHarness = React.useMemo(
    () => (summary?.harnesses ?? []).find((h) => h.kind === 'HARNESS_KIND_BAMBOO') ?? null,
    [summary],
  );

  // 未显式配置 harnesses.bamboo 时默认视为启用（存在可用服务商后即可直接对话）
  const chatEnabled = bambooHarness ? Boolean(bambooHarness.enabled) : true;

  const capConfig = summary?.bambooCapabilities ?? null;
  const capEnabled = Boolean(capConfig?.enabled);
  const capOutputLocale: AiOutputLocalePreference = normalizeAiOutputLocalePreference(
    capConfig?.outputLocale,
  );
  const aiOutputLocaleOptions = React.useMemo<readonly SettingsSelectOption[]>(
    () => [
      { value: 'follow_ui', label: t('aiOutputLocale.options.follow_ui') },
      { value: 'zh-CN', label: t('aiOutputLocale.options.zh-CN') },
      { value: 'en-US', label: t('aiOutputLocale.options.en-US') },
    ],
    [t],
  );
  const capFeatures = React.useMemo<Record<string, boolean>>(
    () => ({ ...(capConfig?.features ?? {}) }),
    [capConfig],
  );

  const chatCompositeValue =
    summary?.defaultProvider && summary?.defaultModel
      ? `${summary.defaultProvider}::${summary.defaultModel}`
      : '';
  const chatModelInvalid =
    hasReadyProvider && Boolean(chatCompositeValue) && !readyModelKeys.has(chatCompositeValue);

  const capCompositeValue =
    capConfig?.providerId && capConfig?.modelId
      ? `${capConfig.providerId}::${capConfig.modelId}`
      : '';
  const capModelInvalid =
    hasReadyProvider && Boolean(capCompositeValue) && !readyModelKeys.has(capCompositeValue);

  React.useEffect(() => {
    setCapabilityTestResult(null);
  }, [capCompositeValue]);

  const visibleCapabilityFeatures = React.useMemo(
    () => resolveSupportedPlatformCapabilityFeatures(summary, t),
    [summary, t],
  );
  const thinkingOptions = React.useMemo(() => getBambooThinkingOptions(t), [t]);
  const hasDeclaredPlatformCapabilities = (summary?.supportedPlatformCapabilities?.length ?? 0) > 0;
  const showUnconfiguredFeaturePreview =
    hasDeclaredPlatformCapabilities || summary?.bambooAssistanceSupported === true;
  const capModelReady = Boolean(capCompositeValue) && readyModelKeys.has(capCompositeValue);
  const showTestButton = hasDeclaredPlatformCapabilities && !testRpcUnsupported;
  const recentActivities: readonly PlatformAIActivityEntry__Output[] =
    activityStatus?.recentActivities ?? [];
  const showActivityDisclosure =
    hasDeclaredPlatformCapabilities &&
    !activityUnsupported &&
    (capEnabled || Boolean(capabilityTestResult) || recentActivities.length > 0);
  const thinkingLevel = normalizeBambooThinkingLevel(summary?.defaultThinkingLevel);

  const readinessStatus = React.useMemo<{
    readonly label: string;
    readonly variant: 'default' | 'amber' | 'muted';
  }>(() => {
    if (!hasReadyProvider) {
      return { label: t('components.bamboo.statusPendingProvider'), variant: 'amber' };
    }
    if (chatEnabled || capEnabled) {
      return { label: t('components.bamboo.statusReady'), variant: 'default' };
    }
    return { label: t('components.bamboo.statusDisabled'), variant: 'muted' };
  }, [capEnabled, chatEnabled, hasReadyProvider, t]);

  const buildCurrentCapabilitiesPatch = React.useCallback(
    (patch: Partial<BambooCapabilitiesInput>): BambooCapabilitiesInput => ({
      enabled: patch.enabled !== undefined ? patch.enabled : capEnabled,
      providerId: patch.providerId !== undefined ? patch.providerId : capConfig?.providerId ?? '',
      modelId: patch.modelId !== undefined ? patch.modelId : capConfig?.modelId ?? '',
      thinkingLevel:
        patch.thinkingLevel !== undefined ? patch.thinkingLevel : capConfig?.thinkingLevel ?? '',
      features: patch.features !== undefined ? patch.features : { ...capFeatures },
      outputLocale:
        patch.outputLocale !== undefined ? patch.outputLocale : capConfig?.outputLocale ?? '',
    }),
    [
      capConfig?.modelId,
      capConfig?.outputLocale,
      capConfig?.providerId,
      capConfig?.thinkingLevel,
      capEnabled,
      capFeatures,
    ],
  );

  const handleToggleChatEnabled = React.useCallback(
    async (nextEnabled: boolean) => {
      const epoch = nodeEpochRef.current;
      const token = ++chatToggleGenRef.current;
      const expectedNode = activeNodeKeyRef.current;
      const isStale = () =>
        !mountedRef.current ||
        nodeEpochRef.current !== epoch ||
        chatToggleGenRef.current !== token ||
        activeNodeKeyRef.current !== expectedNode;
      setSavingChatToggle(true);
      setActionError(null);
      try {
        await getSettingsScopedClient(expectedNode).updateHarnessConfig({
          kind: 'HARNESS_KIND_BAMBOO',
          enabled: nextEnabled,
        });
        if (isStale()) return;
        pushToast(
          nextEnabled
            ? t('components.bamboo.toastChatEnabled')
            : t('components.bamboo.toastChatDisabled'),
          'info',
        );
        onConfigMutated();
      } catch (err) {
        if (isStale()) return;
        if (isConfigRpcUnimplemented(err)) {
          setUnsupportedNotice(true);
        } else {
          setActionError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!isStale()) {
          setSavingChatToggle(false);
        }
      }
    },
    [onConfigMutated, pushToast, t],
  );

  const handleSelectChatModel = React.useCallback(
    async (composite: string) => {
      const sepIndex = composite.indexOf('::');
      if (sepIndex <= 0) return;
      const defaultProvider = composite.slice(0, sepIndex);
      const defaultModel = composite.slice(sepIndex + 2);

      const epoch = nodeEpochRef.current;
      const token = ++chatDefaultsGenRef.current;
      const expectedNode = activeNodeKeyRef.current;
      const isStale = () =>
        !mountedRef.current ||
        nodeEpochRef.current !== epoch ||
        chatDefaultsGenRef.current !== token ||
        activeNodeKeyRef.current !== expectedNode;
      setSavingChatDefaults(true);
      setActionError(null);
      try {
        const updated = await getSettingsScopedClient(expectedNode).updateSettings({
          defaultProvider,
          defaultModel,
        });
        if (isStale()) return;
        rememberDraftModelPreference('bamboo', `${defaultProvider}::${defaultModel}`, expectedNode, {
          rememberProvider: false,
        });
        onConfigMutated(updated);
      } catch (err) {
        if (isStale()) return;
        if (isConfigRpcUnimplemented(err)) {
          setUnsupportedNotice(true);
        } else {
          setActionError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!isStale()) {
          setSavingChatDefaults(false);
        }
      }
    },
    [onConfigMutated],
  );

  const handleSelectThinkingLevel = React.useCallback(
    async (nextLevel: BambooThinkingLevel) => {
      const epoch = nodeEpochRef.current;
      const token = ++thinkingLevelGenRef.current;
      const expectedNode = activeNodeKeyRef.current;
      const isStale = () =>
        !mountedRef.current ||
        nodeEpochRef.current !== epoch ||
        thinkingLevelGenRef.current !== token ||
        activeNodeKeyRef.current !== expectedNode;
      setSavingThinkingLevel(true);
      setActionError(null);
      try {
        const updated = await getSettingsScopedClient(expectedNode).updateSettings({
          defaultThinkingLevel: nextLevel,
        });
        if (isStale()) return;
        onConfigMutated(updated);
      } catch (err) {
        if (isStale()) return;
        if (isConfigRpcUnimplemented(err)) {
          setUnsupportedNotice(true);
        } else {
          setActionError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!isStale()) {
          setSavingThinkingLevel(false);
        }
      }
    },
    [onConfigMutated],
  );

  const commitCapabilitiesPatch = React.useCallback(
    async (patch: Partial<BambooCapabilitiesInput>, successToast?: string) => {
      const epoch = nodeEpochRef.current;
      const token = ++capabilitiesGenRef.current;
      const expectedNode = activeNodeKeyRef.current;
      const isStale = () =>
        !mountedRef.current ||
        nodeEpochRef.current !== epoch ||
        capabilitiesGenRef.current !== token ||
        activeNodeKeyRef.current !== expectedNode;
      setSavingCapabilities(true);
      setActionError(null);
      try {
        const updated = await getSettingsScopedClient(expectedNode).updateSettings({
          bambooCapabilities: buildCurrentCapabilitiesPatch(patch),
        });
        if (isStale()) return;
        if (successToast) {
          pushToast(successToast, 'info');
        }
        onConfigMutated(updated);
      } catch (err) {
        if (isStale()) return;
        if (isConfigRpcUnimplemented(err)) {
          setUnsupportedNotice(true);
        } else {
          setActionError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!isStale()) {
          setSavingCapabilities(false);
        }
      }
    },
    [buildCurrentCapabilitiesPatch, onConfigMutated, pushToast],
  );

  const handleSelectCapModel = React.useCallback(
    (composite: string) => {
      if (!composite) {
        void commitCapabilitiesPatch({ providerId: '', modelId: '' });
        return;
      }
      const sepIndex = composite.indexOf('::');
      if (sepIndex <= 0) return;
      void commitCapabilitiesPatch({
        providerId: composite.slice(0, sepIndex),
        modelId: composite.slice(sepIndex + 2),
      });
    },
    [commitCapabilitiesPatch],
  );

  const handleToggleCapFeature = React.useCallback(
    (key: string, nextChecked: boolean) => {
      void commitCapabilitiesPatch({
        features: {
          ...capFeatures,
          [key]: nextChecked,
        },
      });
    },
    [capFeatures, commitCapabilitiesPatch],
  );

  const handleSelectOutputLocale = React.useCallback(
    (nextLocale: string) => {
      if (!isAiOutputLocalePreference(nextLocale)) return;
      void commitCapabilitiesPatch({ outputLocale: nextLocale });
    },
    [commitCapabilitiesPatch],
  );

  const loadCapabilityActivity = React.useCallback(async () => {
    const epoch = nodeEpochRef.current;
    const token = ++activityGenRef.current;
    const expectedNode = activeNodeKeyRef.current;
    const isStale = () =>
      !mountedRef.current ||
      nodeEpochRef.current !== epoch ||
      activityGenRef.current !== token ||
      activeNodeKeyRef.current !== expectedNode;
    const client = getSettingsScopedClient(expectedNode);
    if (typeof client.getPlatformAICapabilityStatus !== 'function') {
      setActivityUnsupported(true);
      setActivityOpen(false);
      return;
    }
    setLoadingActivity(true);
    setActivityError(null);
    try {
      const status = await client.getPlatformAICapabilityStatus();
      if (isStale()) return;
      setActivityStatus(status);
    } catch (err) {
      if (isStale()) return;
      if (isConfigRpcUnimplemented(err)) {
        setActivityUnsupported(true);
        setActivityOpen(false);
      } else {
        const presented = presentError(err);
        setActivityError(presented.message || t('components.bamboo.activityLoadErrorFallback'));
      }
    } finally {
      if (!isStale()) {
        setLoadingActivity(false);
      }
    }
  }, [t]);

  const handleToggleActivityOpen = React.useCallback(() => {
    const next = !activityOpen;
    setActivityOpen(next);
    if (next) {
      void loadCapabilityActivity();
    }
  }, [activityOpen, loadCapabilityActivity]);

  const handleTestCapabilityModel = React.useCallback(async () => {
    if (!capModelReady || !capConfig?.providerId || !capConfig?.modelId) return;
    const epoch = nodeEpochRef.current;
    const token = ++testGenRef.current;
    const expectedNode = activeNodeKeyRef.current;
    const isStale = () =>
      !mountedRef.current ||
      nodeEpochRef.current !== epoch ||
      testGenRef.current !== token ||
      activeNodeKeyRef.current !== expectedNode;
    const client = getSettingsScopedClient(expectedNode);
    if (typeof client.testCapabilityModel !== 'function') {
      setTestRpcUnsupported(true);
      return;
    }
    setTestingCapabilityModel(true);
    setCapabilityTestResult(null);
    try {
      const resp: TestCapabilityModelResponse__Output = await client.testCapabilityModel({
        providerId: capConfig.providerId,
        modelId: capConfig.modelId,
      });
      if (isStale()) return;
      const latencyNum = Number(resp.latencyMs ?? 0);
      const safeLatency = Number.isFinite(latencyNum) && latencyNum >= 0 ? Math.round(latencyNum) : 0;
      if (resp.ok) {
        setCapabilityTestResult({
          ok: true,
          latencyMs: safeLatency,
          message: resp.message || t('components.bamboo.testSuccess'),
        });
      } else {
        const detailParts = [
          resp.errorCode
            ? t('components.bamboo.testErrorCode', { code: resp.errorCode })
            : '',
          resp.detail?.trim() ?? '',
        ]
          .filter(Boolean)
          .join('\n');
        setCapabilityTestResult({
          ok: false,
          latencyMs: safeLatency,
          message: resp.message || t('components.bamboo.testFailedFallback'),
          detail: detailParts || undefined,
        });
      }
      if (activityOpen) {
        void loadCapabilityActivity();
      }
    } catch (err) {
      if (isStale()) return;
      if (isConfigRpcUnimplemented(err)) {
        setTestRpcUnsupported(true);
        setCapabilityTestResult(null);
      } else {
        const presented = presentError(err);
        setCapabilityTestResult({
          ok: false,
          latencyMs: 0,
          message: presented.message || t('components.bamboo.testExceptionFallback'),
          detail: presented.detail || undefined,
        });
      }
    } finally {
      if (!isStale()) {
        setTestingCapabilityModel(false);
      }
    }
  }, [activityOpen, capConfig?.modelId, capConfig?.providerId, capModelReady, loadCapabilityActivity, t]);

  const activityCollapseMotionClass =
    resolvedMotionMode === 'off'
      ? ''
      : resolvedMotionMode === 'reduced'
        ? 'transition-opacity duration-100 ease-out'
        : 'transition-[grid-template-rows,opacity] duration-200 ease-out';

  return (
    <SettingsGroupCard
      rowId="settings-row-bamboo-control"
      focused={focused}
      dataSlot="settings-bamboo-control-card"
      title={
        <div className="flex items-center gap-2">
          <AiBrandIcon providerId="bamboo" size={16} />
          <span>{t('components.bamboo.title')}</span>
        </div>
      }
      description={t('components.bamboo.description')}
      headerRight={
        <Badge data-slot="bamboo-readiness-badge" variant={readinessStatus.variant}>
          {readinessStatus.label}
        </Badge>
      }
    >
      {unsupportedNotice ? (
        <div
          role="status"
          data-slot="bamboo-control-unsupported"
          className="rounded-lg border border-border/60 bg-secondary/35 px-4 py-3 text-[12px] text-muted-foreground"
        >
          {t('components.bamboo.unsupportedNotice')}
        </div>
      ) : null}

      {actionError ? (
        <div
          role="alert"
          data-slot="bamboo-control-error"
          className="space-y-1.5 rounded-lg border border-destructive/30 bg-destructive/8 px-4 py-3 text-[12px] text-foreground"
        >
          <div className="flex items-center gap-1.5 font-medium text-destructive">
            <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>{t('components.bamboo.saveErrorTitle')}</span>
          </div>
          <details className="text-[11.5px] text-muted-foreground">
            <summary className="cursor-pointer select-none hover:text-foreground">
              {t('components.bamboo.viewDetails')}
            </summary>
            <pre className="mt-1.5 max-h-20 select-text overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
              <ErrorMessage error={actionError} />
            </pre>
          </details>
        </div>
      ) : null}

      {loading && !summary ? (
        <div
          data-slot="bamboo-control-loading"
          className="space-y-2.5 rounded-lg border border-border/60 bg-secondary/30 p-4"
        >
          <div className="h-4 w-44 animate-pulse rounded bg-muted" />
          <div className="h-3.5 w-72 animate-pulse rounded bg-muted/70" />
        </div>
      ) : !hasReadyProvider ? (
        <div
          data-slot="bamboo-unconfigured-guide"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/65 bg-card/60 p-4"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-amber/12 text-amber">
              <Sparkles className="size-4" strokeWidth={1.75} />
            </span>
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-foreground">
                {t('components.bamboo.unconfiguredTitle')}
              </div>
              <div className="mt-0.5 text-[12px] text-muted-foreground">
                {t('components.bamboo.unconfiguredDesc')}
              </div>
            </div>
          </div>
          <Button
            size="sm"
            data-slot="bamboo-add-provider-cta"
            onClick={onOpenAddProvider}
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
            <span>{t('components.bamboo.addProviderCta')}</span>
          </Button>
          {showUnconfiguredFeaturePreview && visibleCapabilityFeatures.length > 0 && (
            <fieldset
              disabled
              className="w-full space-y-2 border-t border-border/60 pt-3 text-[12px] text-muted-foreground"
            >
              <legend className="mb-1.5">{t('components.bamboo.unconfiguredLegend')}</legend>
              {visibleCapabilityFeatures.map(({ key, label }) => (
                <label
                  key={key}
                  data-slot={`bamboo-capability-feature-${key}`}
                  className="flex items-center gap-2"
                >
                  <SettingsCheckbox checked={capFeatures[key] === true} readOnly disabled />
                  <span>{label}</span>
                </label>
              ))}
            </fieldset>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {/* 角色 A：作为对话智能体使用 */}
          <SettingsRow
            dataSlot="bamboo-chat-role-row"
            title={t('components.bamboo.chatRoleTitle')}
            description={t('components.bamboo.chatRoleDesc')}
          >
            <SettingsSwitch
              checked={chatEnabled}
              disabled={savingChatToggle}
              onCheckedChange={(next) => void handleToggleChatEnabled(next)}
              ariaLabel={t('components.bamboo.chatRoleTitle')}
              dataSlot="bamboo-chat-enabled-switch"
            />
          </SettingsRow>

          <div
            data-slot="bamboo-chat-defaults-panel"
            className="space-y-3 rounded-lg border border-border/60 bg-secondary/30 p-3.5"
          >
            {chatModelInvalid ? (
              <div
                role="status"
                data-slot="bamboo-chat-model-invalid"
                className="flex items-center gap-2 rounded-lg border border-amber/35 bg-amber/10 px-3 py-2 text-[12px] text-foreground"
              >
                <AlertTriangle className="size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
                <span>{t('components.bamboo.modelInvalid')}</span>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-foreground">
                  {t('components.bamboo.chatDefaultModelLabel')}
                </span>
                <SettingsSelect
                  dataSlot="bamboo-chat-model-select"
                  ariaLabel={t('components.bamboo.chatDefaultModelLabel')}
                  disabled={savingChatDefaults}
                  value={chatModelInvalid ? '' : chatCompositeValue}
                  placeholder={t('components.bamboo.chatDefaultModelPlaceholder')}
                  groups={modelGroups}
                  align="start"
                  searchPlaceholder={t('components.bamboo.chatModelSearchPlaceholder')}
                  onValueChange={(next) => void handleSelectChatModel(next)}
                  className="h-8.5 w-full"
                  contentClassName="w-[300px]"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-foreground">
                  {t('components.bamboo.thinkingLevelLabel')}
                </span>
                <div>
                  <SettingsSegmentedControl
                    value={thinkingLevel}
                    options={thinkingOptions}
                    disabled={savingThinkingLevel}
                    onChange={(next) => void handleSelectThinkingLevel(next)}
                    ariaLabel={t('components.bamboo.thinkingLevelLabel')}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 角色 B：作为平台内置高阶能力 */}
          <SettingsRow
            dataSlot="bamboo-capabilities-role-row"
            title={t('components.bamboo.capabilitiesRoleTitle')}
            description={t('components.bamboo.capabilitiesRoleDesc')}
          >
            <SettingsSwitch
              checked={capEnabled}
              disabled={savingCapabilities}
              onCheckedChange={(next) =>
                void commitCapabilitiesPatch(
                  { enabled: next },
                  next
                    ? t('components.bamboo.toastCapabilitiesEnabled')
                    : t('components.bamboo.toastCapabilitiesDisabled'),
                )
              }
              ariaLabel={t('components.bamboo.capabilitiesRoleTitle')}
              dataSlot="bamboo-capabilities-enabled-switch"
            />
          </SettingsRow>

          <div
            data-slot="bamboo-capabilities-detail-panel"
            className="space-y-3.5 rounded-lg border border-border/60 bg-secondary/30 p-3.5"
          >
            {capModelInvalid ? (
              <div
                role="status"
                data-slot="bamboo-capabilities-model-invalid"
                className="flex items-center gap-2 rounded-lg border border-amber/35 bg-amber/10 px-3 py-2 text-[12px] text-foreground"
              >
                <AlertTriangle className="size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
                <span>{t('components.bamboo.modelInvalid')}</span>
              </div>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-[12px] font-medium text-foreground">
                  {t('components.bamboo.capabilityModelLabel')}
                </span>
                <span className="text-[11.5px] text-muted-foreground">
                  {t('components.bamboo.capabilityModelHint')}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <SettingsSelect
                  dataSlot="bamboo-capabilities-model-select"
                  ariaLabel={t('components.bamboo.capabilityModelLabel')}
                  disabled={savingCapabilities}
                  value={capModelInvalid ? '' : capCompositeValue}
                  placeholder={t('components.bamboo.capabilityModelPlaceholder')}
                  groups={modelGroups}
                  align="start"
                  searchPlaceholder={t('components.bamboo.capabilityModelSearchPlaceholder')}
                  onValueChange={handleSelectCapModel}
                  className="h-8.5 min-w-0 flex-1"
                  contentClassName="w-[320px]"
                />
                {showTestButton ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-slot="bamboo-capability-test-btn"
                    disabled={!capModelReady || savingCapabilities || testingCapabilityModel}
                    onClick={() => void handleTestCapabilityModel()}
                    className="h-8.5 shrink-0"
                  >
                    {testingCapabilityModel ? (
                      <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <Zap className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                    )}
                    <span>
                      {testingCapabilityModel
                        ? t('components.bamboo.testingButton')
                        : t('components.bamboo.testButton')}
                    </span>
                  </Button>
                ) : null}
              </div>

              {capabilityTestResult?.ok ? (
                <div
                  role="status"
                  data-slot="bamboo-capability-test-ok"
                  className="flex items-center gap-1.5 text-[12px] text-emphasis"
                >
                  <CheckCircle2 className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="font-mono tabular-nums">
                    {t('components.bamboo.testOkWithLatency', {
                      latencyMs: capabilityTestResult.latencyMs,
                    })}
                  </span>
                </div>
              ) : capabilityTestResult ? (
                <div
                  role="alert"
                  data-slot="bamboo-capability-test-error"
                  className="space-y-1.5 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-foreground"
                >
                  <div className="flex items-center gap-1.5 font-medium text-destructive">
                    <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    <span>
                      {t('components.bamboo.testFailedWithMessage', {
                        message: capabilityTestResult.message,
                      })}
                    </span>
                  </div>
                  {capabilityTestResult.detail ? (
                    <details className="text-[11.5px] text-muted-foreground">
                      <summary className="cursor-pointer select-none hover:text-foreground">
                        {t('components.bamboo.viewDetails')}
                      </summary>
                      <pre className="mt-1.5 max-h-24 select-text overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
                        {capabilityTestResult.detail}
                      </pre>
                    </details>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div
              data-slot="bamboo-capabilities-output-locale-row"
              data-settings-row-id="settings-row-ai-output-locale"
              className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-3"
            >
              <div className="min-w-0 flex-1 basis-44">
                <div className="text-[12px] font-medium text-foreground">
                  {t('aiOutputLocale.title')}
                </div>
                <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                  {t('aiOutputLocale.description')}
                </p>
              </div>
              <SettingsSelect
                dataSlot="bamboo-capabilities-output-locale-select"
                ariaLabel={t('aiOutputLocale.title')}
                disabled={savingCapabilities}
                value={capOutputLocale}
                options={aiOutputLocaleOptions}
                onValueChange={handleSelectOutputLocale}
                className="h-8.5 min-w-[164px]"
              />
            </div>

            <div className="space-y-2">
              <div className="text-[12px] font-medium text-foreground">
                {t('components.bamboo.capabilityFeaturesLabel')}
              </div>
              <p
                data-slot="bamboo-capabilities-disclosure"
                className="text-[12px] text-muted-foreground"
              >
                {capModelReady
                  ? t('components.bamboo.capabilityDisclosureReady', {
                      providerId: capConfig?.providerId,
                      modelId: capConfig?.modelId,
                    })
                  : t('components.bamboo.capabilityDisclosureMissing')}
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {visibleCapabilityFeatures.map((feature) => {
                  const checked = capFeatures[feature.key] === true;
                  const disabledByMissingModel = !capModelReady && !checked;
                  const disabled = savingCapabilities || disabledByMissingModel;
                  return (
                    <label
                      key={feature.key}
                      data-slot={`bamboo-capability-feature-${feature.key}`}
                      className={cn(
                        'flex items-start gap-2.5 rounded-lg border border-border/75 bg-background/80 px-3 py-2.5 tx-fast',
                        disabled
                          ? 'cursor-not-allowed opacity-65'
                          : 'cursor-pointer hover:border-emphasis/40 hover:bg-background',
                      )}
                    >
                      <SettingsCheckbox
                        checked={checked}
                        disabled={disabled}
                        onChange={(e) => handleToggleCapFeature(feature.key, e.target.checked)}
                        className="mt-0.5"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[12.5px] font-medium text-foreground">
                          {feature.label}
                        </span>
                        <span className="block text-[11.5px] text-muted-foreground">
                          {feature.description}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            {showActivityDisclosure ? (
              <div
                data-slot="bamboo-capability-activity-section"
                className="rounded-lg bg-background/60 px-3 py-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    data-slot="bamboo-capability-activity-toggle"
                    aria-expanded={activityOpen}
                    onClick={handleToggleActivityOpen}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-[12px] font-medium text-foreground tx-fast hover:text-emphasis"
                  >
                    <ChevronDown
                      className={cn(
                        'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ease-out',
                        !activityOpen && '-rotate-90',
                      )}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <Activity
                      className="size-3.5 shrink-0 text-muted-foreground"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <span>{t('components.bamboo.activityTitle')}</span>
                    {activityStatus ? (
                      <span className="font-mono text-[11px] font-normal text-muted-foreground tabular-nums">
                        {t('components.bamboo.activityCount', { count: recentActivities.length })}
                      </span>
                    ) : null}
                  </button>
                  {activityOpen ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-slot="bamboo-capability-activity-refresh"
                      disabled={loadingActivity}
                      onClick={() => void loadCapabilityActivity()}
                      className="h-7 shrink-0 px-2 text-[11.5px]"
                    >
                      <RefreshCw
                        className={cn('size-3', loadingActivity && 'animate-spin')}
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                      <span>
                        {loadingActivity
                          ? t('components.bamboo.activityRefreshing')
                          : t('components.bamboo.activityRefresh')}
                      </span>
                    </Button>
                  ) : null}
                </div>

                <div
                  data-slot="bamboo-capability-activity-collapse"
                  aria-hidden={!activityOpen}
                  className={cn(
                    'grid',
                    activityCollapseMotionClass,
                    activityOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
                  )}
                >
                  <div className="overflow-hidden">
                    <div
                      data-slot="bamboo-capability-activity-panel"
                      className="mt-2.5 space-y-1.5"
                    >
                      {loadingActivity && !activityStatus ? (
                        <div
                          data-slot="bamboo-capability-activity-loading"
                          className="flex items-center gap-1.5 py-2 text-[12px] text-muted-foreground"
                        >
                          <Loader2
                            className="size-3.5 animate-spin"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                          <span>{t('components.bamboo.activityLoading')}</span>
                        </div>
                      ) : activityError ? (
                        <div
                          role="alert"
                          data-slot="bamboo-capability-activity-error"
                          className="flex items-center justify-between gap-2 rounded-md border border-destructive/25 bg-destructive/8 px-2.5 py-2 text-[12px] text-destructive"
                        >
                          <span>{activityError}</span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void loadCapabilityActivity()}
                            className="h-6 px-2 text-[11.5px]"
                          >
                            {t('components.bamboo.retry')}
                          </Button>
                        </div>
                      ) : recentActivities.length === 0 ? (
                        <div
                          data-slot="bamboo-capability-activity-empty"
                          className="py-2 text-[12px] text-muted-foreground"
                        >
                          {t('components.bamboo.activityEmpty')}
                        </div>
                      ) : (
                        <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-0.5">
                          {recentActivities.slice(0, 20).map((entry, idx) => {
                            const statusMeta = formatPlatformActivityStatusMeta(entry.status, t);
                            const latencyNum = Number(entry.latencyMs ?? 0);
                            const latencyText =
                              Number.isFinite(latencyNum) && latencyNum > 0
                                ? formatDurationMs(latencyNum)
                                : '';
                            const inputTokens = Number(entry.inputTokens ?? 0);
                            const outputTokens = Number(entry.outputTokens ?? 0);
                            const hasTokens =
                              (Number.isFinite(inputTokens) && inputTokens > 0) ||
                              (Number.isFinite(outputTokens) && outputTokens > 0);
                            const modelLabel =
                              entry.providerId && entry.modelId
                                ? `${entry.providerId} / ${entry.modelId}`
                                : entry.modelId || entry.providerId || '';
                            const timeLabel = formatRelativeTime(
                              Number(entry.timestampUnixMs ?? 0),
                            );
                            const includedFeatures = Array.isArray(entry.includedFeatures)
                              ? entry.includedFeatures.filter((item) => item.trim().length > 0)
                              : [];
                            return (
                              <li
                                key={entry.id || `${entry.feature}-${entry.timestampUnixMs}-${idx}`}
                                data-slot="bamboo-capability-activity-item"
                                className="space-y-1 rounded-md bg-secondary/45 px-2.5 py-2 text-[11.5px]"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                    <span className="font-medium text-foreground">
                                      {formatPlatformCapabilityLabel(entry.feature, t)}
                                    </span>
                                    <Badge
                                      variant={statusMeta.variant}
                                      className="px-1.5 py-0 text-[10.5px]"
                                    >
                                      {statusMeta.label}
                                    </Badge>
                                    <span className="text-[11px] text-muted-foreground">
                                      {formatPlatformActivityTriggerLabel(entry.trigger, t)}
                                    </span>
                                    {includedFeatures.length > 0 ? (
                                      <span
                                        data-slot="bamboo-capability-activity-subfeatures"
                                        className="flex flex-wrap items-center gap-1"
                                      >
                                        {includedFeatures.map((subKey) => (
                                          <span
                                            key={subKey}
                                            className="rounded-sm bg-background/80 px-1.5 py-0.5 text-[10px] text-muted-foreground"
                                          >
                                            {formatPlatformCapabilityLabel(subKey, t)}
                                          </span>
                                        ))}
                                      </span>
                                    ) : null}
                                  </div>
                                  <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                                    {timeLabel}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground">
                                  {modelLabel ? (
                                    <span className="select-text font-mono">{modelLabel}</span>
                                  ) : null}
                                  {latencyText ? (
                                    <span className="font-mono tabular-nums">
                                      {t('components.bamboo.activityLatency', { latency: latencyText })}
                                    </span>
                                  ) : null}
                                  {hasTokens ? (
                                    <span className="font-mono tabular-nums">
                                      {t('components.bamboo.activityTokens', {
                                        input: formatTokenCount(inputTokens),
                                        output: formatTokenCount(outputTokens),
                                      })}
                                    </span>
                                  ) : null}
                                </div>
                                {entry.message && entry.status !== 'ok' ? (
                                  <p
                                    className={cn(
                                      'select-text break-words text-[11px]',
                                      entry.status === 'failed'
                                        ? 'text-destructive'
                                        : 'text-muted-foreground',
                                    )}
                                  >
                                    {entry.message}
                                  </p>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </SettingsGroupCard>
  );
};
BambooControlCard.displayName = 'BambooControlCard';
