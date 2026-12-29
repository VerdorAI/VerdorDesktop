/**
 * `[Renderer]` 全局定时更新检查与常驻更新 Toast 提示协调器（`design/0060`、`design/0099`）。
 *
 * @remarks
 * - Electron 桌面端由主进程 `DesktopUpdaterService` 每小时静默巡检（含系统休眠唤醒补检），本协调器
 *   订阅 `updater.onUpdateStateChanged` 实时同步；纯 Web 运行时额外维护同周期（1 小时）远端服务静默巡检；
 * - 发现桌面端本体或已连可升级配套服务存在新版本时，合并推送**唯一一条**常驻 Toast（`durationMs: 0`，
 *   零倒计时微丝、永不自动消失），直到用户主动点击关闭（`×` / 划除）或完成/开始升级；
 * - 后台每小时重检期间（`checking === true`）保持在场常驻卡片不动防闪烁；用户本次运行手动关闭某版本后
 *   不再重复打扰该版本，直至检测到更新的版本号、安装包下载就绪或重启应用后再提醒。
 */

import * as React from 'react';
import {
  compareSemver,
  stripLeadingV,
  type DesktopUpdaterSnapshot,
  type LinkedServiceUpdateInfo,
} from '@shared/contracts/apis/updater';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useUiStore, type UiToastLevel } from '@/stores/ui.store';

// ==============================
// 导出常量、类型与纯状态推导函数
// ==============================

/** 全局常驻更新 Toast 去重键。 */
export const UPDATE_TOAST_DEDUPE_KEY = 'app-update-available';

/** 纯 Web 运行时每小时静默巡检已连设备服务的周期（毫秒）。 */
export const WEB_PERIODIC_UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

/** 本次运行期间用户已手动关闭的版本集合（桌面态区分 `avail:` 与 `ready:`，服务态按版本号去重）。 */
export interface DismissedUpdateVersions {
  readonly desktopKeys: ReadonlySet<string>;
  readonly serviceVersions: ReadonlySet<string>;
}

/** 根据更新快照推导出的常驻 Toast 决策结果。 */
export type UpdateToastDecision =
  | { readonly kind: 'hold' }
  | { readonly kind: 'clear' }
  | {
      readonly kind: 'show';
      readonly level: UiToastLevel;
      readonly message: string;
      readonly description: string;
      readonly actionLabel: string;
      readonly desktopKey: string | null;
      readonly serviceVersion: string | null;
      readonly signature: string;
    };

function formatDisplayVersion(raw: string): string {
  const clean = stripLeadingV(raw);
  return clean ? `v${clean}` : '';
}

function isActionableUpgradableService(svc: LinkedServiceUpdateInfo): boolean {
  if (!svc.hasUpdate || !svc.updatable) return false;
  if (svc.updateStrategy === 'external_guide') return false;
  if (svc.isExternalNode && !svc.remoteUpdateAllowed) return false;
  if (
    svc.status === 'downloading' ||
    svc.status === 'verifying' ||
    svc.status === 'staging' ||
    svc.status === 'restarting'
  ) {
    return false;
  }
  const latest = stripLeadingV(svc.latestVersion);
  if (!latest) return false;
  const current = stripLeadingV(svc.currentVersion);
  if (current && compareSemver(latest, current) <= 0) return false;
  return true;
}

/**
 * 根据 {@link DesktopUpdaterSnapshot} 与本次运行已关闭版本集合，纯计算常驻更新 Toast 展示方案。
 *
 * @remarks
 * - `checking === true` 或 `desktop.status === 'checking'` 时返回 `{ kind: 'hold' }`，防止每小时后台重检时卡片闪烁；
 * - 桌面端处于 `downloading / verifying / installing` 时视为用户已在执行升级，返回 `{ kind: 'clear' }` 自动收起；
 * - 合并桌面端本体与全部已连可升级服务为唯一一条常驻提醒，优先突出桌面端已下载就绪或可用新版本。
 */
export function deriveUpdateToastDescriptor(
  snapshot: DesktopUpdaterSnapshot,
  dismissed: DismissedUpdateVersions,
  locale?: string,
): UpdateToastDecision {
  if (snapshot.checking || snapshot.desktop.status === 'checking') {
    return { kind: 'hold' };
  }

  const desktopStatus = snapshot.desktop.status;
  const desktopInProgress =
    desktopStatus === 'downloading' ||
    desktopStatus === 'verifying' ||
    desktopStatus === 'installing';
  if (desktopInProgress) {
    return { kind: 'clear' };
  }

  const desktopReady = desktopStatus === 'downloaded';
  const desktopAvailable = desktopStatus === 'available' || desktopReady;
  const rawDesktopVer = desktopAvailable ? stripLeadingV(snapshot.desktop.latestVersion) : '';
  const currentDesktopVer = stripLeadingV(snapshot.desktopVersion);
  const desktopVer =
    rawDesktopVer && (!currentDesktopVer || compareSemver(rawDesktopVer, currentDesktopVer) > 0)
      ? rawDesktopVer
      : '';
  const desktopKey = desktopVer ? `${desktopReady ? 'ready' : 'avail'}:${desktopVer}` : null;

  // 汇总全部已连可升级服务（合并 servicesByNodeId、聚焦 service 与可选内嵌基线更新）
  const upgradableServiceVersions: string[] = [];
  const seenServiceFingerprints = new Set<string>();
  const collectService = (svc: LinkedServiceUpdateInfo | null | undefined, nodeKey?: string) => {
    if (!svc || !isActionableUpgradableService(svc)) return;
    const latest = stripLeadingV(svc.latestVersion);
    const fingerprint = `${nodeKey ?? ''}|${stripLeadingV(svc.currentVersion)}|${latest}|${svc.installKind}`;
    if (seenServiceFingerprints.has(fingerprint)) return;
    seenServiceFingerprints.add(fingerprint);
    upgradableServiceVersions.push(latest);
  };

  if (snapshot.servicesByNodeId && Object.keys(snapshot.servicesByNodeId).length > 0) {
    for (const [nodeId, svc] of Object.entries(snapshot.servicesByNodeId)) {
      collectService(svc, nodeId);
    }
  } else if (snapshot.service) {
    collectService(snapshot.service, 'focused');
  }

  const bundled = snapshot.desktop.bundledDaemon;
  if (bundled?.syncStatus === 'optional_available' && upgradableServiceVersions.length === 0) {
    const bundledVer = stripLeadingV(bundled.version);
    const installedVer = stripLeadingV(bundled.installedVersion ?? '');
    if (bundledVer && (!installedVer || compareSemver(bundledVer, installedVer) > 0)) {
      upgradableServiceVersions.push(bundledVer);
    }
  }

  let topServiceVersion: string | null = null;
  for (const ver of upgradableServiceVersions) {
    if (!topServiceVersion || compareSemver(ver, topServiceVersion) > 0) {
      topServiceVersion = ver;
    }
  }
  const upgradableServiceCount = upgradableServiceVersions.length;

  const showDesktop = Boolean(desktopKey && desktopVer && !dismissed.desktopKeys.has(desktopKey));
  const showService = Boolean(
    topServiceVersion && !dismissed.serviceVersions.has(topServiceVersion),
  );

  if (!showDesktop && !showService) {
    return { kind: 'clear' };
  }

  const lng = locale || getActiveRendererLocale();
  const t = (key: string, params?: Record<string, unknown>) =>
    String(rendererI18n.t(`notifications:updateToast.${key}`, { lng, ...(params ?? {}) }));

  let level: UiToastLevel;
  let message: string;
  let description: string;
  let actionLabel: string;

  if (showDesktop && desktopReady) {
    level = 'success';
    message = t('desktopReadyTitle', { version: formatDisplayVersion(desktopVer) });
    description = showService
      ? t('desktopReadyWithServiceDesc', {
          serviceVersion: formatDisplayVersion(topServiceVersion!),
        })
      : t('desktopReadyDesc');
    actionLabel = t('actionInstall');
  } else if (showDesktop) {
    level = 'info';
    message = t('desktopAvailableTitle', { version: formatDisplayVersion(desktopVer) });
    description = showService
      ? t('desktopAndServiceDesc', { serviceVersion: formatDisplayVersion(topServiceVersion!) })
      : t('desktopAvailableDesc');
    actionLabel = t('actionView');
  } else {
    level = 'info';
    message = t('serviceAvailableTitle', { version: formatDisplayVersion(topServiceVersion!) });
    description =
      upgradableServiceCount > 1
        ? t('serviceMultiAvailableDesc', { count: upgradableServiceCount })
        : t('serviceAvailableDesc');
    actionLabel = t('actionView');
  }

  const activeDesktopKey = showDesktop ? desktopKey : null;
  const activeServiceVersion = showService ? topServiceVersion : null;

  return {
    kind: 'show',
    level,
    message,
    description,
    actionLabel,
    desktopKey: activeDesktopKey,
    serviceVersion: activeServiceVersion,
    signature: `${level}|${message}|${description}|${actionLabel}|${activeDesktopKey ?? ''}|${activeServiceVersion ?? ''}`,
  };
}

// ==============================
// 导出常驻更新 Toast 协调组件
// ==============================

interface ActiveUpdateToastRecord {
  readonly toastId: string;
  readonly signature: string;
  readonly desktopKey: string | null;
  readonly serviceVersion: string | null;
}

/**
 * `[Renderer]` 无 UI 渲染的定时更新检测与常驻 Toast 提示协调组件。
 *
 * @remarks
 * 挂载于非透明浮窗根布局（`AppRootLayout`）内，常驻监听更新桥接广播并维护单条常驻更新 Toast；
 * 仅在用户主动点击关闭按钮或划除时将该版本记入本次运行忽略集合，绝不自动消失。
 */
export const UpdateToastCoordinator: React.FC = () => {
  const dismissedDesktopKeysRef = React.useRef<Set<string>>(new Set());
  const dismissedServiceVersionsRef = React.useRef<Set<string>>(new Set());
  const activeToastRef = React.useRef<ActiveUpdateToastRecord | null>(null);
  const lastSnapshotRef = React.useRef<DesktopUpdaterSnapshot | null>(null);

  React.useEffect(() => {
    let disposed = false;
    let updater: ReturnType<typeof getVerdorClient>['updater'];
    let isElectronRuntime = true;
    try {
      updater = getVerdorClient().updater;
      isElectronRuntime = getPlatformCapabilities().runtime === 'electron';
    } catch {
      return undefined;
    }
    if (!updater) {
      return undefined;
    }

    const dismissCurrentProgrammatically = () => {
      const current = activeToastRef.current;
      if (!current) return;
      activeToastRef.current = null;
      useUiStore.getState().dismissToast(current.toastId);
    };

    const syncSnapshot = (snapshot: DesktopUpdaterSnapshot) => {
      if (disposed) return;
      lastSnapshotRef.current = snapshot;
      const decision = deriveUpdateToastDescriptor(snapshot, {
        desktopKeys: dismissedDesktopKeysRef.current,
        serviceVersions: dismissedServiceVersionsRef.current,
      });

      if (decision.kind === 'hold') {
        return;
      }

      if (decision.kind === 'clear') {
        dismissCurrentProgrammatically();
        return;
      }

      const ui = useUiStore.getState();
      const existing = activeToastRef.current;
      const stillInQueue =
        existing !== null && ui.toasts.some((item) => item.id === existing.toastId);

      if (stillInQueue && existing.signature === decision.signature) {
        return;
      }

      const handleOpenAboutSettings = () => {
        useUiStore.getState().openSettingsModal('about', 'settings-row-about-version');
      };

      const handleUserDismiss = () => {
        if (decision.desktopKey) {
          dismissedDesktopKeysRef.current.add(decision.desktopKey);
        }
        if (decision.serviceVersion) {
          dismissedServiceVersionsRef.current.add(decision.serviceVersion);
        }
        if (activeToastRef.current?.desktopKey === decision.desktopKey &&
            activeToastRef.current?.serviceVersion === decision.serviceVersion) {
          activeToastRef.current = null;
        }
      };

      const toastPayload = {
        level: decision.level,
        message: decision.message,
        description: decision.description,
        durationMs: 0,
        action: {
          label: decision.actionLabel,
          dismissOnClick: false,
          onClick: handleOpenAboutSettings,
        },
        onUserDismiss: handleUserDismiss,
      };

      if (stillInQueue) {
        ui.updateToast(existing.toastId, toastPayload);
        activeToastRef.current = {
          toastId: existing.toastId,
          signature: decision.signature,
          desktopKey: decision.desktopKey,
          serviceVersion: decision.serviceVersion,
        };
        return;
      }

      const toastId = ui.pushToast({
        ...toastPayload,
        dedupeKey: UPDATE_TOAST_DEDUPE_KEY,
      });
      activeToastRef.current = {
        toastId,
        signature: decision.signature,
        desktopKey: decision.desktopKey,
        serviceVersion: decision.serviceVersion,
      };
    };

    const unsubUpdater = updater.onUpdateStateChanged((snap) => {
      syncSnapshot(snap);
    });

    void updater
      .getUpdateState()
      .then((snap) => {
        if (snap) syncSnapshot(snap);
      })
      .catch(() => {});

    const handleLanguageChanged = () => {
      if (lastSnapshotRef.current) {
        syncSnapshot(lastSnapshotRef.current);
      }
    };
    rendererI18n.on('languageChanged', handleLanguageChanged);

    // 纯 Web 运行时无 Electron 主进程，由渲染层补充每小时静默巡检已连远端服务
    let webPeriodicTimer: ReturnType<typeof setInterval> | null = null;
    if (!isElectronRuntime && typeof window !== 'undefined') {
      webPeriodicTimer = setInterval(() => {
        void updater?.checkForUpdates({ force: false }).catch(() => {});
      }, WEB_PERIODIC_UPDATE_CHECK_INTERVAL_MS);
    }

    return () => {
      disposed = true;
      unsubUpdater();
      rendererI18n.off('languageChanged', handleLanguageChanged);
      if (webPeriodicTimer !== null) {
        clearInterval(webPeriodicTimer);
        webPeriodicTimer = null;
      }
      dismissCurrentProgrammatically();
    };
  }, []);

  return null;
};
UpdateToastCoordinator.displayName = 'UpdateToastCoordinator';
