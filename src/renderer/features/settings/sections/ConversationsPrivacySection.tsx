/**
 * `[Renderer]` 设置悬浮大卡片「对话与隐私」独立分区（`scope: 'device'`，对应 `design/0045`）。
 *
 * @remarks
 * 消息队列策略及以下三项设置：
 * 1. 对话回退与快照：{@link RollbackRetentionCard}（从旧版「智能体与模型」归位至此，保留全部 `data-slot`）；
 * 2. 对话归档管理：闲置对话自动归档策略（未支持时零负担置不可用）+ 快捷前往已归档对话清单入口；
 * 3. 网络与链接隐私：公网链接自动预览（标注「本机生效」以区分本地客户端偏好）+
 *    渐进披露的「允许使用内置浏览器 Cookie」子行 + {@link LinkPreviewMicroDemo} 实时微演示。
 */

import * as React from 'react';
import { Archive, ArrowRight } from 'lucide-react';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { notifyBrowserInternalCookiesChanged } from '@/app/Providers';
import { getPlatformCapabilities, getVerdorClient } from '@/platform';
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

const QUEUES = [
  { field: 'mergeSteering', title: '插队消息', description: '在当前轮次中处理' },
  { field: 'mergeFollowUp', title: '排队消息', description: '在当前轮次结束后处理' },
] as const;
type QueueField = (typeof QUEUES)[number]['field'];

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
  const realtimeDeliveryEnabled = useUiStore((s) => s.realtimeDeliveryEnabled);
  const setRealtimeDeliveryEnabled = useUiStore((s) => s.setRealtimeDeliveryEnabled);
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
  const [browserUseEnabled, setBrowserUseEnabled] = React.useState(true);
  const [enableFullCdpAccess, setEnableFullCdpAccess] = React.useState(false);
  const [allowedDomainsText, setAllowedDomainsText] = React.useState('localhost, 127.0.0.1, ::1');
  const [showDeveloperBrowserOptions, setShowDeveloperBrowserOptions] = React.useState(false);
  const [archiveSaving, setArchiveSaving] = React.useState(false);
  const archiveSupported = useArchiveStore((s) => s.supported);
  const [browserSaving, setBrowserSaving] = React.useState(false);
  const canEmbedNativeBrowser = getPlatformCapabilities().canEmbedNativeBrowser;

  const [pendingQueue, setPendingQueue] = React.useState<{
    field: QueueField;
    merge: boolean;
  } | null>(null);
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
      setBrowserUseEnabled(
        typeof data.browserUseEnabled === 'boolean' ? data.browserUseEnabled : true,
      );
      setEnableFullCdpAccess(Boolean(data.enableFullCdpAccess));
      const domains = data.browserUseAllowedDomains?.hosts;
      if (Array.isArray(domains)) {
        setAllowedDomainsText(domains.join(', '));
      } else {
        setAllowedDomainsText('localhost, 127.0.0.1, ::1');
      }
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
    setPendingQueue(null);
    void fetchSummary();
    return () => {
      requestGenRef.current += 1;
    };
  }, [fetchSummary, nodeKey]);

  const saveQueueMode = async (field: QueueField, merge: boolean) => {
    if (!isConnected || !summary || pendingQueue || Boolean(summary[field]) === merge) return;
    const gen = requestGenRef.current;
    setPendingQueue({ field, merge });
    try {
      const updated = await getVerdorClient().updateSettings({ [field]: merge });
      if (requestGenRef.current !== gen) return;
      if (updated[field] !== merge) throw new Error('设备服务未应用该设置');
      setSummary((prev) => (prev ? { ...prev, [field]: merge } : prev));
    } catch (error) {
      if (requestGenRef.current !== gen) return;
      pushToast(`保存消息队列设置失败：${error instanceof Error ? error.message : String(error)}`, 'error');
    } finally {
      // 撤下临时选择；失败时仍显示上次确认的值。
      if (requestGenRef.current === gen) setPendingQueue(null);
    }
  };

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

  const handleToggleBrowserUse = async (next: boolean) => {
    if (!isConnected || browserSaving || archiveSaving) return;
    const generation = requestGenRef.current;
    const prev = browserUseEnabled;
    setBrowserUseEnabled(next);
    setBrowserSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({ browserUseEnabled: next });
      if (generation !== requestGenRef.current) return;
      setSummary(updated);
      setBrowserUseEnabled(
        typeof updated.browserUseEnabled === 'boolean' ? updated.browserUseEnabled : next,
      );
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setBrowserUseEnabled(prev);
      pushToast(`更新内置浏览器控制开关失败：${error instanceof Error ? error.message : String(error)}`, 'error');
    } finally {
      if (generation === requestGenRef.current) setBrowserSaving(false);
    }
  };

  const handleToggleFullCdpAccess = async (next: boolean) => {
    if (!isConnected || browserSaving || archiveSaving) return;
    const generation = requestGenRef.current;
    const prev = enableFullCdpAccess;
    setEnableFullCdpAccess(next);
    setBrowserSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({ enableFullCdpAccess: next });
      if (generation !== requestGenRef.current) return;
      setSummary(updated);
      setEnableFullCdpAccess(Boolean(updated.enableFullCdpAccess));
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setEnableFullCdpAccess(prev);
      pushToast(`更新高级调试开关失败：${error instanceof Error ? error.message : String(error)}`, 'error');
    } finally {
      if (generation === requestGenRef.current) setBrowserSaving(false);
    }
  };

  const handleSaveAllowedDomains = async () => {
    if (!isConnected || browserSaving || archiveSaving) return;
    const generation = requestGenRef.current;
    const domains = allowedDomainsText
      .split(/[\n,]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    setBrowserSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({
        browserUseAllowedDomains: domains,
      });
      if (generation !== requestGenRef.current) return;
      setSummary(updated);
      setAllowedDomainsText((updated.browserUseAllowedDomains?.hosts ?? domains).join(', '));
      pushToast('已保存免审批信任域名列表', 'info');
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      const confirmed = summary?.browserUseAllowedDomains?.hosts;
      setAllowedDomainsText(
        Array.isArray(confirmed) ? confirmed.join(', ') : 'localhost, 127.0.0.1, ::1',
      );
      pushToast(`保存信任域名失败：${error instanceof Error ? error.message : String(error)}`, 'error');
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

  const canConfigureBrowserUse =
    isConnected &&
    !summaryLoading &&
    summary !== null &&
    typeof summary.browserUseEnabled === 'boolean';

  // 搜索直接命中 Cookie 子行时强制展开以便用户一眼看到原因与引导
  const showCookieSubRow =
    webPreviewEnabled || focusRowId === 'settings-row-browser-internal-cookies';

  return (
    <div
      data-slot="settings-section-conversations"
      aria-label="对话与隐私"
      className="flex flex-col gap-5"
    >
      <SettingsGroupCard
        title="消息队列"
        description="默认按发送顺序逐条处理。选择合并后，可一起处理连续的同类消息。"
        rowId="settings-row-message-queues"
        focused={focusRowId === 'settings-row-message-queues'}
      >
        {QUEUES.map(({ field, title, description }) => {
          const merge = pendingQueue?.field === field ? pendingQueue.merge : summary?.[field];
          return (
            <SettingsRow key={field} title={title} description={description}>
              <fieldset
                disabled={!isConnected || !summary || summaryLoading || !!pendingQueue}
                className="disabled:opacity-50"
              >
                <SettingsSegmentedControl
                  ariaLabel={title}
                  value={merge ? 'merge' : 'single'}
                  options={[
                    { value: 'single', label: '逐条' },
                    { value: 'merge', label: '合并' },
                  ]}
                  onChange={(mode) => void saveQueueMode(field, mode === 'merge')}
                />
              </fieldset>
            </SettingsRow>
          );
        })}
      </SettingsGroupCard>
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
            realtimeDeliveryEnabled
              ? '支持实时投递时，插入发送改为同轮纠偏。⌘/Ctrl + Enter 仅本次反转选择。'
              : runningSendMode === 'steer'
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
        <SettingsRow
          title="实时投递（实验性）"
          description="在支持的节点上，将运行中的纯文字交给服务端。插入发送会尝试纠正当前轮，排队发送仍等待本轮结束。图文排队和逐条编辑请保持关闭。"
        >
          <SettingsSwitch
            checked={realtimeDeliveryEnabled}
            onCheckedChange={setRealtimeDeliveryEnabled}
            ariaLabel="实时投递"
            dataSlot="settings-realtime-delivery-switch"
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

      {/* 卡片四：内置浏览器智能体控制（独立于公网链接预览，桌面端实时共驾生效） */}
      {canEmbedNativeBrowser ? (
        <SettingsGroupCard
          title="内置浏览器协作"
          description="管理智能体操控右侧内置浏览器标签页的权限边界、信任域名与高阶调试选项"
          rowId="settings-row-browser-use"
          focused={focusRowId === 'settings-row-browser-use'}
          dataSlot="settings-conversations-browser-use-card"
        >
          <SettingsRow
            title="允许智能体控制内置浏览器"
            description={
              !isConnected
                ? '请先连接设备后再修改此设置'
                : summaryLoading
                  ? '正在读取设备设置…'
                  : !canConfigureBrowserUse
                    ? '当前设备服务暂不支持内置浏览器协作控制，请升级服务后使用'
                    : '允许当前会话的智能体在右侧内置浏览器中打开隔离标签页、点击交互与截图验收；随时点击页面即可无缝接管'
            }
            dataSlot="settings-browser-use-enabled-row"
          >
            <SettingsSwitch
              checked={browserUseEnabled}
              disabled={!canConfigureBrowserUse || browserSaving || archiveSaving}
              onCheckedChange={(checked) => void handleToggleBrowserUse(checked)}
              ariaLabel="允许智能体控制内置浏览器"
              dataSlot="settings-browser-use-enabled-switch"
            />
          </SettingsRow>

          <SettingsConditionalSubRow
            open={canConfigureBrowserUse && browserUseEnabled}
            rowId="settings-row-browser-use-domains"
            focused={focusRowId === 'settings-row-browser-use-domains'}
            dataSlot="settings-browser-use-domains"
          >
            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="text-[13px] font-medium text-foreground">
                  免域级审批的信任主机
                </div>
                <div className="text-[12px] leading-relaxed text-muted-foreground">
                  智能体访问此列表中的本地服务或受信域名时无需重复确认，访问列表外站点将弹窗征询你的授权（多个主机用逗号分隔）。
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={allowedDomainsText}
                    disabled={!canConfigureBrowserUse || browserSaving || archiveSaving}
                    onChange={(event) => setAllowedDomainsText(event.target.value)}
                    placeholder="localhost, 127.0.0.1, ::1"
                    aria-label="免域级审批的信任主机"
                    data-slot="settings-browser-use-domains-input"
                    className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-foreground placeholder:text-muted-foreground/70 focus:border-ring focus:outline-none select-text disabled:opacity-50"
                  />
                  <button
                    type="button"
                    disabled={!canConfigureBrowserUse || browserSaving || archiveSaving}
                    data-slot="settings-browser-use-domains-save"
                    onClick={() => void handleSaveAllowedDomains()}
                    className="inline-flex h-8 shrink-0 items-center rounded-md border border-border bg-background px-3 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent disabled:opacity-50"
                  >
                    保存
                  </button>
                </div>
              </div>

              <div className="border-t border-border/60 pt-2.5">
                <button
                  type="button"
                  data-slot="settings-browser-use-dev-disclosure"
                  onClick={() => setShowDeveloperBrowserOptions((prev) => !prev)}
                  className="text-[12px] font-medium text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
                >
                  {showDeveloperBrowserOptions ? '收起高级调试选项' : '展开高级调试选项（开发者模式）'}
                </button>

                {showDeveloperBrowserOptions ? (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/70 bg-background/60 p-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-[12.5px] font-medium text-foreground">
                        开发者模式 · 高级浏览器调试能力
                      </div>
                      <div className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">
                        默认关闭。开启后允许智能体在每次人工审批确认的前提下，执行白名单内的只读布局与样式诊断指令（不开放读取全局 Cookie 或写盘下载）。
                      </div>
                    </div>
                    <SettingsSwitch
                      checked={enableFullCdpAccess}
                      disabled={!canConfigureBrowserUse || browserSaving || archiveSaving}
                      onCheckedChange={(checked) => void handleToggleFullCdpAccess(checked)}
                      ariaLabel="高级浏览器调试能力"
                      dataSlot="settings-browser-use-full-cdp-switch"
                    />
                  </div>
                ) : null}
              </div>
            </div>
          </SettingsConditionalSubRow>
        </SettingsGroupCard>
      ) : null}
    </div>
  );
};
ConversationsPrivacySection.displayName = 'ConversationsPrivacySection';
