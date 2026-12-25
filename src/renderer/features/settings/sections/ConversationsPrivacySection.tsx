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
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { useArchiveStore } from '@/stores/archive.store';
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
import { getSettingsScopedClient, useSettingsTargetDevice } from '../settingsTargetNode';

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
  const { t } = useAppTranslation('settings');
  const runningSendMode = useUiStore((s) => s.runningSendMode);
  const setRunningSendMode = useUiStore((s) => s.setRunningSendMode);
  const closeSettingsModal = useUiStore((s) => s.closeSettingsModal);
  const setSidebarOpen = useUiStore((s) => s.setSidebarOpen);
  const pushToast = useUiStore((s) => s.pushToast);

  const { targetNodeId, isConnected, nodeKey } = useSettingsTargetDevice();

  const [summary, setSummary] = React.useState<GetConfigSummaryResponse__Output | null>(null);
  const [summaryLoading, setSummaryLoading] = React.useState(false);
  const [archiveSaving, setArchiveSaving] = React.useState(false);
  const [snapshotRetentionSaving, setSnapshotRetentionSaving] = React.useState(false);
  const archiveSupported = useArchiveStore((s) =>
    targetNodeId && s.byNode[targetNodeId] ? s.byNode[targetNodeId].supported : s.supported,
  );

  const requestGenRef = React.useRef(0);
  const activeNodeKeyRef = React.useRef(nodeKey);
  const targetNodeIdRef = React.useRef(targetNodeId);
  targetNodeIdRef.current = targetNodeId;

  const fetchSummary = React.useCallback(async () => {
    if (!isConnected) {
      setSummary(null);
      return;
    }
    const gen = ++requestGenRef.current;
    const expectedNode = activeNodeKeyRef.current;
    setSummaryLoading(true);
    try {
      const data = await getSettingsScopedClient(targetNodeIdRef.current).getConfigSummary();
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
    setSnapshotRetentionSaving(false);
    requestGenRef.current += 1;
    setSummary(null);
    void fetchSummary();
    return () => {
      requestGenRef.current += 1;
    };
  }, [fetchSummary, nodeKey]);

  const autoArchiveOptions = React.useMemo<readonly SettingsSelectOption[]>(
    () => [
      { value: '0', label: t('sections.conversations.autoArchiveOptions.off') },
      { value: '7', label: t('sections.conversations.autoArchiveOptions.days7') },
      { value: '14', label: t('sections.conversations.autoArchiveOptions.days14') },
      { value: '30', label: t('sections.conversations.autoArchiveOptions.days30') },
    ],
    [t],
  );

  const snapshotRetentionOptions = React.useMemo<readonly SettingsSelectOption[]>(
    () => [
      { value: '7', label: t('sections.conversations.snapshotRetentionOptions.days7') },
      { value: '14', label: t('sections.conversations.snapshotRetentionOptions.days14') },
      { value: '30', label: t('sections.conversations.snapshotRetentionOptions.days30') },
      { value: '90', label: t('sections.conversations.snapshotRetentionOptions.days90') },
      { value: '0', label: t('sections.conversations.snapshotRetentionOptions.never') },
    ],
    [t],
  );

  const canConfigureArchive =
    isConnected && summary?.archiveSupported && activeNodeKeyRef.current === nodeKey;
  const canConfigureSnapshotRetention =
    Boolean(canConfigureArchive) && summary?.archivePreviewSupported === true;

  const handleAutoArchive = async (days: number) => {
    if (!canConfigureArchive || archiveSaving) return;
    if (days !== 0 && days !== 7 && days !== 14 && days !== 30) return;
    const generation = requestGenRef.current;
    setArchiveSaving(true);
    try {
      const updated = await getSettingsScopedClient(targetNodeIdRef.current).updateSettings({
        autoArchiveIdleDays: days,
      });
      if (generation === requestGenRef.current) setSummary(updated);
    } catch (error) {
      if (generation === requestGenRef.current) {
        pushToast(
          t('sections.conversations.toasts.autoArchiveFailed', {
            error: presentError(error).message,
          }),
          'error',
        );
      }
    } finally {
      if (generation === requestGenRef.current) setArchiveSaving(false);
    }
  };

  const handleSnapshotRetention = async (days: number) => {
    if (!canConfigureSnapshotRetention || snapshotRetentionSaving) return;
    if (days !== 0 && days !== 7 && days !== 14 && days !== 30 && days !== 90) return;
    const generation = requestGenRef.current;
    setSnapshotRetentionSaving(true);
    try {
      const targetId = targetNodeIdRef.current;
      const updated = await getSettingsScopedClient(targetId).updateSettings({
        archiveSnapshotRetentionDays: days,
      });
      if (generation === requestGenRef.current) {
        setSummary(updated);
        useArchiveStore.getState().syncCapabilities(updated, targetId ?? undefined);
        const label =
          snapshotRetentionOptions.find((option) => option.value === String(days))?.label ??
          String(days);
        pushToast(t('sections.conversations.toasts.snapshotRetentionSaved', { label }));
      }
    } catch (error) {
      if (generation === requestGenRef.current) {
        pushToast(
          t('sections.conversations.toasts.snapshotRetentionFailed', {
            error: presentError(error).message,
          }),
          'error',
        );
      }
    } finally {
      if (generation === requestGenRef.current) setSnapshotRetentionSaving(false);
    }
  };

  const handleViewArchivedConversations = () => {
    if (!isConnected || !archiveSupported) return;
    useArchiveStore.getState().setViewing(true);
    setSidebarOpen(true);
    closeSettingsModal();
    void useArchiveStore
      .getState()
      .load(targetNodeId ?? undefined)
      .catch((error) =>
        pushToast(
          t('sections.conversations.toasts.refreshArchiveFailed', { error: String(error) }),
          'error',
        ),
      );
  };

  return (
    <div
      data-slot="settings-section-conversations"
      aria-label={t('sections.conversations.ariaLabel')}
      className="flex flex-col gap-6"
    >
      {/* 章节 1：运行中消息发送方式（本机生效，仅保留唯一选择，BUG 0138） */}
      <SettingsGroupCard
        title={t('sections.conversations.interactionTitle')}
        description={t('sections.conversations.interactionDescription')}
        rowId="settings-row-running-send-mode"
        focused={focusRowId === 'settings-row-running-send-mode'}
        dataSlot="settings-conversations-interaction-card"
      >
        <SettingsRow
          title={
            <span className="inline-flex items-center gap-1.5">
              <span>{t('sections.conversations.runningSendModeTitle')}</span>
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                {t('sections.conversations.localOnlyBadge')}
              </span>
            </span>
          }
          description={
            runningSendMode === 'steer'
              ? t('sections.conversations.runningSendModeSteerDesc')
              : t('sections.conversations.runningSendModeFollowUpDesc')
          }
          dataSlot="settings-running-send-mode-row"
        >
          <SettingsSegmentedControl
            ariaLabel={t('sections.conversations.runningSendModeAriaLabel')}
            value={runningSendMode}
            onChange={setRunningSendMode}
            options={[
              {
                value: 'steer',
                label: t('sections.conversations.steerOption'),
                dataSlot: 'settings-running-send-mode-steer',
              },
              {
                value: 'follow_up',
                label: t('sections.conversations.followUpOption'),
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
        title={t('sections.conversations.archiveSectionTitle')}
        description={t('sections.conversations.archiveSectionDescription')}
        rowId="settings-row-archive-management"
        focused={focusRowId === 'settings-row-archive-management'}
        dataSlot="settings-conversations-archive-card"
      >
        <SettingsRow
          rowId="settings-row-archiving"
          focused={focusRowId === 'settings-row-archiving'}
          title={t('sections.conversations.autoArchiveTitle')}
          description={
            canConfigureArchive
              ? t('sections.conversations.autoArchiveDescEnabled')
              : !isConnected
                ? t('sections.conversations.autoArchiveDescDisconnected')
                : summaryLoading
                  ? t('sections.conversations.autoArchiveDescLoading')
                  : !summary
                    ? t('sections.conversations.autoArchiveDescLoadError')
                    : t('sections.conversations.autoArchiveDescUnsupported')
          }
        >
          <SettingsSelect
            ariaLabel={t('sections.conversations.autoArchiveAriaLabel')}
            dataSlot="settings-auto-archive-status"
            disabled={!canConfigureArchive || archiveSaving}
            value={canConfigureArchive ? String(summary?.autoArchiveIdleDays ?? 0) : ''}
            placeholder={t('sections.conversations.autoArchivePlaceholder')}
            options={autoArchiveOptions}
            onValueChange={(next) => void handleAutoArchive(Number(next))}
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-snapshot-retention"
          focused={focusRowId === 'settings-row-snapshot-retention'}
          title={t('sections.conversations.snapshotRetentionTitle')}
          description={
            canConfigureSnapshotRetention
              ? t('sections.conversations.snapshotRetentionDescEnabled')
              : !isConnected
                ? t('sections.conversations.snapshotRetentionDescDisconnected')
                : summaryLoading
                  ? t('sections.conversations.snapshotRetentionDescLoading')
                  : !summary
                    ? t('sections.conversations.snapshotRetentionDescLoadError')
                    : t('sections.conversations.snapshotRetentionDescUnsupported')
          }
        >
          <SettingsSelect
            ariaLabel={t('sections.conversations.snapshotRetentionAriaLabel')}
            dataSlot="settings-snapshot-retention-select"
            disabled={!canConfigureSnapshotRetention || snapshotRetentionSaving}
            value={
              canConfigureSnapshotRetention
                ? String(summary?.archiveSnapshotRetentionDays ?? 30)
                : ''
            }
            placeholder={t('sections.conversations.snapshotRetentionPlaceholder')}
            options={snapshotRetentionOptions}
            onValueChange={(next) => void handleSnapshotRetention(Number(next))}
          />
        </SettingsRow>

        <SettingsRow
          title={
            <span className="inline-flex items-center gap-2">
              <Archive className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
              <span>{t('sections.conversations.archivedListTitle')}</span>
            </span>
          }
          description={
            !isConnected
              ? t('sections.conversations.archivedListDescDisconnected')
              : archiveSupported
                ? t('sections.conversations.archivedListDescSupported')
                : t('sections.conversations.archivedListDescUnsupported')
          }
        >
          <button
            type="button"
            data-slot="settings-open-archived-btn"
            disabled={!isConnected || !archiveSupported}
            onClick={handleViewArchivedConversations}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-input bg-background/80 px-2.5 text-[12.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent/55 disabled:pointer-events-none disabled:opacity-50"
          >
            <span>{t('sections.conversations.viewArchivedButton')}</span>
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
