/**
 * `[Renderer]` 设置页面「高阶能力」独立一级分区（`scope: 'device'`）。
 *
 * @remarks
 * 将原本位于「智能体引擎」中的两类进阶能力收口至本页：
 * 1. {@link BambooControlCard}：Bamboo 对话智能体开关、默认模型/思考深度与平台内置高阶能力；
 * 2. {@link HarnessIsolationPanel}：外部引擎配置模式（Verdor 托管接管 / 透传原有配置）与隔离能力开关。
 */

import * as React from 'react';
import { ShieldCheck, Shuffle } from 'lucide-react';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { HarnessIsolationPanel } from '@/features/harness-config';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { BambooControlCard } from '../components/BambooControlCard';
import { SettingsGroupCard, SettingsSectionDivider } from '../components/SettingRow';

// ==============================
// 导出属性契约与高阶能力分区组件
// ==============================

/** {@link AdvancedCapabilitiesSection} 组件输入属性。 */
export interface AdvancedCapabilitiesSectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

/**
 * `[Renderer]` 设置页面「高阶能力」独立一级分区。
 */
export const AdvancedCapabilitiesSection: React.FC<AdvancedCapabilitiesSectionProps> = ({
  focusRowId,
}) => {
  const { t } = useAppTranslation('settings');
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const refreshHarnesses = useConnectionStore((s) => s.refreshHarnesses);
  const nodeKey = activeNodeId || endpointAddress || 'default';
  const openSettingsModal = useUiStore((s) => s.openSettingsModal);

  const [summary, setSummary] = React.useState<GetConfigSummaryResponse__Output | null>(null);
  const [summaryLoading, setSummaryLoading] = React.useState(false);

  const summaryGenRef = React.useRef(0);
  const activeNodeKeyRef = React.useRef(nodeKey);

  const fetchSummary = React.useCallback(async () => {
    const gen = ++summaryGenRef.current;
    const expectedNodeKey = activeNodeKeyRef.current;
    setSummaryLoading(true);
    try {
      const data = await getVerdorClient().getConfigSummary();
      if (summaryGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
      setSummary(data);
      useConnectionStore.getState().setConfigSummary(data);
    } catch {
      if (summaryGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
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
    void fetchSummary();
    return () => {
      summaryGenRef.current += 1;
    };
  }, [fetchSummary, nodeKey]);

  const handleConfigMutated = React.useCallback(
    (nextSummary?: GetConfigSummaryResponse__Output) => {
      if (nextSummary) {
        setSummary(nextSummary);
        useConnectionStore.getState().setConfigSummary(nextSummary);
      } else {
        void fetchSummary();
      }
      void refreshHarnesses(true).catch(() => {});
    },
    [fetchSummary, refreshHarnesses],
  );

  const handleGoAddProvider = React.useCallback(() => {
    openSettingsModal('models', 'settings-row-model-providers');
  }, [openSettingsModal]);

  return (
    <div
      data-slot="settings-section-advanced"
      aria-label={t('sections.advanced.ariaLabel')}
      className="flex flex-col gap-6"
    >
      {/* 1. Bamboo 对话与内置高阶能力 */}
      <BambooControlCard
        key={`bamboo-${nodeKey}`}
        nodeKey={nodeKey}
        summary={summary}
        loading={summaryLoading}
        focused={focusRowId === 'settings-row-bamboo-control'}
        onOpenAddProvider={handleGoAddProvider}
        onConfigMutated={handleConfigMutated}
      />

      <SettingsSectionDivider />

      {/* 2. 外部引擎配置模式与隔离能力 */}
      <SettingsGroupCard
        rowId="settings-row-harnesses-isolation"
        focused={focusRowId === 'settings-row-harnesses-isolation'}
        dataSlot="settings-harnesses-isolation-card"
      >
        <div className="space-y-4">
          <div
            data-slot="settings-isolation-compare-cards"
            className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
          >
            <div className="rounded-lg border border-primary/25 bg-primary/5 p-3">
              <div className="flex items-center gap-2 text-[12.5px] font-medium text-foreground">
                <ShieldCheck className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />
                <span className="min-w-0 truncate">{t('sections.advanced.managedTitle')}</span>
              </div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                {t('sections.advanced.managedDescription')}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-secondary/45 p-3">
              <div className="flex items-center gap-2 text-[12.5px] font-medium text-foreground">
                <Shuffle className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                <span className="min-w-0 truncate">{t('sections.advanced.passthroughTitle')}</span>
              </div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                {t('sections.advanced.passthroughDescription')}
              </p>
            </div>
          </div>

          <HarnessIsolationPanel key={nodeKey} />
        </div>
      </SettingsGroupCard>
    </div>
  );
};
AdvancedCapabilitiesSection.displayName = 'AdvancedCapabilitiesSection';
