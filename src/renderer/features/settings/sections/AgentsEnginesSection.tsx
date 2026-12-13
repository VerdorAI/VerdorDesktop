/**
 * `[Renderer]` 设置悬浮大卡片「智能体与引擎」独立分区（`scope: 'device'`，对应 `design/0045` 与 `design/0046`）。
 *
 * @remarks
 * 按五大生态分区清晰组织智能体与外部编码助手：
 * 1. 幽篁内置与原生引擎（Bamboo / Antigravity / Pi / Claude Code / Codex + 隔离模式控制）；
 * 2. 国际编码助手（精选置顶 + 更多折叠展开）；
 * 3. 国内编码助手（精选置顶 + 更多折叠展开）；
 * 4. 开源编码助手（精选置顶 + 更多折叠展开）；
 * 5. 自定义外部助手（支持增删改，仅展示脱敏 `envKeys`）；
 * 底部保留智能体能力对比矩阵供按需核验。
 */

import * as React from 'react';
import {
  ChevronDown,
  Plus,
  RefreshCw,
  ShieldCheck,
  Shuffle,
} from 'lucide-react';
import type {
  CustomAcpProviderSummary__Output,
  GetConfigSummaryResponse__Output,
  HarnessAuthMethod__Output,
  HarnessCatalogVersionEntry__Output,
  HarnessConfigSummary__Output,
  HarnessGroup__Output,
  HarnessInfo__Output,
} from '@shared/types/index';
import { AsyncActionButton, EmptyState } from '@/components/common';
import { Button } from '@/components/ui/button';
import { filterVisibleProviders } from '@/features/composer/providerCatalog';
import { HarnessIsolationPanel, HarnessMatrixView } from '@/features/harness-config';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { AcpAuthDialog } from '../components/AcpAuthDialog';
import { AcpProviderCard } from '../components/AcpProviderCard';
import { BambooControlCard } from '../components/BambooControlCard';
import { CustomAcpProviderDialog } from '../components/CustomAcpProviderDialog';
import { SettingsGroupCard } from '../components/SettingRow';

// ==============================
// 导出属性契约与辅助分组函数
// ==============================

/** {@link AgentsEnginesSection} 组件输入属性。 */
export interface AgentsEnginesSectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

const NATIVE_PROVIDER_IDS = new Set(['bamboo', 'antigravity', 'pi', 'claude-code', 'claude_code', 'codex']);

const EMPTY_AUTH_METHODS: readonly HarnessAuthMethod__Output[] = [];

function isInstalledCatalogHarness(harness: HarnessInfo__Output): boolean {
  return (
    harness.installState === 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED' ||
    harness.installState === 'HARNESS_INSTALL_STATE_MANAGED_INSTALLED' ||
    harness.installState === 'HARNESS_INSTALL_STATE_ON_DEMAND_ENABLED'
  );
}

function resolveHarnessGroup(harness: HarnessInfo__Output): HarnessGroup__Output {
  if (harness.group && harness.group !== 'HARNESS_GROUP_UNSPECIFIED') {
    return harness.group;
  }
  const idLower = (harness.id || '').trim().toLowerCase();
  if (harness.isCustom || idLower.startsWith('custom:')) {
    return 'HARNESS_GROUP_CUSTOM';
  }
  if (
    NATIVE_PROVIDER_IDS.has(idLower) ||
    harness.kind === 'HARNESS_KIND_BAMBOO' ||
    harness.kind === 'HARNESS_KIND_PI' ||
    harness.kind === 'HARNESS_KIND_CLAUDE_CODE' ||
    harness.kind === 'HARNESS_KIND_CODEX'
  ) {
    return 'HARNESS_GROUP_NATIVE';
  }
  if (harness.kind === 'HARNESS_KIND_ANTIGRAVITY') {
    return 'HARNESS_GROUP_INTERNATIONAL';
  }
  return 'HARNESS_GROUP_OPEN_SOURCE';
}

interface CatalogGroupBucketProps {
  readonly groupId: string;
  readonly rowId: string;
  readonly focused: boolean;
  readonly title: string;
  readonly description: string;
  readonly items: readonly HarnessInfo__Output[];
  readonly configByProviderId: ReadonlyMap<string, HarnessConfigSummary__Output>;
  readonly updatesByProviderId: ReadonlyMap<string, HarnessCatalogVersionEntry__Output>;
  readonly onOpenAuth: (harness: HarnessInfo__Output) => void;
  readonly onMutated: () => void;
}

const CatalogGroupBucket: React.FC<CatalogGroupBucketProps> = ({
  groupId,
  rowId,
  focused,
  title,
  description,
  items,
  configByProviderId,
  updatesByProviderId,
  onOpenAuth,
  onMutated,
}) => {
  const [expandedCurated, setExpandedCurated] = React.useState(false);

  const visibleItems = React.useMemo(() => {
    const featured = items.filter((item) => item.tier !== 'HARNESS_CATALOG_TIER_CURATED');
    const promotedCurated = items.filter(
      (item) => item.tier === 'HARNESS_CATALOG_TIER_CURATED' && isInstalledCatalogHarness(item),
    );
    return [...featured, ...promotedCurated];
  }, [items]);
  const collapsedCurated = React.useMemo(
    () =>
      items.filter(
        (item) => item.tier === 'HARNESS_CATALOG_TIER_CURATED' && !isInstalledCatalogHarness(item),
      ),
    [items],
  );

  if (items.length === 0) return null;

  return (
    <section
      data-settings-row-id={rowId}
      data-slot={`settings-agents-group-${groupId}`}
      className={cn('space-y-3', focused && 'settings-row-focus-pulse rounded-xl')}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-0.5">
        <div className="flex items-baseline gap-2">
          <h3 className="text-[13.5px] font-semibold tracking-[-0.01em] text-foreground">
            {title}
          </h3>
          <span className="font-mono text-[11.5px] text-muted-foreground/80 tabular">
            · {items.length}
          </span>
        </div>
        <p className="text-[12px] text-muted-foreground/80">{description}</p>
      </div>

      {visibleItems.length > 0 ? (
        <div
          data-slot={`settings-agents-grid-${groupId}`}
          className="grid grid-cols-1 gap-2.5 lg:grid-cols-2"
        >
          {visibleItems.map((harness) => (
            <AcpProviderCard
              key={harness.id}
              harness={harness}
              configEntry={configByProviderId.get(harness.id.toLowerCase()) ?? null}
              catalogUpdate={updatesByProviderId.get(harness.id.toLowerCase()) ?? null}
              onOpenAuth={onOpenAuth}
              onMutated={onMutated}
            />
          ))}
        </div>
      ) : null}

      {collapsedCurated.length > 0 ? (
        <div className="pt-0.5">
          <button
            type="button"
            data-slot={`settings-agents-curated-toggle-${groupId}`}
            aria-expanded={expandedCurated}
            onClick={() => setExpandedCurated((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-medium text-muted-foreground tx-fast hover:bg-accent hover:text-foreground cursor-pointer"
          >
            <span>
              {expandedCurated
                ? `收起更多${title} (${collapsedCurated.length})`
                : `展开更多${title} (${collapsedCurated.length})`}
            </span>
            <ChevronDown
              className={cn(
                'size-3.5 transition-transform duration-150',
                expandedCurated && 'rotate-180',
              )}
              strokeWidth={1.75}
            />
          </button>

          {expandedCurated ? (
            <div className="mt-2.5 grid grid-cols-1 gap-2.5 lg:grid-cols-2">
              {collapsedCurated.map((harness) => (
                <AcpProviderCard
                  key={harness.id}
                  harness={harness}
                  configEntry={configByProviderId.get(harness.id.toLowerCase()) ?? null}
                  catalogUpdate={updatesByProviderId.get(harness.id.toLowerCase()) ?? null}
                  onOpenAuth={onOpenAuth}
                  onMutated={onMutated}
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
};

// ==============================
// 导出智能体引擎分区组件
// ==============================

/**
 * `[Renderer]` 设置大卡片「智能体与引擎」独立分区。
 */
export const AgentsEnginesSection: React.FC<AgentsEnginesSectionProps> = ({ focusRowId }) => {
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const harnesses = useConnectionStore((s) => s.connection.harnesses);
  const harnessesProbing = useConnectionStore((s) => s.harnessesProbing);
  const refreshHarnesses = useConnectionStore((s) => s.refreshHarnesses);
  const nodeKey = activeNodeId || endpointAddress || 'default';
  const openSettingsModal = useUiStore((s) => s.openSettingsModal);
  const pushToast = useUiStore((s) => s.pushToast);

  const [summary, setSummary] = React.useState<GetConfigSummaryResponse__Output | null>(null);
  const [summaryLoading, setSummaryLoading] = React.useState(false);
  const [checkingUpdates, setCheckingUpdates] = React.useState(false);
  const [catalogUpdates, setCatalogUpdates] = React.useState<
    readonly HarnessCatalogVersionEntry__Output[]
  >([]);

  const [authTarget, setAuthTarget] = React.useState<HarnessInfo__Output | null>(null);
  const [customDialogOpen, setCustomDialogOpen] = React.useState(false);
  const [editingCustom, setEditingCustom] = React.useState<CustomAcpProviderSummary__Output | null>(
    null,
  );

  const summaryGenRef = React.useRef(0);
  const activeNodeKeyRef = React.useRef(nodeKey);

  const fetchSummary = React.useCallback(async () => {
    const gen = ++summaryGenRef.current;
    const expectedNodeKey = activeNodeKeyRef.current;
    setSummaryLoading(true);
    try {
      const data = await getVerdorClient().getConfigSummary();
      if (summaryGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
      setSummary(data);
      useConnectionStore.getState().setConfigSummary(data);
    } catch {
      if (summaryGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
    } finally {
      if (summaryGenRef.current === gen && activeNodeKeyRef.current === expectedNodeKey) {
        setSummaryLoading(false);
      }
    }
  }, []);

  React.useEffect(() => {
    activeNodeKeyRef.current = nodeKey;
    summaryGenRef.current += 1;
    setSummary(null);
    setCatalogUpdates([]);
    void fetchSummary();
    return () => {
      summaryGenRef.current += 1;
    };
  }, [fetchSummary, nodeKey]);

  const handleConfigMutated = React.useCallback(
    (nextSummary?: GetConfigSummaryResponse__Output) => {
      if (nextSummary) {
        setSummary(nextSummary);
        useConnectionStore.getState().setConfigSummary(nextSummary);
      } else {
        void fetchSummary();
      }
      void refreshHarnesses(true).catch(() => {});
    },
    [fetchSummary, refreshHarnesses],
  );

  const handleCheckCatalogUpdates = React.useCallback(async () => {
    if (checkingUpdates) return;
    setCheckingUpdates(true);
    try {
      const res = await getVerdorClient().checkHarnessCatalogUpdates({ forceRefresh: true });
      const entries = res.entries ?? [];
      setCatalogUpdates(entries);
      const upgradableCount = entries.filter((e) => e.hasUpdate).length;
      if (upgradableCount > 0) {
        pushToast(`发现 ${upgradableCount} 款已托管助手有新版本可升级`);
      } else {
        pushToast('目录版本清单已更新，当前已安装的托管助手均为最新');
      }
      void refreshHarnesses(false).catch(() => {});
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '检查目录更新失败', 'error');
    } finally {
      setCheckingUpdates(false);
    }
  }, [checkingUpdates, pushToast, refreshHarnesses]);

  const handleGoAddProvider = React.useCallback(() => {
    openSettingsModal('models', 'settings-row-model-providers');
  }, [openSettingsModal]);

  const visibleHarnesses = React.useMemo(() => filterVisibleProviders(harnesses), [harnesses]);

  const configByProviderId = React.useMemo(() => {
    const map = new Map<string, HarnessConfigSummary__Output>();
    for (const cfg of summary?.harnesses ?? []) {
      const pid = (cfg.providerId || '').trim().toLowerCase();
      if (pid) {
        map.set(pid, cfg);
      }
    }
    return map;
  }, [summary?.harnesses]);

  const customMetaByProviderId = React.useMemo(() => {
    const map = new Map<string, CustomAcpProviderSummary__Output>();
    for (const item of summary?.customAcpProviders ?? []) {
      const pid = (item.providerId || `custom:${item.slug}`).trim().toLowerCase();
      map.set(pid, item);
    }
    return map;
  }, [summary?.customAcpProviders]);

  const updatesByProviderId = React.useMemo(() => {
    const map = new Map<string, HarnessCatalogVersionEntry__Output>();
    for (const entry of catalogUpdates) {
      if (entry.providerId) {
        map.set(entry.providerId.toLowerCase(), entry);
      }
    }
    return map;
  }, [catalogUpdates]);

  const grouped = React.useMemo(() => {
    const nativeExternal: HarnessInfo__Output[] = [];
    const international: HarnessInfo__Output[] = [];
    const domestic: HarnessInfo__Output[] = [];
    const openSource: HarnessInfo__Output[] = [];
    const customList: HarnessInfo__Output[] = [];
    const seenCustomIds = new Set<string>();

    for (const h of visibleHarnesses) {
      const idLower = (h.id || '').trim().toLowerCase();
      const group = resolveHarnessGroup(h);
      if (group === 'HARNESS_GROUP_CUSTOM' || h.isCustom || idLower.startsWith('custom:')) {
        customList.push(h);
        seenCustomIds.add(idLower);
      } else if (group === 'HARNESS_GROUP_NATIVE') {
        if (h.kind !== 'HARNESS_KIND_BAMBOO') {
          nativeExternal.push(h);
        }
      } else if (group === 'HARNESS_GROUP_INTERNATIONAL') {
        international.push(h);
      } else if (group === 'HARNESS_GROUP_DOMESTIC') {
        domestic.push(h);
      } else {
        openSource.push(h);
      }
    }

    // 补充配置摘要中已登记但尚未出现在探测结果中的自定义助手
    for (const meta of summary?.customAcpProviders ?? []) {
      const pid = (meta.providerId || `custom:${meta.slug}`).trim();
      const pidLower = pid.toLowerCase();
      if (seenCustomIds.has(pidLower)) continue;
      seenCustomIds.add(pidLower);
      customList.push({
        kind: 'HARNESS_KIND_ACP',
        id: pid,
        displayName: meta.displayName || meta.slug,
        available: Boolean(meta.enabled),
        version: '',
        unavailableReason: meta.enabled ? '' : '已停用',
        capabilities: null,
        protocol: 'acp',
        group: 'HARNESS_GROUP_CUSTOM',
        tier: 'HARNESS_CATALOG_TIER_FEATURED',
        iconKey: '',
        installState: meta.enabled
          ? 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED'
          : 'HARNESS_INSTALL_STATE_DISABLED',
        authState: 'HARNESS_AUTH_STATE_UNKNOWN',
        authMethods: [],
        supportsLogout: false,
        isCustom: true,
        installHint: '',
        homepageUrl: '',
        supportsOnDemandLaunch: false,
        onDemandRunner: '',
        resolvedBinary: meta.command,
        installedSource: 'custom',
        supportsManagedInstall: false,
        managedVersion: '',
        latestRegistryVersion: '',
        hasSystemBinary: true,
      });
    }

    return { nativeExternal, international, domestic, openSource, customList };
  }, [summary?.customAcpProviders, visibleHarnesses]);

  const handleAcpMutated = React.useCallback(() => {
    handleConfigMutated();
  }, [handleConfigMutated]);

  const handleAuthDialogOpenChange = React.useCallback((nextOpen: boolean) => {
    if (!nextOpen) setAuthTarget(null);
  }, []);

  const handleOpenAddCustom = React.useCallback(() => {
    setEditingCustom(null);
    setCustomDialogOpen(true);
  }, []);

  const handleOpenEditCustom = React.useCallback((meta: CustomAcpProviderSummary__Output) => {
    setEditingCustom(meta);
    setCustomDialogOpen(true);
  }, []);

  const installedSummaryCount = React.useMemo(
    () => visibleHarnesses.filter((h) => h.available || isInstalledCatalogHarness(h)).length,
    [visibleHarnesses],
  );
  const upgradableSummaryCount = React.useMemo(
    () => catalogUpdates.filter((entry) => entry.hasUpdate).length,
    [catalogUpdates],
  );

  return (
    <div
      data-slot="settings-section-agents"
      aria-label="智能体与引擎"
      className="flex flex-col gap-6"
    >
      {/* 顶部极简生态摘要与批量动作栏（无外层套娃卡片） */}
      <div
        data-slot="settings-agents-toolbar"
        className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3.5"
      >
        <div className="flex flex-wrap items-center gap-2.5 text-[12.5px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
            <span>已就绪 · {installedSummaryCount}</span>
          </span>
          {upgradableSummaryCount > 0 ? (
            <span className="rounded-md border border-amber/35 bg-amber/10 px-2 py-0.5 text-[11.5px] font-medium text-amber">
              {upgradableSummaryCount} 个可更新
            </span>
          ) : (
            <span className="text-[12px] text-muted-foreground/80">
              优先复用本机已安装助手，支持托管安装与统一登录
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AsyncActionButton
            variant="outline"
            size="sm"
            data-slot="settings-agents-check-updates"
            loading={checkingUpdates}
            loadingText="检查中…"
            onClick={handleCheckCatalogUpdates}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
            检查更新
          </AsyncActionButton>
          <AsyncActionButton
            variant="outline"
            size="sm"
            loading={harnessesProbing}
            loadingText="探测中…"
            onClick={async () => {
              await refreshHarnesses(true);
            }}
          >
            重新探测
          </AsyncActionButton>
          <Button
            type="button"
            size="sm"
            data-slot="settings-agents-add-custom"
            onClick={handleOpenAddCustom}
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
            添加自定义助手
          </Button>
        </div>
      </div>

      {/* 分区一：幽篁内置与原生引擎 */}
      <BambooControlCard
        key={`bamboo-${nodeKey}`}
        nodeKey={nodeKey}
        summary={summary}
        loading={summaryLoading}
        focused={focusRowId === 'settings-row-bamboo-control'}
        onOpenAddProvider={handleGoAddProvider}
        onConfigMutated={handleConfigMutated}
      />

      {grouped.nativeExternal.length > 0 ? (
        <section
          data-settings-row-id="settings-row-agents-native"
          data-slot="settings-agents-group-native"
          className={cn(
            'space-y-3',
            focusRowId === 'settings-row-agents-native' && 'settings-row-focus-pulse rounded-xl',
          )}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-0.5">
            <div className="flex items-baseline gap-2">
              <h3 className="text-[13.5px] font-semibold tracking-[-0.01em] text-foreground">
                幽篁原生适配引擎
              </h3>
              <span className="font-mono text-[11.5px] text-muted-foreground/80 tabular">
                · {grouped.nativeExternal.length}
              </span>
            </div>
            <p className="text-[12px] text-muted-foreground/80">
              直连本机编码引擎，提供完整工具审批与运行态协同体验
            </p>
          </div>
          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
            {grouped.nativeExternal.map((harness) => (
              <AcpProviderCard
                key={harness.id}
                harness={harness}
                configEntry={configByProviderId.get(harness.id.toLowerCase()) ?? null}
                catalogUpdate={updatesByProviderId.get(harness.id.toLowerCase()) ?? null}
                onOpenAuth={setAuthTarget}
                onMutated={handleAcpMutated}
              />
            ))}
          </div>
        </section>
      ) : null}

      {/* 分区二：国际编码助手 */}
      <CatalogGroupBucket
        groupId="international"
        rowId="settings-row-agents-international"
        focused={focusRowId === 'settings-row-agents-international'}
        title="国际编码助手"
        description="支持本机优先探测、一键托管安装与统一登录认证"
        items={grouped.international}
        configByProviderId={configByProviderId}
        updatesByProviderId={updatesByProviderId}
        onOpenAuth={setAuthTarget}
        onMutated={handleAcpMutated}
      />

      {/* 分区三：国内编码助手 */}
      <CatalogGroupBucket
        groupId="domestic"
        rowId="settings-row-agents-domestic"
        focused={focusRowId === 'settings-row-agents-domestic'}
        title="国内编码助手"
        description="精选主流国产编程助手，开箱即用并支持独立托管升级"
        items={grouped.domestic}
        configByProviderId={configByProviderId}
        updatesByProviderId={updatesByProviderId}
        onOpenAuth={setAuthTarget}
        onMutated={handleAcpMutated}
      />

      {/* 分区四：开源编码助手 */}
      <CatalogGroupBucket
        groupId="open-source"
        rowId="settings-row-agents-open-source"
        focused={focusRowId === 'settings-row-agents-open-source'}
        title="开源编码助手"
        description="社区活跃的多模型开源编码助手，支持自定义模型与工具生态"
        items={grouped.openSource}
        configByProviderId={configByProviderId}
        updatesByProviderId={updatesByProviderId}
        onOpenAuth={setAuthTarget}
        onMutated={handleAcpMutated}
      />

      {/* 分区五：自定义外部助手 */}
      <section
        data-settings-row-id="settings-row-agents-custom"
        data-slot="settings-agents-group-custom"
        className={cn(
          'space-y-3',
          focusRowId === 'settings-row-agents-custom' && 'settings-row-focus-pulse rounded-xl',
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div className="flex items-baseline gap-2">
            <h3 className="text-[13.5px] font-semibold tracking-[-0.01em] text-foreground">
              自定义外部助手
            </h3>
            <span className="font-mono text-[11.5px] text-muted-foreground/80 tabular">
              · {grouped.customList.length}
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-slot="settings-agents-custom-add-btn"
            onClick={handleOpenAddCustom}
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
            添加自定义助手
          </Button>
        </div>

        {grouped.customList.length === 0 ? (
          <EmptyState
            compact
            bordered
            title="尚未添加自定义外部助手"
            description="点击右上角「添加自定义助手」，填写启动命令、参数与可选环境变量即可接入。"
          />
        ) : (
          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
            {grouped.customList.map((harness) => (
              <AcpProviderCard
                key={harness.id}
                harness={harness}
                configEntry={configByProviderId.get(harness.id.toLowerCase()) ?? null}
                customMeta={customMetaByProviderId.get(harness.id.toLowerCase()) ?? null}
                onOpenAuth={setAuthTarget}
                onEditCustom={handleOpenEditCustom}
                onMutated={handleAcpMutated}
              />
            ))}
          </div>
        )}
      </section>

      {/* 外部智能体隔离模式对比卡片 + 实时配置面板 */}
      <SettingsGroupCard
        rowId="settings-row-harnesses-isolation"
        focused={focusRowId === 'settings-row-harnesses-isolation'}
        dataSlot="settings-harnesses-isolation-card"
      >
        <div className="space-y-4 p-4">
          <div
            data-slot="settings-isolation-compare-cards"
            className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
          >
            <div className="rounded-lg border border-primary/25 bg-primary/5 p-3">
              <div className="flex items-center gap-2 text-[12.5px] font-medium text-foreground">
                <ShieldCheck className="size-3.5 text-primary" strokeWidth={1.75} aria-hidden="true" />
                <span>Verdor 托管接管（推荐）</span>
              </div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                屏蔽外部引擎杂乱的全局技能与 MCP 配置，统一由幽篁下发，同时保留账号登录态。
              </p>
            </div>
            <div className="rounded-lg border border-border bg-secondary/45 p-3">
              <div className="flex items-center gap-2 text-[12.5px] font-medium text-foreground">
                <Shuffle className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                <span>透传引擎原有配置</span>
              </div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                完全沿用外部引擎在本机已有的个人配置文件与扩展环境，适合保留既有习惯。
              </p>
            </div>
          </div>

          <HarnessIsolationPanel key={nodeKey} />
        </div>
      </SettingsGroupCard>

      {/* 智能体能力对比矩阵 */}
      <SettingsGroupCard
        rowId="settings-row-harnesses-matrix"
        focused={focusRowId === 'settings-row-harnesses-matrix'}
        dataSlot="settings-harnesses-matrix-card"
      >
        <div className="p-4">
          <HarnessMatrixView key={nodeKey} />
        </div>
      </SettingsGroupCard>

      {/* 统一流式认证弹窗 */}
      <AcpAuthDialog
        open={authTarget !== null}
        onOpenChange={handleAuthDialogOpenChange}
        providerId={authTarget?.id ?? ''}
        displayName={authTarget?.displayName || authTarget?.id || ''}
        iconKey={authTarget?.iconKey}
        harnessKind={authTarget?.kind}
        authMethods={authTarget?.authMethods ?? EMPTY_AUTH_METHODS}
        onAuthCompleted={handleAcpMutated}
      />

      {/* 自定义外部助手新增/编辑弹窗 */}
      <CustomAcpProviderDialog
        open={customDialogOpen}
        onOpenChange={setCustomDialogOpen}
        initialProvider={editingCustom}
        onSaved={handleAcpMutated}
      />
    </div>
  );
};
AgentsEnginesSection.displayName = 'AgentsEnginesSection';
