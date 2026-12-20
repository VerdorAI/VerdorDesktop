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

function formatEcosystemBadge(eco: ExternalPluginEcosystemDto): string {
  if (eco === 'claude_code') return 'Claude Code';
  if (eco === 'codex') return 'Codex';
  if (eco === 'manifestless') return '极简扩展包';
  return '外部插件';
}

function formatInstallStatusLabel(status: string): string {
  if (status === 'installed_same') return '已导入';
  if (status === 'installed_update_available') return '有新版';
  return '未导入';
}

function formatCompatLabel(status: ImportCompatibilityStatusDto): string {
  switch (status) {
    case 'supported':
      return '原生支持';
    case 'degraded':
      return '降级映射';
    case 'preserved':
      return '元信息归档';
    case 'skipped':
      return '暂不支持';
    default:
      return '未知';
  }
}

function renderCompatIcon(status: ImportCompatibilityStatusDto): React.ReactNode {
  switch (status) {
    case 'supported':
      return <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-primary" strokeWidth={1.75} />;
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
      return 'Claude 技能目录';
    case 'codex':
      return 'Codex 技能目录';
    case 'agents':
    case 'verdor':
      return '本机通用技能目录';
    default:
      return raw || '本机技能目录';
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
  const pushToast = useUiStore((s) => s.pushToast);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const nodeKey = activeNodeId || endpointAddress || 'default';
  const activeNodeKeyRef = React.useRef(nodeKey);
  activeNodeKeyRef.current = nodeKey;

  const scanLocalExternalPlugins = usePluginStore((s) => s.scanLocalExternalPlugins);
  const inspectExternalPlugin = usePluginStore((s) => s.inspectExternalPlugin);
  const installExternalPlugin = usePluginStore((s) => s.installExternalPlugin);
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
        setPluginInspectError('请输入本地路径、Git 仓库地址或市场清单链接');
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
      const res = await installExternalPlugin({
        sourceKind: pluginSourceKind,
        location: pluginInspection.sourceLocation || pluginLocation,
        pluginSelector: pluginSelector || pluginInspection.externalKey,
        pluginId: pluginIdDraft.trim() || pluginInspection.suggestedPluginId,
        envValues: cleanedEnv,
        approveExecution: pluginApproveExec,
        overwriteExisting: pluginOverwrite,
      });
      pushToast(`已导入插件「${res.plugin.displayName || res.plugin.pluginId}」`);
      await Promise.allSettled([
        refreshPlugins(workspaceRoot),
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
        skillSourceKind === 'git' ? '请输入包含 SKILL.md 的 Git 仓库地址' : '请输入包含 SKILL.md 的本地目录路径',
      );
      return;
    }
    if (skillTargetScope === 'workspace' && !workspaceRoot) {
      setSkillFormError('当前未打开具体工作区，请先切换为「全局通用」或进入工作区后再导入');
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
      const importedName = res.skill?.name || trimmed.split(/[\\/]/).pop() || '已导入技能';
      pushToast(`已导入技能「${importedName}」`);
      setSkillSourceUri('');
      onSelect({
        kind: 'skill',
        name: importedName,
        scope: res.skill?.scope || skillTargetScope,
        path: res.installedPath || res.skill?.path || '',
      });
    } catch (err) {
      setSkillFormError(presentError(err, '导入技能失败').message);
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
      pushToast(`已托管技能「${importedName}」`);
      onSelect({
        kind: 'skill',
        name: importedName,
        scope: res.skill?.scope || skillTargetScope,
        path: res.installedPath || res.skill?.path || candidate.sourcePath,
      });
    } catch (err) {
      setSkillFormError(presentError(err, '托管导入技能失败').message);
    } finally {
      setImportingCandidatePath(null);
    }
  };

  const isMarketplaceList =
    Boolean(pluginInspection) &&
    (pluginInspection?.marketplaceEntries?.length ?? 0) > 0 &&
    !pluginInspection?.suggestedPluginId;

  return (
    <div data-slot="market-add-wizard" className="space-y-4 text-[12.5px]">
      {/* 快捷入口：订阅整个 Claude / Codex 或 Verdor 市场源 */}
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border/80 bg-secondary/35 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <Globe className="size-4 shrink-0 text-primary" strokeWidth={1.75} />
          <div className="min-w-0">
            <div className="text-[12px] font-medium text-foreground">订阅整个插件市场</div>
            <div className="truncate text-[11px] text-muted-foreground">
              接入 Git 仓库（owner/repo）、marketplace.json 或 Verdor 源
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
          <span>添加市场源</span>
          <ArrowRight className="size-3.5" strokeWidth={1.75} />
        </Button>
      </div>

      {/* 顶层双轨体系切换卡 */}
      <div className="space-y-1.5">
        <div className="text-[11.5px] font-medium text-muted-foreground">手动导入单个能力</div>
        <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="添加或导入能力体系">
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
                ? 'border-primary/55 bg-primary/8 ring-1 ring-primary/20'
                : 'border-border bg-background/60 hover:border-border/90 hover:bg-accent/40',
            )}
          >
            <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
              <Puzzle className="size-3.5 text-primary" strokeWidth={1.75} />
              <span>导入完整插件</span>
            </span>
            <span className="text-[11px] leading-snug text-muted-foreground">
              整包保留 Claude / Codex 或本地插件，包含全部技能、命令与钩子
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
              <span>独立 MCP & 技能</span>
            </span>
            <span className="text-[11px] leading-snug text-muted-foreground">
              直接接入独立 MCP 工具服务，或导入零散的 SKILL.md 技能目录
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
                ariaLabel="插件导入方式"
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
                  { value: 'scan', label: '本机扫描', dataSlot: 'market-add-plugin-tab-scan' },
                  { value: 'git', label: 'Git 仓库', dataSlot: 'market-add-plugin-tab-git' },
                  { value: 'local', label: '本地目录', dataSlot: 'market-add-plugin-tab-local' },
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
                  <span>重新扫描</span>
                </Button>
              ) : null}
            </div>
          ) : null}

          {pluginInspectError ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/35 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
            >
              探测失败：{presentError(pluginInspectError).message}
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
                  ← 返回选择其他来源
                </Button>
                <span className="rounded-sm bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {formatEcosystemBadge(pluginInspection.ecosystem)}
                </span>
              </div>

              {isMarketplaceList ? (
                <div className="space-y-2">
                  <div className="text-[12.5px] font-medium text-foreground">
                    发现扩展清单「{pluginInspection.marketplaceName || pluginInspection.displayName}」，请选择要导入的子包：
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
                          预览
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
                        安装标识（小写字母、数字与短横线）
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
                          <span>插件内含能力（整包保留）</span>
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
                        兼容能力明细（{pluginInspection.compatibility.length} 项）
                      </div>
                      {pluginInspection.compatibility.length === 0 ? (
                        <div className="rounded-lg border border-border px-3 py-2 text-[12px] text-muted-foreground">
                          未在包内发现额外声明资产，将原样保留完整插件目录。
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
                        查看插件说明（README）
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
                        <Terminal className="size-3.5 text-primary" strokeWidth={1.75} />
                        <span>内置 MCP 工具服务（{pluginInspection.mcpServers.length}）</span>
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
                        <KeyRound className="size-3.5 text-primary" strokeWidth={1.75} />
                        <span>环境变量配置（加密隔离保存，不回显）</span>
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
                                  ? '已有保存值（留空沿用）'
                                  : env.defaultValue
                                    ? `默认：${env.defaultValue}`
                                    : '可选'}
                              </span>
                            </div>
                            <input
                              type="password"
                              value={pluginEnvDraft[env.name] ?? ''}
                              placeholder={
                                env.isSet
                                  ? '留空保留现有值'
                                  : env.defaultValue || `输入 ${env.name}`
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
                          <span>信任并允许执行该扩展声明的本机命令或脚本</span>
                        </div>
                        <div className="text-[11.5px] text-muted-foreground">
                          {pluginInspection.approvalSummary || '该扩展会在当前设备上启动本机命令进程'}；若暂不勾选，导入后将保持停用待审核状态。
                        </div>
                      </div>
                    </label>
                  ) : null}

                  {pluginInstallError ? (
                    <div
                      role="alert"
                      className="rounded-lg border border-destructive/35 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
                    >
                      导入失败：{presentError(pluginInstallError).message}
                    </div>
                  ) : null}

                  <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
                    <Button type="button" variant="outline" size="sm" onClick={onClose}>
                      取消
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
                      <span>{installingPlugin ? '正在导入…' : '确认导入插件'}</span>
                    </Button>
                  </div>
                </>
              )}
            </div>
          ) : pluginSubTab === 'scan' ? (
            <div className="space-y-3">
              {pluginScanError ? (
                <div className="rounded-lg border border-destructive/35 bg-destructive/8 px-3 py-2 text-[12px] text-destructive">
                  扫描失败：{presentError(pluginScanError).message}
                </div>
              ) : null}
              {pluginScanWarnings.length > 0 ? (
                <div className="rounded-lg border border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 px-3 py-2 text-[11.5px] text-muted-foreground">
                  {pluginScanWarnings.join('；')}
                </div>
              ) : null}

              {scanningPlugins ? (
                <div className="flex items-center gap-2 py-8 text-[12.5px] text-muted-foreground">
                  <Loader2 className="size-4 animate-spin text-primary" strokeWidth={1.75} />
                  <span>正在扫描本机 Claude Code 与 Codex 插件缓存…</span>
                </div>
              ) : pluginCandidates.length === 0 ? (
                <div className="space-y-2 rounded-lg border border-border bg-muted/20 px-4 py-6 text-center text-[12px] text-muted-foreground">
                  <p>未在本机发现已安装的 Claude Code 或 Codex 插件。</p>
                  <p>可切换至「Git 仓库」或「本地目录」直接指定插件路径。</p>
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
                        {c.installStatus === 'not_installed' ? '预览导入' : '重新导入'}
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
                  {pluginSubTab === 'git' ? 'Git 仓库地址或市场清单链接' : '本地插件目录路径'}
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
                  <label
                    htmlFor="market-add-plugin-source-kind"
                    className="block font-medium text-foreground"
                  >
                    地址类型
                  </label>
                  <select
                    id="market-add-plugin-source-kind"
                    value={pluginSourceKind === 'marketplace_url' ? 'marketplace_url' : 'git_repo'}
                    onChange={(e) =>
                      setPluginSourceKind(e.target.value as ExternalPluginSourceKindDto)
                    }
                    className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-[12px] text-foreground focus:border-primary focus:outline-none"
                  >
                    <option value="git_repo">Git 仓库地址</option>
                    <option value="marketplace_url">插件清单链接（marketplace.json）</option>
                  </select>
                </div>
              ) : null}

              <div className="space-y-1.5">
                <label
                  htmlFor="market-add-plugin-selector"
                  className="block font-medium text-foreground"
                >
                  子包名称（可选，仓库包含多个插件时填写）
                </label>
                <input
                  id="market-add-plugin-selector"
                  type="text"
                  value={pluginSelector}
                  onChange={(e) => setPluginSelector(e.target.value)}
                  placeholder="例如：github-helper"
                  className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-foreground placeholder:text-muted-foreground/70 select-text focus:border-primary focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
                <Button type="button" variant="outline" size="sm" onClick={onClose}>
                  取消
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
                  <span>{inspectingPlugin ? '正在探测…' : '探测插件结构'}</span>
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
            ariaLabel="Agent 能力类型"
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
                    <span>接入 MCP 服务</span>
                  </>
                ),
              },
              {
                value: 'skill',
                dataSlot: 'market-add-agent-tab-skill',
                label: (
                  <>
                    <BookOpen className="size-3 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
                    <span>导入 Agent 技能</span>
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
                pushToast(`已接入 MCP 服务「${saved.name}」`);
                onSelect({ kind: 'mcp', name: saved.name });
              }}
              onCancel={onClose}
            />
          ) : (
            <div data-slot="market-add-skill-panel" className="space-y-4">
              {/* 技能托管作用域 */}
              <div className="space-y-1.5">
                <span className="block font-medium text-foreground">托管范围</span>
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
                    <div className="text-[12px] font-medium">全局通用</div>
                    <div className="text-[11px] text-muted-foreground">所有项目均可调用</div>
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
                    <div className="text-[12px] font-medium">当前工作区</div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {workspaceRoot ? '仅限当前打开的项目' : '请先在工作区中使用'}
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
                  <span className="font-medium text-foreground">从外部来源导入技能</span>
                  <SegmentedControl
                    role="group"
                    tone="bordered"
                    size="xs"
                    ariaLabel="技能导入来源类型"
                    value={skillSourceKind}
                    onChange={setSkillSourceKind}
                    className="rounded-md border-border bg-muted/40 text-[11px]"
                    options={[
                      { value: 'git', label: 'Git 仓库' },
                      { value: 'local', label: '本地目录' },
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
                      : '/path/to/skill-directory（含 SKILL.md）'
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
                  <span>若同名技能已存在则覆盖更新</span>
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
                    <span>{importingSkill ? '正在导入…' : '安全导入技能'}</span>
                  </Button>
                </div>
              </form>

              {/* 本机已有技能目录扫描 */}
              <div className="space-y-2 border-t border-border/80 pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">本机发现的可托管技能</span>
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
                    <span>重新扫描</span>
                  </Button>
                </div>

                {localSkillsUnsupported ? (
                  <div className="rounded-lg border border-border bg-muted/25 px-3 py-2.5 text-[11.5px] text-muted-foreground">
                    当前连接的设备服务版本暂不支持自动扫描本机技能目录，升级后即可一键探测导入。
                  </div>
                ) : localSkillsError ? (
                  <div className="rounded-lg border border-destructive/35 bg-destructive/8 px-3 py-2 text-[11.5px] text-destructive">
                    扫描失败：{presentError(localSkillsError).message}
                  </div>
                ) : localSkillsScanning && localSkillCandidates.length === 0 ? (
                  <div className="flex items-center gap-2 py-5 text-[12px] text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin text-[var(--verdor-lapis)]" strokeWidth={1.75} />
                    <span>正在扫描本机常用技能目录…</span>
                  </div>
                ) : localSkillCandidates.length === 0 ? (
                  <div className="rounded-lg border border-border bg-muted/20 px-3 py-4 text-center text-[11.5px] text-muted-foreground">
                    未在常见本机目录中发现待托管的技能包，可使用上方表单手动导入。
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
                                <span className="rounded-sm border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10.5px] text-primary">
                                  已托管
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
                            <span>{cand.alreadyManaged ? '更新托管' : '一键托管'}</span>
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
