/**
 * `[Renderer]` 设置「关于与更新」诊断日志导出轻量选项弹层（`design/0077`）。
 *
 * @remarks
 * 严格遵循 `spec/0007`（L0–L2 零工程黑话）与 `spec/0008`（零机械 `border-b`/`border-t` 与 `<hr>`、
 * 100% 语义 Token、`--z-modal` 梯队、全局 `select-none` 仅文件名与错误折叠详情放行 `select-text`、
 * 四态完备与 `(nodeKey, exportGen)` 异步防串台守卫）：
 * - 由 `useUiStore.exportLogsModalOpen` 全局控制（不持久化），可从「设置 → 关于与更新」、
 *   L3 系统诊断弹窗或全局命令面板统一呼出；
 * - 底层复用 `@/components/ui/dialog`（自动维护原生浏览器遮挡计数），拦截 `Escape` 单层关闭不穿透外层。
 */

import * as React from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  FolderOpen,
  Loader2,
  XCircle,
} from 'lucide-react';
import type {
  DiagnosticTimeRange,
  ExportDiagnosticLogsResult,
} from '@shared/contracts/apis/diagnostics';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { isMacPlatform } from '@/lib/keybindings';
import { presentError } from '@/lib/presentError';
import { getRendererLogSnapshot } from '@/lib/rendererLogBuffer';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { resolveDeviceColorTone } from '@/components/ui/device-color-registry';
import { useSettingsTargetDevice } from '../settingsTargetNode';
import { SettingsCheckbox, SettingsSwitch } from './SettingRow';

// ==============================
// 导出属性契约与轻量日志导出弹窗
// ==============================

/** {@link ExportLogsDialog} 组件输入属性。 */
export interface ExportLogsDialogProps {
  /** 可选附加到弹窗主容器的自定义样式类名。 */
  readonly className?: string;
}

type ExportDialogStage = 'config' | 'exporting' | 'success' | 'error';
type ExportProgressPhase = 'collecting' | 'collectingAll' | 'sanitizing';

const TIME_RANGE_META: ReadonlyArray<{
  readonly value: DiagnosticTimeRange;
  readonly labelKey: string;
  readonly dataSlot: string;
}> = Object.freeze([
  { value: '1h', labelKey: 'components.exportLogs.timeRanges.1h', dataSlot: 'export-logs-range-1h' },
  { value: '24h', labelKey: 'components.exportLogs.timeRanges.24h', dataSlot: 'export-logs-range-24h' },
  { value: 'all', labelKey: 'components.exportLogs.timeRanges.all', dataSlot: 'export-logs-range-all' },
]);

/**
 * `[Renderer]` 诊断日志脱敏导出轻量选项弹层。
 */
export const ExportLogsDialog: React.FC<ExportLogsDialogProps> = ({ className }) => {
  const { t } = useAppTranslation('settings');
  const { t: tDiag } = useAppTranslation('diagnostics');
  const open = useUiStore((s) => s.exportLogsModalOpen);
  const setOpen = useUiStore((s) => s.setExportLogsModalOpen);
  const theme = useUiStore((s) => s.theme);
  const motionMode = useUiStore((s) => s.motionMode);
  const pushToast = useUiStore((s) => s.pushToast);

  const devices = useConnectionStore((s) => s.devices);
  const connection = useConnectionStore((s) => s.connection);
  const {
    targetNodeId,
    device: targetDevice,
    isConnected: targetConnected,
    isLocalTransport: targetLocalTransport,
    nodeKey,
  } = useSettingsTargetDevice();

  const connectedDevices = React.useMemo(
    () => devices.filter((d) => d.status === 'connected'),
    [devices],
  );

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.runtime === 'electron';
  const canOpenLocalLogsDir = capabilities.canOpenLocalLogsDir;
  const isConnected = connectedDevices.length > 0 || targetConnected;
  const isLocalConnection =
    connectedDevices.length > 0
      ? connectedDevices.every((d) => d.isLocalTransport)
      : targetLocalTransport;
  const isRemoteConnection = isConnected && !isLocalConnection;

  const deviceDisplayName = React.useMemo(() => {
    if (!isConnected) return t('components.exportLogs.localDevice');
    if (targetDevice) {
      if (targetDevice.isLocal) return t('components.exportLogs.localDevice');
      return (
        targetDevice.alias.trim() ||
        targetDevice.hostname.trim() ||
        t('components.exportLogs.remoteDevice')
      );
    }
    if (isLocalConnection) return t('components.exportLogs.localDevice');
    const host = connection.handshake?.hostname?.trim();
    if (host) return host;
    const label = connection.transportLabel?.trim();
    return label || t('components.exportLogs.remoteDevice');
  }, [
    connection.handshake?.hostname,
    connection.transportLabel,
    isConnected,
    isLocalConnection,
    t,
    targetDevice,
  ]);

  // Web 未连接时不展示置灰死胡同项（spec/0007 条款 7）
  const showServiceOption = isElectron || isConnected;
  const showPluginOption = isConnected;

  const [stage, setStage] = React.useState<ExportDialogStage>('config');
  const [includeAppLogs, setIncludeAppLogs] = React.useState(true);
  const [includeServiceLogs, setIncludeServiceLogs] = React.useState(true);
  const [includeDiagnostics, setIncludeDiagnostics] = React.useState(true);
  const [includePluginLogs, setIncludePluginLogs] = React.useState(true);
  const [selectedDeviceIds, setSelectedDeviceIds] = React.useState<string[]>([]);
  const [timeRange, setTimeRange] = React.useState<DiagnosticTimeRange>('24h');
  const [maskHomeDir, setMaskHomeDir] = React.useState(true);
  const [progressPhase, setProgressPhase] = React.useState<ExportProgressPhase>('collecting');
  const [result, setResult] = React.useState<ExportDiagnosticLogsResult | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [errorDetail, setErrorDetail] = React.useState<string | null>(null);

  const exportGenRef = React.useRef(0);
  const exportingRef = React.useRef(false);

  // 打开弹窗或切换节点时重置至干净配置态并同步默认勾选设备列表，避免旧请求串台
  React.useEffect(() => {
    if (!open) {
      exportGenRef.current += 1;
      exportingRef.current = false;
      return;
    }
    setStage('config');
    setResult(null);
    setErrorMessage(null);
    setErrorDetail(null);
    setSelectedDeviceIds(connectedDevices.map((d) => d.deviceId));
  }, [connectedDevices, open, nodeKey]);

  const toggleSelectedDevice = React.useCallback((deviceId: string, checked: boolean) => {
    setSelectedDeviceIds((prev) => {
      if (checked) {
        return prev.includes(deviceId) ? prev : [...prev, deviceId];
      }
      return prev.filter((id) => id !== deviceId);
    });
  }, []);

  const effectiveIncludeService = showServiceOption && includeServiceLogs;
  const effectiveIncludePlugins = showPluginOption && includePluginLogs;
  const hasAnySelection =
    includeAppLogs ||
    effectiveIncludeService ||
    includeDiagnostics ||
    effectiveIncludePlugins;

  const revealButtonLabel = isMacPlatform()
    ? t('components.exportLogs.revealInFinder')
    : t('components.exportLogs.revealInFileManager');

  const handleOpenLogsDir = React.useCallback(async () => {
    if (!canOpenLocalLogsDir) return;
    try {
      const diagnosticsBridge = getVerdorClient().diagnostics;
      if (!diagnosticsBridge) {
        pushToast(t('components.exportLogs.toastOpenDirUnsupported'), 'warning');
        return;
      }
      await diagnosticsBridge.openLogsDir();
    } catch (err) {
      const presented = presentError(err, t('components.exportLogs.actionOpenDir'));
      pushToast(presented.message || t('components.exportLogs.toastOpenDirFailed'), 'error');
    }
  }, [canOpenLocalLogsDir, pushToast, t]);

  const handleRevealLastExport = React.useCallback(async () => {
    if (!canOpenLocalLogsDir) return;
    try {
      const diagnosticsBridge = getVerdorClient().diagnostics;
      if (!diagnosticsBridge) return;
      await diagnosticsBridge.revealLastExport();
    } catch (err) {
      const presented = presentError(err, t('components.exportLogs.actionRevealFile'));
      pushToast(presented.message || t('components.exportLogs.toastRevealFailed'), 'error');
    }
  }, [canOpenLocalLogsDir, pushToast, t]);

  const handleExport = React.useCallback(async () => {
    if (exportingRef.current || !hasAnySelection) {
      return;
    }
    const client = getVerdorClient();
    const diagnosticsBridge = client.diagnostics;
    if (!diagnosticsBridge) {
      setErrorMessage(t('components.exportLogs.errorUnsupported'));
      setErrorDetail('diagnostics bridge unavailable');
      setStage('error');
      return;
    }

    const gen = ++exportGenRef.current;
    exportingRef.current = true;
    setErrorMessage(null);
    setErrorDetail(null);
    setStage('exporting');
    setProgressPhase(effectiveIncludeService ? 'collectingAll' : 'sanitizing');

    const stageTimer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => {
            if (gen === exportGenRef.current) {
              setProgressPhase('sanitizing');
            }
          }, 420)
        : null;

    try {
      const rendererLogs = includeAppLogs ? getRendererLogSnapshot() : [];
      const effectiveTargetNodeIds =
        connectedDevices.length > 1
          ? selectedDeviceIds
          : targetNodeId && connectedDevices.length === 1
            ? [targetNodeId]
            : undefined;
      const res = await diagnosticsBridge.exportLogs({
        timeRange,
        includeAppLogs,
        includeServiceLogs: effectiveIncludeService,
        includeDiagnostics,
        includePluginLogs: effectiveIncludePlugins,
        maskHomeDir,
        rendererLogs,
        uiPreferences: { theme, motionMode },
        ...(effectiveTargetNodeIds && effectiveTargetNodeIds.length > 0
          ? { targetNodeIds: effectiveTargetNodeIds }
          : {}),
      });

      if (gen !== exportGenRef.current) {
        return;
      }

      if (res.status === 'cancelled') {
        setStage('config');
        return;
      }

      setResult(res);
      setStage('success');
      pushToast(
        res.partial
          ? t('components.exportLogs.toastPartialSuccess')
          : isElectron
            ? t('components.exportLogs.toastSaved')
            : t('components.exportLogs.toastDownloadStarted'),
        res.partial ? 'warning' : 'success',
      );
    } catch (err) {
      if (gen !== exportGenRef.current) {
        return;
      }
      const presented = presentError(err, t('components.exportLogs.actionExport'));
      setErrorMessage(presented.message || t('components.exportLogs.errorCheckPermissions'));
      setErrorDetail(presented.detail ?? extractSafeErrorCode(err));
      setStage('error');
    } finally {
      if (stageTimer !== null) {
        window.clearTimeout(stageTimer);
      }
      if (gen === exportGenRef.current) {
        exportingRef.current = false;
      }
    }
  }, [
    effectiveIncludePlugins,
    effectiveIncludeService,
    hasAnySelection,
    includeAppLogs,
    includeDiagnostics,
    isElectron,
    maskHomeDir,
    motionMode,
    pushToast,
    selectedDeviceIds,
    connectedDevices.length,
    t,
    targetNodeId,
    theme,
    timeRange,
  ]);

  const serviceDescription = isConnected
    ? t('components.exportLogs.scopeServiceDescConnected', { device: deviceDisplayName })
    : t('components.exportLogs.scopeServiceDescOffline');

  const serviceBadge = isRemoteConnection
    ? { label: t('components.exportLogs.badgeRemoteDevice'), tone: 'lapis' as const }
    : !isConnected && isElectron
      ? { label: t('components.exportLogs.badgeOfflineLogs'), tone: 'amber' as const }
      : null;

  const progressText = t(`components.exportLogs.progress.${progressPhase}`);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && stage === 'exporting') {
          return;
        }
        setOpen(nextOpen);
      }}
    >
      <DialogContent
        data-slot="export-logs-dialog"
        aria-label={t('components.exportLogs.title')}
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          if (stage !== 'exporting') {
            setOpen(false);
          }
        }}
        className={cn(
          'flex max-h-[min(84vh,680px)] max-w-[min(480px,calc(100vw-32px))] flex-col gap-5 overflow-y-auto p-6 select-none',
          className,
        )}
      >
        <DialogHeader className="pr-8">
          <DialogTitle className="text-[16px] font-semibold tracking-[-0.015em]">
            {t('components.exportLogs.title')}
          </DialogTitle>
          <DialogDescription className="text-[12.5px] leading-relaxed">
            {t('components.exportLogs.description')}
          </DialogDescription>
        </DialogHeader>

        {/* 1. 配置稳态 */}
        {stage === 'config' ? (
          <div data-slot="export-logs-stage-config" className="flex flex-col gap-5">
            <div className="space-y-2">
              <div className="text-[12px] font-medium text-muted-foreground">
                {t('components.exportLogs.scopeLabel')}
              </div>
              <div className="-mx-2 flex flex-col gap-0.5">
                <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 tx-fast hover:bg-accent/45">
                  <SettingsCheckbox
                    data-slot="export-logs-scope-app"
                    className="mt-0.5"
                    checked={includeAppLogs}
                    onChange={(e) => setIncludeAppLogs(e.target.checked)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-medium text-foreground">
                      {t('components.exportLogs.scopeAppTitle')}
                    </span>
                    <span className="mt-0.5 block text-[12px] leading-snug text-muted-foreground">
                      {isElectron
                        ? t('components.exportLogs.scopeAppDescElectron')
                        : t('components.exportLogs.scopeAppDescWeb')}
                    </span>
                  </span>
                </label>

                {showServiceOption ? (
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 tx-fast hover:bg-accent/45">
                    <SettingsCheckbox
                      data-slot="export-logs-scope-service"
                      className="mt-0.5"
                      checked={includeServiceLogs}
                      onChange={(e) => setIncludeServiceLogs(e.target.checked)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium text-foreground">
                        <span>{t('components.exportLogs.scopeServiceTitle')}</span>
                        {serviceBadge ? (
                          <StatusMicroBadge tone={serviceBadge.tone}>
                            {serviceBadge.label}
                          </StatusMicroBadge>
                        ) : null}
                      </span>
                      <span className="mt-0.5 block text-[12px] leading-snug text-muted-foreground">
                        {serviceDescription}
                      </span>
                    </span>
                  </label>
                ) : null}

                <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 tx-fast hover:bg-accent/45">
                  <SettingsCheckbox
                    data-slot="export-logs-scope-diagnostics"
                    className="mt-0.5"
                    checked={includeDiagnostics}
                    onChange={(e) => setIncludeDiagnostics(e.target.checked)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-medium text-foreground">
                      {t('components.exportLogs.scopeDiagnosticsTitle')}
                    </span>
                    <span className="mt-0.5 block text-[12px] leading-snug text-muted-foreground">
                      {t('components.exportLogs.scopeDiagnosticsDesc')}
                    </span>
                  </span>
                </label>

                {showPluginOption ? (
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 tx-fast hover:bg-accent/45">
                    <SettingsCheckbox
                      data-slot="export-logs-scope-plugins"
                      className="mt-0.5"
                      checked={includePluginLogs}
                      onChange={(e) => setIncludePluginLogs(e.target.checked)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium text-foreground">
                        {t('components.exportLogs.scopePluginsTitle')}
                      </span>
                      <span className="mt-0.5 block text-[12px] leading-snug text-muted-foreground">
                        {t('components.exportLogs.scopePluginsDesc')}
                      </span>
                    </span>
                  </label>
                ) : null}
              </div>
            </div>

            {connectedDevices.length > 1 && (effectiveIncludeService || effectiveIncludePlugins) ? (
              <div data-slot="export-logs-target-devices" className="space-y-2">
                <div className="text-[12px] font-medium text-muted-foreground">
                  {tDiag('multiDevice.exportDevicesLabel')}
                </div>
                <div className="flex flex-wrap gap-2">
                  {connectedDevices.map((dev) => {
                    const checked = selectedDeviceIds.includes(dev.deviceId);
                    const tone = resolveDeviceColorTone(dev.colorToken);
                    const label =
                      dev.alias.trim() ||
                      dev.hostname.trim() ||
                      (dev.isLocal
                        ? t('components.exportLogs.localDevice')
                        : dev.deviceId);
                    return (
                      <label
                        key={dev.deviceId}
                        className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border/75 bg-card/70 px-2.5 py-1.5 text-[12px] text-foreground tx-fast hover:bg-accent/45"
                      >
                        <SettingsCheckbox
                          data-slot={`export-logs-device-${dev.deviceId}`}
                          checked={checked}
                          onChange={(e) => toggleSelectedDevice(dev.deviceId, e.target.checked)}
                        />
                        <span
                          aria-hidden="true"
                          className="size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: tone.dotColor }}
                        />
                        <span className="max-w-[140px] truncate">{label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[13px] font-medium text-foreground">
                {t('components.exportLogs.timeRangeLabel')}
              </span>
              <SegmentedControl
                role="radiogroup"
                ariaLabel={t('components.exportLogs.timeRangeAria')}
                value={timeRange}
                onChange={setTimeRange}
                options={TIME_RANGE_META.map((opt) => ({
                  value: opt.value,
                  label: t(opt.labelKey),
                  dataSlot: opt.dataSlot,
                }))}
              />
            </div>

            <div className="rounded-xl bg-muted/50 px-3.5 py-3">
              <div className="flex items-center justify-between gap-3.5">
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-foreground">
                    {t('components.exportLogs.maskHomeTitle')}
                  </div>
                  <div className="mt-0.5 text-[12px] text-muted-foreground">
                    {t('components.exportLogs.maskHomeDesc')}
                  </div>
                </div>
                <SettingsSwitch
                  checked={maskHomeDir}
                  onCheckedChange={setMaskHomeDir}
                  ariaLabel={t('components.exportLogs.maskHomeTitle')}
                  dataSlot="export-logs-mask-home-switch"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              {canOpenLocalLogsDir ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-slot="export-logs-open-dir-btn"
                  onClick={() => void handleOpenLogsDir()}
                  className="-ml-2 h-8 gap-1.5 px-2.5 text-[12.5px] text-muted-foreground hover:text-foreground"
                >
                  <FolderOpen className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('components.exportLogs.openLogsDir')}</span>
                </Button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-slot="export-logs-cancel-btn"
                  onClick={() => setOpen(false)}
                  className="h-8 px-3 text-[12.5px]"
                >
                  {t('components.exportLogs.cancel')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={!hasAnySelection}
                  data-slot="export-logs-submit-btn"
                  onClick={() => void handleExport()}
                  className="h-8 gap-1.5 px-3.5 text-[12.5px]"
                >
                  <Download className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('components.exportLogs.exportButton')}</span>
                </Button>
              </div>
            </div>
          </div>
        ) : null}

        {/* 2. 打包进行态 */}
        {stage === 'exporting' ? (
          <div data-slot="export-logs-stage-progress" className="flex flex-col gap-5">
            <div className="space-y-3 rounded-xl bg-muted/50 px-4 py-4">
              <div className="flex items-center gap-2.5 text-[13.5px] font-medium text-foreground">
                <Loader2
                  className="size-4 shrink-0 animate-spin text-emphasis"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>{progressText}</span>
              </div>
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                {t('components.exportLogs.exportingHint')}
              </p>
            </div>
            <div className="flex justify-end">
              <Button type="button" size="sm" disabled className="h-8 gap-1.5 px-3.5 text-[12.5px]">
                <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('components.exportLogs.packingButton')}</span>
              </Button>
            </div>
          </div>
        ) : null}

        {/* 3. 导出完成态（完整 / 部分降级） */}
        {stage === 'success' && result ? (
          <div data-slot="export-logs-stage-success" className="flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <div
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-lg',
                  result.partial
                    ? 'bg-amber/12 text-amber'
                    : 'bg-emphasis/12 text-emphasis',
                )}
              >
                {result.partial ? (
                  <AlertTriangle className="size-4" strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Check className="size-4" strokeWidth={2} aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold text-foreground">
                  {result.partial
                    ? t('components.exportLogs.successTitlePartial')
                    : t('components.exportLogs.successTitleFull')}
                </div>
                <div className="mt-0.5 text-[12px] text-muted-foreground">
                  {result.partial
                    ? t('components.exportLogs.successDescPartial')
                    : isElectron
                      ? t('components.exportLogs.successDescElectron')
                      : t('components.exportLogs.successDescWeb')}
                </div>
              </div>
            </div>

            {result.partial ? (
              <div
                data-slot="export-logs-partial-note"
                className="border-l-2 border-amber/70 py-1 pl-3 text-[12px] leading-relaxed text-foreground"
              >
                {t('components.exportLogs.partialNote')}
              </div>
            ) : null}

            <div className="space-y-3 rounded-xl bg-muted/50 px-3.5 py-3.5">
              {result.fileName ? (
                <div
                  data-slot="export-logs-result-filename"
                  className="select-text break-all font-mono text-[12.5px] font-medium text-foreground"
                >
                  {result.fileName}
                </div>
              ) : null}

              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-lg bg-background/80 px-2.5 py-2">
                  <div className="text-[11px] text-muted-foreground">
                    {t('components.exportLogs.statArchiveSize')}
                  </div>
                  <div className="mt-0.5 font-mono text-[13.5px] font-semibold tabular text-foreground">
                    {formatByteSize(result.archiveBytes ?? 0)}
                  </div>
                </div>
                <div className="rounded-lg bg-background/80 px-2.5 py-2">
                  <div className="text-[11px] text-muted-foreground">
                    {t('components.exportLogs.statFileCount')}
                  </div>
                  <div className="mt-0.5 font-mono text-[13.5px] font-semibold tabular text-foreground">
                    {t('components.exportLogs.statFileCountValue', { count: result.fileCount ?? 0 })}
                  </div>
                </div>
                <div className="rounded-lg bg-background/80 px-2.5 py-2">
                  <div className="text-[11px] text-muted-foreground">
                    {t('components.exportLogs.statRedactions')}
                  </div>
                  <div className="mt-0.5 font-mono text-[13.5px] font-semibold tabular text-foreground">
                    {t('components.exportLogs.statRedactionsValue', {
                      count: result.totalRedactionCount ?? 0,
                    })}
                  </div>
                </div>
              </div>

              {result.manifestPreviewJson ? (
                <details className="text-[12px] text-muted-foreground">
                  <summary className="cursor-pointer select-none hover:text-foreground">
                    {t('components.exportLogs.manifestPreview')}
                  </summary>
                  <pre className="mt-2 max-h-40 select-text overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-background/90 p-2.5 font-mono text-[11px] text-foreground">
                    {result.manifestPreviewJson}
                  </pre>
                </details>
              ) : null}
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-slot="export-logs-again-btn"
                onClick={() => setStage('config')}
                className="-ml-2 h-8 px-2.5 text-[12.5px] text-muted-foreground hover:text-foreground"
              >
                {t('components.exportLogs.exportAgain')}
              </Button>
              <div className="flex items-center gap-2">
                {canOpenLocalLogsDir ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-slot="export-logs-reveal-btn"
                    onClick={() => void handleRevealLastExport()}
                    className="h-8 gap-1.5 px-3 text-[12.5px]"
                  >
                    <FolderOpen className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                    <span>{revealButtonLabel}</span>
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  data-slot="export-logs-done-btn"
                  onClick={() => setOpen(false)}
                  className="h-8 px-3.5 text-[12.5px]"
                >
                  {t('components.exportLogs.done')}
                </Button>
              </div>
            </div>
          </div>
        ) : null}

        {/* 4. 失败三段式反馈（spec/0007 条款 8） */}
        {stage === 'error' ? (
          <div data-slot="export-logs-stage-error" role="alert" className="flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-destructive/12 text-destructive">
                <XCircle className="size-4" strokeWidth={1.75} aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold text-foreground">
                  {t('components.exportLogs.errorTitle')}
                </div>
                <div className="mt-0.5 text-[12.5px] leading-relaxed text-muted-foreground">
                  {errorMessage || t('components.exportLogs.errorFallback')}
                </div>
              </div>
            </div>

            {errorDetail ? (
              <details className="text-[12px] text-muted-foreground">
                <summary className="cursor-pointer select-none hover:text-foreground">
                  {t('components.exportLogs.viewDetails')}
                </summary>
                <pre className="mt-2 max-h-28 select-text overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-background/90 p-2.5 font-mono text-[11px] text-foreground">
                  {errorDetail}
                </pre>
              </details>
            ) : null}

            <div className="flex items-center justify-between gap-3 pt-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-slot="export-logs-error-back-btn"
                onClick={() => setStage('config')}
                className="-ml-2 h-8 px-2.5 text-[12.5px]"
              >
                {t('components.exportLogs.backToConfig')}
              </Button>
              <Button
                type="button"
                size="sm"
                data-slot="export-logs-retry-btn"
                onClick={() => void handleExport()}
                className="h-8 px-3.5 text-[12.5px]"
              >
                {t('components.exportLogs.retryExport')}
              </Button>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
};
ExportLogsDialog.displayName = 'ExportLogsDialog';

// ==============================
// 私有体积格式化与安全错误码提取辅助
// ==============================

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function extractSafeErrorCode(err: unknown): string | null {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const codeMatch = raw.match(
    /\b(?:DIAGNOSTICS_[A-Z_]+|EACCES|ENOENT|ENOSPC|EPERM|EROFS|UNIMPLEMENTED|DEADLINE_EXCEEDED)\b/,
  );
  return codeMatch ? codeMatch[0] : null;
}
