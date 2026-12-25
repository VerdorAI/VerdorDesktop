/**
 * `[Renderer]` 设置页面「智能体引擎」独立分区（`scope: 'device'`）。
 *
 * @remarks
 * 按三段精简分组组织编码引擎与外部助手：
 * 1. 幽篁原生适配引擎（Pi / Claude Code / Codex）；
 * 2. 其他助手（统一汇总所有外部目录助手，已安装与精选置顶，更多折叠展开）；
 * 3. 自定义外部助手（支持增删改，仅展示脱敏 `envKeys`）。
 */

import * as React from 'react';
import { ChevronDown, Plus, RefreshCw } from 'lucide-react';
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
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { getSettingsScopedClient, useSettingsTargetDevice } from '../settingsTargetNode';
import { AcpAuthDialog } from '../components/AcpAuthDialog';
import { AcpProviderCard } from '../components/AcpProviderCard';
import { CustomAcpProviderDialog } from '../components/CustomAcpProviderDialog';
import { EngineDetailView } from '../components/EngineDetailView';
import { SettingsSectionDivider } from '../components/SettingRow';
import {
  parseEngineModelRowId,
  useModelRegistryOverview,
} from '../hooks/useModelRegistryOverview';
import { useSettingsInnerEscape } from '../SettingsModal';

// ==============================
// 导出属性契约与辅助分组函数
// ==============================

/** {@link AgentsEnginesSection} 组件输入属性。 */
export interface AgentsEnginesSectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
  /** 可选：进入或退出二级引擎详情页时的状态通知回调（供外层隐藏重复一级标题）。 */
  readonly onDetailActiveChange?: (active: boolean) => void;
}

const NATIVE_PROVIDER_IDS = new Set(['bamboo', 'antigravity', 'pi', 'claude-code', 'claude_code', 'codex']);

const EMPTY_AUTH_METHODS: readonly HarnessAuthMethod__Output[] = [];

function normalizeEngineIdKey(id: string): string {
  const clean = (id || '').trim().toLowerCase();
  return clean === 'claude_code' ? 'claude-code' : clean;
}

function getUnmatchedModelCountForHarness(
  counts: ReadonlyMap<string, number>,
  providerId: string,
): number {
  const norm = normalizeEngineIdKey(providerId);
  if (!norm) return 0;
  return counts.get(norm) ?? (norm === 'claude-code' ? (counts.get('claude_code') ?? 0) : 0);
}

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
  readonly unregisteredCountByProvider: ReadonlyMap<string, number>;
  readonly onOpenAuth: (harness: HarnessInfo__Output) => void;
  readonly onOpenDetail: (harness: HarnessInfo__Output) => void;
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
  unregisteredCountByProvider,
  onOpenAuth,
  onOpenDetail,
  onMutated,
}) => {
  const { t } = useAppTranslation('settings');
  const [expandedCurated, setExpandedCurated] = React.useState(false);

  const visibleItems = React.useMemo(() => {
    const installed: HarnessInfo__Output[] = [];
    const featuredUninstalled: HarnessInfo__Output[] = [];
    for (const item of items) {
      if (isInstalledCatalogHarness(item) || item.available) {
        installed.push(item);
      } else if (item.tier !== 'HARNESS_CATALOG_TIER_CURATED') {
        featuredUninstalled.push(item);
      }
    }
    return [...installed, ...featuredUninstalled];
  }, [items]);
  const collapsedCurated = React.useMemo(
    () =>
      items.filter(
        (item) =>
          item.tier === 'HARNESS_CATALOG_TIER_CURATED' &&
          !isInstalledCatalogHarness(item) &&
          !item.available,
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
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h3 className="text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
            {title}
          </h3>
          <span className="font-mono text-[11.5px] text-muted-foreground/80 tabular">
            · {items.length}
          </span>
        </div>
        <p className="text-[12.5px] text-muted-foreground">{description}</p>
      </div>

      {visibleItems.length > 0 ? (
        <div
          data-slot={`settings-agents-grid-${groupId}`}
          className="grid grid-cols-1 gap-2"
        >
          {visibleItems.map((harness) => (
            <AcpProviderCard
              key={harness.id}
              harness={harness}
              configEntry={configByProviderId.get(harness.id.toLowerCase()) ?? null}
              catalogUpdate={updatesByProviderId.get(harness.id.toLowerCase()) ?? null}
              unmatchedModelCount={getUnmatchedModelCountForHarness(
                unregisteredCountByProvider,
                harness.id,
              )}
              onOpenAuth={onOpenAuth}
              onOpenDetail={onOpenDetail}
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
                ? t('sections.agents.collapseCurated', { title, count: collapsedCurated.length })
                : t('sections.agents.expandCurated', { title, count: collapsedCurated.length })}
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
            <div className="mt-2 grid grid-cols-1 gap-2">
              {collapsedCurated.map((harness) => (
                <AcpProviderCard
                  key={harness.id}
                  harness={harness}
                  configEntry={configByProviderId.get(harness.id.toLowerCase()) ?? null}
                  catalogUpdate={updatesByProviderId.get(harness.id.toLowerCase()) ?? null}
                  unmatchedModelCount={getUnmatchedModelCountForHarness(
                    unregisteredCountByProvider,
                    harness.id,
                  )}
                  onOpenAuth={onOpenAuth}
                  onOpenDetail={onOpenDetail}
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
export const AgentsEnginesSection: React.FC<AgentsEnginesSectionProps> = ({
  focusRowId,
  onDetailActiveChange,
}) => {
  const { t } = useAppTranslation('settings');
  const { targetNodeId, harnesses, nodeKey } = useSettingsTargetDevice();
  const harnessesProbing = useConnectionStore((s) => s.harnessesProbing);
  const refreshHarnesses = useConnectionStore((s) => s.refreshHarnesses);
  const pushToast = useUiStore((s) => s.pushToast);
  const storeFocusRowId = useUiStore((s) => s.settingsFocusRowId);

  const { unregisteredCountByProvider } = useModelRegistryOverview(nodeKey);

  const incomingFocusRowId = focusRowId || storeFocusRowId || null;
  const parsedIncomingDeepLink = React.useMemo(
    () => parseEngineModelRowId(incomingFocusRowId),
    [incomingFocusRowId],
  );

  const [summary, setSummary] = React.useState<GetConfigSummaryResponse__Output | null>(null);
  const [checkingUpdates, setCheckingUpdates] = React.useState(false);
  const [catalogUpdates, setCatalogUpdates] = React.useState<
    readonly HarnessCatalogVersionEntry__Output[]
  >([]);

  const [activeEngineId, setActiveEngineId] = React.useState<string | null>(
    () => parsedIncomingDeepLink?.engineId ?? null,
  );
  const [focusModelId, setFocusModelId] = React.useState<string | null>(
    () => parsedIncomingDeepLink?.modelId ?? null,
  );
  const lastAppliedDeepLinkRef = React.useRef<string | null>(
    parsedIncomingDeepLink ? incomingFocusRowId : null,
  );

  React.useEffect(() => {
    if (!incomingFocusRowId || !parsedIncomingDeepLink) return;
    if (lastAppliedDeepLinkRef.current === incomingFocusRowId) return;
    lastAppliedDeepLinkRef.current = incomingFocusRowId;
    setActiveEngineId(parsedIncomingDeepLink.engineId);
    setFocusModelId(parsedIncomingDeepLink.modelId);
  }, [incomingFocusRowId, parsedIncomingDeepLink]);
  const [authTarget, setAuthTarget] = React.useState<{
    readonly harness: HarnessInfo__Output;
    readonly accountId?: string;
    readonly accountLabel?: string;
  } | null>(null);
  const [customDialogOpen, setCustomDialogOpen] = React.useState(false);
  const [editingCustom, setEditingCustom] = React.useState<CustomAcpProviderSummary__Output | null>(
    null,
  );

  React.useEffect(() => {
    onDetailActiveChange?.(activeEngineId !== null);
    return () => {
      onDetailActiveChange?.(false);
    };
  }, [activeEngineId, onDetailActiveChange]);

  useSettingsInnerEscape(activeEngineId !== null, () => {
    setActiveEngineId(null);
    setFocusModelId(null);
  });

  const summaryGenRef = React.useRef(0);
  const activeNodeKeyRef = React.useRef(nodeKey);
  const targetNodeIdRef = React.useRef(targetNodeId);
  targetNodeIdRef.current = targetNodeId;

  const fetchSummary = React.useCallback(async () => {
    const gen = ++summaryGenRef.current;
    const expectedNodeKey = activeNodeKeyRef.current;
    const targetId = targetNodeIdRef.current;
    try {
      const data = await getSettingsScopedClient(targetId).getConfigSummary();
      if (summaryGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
      setSummary(data);
      useConnectionStore.getState().setConfigSummary(data, targetId ?? undefined);
    } catch {
      if (summaryGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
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
      const targetId = targetNodeIdRef.current;
      if (nextSummary) {
        setSummary(nextSummary);
        useConnectionStore.getState().setConfigSummary(nextSummary, targetId ?? undefined);
      } else {
        void fetchSummary();
      }
      void refreshHarnesses(true, targetId ?? undefined).catch(() => {});
    },
    [fetchSummary, refreshHarnesses],
  );

  const handleCheckCatalogUpdates = React.useCallback(async () => {
    if (checkingUpdates) return;
    const targetId = targetNodeIdRef.current;
    setCheckingUpdates(true);
    try {
      const res = await getSettingsScopedClient(targetId).checkHarnessCatalogUpdates({
        forceRefresh: true,
      });
      const entries = res.entries ?? [];
      setCatalogUpdates(entries);
      const upgradableCount = entries.filter((e) => e.hasUpdate).length;
      if (upgradableCount > 0) {
        pushToast(t('sections.agents.updatesFoundToast', { count: upgradableCount }));
      } else {
        pushToast(t('sections.agents.updatesUpToDateToast'));
      }
      void refreshHarnesses(false, targetId ?? undefined).catch(() => {});
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : t('sections.agents.checkUpdatesFailedToast'),
        'error',
      );
    } finally {
      setCheckingUpdates(false);
    }
  }, [checkingUpdates, pushToast, refreshHarnesses, t]);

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
    const otherAssistants: HarnessInfo__Output[] = [];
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
      } else {
        otherAssistants.push(h);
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
        unavailableReason: meta.enabled ? '' : t('sections.agents.disabledReason'),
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
        multiAccountSupport: 'HARNESS_MULTI_ACCOUNT_SUPPORT_UNSUPPORTED',
        defaultAccountId: 'default',
        accounts: [],
      });
    }

    return { nativeExternal, otherAssistants, customList };
  }, [summary?.customAcpProviders, t, visibleHarnesses]);

  const allDisplayHarnesses = React.useMemo(
    () => [...grouped.nativeExternal, ...grouped.otherAssistants, ...grouped.customList],
    [grouped.customList, grouped.nativeExternal, grouped.otherAssistants],
  );

  const activeEngine = React.useMemo(() => {
    if (!activeEngineId) return null;
    const targetNorm = normalizeEngineIdKey(activeEngineId);
    return allDisplayHarnesses.find((h) => normalizeEngineIdKey(h.id) === targetNorm) ?? null;
  }, [activeEngineId, allDisplayHarnesses]);

  const handleOpenDetail = React.useCallback((harness: HarnessInfo__Output) => {
    setActiveEngineId(harness.id);
    setFocusModelId(null);
  }, []);

  const handleBackFromDetail = React.useCallback(() => {
    setActiveEngineId(null);
    setFocusModelId(null);
  }, []);

  const handleOpenAuth = React.useCallback(
    (
      harness: HarnessInfo__Output,
      account?: { readonly accountId: string; readonly label: string },
    ) => {
      setAuthTarget({
        harness,
        accountId: account?.accountId,
        accountLabel: account?.label,
      });
    },
    [],
  );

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

  if (activeEngine) {
    const engineIdLower = activeEngine.id.toLowerCase();
    return (
      <div data-slot="settings-section-agents" aria-label={t('sections.agents.detailAriaLabel')}>
        <EngineDetailView
          harness={activeEngine}
          configEntry={configByProviderId.get(engineIdLower) ?? null}
          customMeta={customMetaByProviderId.get(engineIdLower) ?? null}
          catalogUpdate={updatesByProviderId.get(engineIdLower) ?? null}
          focusModelId={focusModelId}
          onBack={handleBackFromDetail}
          onOpenAuth={handleOpenAuth}
          onEditCustom={handleOpenEditCustom}
          onMutated={handleAcpMutated}
        />

        <AcpAuthDialog
          open={authTarget !== null}
          onOpenChange={handleAuthDialogOpenChange}
          providerId={authTarget?.harness.id ?? ''}
          displayName={authTarget?.harness.displayName || authTarget?.harness.id || ''}
          iconKey={authTarget?.harness.iconKey}
          harnessKind={authTarget?.harness.kind}
          accountId={authTarget?.accountId}
          accountLabel={authTarget?.accountLabel}
          authMethods={authTarget?.harness.authMethods ?? EMPTY_AUTH_METHODS}
          onAuthCompleted={handleAcpMutated}
        />

        <CustomAcpProviderDialog
          open={customDialogOpen}
          onOpenChange={setCustomDialogOpen}
          initialProvider={editingCustom}
          onSaved={handleAcpMutated}
        />
      </div>
    );
  }

  return (
    <div
      data-slot="settings-section-agents"
      aria-label={t('sections.agents.ariaLabel')}
      className="flex flex-col gap-6"
    >
      {/* 顶部极简生态摘要与批量动作栏（无外层套娃卡片） */}
      <div
        data-slot="settings-agents-toolbar"
        className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3.5"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2.5 text-[12.5px] text-muted-foreground">
          <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-foreground">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
            <span>{t('sections.agents.readySummary', { count: installedSummaryCount })}</span>
          </span>
          {upgradableSummaryCount > 0 ? (
            <span className="rounded-md border border-amber/35 bg-amber/10 px-2 py-0.5 text-[11.5px] font-medium text-amber">
              {t('sections.agents.upgradableBadge', { count: upgradableSummaryCount })}
            </span>
          ) : (
            <span className="text-[12px] text-muted-foreground/80">
              {t('sections.agents.toolbarHint')}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AsyncActionButton
            variant="outline"
            size="sm"
            data-slot="settings-agents-check-updates"
            loading={checkingUpdates}
            loadingText={t('sections.agents.checkingUpdates')}
            onClick={handleCheckCatalogUpdates}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
            {t('sections.agents.checkUpdates')}
          </AsyncActionButton>
          <AsyncActionButton
            variant="outline"
            size="sm"
            loading={harnessesProbing}
            loadingText={t('sections.agents.probing')}
            onClick={async () => {
              await refreshHarnesses(true);
            }}
          >
            {t('sections.agents.reprobe')}
          </AsyncActionButton>
          <Button
            type="button"
            size="sm"
            data-slot="settings-agents-add-custom"
            onClick={handleOpenAddCustom}
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
            {t('sections.agents.addCustom')}
          </Button>
        </div>
      </div>

      {/* 分区一：幽篁原生适配引擎 */}
      {grouped.nativeExternal.length > 0 ? (
        <section
          data-settings-row-id="settings-row-agents-native"
          data-slot="settings-agents-group-native"
          className={cn(
            'space-y-3',
            focusRowId === 'settings-row-agents-native' && 'settings-row-focus-pulse rounded-xl',
          )}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <h3 className="text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
                {t('sections.agents.nativeTitle')}
              </h3>
              <span className="font-mono text-[11.5px] text-muted-foreground/80 tabular">
                · {grouped.nativeExternal.length}
              </span>
            </div>
            <p className="text-[12.5px] text-muted-foreground">
              {t('sections.agents.nativeDescription')}
            </p>
          </div>
          <div className="grid grid-cols-1 gap-2">
            {grouped.nativeExternal.map((harness) => (
              <AcpProviderCard
                key={harness.id}
                harness={harness}
                configEntry={configByProviderId.get(harness.id.toLowerCase()) ?? null}
                catalogUpdate={updatesByProviderId.get(harness.id.toLowerCase()) ?? null}
                unmatchedModelCount={getUnmatchedModelCountForHarness(
                  unregisteredCountByProvider,
                  harness.id,
                )}
                onOpenAuth={handleOpenAuth}
                onOpenDetail={handleOpenDetail}
                onMutated={handleAcpMutated}
              />
            ))}
          </div>
        </section>
      ) : null}

      {/* 分区二：其他助手（不再区分国际 / 国内 / 开源） */}
      {grouped.nativeExternal.length > 0 && grouped.otherAssistants.length > 0 ? (
        <SettingsSectionDivider />
      ) : null}
      <CatalogGroupBucket
        groupId="others"
        rowId="settings-row-agents-others"
        focused={focusRowId === 'settings-row-agents-others'}
        title={t('sections.agents.othersTitle')}
        description={t('sections.agents.othersDescription')}
        items={grouped.otherAssistants}
        configByProviderId={configByProviderId}
        updatesByProviderId={updatesByProviderId}
        unregisteredCountByProvider={unregisteredCountByProvider}
        onOpenAuth={handleOpenAuth}
        onOpenDetail={handleOpenDetail}
        onMutated={handleAcpMutated}
      />

      {grouped.nativeExternal.length > 0 || grouped.otherAssistants.length > 0 ? (
        <SettingsSectionDivider />
      ) : null}

      {/* 分区三：自定义外部助手 */}
      <section
        data-settings-row-id="settings-row-agents-custom"
        data-slot="settings-agents-group-custom"
        className={cn(
          'space-y-3',
          focusRowId === 'settings-row-agents-custom' && 'settings-row-focus-pulse rounded-xl',
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <h3 className="text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
              {t('sections.agents.customTitle')}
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
            {t('sections.agents.addCustom')}
          </Button>
        </div>

        {grouped.customList.length === 0 ? (
          <EmptyState
            compact
            bordered
            title={t('sections.agents.customEmptyTitle')}
            description={t('sections.agents.customEmptyDescription')}
          />
        ) : (
          <div className="grid grid-cols-1 gap-2">
            {grouped.customList.map((harness) => (
              <AcpProviderCard
                key={harness.id}
                harness={harness}
                configEntry={configByProviderId.get(harness.id.toLowerCase()) ?? null}
                customMeta={customMetaByProviderId.get(harness.id.toLowerCase()) ?? null}
                unmatchedModelCount={getUnmatchedModelCountForHarness(
                  unregisteredCountByProvider,
                  harness.id,
                )}
                onOpenAuth={handleOpenAuth}
                onOpenDetail={handleOpenDetail}
                onEditCustom={handleOpenEditCustom}
                onMutated={handleAcpMutated}
              />
            ))}
          </div>
        )}
      </section>

      {/* 统一流式认证弹窗 */}
      <AcpAuthDialog
        open={authTarget !== null}
        onOpenChange={handleAuthDialogOpenChange}
        providerId={authTarget?.harness.id ?? ''}
        displayName={authTarget?.harness.displayName || authTarget?.harness.id || ''}
        iconKey={authTarget?.harness.iconKey}
        harnessKind={authTarget?.harness.kind}
        accountId={authTarget?.accountId}
        accountLabel={authTarget?.accountLabel}
        authMethods={authTarget?.harness.authMethods ?? EMPTY_AUTH_METHODS}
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
