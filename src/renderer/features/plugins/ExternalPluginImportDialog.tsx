/**
 * `[Renderer]` 外部插件（Claude Code / Codex）扫描、兼容性预审与导入安装模态弹窗（`Z-40`）。
 *
 * @remarks
 * 基于 `@base-ui/react/dialog` 与 {@link ModalLayerContext} 实现，支持两种入口：
 * 1. **本机已装扫描**：探测当前设备上已安装的 Claude Code 与 Codex 插件缓存，一键发起预览；
 * 2. **路径 / 仓库导入**：输入本地目录、Git 仓库地址或市场清单 URL（支持市场子包二级选择）。
 * 安装前清晰展示资产兼容分流（可用 / 降级转换 / 归档 / 已跳过）、本地命令风险及环境变量表单。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  FolderSearch,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldAlert,
  SkipForward,
  Terminal,
  X,
} from 'lucide-react';
import type {
  ExternalPluginCandidateDto,
  ExternalPluginEcosystemDto,
  ExternalPluginInspectionDto,
  ExternalPluginSourceKindDto,
  ImportCompatibilityStatusDto,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { ModalLayerContext, ModalOcclusionTracker } from '@/components/ui/modal-layer-context';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出属性契约与私有辅助
// ==============================

export interface ExternalPluginImportDialogProps {
  readonly open: boolean;
  /** MCP 与技能页直达来源表单，其他入口默认扫描本机已装插件。 */
  readonly initialTab?: ImportTabMode;
  readonly onOpenChange: (open: boolean) => void;
  readonly onInstalled?: () => void;
}

type ImportTabMode = 'local' | 'source';

function it(key: string): string {
  return rendererI18n.t(`market:${key}`, { lng: getActiveRendererLocale() });
}

function formatEcosystemBadge(eco: ExternalPluginEcosystemDto): string {
  if (eco === 'claude_code') return 'Claude Code';
  if (eco === 'codex') return 'Codex';
  if (eco === 'manifestless') return it('plugins.externalImport.ecoManifestless');
  return it('plugins.externalImport.ecoExternal');
}

function formatInstallStatusLabel(status: string): string {
  if (status === 'installed_same') return it('plugins.externalImport.statusInstalled');
  if (status === 'installed_update_available') return it('plugins.externalImport.statusUpdateAvailable');
  return it('plugins.externalImport.statusNotInstalled');
}

function formatCompatLabel(status: ImportCompatibilityStatusDto): string {
  switch (status) {
    case 'supported':
      return it('plugins.externalImport.compatSupported');
    case 'degraded':
      return it('plugins.externalImport.compatDegraded');
    case 'preserved':
      return it('plugins.externalImport.compatPreserved');
    case 'skipped':
      return it('plugins.externalImport.compatSkipped');
    default:
      return it('plugins.externalImport.compatUnknown');
  }
}

function renderCompatIcon(status: ImportCompatibilityStatusDto): React.ReactNode {
  switch (status) {
    case 'supported':
      return <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />;
    case 'degraded':
      return <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber" strokeWidth={1.75} />;
    case 'preserved':
      return <Archive className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />;
    default:
      return <SkipForward className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />;
  }
}

// ==============================
// 导出外部插件导入弹窗组件
// ==============================

export const ExternalPluginImportDialog: React.FC<ExternalPluginImportDialogProps> = ({
  open,
  initialTab = 'local',
  onOpenChange,
  onInstalled,
}) => {
  const { t } = useAppTranslation('market');
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const nodeKey = activeNodeId || endpointAddress || 'default';
  const activeNodeKeyRef = React.useRef(nodeKey);
  activeNodeKeyRef.current = nodeKey;

  const scanLocalExternalPlugins = usePluginStore((s) => s.scanLocalExternalPlugins);
  const inspectExternalPlugin = usePluginStore((s) => s.inspectExternalPlugin);
  const installExternalPlugin = usePluginStore((s) => s.installExternalPlugin);
  const pushToast = useUiStore((s) => s.pushToast);

  const [tab, setTab] = React.useState<ImportTabMode>(initialTab);
  const [scanning, setScanning] = React.useState(false);
  const [scanError, setScanError] = React.useState<string | null>(null);
  const [candidates, setCandidates] = React.useState<ExternalPluginCandidateDto[]>([]);
  const [scanWarnings, setScanWarnings] = React.useState<string[]>([]);

  const [sourceKind, setSourceKind] = React.useState<ExternalPluginSourceKindDto>('local_path');
  const [locationInput, setLocationInput] = React.useState('');
  const [selectorInput, setSelectorInput] = React.useState('');

  const [inspecting, setInspecting] = React.useState(false);
  const [inspectError, setInspectError] = React.useState<string | null>(null);
  const [inspection, setInspection] = React.useState<ExternalPluginInspectionDto | null>(null);

  const [pluginIdDraft, setPluginIdDraft] = React.useState('');
  const [envDraft, setEnvDraft] = React.useState<Record<string, string>>({});
  const [approveExecution, setApproveExecution] = React.useState(false);
  const [overwriteExisting, setOverwriteExisting] = React.useState(false);
  const [installing, setInstalling] = React.useState(false);
  const [installError, setInstallError] = React.useState<string | null>(null);

  const scanGenRef = React.useRef(0);
  const inspectGenRef = React.useRef(0);

  const runLocalScan = React.useCallback(async () => {
    const gen = ++scanGenRef.current;
    const expectedNodeKey = activeNodeKeyRef.current;
    setScanning(true);
    setScanError(null);
    try {
      const res = await scanLocalExternalPlugins({ includeDisabled: true });
      if (scanGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
      setCandidates([...res.candidates]);
      setScanWarnings([...res.warnings]);
    } catch (err) {
      if (scanGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
      setScanError(err instanceof Error ? err.message : String(err));
    } finally {
      if (scanGenRef.current === gen && activeNodeKeyRef.current === expectedNodeKey) {
        setScanning(false);
      }
    }
  }, [scanLocalExternalPlugins]);

  React.useEffect(() => {
    if (!open) return;
    if (tab === 'local') void runLocalScan();
    return () => {
      scanGenRef.current += 1;
      inspectGenRef.current += 1;
    };
  }, [open, nodeKey, runLocalScan, tab]);

  const selectTab = (next: ImportTabMode) => {
    if (next !== tab) {
      setInspecting(false);
      setSourceKind('local_path');
      setLocationInput('');
      setSelectorInput('');
    }
    setInspectError(null);
    setInspection(null);
    setTab(next);
  };

  const handleInspect = React.useCallback(
    async (
      kind: ExternalPluginSourceKindDto,
      loc: string,
      selector = '',
      isExistingOverwrite = false,
    ) => {
      const trimmedLoc = loc.trim();
      if (!trimmedLoc) {
        setInspectError(t('plugins.externalImport.errLocationRequired'));
        return;
      }
      const gen = ++inspectGenRef.current;
      const expectedNodeKey = activeNodeKeyRef.current;
      setInspecting(true);
      setInspectError(null);
      setInstallError(null);
      setSourceKind(kind);
      setLocationInput(trimmedLoc);
      setSelectorInput(selector);
      try {
        const res = await inspectExternalPlugin({
          sourceKind: kind,
          location: trimmedLoc,
          pluginSelector: selector,
        });
        if (inspectGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
        setInspection(res);
        setPluginIdDraft(res.suggestedPluginId || '');
        setEnvDraft({});
        setApproveExecution(!res.requiresExecutionApproval);
        setOverwriteExisting(isExistingOverwrite);
      } catch (err) {
        if (inspectGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
        setInspectError(err instanceof Error ? err.message : String(err));
      } finally {
        if (inspectGenRef.current === gen && activeNodeKeyRef.current === expectedNodeKey) {
          setInspecting(false);
        }
      }
    },
    [inspectExternalPlugin],
  );

  const handleConfirmInstall = React.useCallback(async () => {
    if (!inspection || installing) return;
    setInstalling(true);
    setInstallError(null);
    try {
      const cleanedEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(envDraft)) {
        if (v.trim()) cleanedEnv[k] = v.trim();
      }
      const res = await installExternalPlugin({
        sourceKind,
        location: inspection.sourceLocation || locationInput,
        pluginSelector: selectorInput || inspection.externalKey,
        pluginId: pluginIdDraft.trim() || inspection.suggestedPluginId,
        envValues: cleanedEnv,
        approveExecution,
        overwriteExisting,
      });
      pushToast(
        t('plugins.externalImport.toastImported', {
          name: res.plugin.displayName || res.plugin.pluginId,
        }),
      );
      onInstalled?.();
      setEnvDraft({});
      setInspection(null);
      onOpenChange(false);
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : String(err));
    } finally {
      setInstalling(false);
    }
  }, [
    approveExecution,
    envDraft,
    inspection,
    installExternalPlugin,
    installing,
    locationInput,
    onInstalled,
    onOpenChange,
    overwriteExisting,
    pluginIdDraft,
    pushToast,
    selectorInput,
    sourceKind,
  ]);

  if (!open) {
    return null;
  }

  const isMarketplaceList =
    Boolean(inspection) &&
    (inspection?.marketplaceEntries?.length ?? 0) > 0 &&
    !inspection?.suggestedPluginId;

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <ModalOcclusionTracker />
        <DialogPrimitive.Backdrop
          data-slot="external-plugin-import-backdrop"
          className="verdor-modal-backdrop fixed inset-0 z-[var(--z-modal)] bg-black/40"
        />
        <DialogPrimitive.Viewport className="pointer-events-none fixed inset-0 z-[var(--z-modal)] flex items-center justify-center p-4">
          <DialogPrimitive.Popup
            data-slot="external-plugin-import-dialog"
            className="verdor-modal-popup pointer-events-auto relative flex max-h-[min(88vh,740px)] w-full max-w-[680px] flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-lg focus:outline-none"
          >
            <ModalLayerContext.Provider value={true}>
              <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4">
                <div className="min-w-0">
                  <DialogPrimitive.Title className="text-[15.5px] font-semibold tracking-[-0.01em] text-foreground">
                    {t('plugins.externalImport.title')}
                  </DialogPrimitive.Title>
                  <DialogPrimitive.Description className="mt-0.5 text-[12px] text-muted-foreground">
                    {t('plugins.externalImport.description')}
                  </DialogPrimitive.Description>
                </div>
                <DialogPrimitive.Close
                  aria-label={t('plugins.externalImport.closeAria')}
                  className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="size-4" strokeWidth={1.75} />
                </DialogPrimitive.Close>
              </header>

              {/* 顶部模式切换栏 */}
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/30 px-5 py-2">
                <div className="inline-flex rounded-lg border border-border bg-background p-0.5">
                  <button
                    type="button"
                    onClick={() => selectTab('local')}
                    className={cn(
                      'rounded-md px-3 py-1 text-[12px] font-medium transition-colors',
                      tab === 'local'
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {t('plugins.externalImport.tabLocal')}
                  </button>
                  <button
                    type="button"
                    onClick={() => selectTab('source')}
                    className={cn(
                      'rounded-md px-3 py-1 text-[12px] font-medium transition-colors',
                      tab === 'source'
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {t('plugins.externalImport.tabSource')}
                  </button>
                </div>

                {tab === 'local' && !inspection ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={scanning}
                    onClick={() => void runLocalScan()}
                  >
                    <RefreshCw
                      className={cn('size-3.5', scanning && 'spin-slow')}
                      strokeWidth={1.75}
                    />
                    <span>{t('plugins.externalImport.rescan')}</span>
                  </Button>
                ) : null}
              </div>

              {/* 主内容区 */}
              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                {inspectError ? (
                  <div
                    role="alert"
                    className="mb-3 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2 text-[12px] text-destructive"
                  >
                    {t('plugins.externalImport.inspectFailed', {
                      message: presentError(inspectError).message,
                    })}
                  </div>
                ) : null}
                {inspection ? (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setInspection(null);
                          setInstallError(null);
                        }}
                      >
                        {t('plugins.externalImport.backToList')}
                      </Button>
                      <span className="rounded bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                        {formatEcosystemBadge(inspection.ecosystem)}
                      </span>
                    </div>

                    {isMarketplaceList ? (
                      <div className="space-y-2">
                        <div className="text-[13px] font-medium text-foreground">
                          {t('plugins.externalImport.marketplaceFound', {
                            name: inspection.marketplaceName || inspection.displayName,
                          })}
                        </div>
                        <div className="divide-y divide-border rounded-lg border border-border">
                          {inspection.marketplaceEntries.map((entry) => (
                            <div
                              key={entry.externalKey || entry.name}
                              className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="text-[13px] font-medium text-foreground">
                                    {entry.displayName || entry.name}
                                  </span>
                                  {entry.version ? (
                                    <span className="font-mono text-[11px] text-muted-foreground">
                                      v{entry.version}
                                    </span>
                                  ) : null}
                                  <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                                    {formatInstallStatusLabel(entry.installStatus)}
                                  </span>
                                </div>
                                {entry.description ? (
                                  <p className="mt-0.5 line-clamp-2 text-[11.5px] text-muted-foreground">
                                    {entry.description}
                                  </p>
                                ) : null}
                              </div>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={inspecting}
                                onClick={() =>
                                  void handleInspect(
                                    inspection.sourceKind,
                                    inspection.sourceLocation,
                                    entry.name,
                                    entry.installStatus !== 'not_installed',
                                  )
                                }
                              >
                                {t('plugins.externalImport.preview')}
                              </Button>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <>
                        {/* 基本信息与目标 ID */}
                        <div className="space-y-2 rounded-lg border border-border bg-background/60 p-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[14px] font-semibold text-foreground">
                              {inspection.displayName}
                            </span>
                            <span className="font-mono text-[11.5px] text-muted-foreground">
                              v{inspection.version}
                            </span>
                          </div>
                          {inspection.description ? (
                            <p className="text-[12px] text-muted-foreground">
                              {inspection.description}
                            </p>
                          ) : null}
                          <div className="grid gap-1.5 pt-1">
                            <label className="text-[11.5px] font-medium text-muted-foreground">
                              {t('plugins.externalImport.pluginIdLabel')}
                            </label>
                            <input
                              type="text"
                              value={pluginIdDraft}
                              onChange={(e) => setPluginIdDraft(e.target.value)}
                              className="h-8 rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-foreground focus:border-primary focus:outline-none"
                            />
                          </div>
                        </div>

                        {/* 资产兼容性清单 */}
                        <div className="space-y-2">
                          <div className="text-[12.5px] font-medium text-foreground">
                            {t('plugins.externalImport.compatTitle', {
                              count: inspection.compatibility.length,
                            })}
                          </div>
                          {inspection.compatibility.length === 0 ? (
                            <div className="rounded-lg border border-border px-3 py-2 text-[12px] text-muted-foreground">
                              {t('plugins.externalImport.compatEmpty')}
                            </div>
                          ) : (
                            <div className="max-h-44 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                              {inspection.compatibility.map((item, idx) => (
                                <div
                                  key={`${item.assetKind}-${item.name}-${idx}`}
                                  className="flex items-start gap-2.5 px-3 py-2 text-[12px]"
                                >
                                  {renderCompatIcon(item.status)}
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-medium text-foreground">
                                        {item.name}
                                      </span>
                                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                                        {formatCompatLabel(item.status)}
                                      </span>
                                    </div>
                                    {item.note ? (
                                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                                        {item.note}
                                      </div>
                                    ) : null}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* MCP 命令与外部环境变量 */}
                        {inspection.mcpServers.length > 0 ? (
                          <div className="space-y-2">
                            <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
                              <Terminal className="size-3.5 text-emphasis" strokeWidth={1.75} />
                              <span>
                                {t('plugins.externalImport.builtinMcpTitle', {
                                  count: inspection.mcpServers.length,
                                })}
                              </span>
                            </div>
                            <div className="space-y-1.5 rounded-lg border border-border bg-muted/20 p-3 text-[11.5px]">
                              {inspection.mcpServers.map((srv) => (
                                <div key={srv.id} className="space-y-0.5">
                                  <div className="font-medium text-foreground">
                                    {srv.name}{' '}
                                    <span className="font-mono text-muted-foreground">
                                      ({srv.transport})
                                    </span>
                                  </div>
                                  <div className="break-all font-mono text-[11px] text-muted-foreground">
                                    {srv.hasStdioCommand
                                      ? `${srv.command} ${srv.args.join(' ')}`
                                      : srv.url}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : null}

                        {inspection.envRequirements.length > 0 ? (
                          <div className="space-y-2">
                            <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
                              <KeyRound className="size-3.5 text-emphasis" strokeWidth={1.75} />
                              <span>{t('plugins.externalImport.envTitle')}</span>
                            </div>
                            <div className="space-y-2 rounded-lg border border-border p-3">
                              {inspection.envRequirements.map((env) => (
                                <div key={env.name} className="space-y-1">
                                  <div className="flex items-center justify-between text-[11.5px]">
                                    <span className="font-mono font-medium text-foreground">
                                      {env.name}
                                      {env.required ? (
                                        <span className="ml-1 text-destructive">*</span>
                                      ) : null}
                                    </span>
                                    <span className="text-muted-foreground">
                                      {env.isSet
                                        ? t('plugins.externalImport.envSetHint')
                                        : env.defaultValue
                                          ? t('plugins.externalImport.envDefault', {
                                              value: env.defaultValue,
                                            })
                                          : t('plugins.externalImport.envOptional')}
                                    </span>
                                  </div>
                                  <input
                                    type="password"
                                    value={envDraft[env.name] ?? ''}
                                    placeholder={
                                      env.isSet
                                        ? t('plugins.externalImport.envPlaceholderSet')
                                        : env.defaultValue ||
                                          t('plugins.externalImport.envPlaceholderInput', {
                                            name: env.name,
                                          })
                                    }
                                    onChange={(e) =>
                                      setEnvDraft((prev) => ({
                                        ...prev,
                                        [env.name]: e.target.value,
                                      }))
                                    }
                                    className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-foreground focus:border-primary focus:outline-none"
                                  />
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : null}

                        {inspection.requiresExecutionApproval ? (
                          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-amber/35 bg-amber/10 p-3 text-[12px]">
                            <input
                              type="checkbox"
                              checked={approveExecution}
                              onChange={(e) => setApproveExecution(e.target.checked)}
                              className="mt-0.5"
                            />
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-1.5 font-medium text-foreground">
                                <ShieldAlert className="size-3.5 text-amber" strokeWidth={1.75} />
                                <span>{t('plugins.externalImport.approveExecTitle')}</span>
                              </div>
                              <div className="text-[11.5px] text-muted-foreground">
                                {t('plugins.externalImport.approveExecHint', {
                                  summary: inspection.approvalSummary,
                                })}
                              </div>
                            </div>
                          </label>
                        ) : null}

                        {installError ? (
                          <div
                            role="alert"
                            className="rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2 text-[12px] text-destructive"
                          >
                            {t('plugins.externalImport.installFailed', {
                              message: presentError(installError).message,
                            })}
                          </div>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : tab === 'local' ? (
                  <div className="space-y-3">
                    {scanError ? (
                      <div className="rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
                        {t('plugins.externalImport.scanFailed', {
                          message: presentError(scanError).message,
                        })}
                      </div>
                    ) : null}
                    {scanWarnings.length > 0 ? (
                      <div className="rounded-lg border border-amber/35 bg-amber/10 px-3 py-2 text-[11.5px] text-muted-foreground">
                        {scanWarnings.join('；')}
                      </div>
                    ) : null}

                    {scanning ? (
                      <div className="flex items-center gap-2 py-8 text-[12.5px] text-muted-foreground">
                        <Loader2 className="size-4 spin-slow" strokeWidth={1.75} />
                        <span>{t('plugins.externalImport.scanning')}</span>
                      </div>
                    ) : candidates.length === 0 ? (
                      <div className="rounded-lg border border-border bg-muted/20 px-4 py-6 text-center text-[12.5px] text-muted-foreground">
                        {t('plugins.externalImport.emptyLocal')}
                      </div>
                    ) : (
                      <div className="divide-y divide-border rounded-lg border border-border">
                        {candidates.map((c) => (
                          <div
                            key={`${c.ecosystem}-${c.externalKey}-${c.sourceLocation}`}
                            className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[13px] font-medium text-foreground">
                                  {c.displayName || c.name}
                                </span>
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                                  {formatEcosystemBadge(c.ecosystem)}
                                </span>
                                {c.version ? (
                                  <span className="font-mono text-[11px] text-muted-foreground">
                                    v{c.version}
                                  </span>
                                ) : null}
                                <span className="rounded bg-muted/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                                  {formatInstallStatusLabel(c.installStatus)}
                                </span>
                              </div>
                              {c.description ? (
                                <p className="line-clamp-1 text-[11.5px] text-muted-foreground">
                                  {c.description}
                                </p>
                              ) : null}
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={inspecting}
                              onClick={() =>
                                void handleInspect(
                                  c.sourceKind,
                                  c.sourceLocation,
                                  '',
                                  c.installStatus !== 'not_installed',
                                )
                              }
                            >
                              {c.installStatus === 'not_installed'
                                ? t('plugins.externalImport.previewAndImport')
                                : t('plugins.externalImport.reimport')}
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="grid gap-1.5">
                      <span className="text-[12px] font-medium text-foreground">
                        {t('plugins.externalImport.sourceKindLabel')}
                      </span>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { id: 'local_path', label: t('plugins.externalImport.sourceKindLocal') },
                            { id: 'git_repo', label: t('plugins.externalImport.sourceKindGit') },
                            {
                              id: 'marketplace_url',
                              label: t('plugins.externalImport.sourceKindMarket'),
                            },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setSourceKind(opt.id)}
                            className={cn(
                              'h-9 truncate rounded-md border px-2 text-[12px] tx-fast cursor-pointer',
                              sourceKind === opt.id
                                ? 'border-emphasis/50 bg-emphasis/10 font-medium text-emphasis'
                                : 'border-border bg-background text-muted-foreground hover:text-foreground',
                            )}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid gap-1.5">
                      <label className="text-[12px] font-medium text-foreground">
                        {t('plugins.externalImport.locationLabel')}
                      </label>
                      <input
                        type="text"
                        value={locationInput}
                        placeholder={t('plugins.externalImport.locationPlaceholder')}
                        onChange={(e) => setLocationInput(e.target.value)}
                        className="h-9 rounded-md border border-border bg-background px-3 font-mono text-[12px] text-foreground focus:border-primary focus:outline-none"
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <label className="text-[12px] font-medium text-foreground">
                        {t('plugins.externalImport.selectorLabel')}
                      </label>
                      <input
                        type="text"
                        value={selectorInput}
                        placeholder={t('plugins.externalImport.selectorPlaceholder')}
                        onChange={(e) => setSelectorInput(e.target.value)}
                        className="h-9 rounded-md border border-border bg-background px-3 font-mono text-[12px] text-foreground focus:border-primary focus:outline-none"
                      />
                    </div>
                    <div className="pt-1">
                      <Button
                        disabled={inspecting || !locationInput.trim()}
                        onClick={() => void handleInspect(sourceKind, locationInput, selectorInput)}
                      >
                        {inspecting ? (
                          <Loader2 className="size-4 spin-slow" strokeWidth={1.75} />
                        ) : (
                          <FolderSearch className="size-4" strokeWidth={1.75} />
                        )}
                        <span>
                          {inspecting
                            ? t('plugins.externalImport.inspecting')
                            : t('plugins.externalImport.inspectBtn')}
                        </span>
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              {/* 底部确认栏 */}
              {inspection && !isMarketplaceList ? (
                <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-5 py-3">
                  <Button
                    variant="outline"
                    disabled={installing}
                    onClick={() => onOpenChange(false)}
                  >
                    {t('plugins.externalImport.cancel')}
                  </Button>
                  <Button
                    disabled={installing || !pluginIdDraft.trim()}
                    onClick={() => void handleConfirmInstall()}
                  >
                    {installing ? (
                      <Loader2 className="size-4 spin-slow" strokeWidth={1.75} />
                    ) : (
                      <Download className="size-4" strokeWidth={1.75} />
                    )}
                    <span>
                      {installing
                        ? t('plugins.externalImport.importing')
                        : t('plugins.externalImport.confirmImport')}
                    </span>
                  </Button>
                </footer>
              ) : null}
            </ModalLayerContext.Provider>
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
};
