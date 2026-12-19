/**
 * `[Renderer]` 设置悬浮大卡片「通知」分区面板（`design/0073` & `design/0045`）。
 *
 * @remarks
 * - **跨平台条件裁剪**：
 *   - 仅 macOS Electron 桌面端展示「提醒方式」双图卡（系统通知 / 刘海灵动岛）与灵动岛专属选项；
 *     Windows、Linux 与纯浏览器端完全隐藏该章节（绝不展示灰态禁用卡）；
 *   - 纯浏览器端展示礼貌的「开启浏览器通知」用户手势授权横幅，绝不在挂载时自动弹窗索权；
 *   - 「应用图标未读标记」仅桌面端展示；
 * - **视觉与文案合规**：严格遵守 `spec/0007`（零工程黑话、中文书名号/引号「」）、
 *   `spec/0008`（100% 语义 Token、零硬编码 Hex、零 `transition-all`）、`spec/0015`（标准圆角阶梯）与
 *   `spec/0020`（复用 `VelvetCollapse`）。
 */

import * as React from 'react';
import {
  AlertCircle,
  Bell,
  BellOff,
  Check,
  ExternalLink,
  Send,
  Sparkles,
} from 'lucide-react';
import type {
  MacosNotificationStyle,
  NotificationCategoryKey,
  NotificationRuntimeStatus,
} from '@shared/types/notifications';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import { isMacPlatform } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useUiStore } from '@/stores/ui.store';
import {
  SettingsGroupCard,
  SettingsRow,
  SettingsSectionDivider,
  SettingsSwitch,
} from '../components/SettingRow';

// ==============================
// 导出组件属性与通知类别元信息
// ==============================

/** {@link NotificationsSection} 组件属性。 */
export interface NotificationsSectionProps {
  /** 从跨分组搜索或深链跳转过来时需要脉冲高亮的目标行标识。 */
  readonly focusRowId?: string | null;
}

interface CategoryItemMeta {
  readonly key: NotificationCategoryKey;
  readonly rowId: string;
  readonly dataSlot: string;
  readonly title: string;
  readonly description: string;
}

const NOTIFICATION_CATEGORY_ROWS: readonly CategoryItemMeta[] = Object.freeze([
  {
    key: 'approvalPending',
    rowId: 'settings-row-notifications-approval',
    dataSlot: 'settings-notifications-category-approval',
    title: '需要确认的操作',
    description: '智能体申请执行操作或需要你补充信息时立即提醒',
  },
  {
    key: 'turnCompleted',
    rowId: 'settings-row-notifications-completed',
    dataSlot: 'settings-notifications-category-completed',
    title: '对话完成',
    description: '后台对话生成完整回复后提醒',
  },
  {
    key: 'turnFailed',
    rowId: 'settings-row-notifications-failed',
    dataSlot: 'settings-notifications-category-failed',
    title: '对话执行出错',
    description: '对话运行中断或出现异常时提醒',
  },
  {
    key: 'backgroundTask',
    rowId: 'settings-row-notifications-task',
    dataSlot: 'settings-notifications-category-task',
    title: '后台任务结束',
    description: '耗时较长的后台命令执行完成或失败时提醒',
  },
  {
    key: 'automation',
    rowId: 'settings-row-notifications-automation',
    dataSlot: 'settings-notifications-category-automation',
    title: '定时任务结果',
    description: '自动化计划运行完成或失败时提醒',
  },
  {
    key: 'quotaThreshold',
    rowId: 'settings-row-notifications-quota',
    dataSlot: 'settings-notifications-category-quota',
    title: '额度接近上限',
    description: '已登录智能体的剩余额度达到预警阈值时提醒',
  },
  {
    key: 'appUpdate',
    rowId: 'settings-row-notifications-update',
    dataSlot: 'settings-notifications-category-update',
    title: '应用与服务更新',
    description: '检测到新版本可用时提醒',
  },
]);

function formatMuteUntilClock(unixMs: number): string {
  try {
    return new Date(unixMs).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return '稍后';
  }
}

// ==============================
// 导出通知设置分区主组件
// ==============================

/**
 * `[Renderer]` 设置大卡片「通知」独立分区。
 */
export const NotificationsSection: React.FC<NotificationsSectionProps> = ({ focusRowId }) => {
  const notifications = useUiStore((s) => s.notifications);
  const updateNotificationPreferences = useUiStore((s) => s.updateNotificationPreferences);
  const pushToast = useUiStore((s) => s.pushToast);

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.canUseNativeNotifications;
  const isWeb = capabilities.runtime === 'web';
  const fallbackPlatform: NotificationRuntimeStatus['platform'] = isWeb
    ? 'web'
    : isMacPlatform()
      ? 'darwin'
      : 'linux';

  const [runtimeStatus, setRuntimeStatus] = React.useState<NotificationRuntimeStatus>({
    platform: fallbackPlatform,
    osSupported: true,
    webPermission: isWeb ? 'default' : undefined,
    notchAvailable: isElectron && isMacPlatform(),
    hasPhysicalNotch: false,
    notchDisplayMode: isElectron && isMacPlatform() ? 'virtual_top_notch' : 'unavailable',
    notchActive: false,
    lastSystemFailureReason: null,
    lastNotchFailureReason: null,
    mutedUntilUnixMs: null,
  });
  const [testing, setTesting] = React.useState(false);
  const [requestingWebPerm, setRequestingWebPerm] = React.useState(false);
  const [testFeedback, setTestFeedback] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    const bridge = getVerdorClient().notifications;
    if (!bridge) return undefined;

    void bridge
      .getStatus()
      .then((snap) => {
        if (active && snap) {
          setRuntimeStatus(snap);
        }
      })
      .catch(() => {});

    const unsub = bridge.onStatusChanged((snap) => {
      if (active && snap) {
        setRuntimeStatus(snap);
      }
    });

    return () => {
      active = false;
      unsub();
    };
  }, []);

  const isMacDesktop = isElectron && (runtimeStatus.platform === 'darwin' || isMacPlatform());
  const canOpenOsSettings =
    isElectron && (runtimeStatus.platform === 'darwin' || runtimeStatus.platform === 'win32');
  const isMuted =
    typeof runtimeStatus.mutedUntilUnixMs === 'number' &&
    runtimeStatus.mutedUntilUnixMs > Date.now();

  const handleToggleEnabled = React.useCallback(
    (checked: boolean) => {
      updateNotificationPreferences({ enabled: checked });
    },
    [updateNotificationPreferences],
  );

  const handleSelectMacosStyle = React.useCallback(
    (style: MacosNotificationStyle) => {
      updateNotificationPreferences({ macosStyle: style });
    },
    [updateNotificationPreferences],
  );

  const handleToggleCategory = React.useCallback(
    (key: NotificationCategoryKey, checked: boolean) => {
      updateNotificationPreferences({
        categories: { [key]: checked },
      });
    },
    [updateNotificationPreferences],
  );

  const handleSendTest = React.useCallback(async () => {
    const bridge = getVerdorClient().notifications;
    if (!bridge || testing) return;
    setTesting(true);
    setTestFeedback(null);
    try {
      const result = await bridge.sendTest({
        channel: 'auto',
        kind: 'completed',
      });
      if (result.ok) {
        setTestFeedback(
          result.deliveredVia === 'notch'
            ? '已在屏幕顶部展示灵动岛预览提醒'
            : '已发送测试通知，请留意系统横幅提示',
        );
      } else {
        const reason = result.reason || '当前未能发送测试通知，请检查系统通知权限';
        setTestFeedback(reason);
        pushToast(reason, 'warning');
      }
      const nextSnap = await bridge.getStatus().catch(() => null);
      if (nextSnap) setRuntimeStatus(nextSnap);
    } catch {
      const reason = '未能发送测试通知，请稍后重试';
      setTestFeedback(reason);
      pushToast(reason, 'warning');
    } finally {
      setTesting(false);
    }
  }, [pushToast, testing]);

  const handleRequestWebPermission = React.useCallback(async () => {
    const bridge = getVerdorClient().notifications;
    if (!bridge?.requestWebPermission || requestingWebPerm) return;
    setRequestingWebPerm(true);
    try {
      const next = await bridge.requestWebPermission();
      setRuntimeStatus(next);
      if (next.webPermission === 'granted') {
        pushToast('已开启浏览器通知权限', 'info');
      }
    } finally {
      setRequestingWebPerm(false);
    }
  }, [pushToast, requestingWebPerm]);

  const handleResumeMute = React.useCallback(async () => {
    const bridge = getVerdorClient().notifications;
    if (!bridge) return;
    try {
      const next = await bridge.setMuteUntil(null);
      setRuntimeStatus(next);
    } catch {
      // 忽略瞬态错误
    }
  }, []);

  const handleOpenOsSettings = React.useCallback(() => {
    void getVerdorClient().notifications?.openOsSettings().catch(() => {});
  }, []);

  const testButtonLabel =
    isMacDesktop && notifications.macosStyle === 'notch' ? '预览灵动岛提醒' : '发送测试通知';
  const failureBannerMessage =
    runtimeStatus.lastSystemFailureReason || runtimeStatus.lastNotchFailureReason;

  return (
    <div
      data-slot="settings-notifications-section"
      aria-label="通知"
      className="flex flex-col gap-6"
    >
      {/* 临时暂停勿扰提示条 */}
      {isMuted && runtimeStatus.mutedUntilUnixMs ? (
        <div
          data-slot="settings-notifications-muted-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3"
        >
          <div className="flex min-w-0 items-center gap-2.5 text-[13px] text-foreground">
            <BellOff
              className="size-4 shrink-0 text-muted-foreground"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span>
              已临时暂停通知提醒至 {formatMuteUntilClock(runtimeStatus.mutedUntilUnixMs)}
            </span>
          </div>
          <button
            type="button"
            data-slot="settings-notifications-resume-mute"
            onClick={handleResumeMute}
            className="shrink-0 rounded-md border border-border bg-background px-2.5 py-1 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:border-primary/50 hover:text-primary"
          >
            立即恢复
          </button>
        </div>
      ) : null}

      {/* 纯 Web 浏览器权限引导条（严禁首屏自动弹窗，仅点击按钮触发权限申请） */}
      {isWeb && runtimeStatus.webPermission !== 'granted' ? (
        <div
          data-slot="settings-notifications-web-permission-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <Bell
              className="mt-0.5 size-4 shrink-0 text-primary"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <div className="min-w-0 text-[12.5px] leading-5 text-muted-foreground">
              {runtimeStatus.webPermission === 'denied'
                ? '浏览器已关闭当前站点的通知权限。如需接收后台对话完成或待确认提醒，请在地址栏站点设置中重新允许通知。'
                : runtimeStatus.webPermission === 'unsupported'
                  ? '当前浏览器环境暂不支持网页系统通知。'
                  : '授予浏览器通知权限后，切换至其他标签页时也能及时收到对话完成与待确认操作提醒。'}
            </div>
          </div>
          {runtimeStatus.webPermission === 'default' ? (
            <button
              type="button"
              data-slot="settings-notifications-request-web-permission"
              disabled={requestingWebPerm}
              onClick={handleRequestWebPermission}
              className="shrink-0 rounded-md bg-primary px-3 py-1.5 text-[12px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {requestingWebPerm ? '等待授权…' : '开启浏览器通知'}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* 系统权限或灵动岛降级提示条 */}
      {failureBannerMessage ? (
        <div
          data-slot="settings-notifications-failure-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <AlertCircle
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span className="text-[12.5px] leading-5 text-muted-foreground">
              {failureBannerMessage}
            </span>
          </div>
          {canOpenOsSettings ? (
            <button
              type="button"
              data-slot="settings-notifications-open-os-settings"
              onClick={handleOpenOsSettings}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:border-primary/50 hover:text-primary"
            >
              <span>打开系统通知设置</span>
              <ExternalLink className="size-3" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Section 1：通知总控与即时测试 */}
      <SettingsGroupCard
        title="通知总控"
        description="开启后，幽篁会在需要你确认操作或后台任务完成时主动提醒你"
        headerRight={
          <div className="flex items-center gap-2">
            {canOpenOsSettings && !failureBannerMessage ? (
              <button
                type="button"
                data-slot="settings-notifications-os-settings-link"
                onClick={handleOpenOsSettings}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-[12px] font-medium text-muted-foreground tx-fast cursor-pointer hover:border-input hover:text-foreground"
              >
                <span>系统通知设置</span>
                <ExternalLink className="size-3" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}
            <button
              type="button"
              data-slot="settings-notifications-send-test"
              disabled={!notifications.enabled || testing}
              onClick={() => void handleSendTest()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-[12.5px] font-medium text-foreground tx-fast cursor-pointer hover:border-primary/50 hover:bg-accent/60 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="size-3.5 text-primary" strokeWidth={1.75} aria-hidden="true" />
              <span>{testing ? '正在发送…' : testButtonLabel}</span>
            </button>
          </div>
        }
        dataSlot="settings-notifications-master-card"
      >
        <SettingsRow
          rowId="settings-row-notifications-enabled"
          focused={focusRowId === 'settings-row-notifications-enabled'}
          dataSlot="settings-notifications-enabled-row"
          title="开启通知"
          description="关闭后不再发送系统通知或顶部提醒，界面内的未读圆点不受影响"
        >
          <SettingsSwitch
            checked={notifications.enabled}
            onCheckedChange={handleToggleEnabled}
            ariaLabel="开启通知"
            dataSlot="settings-notifications-enabled-switch"
          />
        </SettingsRow>

        {testFeedback ? (
          <div
            data-slot="settings-notifications-test-feedback"
            className="mt-1 flex items-center gap-1.5 px-0.5 text-[12px] text-muted-foreground"
          >
            <Sparkles className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />
            <span>{testFeedback}</span>
          </div>
        ) : null}
      </SettingsGroupCard>

      {/* Section 2：提醒方式（仅 macOS 桌面端渲染；Windows / Linux / 纯 Web 端完全隐藏） */}
      {isMacDesktop ? (
        <>
          <SettingsSectionDivider />

          <section
            data-slot="settings-notifications-macos-style"
            data-settings-row-id="settings-row-notifications-macos-style"
            className={cn(
              'space-y-3 rounded-lg',
              focusRowId === 'settings-row-notifications-macos-style' && 'settings-row-focus-pulse',
              !notifications.enabled && 'opacity-55',
            )}
          >
            <div>
              <h2 className="text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
                提醒方式
              </h2>
              <p className="mt-1 text-[12.5px] leading-5 text-muted-foreground">
                选择在 macOS 通知中心接收提醒，或在屏幕顶部刘海区域以轻盈灵动岛展示
              </p>
            </div>

            <MacosStylePickerGrid
              value={notifications.macosStyle}
              disabled={!notifications.enabled}
              notchAvailable={runtimeStatus.notchAvailable}
              onChange={handleSelectMacosStyle}
            />

            {!runtimeStatus.notchAvailable ? (
              <p
                data-slot="settings-notifications-notch-unavailable-hint"
                className="text-[12px] leading-5 text-muted-foreground"
              >
                当前安装包未检测到顶部灵动岛组件，提醒将自动通过系统通知发送。
              </p>
            ) : notifications.macosStyle === 'notch' && !runtimeStatus.hasPhysicalNotch ? (
              <p
                data-slot="settings-notifications-virtual-notch-hint"
                className="text-[12px] leading-5 text-muted-foreground"
              >
                当前显示器无物理刘海，灵动岛将居中吸附在屏幕顶部菜单栏位置，直接展示简洁的运行状态文字。
              </p>
            ) : null}

            <VelvetCollapse
              open={notifications.enabled && notifications.macosStyle === 'notch'}
              dataSlot="settings-notifications-notch-options-collapse"
            >
              <div className="pt-1">
                <SettingsGroupCard dataSlot="settings-notifications-notch-options-card">
                  <SettingsRow
                    rowId="settings-row-notifications-notch-live"
                    focused={focusRowId === 'settings-row-notifications-notch-live'}
                    dataSlot="settings-notifications-notch-live-row"
                    title="在刘海显示后台进行中任务"
                    description="有智能体或后台任务运行时，在屏幕顶部显示精简状态，鼠标悬停可展开查看"
                  >
                    <SettingsSwitch
                      checked={notifications.notch.showLiveActivity}
                      disabled={!notifications.enabled}
                      onCheckedChange={(checked) =>
                        updateNotificationPreferences({
                          notch: { showLiveActivity: checked },
                        })
                      }
                      ariaLabel="在刘海显示后台进行中任务"
                      dataSlot="settings-notifications-notch-live-switch"
                    />
                  </SettingsRow>

                  {runtimeStatus.hasPhysicalNotch ? (
                    <SettingsRow
                      rowId="settings-row-notifications-notch-avoid-sides"
                      focused={focusRowId === 'settings-row-notifications-notch-avoid-sides'}
                      dataSlot="settings-notifications-notch-avoid-sides-row"
                      title="不占用菜单栏两侧空间"
                      description="收起态宽度严格锁定在物理刘海内，从刘海正下方轻垂展示，绝不遮挡右侧托盘图标"
                    >
                      <SettingsSwitch
                        checked={notifications.notch.avoidMenuBarSides}
                        disabled={!notifications.enabled}
                        onCheckedChange={(checked) =>
                          updateNotificationPreferences({
                            notch: { avoidMenuBarSides: checked },
                          })
                        }
                        ariaLabel="不占用菜单栏两侧空间"
                        dataSlot="settings-notifications-notch-avoid-sides-switch"
                      />
                    </SettingsRow>
                  ) : null}

                  <SettingsRow
                    rowId="settings-row-notifications-notch-fullscreen"
                    focused={focusRowId === 'settings-row-notifications-notch-fullscreen'}
                    dataSlot="settings-notifications-notch-fullscreen-row"
                    title="全屏应用时暂停灵动岛"
                    description="全屏观看视频或演示文稿时自动隐藏顶部灵动岛"
                  >
                    <SettingsSwitch
                      checked={notifications.notch.pauseInFullscreen}
                      disabled={!notifications.enabled}
                      onCheckedChange={(checked) =>
                        updateNotificationPreferences({
                          notch: { pauseInFullscreen: checked },
                        })
                      }
                      ariaLabel="全屏应用时暂停灵动岛"
                      dataSlot="settings-notifications-notch-fullscreen-switch"
                    />
                  </SettingsRow>

                  <SettingsRow
                    rowId="settings-row-notifications-notch-screenshare"
                    focused={focusRowId === 'settings-row-notifications-notch-screenshare'}
                    dataSlot="settings-notifications-notch-screenshare-row"
                    title="共享屏幕或录屏时隐藏"
                    description="在视频会议共享屏幕或录屏时自动隐藏灵动岛内容以保护隐私"
                  >
                    <SettingsSwitch
                      checked={notifications.notch.hideDuringScreenShare}
                      disabled={!notifications.enabled}
                      onCheckedChange={(checked) =>
                        updateNotificationPreferences({
                          notch: { hideDuringScreenShare: checked },
                        })
                      }
                      ariaLabel="共享屏幕或录屏时隐藏"
                      dataSlot="settings-notifications-notch-screenshare-switch"
                    />
                  </SettingsRow>
                </SettingsGroupCard>
              </div>
            </VelvetCollapse>
          </section>
        </>
      ) : null}

      <SettingsSectionDivider />

      {/* Section 3：提醒内容 */}
      <SettingsGroupCard
        title="提醒内容"
        description="按事件类型自由组合需要主动打扰的提醒场景"
        dataSlot="settings-notifications-categories-card"
        className={cn(!notifications.enabled && 'opacity-55')}
      >
        {NOTIFICATION_CATEGORY_ROWS.map((item) => (
          <SettingsRow
            key={item.key}
            rowId={item.rowId}
            focused={focusRowId === item.rowId}
            dataSlot={item.dataSlot}
            title={item.title}
            description={item.description}
          >
            <SettingsSwitch
              checked={notifications.categories[item.key]}
              disabled={!notifications.enabled}
              onCheckedChange={(checked) => handleToggleCategory(item.key, checked)}
              ariaLabel={item.title}
              dataSlot={`${item.dataSlot}-switch`}
            />
          </SettingsRow>
        ))}
      </SettingsGroupCard>

      <SettingsSectionDivider />

      {/* Section 4：声音与隐私 */}
      <SettingsGroupCard
        title="声音与隐私"
        description="控制提示音、消息内容预览以及多对话切换时的提醒静默规则"
        dataSlot="settings-notifications-privacy-card"
        className={cn(!notifications.enabled && 'opacity-55')}
      >
        <SettingsRow
          rowId="settings-row-notifications-sound"
          focused={focusRowId === 'settings-row-notifications-sound'}
          dataSlot="settings-notifications-sound-row"
          title="提醒提示音"
          description="发送提醒时播放系统默认提示音"
        >
          <SettingsSwitch
            checked={notifications.soundEnabled}
            disabled={!notifications.enabled}
            onCheckedChange={(checked) =>
              updateNotificationPreferences({ soundEnabled: checked })
            }
            ariaLabel="提醒提示音"
            dataSlot="settings-notifications-sound-switch"
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-notifications-preview"
          focused={focusRowId === 'settings-row-notifications-preview'}
          dataSlot="settings-notifications-preview-row"
          title="显示消息摘要"
          description="在未锁屏提醒中展示回复首句或操作摘要；关闭后仅提示有新动态"
        >
          <SettingsSwitch
            checked={notifications.showMessagePreview}
            disabled={!notifications.enabled}
            onCheckedChange={(checked) =>
              updateNotificationPreferences({ showMessagePreview: checked })
            }
            ariaLabel="显示消息摘要"
            dataSlot="settings-notifications-preview-switch"
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-notifications-lockscreen"
          focused={focusRowId === 'settings-row-notifications-lockscreen'}
          dataSlot="settings-notifications-lockscreen-row"
          title="锁屏时隐藏消息内容"
          description="电脑锁屏时自动隐藏对话标题与操作摘要，仅保留「幽篁有新动态」"
        >
          <SettingsSwitch
            checked={notifications.hideContentWhenLocked}
            disabled={!notifications.enabled}
            onCheckedChange={(checked) =>
              updateNotificationPreferences({ hideContentWhenLocked: checked })
            }
            ariaLabel="锁屏时隐藏消息内容"
            dataSlot="settings-notifications-lockscreen-switch"
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-notifications-other-session"
          focused={focusRowId === 'settings-row-notifications-other-session'}
          dataSlot="settings-notifications-other-session-row"
          title="查看其他对话时也提醒"
          description="窗口位于前台但正在浏览其他对话时，仍推送后台对话完成提醒"
        >
          <SettingsSwitch
            checked={notifications.notifyWhenInOtherSession}
            disabled={!notifications.enabled}
            onCheckedChange={(checked) =>
              updateNotificationPreferences({ notifyWhenInOtherSession: checked })
            }
            ariaLabel="查看其他对话时也提醒"
            dataSlot="settings-notifications-other-session-switch"
          />
        </SettingsRow>

        {isElectron ? (
          <SettingsRow
            rowId="settings-row-notifications-badge"
            focused={focusRowId === 'settings-row-notifications-badge'}
            dataSlot="settings-notifications-badge-row"
            title="应用图标未读标记"
            description="存在待确认操作时，在桌面应用图标上显示未读角标"
          >
            <SettingsSwitch
              checked={notifications.badgeEnabled}
              disabled={!notifications.enabled}
              onCheckedChange={(checked) =>
                updateNotificationPreferences({ badgeEnabled: checked })
              }
              ariaLabel="应用图标未读标记"
              dataSlot="settings-notifications-badge-switch"
            />
          </SettingsRow>
        ) : null}
      </SettingsGroupCard>
    </div>
  );
};
NotificationsSection.displayName = 'NotificationsSection';

// ==============================
// 私有 macOS 提醒方式可视化双图卡
// ==============================

interface MacosStylePickerGridProps {
  readonly value: MacosNotificationStyle;
  readonly disabled: boolean;
  readonly notchAvailable: boolean;
  readonly onChange: (style: MacosNotificationStyle) => void;
}

const MacosStylePickerGrid: React.FC<MacosStylePickerGridProps> = ({
  value,
  disabled,
  notchAvailable,
  onChange,
}) => (
  <div
    role="group"
    aria-label="提醒方式"
    data-slot="settings-notifications-style-picker"
    className="grid grid-cols-1 gap-3 sm:grid-cols-2"
  >
    {/* 卡片 1：系统通知 */}
    <button
      type="button"
      data-slot="settings-notifications-style-system"
      aria-pressed={value === 'system'}
      disabled={disabled}
      onClick={() => onChange('system')}
      className={cn(
        'group relative flex flex-col rounded-lg bg-card/70 p-3 text-left tx-fast cursor-pointer disabled:cursor-not-allowed',
        value === 'system'
          ? 'border-[1.5px] border-primary'
          : 'border border-border/80 hover:border-foreground/30',
      )}
    >
      <div className="relative mb-2.5 h-24 w-full overflow-hidden rounded-md border border-border/70 bg-[var(--sidebar)]">
        {/* 微缩菜单栏 */}
        <div className="flex h-4 items-center justify-between border-b border-border/50 bg-background/70 px-2">
          <div className="flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-muted-foreground/50" />
            <span className="h-1 w-6 rounded-full bg-muted-foreground/35" />
          </div>
          <span className="h-1 w-5 rounded-full bg-muted-foreground/35" />
        </div>
        {/* 右上角系统通知横幅示意 */}
        <div className="absolute top-6 right-2.5 w-36 rounded-md border border-border bg-card p-2 shadow-xs">
          <div className="flex items-center gap-1.5">
            <span className="size-2 shrink-0 rounded-full bg-primary" />
            <span className="h-1.5 w-16 rounded-full bg-foreground/75" />
          </div>
          <div className="mt-1.5 h-1 w-24 rounded-full bg-muted-foreground/40" />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="text-[13.5px] font-medium text-foreground">系统通知</span>
        {value === 'system' ? (
          <span
            aria-hidden="true"
            className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
          >
            <Check className="size-2.5" strokeWidth={2.75} />
          </span>
        ) : null}
      </div>
      <span className="mt-0.5 text-[12px] leading-4 text-muted-foreground">
        使用 macOS 通知中心横幅与角标
      </span>
    </button>

    {/* 卡片 2：刘海灵动岛 */}
    <button
      type="button"
      data-slot="settings-notifications-style-notch"
      aria-pressed={value === 'notch'}
      disabled={disabled || !notchAvailable}
      onClick={() => onChange('notch')}
      className={cn(
        'group relative flex flex-col rounded-lg bg-card/70 p-3 text-left tx-fast cursor-pointer disabled:cursor-not-allowed disabled:opacity-60',
        value === 'notch'
          ? 'border-[1.5px] border-primary'
          : 'border border-border/80 hover:border-foreground/30',
      )}
    >
      <div className="relative mb-2.5 h-24 w-full overflow-hidden rounded-md border border-border/70 bg-[var(--sidebar)]">
        {/* 微缩菜单栏 + 顶部齐平刘海灵动岛 */}
        <div className="flex h-4 items-center justify-between border-b border-border/50 bg-background/70 px-2">
          <div className="flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-muted-foreground/50" />
            <span className="h-1 w-6 rounded-full bg-muted-foreground/35" />
          </div>
          <span className="h-1 w-5 rounded-full bg-muted-foreground/35" />
        </div>
        {/* 居中顶部灵动岛展开卡片示意 */}
        <div className="absolute top-0 left-1/2 w-40 -translate-x-1/2 rounded-b-xl border-x border-b border-border/80 bg-foreground px-2.5 pt-2 pb-2 text-background shadow-sm">
          <div className="flex items-center justify-between">
            <span className="size-1.5 rounded-full bg-primary" />
            <span className="h-1 w-14 rounded-full bg-background/75" />
            <span className="h-1 w-3 rounded-full bg-primary/80" />
          </div>
          <div className="mt-2 h-1 w-28 rounded-full bg-background/45" />
          <div className="mt-2 flex justify-end gap-1">
            <span className="h-2.5 w-8 rounded-sm bg-background/20" />
            <span className="h-2.5 w-10 rounded-sm bg-primary" />
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="text-[13.5px] font-medium text-foreground">刘海灵动岛</span>
        {value === 'notch' ? (
          <span
            aria-hidden="true"
            className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
          >
            <Check className="size-2.5" strokeWidth={2.75} />
          </span>
        ) : null}
      </div>
      <span className="mt-0.5 text-[12px] leading-4 text-muted-foreground">
        贴合屏幕顶部刘海展示，不打断当前窗口焦点
      </span>
    </button>
  </div>
);
