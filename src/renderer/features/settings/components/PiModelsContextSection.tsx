/**
 * `[Renderer]` Pi Coding Agent 详情页只读「本机模型与上下文映射」区块（`design/0069`）。
 *
 * @remarks
 * 嵌入 {@link EngineDetailView}（仅当引擎为 `pi` 时挂载）：
 * - 调用 `getHarnessThirdPartyModels({ providerId: 'pi' })` 只读扫描宿主机 Pi 模型配置文件，
 *   并融合 {@link useModelRegistryOverview} 中属于 `pi` 的近期会话观测模型与已登记映射；
 * - 所有「选择映射」与「填写上限」均经 `upsertModelCatalogBinding` / `deleteModelCatalogBinding`
 *   持久化至幽篁配置，绝不改动宿主机本机 Pi 配置文件；
 * - 支持深链 `focusModelId`（兼容 `<subProvider>/<modelId>` 与裸 `<modelId>`）自动补滚与短暂高亮，
 *   以及多节点切换防串写与旧版后台服务 `UNIMPLEMENTED` 优雅降级。
 */

import * as React from 'react';
import {
  AlertTriangle,
  FileCode2,
  Link2,
  Pencil,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type {
  HarnessThirdPartyModelsConfig__Output,
  ModelCatalogBinding__Output,
  ModelCatalogCandidate__Output,
  UnregisteredModelEntry__Output,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { formatContextBadgeText } from '@/features/composer/providerCatalog';
import { invalidateModelMetadataCatalog } from '@/features/composer/useModelMetadataCatalog';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import {
  buildEngineModelRowId,
  invalidateModelRegistryOverview,
  useModelRegistryOverview,
} from '../hooks/useModelRegistryOverview';
import { InlineContextWindowEditor } from './InlineContextWindowEditor';
import { ModelCatalogMatchPopover } from './ModelCatalogMatchPopover';
import {
  formatLocalizedModelContextMatchSource,
  isConfigRpcUnimplemented,
  type SettingsTranslateFn,
} from './modelProviderUtils';
import { SettingsGroupCard } from './SettingRow';

// ==============================
// 导出属性契约与纯融合辅助
// ==============================

/** {@link PiModelsContextSection} 组件输入属性。 */
export interface PiModelsContextSectionProps {
  /** 可选：来自底栏或外部深链定位的目标模型 ID（加载完成后自动滚动并短暂柔和高亮）。 */
  readonly focusModelId?: string | null;
  /** 映射或上限保存/清除后的刷新回调。 */
  readonly onMutated: () => void;
}

/** 归一化后的单条 Pi 模型上下文展示条目。 */
export interface PiModelContextItem {
  readonly key: string;
  readonly modelId: string;
  readonly displayName: string;
  readonly subProviderId: string;
  readonly nativeContextWindow: number;
  readonly effectiveContextWindow: number;
  readonly catalogRef: string;
  readonly matchSource: string;
  readonly cachedDisplayName: string;
  readonly bindingId: string;
  readonly recommended: readonly ModelCatalogCandidate__Output[];
  readonly sourceLabels: readonly string[];
  readonly origin: 'native' | 'observed';
}

function parsePositiveTokens(raw?: string | number | null): number {
  const n = typeof raw === 'number' ? raw : Number(raw ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

function normalizeScopeId(raw?: string | null): string {
  const clean = (raw ?? '').trim().toLowerCase();
  return clean === 'claude_code' ? 'claude-code' : clean;
}

function normalizeBindingAccount(raw?: string | null): string {
  const clean = (raw ?? '').trim().toLowerCase();
  return !clean || clean === 'default' ? '' : clean;
}

/**
 * 判断深链 `focusModelId` 是否匹配某条 Pi 模型记录（兼容 `<subProvider>/<modelId>` 与裸 `<modelId>`）。
 */
export function matchesPiFocusModelId(
  item: Pick<PiModelContextItem, 'modelId' | 'subProviderId'>,
  focusModelId?: string | null,
): boolean {
  const target = (focusModelId ?? '').trim().toLowerCase();
  if (!target) return false;
  const midLower = item.modelId.trim().toLowerCase();
  if (midLower === target) return true;
  const subLower = item.subProviderId.trim().toLowerCase();
  if (subLower && `${subLower}/${midLower}` === target) return true;
  const slashIdx = target.indexOf('/');
  if (slashIdx > 0 && slashIdx < target.length - 1) {
    const bareTarget = target.slice(slashIdx + 1).trim();
    if (bareTarget && bareTarget === midLower) return true;
  }
  return false;
}

function findPiBindingForModel(
  bindings: readonly ModelCatalogBinding__Output[],
  modelId: string,
  subProviderId = '',
): ModelCatalogBinding__Output | null {
  const midLower = modelId.trim().toLowerCase();
  const compositeLower = subProviderId.trim()
    ? `${subProviderId.trim().toLowerCase()}/${midLower}`
    : '';
  let compositeFallback: ModelCatalogBinding__Output | null = null;
  for (const b of bindings) {
    if (normalizeScopeId(b.scopeProviderId) !== 'pi') continue;
    if (normalizeBindingAccount(b.accountId) !== '') continue;
    const bModel = (b.modelId || '').trim().toLowerCase();
    if (bModel === midLower) return b;
    if (compositeLower && bModel === compositeLower) {
      compositeFallback = b;
    }
  }
  return compositeFallback;
}

/**
 * 将 `getHarnessThirdPartyModels({ providerId: 'pi' })` 原生扫描结果与概览接口中的
 * `pi` 近期会话观测模型及已登记映射合并为无重复的「本机配置」与「近期会话使用」双分组列表。
 */
export function mergePiModelsWithOverview(
  config: HarnessThirdPartyModelsConfig__Output | null,
  unregisteredPi: readonly UnregisteredModelEntry__Output[],
  registeredBindings: readonly ModelCatalogBinding__Output[],
  t?: SettingsTranslateFn,
): {
  readonly nativeItems: readonly PiModelContextItem[];
  readonly observedItems: readonly PiModelContextItem[];
} {
  const registeredSourceLabel = t
    ? t('components.piModels.registeredBindingSourceLabel')
    : String(
        rendererI18n.t('components.piModels.registeredBindingSourceLabel', {
          ns: 'settings',
          lng: getActiveRendererLocale(),
        }),
      );
  const recByModel = new Map<string, readonly ModelCatalogCandidate__Output[]>();
  for (const u of unregisteredPi) {
    const key = (u.modelId || '').trim().toLowerCase();
    if (key && u.recommended.length > 0 && !recByModel.has(key)) {
      recByModel.set(key, u.recommended);
    }
  }

  const nativeKeys = new Set<string>();
  const nativeItems: PiModelContextItem[] = [];

  for (let i = 0; i < (config?.models ?? []).length; i += 1) {
    const m = config!.models[i]!;
    const mid = (m.modelId || '').trim();
    if (!mid) continue;
    const subProv = (m.providerId || '').trim();
    const binding = findPiBindingForModel(registeredBindings, mid, subProv);
    const nativeCtx = parsePositiveTokens(m.contextWindow);
    const effectiveFromServer = parsePositiveTokens(m.effectiveContextWindow);
    const effectiveFromBinding = binding
      ? parsePositiveTokens(
          binding.resolvedPreview?.contextWindow ??
            binding.contextWindow ??
            binding.cachedContextWindow,
        )
      : 0;
    const effectiveCtx = effectiveFromServer || effectiveFromBinding || nativeCtx;
    const matchSource =
      (m.matchSource || '').trim() ||
      (binding?.resolvedPreview?.matchSource || '').trim() ||
      (binding && parsePositiveTokens(binding.contextWindow) > 0
        ? 'explicit'
        : binding?.catalogRef
          ? 'catalog_ref'
          : nativeCtx > 0
            ? 'native_pi'
            : '');
    const catalogRef = (m.catalogRef || binding?.catalogRef || '').trim();
    const cachedDisplayName = (
      m.cachedDisplayName ||
      binding?.cachedDisplayName ||
      binding?.resolvedPreview?.name ||
      ''
    ).trim();

    nativeKeys.add(mid.toLowerCase());
    if (subProv) {
      nativeKeys.add(`${subProv.toLowerCase()}/${mid.toLowerCase()}`);
    }

    nativeItems.push({
      key: `pi-native-${i}-${subProv}-${mid}`,
      modelId: mid,
      displayName: (m.displayName || mid).trim(),
      subProviderId: subProv,
      nativeContextWindow: nativeCtx,
      effectiveContextWindow: effectiveCtx,
      catalogRef,
      matchSource,
      cachedDisplayName,
      bindingId: binding?.bindingId ?? '',
      recommended: recByModel.get(mid.toLowerCase()) ?? [],
      sourceLabels: [],
      origin: 'native',
    });
  }

  const observedItems: PiModelContextItem[] = [];
  const seenObserved = new Set<string>();

  const matchesNative = (rawModelId: string): boolean => {
    const low = rawModelId.trim().toLowerCase();
    if (!low) return true;
    if (nativeKeys.has(low)) return true;
    const slash = low.indexOf('/');
    if (slash > 0 && slash < low.length - 1) {
      return nativeKeys.has(low.slice(slash + 1));
    }
    return false;
  };

  for (const u of unregisteredPi) {
    const mid = (u.modelId || '').trim();
    if (!mid || matchesNative(mid)) continue;
    const low = mid.toLowerCase();
    if (seenObserved.has(low)) continue;
    seenObserved.add(low);

    const binding = findPiBindingForModel(registeredBindings, mid);
    const effectiveCtx = binding
      ? parsePositiveTokens(
          binding.resolvedPreview?.contextWindow ??
            binding.contextWindow ??
            binding.cachedContextWindow,
        )
      : 0;
    const matchSource = binding
      ? (binding.resolvedPreview?.matchSource || '').trim() ||
        (parsePositiveTokens(binding.contextWindow) > 0
          ? 'explicit'
          : binding.catalogRef
            ? 'catalog_ref'
            : '')
      : '';

    observedItems.push({
      key: `pi-obs-${mid}`,
      modelId: mid,
      displayName: (binding?.displayName || mid).trim(),
      subProviderId: '',
      nativeContextWindow: 0,
      effectiveContextWindow: effectiveCtx,
      catalogRef: (binding?.catalogRef || '').trim(),
      matchSource,
      cachedDisplayName: (
        binding?.cachedDisplayName ||
        binding?.resolvedPreview?.name ||
        ''
      ).trim(),
      bindingId: binding?.bindingId ?? '',
      recommended: u.recommended ?? [],
      sourceLabels: u.sourceLabels ?? [],
      origin: 'observed',
    });
  }

  for (const b of registeredBindings) {
    if (normalizeScopeId(b.scopeProviderId) !== 'pi') continue;
    if (normalizeBindingAccount(b.accountId) !== '') continue;
    const mid = (b.modelId || '').trim();
    if (!mid || matchesNative(mid)) continue;
    const low = mid.toLowerCase();
    if (seenObserved.has(low)) continue;
    seenObserved.add(low);

    const effectiveCtx = parsePositiveTokens(
      b.resolvedPreview?.contextWindow ?? b.contextWindow ?? b.cachedContextWindow,
    );
    const matchSource =
      (b.resolvedPreview?.matchSource || '').trim() ||
      (parsePositiveTokens(b.contextWindow) > 0
        ? 'explicit'
        : b.catalogRef
          ? 'catalog_ref'
          : '');

    observedItems.push({
      key: `pi-bound-${b.bindingId || mid}`,
      modelId: mid,
      displayName: (b.displayName || mid).trim(),
      subProviderId: '',
      nativeContextWindow: 0,
      effectiveContextWindow: effectiveCtx,
      catalogRef: (b.catalogRef || '').trim(),
      matchSource,
      cachedDisplayName: (b.cachedDisplayName || b.resolvedPreview?.name || '').trim(),
      bindingId: b.bindingId || '',
      recommended: [],
      sourceLabels: [registeredSourceLabel],
      origin: 'observed',
    });
  }

  return { nativeItems, observedItems };
}

// ==============================
// 导出 Pi 只读模型与上下文映射区块组件
// ==============================

/**
 * `[Renderer]` Pi Coding Agent 详情页只读「本机模型与上下文映射」卡片组件。
 */
export const PiModelsContextSection: React.FC<PiModelsContextSectionProps> = ({
  focusModelId = null,
  onMutated,
}) => {
  const { t } = useAppTranslation('settings');
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const nodeKey = activeNodeId || endpointAddress || 'default';
  const pushToast = useUiStore((s) => s.pushToast);

  const {
    overview,
    unregisteredByProvider,
    refresh: refreshOverview,
  } = useModelRegistryOverview(nodeKey);

  const [loadedConfig, setLoadedConfig] =
    React.useState<HarnessThirdPartyModelsConfig__Output | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [unsupported, setUnsupported] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [busyModelId, setBusyModelId] = React.useState<string | null>(null);
  const [editingRowKey, setEditingRowKey] = React.useState<string | null>(null);
  const [highlightedModelId, setHighlightedModelId] = React.useState<string | null>(null);

  const sectionRootRef = React.useRef<HTMLDivElement | null>(null);
  const reqGenRef = React.useRef(0);
  const actionSeqRef = React.useRef(0);
  const activeNodeKeyRef = React.useRef(nodeKey);
  const mountedRef = React.useRef(true);
  const lastFocusedKeyRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      reqGenRef.current += 1;
      actionSeqRef.current += 1;
    };
  }, []);

  const fetchPiConfig = React.useCallback(async () => {
    const client = getVerdorClient();
    if (typeof client?.getHarnessThirdPartyModels !== 'function') {
      setUnsupported(true);
      setLoadedConfig(null);
      return;
    }
    const gen = ++reqGenRef.current;
    const expectedNodeKey = activeNodeKeyRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await client.getHarnessThirdPartyModels({ providerId: 'pi' });
      if (!mountedRef.current || reqGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) {
        return;
      }
      if (res.config && !res.config.supported) {
        setUnsupported(true);
        setLoadedConfig(null);
      } else {
        setUnsupported(false);
        setLoadedConfig(res.config ?? null);
      }
    } catch (err) {
      if (!mountedRef.current || reqGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) {
        return;
      }
      if (isConfigRpcUnimplemented(err)) {
        setUnsupported(true);
        setLoadedConfig(null);
      } else {
        setLoadError(presentError(err, t('components.piModels.errorScanContext')).message);
      }
    } finally {
      if (mountedRef.current && reqGenRef.current === gen && activeNodeKeyRef.current === expectedNodeKey) {
        setLoading(false);
      }
    }
  }, [t]);

  React.useEffect(() => {
    activeNodeKeyRef.current = nodeKey;
    reqGenRef.current += 1;
    actionSeqRef.current += 1;
    setLoadedConfig(null);
    setLoadError(null);
    setUnsupported(false);
    setEditingRowKey(null);
    setBusyModelId(null);
    void fetchPiConfig();
  }, [fetchPiConfig, nodeKey]);

  const { nativeItems, observedItems } = React.useMemo(
    () =>
      mergePiModelsWithOverview(
        loadedConfig,
        unregisteredByProvider.get('pi') ?? [],
        overview?.registered ?? [],
        t,
      ),
    [loadedConfig, overview?.registered, t, unregisteredByProvider],
  );

  // 深链聚焦滚动与 2 秒柔和高亮
  React.useEffect(() => {
    lastFocusedKeyRef.current = null;
  }, [focusModelId, nodeKey]);

  React.useEffect(() => {
    const target = (focusModelId ?? '').trim();
    if (!target || loading) return;
    const allItems = [...nativeItems, ...observedItems];
    const matched = allItems.find((item) => matchesPiFocusModelId(item, target));
    if (!matched) return;

    const focusKey = `${nodeKey}:${matched.modelId.toLowerCase()}`;
    if (lastFocusedKeyRef.current === focusKey) return;
    lastFocusedKeyRef.current = focusKey;

    setHighlightedModelId(matched.modelId);
    const rowId = buildEngineModelRowId('pi', matched.modelId);
    const rafId =
      typeof window !== 'undefined'
        ? window.requestAnimationFrame(() => {
            const escaped = rowId.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
            const el =
              sectionRootRef.current?.querySelector<HTMLElement>(
                `[data-settings-row-id="${escaped}"]`,
              ) ??
              (typeof document !== 'undefined'
                ? document.querySelector<HTMLElement>(`[data-settings-row-id="${escaped}"]`)
                : null);
            if (el && typeof el.scrollIntoView === 'function') {
              el.scrollIntoView({ block: 'center' });
            }
          })
        : null;

    const timer = setTimeout(() => {
      setHighlightedModelId((cur) =>
        cur?.toLowerCase() === matched.modelId.toLowerCase() ? null : cur,
      );
    }, 2000);

    return () => {
      if (rafId !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId);
      }
      clearTimeout(timer);
    };
  }, [focusModelId, loading, nativeItems, nodeKey, observedItems]);

  const handleSelectCandidate = React.useCallback(
    async (item: PiModelContextItem, candidate: ModelCatalogCandidate__Output) => {
      const client = getVerdorClient();
      if (typeof client?.upsertModelCatalogBinding !== 'function') {
        pushToast(t('components.piModels.errorSaveBindingUnsupported'), 'error');
        return;
      }
      const expectedNodeKey = activeNodeKeyRef.current;
      const seq = ++actionSeqRef.current;
      setBusyModelId(item.modelId);
      try {
        await client.upsertModelCatalogBinding({
          ...(item.bindingId ? { bindingId: item.bindingId } : {}),
          scopeProviderId: 'pi',
          accountId: '',
          modelId: item.modelId,
          displayName: item.displayName || item.modelId,
          catalogRef: candidate.catalogRef,
          contextWindow: 0,
        });
        if (!mountedRef.current || activeNodeKeyRef.current !== expectedNodeKey || actionSeqRef.current !== seq) {
          return;
        }
        invalidateModelMetadataCatalog(expectedNodeKey);
        invalidateModelRegistryOverview(expectedNodeKey);
        setEditingRowKey(null);
        pushToast(
          t('components.piModels.toastMapped', {
            modelId: item.modelId,
            target: candidate.displayName || candidate.modelId,
          }),
        );
        await fetchPiConfig();
        onMutated();
      } catch (err) {
        if (!mountedRef.current || activeNodeKeyRef.current !== expectedNodeKey) return;
        const msg = isConfigRpcUnimplemented(err)
          ? t('components.piModels.errorSaveBindingUnsupported')
          : presentError(err, t('components.piModels.errorSaveBindingContext')).message;
        pushToast(msg, 'error');
      } finally {
        if (mountedRef.current && actionSeqRef.current === seq) {
          setBusyModelId(null);
        }
      }
    },
    [fetchPiConfig, onMutated, pushToast, t],
  );

  const handleSaveManualContext = React.useCallback(
    async (item: PiModelContextItem, tokens: number) => {
      const client = getVerdorClient();
      if (typeof client?.upsertModelCatalogBinding !== 'function') {
        pushToast(t('components.piModels.errorSaveContextUnsupported'), 'error');
        return;
      }
      const expectedNodeKey = activeNodeKeyRef.current;
      const seq = ++actionSeqRef.current;
      setBusyModelId(item.modelId);
      try {
        await client.upsertModelCatalogBinding({
          ...(item.bindingId ? { bindingId: item.bindingId } : {}),
          scopeProviderId: 'pi',
          accountId: '',
          modelId: item.modelId,
          displayName: item.displayName || item.modelId,
          catalogRef: '',
          contextWindow: tokens,
        });
        if (!mountedRef.current || activeNodeKeyRef.current !== expectedNodeKey || actionSeqRef.current !== seq) {
          return;
        }
        invalidateModelMetadataCatalog(expectedNodeKey);
        invalidateModelRegistryOverview(expectedNodeKey);
        setEditingRowKey(null);
        pushToast(
          t('components.piModels.toastContextSaved', {
            modelId: item.modelId,
            context: formatContextBadgeText(tokens),
          }),
        );
        await fetchPiConfig();
        onMutated();
      } catch (err) {
        if (!mountedRef.current || activeNodeKeyRef.current !== expectedNodeKey) return;
        const msg = isConfigRpcUnimplemented(err)
          ? t('components.piModels.errorSaveContextUnsupported')
          : presentError(err, t('components.piModels.errorSaveContextContext')).message;
        pushToast(msg, 'error');
      } finally {
        if (mountedRef.current && actionSeqRef.current === seq) {
          setBusyModelId(null);
        }
      }
    },
    [fetchPiConfig, onMutated, pushToast, t],
  );

  const handleClearBinding = React.useCallback(
    async (item: PiModelContextItem) => {
      if (!item.bindingId) {
        pushToast(t('components.piModels.toastNoBindingToClear'));
        return;
      }
      const client = getVerdorClient();
      if (typeof client?.deleteModelCatalogBinding !== 'function') {
        pushToast(t('components.piModels.errorClearBindingUnsupported'), 'error');
        return;
      }
      const expectedNodeKey = activeNodeKeyRef.current;
      const seq = ++actionSeqRef.current;
      setBusyModelId(item.modelId);
      try {
        await client.deleteModelCatalogBinding({ bindingId: item.bindingId });
        if (!mountedRef.current || activeNodeKeyRef.current !== expectedNodeKey || actionSeqRef.current !== seq) {
          return;
        }
        invalidateModelMetadataCatalog(expectedNodeKey);
        invalidateModelRegistryOverview(expectedNodeKey);
        setEditingRowKey(null);
        pushToast(t('components.piModels.toastBindingCleared', { modelId: item.modelId }));
        await fetchPiConfig();
        onMutated();
      } catch (err) {
        if (!mountedRef.current || activeNodeKeyRef.current !== expectedNodeKey) return;
        const msg = isConfigRpcUnimplemented(err)
          ? t('components.piModels.errorClearBindingUnsupported')
          : presentError(err, t('components.piModels.errorClearBindingContext')).message;
        pushToast(msg, 'error');
      } finally {
        if (mountedRef.current && actionSeqRef.current === seq) {
          setBusyModelId(null);
        }
      }
    },
    [fetchPiConfig, onMutated, pushToast, t],
  );

  const renderModelRow = (item: PiModelContextItem) => {
    const isBusy = busyModelId === item.modelId;
    const isEditing = editingRowKey === item.key;
    const isHighlighted =
      highlightedModelId !== null &&
      highlightedModelId.trim().toLowerCase() === item.modelId.trim().toLowerCase();
    const hasEffectiveCtx = item.effectiveContextWindow > 0;
    const sourceText = formatLocalizedModelContextMatchSource(
      item.matchSource,
      item.cachedDisplayName,
      t,
    );
    const canClear = Boolean(item.bindingId);

    return (
      <div
        key={item.key}
        data-slot={`pi-model-item-${item.modelId}`}
        data-settings-row-id={buildEngineModelRowId('pi', item.modelId)}
        className={cn(
          'px-3.5 py-2.5 tx-fast',
          isHighlighted && 'settings-row-focus-pulse bg-primary/5',
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate font-mono text-[12.5px] font-medium text-foreground select-text">
                {item.modelId}
              </span>
              {item.subProviderId ? (
                <span className="rounded-md border border-border/75 bg-muted/45 px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                  {item.subProviderId}
                </span>
              ) : null}
              {hasEffectiveCtx ? (
                <span
                  data-slot={`pi-model-context-badge-${item.modelId}`}
                  className="rounded-md border border-primary/30 bg-primary/10 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-primary tabular"
                >
                  {formatContextBadgeText(item.effectiveContextWindow)}
                </span>
              ) : (
                <span
                  data-slot={`pi-model-context-badge-${item.modelId}`}
                  className="rounded-md border border-amber/35 bg-amber/10 px-1.5 py-0.5 text-[10.5px] font-medium text-amber"
                >
                  {t('components.piModels.unmatchedContextBadge')}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
              <span>
                {hasEffectiveCtx ? sourceText : t('components.piModels.contextMissingHint')}
              </span>
              {item.sourceLabels.length > 0 ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{item.sourceLabels.join(' / ')}</span>
                </>
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1">
            <ModelCatalogMatchPopover
              modelId={item.modelId}
              providerId="pi"
              currentCatalogRef={item.catalogRef}
              initialCandidates={item.recommended}
              canClear={canClear}
              disabled={isBusy}
              onSelectCandidate={(candidate) => handleSelectCandidate(item, candidate)}
              onRequestManualFill={() => setEditingRowKey(item.key)}
              onClearBinding={canClear ? () => handleClearBinding(item) : undefined}
              trigger={
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={isBusy}
                  data-slot={`pi-model-match-btn-${item.modelId}`}
                  className="h-7 px-2 text-[11.5px]"
                >
                  <Link2 className="size-3" strokeWidth={1.75} />
                  <span>
                    {item.catalogRef
                      ? t('components.piModels.changeMapping')
                      : t('components.piModels.selectMapping')}
                  </span>
                </Button>
              }
            />
            <Button
              type="button"
              size="sm"
              variant={isEditing ? 'secondary' : 'ghost'}
              disabled={isBusy}
              data-slot={`pi-model-manual-btn-${item.modelId}`}
              className="h-7 px-2 text-[11.5px]"
              onClick={() => setEditingRowKey((cur) => (cur === item.key ? null : item.key))}
            >
              <Pencil className="size-3" strokeWidth={1.75} />
              <span>
                {hasEffectiveCtx
                  ? t('components.piModels.editContextLimit')
                  : t('components.piModels.fillContextLimit')}
              </span>
            </Button>
          </div>
        </div>

        {isEditing ? (
          <InlineContextWindowEditor
            initialContextWindow={item.effectiveContextWindow}
            saveModeHint={t('components.piModels.contextSaveHint')}
            confirmLabel={t('components.piModels.save')}
            canClear={canClear}
            saving={isBusy}
            onConfirm={(tokens) => handleSaveManualContext(item, tokens)}
            onCancel={() => setEditingRowKey(null)}
            onClear={canClear ? () => handleClearBinding(item) : undefined}
          />
        ) : null}
      </div>
    );
  };

  return (
    <div ref={sectionRootRef}>
      <SettingsGroupCard
        title={t('components.piModels.title')}
        description={t('components.piModels.description')}
        dataSlot="pi-models-context-section"
        headerRight={
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loading}
            data-slot="pi-models-rescan-btn"
            onClick={() => {
              refreshOverview();
              void fetchPiConfig();
            }}
          >
            <RefreshCw className={cn('size-3.5', loading && 'spin-slow')} strokeWidth={1.75} />
            <span>{t('components.piModels.rescanButton')}</span>
          </Button>
        }
      >
        <div className="space-y-4">
          {/* 只读来源路径与保护说明 */}
          <div
            data-slot="pi-models-config-meta"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/75 bg-muted/30 px-3 py-2 text-[11.5px] text-muted-foreground"
          >
            <div className="flex min-w-0 items-center gap-2">
              <FileCode2 className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
              <span className="shrink-0">{t('components.piModels.readOnlySourceLabel')}</span>
              <span className="truncate font-mono text-foreground/90 select-text">
                {loadedConfig?.configPath ||
                  (loading
                    ? t('components.piModels.scanningPath')
                    : t('components.piModels.defaultConfigPath'))}
              </span>
            </div>
            <span className="shrink-0 rounded-md border border-border/80 bg-background/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
              {t('components.piModels.readOnlyProtectionBadge')}
            </span>
          </div>

          {unsupported ? (
            <div
              data-slot="pi-models-unsupported"
              className="rounded-xl border border-border/80 bg-muted/30 px-3.5 py-2.5 text-[12px] text-muted-foreground"
            >
              {t('components.piModels.unsupportedNotice')}
            </div>
          ) : null}

          {loadedConfig?.warning ? (
            <div
              role="status"
              data-slot="pi-models-warning"
              className="flex items-start gap-2 rounded-lg border border-amber/35 bg-amber/8 px-3 py-2 text-[12px] text-foreground"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber" strokeWidth={1.8} />
              <span>{loadedConfig.warning}</span>
            </div>
          ) : null}

          {loadError ? (
            <div
              role="alert"
              data-slot="pi-models-error"
              className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
            >
              {loadError}
            </div>
          ) : null}

          {/* 本机 Pi 扫描模型清单 */}
          {!unsupported ? (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
                <Sparkles className="size-3.5 text-primary" strokeWidth={1.75} />
                <span>{t('components.piModels.nativeSectionTitle')}</span>
                <span className="font-mono text-[11px] text-muted-foreground tabular">
                  · {nativeItems.length}
                </span>
              </div>

              {nativeItems.length > 0 ? (
                <div
                  data-slot="pi-models-list"
                  className="overflow-hidden rounded-xl border border-border/80 bg-card/60 divide-y divide-border/60"
                >
                  {nativeItems.map(renderModelRow)}
                </div>
              ) : (
                <div
                  data-slot="pi-models-empty"
                  className="rounded-xl border border-dashed border-border/80 bg-card/40 px-4 py-3 text-[12px] text-muted-foreground"
                >
                  {loading
                    ? t('components.piModels.emptyScanning')
                    : loadedConfig && !loadedConfig.configExists
                      ? t('components.piModels.emptyNoFile')
                      : t('components.piModels.emptyNoModels')}
                </div>
              )}
            </div>
          ) : null}

          {/* 近期会话使用但未出现在本机配置文件中的模型 */}
          {observedItems.length > 0 ? (
            <div data-slot="pi-observed-models-section" className="space-y-2">
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
                <span>{t('components.piModels.observedSectionTitle')}</span>
                <span className="font-mono text-[11px] text-muted-foreground tabular">
                  · {observedItems.length}
                </span>
              </div>
              <div
                data-slot="pi-observed-models-list"
                className="overflow-hidden rounded-xl border border-border/80 bg-card/60 divide-y divide-border/60"
              >
                {observedItems.map(renderModelRow)}
              </div>
            </div>
          ) : null}
        </div>
      </SettingsGroupCard>
    </div>
  );
};
PiModelsContextSection.displayName = 'PiModelsContextSection';
