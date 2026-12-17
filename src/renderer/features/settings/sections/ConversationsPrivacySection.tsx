/**
 * `[Renderer]` 设置悬浮大卡片「对话与隐私」独立分区（`scope: 'device'`，对应 `design/0045`）。
 *
 * @remarks
 * 包含以下四项设置：
 * 1. 对话交互：运行中发送方式（插入发送 / 排队发送，本机生效）；
 * 2. 对话回退与快照：{@link RollbackRetentionCard}（从旧版「智能体与模型」归位至此，保留全部 `data-slot`）；
 * 3. 对话归档管理：闲置对话自动归档策略（未支持时零负担置不可用）+ 快捷前往已归档对话清单入口；
 * 4. 本机电脑操作授权。
 */

import * as React from 'react';
import { Archive, ArrowRight } from 'lucide-react';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { getPlatformCapabilities, getVerdorClient } from '@/platform';
import { useArchiveStore } from '@/stores/archive.store';
import { useComputerStore } from '@/stores/computer.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { RollbackRetentionCard } from '../components/RollbackRetentionCard';
import {
  SettingsConditionalSubRow,
  SettingsGroupCard,
  SettingsRow,
  SettingsSegmentedControl,
  SettingsSwitch,
} from '../components/SettingRow';

// ==============================
// 导出属性契约与对话隐私分区组件
// ==============================

/** {@link ConversationsPrivacySection} 组件输入属性。 */
export interface ConversationsPrivacySectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

/**
 * `[Renderer]` 设置大卡片「对话与隐私」独立分区。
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
  const isLocalTransport = useConnectionStore((s) => s.connection.isLocalTransport === true);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const nodeKey = activeNodeId || endpointAddress || 'default';
  const isConnected = connectionStatus === 'connected';

  const [summary, setSummary] = React.useState<GetConfigSummaryResponse__Output | null>(null);
  const [summaryLoading, setSummaryLoading] = React.useState(false);
  const [computerUseEnabled, setComputerUseEnabled] = React.useState(false);
  const [computerUseImagesEnabled, setComputerUseImagesEnabled] = React.useState(false);
  const [computerSaving, setComputerSaving] = React.useState(false);
  const [archiveSaving, setArchiveSaving] = React.useState(false);
  const archiveSupported = useArchiveStore((s) => s.supported);
  const computerStatus = useComputerStore((s) => s.status);
  const platformCaps = getPlatformCapabilities();
  const canUseComputerControl = platformCaps.canUseComputerControl;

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
      setComputerUseEnabled(Boolean(data.computerUseEnabled));
      setComputerUseImagesEnabled(Boolean(data.computerUseImagesEnabled));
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

  const canConfigureArchive = isConnected && summary?.archiveSupported && activeNodeKeyRef.current === nodeKey;
  const handleAutoArchive = async (days: number) => {
    if (!canConfigureArchive || archiveSaving) return;
    if (days !== 0 && days !== 7 && days !== 14 && days !== 30) return;
    const generation = requestGenRef.current;
    setArchiveSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({ autoArchiveIdleDays: days });
      if (generation === requestGenRef.current) setSummary(updated);
    } catch (error) {
      if (generation === requestGenRef.current) pushToast(`更新自动归档失败：${String(error)}`, 'error');
    } finally {
      if (generation === requestGenRef.current) setArchiveSaving(false);
    }
  };

  const handleViewArchivedConversations = () => {
    if (!isConnected || !archiveSupported) return;
    useArchiveStore.getState().setViewing(true);
    setSidebarOpen(true);
    closeSettingsModal();
    void useArchiveStore.getState().load().catch((error) => pushToast(`刷新归档失败：${String(error)}`, 'error'));
  };

  React.useEffect(() => {
    if (canUseComputerControl && isConnected && isLocalTransport) {
      void useComputerStore.getState().refreshStatus();
    }
  }, [canUseComputerControl, isConnected, isLocalTransport, nodeKey]);

  const handleToggleComputerUse = async (next: boolean) => {
    if (!isConnected || computerSaving || archiveSaving) return;
    const generation = requestGenRef.current;
    const prev = computerUseEnabled;
    setComputerUseEnabled(next);
    setComputerSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({ computerUseEnabled: next });
      if (generation !== requestGenRef.current) return;
      setSummary(updated);
      setComputerUseEnabled(Boolean(updated.computerUseEnabled));
      if (!updated.computerUseEnabled) {
        setComputerUseImagesEnabled(Boolean(updated.computerUseImagesEnabled));
      }
      void useComputerStore.getState().refreshStatus();
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setComputerUseEnabled(prev);
      pushToast(`更新电脑操作开关失败：${error instanceof Error ? error.message : String(error)}`, 'error');
    } finally {
      if (generation === requestGenRef.current) setComputerSaving(false);
    }
  };

  const handleToggleComputerUseImages = async (next: boolean) => {
    if (!isConnected || computerSaving || archiveSaving) return;
    const generation = requestGenRef.current;
    const prev = computerUseImagesEnabled;
    setComputerUseImagesEnabled(next);
    setComputerSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({ computerUseImagesEnabled: next });
      if (generation !== requestGenRef.current) return;
      setSummary(updated);
      setComputerUseImagesEnabled(Boolean(updated.computerUseImagesEnabled));
      void useComputerStore.getState().refreshStatus();
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setComputerUseImagesEnabled(prev);
      pushToast(`更新窗口画面确认开关失败：${error instanceof Error ? error.message : String(error)}`, 'error');
    } finally {
      if (generation === requestGenRef.current) setComputerSaving(false);
    }
  };

  const handleOpenComputerPermissions = async (
    kind: 'accessibility' | 'screen_recording',
  ) => {
    const res = await useComputerStore.getState().openSystemPermissionSettings(kind);
    if (!res.ok) {
      pushToast(res.errorMessage || '未能打开系统权限设置，请手动在系统设置中开启授权', 'warning');
    }
  };

  const showComputerUseCard = canUseComputerControl && isConnected && isLocalTransport;
  const missingAccessibilityPermission =
    computerStatus?.capabilities.accessibilityPermission === 'missing';
  const missingScreenRecordingPermission =
    computerUseImagesEnabled &&
    computerStatus?.capabilities.screenRecordingPermission === 'missing';
  const showComputerPermissionGuide =
    (computerUseEnabled || focusRowId === 'settings-row-computer-use-images') &&
    (missingAccessibilityPermission || missingScreenRecordingPermission);

  return (
    <div
      data-slot="settings-section-conversations"
      aria-label="对话与隐私"
      className="flex flex-col gap-5"
    >
      {/* 卡片零：运行中消息发送方式（本机生效，仅保留唯一选择，BUG 0138） */}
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

      {/* 卡片一：对话回退记录保留轮数上限（0 ~ 50） */}
      <RollbackRetentionCard
        key={`rollback-${nodeKey}`}
        nodeKey={nodeKey}
        summary={summary}
        loading={summaryLoading}
        focused={focusRowId === 'settings-row-rollback-retention'}
        onConfigMutated={(nextSummary) => setSummary(nextSummary)}
      />

      {/* 卡片二：对话归档与历史 */}
      <SettingsGroupCard
        title="对话历史与归档"
        description="整理长期未活跃的对话记录，保持左侧会话列表清爽有序"
        rowId="settings-row-archive-management"
        focused={focusRowId === 'settings-row-archive-management'}
        dataSlot="settings-conversations-archive-card"
      >
        <SettingsRow
          title="闲置对话自动归档"
          description={canConfigureArchive
            ? '跳过已置顶、运行中、待处理或有未读回复的对话'
            : !isConnected ? '连接设备后可设置' : summaryLoading ? '正在读取设备设置' : !summary ? '读取设备设置失败' : '当前设备服务暂不支持自动归档，请更新服务'}
        >
          <select
            aria-label="闲置对话自动归档"
            data-slot="settings-auto-archive-status"
            disabled={!canConfigureArchive || archiveSaving}
            value={canConfigureArchive ? summary?.autoArchiveIdleDays : ''}
            onChange={(event) => void handleAutoArchive(Number(event.target.value))}
            className="h-7 rounded-md border border-border bg-background px-2 text-[12px] disabled:text-muted-foreground"
          >
            {!canConfigureArchive && <option value="">暂不可用</option>}
            <option value={0}>关闭</option>
            {[7, 14, 30].map((days) => <option key={days} value={days}>闲置 {days} 天</option>)}
          </select>
        </SettingsRow>

        <SettingsRow
          title={
            <span className="inline-flex items-center gap-2">
              <Archive className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
              <span>已归档对话清单</span>
            </span>
          }
          description={!isConnected ? '请先连接设备' : archiveSupported ? '查看并恢复当前设备已归档的历史对话' : '当前设备归档箱不可用，请检查连接或更新服务'}
        >
          <button
            type="button"
            data-slot="settings-open-archived-btn"
            disabled={!isConnected || !archiveSupported}
            onClick={handleViewArchivedConversations}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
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

      {/* 卡片三：本地电脑窗口操作（仅本机桌面本地连接可见，默认关闭） */}
      {showComputerUseCard ? (
        <SettingsGroupCard
          title="电脑操作"
          description="开启后仅在你每轮主动选定单个应用窗口时协助读取与操作，绝不全局窥屏或后台静默接管"
          rowId="settings-row-computer-use"
          focused={focusRowId === 'settings-row-computer-use'}
          dataSlot="settings-conversations-computer-use-card"
        >
          <SettingsRow
            title="允许智能体操作此电脑"
            description="开启后可在本轮手动指定一个已打开的应用窗口，未授权时无法读取或点击"
            dataSlot="settings-computer-use-enabled-row"
          >
            <SettingsSwitch
              checked={computerUseEnabled}
              disabled={summaryLoading || computerSaving || archiveSaving}
              onCheckedChange={(checked) => void handleToggleComputerUse(checked)}
              ariaLabel="允许智能体操作此电脑"
              dataSlot="settings-computer-use-enabled-switch"
            />
          </SettingsRow>

          <SettingsConditionalSubRow
            open={computerUseEnabled || focusRowId === 'settings-row-computer-use-images'}
            rowId="settings-row-computer-use-images"
            focused={focusRowId === 'settings-row-computer-use-images'}
            dataSlot="settings-computer-use-images-row"
          >
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-foreground">
                    允许在确认后发送窗口画面
                  </div>
                  <div className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">
                    仅在每次画面预览并点击确认后，将当前单帧发给当前模型
                  </div>
                </div>
                <SettingsSwitch
                  checked={computerUseImagesEnabled}
                  disabled={summaryLoading || computerSaving || archiveSaving}
                  onCheckedChange={(checked) => void handleToggleComputerUseImages(checked)}
                  ariaLabel="允许在确认后发送窗口画面"
                  dataSlot="settings-computer-use-images-switch"
                />
              </div>

              {showComputerPermissionGuide ? (
                <div
                  data-slot="settings-computer-use-permission-guide"
                  className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-amber/35 bg-amber/10 px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1 text-[12px] leading-relaxed text-foreground">
                    {missingAccessibilityPermission
                      ? '尚未获得系统辅助操作权限，请先授权后再选择应用窗口。'
                      : '尚未获得系统屏幕录制权限，暂时无法在确认后发送单帧窗口画面。'}
                  </div>
                  <button
                    type="button"
                    data-slot="settings-computer-use-open-permissions"
                    onClick={() =>
                      void handleOpenComputerPermissions(
                        missingAccessibilityPermission ? 'accessibility' : 'screen_recording',
                      )
                    }
                    className="inline-flex h-7 shrink-0 items-center rounded-md border border-border bg-background px-2.5 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                  >
                    打开系统设置
                  </button>
                </div>
              ) : null}
            </div>
          </SettingsConditionalSubRow>
        </SettingsGroupCard>
      ) : null}
    </div>
  );
};
ConversationsPrivacySection.displayName = 'ConversationsPrivacySection';
