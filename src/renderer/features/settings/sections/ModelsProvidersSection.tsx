/**
 * `[Renderer]` 设置悬浮大卡片「模型与服务商」独立分区（`scope: 'device'`，对应 `design/0045`）。
 *
 * @remarks
 * 从旧版「智能体与模型」长页拆分而来，专注承接：
 * 1. 默认主力模型与默认思考深度快选卡（无可用服务商时温和引导至下方添加）；
 * 2. {@link ModelProvidersCard}（Write-Only 模型服务商与 API 密钥管理卡）；
 * 3. 底部静态安全承诺提示条（零明文回显）。
 *
 * 严格遵循 `incidents/0008` 跨节点竞态守卫：活跃节点切换时通过 `key={nodeKey}` 与
 * `(activeNodeKeyRef, summaryGenRef)` 双重隔离作废迟到回包。
 */

import * as React from 'react';
import { Lock, Plus, SlidersHorizontal } from 'lucide-react';
import type {
  GetConfigSummaryResponse__Output,
  ModelProviderSummary__Output,
} from '@shared/types/index';
import { Button } from '@/components/ui';
import { AiBrandIcon } from '@/components/icons';
import { rememberDraftModelPreference } from '@/features/composer/providerCatalog';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { getSettingsScopedClient, useSettingsTargetDevice } from '../settingsTargetNode';
import { ModelProvidersCard } from '../components/ModelProvidersCard';
import {
  BAMBOO_THINKING_OPTIONS,
  isProviderReady,
  normalizeBambooThinkingLevel,
  type BambooThinkingLevel,
} from '../components/modelProviderUtils';
import {
  SettingsGroupCard,
  SettingsSectionDivider,
  SettingsSegmentedControl,
} from '../components/SettingRow';
import { SettingsSelect, type SettingsSelectGroup } from '../components/SettingsSelect';

// ==============================
// 导出属性契约与模型服务商分区组件
// ==============================

/** {@link ModelsProvidersSection} 组件输入属性。 */
export interface ModelsProvidersSectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

/**
 * `[Renderer]` 设置大卡片「模型与服务商」独立分区。
 */
export const ModelsProvidersSection: React.FC<ModelsProvidersSectionProps> = ({ focusRowId }) => {
  const { t } = useAppTranslation('settings');
  const { targetNodeId, nodeKey } = useSettingsTargetDevice();
  const pushToast = useUiStore((s) => s.pushToast);

  const [summary, setSummary] = React.useState<GetConfigSummaryResponse__Output | null>(null);
  const [summaryLoading, setSummaryLoading] = React.useState(false);
  const [summaryError, setSummaryError] = React.useState<string | null>(null);
  const [openCreateSignal, setOpenCreateSignal] = React.useState(0);
  const [savingDefaults, setSavingDefaults] = React.useState(false);

  const summaryGenRef = React.useRef(0);
  const activeNodeKeyRef = React.useRef(nodeKey);
  const targetNodeIdRef = React.useRef(targetNodeId);
  targetNodeIdRef.current = targetNodeId;

  const fetchSummary = React.useCallback(async () => {
    const gen = ++summaryGenRef.current;
    const expectedNodeKey = activeNodeKeyRef.current;
    const targetId = targetNodeIdRef.current;
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const data = await getSettingsScopedClient(targetId).getConfigSummary();
      if (summaryGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
      setSummary(data);
      useConnectionStore.getState().setConfigSummary(data, targetId ?? undefined);
    } catch (err) {
      if (summaryGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
      setSummaryError(err instanceof Error ? err.message : String(err));
    } finally {
      if (summaryGenRef.current === gen && activeNodeKeyRef.current === expectedNodeKey) {
        setSummaryLoading(false);
      }
    }
  }, []);

  React.useEffect(() => {
    activeNodeKeyRef.current = nodeKey;
    summaryGenRef.current += 1;
    setSummary(null);
    setSummaryError(null);
    setSavingDefaults(false);
    void fetchSummary();
    return () => {
      summaryGenRef.current += 1;
    };
  }, [fetchSummary, nodeKey]);

  const handleConfigMutated = React.useCallback(
    (nextSummary?: GetConfigSummaryResponse__Output) => {
      const targetId = targetNodeIdRef.current;
      if (nextSummary) {
        setSummary(nextSummary);
        useConnectionStore.getState().setConfigSummary(nextSummary, targetId ?? undefined);
      } else {
        void fetchSummary();
      }
      void useConnectionStore
        .getState()
        .refreshHarnesses(true, targetId ?? undefined)
        .catch(() => {});
    },
    [fetchSummary],
  );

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

  const thinkingOptions = React.useMemo(
    () =>
      BAMBOO_THINKING_OPTIONS.map((opt) => ({
        ...opt,
        label: t(`sections.models.thinking.${opt.value}`),
      })),
    [t],
  );

  const hasReadyProvider = readyProviders.length > 0;
  const currentCompositeModel =
    summary?.defaultProvider && summary?.defaultModel
      ? `${summary.defaultProvider}::${summary.defaultModel}`
      : '';
  const thinkingLevel = normalizeBambooThinkingLevel(summary?.defaultThinkingLevel);

  const handleChangeDefaultModel = React.useCallback(
    async (composite: string) => {
      const sepIdx = composite.indexOf('::');
      if (sepIdx <= 0 || savingDefaults) return;
      const defaultProvider = composite.slice(0, sepIdx);
      const defaultModel = composite.slice(sepIdx + 2);
      const gen = ++summaryGenRef.current;
      const expectedNodeKey = activeNodeKeyRef.current;
      setSavingDefaults(true);
      try {
        const updated = await getSettingsScopedClient(targetNodeIdRef.current).updateSettings({
          defaultProvider,
          defaultModel,
        });
        if (summaryGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
        rememberDraftModelPreference('bamboo', `${defaultProvider}::${defaultModel}`, expectedNodeKey, {
          rememberProvider: false,
        });
        handleConfigMutated(updated);
        pushToast(t('sections.models.toasts.defaultModelSaved', { model: defaultModel }));
      } catch (err) {
        if (summaryGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
        pushToast(
          err instanceof Error ? err.message : t('sections.models.toasts.defaultModelFailed'),
          'error',
        );
      } finally {
        if (summaryGenRef.current === gen && activeNodeKeyRef.current === expectedNodeKey) {
          setSavingDefaults(false);
        }
      }
    },
    [handleConfigMutated, pushToast, savingDefaults, t],
  );

  const handleChangeThinkingLevel = React.useCallback(
    async (nextLevel: BambooThinkingLevel) => {
      if (savingDefaults || nextLevel === thinkingLevel) return;
      const gen = ++summaryGenRef.current;
      const expectedNodeKey = activeNodeKeyRef.current;
      setSavingDefaults(true);
      try {
        const updated = await getSettingsScopedClient(targetNodeIdRef.current).updateSettings({
          defaultThinkingLevel: nextLevel,
        });
        if (summaryGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
        handleConfigMutated(updated);
        pushToast(t('sections.models.toasts.thinkingLevelSaved'));
      } catch (err) {
        if (summaryGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
        pushToast(
          err instanceof Error ? err.message : t('sections.models.toasts.thinkingLevelFailed'),
          'error',
        );
      } finally {
        if (summaryGenRef.current === gen && activeNodeKeyRef.current === expectedNodeKey) {
          setSavingDefaults(false);
        }
      }
    },
    [handleConfigMutated, pushToast, savingDefaults, t, thinkingLevel],
  );

  return (
    <div
      data-slot="settings-section-models"
      aria-label={t('sections.models.ariaLabel')}
      className="flex flex-col gap-6"
    >
      {/* 卡片一：默认主力模型与思考深度 */}
      <SettingsGroupCard
        title={t('sections.models.defaultModelCardTitle')}
        description={t('sections.models.defaultModelCardDescription')}
        rowId="settings-row-default-model"
        focused={focusRowId === 'settings-row-default-model'}
        dataSlot="settings-default-model-card"
      >
        {hasReadyProvider ? (
          <div className="grid grid-cols-1 items-end gap-4 rounded-xl border border-border/65 bg-card/60 p-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="settings-default-model-select"
                className="text-[12px] font-medium text-muted-foreground"
              >
                {t('sections.models.primaryModelLabel')}
              </label>
              <SettingsSelect
                id="settings-default-model-select"
                ariaLabel={t('sections.models.primaryModelLabel')}
                dataSlot="settings-default-model-select"
                value={currentCompositeModel}
                disabled={summaryLoading || savingDefaults}
                placeholder={t('sections.models.primaryModelPlaceholder')}
                groups={modelGroups}
                align="start"
                searchPlaceholder={t('sections.models.primaryModelSearchPlaceholder')}
                onValueChange={(next) => void handleChangeDefaultModel(next)}
                className="h-9 w-full"
                contentClassName="w-[300px]"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-muted-foreground">
                {t('sections.models.thinkingLevelLabel')}
              </span>
              <SettingsSegmentedControl
                value={thinkingLevel}
                options={thinkingOptions}
                onChange={(next) => void handleChangeThinkingLevel(next)}
                ariaLabel={t('sections.models.thinkingLevelLabel')}
                className="grid h-9 w-full grid-cols-4 items-center p-1"
              />
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/65 bg-card/60 px-4 py-4">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <span
                aria-hidden="true"
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-secondary text-muted-foreground"
              >
                <SlidersHorizontal className="size-4" strokeWidth={1.75} />
              </span>
              <div className="min-w-0">
                <div className="text-[13.5px] font-medium text-foreground">
                  {t('sections.models.noProviderTitle')}
                </div>
                <div className="mt-0.5 text-[12px] text-muted-foreground">
                  {t('sections.models.noProviderDescription')}
                </div>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="settings-models-quick-add-btn"
              onClick={() => setOpenCreateSignal((n) => n + 1)}
            >
              <Plus className="size-3.5" strokeWidth={1.75} />
              <span>{t('sections.models.addProviderButton')}</span>
            </Button>
          </div>
        )}
      </SettingsGroupCard>

      <SettingsSectionDivider />

      {/* 卡片二：模型服务商与 API 密钥管理卡（Write-Only） */}
      <ModelProvidersCard
        key={`providers-${nodeKey}`}
        nodeKey={nodeKey}
        summary={summary}
        loading={summaryLoading}
        loadError={summaryError}
        focused={
          focusRowId === 'settings-row-model-providers' ||
          focusRowId === 'settings-row-models-summary'
        }
        openCreateSignal={openCreateSignal}
        onRetryLoad={() => void fetchSummary()}
        onConfigMutated={() => handleConfigMutated()}
      />

      {/* 底部安全承诺静谧提示条 */}
      <div
        data-slot="settings-models-security-note"
        className="flex items-center gap-2 rounded-lg border border-border/80 bg-secondary/45 px-3.5 py-2.5 text-[12px] text-muted-foreground"
      >
        <Lock className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
        <span>{t('sections.models.securityNote')}</span>
      </div>
    </div>
  );
};
ModelsProvidersSection.displayName = 'ModelsProvidersSection';
