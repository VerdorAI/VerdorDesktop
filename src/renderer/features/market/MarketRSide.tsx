/**
 * `[Renderer]` 市场 v2 右侧全高浮动详情与向导抽屉（`Market RSide`，对应 `design/0037` v2）。
 *
 * @remarks
 * 根据当前选中上下文渲染八类面板：
 * 1. `catalog`：市场条目 `OVERVIEW.md`、能力与权限清单、白话风险说明、打开即静默预审与一体化凭据安装；
 * 2. `plugin`：已安装插件详情、信任审批、检查/执行更新、行内二次确认卸载；
 * 3. `mcp`：MCP 实时连接态、已发现工具清单、伴生插件「查看所属插件 →」直达跳转、重连/编辑/删除；
 * 4. `mcp_create` / `mcp_edit`：自定义 MCP 新增或局部更新表单（含 `mcpServers` JSON 一键填充）；
 * 5. `skill`：只读渲染 `SKILL.md` 及可选 `references/` 附加说明；
 * 6. `sources` / `source` / `source_create`：按体系分管的市场源订阅列表、单源同步状态与新增/编辑表单；
 * 7. `add`：统一「添加或导入扩展能力」双轨向导（{@link MarketAddWizard}）。
 */

import * as React from 'react';
import {
  isBrowserAsyncRenderRuntime,
  scheduleAfterPaintTransition,
  useDeferredMount,
} from '@/lib/asyncRender';
import { presentError } from '@/lib/presentError';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpCircle,
  BookOpen,
  Boxes,
  CheckCircle2,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  Maximize2,
  Minimize2,
  Package,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  classifyPluginPermissionRisk,
  type PluginBundleComponentDto,
} from '@shared/types/index';
import { VerdorMarkdown } from '@/components/markdown';
import { Button } from '@/components/ui/button';
import { PluginTrustCard } from '@/features/plugins';
import { SheetContentLoading } from '@/features/right-side/SheetContentLoading';
import {
  WindowControls,
  shouldRenderCustomWindowControls,
} from '@/components/layout/WindowControls';
import { cn } from '@/lib/utils';
import {
  buildMarketItemKey,
  buildPluginBundleFileKey,
  buildSkillPreviewKey,
  useMarketStore,
  type MarketSelection,
} from '@/stores/market.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';
import { MarketAddWizard } from './MarketAddWizard';
import { MarketMcpForm, MarketSourceForm } from './MarketForms';
import { MarketSourcesView } from './MarketSourcesView';
import { PluginSecretsSection } from './PluginSecretsSection';
import {
  formatBundleComponentKindLabel,
  formatBundleComponentsSummary,
  formatEcosystemDisplayName,
  formatMarketKindLabel,
  formatMarketSourceKindLabel,
  formatMcpTransportLabel,
  formatPermissionLabel,
  formatRuntimeKindLabel,
  formatSizeBytes,
  formatSupportModeLabel,
  formatSyncTimestamp,
  getMarketScopeMeta,
  getMcpStatusMeta,
  getTrustTierMeta,
  getVerificationBadgeMeta,
  isAgentBundlePlugin,
  isAgentMarketSource,
  isUntrustedPlugin,
} from './marketHelpers';

const BUNDLE_COMPONENT_KIND_ORDER = ['skill', 'command', 'mcp', 'agent', 'hook', 'lsp', 'app'] as const;

function isMarkdownRelPath(relPath: string): boolean {
  const lower = relPath.trim().toLowerCase();
  return lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.mdx');
}

// ==============================
// 导出属性契约与组件实现
// ==============================

export interface MarketRSideProps {
  readonly selection: MarketSelection;
  readonly workspaceRoot: string;
  readonly wideRead: boolean;
  readonly isMobile: boolean;
  readonly showWindowControls?: boolean;
  readonly onToggleWideRead: () => void;
  readonly onClose: () => void;
  readonly onSelect: (next: MarketSelection | null) => void;
}

/**
 * `[Renderer]` 市场右侧详情与向导内容面板（置于浮动圆角卡容器内）。
 */
export const MarketRSide: React.FC<MarketRSideProps> = ({
  selection,
  workspaceRoot,
  wideRead,
  isMobile,
  showWindowControls = false,
  onToggleWideRead,
  onClose,
  onSelect,
}) => {
  const pushToast = useUiStore((s) => s.pushToast);

  const plugins = usePluginStore((s) => s.plugins);
  const setPluginTrust = usePluginStore((s) => s.setPluginTrust);
  const updateImportedPlugin = usePluginStore((s) => s.updateImportedPlugin);
  const uninstallPlugin = usePluginStore((s) => s.uninstallPlugin);

  const sources = useMarketStore((s) => s.sources);
  const detailByKey = useMarketStore((s) => s.detailByKey);
  const detailLoadingKey = useMarketStore((s) => s.detailLoadingKey);
  const detailError = useMarketStore((s) => s.detailError);
  const inspection = useMarketStore((s) => s.inspection);
  const inspectLoading = useMarketStore((s) => s.inspectLoading);
  const inspectError = useMarketStore((s) => s.inspectError);
  const installing = useMarketStore((s) => s.installing);
  const updates = useMarketStore((s) => s.updates);
  const mcpServers = useMarketStore((s) => s.mcpServers);
  const reconnectingMcpName = useMarketStore((s) => s.reconnectingMcpName);
  const skillContentByKey = useMarketStore((s) => s.skillContentByKey);
  const skillContentLoadingKey = useMarketStore((s) => s.skillContentLoadingKey);
  const skillContentError = useMarketStore((s) => s.skillContentError);
  const bundleFileByKey = useMarketStore((s) => s.bundleFileByKey);
  const bundleFileLoadingKey = useMarketStore((s) => s.bundleFileLoadingKey);
  const bundleFileError = useMarketStore((s) => s.bundleFileError);

  const loadItemDetail = useMarketStore((s) => s.loadItemDetail);
  const inspectItem = useMarketStore((s) => s.inspectItem);
  const clearInspection = useMarketStore((s) => s.clearInspection);
  const installItem = useMarketStore((s) => s.installItem);
  const upsertMcpServer = useMarketStore((s) => s.upsertMcpServer);
  const deleteMcpServer = useMarketStore((s) => s.deleteMcpServer);
  const reconnectMcpServer = useMarketStore((s) => s.reconnectMcpServer);
  const loadSkillContent = useMarketStore((s) => s.loadSkillContent);
  const loadPluginBundleFile = useMarketStore((s) => s.loadPluginBundleFile);
  const loadSources = useMarketStore((s) => s.loadSources);
  const upsertSource = useMarketStore((s) => s.upsertSource);
  const removeSource = useMarketStore((s) => s.removeSource);

  // 内联安装预审、凭据输入、包内文档预览与危险操作二次确认局部态
  const [envInputs, setEnvInputs] = React.useState<Record<string, string>>({});
  const [approveExec, setApproveExec] = React.useState(false);
  const [installError, setInstallError] = React.useState<string | null>(null);
  const [confirmDanger, setConfirmDanger] = React.useState(false);
  const [dangerBusy, setDangerBusy] = React.useState(false);
  const [pluginActionBusy, setPluginActionBusy] = React.useState(false);
  const [togglingPluginEnabled, setTogglingPluginEnabled] = React.useState(false);
  const [savingPluginPermissions, setSavingPluginPermissions] = React.useState(false);
  const [permissionDraft, setPermissionDraft] = React.useState<{
    readonly signature: string;
    readonly permissions: readonly string[];
  } | null>(null);
  const [selectedSkillRefPath, setSelectedSkillRefPath] = React.useState<string>('');
  const [activeSkillRefContent, setActiveSkillRefContent] = React.useState<string | null>(null);
  const [activeBundleRelPath, setActiveBundleRelPath] = React.useState<string>('');
  const [activeBundleLabel, setActiveBundleLabel] = React.useState<string>('');

  const selectedPlugin = React.useMemo(
    () =>
      selection.kind === 'plugin'
        ? plugins.find((p) => p.pluginId === selection.pluginId) ?? null
        : null,
    [plugins, selection],
  );

  // 切换选中条目时重置内联表单态，先让出首帧绘制抽屉壳体与标题，再错帧异步拉取详情、预审与 Markdown 正文。
  const selectionSignature = JSON.stringify(selection);
  const bodyReady = useDeferredMount(selectionSignature);
  React.useEffect(() => {
    setEnvInputs({});
    setApproveExec(false);
    setInstallError(null);
    setConfirmDanger(false);
    setDangerBusy(false);
    setPermissionDraft(null);
    setSelectedSkillRefPath('');
    setActiveSkillRefContent(null);
    setActiveBundleRelPath('');
    setActiveBundleLabel('');
    clearInspection();

    const triggerFetch = () => {
      if (selection.kind === 'catalog') {
        void loadItemDetail(selection.sourceId, selection.listingId).then((detail) => {
          if (!detail) return;
          const sum = detail.summary;
          if (!sum.yanked && (!sum.installed || sum.updateAvailable)) {
            void inspectItem(sum.sourceId, sum.listingId, sum.latestVersion);
          }
        });
      } else if (selection.kind === 'skill') {
        void loadSkillContent({
          workspaceRoot,
          name: selection.name,
          scope: selection.scope,
        });
      }
    };

    if (!isBrowserAsyncRenderRuntime()) {
      triggerFetch();
      return;
    }
    return scheduleAfterPaintTransition(triggerFetch, 1);
  }, [selectionSignature]); // eslint-disable-line react-hooks/exhaustive-deps

  // 已安装插件附带 README 时自动读取其包内说明文档（零重复请求）
  React.useEffect(() => {
    if (selection.kind !== 'plugin' || !selectedPlugin?.readmeRelPath) return;
    const key = buildPluginBundleFileKey(selectedPlugin.pluginId, selectedPlugin.readmeRelPath);
    if (bundleFileByKey[key]) return;
    void loadPluginBundleFile({
      pluginId: selectedPlugin.pluginId,
      workspaceRoot: selectedPlugin.workspaceRoot || workspaceRoot,
      relPath: selectedPlugin.readmeRelPath,
    });
  }, [
    bundleFileByKey,
    loadPluginBundleFile,
    selectedPlugin?.pluginId,
    selectedPlugin?.readmeRelPath,
    selectedPlugin?.workspaceRoot,
    selection.kind,
    workspaceRoot,
  ]);

  // 计算页头标题与图标
  const headerMeta = React.useMemo(() => {
    switch (selection.kind) {
      case 'catalog': {
        const key = buildMarketItemKey(selection.sourceId, selection.listingId);
        const detail = detailByKey[key];
        return {
          title: detail?.summary.displayName || selection.listingId,
          subtitle: '扩展详情',
          icon: <Package className="size-4 text-primary" strokeWidth={1.75} />,
        };
      }
      case 'plugin': {
        const plugin = plugins.find((p) => p.pluginId === selection.pluginId);
        return {
          title: plugin?.displayName || selection.pluginId,
          subtitle: '已安装插件',
          icon: <Package className="size-4 text-primary" strokeWidth={1.75} />,
        };
      }
      case 'mcp':
        return {
          title: selection.name,
          subtitle: 'MCP 工具服务',
          icon: <Plug className="size-4 text-[var(--verdor-lapis)]" strokeWidth={1.75} />,
        };
      case 'mcp_create':
        return {
          title: '添加自定义 MCP 服务',
          subtitle: 'MCP 工具服务',
          icon: <Plug className="size-4 text-[var(--verdor-lapis)]" strokeWidth={1.75} />,
        };
      case 'mcp_edit':
        return {
          title: `编辑 ${selection.name}`,
          subtitle: 'MCP 工具服务',
          icon: <Plug className="size-4 text-[var(--verdor-lapis)]" strokeWidth={1.75} />,
        };
      case 'skill':
        return {
          title: selection.name,
          subtitle: '托管技能说明',
          icon: <BookOpen className="size-4 text-[var(--verdor-lapis)]" strokeWidth={1.75} />,
        };
      case 'sources':
        return {
          title: '市场源订阅',
          subtitle: '按能力体系分管',
          icon: <Globe className="size-4 text-primary" strokeWidth={1.75} />,
        };
      case 'source': {
        const src = sources.find((s) => s.id === selection.sourceId);
        return {
          title: src?.name || selection.sourceId,
          subtitle: '市场源配置',
          icon: <Globe className="size-4 text-primary" strokeWidth={1.75} />,
        };
      }
      case 'source_create':
        return {
          title: '订阅新市场源',
          subtitle: '市场源配置',
          icon: <Globe className="size-4 text-primary" strokeWidth={1.75} />,
        };
      case 'add':
        return {
          title: '添加或导入扩展能力',
          subtitle: '双体系导入向导',
          icon: <Plus className="size-4 text-primary" strokeWidth={1.75} />,
        };
    }
  }, [detailByKey, plugins, selection, sources]);

  // ------------------------------
  // 公共：完整插件内含能力分组渲染（支持只读浏览或行内打开包内文档）
  // ------------------------------
  const renderBundleComponentsSection = (
    components: readonly PluginBundleComponentDto[] | undefined,
    options?: {
      readonly onOpenFile?: (relPath: string, label: string) => void;
    },
  ) => {
    if (!components || components.length === 0) return null;
    const grouped = new Map<string, PluginBundleComponentDto[]>();
    for (const comp of components) {
      const k = (comp.kind || 'other').trim().toLowerCase();
      const bucket = grouped.get(k) ?? [];
      bucket.push(comp);
      grouped.set(k, bucket);
    }
    const orderedKeys = [
      ...BUNDLE_COMPONENT_KIND_ORDER.filter((k) => grouped.has(k)),
      ...Array.from(grouped.keys()).filter(
        (k) => !(BUNDLE_COMPONENT_KIND_ORDER as readonly string[]).includes(k),
      ),
    ];

    return (
      <section
        data-slot="market-rside-bundle-components"
        className="space-y-2.5 rounded-lg border border-border/80 bg-background/50 p-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
            <Boxes className="size-3.5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
            <span>插件内含能力</span>
          </div>
          <span className="text-[11px] text-muted-foreground">
            {formatBundleComponentsSummary(components) || `${components.length} 项`}
          </span>
        </div>

        <div className="space-y-2.5">
          {orderedKeys.map((kind) => {
            const list = grouped.get(kind) ?? [];
            return (
              <div key={kind} className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                  <span>{formatBundleComponentKindLabel(kind)}</span>
                  <span className="tabular font-mono">{list.length}</span>
                </div>
                <div className="divide-y divide-border/70 overflow-hidden rounded-md border border-border/80 bg-card/80">
                  {list.map((comp, idx) => {
                    const canOpen = Boolean(options?.onOpenFile && comp.relPath);
                    const content = (
                      <div className="flex min-w-0 flex-1 items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-[12px] font-medium text-foreground">
                              {comp.name}
                            </span>
                            {comp.supportMode ? (
                              <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                {formatSupportModeLabel(comp.supportMode)}
                              </span>
                            ) : null}
                          </div>
                          {comp.description ? (
                            <p className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                              {comp.description}
                            </p>
                          ) : null}
                        </div>
                        {canOpen ? (
                          <ChevronRight
                            className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                            strokeWidth={1.75}
                          />
                        ) : null}
                      </div>
                    );

                    if (canOpen && options?.onOpenFile) {
                      return (
                        <button
                          key={`${comp.kind}-${comp.name}-${idx}`}
                          type="button"
                          data-slot="market-rside-bundle-component-btn"
                          onClick={() => options.onOpenFile?.(comp.relPath, comp.name)}
                          className="flex w-full items-center px-2.5 py-2 text-left tx-fast cursor-pointer hover:bg-accent/55"
                        >
                          {content}
                        </button>
                      );
                    }

                    return (
                      <div
                        key={`${comp.kind}-${comp.name}-${idx}`}
                        data-slot="market-rside-bundle-component-row"
                        className="px-2.5 py-2"
                      >
                        {content}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  // ------------------------------
  // 1. 市场目录条目详情 + 一体化预审安装
  // ------------------------------
  const renderCatalogDetail = () => {
    if (selection.kind !== 'catalog') return null;
    const key = buildMarketItemKey(selection.sourceId, selection.listingId);
    const detail = detailByKey[key];
    const isLoading = detailLoadingKey === key;

    if (isLoading && !detail) {
      return (
        <div className="flex items-center justify-center gap-2 py-16 text-[13px] text-muted-foreground">
          <Loader2 className="size-4 animate-spin text-primary" strokeWidth={1.75} />
          <span>正在加载扩展详情…</span>
        </div>
      );
    }

    if (detailError && !detail) {
      return (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 p-4 text-[12.5px]"
        >
          <div className="font-medium text-destructive">无法加载该扩展详情</div>
          <p className="text-muted-foreground">{presentError(detailError).message}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadItemDetail(selection.sourceId, selection.listingId, true)}
          >
            重试
          </Button>
        </div>
      );
    }

    if (!detail) return null;

    const summary = detail.summary;
    const tierMeta = getTrustTierMeta(summary.trustTier);
    const badgeMeta = getVerificationBadgeMeta(summary.verificationBadge);
    const matchesCurrentInspection =
      inspection &&
      inspection.sourceId === summary.sourceId &&
      inspection.listingId === summary.listingId;

    const handleRetryInspect = async () => {
      setInstallError(null);
      setApproveExec(false);
      await inspectItem(summary.sourceId, summary.listingId, summary.latestVersion);
    };

    const handleConfirmInstall = async () => {
      if (!matchesCurrentInspection || !inspection) {
        await handleRetryInspect();
        return;
      }
      if (inspection.requiresExecutionApproval && !approveExec) {
        setInstallError('该扩展需要在本机运行命令，请先勾选下方安全确认后再安装。');
        return;
      }
      const missingRequired = inspection.envRequirements.filter(
        (req) => req.required && !req.isSet && !(envInputs[req.name] ?? '').trim(),
      );
      if (missingRequired.length > 0) {
        setInstallError(
          `请先填写必填配置项：${missingRequired.map((r) => r.name).join('、')}`,
        );
        return;
      }
      const cleanEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(envInputs)) {
        if (v.trim()) cleanEnv[k] = v.trim();
      }
      setInstallError(null);
      try {
        const existingPlugin = plugins.find((p) => p.pluginId === inspection.suggestedPluginId);
        const existingGranted = new Set(existingPlugin?.grantedPermissions ?? []);
        // spec/0005 §4.2 默认拒绝基线：安装阶段仅授予非敏感基础权限（升级时保留已有授权与新清单交集），
        // 敏感与高风险权限均交由安装后的分层权限卡片显式勾选授予，绝不静默全授。
        const safeApprovedPermissions = existingPlugin
          ? inspection.permissions.filter(
              (perm) =>
                existingGranted.has(perm) || classifyPluginPermissionRisk(perm) === 'standard',
            )
          : inspection.permissions.filter(
              (perm) => classifyPluginPermissionRisk(perm) === 'standard',
            );
        const res = await installItem(
          {
            sourceId: inspection.sourceId,
            listingId: inspection.listingId,
            version: inspection.version,
            pluginId: inspection.suggestedPluginId,
            expectedSha256: inspection.selectedArtifact?.sha256 ?? '',
            approvedPermissions: safeApprovedPermissions,
            approveExecution: !inspection.requiresExecutionApproval || approveExec,
            envValues: cleanEnv,
            overwriteExisting: summary.installed,
          },
          workspaceRoot,
        );
        pushToast(`已安装「${res.plugin.displayName || res.plugin.pluginId}」`);
        onSelect({ kind: 'plugin', pluginId: res.plugin.pluginId });
      } catch (err) {
        setInstallError(err instanceof Error ? err.message : '安装失败，请稍后重试');
      }
    };

    const isAgentListing =
      summary.ecosystem === 'claude_code' ||
      summary.ecosystem === 'codex' ||
      summary.section === 'agent_plugins' ||
      summary.kind === 'agent_plugin';
    const catalogBundleComponents =
      matchesCurrentInspection && inspection && (inspection.bundleComponents?.length ?? 0) > 0
        ? inspection.bundleComponents
        : detail.bundleComponents;

    return (
      <div data-slot="market-rside-catalog" className="space-y-5">
        {/* 头部元信息与外链 */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {isAgentListing ? (
              <span className="inline-flex items-center gap-1 rounded-sm border border-[var(--verdor-lapis)]/35 bg-[var(--verdor-lapis)]/10 px-2 py-0.5 text-[11px] font-medium text-[var(--verdor-lapis)]">
                <Boxes className="size-3" strokeWidth={1.75} />
                <span>{formatEcosystemDisplayName(summary.ecosystem)} 插件</span>
              </span>
            ) : (
              <>
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[11px] font-medium',
                    badgeMeta.badgeClass,
                  )}
                >
                  <ShieldCheck className="size-3" strokeWidth={1.75} />
                  <span>{badgeMeta.label}</span>
                </span>
                <span className="rounded-sm bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">
                  {formatMarketKindLabel(summary.kind)}
                </span>
              </>
            )}
            <span
              className={cn(
                'inline-flex items-center rounded-sm border px-2 py-0.5 text-[11px] font-medium',
                tierMeta.badgeClass,
              )}
            >
              {tierMeta.shortLabel}
            </span>
            {summary.latestVersion ? (
              <span className="font-mono text-[11px] text-muted-foreground">
                v{summary.latestVersion}
              </span>
            ) : null}
          </div>

          <p className="text-[13px] leading-relaxed text-foreground/90 select-text">
            {summary.summary}
          </p>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
            <div className="flex flex-wrap items-center gap-2">
              <span>作者：{summary.author || '社区维护者'}</span>
              {detail.license ? <span>· 协议：{detail.license}</span> : null}
              <span>· 市场：{summary.marketplaceName || summary.sourceId}</span>
            </div>
            {detail.homepage ? (
              <a
                href={detail.homepage}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-primary tx-fast hover:underline"
              >
                <ExternalLink className="size-3" strokeWidth={1.75} />
                <span>主页</span>
              </a>
            ) : null}
          </div>

          {/* 安全撤回告警 */}
          {summary.yanked || detail.advisoryReason ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/35 bg-destructive/8 p-3 text-[12px] text-destructive"
            >
              <ShieldAlert className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
              <div className="space-y-0.5">
                <div className="font-medium">安全通告</div>
                <div>{detail.advisoryReason || '该版本已被市场源标记撤回，不建议继续安装。'}</div>
              </div>
            </div>
          ) : null}
        </div>

        {/* 一体化安装 / 管理区（打开即静默预审，消灭二段套娃） */}
        {summary.installed && !summary.updateAvailable ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-secondary/35 p-3">
            <div className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
              <CheckCircle2 className="size-4 text-primary" strokeWidth={1.75} />
              <span>已安装到当前设备</span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="market-rside-view-installed-btn"
              onClick={() =>
                onSelect({
                  kind: 'plugin',
                  pluginId: summary.installedPluginId || summary.listingId,
                })
              }
            >
              <span>管理此扩展</span>
            </Button>
          </div>
        ) : !summary.yanked ? (
          <section
            data-slot="market-rside-preflight"
            className="space-y-3 rounded-lg border border-primary/35 bg-primary/5 p-3.5 text-[12.5px]"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-foreground">
                {summary.updateAvailable ? `升级至 v${summary.latestVersion}` : '安装配置与安全核验'}
              </div>
              {inspectLoading ? (
                <span className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground">
                  <Loader2 className="size-3 animate-spin text-primary" strokeWidth={1.75} />
                  <span>正在核验安装包…</span>
                </span>
              ) : null}
            </div>

            {inspectError ? (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/8 p-2.5 text-[12px] text-destructive"
              >
                <span>预审失败：{presentError(inspectError).message}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => void handleRetryInspect()}>
                  重试
                </Button>
              </div>
            ) : matchesCurrentInspection && inspection ? (
              <>
                <div className="space-y-1 text-[11.5px] text-muted-foreground">
                  <div>
                    版本：<span className="font-mono text-foreground">v{inspection.version}</span>
                    {inspection.selectedArtifact ? (
                      <span> · 体积：{formatSizeBytes(inspection.selectedArtifact.sizeBytes)}</span>
                    ) : null}
                  </div>
                  {inspection.selectedArtifact?.sha256 ? (
                    <div className="truncate font-mono text-[11px] select-text">
                      校验指纹：{inspection.selectedArtifact.sha256.slice(0, 20)}…
                    </div>
                  ) : null}
                </div>

                {inspection.compatWarnings.length > 0 ? (
                  <div className="rounded-md border border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 p-2.5 text-[11.5px] text-foreground">
                    {inspection.compatWarnings.map((w, i) => (
                      <div key={i}>• {w}</div>
                    ))}
                  </div>
                ) : null}

                {inspection.permissions.length > 0 ? (
                  <div className="space-y-1">
                    <div className="text-[11.5px] font-medium text-foreground">申请权限</div>
                    <ul className="space-y-1 text-[11.5px] text-muted-foreground">
                      {inspection.permissions.map((perm) => (
                        <li key={perm} className="flex items-center gap-1.5">
                          <span className="size-1 rounded-full bg-primary" />
                          <span>{formatPermissionLabel(perm)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {/* Write-Only 环境变量输入框 */}
                {inspection.envRequirements.length > 0 ? (
                  <div className="space-y-2">
                    <div className="text-[11.5px] font-medium text-foreground">
                      所需凭据与环境变量（加密隔离保存，不回显）
                    </div>
                    {inspection.envRequirements.map((req) => (
                      <div key={req.name} className="space-y-1">
                        <label className="flex items-center justify-between text-[11.5px] text-foreground">
                          <span className="font-mono">{req.name}</span>
                          <span className="text-[10.5px] text-muted-foreground">
                            {req.isSet ? '已配置（留空沿用）' : req.required ? '必填' : '可选'}
                          </span>
                        </label>
                        <input
                          type="password"
                          value={envInputs[req.name] ?? ''}
                          onChange={(e) =>
                            setEnvInputs((prev) => ({ ...prev, [req.name]: e.target.value }))
                          }
                          placeholder={req.defaultValue || `输入 ${req.name}`}
                          className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-foreground select-text focus:border-primary/70 focus:outline-none"
                        />
                      </div>
                    ))}
                  </div>
                ) : null}

                {/* 本机命令运行权限显式确认（零 T3 术语） */}
                {inspection.requiresExecutionApproval ? (
                  <label className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/8 p-2.5 text-[12px] text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      data-slot="market-preflight-exec-checkbox"
                      checked={approveExec}
                      onChange={(e) => setApproveExec(e.target.checked)}
                      className="mt-0.5 size-3.5 accent-[var(--destructive)]"
                    />
                    <span>
                      我已核对发布来源，允许此扩展在当前设备上运行本机命令或脚本进程。
                    </span>
                  </label>
                ) : null}

                {installError ? (
                  <div role="alert" className="text-[12px] text-destructive">
                    {presentError(installError).message}
                  </div>
                ) : null}

                <div className="flex items-center justify-end pt-1">
                  <Button
                    type="button"
                    size="sm"
                    disabled={installing || (inspection.requiresExecutionApproval && !approveExec)}
                    data-slot="market-preflight-confirm-install"
                    onClick={() => void handleConfirmInstall()}
                  >
                    {installing ? (
                      <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                    ) : (
                      <Download className="size-3.5" strokeWidth={1.75} />
                    )}
                    <span>
                      {installing
                        ? '正在验证并安装…'
                        : summary.updateAvailable
                          ? `确认升级至 v${summary.latestVersion}`
                          : '确认安装到当前设备'}
                    </span>
                  </Button>
                </div>
              </>
            ) : !inspectLoading ? (
              <div className="flex items-center justify-end">
                <Button
                  type="button"
                  size="sm"
                  data-slot="market-rside-install-btn"
                  onClick={() => void handleRetryInspect()}
                >
                  <Download className="size-3.5" strokeWidth={1.75} />
                  <span>获取安装核验信息</span>
                </Button>
              </div>
            ) : null}
          </section>
        ) : null}

        {/* 白话运行方式与安全边界说明 */}
        <div className="rounded-lg border border-border/80 bg-secondary/40 p-3 text-[12px] text-muted-foreground">
          <div className="font-medium text-foreground">{tierMeta.label}</div>
          <p className="mt-0.5 leading-relaxed">{tierMeta.description}</p>
        </div>

        {/* 完整插件内含能力清单（Skills / Commands / MCP / Agents / Hooks） */}
        {renderBundleComponentsSection(catalogBundleComponents)}

        {/* 权限与能力清单 */}
        {detail.permissions.length > 0 || detail.mcpServers.length > 0 ? (
          <section className="space-y-2 rounded-lg border border-border/80 bg-background/50 p-3.5">
            <div className="text-[12px] font-semibold text-foreground">权限与接入能力</div>
            {detail.permissions.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {detail.permissions.map((perm) => (
                  <span
                    key={perm}
                    className="rounded-sm border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground"
                  >
                    {formatPermissionLabel(perm)}
                  </span>
                ))}
              </div>
            ) : null}
            {detail.mcpServers.length > 0 ? (
              <div className="space-y-1 pt-1 text-[11.5px] text-muted-foreground">
                <div className="font-medium text-foreground">内置 MCP 工具服务</div>
                {detail.mcpServers.map((srv) => (
                  <div key={srv.id} className="flex items-center gap-2 text-[11.5px]">
                    <Plug className="size-3 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
                    <span className="font-mono text-foreground">{srv.name || srv.id}</span>
                    <span className="text-muted-foreground/80">
                      · {formatMcpTransportLabel(srv.transport)}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </section>
        ) : null}

        {/* OVERVIEW.md 正文渲染 */}
        <section className="space-y-2 border-t border-border/75 pt-4">
          <div className="text-[12px] font-semibold text-foreground">扩展介绍</div>
          {detail.overviewMarkdown ? (
            <div className="select-text text-[13px] leading-relaxed">
              <VerdorMarkdown content={detail.overviewMarkdown} profile="file-reader" />
            </div>
          ) : (
            <p className="text-[12.5px] text-muted-foreground">该扩展未附带详细介绍文档。</p>
          )}
        </section>
      </div>
    );
  };

  // ------------------------------
  // 2. 已安装插件治理详情
  // ------------------------------
  const renderPluginDetail = () => {
    if (selection.kind !== 'plugin') return null;
    const plugin = plugins.find((p) => p.pluginId === selection.pluginId);
    if (!plugin) {
      return (
        <div className="py-10 text-center text-[12.5px] text-muted-foreground">
          未找到该插件，可能已被卸载。
        </div>
      );
    }

    const updateEntry = updates.find((u) => u.pluginId === plugin.pluginId);
    const untrusted = isUntrustedPlugin(plugin);
    const canUninstall = plugin.source !== 'builtin';
    const isMarketPlugin = Boolean(plugin.marketOrigin);
    const isImportedPlugin = Boolean(plugin.origin && plugin.origin.ecosystem !== 'unspecified');
    const isAgentBundle = isAgentBundlePlugin(plugin);

    const handleOpenBundleFile = (relPath: string, label: string) => {
      setActiveBundleRelPath(relPath);
      setActiveBundleLabel(label);
      void loadPluginBundleFile({
        pluginId: plugin.pluginId,
        workspaceRoot: plugin.workspaceRoot || workspaceRoot,
        relPath,
      });
    };

    // 行内只读预览插件包内单个资产文档（SKILL.md / commands/*.md / agents/*.md / hooks.json）
    if (activeBundleRelPath) {
      const fileKey = buildPluginBundleFileKey(plugin.pluginId, activeBundleRelPath);
      const fileDoc = bundleFileByKey[fileKey];
      const fileLoading = bundleFileLoadingKey === fileKey;
      const isMd = isMarkdownRelPath(fileDoc?.relPath || activeBundleRelPath);

      return (
        <div data-slot="market-rside-plugin-file" className="space-y-3 text-[12.5px]">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              data-slot="market-rside-plugin-file-back"
              onClick={() => {
                setActiveBundleRelPath('');
                setActiveBundleLabel('');
              }}
              className="inline-flex items-center gap-1 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" strokeWidth={1.75} />
              <span>返回插件详情</span>
            </button>
            <span className="truncate font-mono text-[11px] text-muted-foreground select-text">
              {fileDoc?.relPath || activeBundleRelPath}
            </span>
          </div>

          {activeBundleLabel ? (
            <div className="text-[13px] font-semibold text-foreground">{activeBundleLabel}</div>
          ) : null}

          {fileLoading && !fileDoc ? (
            <div className="flex items-center justify-center gap-2 py-12 text-[13px] text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-primary" strokeWidth={1.75} />
              <span>正在读取插件内文档…</span>
            </div>
          ) : bundleFileError && !fileDoc ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12px] text-destructive"
            >
              无法读取该文件：{presentError(bundleFileError).message}
            </div>
          ) : fileDoc?.content ? (
            <div className="space-y-2">
              {fileDoc.truncated ? (
                <div className="rounded-md border border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 px-3 py-1.5 text-[11.5px] text-foreground">
                  文档体积较大，已按安全上限截断展示。
                </div>
              ) : null}
              {isMd ? (
                <div className="select-text text-[13px] leading-relaxed">
                  <VerdorMarkdown content={fileDoc.content} profile="file-reader" />
                </div>
              ) : (
                <pre className="max-h-[65vh] overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-background/80 p-3 font-mono text-[11.5px] leading-relaxed text-foreground select-text">
                  {fileDoc.content}
                </pre>
              )}
            </div>
          ) : (
            <p className="text-[12.5px] text-muted-foreground">该文件暂无可预览内容。</p>
          )}
        </div>
      );
    }

    const readmeKey = plugin.readmeRelPath
      ? buildPluginBundleFileKey(plugin.pluginId, plugin.readmeRelPath)
      : '';
    const readmeDoc = readmeKey ? bundleFileByKey[readmeKey] : undefined;
    const readmeLoading = Boolean(readmeKey && bundleFileLoadingKey === readmeKey);

    const handleCheckOrUpdate = async () => {
      if (pluginActionBusy) return;
      if (isMarketPlugin && plugin.marketOrigin) {
        onSelect({
          kind: 'catalog',
          sourceId: plugin.marketOrigin.sourceId,
          listingId: plugin.marketOrigin.listingId,
        });
        return;
      }
      if (!isImportedPlugin) return;
      setPluginActionBusy(true);
      try {
        // BUG 0115：与 ExtensionsSection 统一安全策略——先 checkOnly 预审，严禁硬编码 approveExecution: true 绕过本机执行审批！
        const checkRes = await updateImportedPlugin({
          pluginId: plugin.pluginId,
          checkOnly: true,
          approveExecution: false,
        });
        if (!checkRes.updateAvailable) {
          pushToast(`「${plugin.displayName || plugin.pluginId}」已是最新版本`);
          return;
        }
        if (checkRes.inspection?.requiresExecutionApproval) {
          pushToast(
            `「${plugin.displayName || plugin.pluginId}」更新包含新的本机执行权限，请前往「设置 → 扩展」审阅后确认更新`,
            'warning',
          );
          return;
        }
        const res = await updateImportedPlugin({
          pluginId: plugin.pluginId,
          checkOnly: false,
          approveExecution: false,
        });
        if (res.updated) {
          pushToast(`已更新「${plugin.displayName || plugin.pluginId}」`);
        } else if (!res.updateAvailable) {
          pushToast(`「${plugin.displayName || plugin.pluginId}」已是最新版本`);
        }
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '检查更新失败', 'error');
      } finally {
        setPluginActionBusy(false);
      }
    };

    const handleUninstall = async () => {
      setDangerBusy(true);
      try {
        const res = await uninstallPlugin({ pluginId: plugin.pluginId, purgeData: false });
        if (res.removed) {
          pushToast(`已卸载「${plugin.displayName || plugin.pluginId}」`);
          onSelect(null);
        }
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '卸载失败', 'error');
      } finally {
        setDangerBusy(false);
        setConfirmDanger(false);
      }
    };

    const permissionSignature = `${plugin.pluginId}:${plugin.workspaceRoot}:${plugin.grantRevision}:${plugin.grantedPermissions.join('\0')}`;
    const selectedPermissions =
      permissionDraft && permissionDraft.signature === permissionSignature
        ? permissionDraft.permissions
        : plugin.grantedPermissions;
    const selectedPermissionSet = new Set(selectedPermissions);
    const grantedPermissionSet = new Set(plugin.grantedPermissions);
    const permissionsDirty =
      !untrusted &&
      plugin.permissions.some((perm) => selectedPermissionSet.has(perm) !== grantedPermissionSet.has(perm));

    const handleToggleEnabled = async () => {
      if (togglingPluginEnabled || pluginActionBusy) return;
      const nextEnabled = !plugin.enabled;
      setTogglingPluginEnabled(true);
      try {
        await setPluginTrust({
          pluginId: plugin.pluginId,
          workspaceRoot: plugin.workspaceRoot,
          manifestHash: plugin.manifestHash,
          trusted: true,
          enabled: nextEnabled,
          grantedPermissions: [...plugin.grantedPermissions],
        });
        pushToast(
          nextEnabled
            ? `已启用「${plugin.displayName || plugin.pluginId}」`
            : `已停用「${plugin.displayName || plugin.pluginId}」`,
        );
      } catch (err) {
        pushToast(presentError(err, '切换扩展状态失败').message, 'error');
      } finally {
        setTogglingPluginEnabled(false);
      }
    };

    const handleTogglePermission = (perm: string) => {
      const nextSet = new Set(selectedPermissions);
      if (nextSet.has(perm)) {
        nextSet.delete(perm);
      } else {
        nextSet.add(perm);
      }
      setPermissionDraft({
        signature: permissionSignature,
        permissions: plugin.permissions.filter((p) => nextSet.has(p)),
      });
    };

    const handleSavePermissions = async () => {
      if (savingPluginPermissions || !permissionsDirty) return;
      const nextGranted = plugin.permissions.filter((p) => selectedPermissionSet.has(p));
      setSavingPluginPermissions(true);
      try {
        await setPluginTrust({
          pluginId: plugin.pluginId,
          workspaceRoot: plugin.workspaceRoot,
          manifestHash: plugin.manifestHash,
          trusted: true,
          enabled: plugin.enabled,
          grantedPermissions: nextGranted,
        });
        setPermissionDraft(null);
        pushToast(`已保存「${plugin.displayName || plugin.pluginId}」的权限设置`);
      } catch (err) {
        pushToast(presentError(err, '保存权限设置失败').message, 'error');
      } finally {
        setSavingPluginPermissions(false);
      }
    };

    const hasBottomActions =
      isMarketPlugin || isImportedPlugin || (canUninstall && !confirmDanger);

    return (
      <div data-slot="market-rside-plugin" className="space-y-4 text-[12.5px]">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {isAgentBundle ? (
              <span className="inline-flex items-center gap-1 rounded-sm border border-[var(--verdor-lapis)]/35 bg-[var(--verdor-lapis)]/10 px-2 py-0.5 text-[11px] font-medium text-[var(--verdor-lapis)]">
                <Boxes className="size-3" strokeWidth={1.75} />
                <span>{formatEcosystemDisplayName(plugin.origin?.ecosystem || 'claude_code')} 插件</span>
              </span>
            ) : (
              <span className="rounded-sm bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">
                {formatRuntimeKindLabel(plugin.runtimeKind)}
              </span>
            )}
            {plugin.version ? (
              <span className="font-mono text-[11px] text-muted-foreground">v{plugin.version}</span>
            ) : null}
            <span
              className={cn(
                'rounded-sm border px-2 py-0.5 text-[11px] font-medium',
                untrusted
                  ? 'border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 text-[var(--verdor-amber)]'
                  : plugin.enabled
                    ? 'border-primary/30 bg-primary/10 text-primary'
                    : 'border-border bg-secondary text-muted-foreground',
              )}
            >
              {untrusted ? '待确认信任' : plugin.enabled ? '已启用' : '已停用'}
            </span>
            {!untrusted ? (
              <Button
                type="button"
                variant={plugin.enabled ? 'outline' : 'default'}
                size="sm"
                disabled={togglingPluginEnabled || pluginActionBusy}
                data-slot="market-plugin-toggle-enabled"
                data-enabled={plugin.enabled ? 'true' : 'false'}
                aria-pressed={plugin.enabled}
                onClick={() => void handleToggleEnabled()}
                className="ml-auto h-7 px-2.5 text-[11.5px]"
              >
                {togglingPluginEnabled ? (
                  <Loader2 className="size-3 animate-spin" strokeWidth={1.75} />
                ) : null}
                <span>{plugin.enabled ? '停用扩展' : '启用扩展'}</span>
              </Button>
            ) : null}
          </div>

          {plugin.description ? (
            <p className="leading-relaxed text-foreground/90 select-text">{plugin.description}</p>
          ) : null}
        </div>

        {untrusted ? <PluginTrustCard plugin={plugin} /> : null}

        {plugin.marketOrigin ? (
          <div className="space-y-1 rounded-lg border border-border/80 bg-secondary/35 p-3 text-[12px]">
            <div className="font-medium text-foreground">市场安装来源</div>
            <div className="text-muted-foreground">
              来源：{plugin.origin?.marketplaceName || plugin.marketOrigin.sourceId} · 条目：{plugin.marketOrigin.listingId}
            </div>
            {plugin.marketOrigin.installedVersion ? (
              <div className="font-mono text-[11.5px] text-muted-foreground">
                已安装版本：v{plugin.marketOrigin.installedVersion}
              </div>
            ) : null}
          </div>
        ) : plugin.origin && plugin.origin.ecosystem !== 'unspecified' ? (
          <div className="space-y-1 rounded-lg border border-border/80 bg-secondary/35 p-3 text-[12px]">
            <div className="font-medium text-foreground">整包导入来源</div>
            <div className="text-muted-foreground">
              生态：{formatEcosystemDisplayName(plugin.origin.ecosystem)}
              {plugin.origin.marketplaceName ? ` · 市场：${plugin.origin.marketplaceName}` : ''}
            </div>
            {plugin.origin.sourceLocation ? (
              <div className="truncate font-mono text-[11px] text-muted-foreground select-text">
                {plugin.origin.sourceLocation}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* 完整插件内含能力清单（点击任一资产可在当前抽屉内只读浏览原文） */}
        {renderBundleComponentsSection(plugin.bundleComponents, {
          onOpenFile: handleOpenBundleFile,
        })}

        {updateEntry?.yanked ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/35 bg-destructive/8 p-3 text-[12px] text-destructive"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
            <div>
              <div className="font-medium">安全撤回提醒</div>
              <div>{updateEntry.advisoryReason || '该版本已被市场源撤回，建议立即升级或卸载。'}</div>
            </div>
          </div>
        ) : null}

        {/* 通用隔离凭据配置区（当插件声明了 secret:<key> 权限时自动呈现，Write-Only 不回显明文） */}
        <PluginSecretsSection
          key={`${plugin.pluginId}:${plugin.workspaceRoot}`}
          plugin={plugin}
          workspaceRoot={workspaceRoot}
        />

        {plugin.permissions.length > 0 ? (
          untrusted ? (
            <div className="space-y-1.5 rounded-lg border border-border/80 bg-background/50 p-3">
              <div className="text-[12px] font-medium text-foreground">已声明权限</div>
              <div className="flex flex-wrap gap-1.5">
                {plugin.permissions.map((perm) => (
                  <span
                    key={perm}
                    className="rounded-sm border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground"
                  >
                    {formatPermissionLabel(perm)}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <section
              data-slot="market-plugin-permissions"
              className="space-y-2.5 rounded-lg border border-border/80 bg-background/50 p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-[12px] font-medium text-foreground">已声明权限</div>
                <Button
                  type="button"
                  size="sm"
                  variant={permissionsDirty ? 'default' : 'outline'}
                  disabled={!permissionsDirty || savingPluginPermissions}
                  data-slot="market-plugin-permissions-save"
                  onClick={() => void handleSavePermissions()}
                  className="h-7 px-2.5 text-[11.5px]"
                >
                  {savingPluginPermissions ? (
                    <Loader2 className="size-3 animate-spin" strokeWidth={1.75} />
                  ) : null}
                  <span>保存权限</span>
                </Button>
              </div>
              <div className="space-y-1.5">
                {plugin.permissions.map((perm) => {
                  const checked = selectedPermissionSet.has(perm);
                  const risk = classifyPluginPermissionRisk(perm);
                  const riskText =
                    risk === 'high_risk'
                      ? '需逐次确认'
                      : risk === 'sensitive'
                        ? '敏感权限'
                        : '基础权限';
                  return (
                    <label
                      key={perm}
                      data-slot="market-plugin-permission-item"
                      data-permission={perm}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-border/80 bg-card/80 px-2.5 py-1.5 text-[11.5px]"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          data-slot="market-plugin-permission-checkbox"
                          data-permission={perm}
                          checked={checked}
                          disabled={savingPluginPermissions}
                          onChange={() => handleTogglePermission(perm)}
                          className="size-3.5 shrink-0 accent-primary"
                        />
                        <span className="break-words text-foreground">
                          {formatPermissionLabel(perm)}
                        </span>
                      </span>
                      <span
                        className={cn(
                          'shrink-0 rounded-sm px-1.5 py-0.5 text-[10px] font-medium',
                          risk === 'high_risk'
                            ? 'bg-destructive/15 text-destructive'
                            : risk === 'sensitive'
                              ? 'bg-[var(--verdor-amber)]/15 text-[var(--verdor-amber)]'
                              : 'bg-muted text-muted-foreground',
                        )}
                      >
                        {riskText}
                      </span>
                    </label>
                  );
                })}
              </div>
            </section>
          )
        ) : null}

        {plugin.lastError ? (
          <details className="rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12px]">
            <summary className="cursor-pointer font-medium text-destructive select-none">
              运行异常详情
            </summary>
            <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px] text-foreground select-text">
              {presentError(plugin.lastError).message}
            </pre>
          </details>
        ) : null}

        {hasBottomActions ? (
          <div
            data-slot="market-plugin-bottom-actions"
            className="flex flex-wrap items-center gap-2 border-t border-border pt-3"
          >
            {isMarketPlugin || isImportedPlugin ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pluginActionBusy}
                onClick={() => void handleCheckOrUpdate()}
              >
                <ArrowUpCircle className="size-3.5" strokeWidth={1.75} />
                <span>
                  {updateEntry?.updateAvailable
                    ? `更新至 v${updateEntry.latestVersion}`
                    : isMarketPlugin
                      ? '查看市场页 / 更新'
                      : '检查更新'}
                </span>
              </Button>
            ) : null}

            {canUninstall && !confirmDanger ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-slot="market-plugin-uninstall-trigger"
                onClick={() => setConfirmDanger(true)}
                className="text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="size-3.5" strokeWidth={1.75} />
                <span>卸载扩展</span>
              </Button>
            ) : null}
          </div>
        ) : null}

        {/* 行内二次确认卸载 */}
        {confirmDanger ? (
          <div
            data-slot="market-plugin-uninstall-confirm"
            className="space-y-2.5 rounded-lg border border-destructive/35 bg-destructive/8 p-3"
          >
            <div className="font-medium text-destructive">
              确认卸载「{plugin.displayName || plugin.pluginId}」？
            </div>
            <p className="text-[12px] text-muted-foreground">
              卸载后将立即停用其提供的工具、技能与界面扩展，可随时从市场重新安装。
            </p>
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setConfirmDanger(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={dangerBusy}
                data-slot="market-plugin-uninstall-confirm-btn"
                onClick={() => void handleUninstall()}
              >
                {dangerBusy ? <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} /> : null}
                <span>确认卸载</span>
              </Button>
            </div>
          </div>
        ) : null}

        {/* 插件随包附带的说明文档 */}
        {plugin.readmeRelPath ? (
          <section
            data-slot="market-rside-plugin-readme"
            className="space-y-2 border-t border-border/75 pt-4"
          >
            <div className="text-[12px] font-semibold text-foreground">插件说明</div>
            {readmeLoading && !readmeDoc ? (
              <div className="flex items-center gap-2 py-4 text-[12px] text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin text-primary" strokeWidth={1.75} />
                <span>正在读取说明文档…</span>
              </div>
            ) : readmeDoc?.content ? (
              <div className="select-text text-[13px] leading-relaxed">
                <VerdorMarkdown content={readmeDoc.content} profile="file-reader" />
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
    );
  };

  // ------------------------------
  // 3. MCP 详情 / 新增 / 编辑
  // ------------------------------
  const renderMcpDetail = () => {
    if (selection.kind === 'mcp_create') {
      return (
        <MarketMcpForm
          onSubmit={async (input) => {
            const saved = await upsertMcpServer(input);
            pushToast(`已添加 MCP 服务「${saved.name}」`);
            onSelect({ kind: 'mcp', name: saved.name });
          }}
          onCancel={onClose}
        />
      );
    }

    if (selection.kind === 'mcp_edit') {
      const existing = mcpServers.find((s) => s.name === selection.name);
      return (
        <MarketMcpForm
          existing={existing}
          onSubmit={async (input) => {
            const saved = await upsertMcpServer(input);
            pushToast(`已更新 MCP 服务「${saved.name}」`);
            onSelect({ kind: 'mcp', name: saved.name });
          }}
          onCancel={() => onSelect({ kind: 'mcp', name: selection.name })}
        />
      );
    }

    if (selection.kind !== 'mcp') return null;
    const server = mcpServers.find((s) => s.name === selection.name);
    if (!server) {
      return (
        <div className="py-10 text-center text-[12.5px] text-muted-foreground">
          未找到该 MCP 服务，可能已被移除。
        </div>
      );
    }

    const statusMeta = getMcpStatusMeta(server);
    const isPluginManaged = server.originKind === 'plugin';
    const isReconnecting = reconnectingMcpName === server.name;

    const handleDeleteMcp = async () => {
      setDangerBusy(true);
      try {
        await deleteMcpServer(server.name);
        pushToast(`已移除 MCP 服务「${server.name}」`);
        onSelect(null);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '删除失败', 'error');
      } finally {
        setDangerBusy(false);
        setConfirmDanger(false);
      }
    };

    return (
      <div data-slot="market-rside-mcp" className="space-y-4 text-[12.5px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-sm border border-border bg-secondary px-2 py-0.5 text-[11.5px]">
            <span className={cn('size-2 rounded-full', statusMeta.dotClass)} />
            <span className={statusMeta.textClass}>{statusMeta.label}</span>
          </span>
          <span className="rounded-sm bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">
            {formatMcpTransportLabel(server.transport)}
          </span>
          {isPluginManaged ? (
            <span className="rounded-sm border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
              由插件 {server.sourcePluginId || '扩展'} 注入
            </span>
          ) : (
            <span className="rounded-sm border border-[var(--verdor-lapis)]/30 bg-[var(--verdor-lapis)]/10 px-2 py-0.5 text-[11px] text-[var(--verdor-lapis)]">
              手动配置
            </span>
          )}
        </div>

        {/* 伴生插件直达卡片 */}
        {isPluginManaged && server.sourcePluginId ? (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2.5 text-[12px]">
            <span className="text-muted-foreground">
              此服务由已安装插件 <span className="font-medium text-foreground">{server.sourcePluginId}</span> 托管启停
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="market-mcp-goto-plugin"
              onClick={() => onSelect({ kind: 'plugin', pluginId: server.sourcePluginId })}
            >
              <span>查看所属插件</span>
              <ArrowRight className="size-3.5" strokeWidth={1.75} />
            </Button>
          </div>
        ) : null}

        {/* 运行态摘要（零密钥明文） */}
        <div className="space-y-1.5 rounded-lg border border-border/80 bg-secondary/35 p-3 text-[12px]">
          <div className="text-[12px] text-foreground">
            连接方式：{formatMcpTransportLabel(server.transport)}
          </div>
          {server.target ? (
            <div className="break-all font-mono text-[11.5px] text-muted-foreground select-text">
              目标：{server.target}
            </div>
          ) : null}
          <div className="text-[11.5px] text-muted-foreground">
            已发现工具：{server.toolCount} 项
          </div>
        </div>

        {server.lastError ? (
          <details
            open
            className="rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12px]"
          >
            <summary className="cursor-pointer font-medium text-destructive select-none">
              最近一次连接异常
            </summary>
            <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px] text-foreground select-text">
              {presentError(server.lastError).message}
            </pre>
          </details>
        ) : null}

        {/* 操作按钮 */}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isReconnecting || !server.enabled}
            onClick={() =>
              void reconnectMcpServer(server.name)
                .then(() => pushToast(`已重新探测 MCP 服务「${server.name}」`))
                .catch((err) => pushToast(err instanceof Error ? err.message : '重连失败', 'error'))
            }
          >
            <RefreshCw
              className={cn('size-3.5', isReconnecting && 'animate-spin')}
              strokeWidth={1.75}
            />
            <span>{isReconnecting ? '重连中…' : '重新连接'}</span>
          </Button>

          {!isPluginManaged ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onSelect({ kind: 'mcp_edit', name: server.name })}
              >
                <Pencil className="size-3.5" strokeWidth={1.75} />
                <span>编辑配置</span>
              </Button>
              {!confirmDanger ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmDanger(true)}
                  className="text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 className="size-3.5" strokeWidth={1.75} />
                  <span>删除</span>
                </Button>
              ) : null}
            </>
          ) : null}
        </div>

        {confirmDanger ? (
          <div className="space-y-2.5 rounded-lg border border-destructive/35 bg-destructive/8 p-3">
            <div className="font-medium text-destructive">确认删除 MCP 服务「{server.name}」？</div>
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setConfirmDanger(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={dangerBusy}
                onClick={() => void handleDeleteMcp()}
              >
                确认删除
              </Button>
            </div>
          </div>
        ) : null}

        {/* 工具清单 */}
        <section className="space-y-2 border-t border-border/75 pt-4">
          <div className="flex items-center justify-between text-[12px] font-semibold text-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Wrench className="size-3.5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
              <span>已提供工具</span>
            </span>
            <span className="tabular font-mono text-[11px] font-normal text-muted-foreground">
              {server.tools.length} 项
            </span>
          </div>

          {server.tools.length === 0 ? (
            <p className="text-[12px] text-muted-foreground">
              {server.enabled
                ? '暂未发现工具列表，可点击上方「重新连接」主动探测。'
                : '该服务当前处于停用状态。'}
            </p>
          ) : (
            <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-background/50">
              {server.tools.map((tool) => (
                <div key={tool.name} className="space-y-0.5 px-3 py-2.5">
                  <div className="font-mono text-[12px] font-medium text-foreground select-text">
                    {tool.name}
                  </div>
                  {tool.description ? (
                    <p className="text-[11.5px] leading-relaxed text-muted-foreground select-text">
                      {tool.description}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  };

  // ------------------------------
  // 4. 技能 SKILL.md 只读预览
  // ------------------------------
  const renderSkillDetail = () => {
    if (selection.kind !== 'skill') return null;
    const key = buildSkillPreviewKey(selection.scope, selection.name);
    const preview = skillContentByKey[key];
    const isLoading = skillContentLoadingKey === key;

    const handleSelectReference = async (refPath: string) => {
      setSelectedSkillRefPath(refPath);
      if (!refPath) {
        setActiveSkillRefContent(null);
        return;
      }
      const res = await loadSkillContent({
        workspaceRoot,
        name: selection.name,
        scope: selection.scope,
        resourcePath: refPath,
      });
      setActiveSkillRefContent(res?.content ?? null);
    };

    const shownMarkdown = selectedSkillRefPath
      ? (activeSkillRefContent ?? '')
      : (preview?.content ?? '');

    return (
      <div data-slot="market-rside-skill" className="space-y-4 text-[12.5px]">
        <div className="space-y-1.5 rounded-lg border border-border/80 bg-secondary/35 p-3 text-[12px]">
          <div className="flex flex-wrap items-center gap-2">
            {preview?.sourcePluginId ? (
              <button
                type="button"
                onClick={() => onSelect({ kind: 'plugin', pluginId: preview.sourcePluginId })}
                className="rounded-sm border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary tx-fast cursor-pointer hover:bg-primary/15"
              >
                来自插件：{preview.sourcePluginId}
              </button>
            ) : null}
            {preview?.sourceMarketId ? (
              <span className="rounded-sm bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">
                市场：{preview.sourceMarketId}
              </span>
            ) : null}
          </div>
          {selection.path || preview?.path ? (
            <div className="truncate font-mono text-[11px] text-muted-foreground select-text">
              {preview?.path || selection.path}
            </div>
          ) : null}
        </div>

        {/* 参考资料文件切换胶囊 */}
        {preview && preview.references.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleSelectReference('')}
              className={cn(
                'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11.5px] tx-fast cursor-pointer',
                !selectedSkillRefPath
                  ? 'border-primary/45 bg-primary/10 font-medium text-primary'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground',
              )}
            >
              <FileText className="size-3" strokeWidth={1.75} />
              <span>SKILL.md</span>
            </button>
            {preview.references.map((refPath) => (
              <button
                key={refPath}
                type="button"
                onClick={() => void handleSelectReference(refPath)}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-[11px] tx-fast cursor-pointer',
                  selectedSkillRefPath === refPath
                    ? 'border-primary/45 bg-primary/10 font-medium text-primary'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                <span>{refPath}</span>
              </button>
            ))}
          </div>
        ) : null}

        {isLoading && !shownMarkdown ? (
          <div className="flex items-center justify-center gap-2 py-12 text-[13px] text-muted-foreground">
            <Loader2 className="size-4 animate-spin text-primary" strokeWidth={1.75} />
            <span>正在读取技能说明…</span>
          </div>
        ) : skillContentError && !shownMarkdown ? (
          <div
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12px] text-destructive"
          >
            无法读取技能内容：{presentError(skillContentError).message}
          </div>
        ) : shownMarkdown ? (
          <div className="space-y-2">
            {preview?.truncated ? (
              <div className="rounded-md border border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 px-3 py-1.5 text-[11.5px] text-foreground">
                文档体积较大，已按安全上限截断展示。
              </div>
            ) : null}
            <div className="select-text text-[13px] leading-relaxed">
              <VerdorMarkdown content={shownMarkdown} profile="file-reader" />
            </div>
          </div>
        ) : (
          <p className="text-[12.5px] text-muted-foreground">该技能暂无可预览正文。</p>
        )}
      </div>
    );
  };

  // ------------------------------
  // 5. 市场源列表 / 详情 / 新增（按能力体系分管）
  // ------------------------------
  const renderSourceDetail = () => {
    if (selection.kind === 'sources') {
      return (
        <div data-slot="market-rside-sources">
          <MarketSourcesView
            selection={selection}
            onSelect={(next) => onSelect(next)}
          />
        </div>
      );
    }

    if (selection.kind === 'source_create') {
      return (
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => onSelect({ kind: 'sources' })}
            className="inline-flex items-center gap-1 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" strokeWidth={1.75} />
            <span>返回市场源列表</span>
          </button>
          <MarketSourceForm
            onSubmit={async (input) => {
              const saved = await upsertSource(input);
              pushToast(`已添加市场源「${saved.name}」`);
              onSelect({ kind: 'source', sourceId: saved.id });
            }}
            onCancel={() => onSelect({ kind: 'sources' })}
          />
        </div>
      );
    }

    if (selection.kind !== 'source') return null;
    const source = sources.find((s) => s.id === selection.sourceId);
    if (!source) {
      return (
        <div className="py-10 text-center text-[12.5px] text-muted-foreground">
          未找到该市场源。
        </div>
      );
    }
    const scopeMeta = getMarketScopeMeta(source.scope);

    const handleRemove = async () => {
      setDangerBusy(true);
      try {
        await removeSource(source.id);
        pushToast(`已移除市场源「${source.name}」`);
        onSelect({ kind: 'sources' });
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '移除市场源失败', 'error');
      } finally {
        setDangerBusy(false);
        setConfirmDanger(false);
      }
    };

    return (
      <div data-slot="market-rside-source" className="space-y-4 text-[12.5px]">
        <button
          type="button"
          onClick={() => onSelect({ kind: 'sources' })}
          className="inline-flex items-center gap-1 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" strokeWidth={1.75} />
          <span>返回市场源列表</span>
        </button>

        <div className="space-y-1.5 rounded-lg border border-border/80 bg-secondary/35 p-3 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={cn(
                  'inline-flex items-center rounded-sm border px-1.5 py-0.5 text-[10.5px] font-medium',
                  scopeMeta.badgeClass,
                )}
              >
                {scopeMeta.label}
              </span>
              {source.autoDiscovered ? (
                <span className="rounded-sm border border-[var(--verdor-lapis)]/30 bg-[var(--verdor-lapis)]/10 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--verdor-lapis)]">
                  本机已发现
                </span>
              ) : null}
              {isAgentMarketSource(source) ? (
                <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                  {formatEcosystemDisplayName(source.ecosystem)} · {formatMarketSourceKindLabel(source.kind)}
                </span>
              ) : (
                <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                  {formatMarketSourceKindLabel(source.kind)}
                </span>
              )}
            </div>
            <span className="tabular text-muted-foreground">{source.itemCount} 个插件</span>
          </div>
          <div className="text-muted-foreground">
            上次同步：{formatSyncTimestamp(source.lastSyncedUnixMs)}
          </div>
          {source.lastError ? (
            <div className="text-destructive">{presentError(source.lastError).message}</div>
          ) : null}
        </div>

        <MarketSourceForm
          existing={source}
          onSubmit={async (input) => {
            const saved = await upsertSource(input);
            pushToast(`已保存市场源「${saved.name}」`);
          }}
          onCancel={() => void loadSources(true)}
        />

        {source.autoDiscovered ? (
          <p className="border-t border-border pt-3 text-[11.5px] text-muted-foreground">
            此市场源自动发现自本机已配置的 Claude / Codex 插件目录；如需暂时隐藏，可直接关闭上方的启用开关。
          </p>
        ) : !source.builtin ? (
          <div className="border-t border-border pt-3">
            {!confirmDanger ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setConfirmDanger(true)}
                className="text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="size-3.5" strokeWidth={1.75} />
                <span>移除此市场源</span>
              </Button>
            ) : (
              <div className="space-y-2.5 rounded-lg border border-destructive/35 bg-destructive/8 p-3">
                <div className="font-medium text-destructive">
                  确认移除市场源「{source.name}」？
                </div>
                <p className="text-[12px] text-muted-foreground">
                  已从该源安装的本地插件不会被删除，仅不再从此源同步新扩展和更新。
                </p>
                <div className="flex items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setConfirmDanger(false)}
                  >
                    取消
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={dangerBusy}
                    onClick={() => void handleRemove()}
                  >
                    确认移除
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>
    );
  };

  const hasCustomWindowControls = showWindowControls && shouldRenderCustomWindowControls();

  return (
    <div
      data-slot="market-rside"
      data-wide-read={wideRead ? 'true' : 'false'}
      className="flex h-full min-h-0 flex-col overflow-hidden bg-card text-foreground select-none"
    >
      {/* 详情卡顶部固定栏 */}
      <header
        style={
          hasCustomWindowControls
            ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
            : undefined
        }
        className={cn(
          'flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border/80 px-4',
          hasCustomWindowControls && 'verdor-drag-region pr-2.5',
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          {isMobile ? (
            <button
              type="button"
              data-slot="market-rside-mobile-back"
              onClick={onClose}
              className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[12.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <ArrowLeft className="size-4" strokeWidth={1.75} />
              <span>返回</span>
            </button>
          ) : (
            <span aria-hidden="true" className="shrink-0">
              {headerMeta.icon}
            </span>
          )}
          <div className="min-w-0">
            <h2 className="truncate text-[13.5px] font-semibold text-foreground">
              {headerMeta.title}
            </h2>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {!isMobile ? (
            <button
              type="button"
              data-slot="market-rside-wide-toggle"
              onClick={onToggleWideRead}
              aria-label={wideRead ? '退出宽屏阅读' : '展开宽屏阅读'}
              title={wideRead ? '退出宽屏阅读' : '展开宽屏阅读'}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              {wideRead ? (
                <Minimize2 className="size-3.5" strokeWidth={1.75} />
              ) : (
                <Maximize2 className="size-3.5" strokeWidth={1.75} />
              )}
            </button>
          ) : null}

          <button
            type="button"
            data-slot="market-rside-close"
            onClick={onClose}
            aria-label="关闭详情面板"
            title="关闭详情面板 (Esc)"
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <X className="size-4" strokeWidth={1.75} />
          </button>
          {hasCustomWindowControls ? <WindowControls size="card" withDivider /> : null}
        </div>
      </header>

      {/* 独立滚动正文：首帧让出抽屉展开与顶栏响应，下一帧再异步挂载 Markdown/向导/工具列表 */}
      <div
        data-market-rside-ready={bodyReady ? 'true' : 'false'}
        className="contain-panel min-h-0 flex-1 overflow-y-auto px-5 py-4"
      >
        {!bodyReady ? (
          <SheetContentLoading variant="document" label="正在准备详情内容…" className="px-0 py-10" />
        ) : (
          <>
            {selection.kind === 'catalog' ? renderCatalogDetail() : null}
            {selection.kind === 'plugin' ? renderPluginDetail() : null}
            {selection.kind === 'mcp' ||
            selection.kind === 'mcp_create' ||
            selection.kind === 'mcp_edit'
              ? renderMcpDetail()
              : null}
            {selection.kind === 'skill' ? renderSkillDetail() : null}
            {selection.kind === 'sources' ||
            selection.kind === 'source' ||
            selection.kind === 'source_create'
              ? renderSourceDetail()
              : null}
            {selection.kind === 'add' ? (
              <MarketAddWizard
                initialTrack={selection.track}
                initialPluginSubTab={selection.pluginSubTab}
                initialAgentSubTab={selection.agentSubTab}
                workspaceRoot={workspaceRoot}
                onSelect={onSelect}
                onClose={onClose}
              />
            ) : null}
          </>
        )}
      </div>
    </div>
  );
};
MarketRSide.displayName = 'MarketRSide';
