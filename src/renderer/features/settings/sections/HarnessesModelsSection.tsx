/**
 * `[Renderer]` 设置悬浮大卡片「智能体与模型」四卡分组面板。
 *
 * @remarks
 * 按 `design/0030` 组织秩序分明的 4 张卡片（自上而下）：
 * 1. `settings-row-bamboo-control`：{@link BambooControlCard}（Bamboo 对话与内置高阶能力总控卡）；
 * 2. `settings-row-model-providers`：{@link ModelProvidersCard}（Write-Only 模型服务商与 API 密钥管理卡）；
 * 3. `settings-row-harnesses-isolation`：{@link HarnessIsolationPanel}（外部智能体隔离模式）；
 * 4. `settings-row-harnesses-matrix`：{@link HarnessMatrixView}（智能体能力对比矩阵）。
 *
 * 严格遵循 `incidents/0008` 跨节点竞态守卫：活跃节点切换时通过 `key={nodeKey}` 与
 * `(nodeKey, summaryGenRef)` 双重隔离，作废旧节点回包；任意配置变更后自动刷新配置摘要并触发
 * `useConnectionStore.getState().refreshHarnesses(true)` 同步智能体矩阵与对话输入栏目录。
 */

import * as React from 'react';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { HarnessIsolationPanel, HarnessMatrixView } from '@/features/harness-config';
import { useConnectionStore } from '@/stores/connection.store';
import { BambooControlCard } from '../components/BambooControlCard';
import { ModelProvidersCard } from '../components/ModelProvidersCard';
import { RollbackRetentionCard } from '../components/RollbackRetentionCard';
import { SettingsGroupCard } from '../components/SettingRow';
import { getSettingsScopedClient, useSettingsTargetDevice } from '../settingsTargetNode';

// ==============================
// 导出属性契约
// ==============================

/** {@link HarnessesModelsSection} 组件输入属性。 */
export interface HarnessesModelsSectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

// ==============================
// 导出智能体与模型设置分区组件
// ==============================

/**
 * `[Renderer]` 设置大卡片「智能体与模型」四卡内容面板。
 */
export const HarnessesModelsSection: React.FC<HarnessesModelsSectionProps> = ({ focusRowId }) => {
  const { targetNodeId, nodeKey } = useSettingsTargetDevice();

  const [summary, setSummary] = React.useState<GetConfigSummaryResponse__Output | null>(null);
  const [summaryLoading, setSummaryLoading] = React.useState(false);
  const [summaryError, setSummaryError] = React.useState<string | null>(null);
  const [openCreateSignal, setOpenCreateSignal] = React.useState(0);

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

  // 节点切换时立即重置状态并重新拉取当前节点配置摘要（incidents/0008）
  React.useEffect(() => {
    activeNodeKeyRef.current = nodeKey;
    summaryGenRef.current += 1;
    setSummary(null);
    setSummaryError(null);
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

  const handleOpenAddProvider = React.useCallback(() => {
    setOpenCreateSignal((prev) => prev + 1);
  }, []);

  return (
    <div data-slot="settings-section-harnesses" className="space-y-4">
      {/* 卡片一：Bamboo 内置能力与对话总控卡 */}
      <BambooControlCard
        key={`bamboo-${nodeKey}`}
        nodeKey={nodeKey}
        summary={summary}
        loading={summaryLoading}
        focused={focusRowId === 'settings-row-bamboo-control'}
        onOpenAddProvider={handleOpenAddProvider}
        onConfigMutated={handleConfigMutated}
      />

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

      {/* 卡片二点五：对话回退记录保留轮数上限（0 ~ 50） */}
      <RollbackRetentionCard
        key={`rollback-${nodeKey}`}
        nodeKey={nodeKey}
        summary={summary}
        loading={summaryLoading}
        focused={focusRowId === 'settings-row-rollback-retention'}
        onConfigMutated={handleConfigMutated}
      />

      {/* 卡片三：外部智能体隔离模式 */}
      <SettingsGroupCard
        rowId="settings-row-harnesses-isolation"
        focused={focusRowId === 'settings-row-harnesses-isolation'}
        dataSlot="settings-harnesses-isolation-card"
      >
        <div className="p-4">
          <HarnessIsolationPanel key={nodeKey} targetNodeId={targetNodeId} />
        </div>
      </SettingsGroupCard>

      {/* 卡片四：智能体能力对比矩阵 */}
      <SettingsGroupCard
        rowId="settings-row-harnesses-matrix"
        focused={focusRowId === 'settings-row-harnesses-matrix'}
        dataSlot="settings-harnesses-matrix-card"
      >
        <div className="p-4">
          <HarnessMatrixView key={nodeKey} targetNodeId={targetNodeId} />
        </div>
      </SettingsGroupCard>
    </div>
  );
};
HarnessesModelsSection.displayName = 'HarnessesModelsSection';
