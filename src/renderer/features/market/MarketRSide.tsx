/**
 * `[Renderer]` 市场右侧全高浮动详情与向导抽屉（`Market RSide`，对应 `design/0037`、`design/0087`、`design/0088`）。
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
  AppWindow,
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
  type SetExternalCapabilityDecisionInput,
} from '@shared/types/index';
import { VerdorMarkdown } from '@/components/markdown';
import { Button } from '@/components/ui/button';
import { PluginIframeHost, PluginTrustCard } from '@/features/plugins';
import { SettingsSwitch } from '@/features/settings/components/SettingRow';
import { useAppTranslation } from '@/i18n/useAppTranslation';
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
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { isPluginAutoPopupSuppressed } from '@/stores/plugin/windowActions';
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
  formatShadowedEcosystemsLabel,
  formatSizeBytes,
  formatSupportModeLabel,
  formatSyncTimestamp,
  getMarketScopeMeta,
  getMcpStatusMeta,
  getTrustTierMeta,
  getVerificationBadgeMeta,
  isAgentBundlePlugin,
  isAgentMarketSource,
  isExternalCapabilityEnabled,
  isExternalNeedsApproval,
  isUnimplementedRpcError,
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

/** {@link MarketRSide} 组件输入属性。 */
export interface MarketRSideProps {
  /** 当前右侧抽屉或主区展示的选中实体上下文。 */
  readonly selection: MarketSelection;
  /** 当前会话工作区根路径（用于工作区级插件/技能预览与安装）。 */
  readonly workspaceRoot: string;
  /** 是否处于加宽阅读模式。 */
  readonly wideRead: boolean;
  /** 是否处于窄屏移动端模式。 */
  readonly isMobile: boolean;
  /** 呈现模式：`'center'` 为全宽中间主区详情与设置页，`'drawer'` 保留给旧抽屉单测兼容。 */
  readonly layoutMode?: 'drawer' | 'center';
  /** 是否在顶栏右侧渲染自定义窗口控制按钮（Windows / Linux）。 */
  readonly showWindowControls?: boolean;
  /** 切换宽屏阅读态的回调。 */
  readonly onToggleWideRead: () => void;
  /** 关闭详情抽屉并返回列表的回调。 */
  readonly onClose: () => void;
  /** 切换至另一个详情实体或清空选中态的回调。 */
  readonly onSelect: (next: MarketSelection | null) => void;
}

/**
 * `[Renderer]` 市场与扩展详情、插件内嵌设置面板与导入向导主视图。
 */
export const MarketRSide: React.FC<MarketRSideProps> = ({
  selection,
  workspaceRoot,
  wideRead,
  isMobile,
  layoutMode = 'drawer',
  showWindowControls = false,
  onToggleWideRead,
  onClose,
  onSelect,
}) => {
  const { t } = useAppTranslation('market');
  const pushToast = useUiStore((s) => s.pushToast);

  const targetNodeId = useMarketStore((s) => s.targetNodeId);
  const plugins = usePluginStore((s) =>
    targetNodeId && s.byNode[targetNodeId] ? s.byNode[targetNodeId].plugins : s.plugins,
  );
  const pluginsEnabled = usePluginStore((s) =>
    targetNodeId && s.byNode[targetNodeId]
      ? s.byNode[targetNodeId].pluginsEnabled
      : s.pluginsEnabled,
  );
  const openPluginWindows = usePluginStore((s) => s.openPluginWindows);
  const suppressedAutoPopupPlugins = usePluginStore((s) => s.suppressedAutoPopupPlugins);
  const openPluginWindow = usePluginStore((s) => s.openPluginWindow);
  const closePluginWindow = usePluginStore((s) => s.closePluginWindow);
  const setPluginAutoPopupSuppressed = usePluginStore((s) => s.setPluginAutoPopupSuppressed);
  const targetDeviceDaemonId = useConnectionStore((s) => {
    const key = targetNodeId || s.focusedNodeId || s.activeNodeId || '';
    const devDaemon = key ? s.devicesById[key]?.daemonId : undefined;
    if (devDaemon) return devDaemon;
    const allowHandshake =
      s.devices.length === 0 || !key || key === s.focusedNodeId || key === s.activeNodeId;
    return (allowHandshake ? s.connection.handshake?.daemonId : undefined) || key || 'local';
  });
  const setTargetPluginTrust = useMarketStore((s) => s.setTargetPluginTrust);
  const setTargetExternalCapabilityDecision = useMarketStore(
    (s) => s.setTargetExternalCapabilityDecision,
  );
  const updateTargetImportedPlugin = useMarketStore((s) => s.updateTargetImportedPlugin);
  const uninstallTargetPlugin = useMarketStore((s) => s.uninstallTargetPlugin);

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
  const skills = useMarketStore((s) => s.skills);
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
  const loadMcpServers = useMarketStore((s) => s.loadMcpServers);
  const loadSkills = useMarketStore((s) => s.loadSkills);
  const upsertSource = useMarketStore((s) => s.upsertSource);
  const removeSource = useMarketStore((s) => s.removeSource);

  // 内联安装预审、凭据输入、包内文档预览与危险操作二次确认局部态
  const [envInputs, setEnvInputs] = React.useState<Record<string, string>>({});
  const [approveExec, setApproveExec] = React.useState(false);
  const [installError, setInstallError] = React.useState<Error | string | null>(null);
  const [confirmDanger, setConfirmDanger] = React.useState(false);
  const [dangerBusy, setDangerBusy] = React.useState(false);
  const [pluginActionBusy, setPluginActionBusy] = React.useState(false);
  const [togglingPluginEnabled, setTogglingPluginEnabled] = React.useState(false);
  const [resettingDefault, setResettingDefault] = React.useState(false);
  const [externalDecisionBusy, setExternalDecisionBusy] = React.useState(false);
  const [savingPluginPermissions, setSavingPluginPermissions] = React.useState(false);

  const handleExternalCapabilityDecision = React.useCallback(
    async (
      req: SetExternalCapabilityDecisionInput,
      displayName: string,
      action: 'approve' | 'disable' | 'enable',
    ) => {
      if (!pluginsEnabled || externalDecisionBusy) return;
      setExternalDecisionBusy(true);
      try {
        await setTargetExternalCapabilityDecision(req, workspaceRoot);
        if (action === 'approve') {
          pushToast(t('market.installed.toastExternalApproved', { name: displayName }));
        } else if (action === 'disable') {
          pushToast(t('market.installed.toastExternalDisabled', { name: displayName }));
        } else {
          pushToast(t('market.installed.toastExternalEnabled', { name: displayName }));
        }
      } catch (err) {
        pushToast(
          presentError(err, t('market.installed.toastExternalDecisionFailed')).message,
          'error',
        );
      } finally {
        setExternalDecisionBusy(false);
      }
    },
    [
      externalDecisionBusy,
      pluginsEnabled,
      pushToast,
      setTargetExternalCapabilityDecision,
      t,
      workspaceRoot,
    ],
  );
  const [permissionDraft, setPermissionDraft] = React.useState<{
    readonly signature: string;
    readonly permissions: readonly string[];
  } | null>(null);
  const [selectedSkillRefPath, setSelectedSkillRefPath] = React.useState<string>('');
  const [activeSkillRefContent, setActiveSkillRefContent] = React.useState<string | null>(null);
  const [activeBundleRelPath, setActiveBundleRelPath] = React.useState<string>('');
  const [activeBundleLabel, setActiveBundleLabel] = React.useState<string>('');
  const [inlinePanelHeight, setInlinePanelHeight] = React.useState<number>(520);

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
    setInlinePanelHeight(520);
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
          subtitle: t('market.rside.subtitle.catalog'),
          icon: <Package className="size-4 text-emphasis" strokeWidth={1.75} />,
        };
      }
      case 'plugin': {
        const plugin = plugins.find((p) => p.pluginId === selection.pluginId);
        return {
          title: plugin?.displayName || selection.pluginId,
          subtitle: t('market.rside.subtitle.plugin'),
          icon: <Package className="size-4 text-emphasis" strokeWidth={1.75} />,
        };
      }
      case 'mcp':
        return {
          title: selection.name,
          subtitle: t('market.rside.subtitle.mcp'),
          icon: <Plug className="size-4 text-[var(--verdor-lapis)]" strokeWidth={1.75} />,
        };
      case 'mcp_create':
        return {
          title: t('market.rside.title.mcpCreate'),
          subtitle: t('market.rside.subtitle.mcp'),
          icon: <Plug className="size-4 text-[var(--verdor-lapis)]" strokeWidth={1.75} />,
        };
      case 'mcp_edit':
        return {
          title: t('market.rside.title.mcpEdit', { name: selection.name }),
          subtitle: t('market.rside.subtitle.mcp'),
          icon: <Plug className="size-4 text-[var(--verdor-lapis)]" strokeWidth={1.75} />,
        };
      case 'skill':
        return {
          title: selection.name,
          subtitle: t('market.rside.subtitle.skill'),
          icon: <BookOpen className="size-4 text-[var(--verdor-lapis)]" strokeWidth={1.75} />,
        };
      case 'sources':
        return {
          title: t('market.rside.title.sources'),
          subtitle: t('market.rside.subtitle.sources'),
          icon: <Globe className="size-4 text-emphasis" strokeWidth={1.75} />,
        };
      case 'source': {
        const src = sources.find((s) => s.id === selection.sourceId);
        return {
          title: src?.name || selection.sourceId,
          subtitle: t('market.rside.subtitle.source'),
          icon: <Globe className="size-4 text-emphasis" strokeWidth={1.75} />,
        };
      }
      case 'source_create':
        return {
          title: t('market.rside.title.sourceCreate'),
          subtitle: t('market.rside.subtitle.source'),
          icon: <Globe className="size-4 text-emphasis" strokeWidth={1.75} />,
        };
      case 'add':
        return {
          title: t('market.rside.title.add'),
          subtitle: t('market.rside.subtitle.add'),
          icon: <Plus className="size-4 text-emphasis" strokeWidth={1.75} />,
        };
    }
  }, [detailByKey, plugins, selection, sources, t]);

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
            <span>{t('market.rside.bundleTitle')}</span>
          </div>
          <span className="text-[11px] text-muted-foreground">
            {formatBundleComponentsSummary(components) ||
              t('market.rside.itemCount', { count: components.length })}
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
          <Loader2 className="size-4 animate-spin text-emphasis" strokeWidth={1.75} />
          <span>{t('market.rside.loadingDetail')}</span>
        </div>
      );
    }

    if (detailError && !detail) {
      return (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 p-4 text-[12.5px]"
        >
          <div className="font-medium text-destructive">{t('market.rside.detailErrorTitle')}</div>
          <p className="text-muted-foreground">{presentError(detailError).message}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadItemDetail(selection.sourceId, selection.listingId, true)}
          >
            {t('market.rside.retry')}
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
        setInstallError(t('market.rside.errExecApprovalRequired'));
        return;
      }
      const missingRequired = inspection.envRequirements.filter(
        (req) => req.required && !req.isSet && !(envInputs[req.name] ?? '').trim(),
      );
      if (missingRequired.length > 0) {
        setInstallError(
          t('market.rside.errMissingRequiredEnv', {
            fields: missingRequired.map((r) => r.name).join('、'),
          }),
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
        pushToast(t('market.rside.toastInstalled', { name: res.plugin.displayName || res.plugin.pluginId }));
        onSelect({ kind: 'plugin', pluginId: res.plugin.pluginId });
      } catch (err) {
        setInstallError(err instanceof Error ? err : t('market.rside.errInstallFailed'));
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
                <span>
                  {t('market.rside.ecosystemPlugin', {
                    name: formatEcosystemDisplayName(summary.ecosystem),
                  })}
                </span>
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
              <span>
                {t('market.rside.author', {
                  name: summary.author || t('market.rside.authorFallback'),
                })}
              </span>
              {detail.license ? (
                <span>{t('market.rside.license', { license: detail.license })}</span>
              ) : null}
              <span>
                {t('market.rside.marketName', {
                  name: summary.marketplaceName || summary.sourceId,
                })}
              </span>
            </div>
            {detail.homepage ? (
              <a
                href={detail.homepage}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-emphasis tx-fast hover:underline"
              >
                <ExternalLink className="size-3" strokeWidth={1.75} />
                <span>{t('market.rside.homepage')}</span>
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
                <div className="font-medium">{t('market.rside.securityAdvisory')}</div>
                <div>{detail.advisoryReason || t('market.rside.yankedFallback')}</div>
              </div>
            </div>
          ) : null}
        </div>

        {/* 一体化安装 / 管理区（打开即静默预审，消灭二段套娃） */}
        {summary.installed && !summary.updateAvailable ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-secondary/35 p-3">
            <div className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
              <CheckCircle2 className="size-4 text-emphasis" strokeWidth={1.75} />
              <span>{t('market.rside.installedOnDevice')}</span>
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
              <span>{t('market.rside.manageExtension')}</span>
            </Button>
          </div>
        ) : !summary.yanked ? (
          <section
            data-slot="market-rside-preflight"
            className="space-y-3 rounded-lg border border-emphasis/35 bg-emphasis/5 p-3.5 text-[12.5px]"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-foreground">
                {summary.updateAvailable
                  ? t('market.rside.upgradeToVersion', { version: summary.latestVersion })
                  : t('market.rside.preflightTitle')}
              </div>
              {inspectLoading ? (
                <span className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground">
                  <Loader2 className="size-3 animate-spin text-emphasis" strokeWidth={1.75} />
                  <span>{t('market.rside.inspectingPackage')}</span>
                </span>
              ) : null}
            </div>

            {inspectError ? (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/8 p-2.5 text-[12px] text-destructive"
              >
                <span>
                  {t('market.rside.preflightFailed', {
                    message: presentError(inspectError).message,
                  })}
                </span>
                <Button type="button" variant="outline" size="sm" onClick={() => void handleRetryInspect()}>
                  {t('market.rside.retry')}
                </Button>
              </div>
            ) : matchesCurrentInspection && inspection ? (
              <>
                <div className="space-y-1 text-[11.5px] text-muted-foreground">
                  <div>
                    {t('market.rside.versionLabel')}
                    <span className="font-mono text-foreground">v{inspection.version}</span>
                    {inspection.selectedArtifact ? (
                      <span>
                        {' '}
                        {t('market.rside.sizeLabel', {
                          size: formatSizeBytes(inspection.selectedArtifact.sizeBytes),
                        })}
                      </span>
                    ) : null}
                  </div>
                  {inspection.selectedArtifact?.sha256 ? (
                    <div className="truncate font-mono text-[11px] select-text">
                      {t('market.rside.checksumLabel', {
                        hash: inspection.selectedArtifact.sha256.slice(0, 20),
                      })}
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
                    <div className="text-[11.5px] font-medium text-foreground">
                      {t('market.rside.requestedPermissions')}
                    </div>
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
                      {t('market.rside.envRequirementsTitle')}
                    </div>
                    {inspection.envRequirements.map((req) => (
                      <div key={req.name} className="space-y-1">
                        <label className="flex items-center justify-between text-[11.5px] text-foreground">
                          <span className="font-mono">{req.name}</span>
                          <span className="text-[10.5px] text-muted-foreground">
                            {req.isSet
                              ? t('market.rside.envSetHint')
                              : req.required
                                ? t('market.rside.envRequired')
                                : t('market.rside.envOptional')}
                          </span>
                        </label>
                        <input
                          type="password"
                          value={envInputs[req.name] ?? ''}
                          onChange={(e) =>
                            setEnvInputs((prev) => ({ ...prev, [req.name]: e.target.value }))
                          }
                          placeholder={
                            req.defaultValue ||
                            t('market.rside.envPlaceholder', { name: req.name })
                          }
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
                    <span>{t('market.rside.execApprovalCheckbox')}</span>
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
                        ? t('market.rside.verifyingAndInstalling')
                        : summary.updateAvailable
                          ? t('market.rside.confirmUpgrade', { version: summary.latestVersion })
                          : t('market.rside.confirmInstallDevice')}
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
                  <span>{t('market.rside.fetchPreflight')}</span>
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
            <div className="text-[12px] font-semibold text-foreground">
              {t('market.rside.permissionsAndCapabilities')}
            </div>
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
                <div className="font-medium text-foreground">{t('market.rside.builtinMcpServers')}</div>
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
          <div className="text-[12px] font-semibold text-foreground">{t('market.rside.overviewTitle')}</div>
          {detail.overviewMarkdown ? (
            <div className="select-text text-[13px] leading-relaxed">
              <VerdorMarkdown content={detail.overviewMarkdown} profile="file-reader" />
            </div>
          ) : (
            <p className="text-[12.5px] text-muted-foreground">{t('market.rside.noOverview')}</p>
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
          {t('market.rside.pluginNotFound')}
        </div>
      );
    }

    const updateEntry = updates.find((u) => u.pluginId === plugin.pluginId);
    const isReadonlyExternal = Boolean(plugin.readonlyExternal);
    const needsExternalApproval = isExternalNeedsApproval(
      plugin.readonlyExternal,
      plugin.discoveryApprovalState,
    );
    const externalEnabled = isExternalCapabilityEnabled(
      plugin.discoveryApprovalState,
      plugin.enabled,
    );
    const resolvedOriginEco =
      (plugin.originEcosystem || '').trim() ||
      (plugin.origin && plugin.origin.ecosystem !== 'unspecified'
        ? plugin.origin.ecosystem
        : 'claude_code');
    const resolvedOriginKey =
      (plugin.originKey || '').trim() || `plugin:${resolvedOriginEco}:${plugin.pluginId}`;
    const shadowedText = formatShadowedEcosystemsLabel(plugin.shadowedEcosystems);
    const untrusted = isUntrustedPlugin(plugin);
    const canUninstall = plugin.source !== 'builtin' && !isReadonlyExternal;
    const isMarketPlugin = !isReadonlyExternal && Boolean(plugin.marketOrigin);
    const isImportedPlugin =
      !isReadonlyExternal && Boolean(plugin.origin && plugin.origin.ecosystem !== 'unspecified');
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
              <span>{t('market.rside.backToPluginDetail')}</span>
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
              <Loader2 className="size-4 animate-spin text-emphasis" strokeWidth={1.75} />
              <span>{t('market.rside.loadingBundleFile')}</span>
            </div>
          ) : bundleFileError && !fileDoc ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12px] text-destructive"
            >
              {t('market.rside.bundleFileError', {
                message: presentError(bundleFileError).message,
              })}
            </div>
          ) : fileDoc?.content ? (
            <div className="space-y-2">
              {fileDoc.truncated ? (
                <div className="rounded-md border border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 px-3 py-1.5 text-[11.5px] text-foreground">
                  {t('market.rside.truncatedNotice')}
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
            <p className="text-[12.5px] text-muted-foreground">{t('market.rside.bundleFileEmpty')}</p>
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
        const checkRes = await updateTargetImportedPlugin(
          {
            pluginId: plugin.pluginId,
            checkOnly: true,
            approveExecution: false,
          },
          workspaceRoot,
        );
        const displayName = plugin.displayName || plugin.pluginId;
        if (!checkRes.updateAvailable) {
          pushToast(t('market.rside.toastAlreadyLatest', { name: displayName }));
          return;
        }
        if (checkRes.inspection?.requiresExecutionApproval) {
          pushToast(t('market.rside.toastUpdateNeedsExecApproval', { name: displayName }), 'warning');
          return;
        }
        const res = await updateTargetImportedPlugin(
          {
            pluginId: plugin.pluginId,
            checkOnly: false,
            approveExecution: false,
          },
          workspaceRoot,
        );
        if (res.updated) {
          pushToast(t('market.rside.toastUpdated', { name: displayName }));
        } else if (!res.updateAvailable) {
          pushToast(t('market.rside.toastAlreadyLatest', { name: displayName }));
        }
      } catch (err) {
        pushToast(presentError(err, t('market.rside.toastCheckUpdateFailed')).message, 'error');
      } finally {
        setPluginActionBusy(false);
      }
    };

    const handleUninstall = async () => {
      setDangerBusy(true);
      try {
        const res = await uninstallTargetPlugin(
          { pluginId: plugin.pluginId, purgeData: false },
          workspaceRoot,
        );
        if (res.removed) {
          pushToast(t('market.rside.toastUninstalled', { name: plugin.displayName || plugin.pluginId }));
          onSelect(null);
        }
      } catch (err) {
        pushToast(presentError(err, t('market.rside.toastUninstallFailed')).message, 'error');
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

    const isDisabledByConfig =
      plugin.source === 'builtin' &&
      !plugin.enabled &&
      plugin.lastError.toLowerCase().includes('disabled by settings.json');

    const handleToggleEnabled = async () => {
      if (!pluginsEnabled || isDisabledByConfig || togglingPluginEnabled || resettingDefault || pluginActionBusy) {
        return;
      }
      const nextEnabled = !plugin.enabled;
      setTogglingPluginEnabled(true);
      try {
        await setTargetPluginTrust({
          pluginId: plugin.pluginId,
          workspaceRoot: plugin.workspaceRoot,
          manifestHash: plugin.manifestHash,
          trusted: true,
          enabled: nextEnabled,
          grantedPermissions: [...plugin.grantedPermissions],
          enabledOverrideOp: 'set_explicit',
        });
        pushToast(
          nextEnabled
            ? t('market.installed.toastPluginEnabled', { name: plugin.displayName || plugin.pluginId })
            : t('market.installed.toastPluginDisabled', { name: plugin.displayName || plugin.pluginId }),
        );
        void loadMcpServers();
        void loadSkills(workspaceRoot);
      } catch (err) {
        pushToast(presentError(err, t('market.rside.toastToggleFailed')).message, 'error');
      } finally {
        setTogglingPluginEnabled(false);
      }
    };

    const handleResetToDefault = async () => {
      if (
        !pluginsEnabled ||
        isDisabledByConfig ||
        plugin.source !== 'builtin' ||
        resettingDefault ||
        togglingPluginEnabled ||
        pluginActionBusy
      ) {
        return;
      }
      setResettingDefault(true);
      try {
        await setTargetPluginTrust({
          pluginId: plugin.pluginId,
          workspaceRoot: plugin.workspaceRoot,
          manifestHash: plugin.manifestHash,
          trusted: true,
          enabled: Boolean(plugin.defaultEnabled),
          grantedPermissions: [...plugin.grantedPermissions],
          enabledOverrideOp: 'follow_default',
        });
        setPermissionDraft(null);
        pushToast(
          t('market.rside.toastResetToDefault', { name: plugin.displayName || plugin.pluginId }),
        );
        void loadMcpServers();
        void loadSkills(workspaceRoot);
      } catch (err) {
        pushToast(
          presentError(err, t('market.rside.toastResetToDefaultFailed')).message,
          'error',
        );
      } finally {
        setResettingDefault(false);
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
        await setTargetPluginTrust({
          pluginId: plugin.pluginId,
          workspaceRoot: plugin.workspaceRoot,
          manifestHash: plugin.manifestHash,
          trusted: true,
          enabled: plugin.enabled,
          grantedPermissions: nextGranted,
          enabledOverrideOp: 'preserve',
        });
        setPermissionDraft(null);
        pushToast(t('market.rside.toastPermissionsSaved', { name: plugin.displayName || plugin.pluginId }));
      } catch (err) {
        pushToast(presentError(err, t('market.rside.toastPermissionsSaveFailed')).message, 'error');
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
                <span>
                  {t('market.rside.ecosystemPlugin', {
                    name: formatEcosystemDisplayName(
                      (plugin.origin && plugin.origin.ecosystem !== 'unspecified'
                        ? plugin.origin.ecosystem
                        : plugin.originEcosystem) || 'claude_code',
                    ),
                  })}
                </span>
              </span>
            ) : (
              <span className="rounded-sm bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">
                {formatRuntimeKindLabel(plugin.runtimeKind)}
              </span>
            )}
            {isReadonlyExternal ? (
              <span
                data-slot="market-rside-readonly-external-badge"
                className="rounded-sm border border-[var(--verdor-lapis)]/30 bg-[var(--verdor-lapis)]/10 px-2 py-0.5 text-[11px] font-medium text-[var(--verdor-lapis)]"
              >
                {t('market.installed.readonlyExternalBadge')}
              </span>
            ) : null}
            {plugin.version ? (
              <span className="font-mono text-[11px] text-muted-foreground">v{plugin.version}</span>
            ) : null}
            {plugin.releaseStage === 'beta' ? (
              <span
                data-slot="market-rside-beta-badge"
                className="rounded-sm border border-[var(--verdor-amber)]/30 bg-[var(--verdor-amber)]/10 px-2 py-0.5 text-[11px] font-medium text-[var(--verdor-amber)]"
              >
                {t('market.installed.betaBadge')}
              </span>
            ) : null}
            <span
              className={cn(
                'rounded-sm border px-2 py-0.5 text-[11px] font-medium',
                untrusted || needsExternalApproval
                  ? 'border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 text-[var(--verdor-amber)]'
                  : (isReadonlyExternal ? externalEnabled : plugin.enabled)
                    ? 'border-emphasis/30 bg-emphasis/10 text-emphasis'
                    : 'border-border bg-secondary text-muted-foreground',
              )}
            >
              {untrusted || needsExternalApproval
                ? t('market.rside.statusUntrusted')
                : (isReadonlyExternal ? externalEnabled : plugin.enabled)
                  ? t('market.rside.statusEnabled')
                  : t('market.rside.statusDisabled')}
            </span>
            {isReadonlyExternal ? (
              !needsExternalApproval ? (
                <Button
                  type="button"
                  variant={externalEnabled ? 'outline' : 'default'}
                  size="sm"
                  disabled={!pluginsEnabled || externalDecisionBusy}
                  data-slot="market-rside-external-toggle-btn"
                  data-enabled={externalEnabled ? 'true' : 'false'}
                  aria-pressed={externalEnabled}
                  onClick={() =>
                    void handleExternalCapabilityDecision(
                      {
                        originKey: resolvedOriginKey,
                        workspaceRoot: plugin.workspaceRoot || '',
                        capabilityKind: 'plugin',
                        originEcosystem: resolvedOriginEco,
                        expectedSourceSha256: plugin.sourceSha256 || '',
                        enabled: !externalEnabled,
                      },
                      plugin.displayName || plugin.pluginId,
                      externalEnabled ? 'disable' : 'enable',
                    )
                  }
                  className="ml-auto h-7 px-2.5 text-[11.5px]"
                >
                  {externalDecisionBusy ? (
                    <Loader2 className="size-3 animate-spin" strokeWidth={1.75} />
                  ) : null}
                  <span>
                    {externalEnabled
                      ? t('market.installed.disableInVerdor')
                      : t('market.installed.enableInVerdor')}
                  </span>
                </Button>
              ) : null
            ) : !untrusted ? (
              <Button
                type="button"
                variant={plugin.enabled ? 'outline' : 'default'}
                size="sm"
                disabled={
                  !pluginsEnabled ||
                  isDisabledByConfig ||
                  togglingPluginEnabled ||
                  resettingDefault ||
                  pluginActionBusy
                }
                data-slot="market-plugin-toggle-enabled"
                data-enabled={plugin.enabled ? 'true' : 'false'}
                aria-pressed={plugin.enabled}
                onClick={() => void handleToggleEnabled()}
                className="ml-auto h-7 px-2.5 text-[11.5px]"
              >
                {togglingPluginEnabled ? (
                  <Loader2 className="size-3 animate-spin" strokeWidth={1.75} />
                ) : null}
                <span>
                  {plugin.enabled
                    ? t('market.rside.disableExtension')
                    : t('market.rside.enableExtension')}
                </span>
              </Button>
            ) : null}
          </div>

          {plugin.description ? (
            <p className="leading-relaxed text-foreground/90 select-text">{plugin.description}</p>
          ) : null}
          {plugin.source === 'builtin' &&
          pluginsEnabled &&
          (isDisabledByConfig || plugin.enabledMode) ? (
            <div
              data-slot="market-rside-builtin-state-note"
              className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] leading-relaxed text-muted-foreground"
            >
              <span>
                {isDisabledByConfig
                  ? t('market.rside.builtinStateDisabledByConfig')
                  : plugin.enabledMode === 'explicit'
                    ? plugin.enabled
                      ? t('market.rside.builtinStateExplicitOn')
                      : t('market.rside.builtinStateExplicitOff')
                    : plugin.enabled
                      ? t('market.rside.builtinStateDefaultOn')
                      : plugin.releaseStage === 'beta'
                        ? t('market.rside.builtinStateDefaultBetaOff')
                        : t('market.rside.builtinStateDefaultStableOff')}
              </span>
              {!isDisabledByConfig && plugin.enabledMode === 'explicit' ? (
                <button
                  type="button"
                  disabled={resettingDefault || togglingPluginEnabled || pluginActionBusy}
                  data-slot="market-rside-reset-default-btn"
                  onClick={() => void handleResetToDefault()}
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium text-emphasis transition-colors hover:underline disabled:pointer-events-none disabled:opacity-50"
                >
                  {resettingDefault ? (
                    <Loader2 className="size-3 animate-spin" strokeWidth={1.75} />
                  ) : null}
                  <span>{t('market.rside.resetToDefault')}</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {isReadonlyExternal ? (
          <div
            data-slot="market-rside-readonly-external-note"
            className="space-y-1.5 rounded-lg border border-border/80 bg-secondary/35 p-3 text-[12px] text-muted-foreground"
          >
            <div>{t('market.installed.readonlyExternalNote')}</div>
            {plugin.hasNativeHooks ? (
              <div
                data-slot="market-rside-hooks-skipped-hint"
                className="text-[11.5px] text-foreground/85"
              >
                {t('market.installed.hooksSkippedHint')}
              </div>
            ) : null}
            {shadowedText ? (
              <div
                data-slot="market-rside-shadowed-notice"
                className="text-[11.5px] text-muted-foreground"
              >
                {t('market.installed.shadowedNotice', { ecosystems: shadowedText })}
              </div>
            ) : null}
          </div>
        ) : shadowedText ? (
          <div
            data-slot="market-rside-shadowed-notice"
            className="rounded-lg border border-border/80 bg-secondary/35 px-3 py-2 text-[11.5px] text-muted-foreground"
          >
            {t('market.installed.shadowedNotice', { ecosystems: shadowedText })}
          </div>
        ) : null}

        {isReadonlyExternal && needsExternalApproval ? (
          <div
            data-slot="market-rside-external-approval-card"
            className="space-y-2.5 rounded-lg border border-[var(--verdor-amber)]/40 bg-[var(--verdor-amber)]/10 p-3 text-[12px]"
          >
            <div className="flex items-start gap-2">
              <ShieldAlert
                className="mt-0.5 size-4 shrink-0 text-[var(--verdor-amber)]"
                strokeWidth={1.75}
              />
              <div className="min-w-0 space-y-1">
                {plugin.workspaceRoot ? (
                  <div className="font-medium text-foreground">
                    {t('market.installed.workspaceDefaultDenyHint')}
                  </div>
                ) : null}
                {plugin.sourceSha256 ? (
                  <div className="truncate font-mono text-[11px] text-muted-foreground select-text">
                    {t('market.rside.checksumLabel', { hash: plugin.sourceSha256.slice(0, 20) })}
                  </div>
                ) : null}
              </div>
            </div>
            <div className="flex items-center justify-end">
              <Button
                type="button"
                size="sm"
                disabled={!pluginsEnabled || externalDecisionBusy}
                data-slot="market-rside-external-approve-btn"
                onClick={() =>
                  void handleExternalCapabilityDecision(
                    {
                      originKey: resolvedOriginKey,
                      workspaceRoot: plugin.workspaceRoot || '',
                      capabilityKind: 'plugin',
                      originEcosystem: resolvedOriginEco,
                      expectedSourceSha256: plugin.sourceSha256 || '',
                      approved: true,
                      enabled: true,
                    },
                    plugin.displayName || plugin.pluginId,
                    'approve',
                  )
                }
                className="border border-[var(--verdor-amber)]/45 bg-[var(--verdor-amber)]/20 text-[var(--verdor-amber)] hover:bg-[var(--verdor-amber)]/30"
              >
                {externalDecisionBusy ? (
                  <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                ) : null}
                <span>{t('market.installed.reviewAndConfirm')}</span>
              </Button>
            </div>
          </div>
        ) : null}

        {!isReadonlyExternal && (untrusted || plugin.requiresPermissionReview) ? (
          <PluginTrustCard plugin={plugin} onSubmitTrust={setTargetPluginTrust} />
        ) : null}

        {plugin.marketOrigin ? (
          <div className="space-y-1 rounded-lg border border-border/80 bg-secondary/35 p-3 text-[12px]">
            <div className="font-medium text-foreground">{t('market.rside.marketOriginTitle')}</div>
            <div className="text-muted-foreground">
              {t('market.rside.marketOriginLine', {
                source: plugin.origin?.marketplaceName || plugin.marketOrigin.sourceId,
                listing: plugin.marketOrigin.listingId,
              })}
            </div>
            {plugin.marketOrigin.installedVersion ? (
              <div className="font-mono text-[11.5px] text-muted-foreground">
                {t('market.rside.installedVersion', {
                  version: plugin.marketOrigin.installedVersion,
                })}
              </div>
            ) : null}
          </div>
        ) : plugin.origin && plugin.origin.ecosystem !== 'unspecified' ? (
          <div className="space-y-1 rounded-lg border border-border/80 bg-secondary/35 p-3 text-[12px]">
            <div className="font-medium text-foreground">{t('market.rside.importedOriginTitle')}</div>
            <div className="text-muted-foreground">
              {t('market.rside.importedOriginEco', {
                eco: formatEcosystemDisplayName(plugin.origin.ecosystem),
              })}
              {plugin.origin.marketplaceName
                ? t('market.rside.importedOriginMarket', { name: plugin.origin.marketplaceName })
                : ''}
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
              <div className="font-medium">{t('market.rside.yankedWarningTitle')}</div>
              <div>{updateEntry.advisoryReason || t('market.rside.yankedWarningFallback')}</div>
            </div>
          </div>
        ) : null}

        {/* 通用隔离凭据配置区（当插件声明了 secret:<key> 权限时自动呈现，Write-Only 不回显明文） */}
        <PluginSecretsSection
          key={`${plugin.pluginId}:${plugin.workspaceRoot}`}
          plugin={plugin}
          workspaceRoot={workspaceRoot}
        />

        {/* 独立窗口与悬浮扩展治理区（design/0091：蓝图快捷开关、已开实例管理与自动弹窗一键抑制，同时放行只读外部 Codex 宠物） */}
        {((plugin.windows && plugin.windows.length > 0) ||
          openPluginWindows.some(
            (w) =>
              w.pluginId === plugin.pluginId &&
              (!targetNodeId || !w.nodeId || w.nodeId === targetNodeId),
          )) ? (() => {
          const pluginOpenWindows = openPluginWindows.filter(
            (w) =>
              w.pluginId === plugin.pluginId &&
              (!targetNodeId || !w.nodeId || w.nodeId === targetNodeId),
          );
          const openByKey = new Map(pluginOpenWindows.map((w) => [w.windowKey, w]));
          const autoPopupSuppressed = isPluginAutoPopupSuppressed(
            suppressedAutoPopupPlugins,
            plugin.pluginId,
            targetDeviceDaemonId,
          );
          const canOperateWindows = Boolean(
            pluginsEnabled &&
              (isReadonlyExternal
                ? externalEnabled && !needsExternalApproval
                : plugin.enabled && plugin.trusted),
          );
          const inlinePanelBp =
            layoutMode === 'center' && canOperateWindows && !isReadonlyExternal
              ? (plugin.windows ?? []).find((w) => w.preset === 'panel' && w.uiMode === 'html')
              : undefined;
          const remainingBlueprints = (plugin.windows ?? []).filter(
            (bp) => !inlinePanelBp || bp.windowKey !== inlinePanelBp.windowKey,
          );

          return (
            <>
              {inlinePanelBp ? (
                <section
                  data-slot="market-plugin-inline-settings-panel"
                  className="overflow-hidden rounded-xl border border-border/80 bg-card/80"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-border/65 px-4 py-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-[13px] font-semibold text-foreground">
                        {inlinePanelBp.title || t('plugins.windows.inlinePanelTitle')}
                      </div>
                      <div className="text-[11.5px] text-muted-foreground">
                        {t('plugins.windows.inlinePanelDesc')}
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-slot="market-plugin-inline-popout-btn"
                      onClick={() => {
                        void openPluginWindow({
                          ...(targetNodeId ? { nodeId: targetNodeId } : {}),
                          daemonId: targetDeviceDaemonId,
                          pluginId: plugin.pluginId,
                          pluginDisplayName: plugin.displayName || plugin.pluginId,
                          pluginIcon: inlinePanelBp.icon || plugin.rightSide?.icon || '',
                          workspaceRoot: plugin.workspaceRoot || workspaceRoot,
                          windowKey: inlinePanelBp.windowKey,
                          blueprint: inlinePanelBp,
                          preset: 'panel',
                          uiMode: inlinePanelBp.uiMode,
                          chromeMode: inlinePanelBp.chromeMode,
                          title: inlinePanelBp.title || plugin.displayName || plugin.pluginId,
                          viewId: inlinePanelBp.viewId || 'main',
                          entry: inlinePanelBp.entry || './ui/index.html',
                          alwaysOnTop: inlinePanelBp.alwaysOnTop,
                          resizable: inlinePanelBp.resizable,
                          userInitiated: true,
                          grantedPermissions: plugin.grantedPermissions,
                        });
                      }}
                      className="h-7 shrink-0 gap-1.5 px-2.5 text-[11.5px]"
                    >
                      <ExternalLink className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                      <span>{t('plugins.windows.popOutToWindow')}</span>
                    </Button>
                  </div>
                  <PluginIframeHost
                    pluginId={plugin.pluginId}
                    nodeId={targetNodeId ?? undefined}
                    daemonId={targetDeviceDaemonId}
                    entry={inlinePanelBp.entry || 'index.html'}
                    workspaceRoot={plugin.workspaceRoot || workspaceRoot}
                    slot="sheet"
                    onContentHeight={setInlinePanelHeight}
                    style={{ height: inlinePanelHeight }}
                    className="block w-full border-0 bg-background"
                  />
                </section>
              ) : null}
              <section
              data-slot="market-plugin-windows-section"
              className="space-y-2.5 rounded-lg border border-border/80 bg-background/50 p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 text-[12px] font-medium text-foreground">
                  <AppWindow className="size-3.5 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('plugins.windows.sectionTitle')}</span>
                </div>
                {pluginOpenWindows.length > 0 ? (
                  <span className="rounded-sm bg-secondary px-1.5 py-0.5 font-mono text-[10.5px] text-foreground">
                    {t('plugins.windows.openCount', { count: pluginOpenWindows.length })}
                  </span>
                ) : null}
              </div>

              {remainingBlueprints.length > 0 ? (
                <div className="space-y-1.5">
                  {remainingBlueprints.map((bp) => {
                    const activeWin = openByKey.get(bp.windowKey);
                    return (
                      <div
                        key={bp.windowKey}
                        data-slot="market-plugin-window-blueprint-row"
                        data-window-key={bp.windowKey}
                        data-preset={bp.preset}
                        className="flex items-center justify-between gap-2 rounded-md border border-border/80 bg-card/80 px-2.5 py-2"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-[12px] font-medium text-foreground">
                              {bp.title || bp.windowKey}
                            </span>
                            <span
                              className={cn(
                                'rounded-sm px-1.5 py-0.5 text-[10px] font-medium',
                                bp.preset === 'overlay'
                                  ? 'bg-[var(--verdor-lapis)]/12 text-[var(--verdor-lapis)]'
                                  : 'bg-emphasis/10 text-emphasis',
                              )}
                            >
                              {bp.preset === 'overlay'
                                ? t('plugins.windows.presetOverlay')
                                : t('plugins.windows.presetPanel')}
                            </span>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant={activeWin ? 'outline' : 'default'}
                            disabled={!canOperateWindows}
                            data-slot="market-plugin-window-open-btn"
                            data-window-key={bp.windowKey}
                            onClick={() => {
                              void openPluginWindow({
                                ...(targetNodeId ? { nodeId: targetNodeId } : {}),
                                daemonId: targetDeviceDaemonId,
                                pluginId: plugin.pluginId,
                                pluginDisplayName: plugin.displayName || plugin.pluginId,
                                pluginIcon: bp.icon || plugin.rightSide?.icon || '',
                                workspaceRoot: plugin.workspaceRoot || workspaceRoot,
                                windowKey: bp.windowKey,
                                blueprint: bp,
                                preset: bp.preset,
                                uiMode: bp.uiMode,
                                chromeMode: bp.chromeMode,
                                title: bp.title || plugin.displayName || plugin.pluginId,
                                viewId: bp.viewId || 'main',
                                entry: bp.entry || './ui/index.html',
                                alwaysOnTop: bp.alwaysOnTop,
                                resizable: bp.resizable,
                                userInitiated: true,
                                grantedPermissions: plugin.grantedPermissions,
                              }).then((res) => {
                                if (!res.ok) {
                                  pushToast(
                                    res.errorReason === 'PLUGIN_WINDOW_QUOTA_EXCEEDED'
                                      ? t('plugins.windows.quotaExceededToast')
                                      : t('plugins.windows.openFailedToast'),
                                    'warning',
                                  );
                                }
                              });
                            }}
                            className="h-6.5 px-2 text-[11px]"
                          >
                            {activeWin
                              ? t('plugins.windows.focusWindow')
                              : t('plugins.windows.openWindow')}
                          </Button>
                          {activeWin ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              data-slot="market-plugin-window-close-btn"
                              data-window-key={bp.windowKey}
                              onClick={() => {
                                void closePluginWindow({
                                  ...(targetNodeId ? { nodeId: targetNodeId } : {}),
                                  pluginId: plugin.pluginId,
                                  windowKey: bp.windowKey,
                                });
                              }}
                              className="h-6.5 px-2 text-[11px]"
                            >
                              {t('plugins.windows.closeWindow')}
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              <div className="flex items-center justify-between gap-3 border-t border-border/65 pt-2.5">
                <div className="min-w-0 space-y-0.5">
                  <div className="text-[11.5px] font-medium text-foreground">
                    {t('plugins.windows.suppressAutoPopupTitle')}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {t('plugins.windows.suppressAutoPopupDesc')}
                  </div>
                </div>
                <SettingsSwitch
                  checked={autoPopupSuppressed}
                  dataSlot="market-plugin-suppress-auto-popup-switch"
                  ariaLabel={t('plugins.windows.suppressAutoPopupTitle')}
                  onCheckedChange={(checked) => {
                    void setPluginAutoPopupSuppressed({
                      ...(targetNodeId ? { nodeId: targetNodeId } : {}),
                      daemonId: targetDeviceDaemonId,
                      pluginId: plugin.pluginId,
                      suppressed: checked,
                    }).then(() => {
                      pushToast(
                        checked
                          ? t('plugins.windows.suppressAutoPopupOnToast', {
                              name: plugin.displayName || plugin.pluginId,
                            })
                          : t('plugins.windows.suppressAutoPopupOffToast', {
                              name: plugin.displayName || plugin.pluginId,
                            }),
                      );
                    });
                  }}
                />
              </div>
            </section>
            </>
          );
        })() : null}

        {plugin.permissions.length > 0 ? (
          untrusted || isReadonlyExternal ? (
            <div className="space-y-1.5 rounded-lg border border-border/80 bg-background/50 p-3">
              <div className="text-[12px] font-medium text-foreground">{t('market.rside.declaredPermissions')}</div>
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
                <div className="text-[12px] font-medium text-foreground">{t('market.rside.declaredPermissions')}</div>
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
                  <span>{t('market.rside.savePermissions')}</span>
                </Button>
              </div>
              <div className="space-y-1.5">
                {plugin.permissions.map((perm) => {
                  const checked = selectedPermissionSet.has(perm);
                  const risk = classifyPluginPermissionRisk(perm);
                  const riskText =
                    risk === 'high_risk'
                      ? t('market.rside.riskHigh')
                      : risk === 'sensitive'
                        ? t('market.rside.riskSensitive')
                        : t('market.rside.riskStandard');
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
              {t('market.rside.runtimeErrorDetails')}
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
                    ? t('market.rside.updateToVersion', { version: updateEntry.latestVersion })
                    : isMarketPlugin
                      ? t('market.rside.viewMarketOrUpdate')
                      : t('market.rside.checkUpdates')}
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
                <span>{t('market.rside.uninstallExtension')}</span>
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
              {t('market.rside.confirmUninstallTitle', {
                name: plugin.displayName || plugin.pluginId,
              })}
            </div>
            <p className="text-[12px] text-muted-foreground">
              {t('market.rside.confirmUninstallDesc')}
            </p>
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setConfirmDanger(false)}
              >
                {t('market.rside.cancel')}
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
                <span>{t('market.rside.confirmUninstall')}</span>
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
            <div className="text-[12px] font-semibold text-foreground">{t('market.rside.pluginReadmeTitle')}</div>
            {readmeLoading && !readmeDoc ? (
              <div className="flex items-center gap-2 py-4 text-[12px] text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin text-emphasis" strokeWidth={1.75} />
                <span>{t('market.rside.loadingReadme')}</span>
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
            pushToast(t('market.rside.toastMcpAdded', { name: saved.name }));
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
            pushToast(t('market.rside.toastMcpUpdated', { name: saved.name }));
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
          {t('market.rside.mcpNotFound')}
        </div>
      );
    }

    const statusMeta = getMcpStatusMeta(server);
    const isPluginManaged = server.originKind === 'plugin';
    const isReadonlyExternal = Boolean(server.readonlyExternal);
    const needsExternalApproval = isExternalNeedsApproval(
      server.readonlyExternal,
      server.approvalState,
    );
    const externalEnabled = isExternalCapabilityEnabled(server.approvalState, server.enabled);
    const resolvedOriginEco = (server.originEcosystem || '').trim() || 'claude_code';
    const resolvedOriginKey =
      (server.originKey || '').trim() || `mcp:${resolvedOriginEco}:${server.name}`;
    const mcpWorkspaceRoot = server.originScope === 'workspace' ? workspaceRoot : '';
    const shadowedText = formatShadowedEcosystemsLabel(server.shadowedEcosystems);
    const isReconnecting = reconnectingMcpName === server.name;

    const handleDeleteMcp = async () => {
      if (isReadonlyExternal) return;
      setDangerBusy(true);
      try {
        await deleteMcpServer(server.name);
        pushToast(t('market.rside.toastMcpRemoved', { name: server.name }));
        onSelect(null);
      } catch (err) {
        pushToast(presentError(err, t('market.rside.toastDeleteFailed')).message, 'error');
      } finally {
        setDangerBusy(false);
        setConfirmDanger(false);
      }
    };

    const managedTail = t('market.rside.managedByPluginTail');

    return (
      <div
        data-slot="market-rside-mcp"
        data-readonly-external={isReadonlyExternal ? 'true' : 'false'}
        className="space-y-4 text-[12.5px]"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-sm border border-border bg-secondary px-2 py-0.5 text-[11.5px]">
            <span className={cn('size-2 rounded-full', statusMeta.dotClass)} />
            <span className={statusMeta.textClass}>{statusMeta.label}</span>
          </span>
          <span className="rounded-sm bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">
            {formatMcpTransportLabel(server.transport)}
          </span>
          {isReadonlyExternal ? (
            <span
              data-slot="market-rside-readonly-external-badge"
              className="rounded-sm border border-[var(--verdor-lapis)]/30 bg-[var(--verdor-lapis)]/10 px-2 py-0.5 text-[11px] font-medium text-[var(--verdor-lapis)]"
            >
              {t('market.installed.readonlyExternalBadge')}
            </span>
          ) : isPluginManaged ? (
            <span className="rounded-sm border border-emphasis/30 bg-emphasis/10 px-2 py-0.5 text-[11px] font-medium text-emphasis">
              {t('market.rside.injectedByPlugin', {
                name: server.sourcePluginId || t('market.installed.extensionFallback'),
              })}
            </span>
          ) : (
            <span className="rounded-sm border border-[var(--verdor-lapis)]/30 bg-[var(--verdor-lapis)]/10 px-2 py-0.5 text-[11px] text-[var(--verdor-lapis)]">
              {t('market.rside.manualConfig')}
            </span>
          )}
          {server.originEcosystem ? (
            <span className="rounded-sm bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">
              {formatEcosystemDisplayName(server.originEcosystem)}
            </span>
          ) : null}
        </div>

        {isReadonlyExternal ? (
          <div
            data-slot="market-rside-readonly-external-note"
            className="space-y-1.5 rounded-lg border border-border/80 bg-secondary/35 p-3 text-[12px] text-muted-foreground"
          >
            <div>{t('market.installed.readonlyExternalNote')}</div>
            {shadowedText ? (
              <div
                data-slot="market-rside-shadowed-notice"
                className="text-[11.5px] text-muted-foreground"
              >
                {t('market.installed.shadowedNotice', { ecosystems: shadowedText })}
              </div>
            ) : null}
          </div>
        ) : shadowedText ? (
          <div
            data-slot="market-rside-shadowed-notice"
            className="rounded-lg border border-border/80 bg-secondary/35 px-3 py-2 text-[11.5px] text-muted-foreground"
          >
            {t('market.installed.shadowedNotice', { ecosystems: shadowedText })}
          </div>
        ) : null}

        {isReadonlyExternal && needsExternalApproval ? (
          <div
            data-slot="market-rside-external-approval-card"
            className="space-y-2.5 rounded-lg border border-[var(--verdor-amber)]/40 bg-[var(--verdor-amber)]/10 p-3 text-[12px]"
          >
            <div className="flex items-start gap-2">
              <ShieldAlert
                className="mt-0.5 size-4 shrink-0 text-[var(--verdor-amber)]"
                strokeWidth={1.75}
              />
              <div className="min-w-0 space-y-1">
                {server.originScope === 'workspace' ? (
                  <div className="font-medium text-foreground">
                    {t('market.installed.workspaceDefaultDenyHint')}
                  </div>
                ) : null}
                {server.sourceSha256 ? (
                  <div className="truncate font-mono text-[11px] text-muted-foreground select-text">
                    {t('market.rside.checksumLabel', { hash: server.sourceSha256.slice(0, 20) })}
                  </div>
                ) : null}
              </div>
            </div>
            <div className="flex items-center justify-end">
              <Button
                type="button"
                size="sm"
                disabled={!pluginsEnabled || externalDecisionBusy}
                data-slot="market-rside-external-approve-btn"
                onClick={() =>
                  void handleExternalCapabilityDecision(
                    {
                      originKey: resolvedOriginKey,
                      workspaceRoot: mcpWorkspaceRoot,
                      capabilityKind: 'mcp',
                      originEcosystem: resolvedOriginEco,
                      expectedSourceSha256: server.sourceSha256 || '',
                      approved: true,
                      enabled: true,
                    },
                    server.name,
                    'approve',
                  )
                }
                className="border border-[var(--verdor-amber)]/45 bg-[var(--verdor-amber)]/20 text-[var(--verdor-amber)] hover:bg-[var(--verdor-amber)]/30"
              >
                {externalDecisionBusy ? (
                  <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                ) : null}
                <span>{t('market.installed.reviewAndConfirm')}</span>
              </Button>
            </div>
          </div>
        ) : null}

        {/* 伴生插件直达卡片 */}
        {isPluginManaged && server.sourcePluginId ? (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-emphasis/25 bg-emphasis/5 px-3 py-2.5 text-[12px]">
            <span className="text-muted-foreground">
              {t('market.rside.managedByPluginLead')}{' '}
              <span className="font-medium text-foreground">{server.sourcePluginId}</span>
              {managedTail ? ` ${managedTail}` : ''}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="market-mcp-goto-plugin"
              onClick={() => onSelect({ kind: 'plugin', pluginId: server.sourcePluginId })}
            >
              <span>{t('market.rside.viewOwnerPlugin')}</span>
              <ArrowRight className="size-3.5" strokeWidth={1.75} />
            </Button>
          </div>
        ) : null}

        {/* 运行态摘要（零密钥明文） */}
        <div className="space-y-1.5 rounded-lg border border-border/80 bg-secondary/35 p-3 text-[12px]">
          <div className="text-[12px] text-foreground">
            {t('market.rside.transportLine', { transport: formatMcpTransportLabel(server.transport) })}
          </div>
          {server.target ? (
            <div className="break-all font-mono text-[11.5px] text-muted-foreground select-text">
              {t('market.rside.targetLine', { target: server.target })}
            </div>
          ) : null}
          <div className="text-[11.5px] text-muted-foreground">
            {t('market.rside.discoveredToolsLine', { count: server.toolCount })}
          </div>
        </div>

        {server.lastError ? (
          <details
            open
            className="rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12px]"
          >
            <summary className="cursor-pointer font-medium text-destructive select-none">
              {t('market.rside.lastConnectionError')}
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
            disabled={
              !pluginsEnabled ||
              isReconnecting ||
              (isReadonlyExternal ? !externalEnabled || needsExternalApproval : !server.enabled)
            }
            onClick={() =>
              void reconnectMcpServer(server.name)
                .then(() => pushToast(t('market.rside.toastMcpReconnected', { name: server.name })))
                .catch((err) =>
                  pushToast(presentError(err, t('market.rside.toastReconnectFailed')).message, 'error'),
                )
            }
          >
            <RefreshCw
              className={cn('size-3.5', isReconnecting && 'animate-spin')}
              strokeWidth={1.75}
            />
            <span>{isReconnecting ? t('market.rside.reconnecting') : t('market.rside.reconnect')}</span>
          </Button>

          {isReadonlyExternal ? (
            !needsExternalApproval ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!pluginsEnabled || externalDecisionBusy}
                data-slot="market-rside-external-toggle-btn"
                onClick={() =>
                  void handleExternalCapabilityDecision(
                    {
                      originKey: resolvedOriginKey,
                      workspaceRoot: mcpWorkspaceRoot,
                      capabilityKind: 'mcp',
                      originEcosystem: resolvedOriginEco,
                      expectedSourceSha256: server.sourceSha256 || '',
                      enabled: !externalEnabled,
                    },
                    server.name,
                    externalEnabled ? 'disable' : 'enable',
                  )
                }
              >
                {externalDecisionBusy ? (
                  <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                ) : null}
                <span>
                  {externalEnabled
                    ? t('market.installed.disableInVerdor')
                    : t('market.installed.enableInVerdor')}
                </span>
              </Button>
            ) : null
          ) : !isPluginManaged ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onSelect({ kind: 'mcp_edit', name: server.name })}
              >
                <Pencil className="size-3.5" strokeWidth={1.75} />
                <span>{t('market.rside.editConfig')}</span>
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
                  <span>{t('market.rside.delete')}</span>
                </Button>
              ) : null}
            </>
          ) : null}
        </div>

        {confirmDanger && !isReadonlyExternal ? (
          <div className="space-y-2.5 rounded-lg border border-destructive/35 bg-destructive/8 p-3">
            <div className="font-medium text-destructive">
              {t('market.rside.confirmDeleteMcpTitle', { name: server.name })}
            </div>
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setConfirmDanger(false)}
              >
                {t('market.rside.cancel')}
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={dangerBusy}
                onClick={() => void handleDeleteMcp()}
              >
                {t('market.rside.confirmDelete')}
              </Button>
            </div>
          </div>
        ) : null}

        {/* 工具清单 */}
        <section className="space-y-2 border-t border-border/75 pt-4">
          <div className="flex items-center justify-between text-[12px] font-semibold text-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Wrench className="size-3.5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
              <span>{t('market.rside.providedToolsTitle')}</span>
            </span>
            <span className="tabular font-mono text-[11px] font-normal text-muted-foreground">
              {t('market.rside.itemCount', { count: server.tools.length })}
            </span>
          </div>

          {server.tools.length === 0 ? (
            <p className="text-[12px] text-muted-foreground">
              {server.enabled ? t('market.rside.noToolsEnabled') : t('market.rside.noToolsDisabled')}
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
    const skillMeta =
      skills.find(
        (sk) =>
          sk.name === selection.name &&
          sk.scope === selection.scope &&
          (!selection.path || sk.path === selection.path),
      ) ?? skills.find((sk) => sk.name === selection.name && sk.scope === selection.scope);
    const isReadonlyExternal = Boolean(skillMeta?.readonlyExternal);
    const needsExternalApproval = isExternalNeedsApproval(
      skillMeta?.readonlyExternal,
      skillMeta?.discoveryApprovalState,
    );
    const externalEnabled = isExternalCapabilityEnabled(
      skillMeta?.discoveryApprovalState,
      skillMeta?.enabled ?? true,
    );
    const resolvedOriginEco = (skillMeta?.originEcosystem || '').trim() || 'claude_code';
    const resolvedOriginKey =
      (skillMeta?.originKey || '').trim() || `skill:${resolvedOriginEco}:${selection.name}`;
    const skillScopeLower = (skillMeta?.originScope || selection.scope || '').trim().toLowerCase();
    const skillWorkspaceRoot =
      skillScopeLower === 'workspace' || skillScopeLower === 'project' ? workspaceRoot : '';
    const shadowedText = formatShadowedEcosystemsLabel(skillMeta?.shadowedEcosystems);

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
      <div
        data-slot="market-rside-skill"
        data-readonly-external={isReadonlyExternal ? 'true' : 'false'}
        className="space-y-4 text-[12.5px]"
      >
        <div className="space-y-1.5 rounded-lg border border-border/80 bg-secondary/35 p-3 text-[12px]">
          <div className="flex flex-wrap items-center gap-2">
            {isReadonlyExternal ? (
              <span
                data-slot="market-rside-readonly-external-badge"
                className="rounded-sm border border-[var(--verdor-lapis)]/30 bg-[var(--verdor-lapis)]/10 px-2 py-0.5 text-[11px] font-medium text-[var(--verdor-lapis)]"
              >
                {t('market.installed.readonlyExternalBadge')}
              </span>
            ) : null}
            {skillMeta?.originEcosystem ? (
              <span className="rounded-sm bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">
                {formatEcosystemDisplayName(skillMeta.originEcosystem)}
              </span>
            ) : null}
            {preview?.sourcePluginId ? (
              <button
                type="button"
                onClick={() => onSelect({ kind: 'plugin', pluginId: preview.sourcePluginId })}
                className="rounded-sm border border-emphasis/30 bg-emphasis/10 px-2 py-0.5 text-[11px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/15"
              >
                {t('market.rside.fromPlugin', { id: preview.sourcePluginId })}
              </button>
            ) : null}
            {preview?.sourceMarketId ? (
              <span className="rounded-sm bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">
                {t('market.rside.fromMarket', { id: preview.sourceMarketId })}
              </span>
            ) : null}
            {isReadonlyExternal && !needsExternalApproval ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!pluginsEnabled || externalDecisionBusy}
                data-slot="market-rside-external-toggle-btn"
                onClick={() =>
                  void handleExternalCapabilityDecision(
                    {
                      originKey: resolvedOriginKey,
                      workspaceRoot: skillWorkspaceRoot,
                      capabilityKind: 'skill',
                      originEcosystem: resolvedOriginEco,
                      expectedSourceSha256: skillMeta?.sourceSha256 || '',
                      enabled: !externalEnabled,
                    },
                    selection.name,
                    externalEnabled ? 'disable' : 'enable',
                  )
                }
                className="ml-auto h-7 px-2.5 text-[11.5px]"
              >
                {externalDecisionBusy ? (
                  <Loader2 className="size-3 animate-spin" strokeWidth={1.75} />
                ) : null}
                <span>
                  {externalEnabled
                    ? t('market.installed.disableInVerdor')
                    : t('market.installed.enableInVerdor')}
                </span>
              </Button>
            ) : null}
          </div>
          {selection.path || preview?.path ? (
            <div className="truncate font-mono text-[11px] text-muted-foreground select-text">
              {preview?.path || selection.path}
            </div>
          ) : null}
          {isReadonlyExternal ? (
            <div
              data-slot="market-rside-readonly-external-note"
              className="text-[11.5px] text-muted-foreground"
            >
              {t('market.installed.readonlyExternalNote')}
            </div>
          ) : null}
          {shadowedText ? (
            <div
              data-slot="market-rside-shadowed-notice"
              className="text-[11.5px] text-muted-foreground"
            >
              {t('market.installed.shadowedNotice', { ecosystems: shadowedText })}
            </div>
          ) : null}
        </div>

        {isReadonlyExternal && needsExternalApproval ? (
          <div
            data-slot="market-rside-external-approval-card"
            className="space-y-2.5 rounded-lg border border-[var(--verdor-amber)]/40 bg-[var(--verdor-amber)]/10 p-3 text-[12px]"
          >
            {skillMeta?.sourceSha256 ? (
              <div className="truncate font-mono text-[11px] text-muted-foreground select-text">
                {t('market.rside.checksumLabel', { hash: skillMeta.sourceSha256.slice(0, 20) })}
              </div>
            ) : null}
            <div className="flex items-center justify-end">
              <Button
                type="button"
                size="sm"
                disabled={!pluginsEnabled || externalDecisionBusy}
                data-slot="market-rside-external-approve-btn"
                onClick={() =>
                  void handleExternalCapabilityDecision(
                    {
                      originKey: resolvedOriginKey,
                      workspaceRoot: skillWorkspaceRoot,
                      capabilityKind: 'skill',
                      originEcosystem: resolvedOriginEco,
                      expectedSourceSha256: skillMeta?.sourceSha256 || '',
                      approved: true,
                      enabled: true,
                    },
                    selection.name,
                    'approve',
                  )
                }
                className="border border-[var(--verdor-amber)]/45 bg-[var(--verdor-amber)]/20 text-[var(--verdor-amber)] hover:bg-[var(--verdor-amber)]/30"
              >
                {externalDecisionBusy ? (
                  <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                ) : null}
                <span>{t('market.installed.reviewAndConfirm')}</span>
              </Button>
            </div>
          </div>
        ) : null}

        {/* 参考资料文件切换胶囊 */}
        {preview && preview.references.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleSelectReference('')}
              className={cn(
                'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11.5px] tx-fast cursor-pointer',
                !selectedSkillRefPath
                  ? 'border-emphasis/45 bg-emphasis/10 font-medium text-emphasis'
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
                    ? 'border-emphasis/45 bg-emphasis/10 font-medium text-emphasis'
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
            <Loader2 className="size-4 animate-spin text-emphasis" strokeWidth={1.75} />
            <span>{t('market.rside.loadingSkill')}</span>
          </div>
        ) : skillContentError && !shownMarkdown ? (
          <div
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12px] text-destructive"
          >
            {t('market.rside.skillReadError', {
              message: presentError(skillContentError).message,
            })}
          </div>
        ) : shownMarkdown ? (
          <div className="space-y-2">
            {preview?.truncated ? (
              <div className="rounded-md border border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 px-3 py-1.5 text-[11.5px] text-foreground">
                {t('market.rside.truncatedNotice')}
              </div>
            ) : null}
            <div className="select-text text-[13px] leading-relaxed">
              <VerdorMarkdown content={shownMarkdown} profile="file-reader" />
            </div>
          </div>
        ) : (
          <p className="text-[12.5px] text-muted-foreground">{t('market.rside.noSkillContent')}</p>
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
            <span>{t('market.rside.backToSources')}</span>
          </button>
          <MarketSourceForm
            onSubmit={async (input) => {
              const saved = await upsertSource(input);
              pushToast(t('market.rside.toastSourceAdded', { name: saved.name }));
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
          {t('market.rside.sourceNotFound')}
        </div>
      );
    }
    const scopeMeta = getMarketScopeMeta(source.scope);

    const handleRemove = async () => {
      setDangerBusy(true);
      try {
        await removeSource(source.id);
        pushToast(t('market.rside.toastSourceRemoved', { name: source.name }));
        onSelect({ kind: 'sources' });
      } catch (err) {
        pushToast(
          presentError(err, t('market.rside.toastSourceRemoveFailed')).message,
          'error',
        );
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
          <span>{t('market.rside.backToSources')}</span>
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
                  {t('market.rside.autoDiscovered')}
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
            <span className="tabular text-muted-foreground">
              {t('market.rside.pluginCount', { count: source.itemCount })}
            </span>
          </div>
          <div className="text-muted-foreground">
            {t('market.rside.lastSyncedAt', { time: formatSyncTimestamp(source.lastSyncedUnixMs) })}
          </div>
          {source.lastError ? (
            <div className="text-destructive">{presentError(source.lastError).message}</div>
          ) : null}
        </div>

        <MarketSourceForm
          existing={source}
          onSubmit={async (input) => {
            if (source.autoDiscovered) {
              try {
                await setTargetExternalCapabilityDecision({
                  originKey: `market_source:${source.id}`,
                  capabilityKind: 'market_source',
                  originEcosystem: source.ecosystem || 'claude_code',
                  enabled: input.enabled,
                });
                pushToast(
                  input.enabled
                    ? t('market.sources.toastEnabled', { name: source.name })
                    : t('market.sources.toastDisabled', { name: source.name }),
                );
                return;
              } catch (err) {
                if (!isUnimplementedRpcError(err)) {
                  throw err;
                }
              }
            }
            const saved = await upsertSource(input);
            pushToast(t('market.rside.toastSourceSaved', { name: saved.name }));
          }}
          onCancel={() => void loadSources(true)}
        />

        {source.autoDiscovered ? (
          <p className="border-t border-border pt-3 text-[11.5px] text-muted-foreground">
            {t('market.rside.autoDiscoveredHint')}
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
                <span>{t('market.rside.removeSource')}</span>
              </Button>
            ) : (
              <div className="space-y-2.5 rounded-lg border border-destructive/35 bg-destructive/8 p-3">
                <div className="font-medium text-destructive">
                  {t('market.rside.confirmRemoveSourceTitle', { name: source.name })}
                </div>
                <p className="text-[12px] text-muted-foreground">
                  {t('market.rside.confirmRemoveSourceDesc')}
                </p>
                <div className="flex items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setConfirmDanger(false)}
                  >
                    {t('market.rside.cancel')}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={dangerBusy}
                    onClick={() => void handleRemove()}
                  >
                    {t('market.rside.confirmRemove')}
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>
    );
  };

  const isCenterLayout = layoutMode === 'center';
  const hasCustomWindowControls =
    !isCenterLayout && showWindowControls && shouldRenderCustomWindowControls();

  return (
    <div
      data-slot="market-rside"
      data-layout-mode={layoutMode}
      data-wide-read={wideRead ? 'true' : 'false'}
      className={cn(
        'flex h-full min-h-0 flex-col overflow-hidden text-foreground select-none',
        isCenterLayout ? 'bg-background' : 'bg-card',
      )}
    >
      {/* 详情卡顶部固定栏（center 模式下已合并进 MarketCanvas 单层 52px 面包屑顶栏，杜绝双重顶栏叠罗汉） */}
      {!isCenterLayout ? (
        <header
          style={
            hasCustomWindowControls
              ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
              : undefined
          }
          className={cn(
            'flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border/70 px-4',
            hasCustomWindowControls && 'verdor-drag-region pr-2.5',
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            {isMobile ? (
              <button
                type="button"
                data-slot="market-rside-mobile-back"
                onClick={onClose}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-[12.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <ArrowLeft className="size-4" strokeWidth={1.75} />
                <span>{t('market.rside.back')}</span>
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
                aria-label={
                  wideRead ? t('market.rside.exitWideRead') : t('market.rside.enterWideRead')
                }
                title={
                  wideRead ? t('market.rside.exitWideRead') : t('market.rside.enterWideRead')
                }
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
              aria-label={t('market.rside.closeDetail')}
              title={t('market.rside.closeDetailTitle')}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <X className="size-4" strokeWidth={1.75} />
            </button>
            {hasCustomWindowControls ? <WindowControls size="card" withDivider /> : null}
          </div>
        </header>
      ) : null}

      {/* 独立滚动正文：首帧让出顶栏响应，下一帧再异步挂载 Markdown/向导/内嵌设置面板 */}
      <div
        data-market-rside-ready={bodyReady ? 'true' : 'false'}
        className={cn(
          'contain-panel min-h-0 flex-1 overflow-y-auto',
          isCenterLayout ? 'px-6 py-5' : 'px-5 py-4',
        )}
      >
        <div className={cn(isCenterLayout && 'mx-auto w-full max-w-[920px]')}>
          {!bodyReady ? (
            <SheetContentLoading
              variant="document"
              label={t('market.rside.preparingDetail')}
              className="px-0 py-10"
            />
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
    </div>
  );
};
MarketRSide.displayName = 'MarketRSide';
