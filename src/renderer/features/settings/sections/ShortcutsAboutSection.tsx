/**
 * `[Renderer]` 设置悬浮大卡片「快捷键与关于」分组面板。
 *
 * @remarks
 * 收口三大只读信息模块并严守 `spec/0007` L0–L3 分层红线：
 * 1. `settings-row-shortcuts`：高频桌面快捷键速查表（基于 {@link isMacPlatform} 与
 *    {@link formatKeybindingHint} 按宿主操作系统自动映射）；
 * 2. `settings-row-about-version`：官方 {@link VerdorBrandIcon}、桌面端版本号与已连设备服务版本
 *    （首期严格只读展示，不渲染无后端支撑的假更新下载按钮）；
 * 3. `settings-row-diagnostics-hint`：底部 L3 克制轻指引，引导通过全局命令面板或一键按钮按需
 *    呼出 `DiagnosticsModal`。
 */

import * as React from 'react';
import { Activity, Download, Info, Keyboard, RefreshCw } from 'lucide-react';
import type { DesktopUpdaterSnapshot } from '@shared/contracts/desktop-api';
import { VerdorBrandIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { formatKeybindingHint, isMacPlatform } from '@/lib/keybindings';
import { getVerdorClient } from '@/platform';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { SettingsGroupCard } from '../components/SettingRow';

// ==============================
// 导出属性契约与常量定义
// ==============================

/** {@link ShortcutsAboutSection} 组件输入属性。 */
export interface ShortcutsAboutSectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

const DESKTOP_APP_VERSION = 'v0.1.0';

interface ShortcutEntry {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly combo: string;
}

const HIGH_FREQUENCY_SHORTCUTS: readonly ShortcutEntry[] = Object.freeze([
  {
    id: 'command-palette',
    label: '打开全局命令面板',
    description: '快速检索指令、切换会话或按需打开系统诊断',
    combo: 'mod+k',
  },
  {
    id: 'open-settings',
    label: '打开设置',
    description: '在当前工作台之上呼出居中设置大卡片',
    combo: 'mod+,',
  },
  {
    id: 'new-session',
    label: '新建对话',
    description: '进入新对话草稿并选择关联项目文件夹',
    combo: 'mod+n',
  },
  {
    id: 'toggle-sidebar',
    label: '切换左侧边栏',
    description: '展开或收起左侧对话导航栏，专注主阅读区',
    combo: 'mod+\\',
  },
  {
    id: 'toggle-right-panel',
    label: '切换右侧协作面板',
    description: '展开或收起右侧文件、Git、终端与浏览器协作区',
    combo: 'mod+.',
  },
  {
    id: 'dismiss-overlay',
    label: '逐层关闭浮层',
    description: '按优先级依次关闭弹窗、确认框、设置卡片与侧滑层',
    combo: 'escape',
  },
  {
    id: 'quit-app',
    label: '安全退出应用',
    description: '连按两次或持续长按确认退出，防止编码时误触关闭',
    combo: 'mod+q',
  },
]);

// ==============================
// 导出快捷键与关于设置分区组件
// ==============================

/**
 * `[Renderer]` 设置大卡片「快捷键与关于」分组内容面板。
 */
export const ShortcutsAboutSection: React.FC<ShortcutsAboutSectionProps> = ({ focusRowId }) => {
  const handshake = useConnectionStore((s) => s.connection.handshake);
  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const setDiagnosticsModalOpen = useUiStore((s) => s.setDiagnosticsModalOpen);
  const [updateSnapshot, setUpdateSnapshot] = React.useState<DesktopUpdaterSnapshot | null>(null);

  const client = React.useMemo(() => {
    try {
      return getVerdorClient();
    } catch {
      return null;
    }
  }, []);
  const updater = client?.updater;

  React.useEffect(() => {
    if (!updater) {
      return;
    }
    let mounted = true;
    void updater
      .getUpdateState()
      .then((snap) => {
        if (mounted) {
          setUpdateSnapshot(snap);
        }
      })
      .catch(() => {
        // 静默回退只读版本展示
      });
    const unsub = updater.onUpdateStateChanged((snap) => {
      if (mounted) {
        setUpdateSnapshot(snap);
      }
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, [updater]);

  const mac = isMacPlatform();
  const paletteShortcutText = mac ? 'Command + K' : 'Ctrl + K';
  const displayDesktopVer = updateSnapshot?.desktopVersion
    ? `v${updateSnapshot.desktopVersion}`
    : DESKTOP_APP_VERSION;
  const checking = Boolean(updateSnapshot?.checking);
  const desktopUpdate = updateSnapshot?.desktop;
  const serviceUpdate = updateSnapshot?.service;

  return (
    <div data-slot="settings-section-about" className="space-y-4">
      {/* 1. 高频快捷键速查表 */}
      <SettingsGroupCard
        rowId="settings-row-shortcuts"
        focused={focusRowId === 'settings-row-shortcuts'}
        dataSlot="settings-shortcuts-card"
        title={
          <span className="inline-flex items-center gap-2">
            <Keyboard className="size-4 text-primary" strokeWidth={1.75} />
            <span>高频快捷键</span>
          </span>
        }
        description={
          mac
            ? '已自动适配 macOS 键位映射（Command / Esc）。'
            : '已自动适配当前系统键位映射（Ctrl / Esc）。'
        }
      >
        <div className="divide-y divide-border">
          {HIGH_FREQUENCY_SHORTCUTS.map((item) => {
            const keyHint = formatKeybindingHint(item.combo, mac);
            return (
              <div
                key={item.id}
                data-slot={`settings-shortcut-${item.id}`}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-medium text-foreground">{item.label}</div>
                  <div className="mt-0.5 text-[12px] text-muted-foreground">
                    {item.description}
                  </div>
                </div>
                <kbd className="inline-flex shrink-0 items-center rounded-md border border-border bg-muted px-2 py-1 font-mono text-[12px] font-medium text-foreground shadow-xs">
                  {keyHint}
                </kbd>
              </div>
            );
          })}
        </div>
      </SettingsGroupCard>

      {/* 2. 应用版本与关于（支持连接真实后端后协同检测桌面端与已连设备服务更新） */}
      <SettingsGroupCard
        rowId="settings-row-about-version"
        focused={focusRowId === 'settings-row-about-version'}
        dataSlot="settings-about-version-card"
        title={
          <span className="inline-flex items-center gap-2">
            <Info className="size-4 text-primary" strokeWidth={1.75} />
            <span>应用版本与关于</span>
          </span>
        }
      >
        <div className="space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-border bg-background">
                <VerdorBrandIcon size={28} label="幽篁桌面端" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[15px] font-medium text-foreground">幽篁桌面端</span>
                  <span
                    data-slot="settings-about-desktop-version"
                    className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[11.5px] tabular text-foreground"
                  >
                    {displayDesktopVer}
                  </span>
                </div>
                <div className="mt-0.5 text-[12px] text-muted-foreground">
                  Verdor · 清净高效的智能体协作工作台
                </div>
              </div>
            </div>

            {updater ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={checking}
                data-slot="settings-about-check-update-btn"
                onClick={() => void updater.checkForUpdates()}
                className="h-8 gap-1.5 text-[12px]"
              >
                <RefreshCw
                  className={checking ? 'size-3.5 animate-spin' : 'size-3.5'}
                  strokeWidth={1.75}
                />
                <span>{checking ? '正在检查…' : '检查更新'}</span>
              </Button>
            ) : null}
          </div>

          {desktopUpdate &&
          (desktopUpdate.status === 'available' ||
            desktopUpdate.status === 'downloading' ||
            desktopUpdate.status === 'downloaded' ||
            desktopUpdate.status === 'up-to-date' ||
            desktopUpdate.status === 'error') ? (
            <div
              data-slot="settings-about-update-status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5"
            >
              <div className="min-w-0 flex-1 text-[12.5px]">
                {desktopUpdate.status === 'up-to-date' ? (
                  <span className="text-muted-foreground">
                    当前桌面端已是最新版本（v{desktopUpdate.latestVersion}）。
                  </span>
                ) : desktopUpdate.status === 'error' ? (
                  <span className="text-muted-foreground">
                    暂未获取到更新信息，请检查网络连通性后重试。
                  </span>
                ) : desktopUpdate.status === 'downloading' ? (
                  <span className="text-foreground">
                    正在下载新版本 v{desktopUpdate.latestVersion}（{desktopUpdate.progressPercent}%）
                  </span>
                ) : desktopUpdate.status === 'downloaded' ? (
                  <span className="font-medium text-primary">
                    新版本 v{desktopUpdate.latestVersion} 已就绪，重启应用即可生效。
                  </span>
                ) : (
                  <span className="font-medium text-primary">
                    发现新版本 v{desktopUpdate.latestVersion}
                    {desktopUpdate.mandatory ? '（建议尽快升级）' : ''}
                  </span>
                )}
              </div>

              {desktopUpdate.status === 'available' && updater ? (
                <Button
                  type="button"
                  size="sm"
                  data-slot="settings-about-download-update-btn"
                  onClick={() => void updater.downloadDesktopUpdate()}
                  className="h-7 gap-1.5 px-2.5 text-[12px]"
                >
                  <Download className="size-3.5" strokeWidth={1.75} />
                  <span>获取更新</span>
                </Button>
              ) : desktopUpdate.status === 'error' && updater ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-slot="settings-about-retry-update-btn"
                  onClick={() => void updater.checkForUpdates()}
                  className="h-7 px-2.5 text-[12px]"
                >
                  重试检查
                </Button>
              ) : desktopUpdate.status === 'downloaded' && updater ? (
                <Button
                  type="button"
                  size="sm"
                  data-slot="settings-about-install-update-btn"
                  onClick={() => void updater.quitAndInstallUpdate()}
                  className="h-7 px-2.5 text-[12px]"
                >
                  重启并安装
                </Button>
              ) : null}
            </div>
          ) : null}

          {serviceUpdate?.hasUpdate && serviceUpdate.isExternalNode ? (
            <div
              data-slot="settings-about-service-update-banner"
              className="rounded-lg border border-border bg-muted/30 px-3.5 py-2 text-[12px] text-muted-foreground"
            >
              当前连接的设备服务版本（{serviceUpdate.currentVersion}）可升级至{' '}
              <span className="font-mono text-foreground">v{serviceUpdate.latestVersion}</span>
              ，建议在空闲时更新对应主机上的服务进程。
            </div>
          ) : null}

          <div className="grid gap-2.5 rounded-lg border border-border bg-background/50 p-3 sm:grid-cols-2">
            <div className="space-y-0.5">
              <div className="text-[11.5px] text-muted-foreground">已连设备服务版本</div>
              <div
                data-slot="settings-about-daemon-version"
                className="font-mono text-[12.5px] font-medium text-foreground tabular"
              >
                {connectionStatus === 'connected' && handshake?.daemonVersion
                  ? handshake.daemonVersion
                  : '未连接'}
              </div>
            </div>
            <div className="space-y-0.5">
              <div className="text-[11.5px] text-muted-foreground">通信协议版本</div>
              <div
                data-slot="settings-about-protocol-version"
                className="font-mono text-[12.5px] font-medium text-foreground tabular"
              >
                {connectionStatus === 'connected' && handshake?.protocolVersion
                  ? handshake.protocolVersion
                  : '—'}
              </div>
            </div>
          </div>

          <p className="text-[12px] leading-relaxed text-muted-foreground">
            已连设备的服务版本与通信协议版本随连接状态实时同步；安装包默认内置匹配版本服务内核。
          </p>
        </div>
      </SettingsGroupCard>

      {/* 3. 底部 L3 按需系统诊断轻指引 */}
      <SettingsGroupCard
        rowId="settings-row-diagnostics-hint"
        focused={focusRowId === 'settings-row-diagnostics-hint'}
        dataSlot="settings-diagnostics-hint-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2 text-[12.5px] text-muted-foreground">
            <Activity className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
            <span>
              需要查看进程状态或导出排障日志？随时按{' '}
              <span className="font-mono text-foreground">{paletteShortcutText}</span>{' '}
              搜索「系统诊断」。
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-slot="settings-open-diagnostics-btn"
            className="h-7 shrink-0 px-2.5 text-[12px] text-muted-foreground hover:text-foreground"
            onClick={() => setDiagnosticsModalOpen(true)}
          >
            打开系统诊断
          </Button>
        </div>
      </SettingsGroupCard>
    </div>
  );
};
ShortcutsAboutSection.displayName = 'ShortcutsAboutSection';
