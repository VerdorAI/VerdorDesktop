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
import { getVerdorClient } from '@/platform';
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
  const [browserSaving, setBrowserSaving] = React.useState(false);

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
    if (!isConnected || browserSaving) return;
    const prev = allowInternalCookies;
    setAllowInternalCookies(next);
    setBrowserSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({
        allowBrowserInternalCookies: next,
      });
      const resolved = Boolean(updated.allowBrowserInternalCookies);
      setSummary(updated);
      setAllowInternalCookies(resolved);
      notifyBrowserInternalCookiesChanged(resolved);
    } catch (error) {
      setAllowInternalCookies(prev);
      pushToast(
        `更新内置浏览器 Cookie 授权失败：${error instanceof Error ? error.message : String(error)}`,
        'error',
      );
    } finally {
      setBrowserSaving(false);
    }
  };

  const handleViewArchivedConversations = () => {
    setSidebarOpen(true);
    closeSettingsModal();
    pushToast('已展开左侧栏，可在对话列表中查看已归档对话');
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
          description="当前设备服务暂不支持自动归档周期，更新服务后即可按天自动收纳"
        >
          <span
            data-slot="settings-auto-archive-status"
            className="inline-flex h-7 items-center rounded-md border border-border bg-muted/50 px-2.5 text-[12px] text-muted-foreground"
          >
            暂不可用
          </span>
        </SettingsRow>

        <SettingsRow
          title={
            <span className="inline-flex items-center gap-2">
              <Archive className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
              <span>已归档对话清单</span>
            </span>
          }
          description="查看曾手动归档的历史对话，随时可恢复至活跃会话列表"
        >
          <button
            type="button"
            data-slot="settings-open-archived-btn"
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
              disabled={!isConnected || !browserSupported || !webPreviewEnabled || browserSaving}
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
