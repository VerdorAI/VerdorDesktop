/**
 * `[Renderer]` 设置页「智能体与模型」卡片一：Bamboo 内置能力与对话总控卡。
 *
 * @remarks
 * 共享同一套服务商与密钥池，分角色独立启停与路由：
 * - 角色 A：作为对话智能体使用（`HARNESS_KIND_BAMBOO` 开关 + 主力默认模型 + 默认思考深度）；
 * - 角色 B：作为平台内置高阶能力（总开关 + 推荐轻量模型 + 细粒度子能力勾选）。
 *
 * 严格遵循 `spec/0007` 条款 7（无可用服务商时隐藏不可用下拉框，仅展示温和引导与快捷按钮）
 * 以及 `incidents/0008` 切节点 `(nodeKey, requestGenRef)` 竞态守卫。
 */

import * as React from 'react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { AlertTriangle, Plus, Sparkles } from 'lucide-react';
import type {
  BambooCapabilitiesInput,
  GetConfigSummaryResponse__Output,
  ModelProviderSummary__Output,
} from '@shared/types/index';
import { AiBrandIcon } from '@/components/icons';
import { Badge, Button } from '@/components/ui';
import { rememberDraftModelPreference } from '@/features/composer/providerCatalog';
import { getVerdorClient } from '@/platform/runtime';
import { useUiStore } from '@/stores/ui.store';
import {
  SettingsGroupCard,
  SettingsRow,
  SettingsSegmentedControl,
  SettingsSwitch,
} from './SettingRow';
import {
  BAMBOO_ASSISTANCE_FEATURES,
  BAMBOO_CAPABILITY_FEATURES,
  BAMBOO_THINKING_OPTIONS,
  isConfigRpcUnimplemented,
  isProviderReady,
  normalizeBambooThinkingLevel,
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
// 导出 Bamboo 双角色总控卡组件
// ==============================

export const BambooControlCard: React.FC<BambooControlCardProps> = ({
  nodeKey,
  summary,
  loading = false,
  focused = false,
  onOpenAddProvider,
  onConfigMutated,
}) => {
  const pushToast = useUiStore((s) => s.pushToast);

  const [savingChatToggle, setSavingChatToggle] = React.useState(false);
  const [savingChatDefaults, setSavingChatDefaults] = React.useState(false);
  const [savingThinkingLevel, setSavingThinkingLevel] = React.useState(false);
  const [savingCapabilities, setSavingCapabilities] = React.useState(false);
  const [unsupportedNotice, setUnsupportedNotice] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  // BUG 0111：严格分离节点失效代次与四个独立写槽位 token，并发切换开关/模型/思考深度/高阶能力互不踩踏。
  const mountedRef = React.useRef(true);
  const nodeEpochRef = React.useRef(0);
  const chatToggleGenRef = React.useRef(0);
  const chatDefaultsGenRef = React.useRef(0);
  const thinkingLevelGenRef = React.useRef(0);
  const capabilitiesGenRef = React.useRef(0);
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
    return () => {
      mountedRef.current = false;
      nodeEpochRef.current += 1;
    };
  }, [nodeKey]);

  const readyProviders = React.useMemo<ModelProviderSummary__Output[]>(() => {
    const list = summary?.providers ?? [];
    return list.filter(isProviderReady);
  }, [summary]);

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

  const assistanceFeatures = summary?.bambooAssistanceSupported === true
    ? BAMBOO_ASSISTANCE_FEATURES
    : [];
  const capModelReady = Boolean(capCompositeValue) && readyModelKeys.has(capCompositeValue);
  const thinkingLevel = normalizeBambooThinkingLevel(summary?.defaultThinkingLevel);

  const readinessStatus = React.useMemo<{
    readonly label: string;
    readonly variant: 'default' | 'amber' | 'muted';
  }>(() => {
    if (!hasReadyProvider) {
      return { label: '待配置服务商', variant: 'amber' };
    }
    if (chatEnabled || capEnabled) {
      return { label: '已就绪', variant: 'default' };
    }
    return { label: '已停用', variant: 'muted' };
  }, [capEnabled, chatEnabled, hasReadyProvider]);

  const buildCurrentCapabilitiesPatch = React.useCallback(
    (patch: Partial<BambooCapabilitiesInput>): BambooCapabilitiesInput => ({
      enabled: patch.enabled !== undefined ? patch.enabled : capEnabled,
      providerId: patch.providerId !== undefined ? patch.providerId : capConfig?.providerId ?? '',
      modelId: patch.modelId !== undefined ? patch.modelId : capConfig?.modelId ?? '',
      thinkingLevel:
        patch.thinkingLevel !== undefined ? patch.thinkingLevel : capConfig?.thinkingLevel ?? 'off',
      features: patch.features !== undefined ? patch.features : { ...capFeatures },
    }),
    [capConfig?.modelId, capConfig?.providerId, capConfig?.thinkingLevel, capEnabled, capFeatures],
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
        await getVerdorClient().updateHarnessConfig({
          kind: 'HARNESS_KIND_BAMBOO',
          enabled: nextEnabled,
        });
        if (isStale()) return;
        pushToast(
          nextEnabled ? '已启用 Bamboo 对话智能体' : '已停用 Bamboo 对话智能体',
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
    [onConfigMutated, pushToast],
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
        const updated = await getVerdorClient().updateSettings({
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
        const updated = await getVerdorClient().updateSettings({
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
        const updated = await getVerdorClient().updateSettings({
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

  return (
    <SettingsGroupCard
      rowId="settings-row-bamboo-control"
      focused={focused}
      dataSlot="settings-bamboo-control-card"
      title={
        <div className="flex items-center gap-2">
          <AiBrandIcon providerId="bamboo" size={16} />
          <span>Bamboo 内置能力</span>
        </div>
      }
      description="配置模型服务商后，可将 Bamboo 用于日常对话，也可作为平台内置高阶能力底座。"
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
          className="px-4 py-3 text-[12px] text-muted-foreground"
        >
          当前设备服务版本暂不支持在线修改 Bamboo 配置，升级后即可直接在此管理。
        </div>
      ) : null}

      {actionError ? (
        <div
          role="alert"
          data-slot="bamboo-control-error"
          className="space-y-1.5 bg-destructive/8 px-4 py-3 text-[12px] text-foreground"
        >
          <div className="flex items-center gap-1.5 font-medium text-destructive">
            <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>保存配置时出现异常，请稍后重试</span>
          </div>
          <details className="text-[11.5px] text-muted-foreground">
            <summary className="cursor-pointer select-none hover:text-foreground">查看详情</summary>
            <pre className="mt-1.5 max-h-20 select-text overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
              <ErrorMessage error={actionError} />
            </pre>
          </details>
        </div>
      ) : null}

      {loading && !summary ? (
        <div data-slot="bamboo-control-loading" className="space-y-2.5 px-4 py-4">
          <div className="h-4 w-44 animate-pulse rounded bg-muted" />
          <div className="h-3.5 w-72 animate-pulse rounded bg-muted/70" />
        </div>
      ) : !hasReadyProvider ? (
        <div
          data-slot="bamboo-unconfigured-guide"
          className="flex flex-wrap items-center justify-between gap-3 px-4 py-4"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-amber/12 text-amber">
              <Sparkles className="size-4" strokeWidth={1.75} />
            </span>
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-foreground">
                尚未配置可用的模型服务商，添加后即可开启。
              </div>
              <div className="mt-0.5 text-[12px] text-muted-foreground">
                完成任意服务商密钥与模型配置后，即可独立启用 Bamboo 对话与内置高阶能力。
              </div>
            </div>
          </div>
          <Button
            size="sm"
            data-slot="bamboo-add-provider-cta"
            onClick={onOpenAddProvider}
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
            <span>添加服务商</span>
          </Button>
          {assistanceFeatures.length > 0 && (
            <fieldset disabled className="w-full space-y-2 text-[12px] text-muted-foreground">
              <legend>请先添加服务商并选择高阶能力模型</legend>
              {assistanceFeatures.map(({ key, label }) => (
                <label key={key} data-slot={`bamboo-capability-feature-${key}`} className="flex gap-2">
                  <input type="checkbox" checked={capFeatures[key] === true} readOnly />
                  {label}
                </label>
              ))}
            </fieldset>
          )}
        </div>
      ) : (
        <>
          {/* 角色 A：作为对话智能体使用 */}
          <SettingsRow
            dataSlot="bamboo-chat-role-row"
            title="作为对话智能体使用"
            description="在新建对话与智能体切换中直接使用 Bamboo 进行问答与编码协作"
          >
            <SettingsSwitch
              checked={chatEnabled}
              disabled={savingChatToggle}
              onCheckedChange={(next) => void handleToggleChatEnabled(next)}
              ariaLabel="作为对话智能体使用"
              dataSlot="bamboo-chat-enabled-switch"
            />
          </SettingsRow>

          <div
            data-slot="bamboo-chat-defaults-panel"
            className="space-y-3 bg-background/40 px-4 py-3.5"
          >
            {chatModelInvalid ? (
              <div
                role="status"
                data-slot="bamboo-chat-model-invalid"
                className="flex items-center gap-2 rounded-lg border border-amber/35 bg-amber/10 px-3 py-2 text-[12px] text-foreground"
              >
                <AlertTriangle className="size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
                <span>当前所选模型不可用，请重新选择</span>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-foreground">对话默认模型</span>
                <select
                  data-slot="bamboo-chat-model-select"
                  aria-label="对话默认模型"
                  disabled={savingChatDefaults}
                  value={chatModelInvalid ? '' : chatCompositeValue}
                  onChange={(e) => void handleSelectChatModel(e.target.value)}
                  className="h-8.5 w-full rounded-md border border-border bg-card px-2.5 text-[12.5px] text-foreground tx-fast focus:border-primary focus:outline-none disabled:opacity-50"
                >
                  {!chatCompositeValue || chatModelInvalid ? (
                    <option value="">请选择对话默认模型</option>
                  ) : null}
                  {readyProviders.map((provider) => (
                    <optgroup
                      key={provider.providerId}
                      label={provider.displayName || provider.providerId}
                    >
                      {provider.models.map((model) => (
                        <option
                          key={`${provider.providerId}::${model.id}`}
                          value={`${provider.providerId}::${model.id}`}
                        >
                          {model.name || model.id}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>

              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-foreground">默认思考深度</span>
                <div>
                  <SettingsSegmentedControl
                    value={thinkingLevel}
                    options={BAMBOO_THINKING_OPTIONS}
                    disabled={savingThinkingLevel}
                    onChange={(next) => void handleSelectThinkingLevel(next)}
                    ariaLabel="默认思考深度"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 角色 B：作为平台内置高阶能力 */}
          <SettingsRow
            dataSlot="bamboo-capabilities-role-row"
            title="作为平台内置高阶能力"
            description="用于自动生成会话标题、智能标签建议、摘要压缩等后台增强能力"
          >
            <SettingsSwitch
              checked={capEnabled}
              disabled={savingCapabilities}
              onCheckedChange={(next) =>
                void commitCapabilitiesPatch(
                  { enabled: next },
                  next ? '已开启平台内置高阶能力' : '已关闭平台内置高阶能力',
                )
              }
              ariaLabel="作为平台内置高阶能力"
              dataSlot="bamboo-capabilities-enabled-switch"
            />
          </SettingsRow>

          <div
            data-slot="bamboo-capabilities-detail-panel"
            className="space-y-3.5 bg-background/40 px-4 py-3.5"
          >
            {capModelInvalid ? (
              <div
                role="status"
                data-slot="bamboo-capabilities-model-invalid"
                className="flex items-center gap-2 rounded-lg border border-amber/35 bg-amber/10 px-3 py-2 text-[12px] text-foreground"
              >
                <AlertTriangle className="size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
                <span>当前所选模型不可用，请重新选择</span>
              </div>
            ) : null}

            <label className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-[12px] font-medium text-foreground">高阶能力模型</span>
                <span className="text-[11.5px] text-muted-foreground">
                  推荐选择响应快、成本低的轻量模型
                </span>
              </div>
              <select
                data-slot="bamboo-capabilities-model-select"
                aria-label="高阶能力模型"
                disabled={savingCapabilities}
                value={capModelInvalid ? '' : capCompositeValue}
                onChange={(e) => handleSelectCapModel(e.target.value)}
                className="h-8.5 w-full rounded-md border border-border bg-card px-2.5 text-[12.5px] text-foreground tx-fast focus:border-primary focus:outline-none disabled:opacity-50"
              >
                <option value="">未指定（旧能力跟随对话默认模型）</option>
                {readyProviders.map((provider) => (
                  <optgroup
                    key={provider.providerId}
                    label={provider.displayName || provider.providerId}
                  >
                    {provider.models.map((model) => (
                      <option
                        key={`${provider.providerId}::${model.id}`}
                        value={`${provider.providerId}::${model.id}`}
                      >
                        {model.name || model.id}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>

            <div className="space-y-2">
              <div className="text-[12px] font-medium text-foreground">高阶能力子项</div>
              {assistanceFeatures.length > 0 && (
                <p className="text-[12px] text-muted-foreground">
                  {capModelReady
                    ? `以下新增能力将材料发送至 ${capConfig?.providerId} / ${capConfig?.modelId}，可能产生额外费用。`
                    : '请先选择可用的高阶能力模型。新增能力不会使用对话默认模型。'}
                </p>
              )}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {[...assistanceFeatures, ...BAMBOO_CAPABILITY_FEATURES].map((feature) => {
                  const checked = capFeatures[feature.key] === true;
                  const needsModel = assistanceFeatures.some(({ key }) => key === feature.key) && !capModelReady;
                  return (
                    <label
                      key={feature.key}
                      data-slot={`bamboo-capability-feature-${feature.key}`}
                      className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border bg-card px-3 py-2 tx-fast hover:border-primary/40"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={savingCapabilities || (needsModel && !checked)}
                        onChange={(e) => handleToggleCapFeature(feature.key, e.target.checked)}
                        className="mt-0.5 size-3.5 shrink-0 accent-primary"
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
          </div>
        </>
      )}
    </SettingsGroupCard>
  );
};
BambooControlCard.displayName = 'BambooControlCard';
