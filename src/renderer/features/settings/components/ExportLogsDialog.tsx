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
import { isMacPlatform } from '@/lib/keybindings';
import { presentError } from '@/lib/presentError';
import { getRendererLogSnapshot } from '@/lib/rendererLogBuffer';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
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

const TIME_RANGE_OPTIONS: ReadonlyArray<{
  readonly value: DiagnosticTimeRange;
  readonly label: string;
  readonly dataSlot: string;
}> = Object.freeze([
  { value: '1h', label: '最近 1 小时', dataSlot: 'export-logs-range-1h' },
  { value: '24h', label: '最近 24 小时', dataSlot: 'export-logs-range-24h' },
  { value: 'all', label: '全部保留', dataSlot: 'export-logs-range-all' },
]);

/**
 * `[Renderer]` 诊断日志脱敏导出轻量选项弹层。
 */
export const ExportLogsDialog: React.FC<ExportLogsDialogProps> = ({ className }) => {
  const open = useUiStore((s) => s.exportLogsModalOpen);
  const setOpen = useUiStore((s) => s.setExportLogsModalOpen);
  const theme = useUiStore((s) => s.theme);
  const motionMode = useUiStore((s) => s.motionMode);
  const pushToast = useUiStore((s) => s.pushToast);

  const connection = useConnectionStore((s) => s.connection);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.runtime === 'electron';
  const canOpenLocalLogsDir = capabilities.canOpenLocalLogsDir;
  const isConnected = connection.status === 'connected';
  const isLocalConnection = isConnected && connection.isLocalTransport === true;
  const isRemoteConnection = isConnected && !isLocalConnection;

  const deviceDisplayName = React.useMemo(() => {
    if (!isConnected) return '本机';
    if (isLocalConnection) return '本机';
    const host = connection.handshake?.hostname?.trim();
    if (host) return host;
    const label = connection.transportLabel?.trim();
    return label || '远端设备';
  }, [connection.handshake?.hostname, connection.transportLabel, isConnected, isLocalConnection]);

  // Web 未连接时不展示置灰死胡同项（spec/0007 条款 7）
  const showServiceOption = isElectron || isConnected;
  const showPluginOption = isConnected;

  const [stage, setStage] = React.useState<ExportDialogStage>('config');
  const [includeAppLogs, setIncludeAppLogs] = React.useState(true);
  const [includeServiceLogs, setIncludeServiceLogs] = React.useState(true);
  const [includeDiagnostics, setIncludeDiagnostics] = React.useState(true);
  const [includePluginLogs, setIncludePluginLogs] = React.useState(true);
  const [timeRange, setTimeRange] = React.useState<DiagnosticTimeRange>('24h');
  const [maskHomeDir, setMaskHomeDir] = React.useState(true);
  const [progressText, setProgressText] = React.useState('正在收集运行日志…');
  const [result, setResult] = React.useState<ExportDiagnosticLogsResult | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [errorDetail, setErrorDetail] = React.useState<string | null>(null);

  const exportGenRef = React.useRef(0);
  const exportingRef = React.useRef(false);
  const nodeKey = activeNodeId || connection.endpointAddress || 'default';

  // 打开弹窗或切换节点时重置至干净配置态并递增值守卫，避免旧请求串台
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
  }, [open, nodeKey]);

  const effectiveIncludeService = showServiceOption && includeServiceLogs;
  const effectiveIncludePlugins = showPluginOption && includePluginLogs;
  const hasAnySelection =
    includeAppLogs ||
    effectiveIncludeService ||
    includeDiagnostics ||
    effectiveIncludePlugins;

  const revealButtonLabel = isMacPlatform() ? '在访达中显示' : '在文件管理器中显示';

  const handleOpenLogsDir = React.useCallback(async () => {
    if (!canOpenLocalLogsDir) return;
    try {
      const diagnosticsBridge = getVerdorClient().diagnostics;
      if (!diagnosticsBridge) {
        pushToast('当前版本暂不支持直接打开日志目录', 'warning');
        return;
      }
      await diagnosticsBridge.openLogsDir();
    } catch (err) {
      const presented = presentError(err, '打开日志目录');
      pushToast(presented.message || '暂时无法打开日志目录', 'error');
    }
  }, [canOpenLocalLogsDir, pushToast]);

  const handleRevealLastExport = React.useCallback(async () => {
    if (!canOpenLocalLogsDir) return;
    try {
      const diagnosticsBridge = getVerdorClient().diagnostics;
      if (!diagnosticsBridge) return;
      await diagnosticsBridge.revealLastExport();
    } catch (err) {
      const presented = presentError(err, '定位日志文件');
      pushToast(presented.message || '暂时无法定位导出的日志文件', 'error');
    }
  }, [canOpenLocalLogsDir, pushToast]);

  const handleExport = React.useCallback(async () => {
    if (exportingRef.current || !hasAnySelection) {
      return;
    }
    const client = getVerdorClient();
    const diagnosticsBridge = client.diagnostics;
    if (!diagnosticsBridge) {
      setErrorMessage('当前版本暂不支持导出诊断日志');
      setErrorDetail('diagnostics bridge unavailable');
      setStage('error');
      return;
    }

    const gen = ++exportGenRef.current;
    exportingRef.current = true;
    setErrorMessage(null);
    setErrorDetail(null);
    setStage('exporting');
    setProgressText(
      effectiveIncludeService ? '正在收集应用与服务日志…' : '正在脱敏并生成压缩包…',
    );

    const stageTimer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => {
            if (gen === exportGenRef.current) {
              setProgressText('正在脱敏并生成压缩包…');
            }
          }, 420)
        : null;

    try {
      const rendererLogs = includeAppLogs ? getRendererLogSnapshot() : [];
      const res = await diagnosticsBridge.exportLogs({
        timeRange,
        includeAppLogs,
        includeServiceLogs: effectiveIncludeService,
        includeDiagnostics,
        includePluginLogs: effectiveIncludePlugins,
        maskHomeDir,
        rendererLogs,
        uiPreferences: { theme, motionMode },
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
          ? '已导出可用日志（部分服务日志暂不可获取）'
          : isElectron
            ? '诊断日志包已保存'
            : '已开始下载诊断日志包',
      );
    } catch (err) {
      if (gen !== exportGenRef.current) {
        return;
      }
      const presented = presentError(err, '导出诊断日志');
      setErrorMessage(presented.message || '请检查保存位置的写入权限后重试');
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
    theme,
    timeRange,
  ]);

  const serviceDescription = isConnected
    ? `当前设备（${deviceDisplayName}）的后台服务记录`
    : '本机上次运行的后台服务记录（含启动错误记录）';

  const serviceBadge = isRemoteConnection
    ? { label: '远端设备', tone: 'lapis' as const }
    : !isConnected && isElectron
      ? { label: '本机离线日志', tone: 'amber' as const }
      : null;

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
        aria-label="导出诊断日志"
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
            导出诊断日志
          </DialogTitle>
          <DialogDescription className="text-[12.5px] leading-relaxed">
            自动隐藏密钥、令牌与登录凭据，不包含对话内容与项目代码
          </DialogDescription>
        </DialogHeader>

        {/* 1. 配置稳态 */}
        {stage === 'config' ? (
          <div data-slot="export-logs-stage-config" className="flex flex-col gap-5">
            <div className="space-y-2">
              <div className="text-[12px] font-medium text-muted-foreground">导出范围</div>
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
                      应用运行日志
                    </span>
                    <span className="mt-0.5 block text-[12px] leading-snug text-muted-foreground">
                      {isElectron
                        ? '桌面端运行记录与界面近期错误'
                        : '网页端界面近期错误记录'}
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
                        <span>服务运行日志</span>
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
                      环境与连接自检
                    </span>
                    <span className="mt-0.5 block text-[12px] leading-snug text-muted-foreground">
                      应用版本、连接状态与健康巡检摘要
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
                        扩展运行日志
                      </span>
                      <span className="mt-0.5 block text-[12px] leading-snug text-muted-foreground">
                        已安装扩展上报的近期运行记录
                      </span>
                    </span>
                  </label>
                ) : null}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[13px] font-medium text-foreground">时间范围</span>
              <SegmentedControl
                role="radiogroup"
                ariaLabel="日志时间范围"
                value={timeRange}
                onChange={setTimeRange}
                options={TIME_RANGE_OPTIONS.map((opt) => ({
                  value: opt.value,
                  label: opt.label,
                  dataSlot: opt.dataSlot,
                }))}
              />
            </div>

            <div className="rounded-xl bg-muted/50 px-3.5 py-3">
              <div className="flex items-center justify-between gap-3.5">
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-foreground">
                    隐藏路径中的用户名
                  </div>
                  <div className="mt-0.5 text-[12px] text-muted-foreground">
                    将本机用户目录路径替换为 ~，适合公开发布反馈
                  </div>
                </div>
                <SettingsSwitch
                  checked={maskHomeDir}
                  onCheckedChange={setMaskHomeDir}
                  ariaLabel="隐藏路径中的用户名"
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
                  <span>打开日志目录</span>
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
                  取消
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
                  <span>导出日志包</span>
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
                  className="size-4 shrink-0 animate-spin text-primary"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>{progressText}</span>
              </div>
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                正在按选定范围筛选近期记录并自动清理敏感凭据，完成后将立即保存压缩包。
              </p>
            </div>
            <div className="flex justify-end">
              <Button type="button" size="sm" disabled className="h-8 gap-1.5 px-3.5 text-[12.5px]">
                <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                <span>正在打包…</span>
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
                    : 'bg-primary/12 text-primary',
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
                  {result.partial ? '已导出可用日志' : '日志包已保存'}
                </div>
                <div className="mt-0.5 text-[12px] text-muted-foreground">
                  {result.partial
                    ? '部分服务日志暂不可获取，已保存其余脱敏日志与诊断摘要'
                    : isElectron
                      ? '已自动完成敏感信息脱敏，可直接附送支持人员排查'
                      : '已开始浏览器下载，所有敏感凭据均已自动脱敏'}
                </div>
              </div>
            </div>

            {result.partial ? (
              <div
                data-slot="export-logs-partial-note"
                className="border-l-2 border-amber/70 py-1 pl-3 text-[12px] leading-relaxed text-foreground"
              >
                已自动跳过当前不可访问的服务来源，其余本机运行记录与诊断摘要均已完整打包。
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
                  <div className="text-[11px] text-muted-foreground">压缩包体积</div>
                  <div className="mt-0.5 font-mono text-[13.5px] font-semibold tabular text-foreground">
                    {formatByteSize(result.archiveBytes ?? 0)}
                  </div>
                </div>
                <div className="rounded-lg bg-background/80 px-2.5 py-2">
                  <div className="text-[11px] text-muted-foreground">收录文件</div>
                  <div className="mt-0.5 font-mono text-[13.5px] font-semibold tabular text-foreground">
                    {result.fileCount ?? 0} 份
                  </div>
                </div>
                <div className="rounded-lg bg-background/80 px-2.5 py-2">
                  <div className="text-[11px] text-muted-foreground">自动脱敏</div>
                  <div className="mt-0.5 font-mono text-[13.5px] font-semibold tabular text-foreground">
                    {result.totalRedactionCount ?? 0} 处
                  </div>
                </div>
              </div>

              {result.manifestPreviewJson ? (
                <details className="text-[12px] text-muted-foreground">
                  <summary className="cursor-pointer select-none hover:text-foreground">
                    查看包内清单预览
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
                重新导出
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
                  完成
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
                  暂时无法导出日志包
                </div>
                <div className="mt-0.5 text-[12.5px] leading-relaxed text-muted-foreground">
                  {errorMessage || '请更换保存位置或检查写入权限后重试'}
                </div>
              </div>
            </div>

            {errorDetail ? (
              <details className="text-[12px] text-muted-foreground">
                <summary className="cursor-pointer select-none hover:text-foreground">
                  查看详情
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
                返回调整
              </Button>
              <Button
                type="button"
                size="sm"
                data-slot="export-logs-retry-btn"
                onClick={() => void handleExport()}
                className="h-8 px-3.5 text-[12.5px]"
              >
                重试导出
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
