/**
 * `[Renderer]` Markdown 缺省编号短代码（`` `#1234` ``）跨仓查询解析与 HoverCard 候选切换胶囊模块。
 *
 * @remarks
 * 承接 `design/0078`（开放插件 `ref:lookup` 切片探测、Open 优先排序与点击 0ms 直开插件 Sheet）、
 * `design/0015`（三段式行内 Label 与统一悬浮卡）与 `spec/0005`。
 */

import * as React from 'react';
import {
  normalizeProtoLinkCard,
  type InlineLabelIconTone,
  type InlineLabelPresentation,
  type LinkCardData,
  type PluginInfoDto,
  type PluginLinkPatternRule,
  type ProtoLinkCardInput,
} from '@shared/types/index';
import type { DraggableLabelChipPayload } from '@/components/label-drag';
import { cn } from '@/lib/utils';
import { sharedPluginDataSliceCache } from '@/features/plugins/sdui/viewCache';
import { useBrowserStore } from '@/stores/browser.store';
import { useConnectionStore } from '@/stores/connection.store';
import {
  peekCachedPluginDataSlice,
  peekCachedPluginDataSliceEntry,
  resolveCachedPluginDataSliceKey,
  usePluginStore,
} from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { toPluginTabId, useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { InlineLabel } from './InlineLabel';
import { LinkHoverCard } from './LinkHoverCard';
import { classifyLinkTarget } from './linkRouter';
import {
  doPluginEntityIdentitiesMatch,
  doesSyncHostMatch,
  extractPluginEntityIdentity,
  normalizeLiveEntityState,
  patchLinkCardWithLiveSnapshot,
  subscribeLivePluginEntitySnapshots,
} from './pluginEntitySync';
import { resolvePluginLeadingIconState } from './resolveLabelPresentation';
import type { LinkCardCandidateSwitcher } from './UniversalLinkCard';
import { PLUGIN_LINK_PREVIEW_HOVER_TTL_MS } from './useLinkPreviewCache';

// ==============================
// 导出缺省编号候选模型与排序契约
// ==============================

/**
 * 缺省编号短代码（如 `` `#1234` ``）经 `ref:lookup` 查询后命中的单条仓库实体候选。
 */
export interface BareRepoRefCandidate {
  /** 完整仓库标识（如 `VerdorAI/VerdorDesktop`）。 */
  readonly repo: string;
  /** 紧凑短仓库名（如 `VerdorDesktop`），用于胶囊与 HoverCard 切换器展示。 */
  readonly shortRepo: string;
  /** 可选当前虚拟项目中的挂载别名。 */
  readonly mountAlias?: string;
  /** 实体类别：PR 或 Issue。 */
  readonly kind: 'pr' | 'issue';
  /** 归一化实体状态（用于 Open 优先排序）。 */
  readonly state: 'open' | 'draft' | 'merged' | 'closed' | string;
  /** 前导语义状态图标名。 */
  readonly icon: string;
  /** 前导语义状态图标色调。 */
  readonly iconTone?: InlineLabelIconTone;
  /** 规范化目标 URL。 */
  readonly canonicalUrl: string;
  /** 点击直开右侧插件 Sheet 的视图 ID。 */
  readonly openViewId: string;
  /** 归一化后的悬浮预览卡片数据。 */
  readonly card: LinkCardData;
}

/**
 * {@link BareRepoRefChip} 组件属性。
 */
export interface BareRepoRefChipProps {
  /** 解析出的正整数编号（如 `1234`）。 */
  readonly number: number;
  /** 承接 `ref:lookup` 的插件 ID（由当前已启用插件能力动态探测，不硬编码）。 */
  readonly pluginId: string;
  /** 当前生效的声明式插件链接规则。 */
  readonly pluginLinkRules: readonly PluginLinkPatternRule[];
  /** 可选文档基准目录。 */
  readonly baseDir?: string;
  /** 可选显式工作区根目录覆盖。 */
  readonly workspaceRoot?: string;
  /** 行内代码原始类名（未命中任何仓库时原样回退 `<code>`）。 */
  readonly className?: string;
  /** 可选内联样式（承接流式揭示变量）。 */
  readonly style?: React.CSSProperties;
  /** 流式揭示标记。 */
  readonly 'data-sd-animate'?: boolean | string;
  /** 外层由普通行内代码慢速识别升格挂载时，首帧直接启用水墨高斯模糊过渡。 */
  readonly morphOnMount?: boolean;
  /** 原始行内代码子节点（如 `#1234`）。 */
  readonly children: React.ReactNode;
}

const VALID_ICON_TONES = new Set<InlineLabelIconTone>([
  'success',
  'danger',
  'purple',
  'amber',
  'muted',
]);

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

function refStatePriority(state: string): number {
  switch (state.trim().toLowerCase()) {
    case 'open':
      return 0;
    case 'draft':
      return 1;
    case 'merged':
      return 2;
    case 'closed':
      return 3;
    default:
      return 4;
  }
}

/**
 * 对跨仓命中的 `#编号` 候选列表执行 Open 优先稳定排序：`open` > `draft` > `merged` > `closed`。
 */
export function sortBareRefCandidates(
  candidates: readonly BareRepoRefCandidate[],
): BareRepoRefCandidate[] {
  return candidates
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const diff = refStatePriority(a.item.state) - refStatePriority(b.item.state);
      return diff !== 0 ? diff : a.idx - b.idx;
    })
    .map((entry) => entry.item);
}

/**
 * 安全解析并归一化 `ref:lookup` 插件切片返回的候选 JSON 载荷。
 */
export function parseBareRefLookupPayload(payloadJson: string | undefined | null): BareRepoRefCandidate[] {
  const trimmed = (payloadJson ?? '').trim();
  if (!trimmed) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const rawCandidates = (parsed as Record<string, unknown>).candidates;
  if (!Array.isArray(rawCandidates)) return [];

  const out: BareRepoRefCandidate[] = [];
  for (const raw of rawCandidates) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const rec = raw as Record<string, unknown>;
    const repo = typeof rec.repo === 'string' ? rec.repo.trim() : '';
    const canonicalUrl = typeof rec.canonicalUrl === 'string' ? rec.canonicalUrl.trim() : '';
    const card = normalizeProtoLinkCard(rec.card as ProtoLinkCardInput | undefined);
    if (!repo || !canonicalUrl || !card) continue;

    const shortRepoRaw = typeof rec.shortRepo === 'string' ? rec.shortRepo.trim() : '';
    const shortRepo = shortRepoRaw || repo.split('/').pop() || repo;
    const mountAlias = typeof rec.mountAlias === 'string' ? rec.mountAlias.trim() : undefined;
    const kind: 'pr' | 'issue' = rec.kind === 'pr' ? 'pr' : 'issue';
    const state = typeof rec.state === 'string' && rec.state.trim() ? rec.state.trim().toLowerCase() : 'open';
    const rawIcon = typeof rec.icon === 'string' ? rec.icon.trim() : '';
    const rawTone = typeof rec.iconTone === 'string' ? rec.iconTone.trim().toLowerCase() : '';
    const resolvedIcon = resolvePluginLeadingIconState({
      badge: card.badges[0] ?? null,
      fallbackIcon: rawIcon || (kind === 'pr' ? 'git-pull-request' : 'circle-dot'),
    });
    const iconTone: InlineLabelIconTone | undefined = VALID_ICON_TONES.has(
      rawTone as InlineLabelIconTone,
    )
      ? (rawTone as InlineLabelIconTone)
      : resolvedIcon.leadingIconTone;
    const openViewId =
      (typeof rec.openViewId === 'string' ? rec.openViewId.trim() : '') ||
      card.openViewId?.trim() ||
      '';

    out.push({
      repo,
      shortRepo,
      ...(mountAlias ? { mountAlias } : {}),
      kind,
      state,
      icon: resolvedIcon.leadingIcon,
      ...(iconTone ? { iconTone } : {}),
      canonicalUrl,
      openViewId,
      card,
    });
  }

  return sortBareRefCandidates(out);
}

// ==============================
// 私有插件右侧栏槽位自愈辅助
// ==============================

function ensurePluginSlotForBareRef(pluginId: string, pluginInfo: PluginInfoDto | null): void {
  const cleanId = pluginId.trim();
  if (!cleanId) return;
  const ui = useUiStore.getState();
  const tabId = toPluginTabId(cleanId);
  if (ui.rightSidePluginSlots[tabId]?.register) return;
  if (!pluginInfo?.enabled || !pluginInfo.rightSide?.register) return;
  ui.registerRightSidePluginSlot({
    pluginId: cleanId,
    register: true,
    title: pluginInfo.rightSide.title || pluginInfo.displayName || cleanId,
    description: pluginInfo.description,
    icon: pluginInfo.rightSide.icon,
    sheet: {
      enabled: pluginInfo.rightSide.sheetEnabled,
      policy: pluginInfo.rightSide.sheetPolicy,
      defaultWidthRatio: pluginInfo.rightSide.defaultWidthRatio,
    },
    chromeMode: pluginInfo.rightSide.chromeMode,
    keepAlive: pluginInfo.rightSide.keepAlive,
    registeredViews: pluginInfo.rightSide.registeredViews,
    supportsBoardTracking: Boolean(
      pluginInfo.supportsBoardTracking || pluginInfo.abilitiesProvides?.includes('board.status@v1'),
    ),
  });
}

// ==============================
// 导出缺省编号行内渲染与多仓切换胶囊组件
// ==============================

/**
 * `[Renderer]` Markdown 缺省编号行内短代码（如 `` `#1234` ``）智能解析胶囊。
 *
 * @remarks
 * - 自动经 `usePluginStore.queryPluginData('ref:lookup')` 探测当前工作区所有已挂载 GitHub 仓库的匹配编号（内置五元组缓存与 `inFlight` 去重）；
 * - 命中多个仓库时默认按 `open > draft > merged > closed` 优先选中 Open 实体，并在 HoverCard 顶部渲染多候选切换条；
 * - 用户在 HoverCard 中切换候选后，行内胶囊的仓库名、语义状态图标与左键直开 Sheet 目标同步切换；
 * - 若当前工作区无任何仓库命中该编号，平滑保持原样行内 `<code>#1234</code>`，零误渲染。
 */
export const BareRepoRefChip = React.memo(function BareRepoRefChip({
  number,
  pluginId,
  pluginLinkRules,
  baseDir,
  workspaceRoot: propWorkspaceRoot,
  className,
  style,
  'data-sd-animate': sdAnimate,
  morphOnMount = false,
  children,
}: BareRepoRefChipProps) {
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  // BUG 0207 (P1-5): 显式传入确定性 workspaceRoot（含 ''）时隔离全局 store 订阅，杜绝 0 挂载会话串入旧仓库。
  const storeWorkspaceRoot = useWorkspaceStore((s) =>
    propWorkspaceRoot === undefined ? s.workspaceRoot : '',
  );
  const activeSessionId = useSessionStore((s) => s.activeSessionId ?? '');
  const resolvedLocale = useUiStore((s) => s.resolvedLocale);
  const pluginInfo = usePluginStore(
    (s) => s.plugins.find((p) => p.pluginId === pluginId) ?? null,
  );
  const pluginRefreshNonce = usePluginStore((s) => s.refreshNonceByPlugin[pluginId] ?? 0);

  const effectiveWorkspaceRoot =
    propWorkspaceRoot !== undefined ? propWorkspaceRoot.trim() : (storeWorkspaceRoot?.trim() || '');
  const effectiveSyncHostId = (activeNodeId || endpointAddress || 'default').trim() || 'default';
  const lookupParamsJson = React.useMemo(() => JSON.stringify({ number }), [number]);
  const lookupIdentity = `${activeNodeId ?? ''}::${effectiveWorkspaceRoot}::${pluginId}::${lookupParamsJson}`;
  const sliceKey = React.useMemo(
    () =>
      resolveCachedPluginDataSliceKey({
        pluginId,
        dataKey: 'ref:lookup',
        paramsJson: lookupParamsJson,
        workspaceRoot: effectiveWorkspaceRoot,
        ...(activeNodeId ? { nodeId: activeNodeId } : {}),
      }),
    [activeNodeId, effectiveWorkspaceRoot, lookupParamsJson, pluginId],
  );

  const readWarmCandidates = React.useCallback((): readonly BareRepoRefCandidate[] => {
    const cachedJson = peekCachedPluginDataSlice({
      pluginId,
      dataKey: 'ref:lookup',
      paramsJson: lookupParamsJson,
      workspaceRoot: effectiveWorkspaceRoot,
      ...(activeNodeId ? { nodeId: activeNodeId } : {}),
    });
    return cachedJson ? parseBareRefLookupPayload(cachedJson) : [];
  }, [activeNodeId, effectiveWorkspaceRoot, lookupParamsJson, pluginId]);

  const [resolvedState, setResolvedState] = React.useState<{
    readonly identity: string;
    readonly candidates: readonly BareRepoRefCandidate[];
  }>(() => ({
    identity: lookupIdentity,
    candidates: readWarmCandidates(),
  }));
  const [selection, setSelection] = React.useState<{
    readonly identity: string;
    readonly repo: string;
  }>({ identity: lookupIdentity, repo: '' });

  const candidates = React.useMemo(() => {
    if (resolvedState.identity === lookupIdentity) {
      return resolvedState.candidates;
    }
    return readWarmCandidates();
  }, [lookupIdentity, readWarmCandidates, resolvedState]);

  const selectedRepo = selection.identity === lookupIdentity ? selection.repo : '';

  // 仅在提交后记录当前 lookupIdentity 是否渲染过回退行内 `<code>`，避免渲染期改写 ref 与跨编号串态。
  const committedFallbackIdentityRef = React.useRef<string | null>(null);
  const prevLookupEffectRef = React.useRef<{
    readonly identity: string;
    readonly nonce: number;
  }>({ identity: lookupIdentity, nonce: pluginRefreshNonce });

  React.useEffect(() => {
    let cancelled = false;
    const prevEffect = prevLookupEffectRef.current;
    const identityChanged = prevEffect.identity !== lookupIdentity;
    const refreshBumped = !identityChanged && prevEffect.nonce !== pluginRefreshNonce;
    prevLookupEffectRef.current = { identity: lookupIdentity, nonce: pluginRefreshNonce };

    const warm = readWarmCandidates();
    if (!refreshBumped) {
      setSelection((prev) =>
        prev.identity === lookupIdentity && prev.repo === ''
          ? prev
          : { identity: lookupIdentity, repo: '' },
      );
      setResolvedState((prev) =>
        prev.identity === lookupIdentity
          ? prev
          : { identity: lookupIdentity, candidates: warm },
      );
    }
    void usePluginStore
      .getState()
      .queryPluginData({
        pluginId,
        dataKey: 'ref:lookup',
        paramsJson: lookupParamsJson,
        workspaceRoot: effectiveWorkspaceRoot,
        sessionId: activeSessionId,
        locale: resolvedLocale,
        ...(refreshBumped ? { revalidateMode: 'force' as const } : {}),
        ...(activeNodeId ? { nodeId: activeNodeId } : {}),
      })
      .then((res) => {
        if (cancelled) return;
        if (res.unimplemented) {
          setResolvedState({ identity: lookupIdentity, candidates: [] });
          return;
        }
        if (res.errorReason || !res.payloadJson) {
          // 瞬态网络/限流失败时保留已有热缓存（SWR），避免已有胶囊闪烁回退为原始 `<code>`。
          setResolvedState((prev) => {
            if (prev.identity === lookupIdentity && prev.candidates.length > 0) {
              return prev;
            }
            return { identity: lookupIdentity, candidates: warm };
          });
          return;
        }
        setResolvedState({
          identity: lookupIdentity,
          candidates: parseBareRefLookupPayload(res.payloadJson),
        });
      })
      .catch(() => {
        if (cancelled) return;
        setResolvedState((prev) => {
          if (prev.identity === lookupIdentity && prev.candidates.length > 0) {
            return prev;
          }
          return { identity: lookupIdentity, candidates: warm };
        });
      });
    return () => {
      cancelled = true;
    };
  }, [
    activeNodeId,
    activeSessionId,
    effectiveWorkspaceRoot,
    lookupIdentity,
    lookupParamsJson,
    pluginId,
    pluginRefreshNonce,
    readWarmCandidates,
    resolvedLocale,
  ]);

  // 订阅共享切片缓存更新（例如同编号在别处强制重拉 `ref:lookup` 时即时同步）
  React.useEffect(() => {
    if (!sliceKey) return;
    return sharedPluginDataSliceCache.subscribe(sliceKey, (entry) => {
      if (!entry.payloadJson) return;
      const nextCandidates = parseBareRefLookupPayload(entry.payloadJson);
      setResolvedState({ identity: lookupIdentity, candidates: nextCandidates });
    });
  }, [lookupIdentity, sliceKey]);

  // 订阅全局实时实体状态总线：看板/SDUI 拿到新 PR/Issue 状态时 0ms 原位修补胶囊图标与颜色，零额外 RPC
  React.useEffect(() => {
    return subscribeLivePluginEntitySnapshots(({ hostIds, snapshots }) => {
      if (!doesSyncHostMatch(effectiveSyncHostId, hostIds) && !(activeNodeId === '' && doesSyncHostMatch('default', hostIds))) {
        return;
      }
      const indexed = snapshots.map((snapshot) => ({
        snapshot,
        pluginId: (snapshot.pluginId ?? '').trim(),
        normalized: normalizeLiveEntityState(snapshot),
        identity: extractPluginEntityIdentity({
          canonicalUrl: snapshot.canonicalUrl,
          openViewId: snapshot.openViewId,
        }),
      }));

      setResolvedState((prev) => {
        if (prev.identity !== lookupIdentity || prev.candidates.length === 0) {
          return prev;
        }
        let anyChanged = false;
        const nextCandidates = prev.candidates.map((cand) => {
          const candIdentity = extractPluginEntityIdentity({
            canonicalUrl: cand.canonicalUrl,
            openViewId: cand.openViewId,
          });
          for (const item of indexed) {
            if (item.pluginId && item.pluginId !== pluginId) continue;
            if (!item.normalized || (item.normalized.kind !== 'pr' && item.normalized.kind !== 'issue')) {
              continue;
            }
            if (!doPluginEntityIdentitiesMatch(candIdentity, item.identity)) continue;

            const patchedCard = patchLinkCardWithLiveSnapshot(cand.card, item.snapshot);
            const nextKind: 'pr' | 'issue' = item.normalized.kind;
            const nextState = item.normalized.state;
            const nextIcon = item.normalized.icon;
            const nextIconTone = item.normalized.iconTone;
            const nextCanonicalUrl = patchedCard.card.canonicalUrl || cand.canonicalUrl;
            const nextOpenViewId = patchedCard.card.openViewId || cand.openViewId;

            if (
              patchedCard.changed ||
              cand.kind !== nextKind ||
              cand.state !== nextState ||
              cand.icon !== nextIcon ||
              cand.iconTone !== nextIconTone ||
              cand.canonicalUrl !== nextCanonicalUrl ||
              cand.openViewId !== nextOpenViewId
            ) {
              anyChanged = true;
              return {
                ...cand,
                kind: nextKind,
                state: nextState,
                icon: nextIcon,
                iconTone: nextIconTone,
                canonicalUrl: nextCanonicalUrl,
                openViewId: nextOpenViewId,
                card: patchedCard.card,
              };
            }
            break;
          }
          return cand;
        });
        if (!anyChanged) return prev;
        return {
          identity: prev.identity,
          candidates: sortBareRefCandidates(nextCandidates),
        };
      });
    });
  }, [activeNodeId, effectiveSyncHostId, lookupIdentity, pluginId]);

  const handleHoverRevalidate = React.useCallback(() => {
    const cachedEntry = peekCachedPluginDataSliceEntry({
      pluginId,
      dataKey: 'ref:lookup',
      paramsJson: lookupParamsJson,
      workspaceRoot: effectiveWorkspaceRoot,
      ...(activeNodeId ? { nodeId: activeNodeId } : {}),
    });
    if (cachedEntry && Date.now() - cachedEntry.fetchedAtMs < PLUGIN_LINK_PREVIEW_HOVER_TTL_MS) {
      return;
    }
    void usePluginStore
      .getState()
      .queryPluginData({
        pluginId,
        dataKey: 'ref:lookup',
        paramsJson: lookupParamsJson,
        workspaceRoot: effectiveWorkspaceRoot,
        sessionId: activeSessionId,
        locale: resolvedLocale,
        revalidateMode: 'force',
        ...(activeNodeId ? { nodeId: activeNodeId } : {}),
      })
      .then((res) => {
        if (res.errorReason || !res.payloadJson) return;
        setResolvedState({
          identity: lookupIdentity,
          candidates: parseBareRefLookupPayload(res.payloadJson),
        });
      })
      .catch(() => {});
  }, [
    activeNodeId,
    activeSessionId,
    effectiveWorkspaceRoot,
    lookupIdentity,
    lookupParamsJson,
    pluginId,
    resolvedLocale,
  ]);

  const activeCandidate = React.useMemo(() => {
    if (candidates.length === 0) return null;
    if (selectedRepo) {
      const matched = candidates.find((c) => c.repo === selectedRepo);
      if (matched) return matched;
    }
    return candidates[0]!;
  }, [candidates, selectedRepo]);

  const candidateSwitcher = React.useMemo<LinkCardCandidateSwitcher | undefined>(() => {
    if (candidates.length <= 1 || !activeCandidate) return undefined;
    return {
      activeId: activeCandidate.repo,
      onSelect: (repoId) => setSelection({ identity: lookupIdentity, repo: repoId }),
      items: candidates.map((c) => ({
        id: c.repo,
        label: c.mountAlias || c.shortRepo,
        title: c.repo,
        icon: c.icon,
        ...(c.iconTone ? { iconTone: c.iconTone } : {}),
      })),
    };
  }, [activeCandidate, candidates, lookupIdentity]);

  const activeRoute = React.useMemo(() => {
    if (!activeCandidate) return null;
    return classifyLinkTarget(activeCandidate.canonicalUrl, {
      pluginLinkRules,
      webLinkPreviewEnabled: true,
    });
  }, [activeCandidate, pluginLinkRules]);

  const presentation = React.useMemo<InlineLabelPresentation | null>(() => {
    if (!activeCandidate) return null;
    const repoLabel = activeCandidate.mountAlias || activeCandidate.shortRepo;
    const displayName = repoLabel ? `${repoLabel} #${number}` : `#${number}`;
    return {
      kind: 'plugin',
      leadingIcon: activeCandidate.icon,
      ...(activeCandidate.iconTone ? { leadingIconTone: activeCandidate.iconTone } : {}),
      displayName,
      trailing: null,
      tone: 'plugin',
      targetKey: activeCandidate.canonicalUrl,
    };
  }, [activeCandidate, number]);

  const draggablePayload = React.useMemo<DraggableLabelChipPayload | null>(() => {
    if (!activeCandidate || !presentation) return null;
    return {
      targetKey: presentation.targetKey,
      displayName: presentation.displayName,
      pluginMeta: {
        tone: presentation.tone,
        leadingIcon: presentation.leadingIcon,
        ...(presentation.leadingIconTone
          ? { leadingIconTone: presentation.leadingIconTone }
          : {}),
      },
      pluginEntity: {
        pluginId,
        canonicalUrl: activeCandidate.canonicalUrl,
        targetKey: presentation.targetKey,
        ...(activeCandidate.openViewId ? { openViewId: activeCandidate.openViewId } : {}),
      },
    };
  }, [activeCandidate, pluginId, presentation]);

  const openActiveInPluginPanel = React.useCallback(
    (targetPluginId?: string) => {
      if (!activeCandidate) return;
      const cleanId = (targetPluginId || pluginId).trim();
      if (cleanId) {
        ensurePluginSlotForBareRef(cleanId, pluginInfo);
        const opened = useUiStore.getState().openPluginInPane(0, cleanId, {
          ...(activeCandidate.openViewId ? { viewId: activeCandidate.openViewId } : {}),
          openSheet: true,
          optimisticTitle: activeCandidate.card.title || presentation?.displayName || `#${number}`,
          optimisticSubtitle: activeCandidate.card.subtitle || activeCandidate.repo,
          canonicalUrl: activeCandidate.canonicalUrl || undefined,
        });
        if (opened) return;
      }
      useBrowserStore.getState().openUrlInRightBrowser(activeCandidate.canonicalUrl, undefined, {
        openSheet: true,
        title: activeCandidate.card.title || presentation?.displayName || undefined,
      });
    },
    [activeCandidate, number, pluginId, pluginInfo, presentation?.displayName],
  );

  const handleLinkClick = React.useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (
        !activeCandidate ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey ||
        e.button !== 0
      ) {
        return;
      }
      e.preventDefault();
      openActiveInPluginPanel(pluginId);
    },
    [activeCandidate, openActiveInPluginPanel, pluginId],
  );

  const isFallbackCode = !activeCandidate || !activeRoute || !presentation;

  useIsomorphicLayoutEffect(() => {
    if (isFallbackCode) {
      committedFallbackIdentityRef.current = lookupIdentity;
    } else if (
      committedFallbackIdentityRef.current &&
      committedFallbackIdentityRef.current !== lookupIdentity
    ) {
      committedFallbackIdentityRef.current = null;
    }
  }, [isFallbackCode, lookupIdentity]);

  if (isFallbackCode) {
    return (
      <code
        data-streamdown="inline-code"
        className={cn('font-mono', className)}
        style={style}
        data-sd-animate={sdAnimate}
      >
        {children}
      </code>
    );
  }

  // 若刚刚从 `<code>#123</code>` 异步识别转正为插件胶囊，禁止重放流式 data-sd-animate 隐身闪回，
  // 改由 InlineLabel 统一 WAAPI 水墨高斯模糊过渡（`morphOnMount` + `morphOnChange`）柔和衔接，零 CSS forwards 残留。
  const shouldMorphFromFallback =
    committedFallbackIdentityRef.current === lookupIdentity || morphOnMount;

  return (
    <LinkHoverCard
      href={activeCandidate.canonicalUrl}
      route={activeRoute}
      card={activeCandidate.card}
      source="plugin"
      pluginId={pluginId}
      linkText={presentation.displayName}
      workspaceRoot={effectiveWorkspaceRoot}
      baseDir={baseDir}
      bareTrigger
      disableNativeDrag
      style={shouldMorphFromFallback ? undefined : style}
      data-sd-animate={shouldMorphFromFallback ? undefined : sdAnimate}
      candidateSwitcher={candidateSwitcher}
      onHoverStart={handleHoverRevalidate}
      onLinkClick={handleLinkClick}
      onOpenPlugin={openActiveInPluginPanel}
    >
      <InlineLabel
        presentation={presentation}
        draggablePayload={draggablePayload}
        morphOnMount={shouldMorphFromFallback}
        morphOnChange
      />
    </LinkHoverCard>
  );
});
