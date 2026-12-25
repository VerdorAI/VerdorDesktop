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
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { isMacPlatform } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useUiStore, type ColorPalette } from '@/stores/ui.store';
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

interface CategoryRowBlueprint {
  readonly key: NotificationCategoryKey;
  readonly rowId: string;
  readonly dataSlot: string;
}

const NOTIFICATION_CATEGORY_BLUEPRINTS: readonly CategoryRowBlueprint[] = Object.freeze([
  {
    key: 'approvalPending',
    rowId: 'settings-row-notifications-approval',
    dataSlot: 'settings-notifications-category-approval',
  },
  {
    key: 'turnCompleted',
    rowId: 'settings-row-notifications-completed',
    dataSlot: 'settings-notifications-category-completed',
  },
  {
    key: 'turnFailed',
    rowId: 'settings-row-notifications-failed',
    dataSlot: 'settings-notifications-category-failed',
  },
  {
    key: 'backgroundTask',
    rowId: 'settings-row-notifications-task',
    dataSlot: 'settings-notifications-category-task',
  },
  {
    key: 'automation',
    rowId: 'settings-row-notifications-automation',
    dataSlot: 'settings-notifications-category-automation',
  },
  {
    key: 'quotaThreshold',
    rowId: 'settings-row-notifications-quota',
    dataSlot: 'settings-notifications-category-quota',
  },
  {
    key: 'appUpdate',
    rowId: 'settings-row-notifications-update',
    dataSlot: 'settings-notifications-category-update',
  },
]);

function formatMuteUntilClock(unixMs: number, locale: string, fallback: string): string {
  try {
    return new Date(unixMs).toLocaleTimeString(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return fallback;
  }
}

// ==============================
// 导出通知设置分区主组件
// ==============================

/**
 * `[Renderer]` 设置大卡片「通知」独立分区。
 */
export const NotificationsSection: React.FC<NotificationsSectionProps> = ({ focusRowId }) => {
  const { t, locale } = useAppTranslation('settings');
  const notifications = useUiStore((s) => s.notifications);
  const colorPalette = useUiStore((s) => s.colorPalette);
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
            ? t('sections.notifications.feedback.notchDelivered')
            : t('sections.notifications.feedback.systemDelivered'),
        );
      } else {
        const reason = result.reason || t('sections.notifications.feedback.sendFailedDefault');
        setTestFeedback(reason);
        pushToast(reason, 'warning');
      }
      const nextSnap = await bridge.getStatus().catch(() => null);
      if (nextSnap) setRuntimeStatus(nextSnap);
    } catch {
      const reason = t('sections.notifications.feedback.sendError');
      setTestFeedback(reason);
      pushToast(reason, 'warning');
    } finally {
      setTesting(false);
    }
  }, [pushToast, t, testing]);

  const handleRequestWebPermission = React.useCallback(async () => {
    const bridge = getVerdorClient().notifications;
    if (!bridge?.requestWebPermission || requestingWebPerm) return;
    setRequestingWebPerm(true);
    try {
      const next = await bridge.requestWebPermission();
      setRuntimeStatus(next);
      if (next.webPermission === 'granted') {
        pushToast(t('sections.notifications.feedback.webPermissionGranted'), 'info');
      }
    } finally {
      setRequestingWebPerm(false);
    }
  }, [pushToast, requestingWebPerm, t]);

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
    isMacDesktop && notifications.macosStyle === 'notch'
      ? t('sections.notifications.previewNotchButton')
      : t('sections.notifications.sendTestButton');
  const failureBannerMessage =
    runtimeStatus.lastSystemFailureReason || runtimeStatus.lastNotchFailureReason;

  return (
    <div
      data-slot="settings-notifications-section"
      aria-label={t('sections.notifications.ariaLabel')}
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
              {t('sections.notifications.mutedBanner', {
                time: formatMuteUntilClock(
                  runtimeStatus.mutedUntilUnixMs,
                  locale,
                  t('sections.notifications.muteUntilFallback'),
                ),
              })}
            </span>
          </div>
          <button
            type="button"
            data-slot="settings-notifications-resume-mute"
            onClick={handleResumeMute}
            className="shrink-0 rounded-md border border-border bg-background px-2.5 py-1 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:border-emphasis/50 hover:text-emphasis"
          >
            {t('sections.notifications.resumeMute')}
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
              className="mt-0.5 size-4 shrink-0 text-emphasis"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <div className="min-w-0 text-[12.5px] leading-5 text-muted-foreground">
              {runtimeStatus.webPermission === 'denied'
                ? t('sections.notifications.webPermissionDenied')
                : runtimeStatus.webPermission === 'unsupported'
                  ? t('sections.notifications.webPermissionUnsupported')
                  : t('sections.notifications.webPermissionDefault')}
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
              {requestingWebPerm
                ? t('sections.notifications.requestingWebPermission')
                : t('sections.notifications.enableWebNotifications')}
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
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:border-emphasis/50 hover:text-emphasis"
            >
              <span>{t('sections.notifications.openOsSettings')}</span>
              <ExternalLink className="size-3" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Section 1：通知总控与即时测试 */}
      <SettingsGroupCard
        title={t('sections.notifications.masterTitle')}
        description={t('sections.notifications.masterDescription')}
        headerRight={
          <div className="flex items-center gap-2">
            {canOpenOsSettings && !failureBannerMessage ? (
              <button
                type="button"
                data-slot="settings-notifications-os-settings-link"
                onClick={handleOpenOsSettings}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-[12px] font-medium text-muted-foreground tx-fast cursor-pointer hover:border-input hover:text-foreground"
              >
                <span>{t('sections.notifications.osSettingsLink')}</span>
                <ExternalLink className="size-3" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}
            <button
              type="button"
              data-slot="settings-notifications-send-test"
              disabled={!notifications.enabled || testing}
              onClick={() => void handleSendTest()}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-[12.5px] font-medium text-foreground tx-fast cursor-pointer hover:border-emphasis/50 hover:bg-accent/60 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="size-3.5 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
              <span>{testing ? t('sections.notifications.sendingTest') : testButtonLabel}</span>
            </button>
          </div>
        }
        dataSlot="settings-notifications-master-card"
      >
        <SettingsRow
          rowId="settings-row-notifications-enabled"
          focused={focusRowId === 'settings-row-notifications-enabled'}
          dataSlot="settings-notifications-enabled-row"
          title={t('sections.notifications.enableTitle')}
          description={t('sections.notifications.enableDescription')}
        >
          <SettingsSwitch
            checked={notifications.enabled}
            onCheckedChange={handleToggleEnabled}
            ariaLabel={t('sections.notifications.enableTitle')}
            dataSlot="settings-notifications-enabled-switch"
          />
        </SettingsRow>

        {testFeedback ? (
          <div
            data-slot="settings-notifications-test-feedback"
            className="mt-1 flex items-center gap-1.5 px-0.5 text-[12px] text-muted-foreground"
          >
            <Sparkles className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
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
                {t('sections.notifications.styleSectionTitle')}
              </h2>
              <p className="mt-1 text-[12.5px] leading-5 text-muted-foreground">
                {t('sections.notifications.styleSectionDescription')}
              </p>
            </div>

            <MacosStylePickerGrid
              value={notifications.macosStyle}
              colorPalette={colorPalette}
              disabled={!notifications.enabled}
              notchAvailable={runtimeStatus.notchAvailable}
              onChange={handleSelectMacosStyle}
            />

            {!runtimeStatus.notchAvailable ? (
              <p
                data-slot="settings-notifications-notch-unavailable-hint"
                className="text-[12px] leading-5 text-muted-foreground"
              >
                {t('sections.notifications.notchUnavailableHint')}
              </p>
            ) : notifications.macosStyle === 'notch' && !runtimeStatus.hasPhysicalNotch ? (
              <p
                data-slot="settings-notifications-virtual-notch-hint"
                className="text-[12px] leading-5 text-muted-foreground"
              >
                {t('sections.notifications.virtualNotchHint')}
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
                    title={t('sections.notifications.notchLiveTitle')}
                    description={t('sections.notifications.notchLiveDescription')}
                  >
                    <SettingsSwitch
                      checked={notifications.notch.showLiveActivity}
                      disabled={!notifications.enabled}
                      onCheckedChange={(checked) =>
                        updateNotificationPreferences({
                          notch: { showLiveActivity: checked },
                        })
                      }
                      ariaLabel={t('sections.notifications.notchLiveTitle')}
                      dataSlot="settings-notifications-notch-live-switch"
                    />
                  </SettingsRow>

                  {runtimeStatus.hasPhysicalNotch ? (
                    <SettingsRow
                      rowId="settings-row-notifications-notch-avoid-sides"
                      focused={focusRowId === 'settings-row-notifications-notch-avoid-sides'}
                      dataSlot="settings-notifications-notch-avoid-sides-row"
                      title={t('sections.notifications.notchAvoidSidesTitle')}
                      description={t('sections.notifications.notchAvoidSidesDescription')}
                    >
                      <SettingsSwitch
                        checked={notifications.notch.avoidMenuBarSides}
                        disabled={!notifications.enabled}
                        onCheckedChange={(checked) =>
                          updateNotificationPreferences({
                            notch: { avoidMenuBarSides: checked },
                          })
                        }
                        ariaLabel={t('sections.notifications.notchAvoidSidesTitle')}
                        dataSlot="settings-notifications-notch-avoid-sides-switch"
                      />
                    </SettingsRow>
                  ) : null}

                  <SettingsRow
                    rowId="settings-row-notifications-notch-fullscreen"
                    focused={focusRowId === 'settings-row-notifications-notch-fullscreen'}
                    dataSlot="settings-notifications-notch-fullscreen-row"
                    title={t('sections.notifications.notchFullscreenTitle')}
                    description={t('sections.notifications.notchFullscreenDescription')}
                  >
                    <SettingsSwitch
                      checked={notifications.notch.pauseInFullscreen}
                      disabled={!notifications.enabled}
                      onCheckedChange={(checked) =>
                        updateNotificationPreferences({
                          notch: { pauseInFullscreen: checked },
                        })
                      }
                      ariaLabel={t('sections.notifications.notchFullscreenTitle')}
                      dataSlot="settings-notifications-notch-fullscreen-switch"
                    />
                  </SettingsRow>

                  <SettingsRow
                    rowId="settings-row-notifications-notch-screenshare"
                    focused={focusRowId === 'settings-row-notifications-notch-screenshare'}
                    dataSlot="settings-notifications-notch-screenshare-row"
                    title={t('sections.notifications.notchScreenShareTitle')}
                    description={t('sections.notifications.notchScreenShareDescription')}
                  >
                    <SettingsSwitch
                      checked={notifications.notch.hideDuringScreenShare}
                      disabled={!notifications.enabled}
                      onCheckedChange={(checked) =>
                        updateNotificationPreferences({
                          notch: { hideDuringScreenShare: checked },
                        })
                      }
                      ariaLabel={t('sections.notifications.notchScreenShareTitle')}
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
        title={t('sections.notifications.categoriesTitle')}
        description={t('sections.notifications.categoriesDescription')}
        dataSlot="settings-notifications-categories-card"
        className={cn(!notifications.enabled && 'opacity-55')}
      >
        {NOTIFICATION_CATEGORY_BLUEPRINTS.map((item) => {
          const itemTitle = t(`sections.notifications.categories.${item.key}.title`);
          const itemDescription = t(`sections.notifications.categories.${item.key}.description`);
          return (
            <SettingsRow
              key={item.key}
              rowId={item.rowId}
              focused={focusRowId === item.rowId}
              dataSlot={item.dataSlot}
              title={itemTitle}
              description={itemDescription}
            >
              <SettingsSwitch
                checked={notifications.categories[item.key]}
                disabled={!notifications.enabled}
                onCheckedChange={(checked) => handleToggleCategory(item.key, checked)}
                ariaLabel={itemTitle}
                dataSlot={`${item.dataSlot}-switch`}
              />
            </SettingsRow>
          );
        })}
      </SettingsGroupCard>

      <SettingsSectionDivider />

      {/* Section 4：声音与隐私 */}
      <SettingsGroupCard
        title={t('sections.notifications.privacyTitle')}
        description={t('sections.notifications.privacyDescription')}
        dataSlot="settings-notifications-privacy-card"
        className={cn(!notifications.enabled && 'opacity-55')}
      >
        <SettingsRow
          rowId="settings-row-notifications-sound"
          focused={focusRowId === 'settings-row-notifications-sound'}
          dataSlot="settings-notifications-sound-row"
          title={t('sections.notifications.soundTitle')}
          description={t('sections.notifications.soundDescription')}
        >
          <SettingsSwitch
            checked={notifications.soundEnabled}
            disabled={!notifications.enabled}
            onCheckedChange={(checked) =>
              updateNotificationPreferences({ soundEnabled: checked })
            }
            ariaLabel={t('sections.notifications.soundTitle')}
            dataSlot="settings-notifications-sound-switch"
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-notifications-preview"
          focused={focusRowId === 'settings-row-notifications-preview'}
          dataSlot="settings-notifications-preview-row"
          title={t('sections.notifications.previewTitle')}
          description={t('sections.notifications.previewDescription')}
        >
          <SettingsSwitch
            checked={notifications.showMessagePreview}
            disabled={!notifications.enabled}
            onCheckedChange={(checked) =>
              updateNotificationPreferences({ showMessagePreview: checked })
            }
            ariaLabel={t('sections.notifications.previewTitle')}
            dataSlot="settings-notifications-preview-switch"
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-notifications-lockscreen"
          focused={focusRowId === 'settings-row-notifications-lockscreen'}
          dataSlot="settings-notifications-lockscreen-row"
          title={t('sections.notifications.lockscreenTitle')}
          description={t('sections.notifications.lockscreenDescription')}
        >
          <SettingsSwitch
            checked={notifications.hideContentWhenLocked}
            disabled={!notifications.enabled}
            onCheckedChange={(checked) =>
              updateNotificationPreferences({ hideContentWhenLocked: checked })
            }
            ariaLabel={t('sections.notifications.lockscreenTitle')}
            dataSlot="settings-notifications-lockscreen-switch"
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-notifications-other-session"
          focused={focusRowId === 'settings-row-notifications-other-session'}
          dataSlot="settings-notifications-other-session-row"
          title={t('sections.notifications.otherSessionTitle')}
          description={t('sections.notifications.otherSessionDescription')}
        >
          <SettingsSwitch
            checked={notifications.notifyWhenInOtherSession}
            disabled={!notifications.enabled}
            onCheckedChange={(checked) =>
              updateNotificationPreferences({ notifyWhenInOtherSession: checked })
            }
            ariaLabel={t('sections.notifications.otherSessionTitle')}
            dataSlot="settings-notifications-other-session-switch"
          />
        </SettingsRow>

        {isElectron ? (
          <SettingsRow
            rowId="settings-row-notifications-badge"
            focused={focusRowId === 'settings-row-notifications-badge'}
            dataSlot="settings-notifications-badge-row"
            title={t('sections.notifications.badgeTitle')}
            description={t('sections.notifications.badgeDescription')}
          >
            <SettingsSwitch
              checked={notifications.badgeEnabled}
              disabled={!notifications.enabled}
              onCheckedChange={(checked) =>
                updateNotificationPreferences({ badgeEnabled: checked })
              }
              ariaLabel={t('sections.notifications.badgeTitle')}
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
  readonly colorPalette: ColorPalette;
  readonly disabled: boolean;
  readonly notchAvailable: boolean;
  readonly onChange: (style: MacosNotificationStyle) => void;
}

const MacosStylePickerGrid: React.FC<MacosStylePickerGridProps> = ({
  value,
  colorPalette,
  disabled,
  notchAvailable,
  onChange,
}) => {
  const { t } = useAppTranslation('settings');
  return (
    <div
      role="group"
      aria-label={t('sections.notifications.stylePickerAriaLabel')}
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
            ? 'border-[1.5px] border-emphasis'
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
          <span className="text-[13.5px] font-medium text-foreground">
            {t('sections.notifications.styleSystemTitle')}
          </span>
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
          {t('sections.notifications.styleSystemDescription')}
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
            ? 'border-[1.5px] border-emphasis'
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
          {/* 居中顶部灵动岛展开卡片示意（锁定暗色漆面底 + 当前配色作用域，避免浅色琴漆朱批下浓墨主色糊入黑底） */}
          <div
            data-palette-preview={colorPalette}
            className="theme-preview-dark absolute top-0 left-1/2 w-40 -translate-x-1/2 rounded-b-xl border-x border-b border-border/80 bg-[var(--sidebar)] px-2.5 pt-2 pb-2 text-foreground shadow-sm"
          >
            <div className="flex items-center justify-between">
              <span className="size-1.5 rounded-full bg-primary" />
              <span className="h-1 w-14 rounded-full bg-foreground/75" />
              <span className="h-1 w-3 rounded-full bg-primary/80" />
            </div>
            <div className="mt-2 h-1 w-28 rounded-full bg-muted-foreground/55" />
            <div className="mt-2 flex justify-end gap-1">
              <span className="h-2.5 w-8 rounded-sm bg-foreground/15" />
              <span className="h-2.5 w-10 rounded-sm bg-primary" />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[13.5px] font-medium text-foreground">
            {t('sections.notifications.styleNotchTitle')}
          </span>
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
          {t('sections.notifications.styleNotchDescription')}
        </span>
      </button>
    </div>
  );
};
