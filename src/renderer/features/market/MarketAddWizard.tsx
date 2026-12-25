/**
 * `[Renderer]` 市场 v2 统一「添加 / 导入扩展能力」双轨向导（`Market RSide` 宽抽屉内嵌，对应 `design/0037` v2）。
 *
 * @remarks
 * - **轨道 A（Verdor 插件体系，主品牌墨绿 `--primary`）**：收口外部插件（Claude Code / Codex / 本地插件）的
 *   `本机扫描 / Git 仓库 / 本地目录` 探测、兼容转换预览与安全导入（替代独立弹出式 `ExternalPluginImportDialog`）；
 * - **轨道 B（Agent MCP & 技能体系，青金石蓝 `--verdor-lapis`）**：
 *   1. `接入 MCP 服务`：嵌入升级后的 {@link MarketMcpForm}（支持 `mcpServers` JSON 粘贴一键解析填充），提交后自动重连探测工具清单；
 *   2. `导入 Agent 技能`：支持 `全局通用` / `当前工作区` 作用域选择、Git 仓库或本地目录安全导入（`importSkill`），
 *      以及只读扫描本机已有技能目录（`scanLocalSkills`）一键托管导入。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  BookOpen,
  Boxes,
  CheckCircle2,
  Download,
  FolderGit2,
  FolderOpen,
  FolderSearch,
  Globe,
  KeyRound,
  Loader2,
  Plug,
  Puzzle,
  RefreshCw,
  ShieldAlert,
  SkipForward,
  Sparkles,
  Terminal,
} from 'lucide-react';
import type {
  ExternalPluginCandidateDto,
  ExternalPluginEcosystemDto,
  ExternalPluginInspectionDto,
  ExternalPluginSourceKindDto,
  ImportCompatibilityStatusDto,
  LocalSkillCandidateDto,
} from '@shared/types/index';
import { VerdorMarkdown } from '@/components/markdown';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useCanOpenLocalFiles } from '@/lib/localFileActions';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import {
  useMarketStore,
  type MarketAddTrack,
  type MarketSelection,
} from '@/stores/market.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';
import { MarketMcpForm } from './MarketForms';
import {
  formatBundleComponentKindLabel,
  formatBundleComponentsSummary,
  formatMcpTransportLabel,
  formatSupportModeLabel,
} from './marketHelpers';

// ==============================
// 导出属性契约与私有辅助
// ==============================

export interface MarketAddWizardProps {
  /** 初始轨道（默认 `verdor_plugin`）。 */
  readonly initialTrack?: MarketAddTrack;
  /** 轨道 A 初始子页签（默认 `scan`）。 */
  readonly initialPluginSubTab?: 'scan' | 'git' | 'local';
  /** 轨道 B 初始子页签（默认 `mcp`）。 */
  readonly initialAgentSubTab?: 'mcp' | 'skill';
  /** 当前工作区根路径（供工作区级技能导入与扫描使用）。 */
  readonly workspaceRoot: string;
  /** 跳转至新导入/新建实体的详情或关闭抽屉回调。 */
  readonly onSelect: (next: MarketSelection | null) => void;
  /** 取消关闭抽屉回调。 */
  readonly onClose: () => void;
}

type PluginSubTab = 'scan' | 'git' | 'local';
type AgentSubTab = 'mcp' | 'skill';

function wt(key: string): string {
  return rendererI18n.t(`market:${key}`, { lng: getActiveRendererLocale() });
}

function formatEcosystemBadge(eco: ExternalPluginEcosystemDto): string {
  if (eco === 'claude_code') return 'Claude Code';
  if (eco === 'codex') return 'Codex';
  if (eco === 'manifestless') return wt('market.wizard.ecoManifestless');
  return wt('market.wizard.ecoExternal');
}

function formatInstallStatusLabel(status: string): string {
  if (status === 'installed_same') return wt('market.wizard.statusInstalled');
  if (status === 'installed_update_available') return wt('market.wizard.statusUpdateAvailable');
  return wt('market.wizard.statusNotInstalled');
}

function formatCompatLabel(status: ImportCompatibilityStatusDto): string {
  switch (status) {
    case 'supported':
      return wt('market.wizard.compatSupported');
    case 'degraded':
      return wt('market.wizard.compatDegraded');
    case 'preserved':
      return wt('market.wizard.compatPreserved');
    case 'skipped':
      return wt('market.wizard.compatSkipped');
    default:
      return wt('market.wizard.compatUnknown');
  }
}

function renderCompatIcon(status: ImportCompatibilityStatusDto): React.ReactNode {
  switch (status) {
    case 'supported':
      return <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />;
    case 'degraded':
      return <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-[var(--verdor-amber)]" strokeWidth={1.75} />;
    case 'preserved':
      return <Archive className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />;
    default:
      return <SkipForward className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />;
  }
}

function formatSkillOriginSourceLabel(raw: string): string {
  switch ((raw || '').trim().toLowerCase()) {
    case 'claude':
    case 'claude_code':
      return wt('market.wizard.skillOriginClaude');
    case 'codex':
      return wt('market.wizard.skillOriginCodex');
    case 'agents':
    case 'verdor':
      return wt('market.wizard.skillOriginCommon');
    default:
      return raw || wt('market.wizard.skillOriginLocal');
  }
}

// ==============================
// 导出统一双轨添加/导入向导组件
// ==============================

/**
 * `[Renderer]` 市场 v2 统一「添加或导入扩展能力」双轨向导。
 */
export const MarketAddWizard: React.FC<MarketAddWizardProps> = ({
  initialTrack = 'verdor_plugin',
  initialPluginSubTab = 'scan',
  initialAgentSubTab = 'mcp',
  workspaceRoot,
  onSelect,
  onClose,
}) => {
  const { t } = useAppTranslation('market');
  const pushToast = useUiStore((s) => s.pushToast);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const targetNodeId = useMarketStore((s) => s.targetNodeId);
  const effectiveTargetNodeId = targetNodeId || activeNodeId || null;
  const nodeKey = effectiveTargetNodeId || endpointAddress || 'default';
  const activeNodeKeyRef = React.useRef(nodeKey);
  activeNodeKeyRef.current = nodeKey;
  const canOpenTargetLocalFiles = useCanOpenLocalFiles(effectiveTargetNodeId);

  const scanLocalExternalPlugins = useMarketStore((s) => s.scanTargetLocalExternalPlugins);
  const inspectExternalPlugin = useMarketStore((s) => s.inspectTargetExternalPlugin);
  const installExternalPlugin = useMarketStore((s) => s.installTargetExternalPlugin);
  const refreshPlugins = usePluginStore((s) => s.refreshPlugins);

  const upsertMcpServer = useMarketStore((s) => s.upsertMcpServer);
  const reconnectMcpServer = useMarketStore((s) => s.reconnectMcpServer);
  const loadMcpServers = useMarketStore((s) => s.loadMcpServers);
  const loadSkills = useMarketStore((s) => s.loadSkills);
  const localSkillCandidates = useMarketStore((s) => s.localSkillCandidates);
  const localSkillsScanning = useMarketStore((s) => s.localSkillsScanning);
  const localSkillsError = useMarketStore((s) => s.localSkillsError);
  const localSkillsUnsupported = useMarketStore((s) => s.localSkillsUnsupported);
  const importingSkill = useMarketStore((s) => s.importingSkill);
  const scanLocalSkills = useMarketStore((s) => s.scanLocalSkills);
  const importSkill = useMarketStore((s) => s.importSkill);

  // 顶层轨道与子页签
  const [track, setTrack] = React.useState<MarketAddTrack>(initialTrack);
  const [pluginSubTab, setPluginSubTab] = React.useState<PluginSubTab>(initialPluginSubTab);
  const [agentSubTab, setAgentSubTab] = React.useState<AgentSubTab>(initialAgentSubTab);

  // 外部传入初始轨道变化时同步（例如点击区段右上角快捷导入入口）
  React.useEffect(() => {
    setTrack(initialTrack);
  }, [initialTrack]);
  React.useEffect(() => {
    setPluginSubTab(initialPluginSubTab);
  }, [initialPluginSubTab]);
  React.useEffect(() => {
    setAgentSubTab(initialAgentSubTab);
  }, [initialAgentSubTab]);

  // ------------------------------
  // 轨道 A：Verdor 插件外部扫描 / Git / 本地导入态
  // ------------------------------
  const [scanningPlugins, setScanningPlugins] = React.useState(false);
  const [pluginScanError, setPluginScanError] = React.useState<string | null>(null);
  const [pluginCandidates, setPluginCandidates] = React.useState<ExternalPluginCandidateDto[]>([]);
  const [pluginScanWarnings, setPluginScanWarnings] = React.useState<string[]>([]);

  const [pluginSourceKind, setPluginSourceKind] =
    React.useState<ExternalPluginSourceKindDto>('git_repo');
  const [pluginLocation, setPluginLocation] = React.useState('');
  const [pluginSelector, setPluginSelector] = React.useState('');

  const [inspectingPlugin, setInspectingPlugin] = React.useState(false);
  const [pluginInspectError, setPluginInspectError] = React.useState<string | null>(null);
  const [pluginInspection, setPluginInspection] =
    React.useState<ExternalPluginInspectionDto | null>(null);
  const [pluginIdDraft, setPluginIdDraft] = React.useState('');
  const [pluginEnvDraft, setPluginEnvDraft] = React.useState<Record<string, string>>({});
  const [pluginApproveExec, setPluginApproveExec] = React.useState(false);
  const [pluginOverwrite, setPluginOverwrite] = React.useState(false);
  const [installingPlugin, setInstallingPlugin] = React.useState(false);
  const [pluginInstallError, setPluginInstallError] = React.useState<string | null>(null);

  const pluginScanGenRef = React.useRef(0);
  const pluginInspectGenRef = React.useRef(0);

  const runLocalPluginScan = React.useCallback(async () => {
    const gen = ++pluginScanGenRef.current;
    const expectedNode = activeNodeKeyRef.current;
    setScanningPlugins(true);
    setPluginScanError(null);
    try {
      const res = await scanLocalExternalPlugins({ includeDisabled: true });
      if (pluginScanGenRef.current !== gen || activeNodeKeyRef.current !== expectedNode) return;
      setPluginCandidates([...res.candidates]);
      setPluginScanWarnings([...res.warnings]);
    } catch (err) {
      if (pluginScanGenRef.current !== gen || activeNodeKeyRef.current !== expectedNode) return;
      setPluginScanError(err instanceof Error ? err.message : String(err));
    } finally {
      if (pluginScanGenRef.current === gen && activeNodeKeyRef.current === expectedNode) {
        setScanningPlugins(false);
      }
    }
  }, [scanLocalExternalPlugins]);

  React.useEffect(() => {
    if (track === 'verdor_plugin' && pluginSubTab === 'scan' && !pluginInspection) {
      void runLocalPluginScan();
    }
    return () => {
      pluginScanGenRef.current += 1;
    };
  }, [track, pluginSubTab, pluginInspection, nodeKey, runLocalPluginScan]);

  const handleInspectExternal = React.useCallback(
    async (
      kind: ExternalPluginSourceKindDto,
      loc: string,
      selector = '',
      isOverwrite = false,
    ) => {
      const trimmed = loc.trim();
      if (!trimmed) {
        setPluginInspectError(t('market.wizard.errLocationRequired'));
        return;
      }
      const gen = ++pluginInspectGenRef.current;
      const expectedNode = activeNodeKeyRef.current;
      setInspectingPlugin(true);
      setPluginInspectError(null);
      setPluginInstallError(null);
      setPluginSourceKind(kind);
      setPluginLocation(trimmed);
      setPluginSelector(selector);
      try {
        const res = await inspectExternalPlugin({
          sourceKind: kind,
          location: trimmed,
          pluginSelector: selector,
        });
        if (pluginInspectGenRef.current !== gen || activeNodeKeyRef.current !== expectedNode) return;
        setPluginInspection(res);
        setPluginIdDraft(res.suggestedPluginId || '');
        setPluginEnvDraft({});
        setPluginApproveExec(!res.requiresExecutionApproval);
        setPluginOverwrite(isOverwrite);
      } catch (err) {
        if (pluginInspectGenRef.current !== gen || activeNodeKeyRef.current !== expectedNode) return;
        setPluginInspectError(err instanceof Error ? err.message : String(err));
      } finally {
        if (pluginInspectGenRef.current === gen && activeNodeKeyRef.current === expectedNode) {
          setInspectingPlugin(false);
        }
      }
    },
    [inspectExternalPlugin],
  );

  const handleConfirmExternalInstall = React.useCallback(async () => {
    if (!pluginInspection || installingPlugin) return;
    setInstallingPlugin(true);
    setPluginInstallError(null);
    try {
      const cleanedEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(pluginEnvDraft)) {
        if (v.trim()) cleanedEnv[k] = v.trim();
      }
      const res = await installExternalPlugin(
        {
          sourceKind: pluginSourceKind,
          location: pluginInspection.sourceLocation || pluginLocation,
          pluginSelector: pluginSelector || pluginInspection.externalKey,
          pluginId: pluginIdDraft.trim() || pluginInspection.suggestedPluginId,
          envValues: cleanedEnv,
          approveExecution: pluginApproveExec,
          overwriteExisting: pluginOverwrite,
        },
        workspaceRoot,
      );
      pushToast(t('market.wizard.toastPluginImported', { name: res.plugin.displayName || res.plugin.pluginId }));
      await Promise.allSettled([
        refreshPlugins(workspaceRoot, effectiveTargetNodeId ?? undefined),
        loadMcpServers(),
        loadSkills(workspaceRoot),
      ]);
      onSelect({ kind: 'plugin', pluginId: res.plugin.pluginId });
    } catch (err) {
      setPluginInstallError(err instanceof Error ? err.message : String(err));
    } finally {
      setInstallingPlugin(false);
    }
  }, [
    effectiveTargetNodeId,
    installingPlugin,
    installExternalPlugin,
    loadMcpServers,
    loadSkills,
    onSelect,
    pluginApproveExec,
    pluginEnvDraft,
    pluginIdDraft,
    pluginInspection,
    pluginLocation,
    pluginOverwrite,
    pluginSelector,
    pluginSourceKind,
    pushToast,
    refreshPlugins,
    t,
    workspaceRoot,
  ]);

  // ------------------------------
  // 轨道 B：Agent 技能导入与本机技能扫描态
  // ------------------------------
  const [skillTargetScope, setSkillTargetScope] = React.useState<'global' | 'workspace'>('global');
  const [skillSourceKind, setSkillSourceKind] = React.useState<'git' | 'local'>('git');
  const [skillSourceUri, setSkillSourceUri] = React.useState('');
  const [skillOverwrite, setSkillOverwrite] = React.useState(false);
  const [skillFormError, setSkillFormError] = React.useState<string | null>(null);
  const [importingCandidatePath, setImportingCandidatePath] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (track === 'agent_capability' && agentSubTab === 'skill') {
      void scanLocalSkills(workspaceRoot);
    }
  }, [track, agentSubTab, workspaceRoot, nodeKey, scanLocalSkills]);

  const handleImportSkillSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = skillSourceUri.trim();
    if (!trimmed) {
      setSkillFormError(
        skillSourceKind === 'git'
          ? t('market.wizard.errSkillGitRequired')
          : t('market.wizard.errSkillLocalRequired'),
      );
      return;
    }
    if (skillTargetScope === 'workspace' && !workspaceRoot) {
      setSkillFormError(t('market.wizard.errSkillWorkspaceRequired'));
      return;
    }
    setSkillFormError(null);
    try {
      const res = await importSkill({
        sourceKind: skillSourceKind,
        sourceUri: trimmed,
        targetScope: skillTargetScope,
        workspaceRoot: skillTargetScope === 'workspace' ? workspaceRoot : '',
        overwrite: skillOverwrite,
      });
      const importedName =
        res.skill?.name || trimmed.split(/[\\/]/).pop() || t('market.wizard.importedSkillFallback');
      pushToast(t('market.wizard.toastSkillImported', { name: importedName }));
      setSkillSourceUri('');
      onSelect({
        kind: 'skill',
        name: importedName,
        scope: res.skill?.scope || skillTargetScope,
        path: res.installedPath || res.skill?.path || '',
      });
    } catch (err) {
      setSkillFormError(presentError(err, t('market.wizard.errSkillImportFailed')).message);
    }
  };

  const handleQuickAdoptLocalSkill = async (candidate: LocalSkillCandidateDto) => {
    if (importingSkill) return;
    setImportingCandidatePath(candidate.sourcePath);
    setSkillFormError(null);
    try {
      const res = await importSkill({
        sourceKind: 'local',
        sourceUri: candidate.sourcePath,
        targetScope: skillTargetScope,
        workspaceRoot: skillTargetScope === 'workspace' ? workspaceRoot : '',
        overwrite: true,
      });
      const importedName = res.skill?.name || candidate.name || candidate.slug;
      pushToast(t('market.wizard.toastSkillAdopted', { name: importedName }));
      onSelect({
        kind: 'skill',
        name: importedName,
        scope: res.skill?.scope || skillTargetScope,
        path: res.installedPath || res.skill?.path || candidate.sourcePath,
      });
    } catch (err) {
      setSkillFormError(presentError(err, t('market.wizard.errSkillAdoptFailed')).message);
    } finally {
      setImportingCandidatePath(null);
    }
  };

  const isMarketplaceList =
    Boolean(pluginInspection) &&
    (pluginInspection?.marketplaceEntries?.length ?? 0) > 0 &&
    !pluginInspection?.suggestedPluginId;

  return (
    <div
      data-slot="market-add-wizard"
      data-target-local-files={canOpenTargetLocalFiles ? 'true' : 'false'}
      className="space-y-4 text-[12.5px]"
    >
      {/* 快捷入口：订阅整个 Claude / Codex 或 Verdor 市场源 */}
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border/80 bg-secondary/35 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <Globe className="size-4 shrink-0 text-emphasis" strokeWidth={1.75} />
          <div className="min-w-0">
            <div className="text-[12px] font-medium text-foreground">{t('market.wizard.subscribeWholeTitle')}</div>
            <div className="truncate text-[11px] text-muted-foreground">
              {t('market.wizard.subscribeWholeDesc')}
            </div>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-slot="market-add-goto-source-create"
          onClick={() => onSelect({ kind: 'source_create' })}
          className="shrink-0"
        >
          <span>{t('market.wizard.addSource')}</span>
          <ArrowRight className="size-3.5" strokeWidth={1.75} />
        </Button>
      </div>

      {/* 顶层双轨体系切换卡 */}
      <div className="space-y-1.5">
        <div className="text-[11.5px] font-medium text-muted-foreground">{t('market.wizard.manualImportLabel')}</div>
        <div className="grid grid-cols-2 gap-2" role="tablist" aria-label={t('market.wizard.tracksAria')}>
          <button
            type="button"
            role="tab"
            aria-selected={track === 'verdor_plugin'}
            data-slot="market-add-track-verdor_plugin"
            onClick={() => {
              setTrack('verdor_plugin');
              setPluginInspectError(null);
            }}
            className={cn(
              'flex flex-col items-start gap-1 rounded-lg border p-3 text-left tx-fast cursor-pointer',
              track === 'verdor_plugin'
                ? 'border-emphasis/55 bg-emphasis/8 ring-1 ring-emphasis/20'
                : 'border-border bg-background/60 hover:border-border/90 hover:bg-accent/40',
            )}
          >
            <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
              <Puzzle className="size-3.5 text-emphasis" strokeWidth={1.75} />
              <span>{t('market.wizard.trackPluginTitle')}</span>
            </span>
            <span className="text-[11px] leading-snug text-muted-foreground">
              {t('market.wizard.trackPluginDesc')}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={track === 'agent_capability'}
            data-slot="market-add-track-agent_capability"
            onClick={() => setTrack('agent_capability')}
            className={cn(
              'flex flex-col items-start gap-1 rounded-lg border p-3 text-left tx-fast cursor-pointer',
              track === 'agent_capability'
                ? 'border-[var(--verdor-lapis)]/55 bg-[var(--verdor-lapis)]/8 ring-1 ring-[var(--verdor-lapis)]/20'
                : 'border-border bg-background/60 hover:border-border/90 hover:bg-accent/40',
            )}
          >
            <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
              <Sparkles className="size-3.5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
              <span>{t('market.wizard.trackAgentTitle')}</span>
            </span>
            <span className="text-[11px] leading-snug text-muted-foreground">
              {t('market.wizard.trackAgentDesc')}
            </span>
          </button>
        </div>
      </div>

      {/* ================================ */}
      {/* 轨道 A：Verdor 插件体系 */}
      {/* ================================ */}
      {track === 'verdor_plugin' ? (
        <div data-slot="market-add-panel-plugin" className="space-y-4">
          {!pluginInspection ? (
            <div className="flex items-center justify-between gap-2">
              <SegmentedControl
                role="tablist"
                tone="bordered"
                ariaLabel={t('market.wizard.pluginSubtabsAria')}
                value={pluginSubTab}
                onChange={(next) => {
                  setPluginSubTab(next);
                  setPluginInspectError(null);
                  if (next === 'git') setPluginSourceKind('git_repo');
                  if (next === 'local') setPluginSourceKind('local_path');
                }}
                className="gap-0.5 border-border bg-muted/50"
                itemClassName="h-7 min-h-0 py-0"
                options={[
                  { value: 'scan', label: t('market.wizard.tabScan'), dataSlot: 'market-add-plugin-tab-scan' },
                  { value: 'git', label: t('market.wizard.tabGit'), dataSlot: 'market-add-plugin-tab-git' },
                  { value: 'local', label: t('market.wizard.tabLocal'), dataSlot: 'market-add-plugin-tab-local' },
                ]}
              />

              {pluginSubTab === 'scan' ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={scanningPlugins}
                  onClick={() => void runLocalPluginScan()}
                >
                  <RefreshCw
                    className={cn('size-3.5', scanningPlugins && 'animate-spin')}
                    strokeWidth={1.75}
                  />
                  <span>{t('market.wizard.rescan')}</span>
                </Button>
              ) : null}
            </div>
          ) : null}

          {pluginInspectError ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/35 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
            >
              {t('market.wizard.inspectFailed', { message: presentError(pluginInspectError).message })}
            </div>
          ) : null}

          {pluginInspection ? (
            <div data-slot="market-add-plugin-preview" className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setPluginInspection(null);
                    setPluginInstallError(null);
                  }}
                >
                  {t('market.wizard.backToSource')}
                </Button>
                <span className="rounded-sm bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {formatEcosystemBadge(pluginInspection.ecosystem)}
                </span>
              </div>

              {isMarketplaceList ? (
                <div className="space-y-2">
                  <div className="text-[12.5px] font-medium text-foreground">
                    {t('market.wizard.marketplaceFound', {
                      name: pluginInspection.marketplaceName || pluginInspection.displayName,
                    })}
                  </div>
                  <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                    {pluginInspection.marketplaceEntries.map((entry) => (
                      <div
                        key={entry.externalKey || entry.name}
                        className="flex items-center justify-between gap-3 px-3 py-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[12.5px] font-medium text-foreground">
                              {entry.displayName || entry.name}
                            </span>
                            {entry.version ? (
                              <span className="font-mono text-[11px] text-muted-foreground">
                                v{entry.version}
                              </span>
                            ) : null}
                            <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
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
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={inspectingPlugin}
                          onClick={() =>
                            void handleInspectExternal(
                              pluginInspection.sourceKind,
                              pluginInspection.sourceLocation,
                              entry.name,
                              entry.installStatus !== 'not_installed',
                            )
                          }
                        >
                          {t('market.wizard.preview')}
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  <div className="space-y-2 rounded-lg border border-border bg-background/60 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[13.5px] font-semibold text-foreground">
                        {pluginInspection.displayName}
                      </span>
                      {pluginInspection.version ? (
                        <span className="font-mono text-[11.5px] text-muted-foreground">
                          v{pluginInspection.version}
                        </span>
                      ) : null}
                    </div>
                    {pluginInspection.description ? (
                      <p className="text-[12px] text-muted-foreground select-text">
                        {pluginInspection.description}
                      </p>
                    ) : null}
                    <div className="space-y-1 pt-1">
                      <label
                        htmlFor="market-add-plugin-id"
                        className="block text-[11.5px] font-medium text-muted-foreground"
                      >
                        {t('market.wizard.pluginIdLabel')}
                      </label>
                      <input
                        id="market-add-plugin-id"
                        type="text"
                        value={pluginIdDraft}
                        onChange={(e) => setPluginIdDraft(e.target.value)}
                        className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-foreground select-text focus:border-primary focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* 完整插件内含能力清单（整包保留，非拆散成零散技能） */}
                  {(pluginInspection.bundleComponents?.length ?? 0) > 0 ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[12px] font-medium text-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <Boxes className="size-3.5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
                          <span>{t('market.wizard.bundleComponentsTitle')}</span>
                        </span>
                        <span className="text-[11px] font-normal text-muted-foreground">
                          {formatBundleComponentsSummary(pluginInspection.bundleComponents)}
                        </span>
                      </div>
                      <div className="max-h-44 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                        {(pluginInspection.bundleComponents ?? []).map((comp, idx) => (
                          <div
                            key={`${comp.kind}-${comp.name}-${idx}`}
                            className="flex items-start justify-between gap-2 px-3 py-2 text-[11.5px]"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                  {formatBundleComponentKindLabel(comp.kind)}
                                </span>
                                <span className="font-medium text-foreground">{comp.name}</span>
                              </div>
                              {comp.description ? (
                                <div className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                                  {comp.description}
                                </div>
                              ) : null}
                            </div>
                            {comp.supportMode ? (
                              <span className="shrink-0 rounded-sm bg-secondary/70 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                {formatSupportModeLabel(comp.supportMode)}
                              </span>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="text-[12px] font-medium text-foreground">
                        {t('market.wizard.compatListTitle', { count: pluginInspection.compatibility.length })}
                      </div>
                      {pluginInspection.compatibility.length === 0 ? (
                        <div className="rounded-lg border border-border px-3 py-2 text-[12px] text-muted-foreground">
                          {t('market.wizard.compatEmpty')}
                        </div>
                      ) : (
                        <div className="max-h-40 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                          {pluginInspection.compatibility.map((item, idx) => (
                            <div
                              key={`${item.assetKind}-${item.name}-${idx}`}
                              className="flex items-start gap-2 px-3 py-2 text-[11.5px]"
                            >
                              {renderCompatIcon(item.status)}
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-medium text-foreground">{item.name}</span>
                                  <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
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
                  )}

                  {pluginInspection.readmeMarkdown ? (
                    <details className="rounded-lg border border-border bg-background/60 px-3 py-2 text-[12px]">
                      <summary className="cursor-pointer font-medium text-foreground select-none">
                        {t('market.wizard.viewReadme')}
                      </summary>
                      <div className="mt-2 max-h-52 overflow-y-auto border-t border-border/70 pt-2 select-text text-[12.5px] leading-relaxed">
                        <VerdorMarkdown content={pluginInspection.readmeMarkdown} profile="file-reader" />
                      </div>
                    </details>
                  ) : null}

                  {/* 内置 MCP 工具服务 */}
                  {pluginInspection.mcpServers.length > 0 ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[12px] font-medium text-foreground">
                        <Terminal className="size-3.5 text-emphasis" strokeWidth={1.75} />
                        <span>{t('market.wizard.builtinMcpTitle', { count: pluginInspection.mcpServers.length })}</span>
                      </div>
                      <div className="space-y-1.5 rounded-lg border border-border bg-muted/20 p-2.5 text-[11.5px]">
                        {pluginInspection.mcpServers.map((srv) => (
                          <div key={srv.id} className="space-y-0.5">
                            <div className="font-medium text-foreground">
                              {srv.name}{' '}
                              <span className="text-[11px] font-normal text-muted-foreground">
                                · {formatMcpTransportLabel(srv.transport)}
                              </span>
                            </div>
                            <div className="break-all font-mono text-[11px] text-muted-foreground select-text">
                              {srv.hasStdioCommand
                                ? `${srv.command} ${srv.args.join(' ')}`
                                : srv.url}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {/* 所需环境变量 */}
                  {pluginInspection.envRequirements.length > 0 ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[12px] font-medium text-foreground">
                        <KeyRound className="size-3.5 text-emphasis" strokeWidth={1.75} />
                        <span>{t('market.wizard.envConfigTitle')}</span>
                      </div>
                      <div className="space-y-2 rounded-lg border border-border p-3">
                        {pluginInspection.envRequirements.map((env) => (
                          <div key={env.name} className="space-y-1">
                            <div className="flex items-center justify-between text-[11.5px]">
                              <span className="font-mono font-medium text-foreground">
                                {env.name}
                                {env.required ? <span className="ml-1 text-destructive">*</span> : null}
                              </span>
                              <span className="text-muted-foreground">
                                {env.isSet
                                  ? t('market.wizard.envAlreadySet')
                                  : env.defaultValue
                                    ? t('market.wizard.envDefault', { value: env.defaultValue })
                                    : t('market.wizard.envOptional')}
                              </span>
                            </div>
                            <input
                              type="password"
                              value={pluginEnvDraft[env.name] ?? ''}
                              placeholder={
                                env.isSet
                                  ? t('market.wizard.envPlaceholderSet')
                                  : env.defaultValue || t('market.wizard.envPlaceholderInput', { name: env.name })
                              }
                              onChange={(e) =>
                                setPluginEnvDraft((prev) => ({
                                  ...prev,
                                  [env.name]: e.target.value,
                                }))
                              }
                              className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-foreground select-text focus:border-primary focus:outline-none"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {/* 本机执行权限显式审批 */}
                  {pluginInspection.requiresExecutionApproval ? (
                    <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 p-3 text-[12px]">
                      <input
                        type="checkbox"
                        checked={pluginApproveExec}
                        onChange={(e) => setPluginApproveExec(e.target.checked)}
                        className="mt-0.5 size-3.5 accent-[var(--primary)]"
                      />
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-1.5 font-medium text-foreground">
                          <ShieldAlert
                            className="size-3.5 text-[var(--verdor-amber)]"
                            strokeWidth={1.75}
                          />
                          <span>{t('market.wizard.approveExecTitle')}</span>
                        </div>
                        <div className="text-[11.5px] text-muted-foreground">
                          {t('market.wizard.approveExecHint', {
                            summary:
                              pluginInspection.approvalSummary ||
                              t('market.wizard.approveExecFallbackSummary'),
                          })}
                        </div>
                      </div>
                    </label>
                  ) : null}

                  {pluginInstallError ? (
                    <div
                      role="alert"
                      className="rounded-lg border border-destructive/35 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
                    >
                      {t('market.wizard.importFailed', {
                        message: presentError(pluginInstallError).message,
                      })}
                    </div>
                  ) : null}

                  <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
                    <Button type="button" variant="outline" size="sm" onClick={onClose}>
                      {t('market.wizard.cancel')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={installingPlugin || !pluginIdDraft.trim()}
                      data-slot="market-add-plugin-confirm"
                      onClick={() => void handleConfirmExternalInstall()}
                    >
                      {installingPlugin ? (
                        <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                      ) : (
                        <Download className="size-3.5" strokeWidth={1.75} />
                      )}
                      <span>
                        {installingPlugin
                          ? t('market.wizard.importing')
                          : t('market.wizard.confirmImportPlugin')}
                      </span>
                    </Button>
                  </div>
                </>
              )}
            </div>
          ) : pluginSubTab === 'scan' ? (
            <div className="space-y-3">
              {pluginScanError ? (
                <div className="rounded-lg border border-destructive/35 bg-destructive/8 px-3 py-2 text-[12px] text-destructive">
                  {t('market.wizard.scanFailed', {
                    message: presentError(pluginScanError).message,
                  })}
                </div>
              ) : null}
              {pluginScanWarnings.length > 0 ? (
                <div className="rounded-lg border border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 px-3 py-2 text-[11.5px] text-muted-foreground">
                  {pluginScanWarnings.join('；')}
                </div>
              ) : null}

              {scanningPlugins ? (
                <div className="flex items-center gap-2 py-8 text-[12.5px] text-muted-foreground">
                  <Loader2 className="size-4 animate-spin text-emphasis" strokeWidth={1.75} />
                  <span>{t('market.wizard.scanningLocalPlugins')}</span>
                </div>
              ) : pluginCandidates.length === 0 ? (
                <div className="space-y-2 rounded-lg border border-border bg-muted/20 px-4 py-6 text-center text-[12px] text-muted-foreground">
                  <p>{t('market.wizard.noLocalPluginsLine1')}</p>
                  <p>{t('market.wizard.noLocalPluginsLine2')}</p>
                </div>
              ) : (
                <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                  {pluginCandidates.map((c) => (
                    <div
                      key={`${c.ecosystem}-${c.externalKey}-${c.sourceLocation}`}
                      className="flex items-center justify-between gap-3 px-3 py-2.5"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-[12.5px] font-medium text-foreground">
                            {c.displayName || c.name}
                          </span>
                          <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                            {formatEcosystemBadge(c.ecosystem)}
                          </span>
                          <span className="rounded-sm bg-secondary/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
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
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={inspectingPlugin}
                        onClick={() =>
                          void handleInspectExternal(
                            c.sourceKind,
                            c.sourceLocation,
                            '',
                            c.installStatus !== 'not_installed',
                          )
                        }
                      >
                        {c.installStatus === 'not_installed'
                          ? t('market.wizard.previewImport')
                          : t('market.wizard.reimport')}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label htmlFor="market-add-plugin-loc" className="block font-medium text-foreground">
                  {pluginSubTab === 'git'
                    ? t('market.wizard.locLabelGit')
                    : t('market.wizard.locLabelLocal')}
                </label>
                <div className="relative">
                  {pluginSubTab === 'git' ? (
                    <FolderGit2
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                      strokeWidth={1.75}
                    />
                  ) : (
                    <FolderOpen
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                      strokeWidth={1.75}
                    />
                  )}
                  <input
                    id="market-add-plugin-loc"
                    type="text"
                    value={pluginLocation}
                    onChange={(e) => setPluginLocation(e.target.value)}
                    placeholder={
                      pluginSubTab === 'git'
                        ? 'https://github.com/org/verdor-plugin.git'
                        : '/path/to/local-plugin'
                    }
                    className="h-8 w-full rounded-md border border-border bg-background pr-2.5 pl-8 font-mono text-[12px] text-foreground placeholder:text-muted-foreground/70 select-text focus:border-primary focus:outline-none"
                  />
                </div>
              </div>

              {pluginSubTab === 'git' ? (
                <div className="space-y-1.5">
                  <span className="block font-medium text-foreground">
                    {t('market.wizard.sourceKindLabel')}
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'git_repo', label: t('market.wizard.sourceKindGit') },
                        { id: 'marketplace_url', label: t('market.wizard.sourceKindManifest') },
                      ] as const
                    ).map((opt) => {
                      const active =
                        (pluginSourceKind === 'marketplace_url' ? 'marketplace_url' : 'git_repo') ===
                        opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPluginSourceKind(opt.id)}
                          className={cn(
                            'h-8 rounded-md border px-2 text-[12px] tx-fast cursor-pointer',
                            active
                              ? 'border-emphasis/50 bg-emphasis/10 font-medium text-emphasis'
                              : 'border-border bg-background text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div className="space-y-1.5">
                <label
                  htmlFor="market-add-plugin-selector"
                  className="block font-medium text-foreground"
                >
                  {t('market.wizard.selectorLabel')}
                </label>
                <input
                  id="market-add-plugin-selector"
                  type="text"
                  value={pluginSelector}
                  onChange={(e) => setPluginSelector(e.target.value)}
                  placeholder={t('market.wizard.selectorPlaceholder')}
                  className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-foreground placeholder:text-muted-foreground/70 select-text focus:border-primary focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
                <Button type="button" variant="outline" size="sm" onClick={onClose}>
                  {t('market.wizard.cancel')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={inspectingPlugin || !pluginLocation.trim()}
                  data-slot="market-add-plugin-inspect-btn"
                  onClick={() =>
                    void handleInspectExternal(
                      pluginSubTab === 'local'
                        ? 'local_path'
                        : pluginSourceKind === 'marketplace_url'
                          ? 'marketplace_url'
                          : 'git_repo',
                      pluginLocation,
                      pluginSelector,
                    )
                  }
                >
                  {inspectingPlugin ? (
                    <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                  ) : (
                    <FolderSearch className="size-3.5" strokeWidth={1.75} />
                  )}
                  <span>
                    {inspectingPlugin
                      ? t('market.wizard.inspecting')
                      : t('market.wizard.inspectPlugin')}
                  </span>
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* ================================ */
        /* 轨道 B：Agent MCP & 技能体系 */
        /* ================================ */
        <div data-slot="market-add-panel-agent" className="space-y-4">
          <SegmentedControl
            role="tablist"
            tone="bordered"
            ariaLabel={t('market.wizard.agentSubtabsAria')}
            value={agentSubTab}
            onChange={setAgentSubTab}
            className="gap-0.5 border-border bg-muted/50"
            itemClassName="h-7 min-h-0 px-3 py-0"
            options={[
              {
                value: 'mcp',
                dataSlot: 'market-add-agent-tab-mcp',
                label: (
                  <>
                    <Plug className="size-3 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
                    <span>{t('market.wizard.agentTabMcp')}</span>
                  </>
                ),
              },
              {
                value: 'skill',
                dataSlot: 'market-add-agent-tab-skill',
                label: (
                  <>
                    <BookOpen className="size-3 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
                    <span>{t('market.wizard.agentTabSkill')}</span>
                  </>
                ),
              },
            ]}
          />

          {agentSubTab === 'mcp' ? (
            <MarketMcpForm
              onSubmit={async (input) => {
                const saved = await upsertMcpServer(input);
                if (input.enabled !== false) {
                  await reconnectMcpServer(saved.name).catch(() => {});
                }
                pushToast(t('market.wizard.toastMcpAdded', { name: saved.name }));
                onSelect({ kind: 'mcp', name: saved.name });
              }}
              onCancel={onClose}
            />
          ) : (
            <div data-slot="market-add-skill-panel" className="space-y-4">
              {/* 技能托管作用域 */}
              <div className="space-y-1.5">
                <span className="block font-medium text-foreground">{t('market.wizard.skillScopeLabel')}</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    data-slot="market-add-skill-scope-global"
                    aria-pressed={skillTargetScope === 'global'}
                    onClick={() => setSkillTargetScope('global')}
                    className={cn(
                      'rounded-md border px-2.5 py-2 text-left tx-fast cursor-pointer',
                      skillTargetScope === 'global'
                        ? 'border-[var(--verdor-lapis)]/50 bg-[var(--verdor-lapis)]/10 text-foreground'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <div className="text-[12px] font-medium">{t('market.wizard.scopeGlobal')}</div>
                    <div className="text-[11px] text-muted-foreground">{t('market.wizard.scopeGlobalDesc')}</div>
                  </button>
                  <button
                    type="button"
                    data-slot="market-add-skill-scope-workspace"
                    disabled={!workspaceRoot}
                    aria-pressed={skillTargetScope === 'workspace'}
                    onClick={() => setSkillTargetScope('workspace')}
                    className={cn(
                      'rounded-md border px-2.5 py-2 text-left tx-fast cursor-pointer disabled:opacity-50',
                      skillTargetScope === 'workspace'
                        ? 'border-[var(--verdor-lapis)]/50 bg-[var(--verdor-lapis)]/10 text-foreground'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <div className="text-[12px] font-medium">{t('market.wizard.scopeWorkspace')}</div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {workspaceRoot
                        ? t('market.wizard.scopeWorkspaceDesc')
                        : t('market.wizard.scopeWorkspaceDisabled')}
                    </div>
                  </button>
                </div>
              </div>

              {/* 从 Git 仓库或本地目录导入技能 */}
              <form
                data-slot="market-add-skill-form"
                onSubmit={(e) => void handleImportSkillSubmit(e)}
                className="space-y-3 rounded-lg border border-border bg-background/60 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{t('market.wizard.importSkillTitle')}</span>
                  <SegmentedControl
                    role="group"
                    tone="bordered"
                    size="xs"
                    ariaLabel={t('market.wizard.skillSourceAria')}
                    value={skillSourceKind}
                    onChange={setSkillSourceKind}
                    className="rounded-md border-border bg-muted/40 text-[11px]"
                    options={[
                      { value: 'git', label: t('market.wizard.tabGit') },
                      { value: 'local', label: t('market.wizard.tabLocal') },
                    ]}
                  />
                </div>

                <input
                  type="text"
                  data-slot="market-add-skill-uri"
                  value={skillSourceUri}
                  onChange={(e) => setSkillSourceUri(e.target.value)}
                  placeholder={
                    skillSourceKind === 'git'
                      ? 'https://github.com/org/my-skill.git'
                      : t('market.wizard.skillLocalPlaceholder')
                  }
                  className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-foreground placeholder:text-muted-foreground/70 select-text focus:border-[var(--verdor-lapis)] focus:outline-none"
                />

                <label className="flex items-center gap-2 text-[11.5px] text-muted-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={skillOverwrite}
                    onChange={(e) => setSkillOverwrite(e.target.checked)}
                    className="size-3.5 accent-[var(--primary)]"
                  />
                  <span>{t('market.wizard.skillOverwrite')}</span>
                </label>

                {skillFormError ? (
                  <div
                    role="alert"
                    className="rounded-md border border-destructive/35 bg-destructive/8 px-2.5 py-1.5 text-[11.5px] text-destructive"
                  >
                    {skillFormError}
                  </div>
                ) : null}

                <div className="flex items-center justify-end gap-2">
                  <Button
                    type="submit"
                    size="sm"
                    disabled={importingSkill || !skillSourceUri.trim()}
                    data-slot="market-add-skill-submit"
                  >
                    {importingSkill ? (
                      <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                    ) : (
                      <Download className="size-3.5" strokeWidth={1.75} />
                    )}
                    <span>
                      {importingSkill
                        ? t('market.wizard.importing')
                        : t('market.wizard.importSkillSubmit')}
                    </span>
                  </Button>
                </div>
              </form>

              {/* 本机已有技能目录扫描 */}
              <div className="space-y-2 border-t border-border/80 pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{t('market.wizard.localSkillsTitle')}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={localSkillsScanning}
                    onClick={() => void scanLocalSkills(workspaceRoot)}
                  >
                    <RefreshCw
                      className={cn('size-3', localSkillsScanning && 'animate-spin')}
                      strokeWidth={1.75}
                    />
                    <span>{t('market.wizard.rescan')}</span>
                  </Button>
                </div>

                {localSkillsUnsupported ? (
                  <div className="rounded-lg border border-border bg-muted/25 px-3 py-2.5 text-[11.5px] text-muted-foreground">
                    {t('market.wizard.localSkillsUnsupported')}
                  </div>
                ) : localSkillsError ? (
                  <div className="rounded-lg border border-destructive/35 bg-destructive/8 px-3 py-2 text-[11.5px] text-destructive">
                    {t('market.wizard.scanFailed', {
                      message: presentError(localSkillsError).message,
                    })}
                  </div>
                ) : localSkillsScanning && localSkillCandidates.length === 0 ? (
                  <div className="flex items-center gap-2 py-5 text-[12px] text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin text-[var(--verdor-lapis)]" strokeWidth={1.75} />
                    <span>{t('market.wizard.scanningLocalSkills')}</span>
                  </div>
                ) : localSkillCandidates.length === 0 ? (
                  <div className="rounded-lg border border-border bg-muted/20 px-3 py-4 text-center text-[11.5px] text-muted-foreground">
                    {t('market.wizard.noLocalSkills')}
                  </div>
                ) : (
                  <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                    {localSkillCandidates.map((cand) => {
                      const busy = importingCandidatePath === cand.sourcePath;
                      return (
                        <div
                          key={`${cand.sourceOrigin}:${cand.sourcePath}`}
                          data-slot="market-add-local-skill-row"
                          className="flex items-center justify-between gap-3 px-3 py-2.5"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-[12.5px] font-medium text-foreground">
                                {cand.name}
                              </span>
                              <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                                {formatSkillOriginSourceLabel(cand.sourceOrigin)}
                              </span>
                              {cand.alreadyManaged ? (
                                <span className="rounded-sm border border-emphasis/30 bg-emphasis/10 px-1.5 py-0.5 text-[10.5px] text-emphasis">
                                  {t('market.wizard.alreadyManaged')}
                                </span>
                              ) : null}
                            </div>
                            {cand.description ? (
                              <p className="line-clamp-1 text-[11.5px] text-muted-foreground">
                                {cand.description}
                              </p>
                            ) : null}
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={importingSkill}
                            onClick={() => void handleQuickAdoptLocalSkill(cand)}
                          >
                            {busy ? (
                              <Loader2 className="size-3 animate-spin" strokeWidth={1.75} />
                            ) : null}
                            <span>
                              {cand.alreadyManaged
                                ? t('market.wizard.updateManaged')
                                : t('market.wizard.quickAdopt')}
                            </span>
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
MarketAddWizard.displayName = 'MarketAddWizard';
