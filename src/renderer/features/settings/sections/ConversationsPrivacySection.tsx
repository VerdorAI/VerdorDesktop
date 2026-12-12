/**
 * `[Renderer]` 设置悬浮大卡片「对话与隐私」独立分区（`scope: 'device'`，对应 `design/0045`）。
 *
 * @remarks
 * 承接三大核心体验：
 * 1. 对话回退与快照：{@link RollbackRetentionCard}（从旧版「智能体与模型」归位至此，保留全部 `data-slot`）；
 * 2. 对话归档管理：闲置对话自动归档策略（未支持时零负担置不可用）+ 快捷前往已归档对话清单入口；
 * 3. 网络与链接隐私：公网链接自动预览（标注「本机生效」以区分本地客户端偏好）+
 *    渐进披露的「允许使用内置浏览器 Cookie」子行 + {@link LinkPreviewMicroDemo} 实时微演示。
 */

import * as React from 'react';
import { Archive, ArrowRight } from 'lucide-react';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { notifyBrowserInternalCookiesChanged } from '@/app/Providers';
import { getVerdorClient } from '@/platform';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { LinkPreviewMicroDemo } from '../components/LinkPreviewMicroDemo';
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
  const webPreviewEnabled = useUiStore((s) => s.webPreviewEnabled);
  const setWebPreviewEnabled = useUiStore((s) => s.setWebPreviewEnabled);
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
  const [allowInternalCookies, setAllowInternalCookies] = React.useState(false);
  const [browserSupported, setBrowserSupported] = React.useState(false);
  const [archiveSaving, setArchiveSaving] = React.useState(false);
  const archiveSupported = useArchiveStore((s) => s.supported);
  const [browserSaving, setBrowserSaving] = React.useState(false);

  const requestGenRef = React.useRef(0);
  const activeNodeKeyRef = React.useRef(nodeKey);

  const fetchSummary = React.useCallback(async () => {
    if (!isConnected) {
      setSummary(null);
      setBrowserSupported(false);
      return;
    }
    const gen = ++requestGenRef.current;
    const expectedNode = activeNodeKeyRef.current;
    setSummaryLoading(true);
    try {
      const data = await getVerdorClient().getConfigSummary();
      if (requestGenRef.current !== gen || activeNodeKeyRef.current !== expectedNode) return;
      setSummary(data);
      setBrowserSupported(typeof data.allowBrowserInternalCookies === 'boolean');
      setAllowInternalCookies(Boolean(data.allowBrowserInternalCookies));
    } catch {
      if (requestGenRef.current !== gen || activeNodeKeyRef.current !== expectedNode) return;
      setBrowserSupported(false);
    } finally {
      if (requestGenRef.current === gen && activeNodeKeyRef.current === expectedNode) {
        setSummaryLoading(false);
      }
    }
  }, [isConnected]);

  React.useEffect(() => {
    activeNodeKeyRef.current = nodeKey;
    setArchiveSaving(false);
    setBrowserSaving(false);
    requestGenRef.current += 1;
    setSummary(null);
    setBrowserSupported(false);
    setBrowserSaving(false);
    void fetchSummary();
    return () => {
      requestGenRef.current += 1;
    };
  }, [fetchSummary, nodeKey]);

  const handleToggleInternalCookies = async (next: boolean) => {
    if (!isConnected || browserSaving || archiveSaving) return;
    const generation = requestGenRef.current;
    const prev = allowInternalCookies;
    setAllowInternalCookies(next);
    setBrowserSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({
        allowBrowserInternalCookies: next,
      });
      if (generation !== requestGenRef.current) return;
      const resolved = Boolean(updated.allowBrowserInternalCookies);
      setSummary(updated);
      setAllowInternalCookies(resolved);
      notifyBrowserInternalCookiesChanged(resolved);
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setAllowInternalCookies(prev);
      pushToast(
        `更新内置浏览器 Cookie 授权失败：${error instanceof Error ? error.message : String(error)}`,
        'error',
      );
    } finally {
      if (generation === requestGenRef.current) setBrowserSaving(false);
    }
  };

  const canConfigureArchive = isConnected && summary?.archiveSupported && activeNodeKeyRef.current === nodeKey;
  const handleAutoArchive = async (days: number) => {
    if (!canConfigureArchive || archiveSaving || browserSaving) return;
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

  // 搜索直接命中 Cookie 子行时强制展开以便用户一眼看到原因与引导
  const showCookieSubRow =
    webPreviewEnabled || focusRowId === 'settings-row-browser-internal-cookies';

  return (
    <div
      data-slot="settings-section-conversations"
      aria-label="对话与隐私"
      className="flex flex-col gap-5"
    >
      {/* 卡片零：运行中消息发送方式（本机生效，替代输入栏临时切换） */}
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
              ? '默认在本轮结束后优先发送，⌘/Ctrl + Enter 仅本次按顺序排队。'
              : '默认按顺序排队，⌘/Ctrl + Enter 仅本次在本轮结束后优先发送。'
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
            disabled={!canConfigureArchive || archiveSaving || browserSaving}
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

      {/* 卡片三：网络与链接隐私 */}
      <SettingsGroupCard
        title="网络与链接隐私"
        description="控制对话中公网链接的摘要抓取行为与内置浏览器登录态复用边界"
        dataSlot="settings-conversations-privacy-card"
      >
        <SettingsRow
          rowId="settings-row-web-preview"
          focused={focusRowId === 'settings-row-web-preview'}
          dataSlot="settings-web-preview"
          title={
            <span className="inline-flex items-center gap-2">
              <span>公网链接自动预览</span>
              <span className="rounded-sm border border-border bg-secondary px-1.5 py-0.5 text-[10.5px] font-normal text-muted-foreground">
                本机生效
              </span>
            </span>
          }
          description="悬停或展示对话中的公网链接时自动获取网页摘要卡片，关闭后仅显示轻量域名提示"
        >
          <SettingsSwitch
            checked={webPreviewEnabled}
            onCheckedChange={setWebPreviewEnabled}
            ariaLabel="公网链接自动预览"
            dataSlot="settings-web-preview-switch"
          />
        </SettingsRow>

        {/* 渐进披露子行：开启公网链接自动预览后展开 Cookie 授权开关 */}
        <SettingsConditionalSubRow
          open={showCookieSubRow}
          rowId="settings-row-browser-internal-cookies"
          focused={focusRowId === 'settings-row-browser-internal-cookies'}
          dataSlot="settings-browser-internal-cookies"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium text-foreground">
                允许使用内置浏览器 Cookie
              </div>
              <div className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">
                {!isConnected || !browserSupported
                  ? '当前设备服务暂不支持此项，连接新版服务后即可开启'
                  : !webPreviewEnabled
                    ? '需先开启上方「公网链接自动预览」后生效；跨站跳转自动清除凭据'
                    : '访问需登录的同域页面时复用内置浏览器已保存的 Cookie；默认关闭，跨站跳转自动清除凭据'}
              </div>
            </div>
            <SettingsSwitch
              checked={allowInternalCookies}
              disabled={!isConnected || !browserSupported || !webPreviewEnabled || browserSaving || archiveSaving}
              onCheckedChange={(checked) => void handleToggleInternalCookies(checked)}
              ariaLabel="允许使用内置浏览器 Cookie"
              dataSlot="settings-browser-internal-cookies-switch"
            />
          </div>
        </SettingsConditionalSubRow>

        <LinkPreviewMicroDemo
          webPreviewEnabled={webPreviewEnabled}
          allowInternalCookies={allowInternalCookies && browserSupported && isConnected}
        />
      </SettingsGroupCard>
    </div>
  );
};
ConversationsPrivacySection.displayName = 'ConversationsPrivacySection';
