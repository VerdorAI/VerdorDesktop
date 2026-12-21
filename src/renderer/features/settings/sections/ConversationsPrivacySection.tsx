/**
 * `[Renderer]` 设置页面「对话、回退与隐私」独立分区（`scope: 'device'`，对应 `design/0045`）。
 *
 * @remarks
 * 浏览器与电脑操作已独立拆分为一级分类（{@link BrowserSection} 与 {@link ComputerSection}），
 * 本分区专注以下三项对话治理设置：
 * 1. 对话交互：运行中发送方式（插入发送 / 排队发送，本机生效）；
 * 2. 对话回退与快照：{@link RollbackRetentionCard}；
 * 3. 对话历史与归档：闲置对话自动归档策略 + 快捷前往已归档对话清单入口。
 */

import * as React from 'react';
import { Archive, ArrowRight } from 'lucide-react';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { getVerdorClient } from '@/platform';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { RollbackRetentionCard } from '../components/RollbackRetentionCard';
import { WorktreeRetentionCard } from '../components/WorktreeRetentionCard';
import {
  SettingsGroupCard,
  SettingsRow,
  SettingsSectionDivider,
  SettingsSegmentedControl,
} from '../components/SettingRow';
import { SettingsSelect, type SettingsSelectOption } from '../components/SettingsSelect';

const AUTO_ARCHIVE_OPTIONS: readonly SettingsSelectOption[] = Object.freeze([
  { value: '0', label: '关闭' },
  { value: '7', label: '闲置 7 天' },
  { value: '14', label: '闲置 14 天' },
  { value: '30', label: '闲置 30 天' },
]);

// ==============================
// 导出属性契约与对话隐私分区组件
// ==============================

/** {@link ConversationsPrivacySection} 组件输入属性。 */
export interface ConversationsPrivacySectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

/**
 * `[Renderer]` 设置页面「对话、回退与隐私」独立分区。
 */
export const ConversationsPrivacySection: React.FC<ConversationsPrivacySectionProps> = ({
  focusRowId,
}) => {
  const runningSendMode = useUiStore((s) => s.runningSendMode);
  const setRunningSendMode = useUiStore((s) => s.setRunningSendMode);
  const closeSettingsModal = useUiStore((s) => s.closeSettingsModal);
  const setSidebarOpen = useUiStore((s) => s.setSidebarOpen);
  const pushToast = useUiStore((s) => s.pushToast);

  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const nodeKey = activeNodeId || endpointAddress || 'default';
  const isConnected = connectionStatus === 'connected';

  const [summary, setSummary] = React.useState<GetConfigSummaryResponse__Output | null>(null);
  const [summaryLoading, setSummaryLoading] = React.useState(false);
  const [archiveSaving, setArchiveSaving] = React.useState(false);
  const archiveSupported = useArchiveStore((s) => s.supported);

  const requestGenRef = React.useRef(0);
  const activeNodeKeyRef = React.useRef(nodeKey);

  const fetchSummary = React.useCallback(async () => {
    if (!isConnected) {
      setSummary(null);
      return;
    }
    const gen = ++requestGenRef.current;
    const expectedNode = activeNodeKeyRef.current;
    setSummaryLoading(true);
    try {
      const data = await getVerdorClient().getConfigSummary();
      if (requestGenRef.current !== gen || activeNodeKeyRef.current !== expectedNode) return;
      setSummary(data);
    } catch {
      if (requestGenRef.current !== gen || activeNodeKeyRef.current !== expectedNode) return;
    } finally {
      if (requestGenRef.current === gen && activeNodeKeyRef.current === expectedNode) {
        setSummaryLoading(false);
      }
    }
  }, [isConnected]);

  React.useEffect(() => {
    activeNodeKeyRef.current = nodeKey;
    setArchiveSaving(false);
    requestGenRef.current += 1;
    setSummary(null);
    void fetchSummary();
    return () => {
      requestGenRef.current += 1;
    };
  }, [fetchSummary, nodeKey]);

  const canConfigureArchive =
    isConnected && summary?.archiveSupported && activeNodeKeyRef.current === nodeKey;

  const handleAutoArchive = async (days: number) => {
    if (!canConfigureArchive || archiveSaving) return;
    if (days !== 0 && days !== 7 && days !== 14 && days !== 30) return;
    const generation = requestGenRef.current;
    setArchiveSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({ autoArchiveIdleDays: days });
      if (generation === requestGenRef.current) setSummary(updated);
    } catch (error) {
      if (generation === requestGenRef.current) {
        pushToast(`更新自动归档失败：${String(error)}`, 'error');
      }
    } finally {
      if (generation === requestGenRef.current) setArchiveSaving(false);
    }
  };

  const handleViewArchivedConversations = () => {
    if (!isConnected || !archiveSupported) return;
    useArchiveStore.getState().setViewing(true);
    setSidebarOpen(true);
    closeSettingsModal();
    void useArchiveStore
      .getState()
      .load()
      .catch((error) => pushToast(`刷新归档失败：${String(error)}`, 'error'));
  };

  return (
    <div
      data-slot="settings-section-conversations"
      aria-label="对话与隐私"
      className="flex flex-col gap-6"
    >
      {/* 章节 1：运行中消息发送方式（本机生效，仅保留唯一选择，BUG 0138） */}
      <SettingsGroupCard
        title="对话交互"
        description="决定助手正在回复时再次发送消息的默认处理方式，无需在输入框临时切换"
        rowId="settings-row-running-send-mode"
        focused={focusRowId === 'settings-row-running-send-mode'}
        dataSlot="settings-conversations-interaction-card"
      >
        <SettingsRow
          title={
            <span className="inline-flex items-center gap-1.5">
              <span>运行中发送方式</span>
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                本机生效
              </span>
            </span>
          }
          description={
            runningSendMode === 'steer'
              ? '默认按 Enter 直接向当前轮补充要求，不中断任务；按 ⌘/Ctrl + Enter 仅本次改为本轮结束后排队发送。'
              : '默认按 Enter 排队等待本轮结束；按 ⌘/Ctrl + Enter 仅本次改为向当前轮补充要求，不中断任务。'
          }
          dataSlot="settings-running-send-mode-row"
        >
          <SettingsSegmentedControl
            ariaLabel="运行中发送方式"
            value={runningSendMode}
            onChange={setRunningSendMode}
            options={[
              {
                value: 'steer',
                label: '插入发送',
                dataSlot: 'settings-running-send-mode-steer',
              },
              {
                value: 'follow_up',
                label: '排队发送',
                dataSlot: 'settings-running-send-mode-follow-up',
              },
            ]}
          />
        </SettingsRow>
      </SettingsGroupCard>

      <SettingsSectionDivider />

      {/* 章节 2：对话回退记录保留轮数上限（0 ~ 50） */}
      <RollbackRetentionCard
        key={`rollback-${nodeKey}`}
        nodeKey={nodeKey}
        summary={summary}
        loading={summaryLoading}
        focused={focusRowId === 'settings-row-rollback-retention'}
        onConfigMutated={(nextSummary) => setSummary(nextSummary)}
      />

      <SettingsSectionDivider />

      {/* 章节 3：对话归档与历史 */}
      <SettingsGroupCard
        title="对话历史与归档"
        description="整理长期未活跃的对话记录，保持左侧会话列表清爽有序"
        rowId="settings-row-archive-management"
        focused={focusRowId === 'settings-row-archive-management'}
        dataSlot="settings-conversations-archive-card"
      >
        <SettingsRow
          rowId="settings-row-archiving"
          focused={focusRowId === 'settings-row-archiving'}
          title="闲置对话自动归档"
          description={
            canConfigureArchive
              ? '跳过已置顶、运行中、待处理或有未读回复的对话'
              : !isConnected
                ? '连接设备后可设置'
                : summaryLoading
                  ? '正在读取设备设置'
                  : !summary
                    ? '读取设备设置失败'
                    : '当前设备服务暂不支持自动归档，请更新服务'
          }
        >
          <SettingsSelect
            ariaLabel="闲置对话自动归档"
            dataSlot="settings-auto-archive-status"
            disabled={!canConfigureArchive || archiveSaving}
            value={canConfigureArchive ? String(summary?.autoArchiveIdleDays ?? 0) : ''}
            placeholder="暂不可用"
            options={AUTO_ARCHIVE_OPTIONS}
            onValueChange={(next) => void handleAutoArchive(Number(next))}
          />
        </SettingsRow>

        <SettingsRow
          title={
            <span className="inline-flex items-center gap-2">
              <Archive className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
              <span>已归档对话清单</span>
            </span>
          }
          description={
            !isConnected
              ? '请先连接设备'
              : archiveSupported
                ? '查看并恢复当前设备已归档的历史对话'
                : '当前设备归档箱不可用，请检查连接或更新服务'
          }
        >
          <button
            type="button"
            data-slot="settings-open-archived-btn"
            disabled={!isConnected || !archiveSupported}
            onClick={handleViewArchivedConversations}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background/80 px-2.5 text-[12.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent/55 disabled:pointer-events-none disabled:opacity-50"
          >
            <span>查看已归档对话</span>
            <ArrowRight
              className="size-3.5 text-muted-foreground"
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </button>
        </SettingsRow>
      </SettingsGroupCard>

      <SettingsSectionDivider />

      {/* 章节 4：隔离工作区保留策略（原「项目与工作树」归并至此，design/0076） */}
      <WorktreeRetentionCard
        key={`worktree-${nodeKey}`}
        nodeKey={nodeKey}
        focused={focusRowId === 'settings-row-worktree-retention'}
      />
    </div>
  );
};
ConversationsPrivacySection.displayName = 'ConversationsPrivacySection';
