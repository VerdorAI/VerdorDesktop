/**
 * `[Renderer]` 设置中心「应用市场」设备专属一级分区（`design/0087` · `plan/0090`）。
 *
 * @remarks
 * 采用与 `setting-row.tsx` 同源的 `728px` 无框通透四段式正交布局：
 * 1. **实时生效汇总条 + 立即重扫 + 前往应用市场**；
 * 2. **全局发现与自动启用**（总开关折叠保留、全局自动启用 + 安全分级分段、工作区识别、`passthrough` 协同跳转）；
 * 3. **市场源与更新**（独占内置官方源、本机 Claude Code / Codex 市场源勾选与自动查更）；
 * 4. **标准文件夹自动识别**（Verdor 核心锁定 + `.agents` / `.claude` / `.codex` 展开子能力 + 按拓扑裁剪的自定义目录与黑名单校验）及直达应用市场桥接卡。
 *
 * 所有配置变更均严格经 `getSettingsScopedClient(targetNodeId).updateSettings({ marketplace: patch })`
 * 发送局部增量补丁，绝不覆盖无关字段或串扰其他并行在线设备（`design/0085`、`incidents/0008`）。
 */

import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  Check,
  ChevronDown,
  FolderOpen,
  FolderPlus,
  Leaf,
  Loader2,
  RefreshCw,
  Sparkles,
  Store,
  Terminal,
  Trash2,
} from 'lucide-react';
import {
  ERROR_REASONS,
  type EcosystemDiscoveryFlagsDto,
  type MarketSourceInfoDto,
  type MarketplaceDiscoveryTrustMode,
  type MarketplaceSettingsPatchInput,
  type MarketplaceSettingsSummaryDto,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useCanOpenLocalFiles } from '@/lib/localFileActions';
import { presentError, presentStructuredError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useMarketStore } from '@/stores/market.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';
import {
  SettingsConditionalSubRow,
  SettingsGroupCard,
  SettingsRow,
  SettingsSectionDivider,
  SettingsSegmentedControl,
  SettingsSwitch,
} from '../components/SettingRow';
import { useSettingsInnerEscape } from '../SettingsModal';
import { getSettingsScopedClient, useSettingsTargetDevice } from '../settingsTargetNode';

// ==============================
// 导出属性契约与常量定义
// ==============================

/** {@link MarketplaceSection} 组件输入属性。 */
export interface MarketplaceSectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

type ExternalEcosystemKey = 'agents' | 'claude' | 'codex';
type SubCapabilityKey = 'skills' | 'plugins' | 'mcp';

const MAX_CUSTOM_DISCOVERY_DIRS = 16;

const VERDOR_STANDARD_PATHS = [
  '~/.verdor/daemon/plugins',
  '~/.verdor/daemon/skills',
  '.verdor',
] as const;

const AGENTS_STANDARD_PATHS = [
  '~/.agents/skills',
  '~/.agents/plugins',
  '.agents/skills',
] as const;

const CLAUDE_STANDARD_PATHS = [
  '~/.claude/skills',
  '~/.claude/plugins',
  '.claude/skills',
] as const;

const CODEX_STANDARD_PATHS = ['~/.codex/skills', '~/.codex/plugins'] as const;

const FORBIDDEN_EXACT_DIRS = new Set([
  '/',
  '~',
  '/etc',
  '/var',
  '/usr',
  '/bin',
  '/sbin',
  '/proc',
  '/sys',
  '/dev',
  '/system',
  '/library',
  'c:/windows',
  'c:',
]);

const FORBIDDEN_PREFIX_DIRS = [
  '~/.ssh',
  '~/.aws',
  '~/.gnupg',
  '~/.kube',
  '~/.docker',
  '~/.npmrc',
  '~/.verdor',
  '/proc',
  '/sys',
  '/dev',
] as const;

const FORBIDDEN_CREDENTIAL_SEGMENTS = [
  '/.ssh',
  '/.aws',
  '/.gnupg',
  '/.kube',
  '/.docker',
  '/.verdor',
] as const;

const WINDOWS_DRIVE_ABS_RE = /^[A-Za-z]:[\\/]/;
const WINDOWS_DRIVE_ROOT_RE = /^[A-Za-z]:[\\/]?$/;

// ==============================
// 私有纯辅助函数（路径校验与局部增量合并）
// ==============================

function normalizeCustomDirPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed === '/' || trimmed === '~' || trimmed === '~/') {
    return trimmed === '~/' ? '~' : trimmed;
  }
  if (WINDOWS_DRIVE_ROOT_RE.test(trimmed)) {
    return trimmed;
  }
  return trimmed.replace(/[\\/]+$/, '');
}

function validateCustomDirClient(
  raw: string,
  existingDirs: readonly string[],
): { readonly normalized: string; readonly errorReason: string | null; readonly duplicate: boolean } {
  const normalized = normalizeCustomDirPath(raw);
  if (!normalized) {
    return {
      normalized: '',
      errorReason: ERROR_REASONS.DISCOVERY_DIR_RELATIVE_FORBIDDEN,
      duplicate: false,
    };
  }
  if (existingDirs.length >= MAX_CUSTOM_DISCOVERY_DIRS) {
    return {
      normalized,
      errorReason: ERROR_REASONS.DISCOVERY_DIR_LIMIT_EXCEEDED,
      duplicate: false,
    };
  }
  const hasParentTraversal =
    normalized === '..' || /(?:^|[\\/])\.\.(?:$|[\\/])/.test(normalized);
  const isAbsolute =
    normalized.startsWith('/') ||
    normalized.startsWith('~/') ||
    normalized.startsWith('~\\') ||
    normalized === '~' ||
    WINDOWS_DRIVE_ABS_RE.test(normalized) ||
    WINDOWS_DRIVE_ROOT_RE.test(normalized);
  if (!isAbsolute || hasParentTraversal) {
    return {
      normalized,
      errorReason: ERROR_REASONS.DISCOVERY_DIR_RELATIVE_FORBIDDEN,
      duplicate: false,
    };
  }

  const slashLower = normalized.replace(/\\/g, '/').toLowerCase();
  if (
    WINDOWS_DRIVE_ROOT_RE.test(normalized) ||
    FORBIDDEN_EXACT_DIRS.has(slashLower) ||
    FORBIDDEN_PREFIX_DIRS.some(
      (prefix) => slashLower === prefix || slashLower.startsWith(`${prefix}/`),
    ) ||
    FORBIDDEN_CREDENTIAL_SEGMENTS.some(
      (seg) => slashLower.endsWith(seg) || slashLower.includes(`${seg}/`),
    )
  ) {
    return {
      normalized,
      errorReason: ERROR_REASONS.DISCOVERY_DIR_FORBIDDEN_PATH,
      duplicate: false,
    };
  }

  const duplicate = existingDirs.some(
    (entry) => normalizeCustomDirPath(entry) === normalized,
  );
  return { normalized, errorReason: null, duplicate };
}

function mergeEcoFlags(
  base: EcosystemDiscoveryFlagsDto,
  patch?: MarketplaceSettingsPatchInput['agentsEcosystem'],
): EcosystemDiscoveryFlagsDto {
  if (!patch) return base;
  return {
    enabled: patch.enabled ?? base.enabled,
    skills: patch.skills ?? base.skills,
    plugins: patch.plugins ?? base.plugins,
    mcp: patch.mcp ?? base.mcp,
  };
}

function mergeMarketplacePatch(
  prev: MarketplaceSettingsSummaryDto,
  patch: MarketplaceSettingsPatchInput,
): MarketplaceSettingsSummaryDto {
  return {
    ...prev,
    ...(patch.pluginsEnabled !== undefined ? { pluginsEnabled: patch.pluginsEnabled } : {}),
    ...(patch.autoUseGlobal !== undefined ? { autoUseGlobal: patch.autoUseGlobal } : {}),
    ...(patch.discoveryTrustMode !== undefined
      ? { discoveryTrustMode: patch.discoveryTrustMode }
      : {}),
    ...(patch.autoDiscoverWorkspace !== undefined
      ? { autoDiscoverWorkspace: patch.autoDiscoverWorkspace }
      : {}),
    ...(patch.builtinMarketEnabled !== undefined
      ? { builtinMarketEnabled: patch.builtinMarketEnabled }
      : {}),
    ...(patch.autoLocalMarkets !== undefined ? { autoLocalMarkets: patch.autoLocalMarkets } : {}),
    localMarketProviders: patch.localMarketProviders
      ? {
          claudeCode:
            patch.localMarketProviders.claudeCode ?? prev.localMarketProviders.claudeCode,
          codex: patch.localMarketProviders.codex ?? prev.localMarketProviders.codex,
        }
      : prev.localMarketProviders,
    ...(patch.autoCheckUpdates !== undefined ? { autoCheckUpdates: patch.autoCheckUpdates } : {}),
    agentsEcosystem: mergeEcoFlags(prev.agentsEcosystem, patch.agentsEcosystem),
    claudeEcosystem: mergeEcoFlags(prev.claudeEcosystem, patch.claudeEcosystem),
    codexEcosystem: mergeEcoFlags(prev.codexEcosystem, patch.codexEcosystem),
    ...(patch.customDiscoveryDirs !== undefined
      ? { customDiscoveryDirs: [...patch.customDiscoveryDirs] }
      : {}),
  };
}

// ==============================
// 导出「应用市场」设置分区组件
// ==============================

/**
 * `[Renderer]` 设置中心「应用市场」独立一级分区（设备专属）。
 */
export const MarketplaceSection: React.FC<MarketplaceSectionProps> = ({ focusRowId }) => {
  const { t } = useAppTranslation('settings');
  const navigate = useNavigate();
  const {
    targetNodeId,
    configSummary: storeConfigSummary,
    nodeKey,
  } = useSettingsTargetDevice();
  const pushToast = useUiStore((s) => s.pushToast);
  const closeSettingsModal = useUiStore((s) => s.closeSettingsModal);
  const openSettingsModal = useUiStore((s) => s.openSettingsModal);
  const canOpenLocalFiles = useCanOpenLocalFiles(targetNodeId);

  const [marketplace, setMarketplace] = React.useState<MarketplaceSettingsSummaryDto | null>(
    () => storeConfigSummary?.marketplace ?? null,
  );
  const [loaded, setLoaded] = React.useState<boolean>(
    () => storeConfigSummary?.marketplace !== undefined,
  );
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [rescanning, setRescanning] = React.useState(false);
  const [marketSources, setMarketSources] = React.useState<readonly MarketSourceInfoDto[]>([]);

  const [expandedEco, setExpandedEco] = React.useState<Record<ExternalEcosystemKey, boolean>>({
    agents: false,
    claude: true,
    codex: false,
  });

  const [addingCustomDir, setAddingCustomDir] = React.useState(false);
  const [customDirDraft, setCustomDirDraft] = React.useState('');
  const [customDirError, setCustomDirError] = React.useState<string | null>(null);
  const customDirInputRef = React.useRef<HTMLInputElement | null>(null);

  const requestGenRef = React.useRef(0);
  const activeNodeKeyRef = React.useRef(nodeKey);
  const targetNodeIdRef = React.useRef(targetNodeId);
  targetNodeIdRef.current = targetNodeId;
  const marketplaceRef = React.useRef<MarketplaceSettingsSummaryDto | null>(marketplace);
  marketplaceRef.current = marketplace;

  React.useEffect(() => {
    if (storeConfigSummary?.marketplace !== undefined) {
      setMarketplace(storeConfigSummary.marketplace ?? null);
      setLoaded(true);
    }
  }, [storeConfigSummary?.marketplace]);

  const fetchMarketplaceData = React.useCallback(async () => {
    const gen = ++requestGenRef.current;
    const expectedNodeKey = activeNodeKeyRef.current;
    const targetId = targetNodeIdRef.current;
    const client = getSettingsScopedClient(targetId);

    setLoading(true);
    try {
      const [summaryResult, sourcesResult] = await Promise.allSettled([
        client.getConfigSummary(),
        typeof client.listMarketSources === 'function'
          ? client.listMarketSources({ refresh: false })
          : Promise.resolve(null),
      ]);
      if (requestGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) {
        return;
      }
      if (summaryResult.status === 'fulfilled' && summaryResult.value) {
        setMarketplace(summaryResult.value.marketplace ?? null);
        useConnectionStore
          .getState()
          .setConfigSummary(summaryResult.value, targetId ?? undefined);
      }
      if (sourcesResult.status === 'fulfilled' && sourcesResult.value) {
        setMarketSources(sourcesResult.value.sources);
      }
      setLoaded(true);
    } finally {
      if (requestGenRef.current === gen && activeNodeKeyRef.current === expectedNodeKey) {
        setLoading(false);
      }
    }
  }, []);

  React.useEffect(() => {
    activeNodeKeyRef.current = nodeKey;
    requestGenRef.current += 1;
    setAddingCustomDir(false);
    setCustomDirDraft('');
    setCustomDirError(null);
    setSaving(false);
    setRescanning(false);
    setMarketSources([]);
    const cached = storeConfigSummary?.marketplace;
    if (cached !== undefined) {
      setMarketplace(cached ?? null);
      setLoaded(true);
    } else {
      setMarketplace(null);
      setLoaded(false);
    }
    void fetchMarketplaceData();
    return () => {
      requestGenRef.current += 1;
    };
    // 仅在切换设置目标设备（nodeKey）时重置并重新拉取
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchMarketplaceData, nodeKey]);

  const cancelAddCustomDir = React.useCallback(() => {
    setAddingCustomDir(false);
    setCustomDirDraft('');
    setCustomDirError(null);
  }, []);

  useSettingsInnerEscape(addingCustomDir, cancelAddCustomDir);

  const handleOpenMarket = React.useCallback(
    (
      view?: 'verdor' | 'agent' | 'installed' | 'sources',
      tab?: 'all' | 'plugins' | 'agent_plugins' | 'mcp' | 'skills',
    ) => {
      const effectiveNodeId =
        targetNodeIdRef.current || useConnectionStore.getState().activeNodeId;
      if (effectiveNodeId && effectiveNodeId !== 'all') {
        void useMarketStore.getState().setTargetNodeId(effectiveNodeId, { reload: false });
      }
      closeSettingsModal();
      if (effectiveNodeId && effectiveNodeId !== 'all') {
        void navigate({
          to: '/nodes/$nodeId/market' as never,
          params: { nodeId: effectiveNodeId } as never,
          ...(view
            ? {
                search: {
                  view,
                  ...(tab ? { tab } : {}),
                } as never,
              }
            : {}),
        });
      }
    },
    [closeSettingsModal, navigate],
  );

  const applyMarketplacePatch = React.useCallback(
    async (
      patch: MarketplaceSettingsPatchInput,
      options?: { readonly successToast?: string; readonly suppressErrorToast?: boolean },
    ): Promise<{ readonly ok: boolean; readonly errorMessage?: string }> => {
      const current = marketplaceRef.current;
      if (!current || saving) {
        return { ok: false };
      }
      const gen = requestGenRef.current;
      const expectedNodeKey = activeNodeKeyRef.current;
      const targetId = targetNodeIdRef.current;
      const client = getSettingsScopedClient(targetId);

      const optimistic = mergeMarketplacePatch(current, patch);
      setMarketplace(optimistic);
      setSaving(true);
      try {
        const updated = await client.updateSettings({ marketplace: patch });
        if (requestGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) {
          return { ok: true };
        }
        const resolvedMarketplace = updated?.marketplace ?? optimistic;
        setMarketplace(resolvedMarketplace);
        if (updated) {
          useConnectionStore.getState().setConfigSummary(updated, targetId ?? undefined);
        }
        if (
          patch.builtinMarketEnabled !== undefined ||
          patch.autoLocalMarkets !== undefined ||
          patch.localMarketProviders !== undefined
        ) {
          if (typeof client.listMarketSources === 'function') {
            void client
              .listMarketSources({ refresh: false })
              .then((res) => {
                if (
                  requestGenRef.current === gen &&
                  activeNodeKeyRef.current === expectedNodeKey
                ) {
                  setMarketSources(res.sources);
                }
              })
              .catch(() => {});
          }
        }
        if (patch.pluginsEnabled !== undefined) {
          void usePluginStore
            .getState()
            .refreshPlugins('', targetId ?? undefined)
            .catch(() => {});
        }
        if (options?.successToast) {
          pushToast(options.successToast);
        }
        return { ok: true };
      } catch (err) {
        if (requestGenRef.current === gen && activeNodeKeyRef.current === expectedNodeKey) {
          setMarketplace(current);
        }
        const message = presentError(err, t('sections.marketplace.saveFailedToast')).message;
        if (!options?.suppressErrorToast) {
          pushToast(message, 'error');
        }
        return { ok: false, errorMessage: presentError(err).message };
      } finally {
        if (requestGenRef.current === gen && activeNodeKeyRef.current === expectedNodeKey) {
          setSaving(false);
        }
      }
    },
    [pushToast, saving, t],
  );

  const handleRescan = React.useCallback(async () => {
    if (rescanning) return;
    const gen = requestGenRef.current;
    const expectedNodeKey = activeNodeKeyRef.current;
    const targetId = targetNodeIdRef.current;
    const client = getSettingsScopedClient(targetId);

    setRescanning(true);
    try {
      if (typeof client.rescanMarketplaceCapabilities === 'function') {
        const res = await client.rescanMarketplaceCapabilities({
          workspaceRoot: '',
          refreshRemoteMarkets: true,
        });
        if (requestGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) {
          return;
        }
        if (res && !res.unimplemented && marketplaceRef.current) {
          setMarketplace({
            ...marketplaceRef.current,
            liveMetrics: res.liveMetrics,
          });
        }
      }
      await fetchMarketplaceData();
      if (requestGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) {
        return;
      }
      void usePluginStore
        .getState()
        .refreshPlugins('', targetId ?? undefined)
        .catch(() => {});
      pushToast(t('sections.marketplace.rescanDoneToast'));
    } catch (err) {
      if (requestGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) {
        return;
      }
      pushToast(
        presentError(err, t('sections.marketplace.rescanFailedToast')).message,
        'error',
      );
    } finally {
      if (requestGenRef.current === gen && activeNodeKeyRef.current === expectedNodeKey) {
        setRescanning(false);
      }
    }
  }, [fetchMarketplaceData, pushToast, rescanning, t]);

  const handleSubmitCustomDir = React.useCallback(
    async (rawInput?: string) => {
      const current = marketplaceRef.current;
      if (!current) return;
      const sourceText = rawInput ?? customDirDraft;
      const check = validateCustomDirClient(sourceText, current.customDiscoveryDirs);
      if (check.errorReason) {
        setCustomDirError(
          presentStructuredError({ errorReason: check.errorReason }).message,
        );
        return;
      }
      if (check.duplicate) {
        cancelAddCustomDir();
        return;
      }
      setCustomDirError(null);
      const nextDirs = [...current.customDiscoveryDirs, check.normalized];
      const result = await applyMarketplacePatch(
        { customDiscoveryDirs: nextDirs },
        {
          successToast: t('sections.marketplace.customDirsAddedToast'),
          suppressErrorToast: true,
        },
      );
      if (result.ok) {
        cancelAddCustomDir();
      } else if (result.errorMessage) {
        setCustomDirError(result.errorMessage);
      }
    },
    [applyMarketplacePatch, cancelAddCustomDir, customDirDraft, t],
  );

  const handleBrowseLocalDir = React.useCallback(async () => {
    const client = getVerdorClient();
    if (typeof client.selectDirectory !== 'function') return;
    try {
      const picked = await client.selectDirectory();
      if (!picked || !picked.trim()) return;
      setAddingCustomDir(true);
      setCustomDirDraft(picked.trim());
      setCustomDirError(null);
      await handleSubmitCustomDir(picked.trim());
    } catch (err) {
      pushToast(presentError(err, t('sections.marketplace.saveFailedToast')).message, 'error');
    }
  }, [handleSubmitCustomDir, pushToast, t]);

  const handleRemoveCustomDir = React.useCallback(
    async (targetPath: string) => {
      const current = marketplaceRef.current;
      if (!current) return;
      const nextDirs = current.customDiscoveryDirs.filter((item) => item !== targetPath);
      await applyMarketplacePatch(
        { customDiscoveryDirs: nextDirs },
        { successToast: t('sections.marketplace.customDirsRemovedToast') },
      );
    },
    [applyMarketplacePatch, t],
  );

  const detectedLocalMarketSources = React.useMemo(
    () =>
      marketSources.filter(
        (src) =>
          (src.autoDiscovered || src.kind === 'agent_marketplace_local') && src.enabled,
      ),
    [marketSources],
  );

  const canPickLocalFolder =
    canOpenLocalFiles && typeof getVerdorClient().selectDirectory === 'function';

  // 初次加载且无缓存摘要时展示柔和加载态
  if (loading && !loaded && !marketplace) {
    return (
      <div
        data-slot="settings-section-marketplace"
        aria-label={t('sections.marketplace.ariaLabel')}
        className="flex items-center gap-2 py-6 text-[13px] text-muted-foreground"
      >
        <Loader2 className="size-4 animate-spin" strokeWidth={1.75} aria-hidden="true" />
        <span>{t('sections.marketplace.rescanningButton')}</span>
      </div>
    );
  }

  // 旧版 Daemon 未返回 marketplace 配置块：优雅降级隐藏写控件（design/0041）
  if (loaded && !marketplace) {
    return (
      <div
        data-slot="settings-section-marketplace"
        aria-label={t('sections.marketplace.ariaLabel')}
        className="flex flex-col gap-6"
      >
        <div
          role="status"
          data-slot="settings-marketplace-unsupported"
          className="flex flex-wrap items-start justify-between gap-4 rounded-lg border border-amber/35 bg-amber/10 px-4 py-3.5"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 size-4 shrink-0 text-amber"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <div className="min-w-0">
              <div className="text-[13.5px] font-medium text-foreground">
                {t('sections.marketplace.unsupportedTitle')}
              </div>
              <p className="mt-1 text-[12.5px] leading-5 text-muted-foreground">
                {t('sections.marketplace.unsupportedDesc')}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-slot="settings-marketplace-open-market-btn"
            onClick={() => handleOpenMarket()}
          >
            <span>{t('sections.marketplace.openMarketButton')}</span>
            <ArrowRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </Button>
        </div>
      </div>
    );
  }

  if (!marketplace) {
    return null;
  }

  const { liveMetrics } = marketplace;
  const anyExternalEcosystemEnabled =
    marketplace.agentsEcosystem.enabled ||
    marketplace.claudeEcosystem.enabled ||
    marketplace.codexEcosystem.enabled;

  const externalEcosystemRows: ReadonlyArray<{
    readonly key: ExternalEcosystemKey;
    readonly name: string;
    readonly badge: string;
    readonly desc: string;
    readonly paths: readonly string[];
    readonly flags: EcosystemDiscoveryFlagsDto;
    readonly patchKey: 'agentsEcosystem' | 'claudeEcosystem' | 'codexEcosystem';
    readonly subItems: ReadonlyArray<{
      readonly key: SubCapabilityKey;
      readonly label: string;
      readonly pathHint?: string;
    }>;
  }> = [
    {
      key: 'agents',
      name: t('sections.marketplace.ecoAgentsName'),
      badge: t('sections.marketplace.openStandardBadge'),
      desc: t('sections.marketplace.ecoAgentsDesc'),
      paths: AGENTS_STANDARD_PATHS,
      flags: marketplace.agentsEcosystem,
      patchKey: 'agentsEcosystem',
      subItems: [
        { key: 'skills', label: t('sections.marketplace.subSkills'), pathHint: '~/.agents/skills' },
        {
          key: 'plugins',
          label: t('sections.marketplace.subPlugins'),
          pathHint: '~/.agents/plugins',
        },
      ],
    },
    {
      key: 'claude',
      name: t('sections.marketplace.ecoClaudeName'),
      badge: 'Claude Code',
      desc: t('sections.marketplace.ecoClaudeDesc'),
      paths: CLAUDE_STANDARD_PATHS,
      flags: marketplace.claudeEcosystem,
      patchKey: 'claudeEcosystem',
      subItems: [
        { key: 'skills', label: t('sections.marketplace.subSkills'), pathHint: '~/.claude/skills' },
        {
          key: 'plugins',
          label: t('sections.marketplace.subPlugins'),
          pathHint: '~/.claude/plugins',
        },
        { key: 'mcp', label: t('sections.marketplace.subMcp') },
      ],
    },
    {
      key: 'codex',
      name: t('sections.marketplace.ecoCodexName'),
      badge: 'Codex',
      desc: t('sections.marketplace.ecoCodexDesc'),
      paths: CODEX_STANDARD_PATHS,
      flags: marketplace.codexEcosystem,
      patchKey: 'codexEcosystem',
      subItems: [
        { key: 'skills', label: t('sections.marketplace.subSkills'), pathHint: '~/.codex/skills' },
        {
          key: 'plugins',
          label: t('sections.marketplace.subPlugins'),
          pathHint: '~/.codex/plugins',
        },
        { key: 'mcp', label: t('sections.marketplace.subMcp') },
      ],
    },
  ];

  return (
    <div
      data-slot="settings-section-marketplace"
      aria-label={t('sections.marketplace.ariaLabel')}
      className="flex flex-col gap-6"
    >
      {/* 顶部实时生效汇总条 + 立即重扫 + 直达应用市场 */}
      <div
        data-slot="settings-marketplace-live-summary"
        className={cn(
          'flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 tx-fast',
          marketplace.pluginsEnabled
            ? 'border-border bg-card'
            : 'border-amber/35 bg-amber/10',
        )}
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
          <span
            aria-hidden="true"
            className={cn(
              'size-2 shrink-0 rounded-full',
              marketplace.pluginsEnabled ? 'bg-done' : 'bg-amber',
            )}
          />
          {!marketplace.pluginsEnabled ? (
            <span className="text-[12.5px] font-medium text-foreground">
              {t('sections.marketplace.metricsPaused')}
            </span>
          ) : (
            <>
              <span className="text-[12.5px] text-muted-foreground tabular-nums">
                {t('sections.marketplace.metricsSummary', {
                  plugins: liveMetrics.activePlugins,
                  mcps: liveMetrics.activeMcps,
                  skills: liveMetrics.activeSkills,
                  markets: liveMetrics.activeMarkets,
                })}
              </span>
              {liveMetrics.pendingApprovals > 0 ? (
                <button
                  type="button"
                  data-slot="settings-marketplace-pending-pill"
                  onClick={() => handleOpenMarket('installed', 'plugins')}
                  className="inline-flex cursor-pointer items-center rounded-sm bg-amber/12 px-2 py-0.5 text-[11px] font-medium text-amber tx-fast hover:bg-amber/20"
                >
                  {t('sections.marketplace.metricsPendingBadge', {
                    count: liveMetrics.pendingApprovals,
                  })}
                </button>
              ) : null}
              {liveMetrics.suppressedDuplicates > 0 ? (
                <span
                  data-slot="settings-marketplace-shadowed-pill"
                  className="inline-flex items-center rounded-sm bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
                >
                  {t('sections.marketplace.metricsShadowedBadge', {
                    count: liveMetrics.suppressedDuplicates,
                  })}
                </span>
              ) : null}
            </>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={rescanning || saving}
            data-slot="settings-marketplace-rescan-btn"
            onClick={() => void handleRescan()}
          >
            <RefreshCw
              className={cn('size-3.5', rescanning && 'animate-spin')}
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span>
              {rescanning
                ? t('sections.marketplace.rescanningButton')
                : t('sections.marketplace.rescanButton')}
            </span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-slot="settings-marketplace-open-market-btn"
            onClick={() => handleOpenMarket()}
          >
            <span>{t('sections.marketplace.openMarketButton')}</span>
            <ArrowRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* 章节 1 · 全局发现与自动启用 */}
      <SettingsGroupCard
        title={t('sections.marketplace.globalSectionTitle')}
        description={t('sections.marketplace.globalSectionDesc')}
        dataSlot="settings-marketplace-global-section"
      >
        <SettingsRow
          rowId="settings-row-marketplace-enabled"
          focused={focusRowId === 'settings-row-marketplace-enabled'}
          title={t('sections.marketplace.pluginsEnabledTitle')}
          description={t('sections.marketplace.pluginsEnabledDesc')}
          dataSlot="settings-marketplace-enabled-row"
        >
          <SettingsSwitch
            checked={marketplace.pluginsEnabled}
            disabled={saving}
            onCheckedChange={(next) => void applyMarketplacePatch({ pluginsEnabled: next })}
            ariaLabel={t('sections.marketplace.pluginsEnabledTitle')}
            dataSlot="settings-marketplace-plugins-enabled-switch"
          />
        </SettingsRow>

        {!marketplace.pluginsEnabled ? (
          <div
            data-slot="settings-marketplace-disabled-banner"
            className="mt-2 flex flex-wrap items-start justify-between gap-4 rounded-lg border border-amber/35 bg-amber/10 px-4 py-3.5"
          >
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-semibold text-foreground">
                {t('sections.marketplace.disabledBannerTitle')}
              </div>
              <p className="mt-1 text-[12.5px] leading-5 text-muted-foreground">
                {t('sections.marketplace.disabledBannerDesc')}
              </p>
            </div>
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={saving}
              data-slot="settings-marketplace-reenable-btn"
              onClick={() => void applyMarketplacePatch({ pluginsEnabled: true })}
            >
              {t('sections.marketplace.disabledBannerAction')}
            </Button>
          </div>
        ) : (
          <>
            <SettingsRow
              rowId="settings-row-marketplace-auto-use-global"
              focused={focusRowId === 'settings-row-marketplace-auto-use-global'}
              title={
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span>{t('sections.marketplace.autoUseGlobalTitle')}</span>
                  <span className="inline-flex items-center rounded-sm bg-done/12 px-1.5 py-0.5 text-[11px] font-medium text-done">
                    {t('sections.marketplace.autoUseGlobalBadge')}
                  </span>
                </span>
              }
              description={t('sections.marketplace.autoUseGlobalDesc')}
              dataSlot="settings-marketplace-auto-use-global-row"
            >
              <SettingsSwitch
                checked={marketplace.autoUseGlobal}
                disabled={saving}
                onCheckedChange={(next) => void applyMarketplacePatch({ autoUseGlobal: next })}
                ariaLabel={t('sections.marketplace.autoUseGlobalTitle')}
                dataSlot="settings-marketplace-auto-use-global-switch"
              />
            </SettingsRow>

            <SettingsConditionalSubRow
              open={
                marketplace.autoUseGlobal ||
                focusRowId === 'settings-row-marketplace-trust-mode'
              }
              rowId="settings-row-marketplace-trust-mode"
              focused={focusRowId === 'settings-row-marketplace-trust-mode'}
              dataSlot="settings-marketplace-trust-mode-subrow"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1 basis-52">
                  <div className="text-[13px] font-medium text-foreground">
                    {t('sections.marketplace.trustModeLabel')}
                  </div>
                  <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
                    {marketplace.discoveryTrustMode === 'manual_all'
                      ? t('sections.marketplace.trustModeManualAllDesc')
                      : t('sections.marketplace.trustModeSafeAutoDesc')}
                  </p>
                </div>
                <SettingsSegmentedControl<MarketplaceDiscoveryTrustMode>
                  value={marketplace.discoveryTrustMode}
                  disabled={saving || !marketplace.autoUseGlobal}
                  ariaLabel={t('sections.marketplace.trustModeAria')}
                  options={[
                    {
                      value: 'safe_auto',
                      label: t('sections.marketplace.trustModeSafeAuto'),
                      dataSlot: 'settings-marketplace-trust-safe-auto',
                    },
                    {
                      value: 'manual_all',
                      label: t('sections.marketplace.trustModeManualAll'),
                      dataSlot: 'settings-marketplace-trust-manual-all',
                    },
                  ]}
                  onChange={(next) => void applyMarketplacePatch({ discoveryTrustMode: next })}
                />
              </div>
            </SettingsConditionalSubRow>

            <SettingsRow
              rowId="settings-row-marketplace-workspace-discovery"
              focused={focusRowId === 'settings-row-marketplace-workspace-discovery'}
              title={t('sections.marketplace.autoDiscoverWorkspaceTitle')}
              description={t('sections.marketplace.autoDiscoverWorkspaceDesc')}
              dataSlot="settings-marketplace-workspace-discovery-row"
            >
              <SettingsSwitch
                checked={marketplace.autoDiscoverWorkspace}
                disabled={saving}
                onCheckedChange={(next) =>
                  void applyMarketplacePatch({ autoDiscoverWorkspace: next })
                }
                ariaLabel={t('sections.marketplace.autoDiscoverWorkspaceTitle')}
                dataSlot="settings-marketplace-workspace-discovery-switch"
              />
            </SettingsRow>

            {/* 外部引擎透传模式防双重加载协同提示 */}
            <div
              data-slot="settings-marketplace-isolation-callout"
              className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-secondary/75 px-3.5 py-2.5 text-[12px] leading-5 text-muted-foreground"
            >
              <span className="min-w-0 flex-1">
                {t('sections.marketplace.isolationHintText')}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-slot="settings-marketplace-isolation-jump-btn"
                onClick={() =>
                  openSettingsModal('advanced', 'settings-row-harnesses-isolation')
                }
                className="h-7 shrink-0 px-2 text-[12px]"
              >
                <span>{t('sections.marketplace.isolationHintAction')}</span>
                <ArrowRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </Button>
            </div>
          </>
        )}
      </SettingsGroupCard>

      {/* 总开关开启时展示章节 2–4；总开关关闭时折叠收起并保留全部子配置 */}
      {marketplace.pluginsEnabled ? (
        <>
          <SettingsSectionDivider />

          {/* 章节 2 · 市场源与更新 */}
          <SettingsGroupCard
            title={t('sections.marketplace.sourcesSectionTitle')}
            description={t('sections.marketplace.sourcesSectionDesc')}
            dataSlot="settings-marketplace-sources-section"
          >
            <SettingsRow
              rowId="settings-row-marketplace-builtin-official"
              focused={focusRowId === 'settings-row-marketplace-builtin-official'}
              title={
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span>{t('sections.marketplace.builtinMarketTitle')}</span>
                  <span
                    className={cn(
                      'inline-flex items-center rounded-sm px-1.5 py-0.5 text-[11px] font-medium',
                      marketplace.builtinMarketEnabled
                        ? 'bg-emphasis/12 text-emphasis'
                        : 'bg-secondary text-muted-foreground',
                    )}
                  >
                    plugins.verdor.dev
                  </span>
                </span>
              }
              description={t('sections.marketplace.builtinMarketDesc')}
              dataSlot="settings-marketplace-builtin-official-row"
            >
              <SettingsSwitch
                checked={marketplace.builtinMarketEnabled}
                disabled={saving}
                onCheckedChange={(next) =>
                  void applyMarketplacePatch({ builtinMarketEnabled: next })
                }
                ariaLabel={t('sections.marketplace.builtinMarketTitle')}
                dataSlot="settings-marketplace-builtin-official-switch"
              />
            </SettingsRow>

            <SettingsRow
              rowId="settings-row-marketplace-local-markets"
              focused={focusRowId === 'settings-row-marketplace-local-markets'}
              title={
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span>{t('sections.marketplace.autoLocalMarketsTitle')}</span>
                  {marketplace.autoLocalMarkets && detectedLocalMarketSources.length > 0 ? (
                    <span
                      data-slot="settings-marketplace-local-markets-badge"
                      className="inline-flex items-center rounded-sm bg-lapis/12 px-1.5 py-0.5 text-[11px] font-medium text-lapis"
                    >
                      {t('sections.marketplace.autoLocalMarketsCountBadge', {
                        count: detectedLocalMarketSources.length,
                      })}
                    </span>
                  ) : null}
                </span>
              }
              description={t('sections.marketplace.autoLocalMarketsDesc')}
              dataSlot="settings-marketplace-local-markets-row"
            >
              <SettingsSwitch
                checked={marketplace.autoLocalMarkets}
                disabled={saving}
                onCheckedChange={(next) =>
                  void applyMarketplacePatch({ autoLocalMarkets: next })
                }
                ariaLabel={t('sections.marketplace.autoLocalMarketsTitle')}
                dataSlot="settings-marketplace-local-markets-switch"
              />
            </SettingsRow>

            <SettingsConditionalSubRow
              open={marketplace.autoLocalMarkets}
              dataSlot="settings-marketplace-local-markets-subrow"
            >
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={marketplace.localMarketProviders.claudeCode}
                      disabled={saving}
                      data-slot="settings-marketplace-local-provider-claude"
                      onClick={() =>
                        void applyMarketplacePatch({
                          localMarketProviders: {
                            claudeCode: !marketplace.localMarketProviders.claudeCode,
                          },
                        })
                      }
                      className={cn(
                        'inline-flex h-7 cursor-pointer items-center gap-2 rounded-md border px-2.5 text-[12px] tx-fast disabled:pointer-events-none disabled:opacity-50',
                        marketplace.localMarketProviders.claudeCode
                          ? 'border-emphasis/35 bg-emphasis/10 font-medium text-foreground'
                          : 'border-border bg-card text-muted-foreground hover:border-input hover:text-foreground',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'size-1.5 rounded-full',
                          marketplace.localMarketProviders.claudeCode
                            ? 'bg-done'
                            : 'bg-muted-foreground/45',
                        )}
                      />
                      <span>{t('sections.marketplace.localMarketProviderClaude')}</span>
                    </button>

                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={marketplace.localMarketProviders.codex}
                      disabled={saving}
                      data-slot="settings-marketplace-local-provider-codex"
                      onClick={() =>
                        void applyMarketplacePatch({
                          localMarketProviders: {
                            codex: !marketplace.localMarketProviders.codex,
                          },
                        })
                      }
                      className={cn(
                        'inline-flex h-7 cursor-pointer items-center gap-2 rounded-md border px-2.5 text-[12px] tx-fast disabled:pointer-events-none disabled:opacity-50',
                        marketplace.localMarketProviders.codex
                          ? 'border-emphasis/35 bg-emphasis/10 font-medium text-foreground'
                          : 'border-border bg-card text-muted-foreground hover:border-input hover:text-foreground',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'size-1.5 rounded-full',
                          marketplace.localMarketProviders.codex
                            ? 'bg-done'
                            : 'bg-muted-foreground/45',
                        )}
                      />
                      <span>{t('sections.marketplace.localMarketProviderCodex')}</span>
                    </button>
                  </div>

                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-slot="settings-marketplace-view-sources-btn"
                    onClick={() => handleOpenMarket('sources')}
                    className="h-7 px-2 text-[12px]"
                  >
                    <span>{t('sections.marketplace.viewAllSourcesAction')}</span>
                    <ArrowRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  </Button>
                </div>

                {detectedLocalMarketSources.length > 0 ? (
                  <div
                    data-slot="settings-marketplace-detected-sources-list"
                    className="flex flex-wrap gap-1.5"
                  >
                    {detectedLocalMarketSources.map((src) => {
                      const isCodex = src.ecosystem.toLowerCase().includes('codex');
                      return (
                        <span
                          key={src.id}
                          className="inline-flex items-center gap-1.5 rounded-md bg-secondary px-2 py-0.5 text-[11.5px] text-foreground"
                        >
                          <span
                            aria-hidden="true"
                            className={cn('size-1.5 rounded-full', !isCodex && 'bg-lapis')}
                            style={
                              isCodex ? { backgroundColor: 'var(--verdor-plum)' } : undefined
                            }
                          />
                          <span>{src.name}</span>
                          {src.itemCount > 0 ? (
                            <span className="text-[11px] text-muted-foreground tabular-nums">
                              · {src.itemCount}
                            </span>
                          ) : null}
                        </span>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </SettingsConditionalSubRow>

            <SettingsRow
              rowId="settings-row-marketplace-auto-updates"
              focused={focusRowId === 'settings-row-marketplace-auto-updates'}
              title={t('sections.marketplace.autoCheckUpdatesTitle')}
              description={t('sections.marketplace.autoCheckUpdatesDesc')}
              dataSlot="settings-marketplace-auto-updates-row"
            >
              <SettingsSwitch
                checked={marketplace.autoCheckUpdates}
                disabled={saving}
                onCheckedChange={(next) =>
                  void applyMarketplacePatch({ autoCheckUpdates: next })
                }
                ariaLabel={t('sections.marketplace.autoCheckUpdatesTitle')}
                dataSlot="settings-marketplace-auto-updates-switch"
              />
            </SettingsRow>
          </SettingsGroupCard>

          <SettingsSectionDivider />

          {/* 章节 3 · 标准文件夹自动识别 */}
          <SettingsGroupCard
            rowId="settings-row-marketplace-ecosystems"
            focused={focusRowId === 'settings-row-marketplace-ecosystems'}
            title={t('sections.marketplace.ecosystemsSectionTitle')}
            description={t('sections.marketplace.ecosystemsSectionDesc')}
            dataSlot="settings-marketplace-ecosystems-section"
            headerRight={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={saving}
                data-slot="settings-marketplace-bulk-ecosystems-btn"
                onClick={() => {
                  const next = !anyExternalEcosystemEnabled;
                  void applyMarketplacePatch({
                    agentsEcosystem: { enabled: next },
                    claudeEcosystem: { enabled: next },
                    codexEcosystem: { enabled: next },
                  });
                }}
                className="h-7 px-2 text-[12px]"
              >
                {anyExternalEcosystemEnabled
                  ? t('sections.marketplace.disableAllExternalBtn')
                  : t('sections.marketplace.enableAllExternalBtn')}
              </Button>
            }
          >
            <div className="flex flex-col gap-1">
              {/* 3.1 Verdor 核心标准目录（锁定启用） */}
              <div
                data-slot="settings-marketplace-eco-verdor"
                className="-mx-3 rounded-lg px-3 py-3 tx-fast hover:bg-accent/40"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span
                      aria-hidden="true"
                      className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-emphasis/12 text-emphasis"
                    >
                      <Leaf className="size-4" strokeWidth={1.75} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13.5px] font-medium text-foreground">
                          {t('sections.marketplace.ecoVerdorName')}
                        </span>
                        <span className="inline-flex items-center rounded-sm bg-emphasis/12 px-1.5 py-0.5 text-[11px] font-medium text-emphasis">
                          {t('sections.marketplace.coreLockedBadge')}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
                        {t('sections.marketplace.ecoVerdorDesc')}
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {VERDOR_STANDARD_PATHS.map((dirPath) => (
                          <span
                            key={dirPath}
                            className="rounded-sm bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground select-text"
                          >
                            {dirPath}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                  <span className="mt-1 inline-flex shrink-0 items-center rounded-sm bg-emphasis/12 px-2 py-0.5 text-[11px] font-medium text-emphasis">
                    {t('sections.marketplace.coreLockedBadge')}
                  </span>
                </div>
              </div>

              {/* 3.2 外部标准生态目录（.agents / .claude / .codex） */}
              {externalEcosystemRows.map((eco) => {
                const isExpanded = expandedEco[eco.key];
                const renderEcoIcon = () => {
                  if (eco.key === 'agents') {
                    return (
                      <span
                        aria-hidden="true"
                        className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-done/12 text-done"
                      >
                        <Boxes className="size-4" strokeWidth={1.75} />
                      </span>
                    );
                  }
                  if (eco.key === 'claude') {
                    return (
                      <span
                        aria-hidden="true"
                        className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-lapis/12 text-lapis"
                      >
                        <Sparkles className="size-4" strokeWidth={1.75} />
                      </span>
                    );
                  }
                  return (
                    <span
                      aria-hidden="true"
                      className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-md"
                      style={{
                        backgroundColor: 'color-mix(in srgb, var(--verdor-plum) 14%, transparent)',
                        color: 'var(--verdor-plum)',
                      }}
                    >
                      <Terminal className="size-4" strokeWidth={1.75} />
                    </span>
                  );
                };

                return (
                  <div
                    key={eco.key}
                    data-slot={`settings-marketplace-eco-${eco.key}`}
                    className="-mx-3 rounded-lg tx-fast"
                  >
                    <div className="flex items-start justify-between gap-3 rounded-lg px-3 py-3 tx-fast hover:bg-accent/40">
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        {renderEcoIcon()}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[13.5px] font-medium text-foreground">
                              {eco.name}
                            </span>
                            <span className="inline-flex items-center rounded-sm bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                              {eco.badge}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
                            {eco.desc}
                          </p>
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {eco.paths.map((dirPath) => (
                              <span
                                key={dirPath}
                                className="rounded-sm bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground select-text"
                              >
                                {dirPath}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="mt-1 flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          aria-label={eco.name}
                          data-slot={`settings-marketplace-eco-${eco.key}-expand`}
                          onClick={() =>
                            setExpandedEco((prev) => ({
                              ...prev,
                              [eco.key]: !prev[eco.key],
                            }))
                          }
                          className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                        >
                          <ChevronDown
                            className={cn(
                              'size-4 transition-transform duration-150',
                              isExpanded && 'rotate-180',
                            )}
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        </button>
                        <SettingsSwitch
                          checked={eco.flags.enabled}
                          disabled={saving}
                          onCheckedChange={(next) =>
                            void applyMarketplacePatch({
                              [eco.patchKey]: { enabled: next },
                            })
                          }
                          ariaLabel={eco.name}
                          dataSlot={`settings-marketplace-eco-${eco.key}-switch`}
                        />
                      </div>
                    </div>

                    {isExpanded ? (
                      <div
                        data-slot={`settings-marketplace-eco-${eco.key}-subs`}
                        className="mb-2 ml-11 border-l border-border/75 pl-3.5 pr-3 pt-1 flex flex-col gap-1"
                      >
                        {eco.subItems.map((sub) => {
                          const isChecked = eco.flags.enabled && eco.flags[sub.key];
                          return (
                            <button
                              key={sub.key}
                              type="button"
                              role="checkbox"
                              aria-checked={isChecked}
                              disabled={!eco.flags.enabled || saving}
                              data-slot={`settings-marketplace-eco-${eco.key}-sub-${sub.key}`}
                              onClick={() =>
                                void applyMarketplacePatch({
                                  [eco.patchKey]: { [sub.key]: !eco.flags[sub.key] },
                                })
                              }
                              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] tx-fast hover:bg-accent/40 disabled:pointer-events-none disabled:opacity-45"
                            >
                              <span className="flex min-w-0 flex-wrap items-center gap-2">
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    'inline-flex size-4 shrink-0 items-center justify-center rounded-sm border tx-fast',
                                    isChecked
                                      ? 'border-primary bg-primary text-primary-foreground'
                                      : 'border-input bg-background text-transparent',
                                  )}
                                >
                                  <Check className="size-3" strokeWidth={2.5} />
                                </span>
                                <span className="font-medium text-foreground">{sub.label}</span>
                                {sub.pathHint ? (
                                  <span className="font-mono text-[11px] text-muted-foreground">
                                    {sub.pathHint}
                                  </span>
                                ) : null}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {/* 3.3 自定义附加扫描目录 */}
              <div
                data-settings-row-id="settings-row-marketplace-custom-dirs"
                data-slot="settings-marketplace-custom-dirs"
                className={cn(
                  '-mx-3 rounded-lg tx-fast',
                  focusRowId === 'settings-row-marketplace-custom-dirs' &&
                    'settings-row-focus-pulse',
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg px-3 py-3 tx-fast hover:bg-accent/40">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span
                      aria-hidden="true"
                      className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-foreground"
                    >
                      <FolderPlus className="size-4" strokeWidth={1.75} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13.5px] font-medium text-foreground">
                          {t('sections.marketplace.customDirsTitle')}
                        </span>
                        {marketplace.customDiscoveryDirs.length > 0 ? (
                          <span className="inline-flex items-center rounded-sm bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
                            {marketplace.customDiscoveryDirs.length} / {MAX_CUSTOM_DISCOVERY_DIRS}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
                        {t('sections.marketplace.customDirsDesc')}
                      </p>
                    </div>
                  </div>

                  <div className="mt-0.5 flex shrink-0 items-center gap-1.5">
                    {canPickLocalFolder ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={
                          saving ||
                          marketplace.customDiscoveryDirs.length >= MAX_CUSTOM_DISCOVERY_DIRS
                        }
                        data-slot="settings-marketplace-custom-dirs-browse-btn"
                        onClick={() => void handleBrowseLocalDir()}
                        className="h-7 px-2.5 text-[12px]"
                      >
                        <FolderOpen className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                        <span>{t('sections.marketplace.customDirsBrowseBtn')}</span>
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={
                        saving ||
                        (!addingCustomDir &&
                          marketplace.customDiscoveryDirs.length >= MAX_CUSTOM_DISCOVERY_DIRS)
                      }
                      data-slot="settings-marketplace-custom-dirs-add-btn"
                      onClick={() => {
                        if (addingCustomDir) {
                          cancelAddCustomDir();
                        } else {
                          setAddingCustomDir(true);
                          setCustomDirError(null);
                          if (
                            typeof window !== 'undefined' &&
                            typeof window.requestAnimationFrame === 'function'
                          ) {
                            window.requestAnimationFrame(() => {
                              customDirInputRef.current?.focus();
                            });
                          }
                        }
                      }}
                      className="h-7 px-2 text-[12px]"
                    >
                      {addingCustomDir
                        ? t('sections.marketplace.customDirsCancelBtn')
                        : t('sections.marketplace.customDirsAddBtn')}
                    </Button>
                  </div>
                </div>

                <div className="mb-2 ml-11 border-l border-border/75 pl-3.5 pr-3 pt-1 space-y-2">
                  {marketplace.customDiscoveryDirs.length === 0 && !addingCustomDir ? (
                    <p
                      data-slot="settings-marketplace-custom-dirs-empty"
                      className="py-1 text-[12px] text-muted-foreground"
                    >
                      {t('sections.marketplace.customDirsEmpty')}
                    </p>
                  ) : null}

                  {marketplace.customDiscoveryDirs.map((dirPath, idx) => (
                    <div
                      key={dirPath}
                      data-slot="settings-marketplace-custom-dir-item"
                      className="flex items-center justify-between gap-2 rounded-md bg-secondary/75 px-2.5 py-1.5"
                    >
                      <span
                        title={dirPath}
                        className="min-w-0 flex-1 truncate font-mono text-[12px] text-foreground select-text"
                      >
                        {dirPath}
                      </span>
                      <button
                        type="button"
                        aria-label={t('sections.marketplace.customDirsRemoveAria', {
                          path: dirPath,
                        })}
                        data-slot={`settings-marketplace-remove-dir-${idx}`}
                        disabled={saving}
                        onClick={() => void handleRemoveCustomDir(dirPath)}
                        className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-destructive/10 hover:text-destructive disabled:pointer-events-none disabled:opacity-45"
                      >
                        <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </div>
                  ))}

                  {addingCustomDir ? (
                    <form
                      data-settings-inner-escape="true"
                      data-slot="settings-marketplace-custom-dir-form"
                      className="space-y-1.5 pt-0.5"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void handleSubmitCustomDir();
                      }}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={customDirInputRef}
                          type="text"
                          value={customDirDraft}
                          disabled={saving}
                          aria-invalid={Boolean(customDirError)}
                          aria-label={t('sections.marketplace.customDirsTitle')}
                          placeholder={
                            canPickLocalFolder
                              ? t('sections.marketplace.customDirsPlaceholderLocal')
                              : t('sections.marketplace.customDirsPlaceholderRemote')
                          }
                          data-slot="settings-marketplace-custom-dir-input"
                          onChange={(event) => {
                            setCustomDirDraft(event.target.value);
                            if (customDirError) setCustomDirError(null);
                          }}
                          onKeyDown={(event) => {
                            if (event.nativeEvent.isComposing) return;
                            if (event.key === 'Escape') {
                              event.preventDefault();
                              event.stopPropagation();
                              cancelAddCustomDir();
                            }
                          }}
                          className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 font-mono text-[12px] text-foreground select-text tx-fast focus:border-primary/65 focus:outline-none aria-invalid:border-destructive"
                        />
                        <Button
                          type="submit"
                          variant="default"
                          size="sm"
                          disabled={saving}
                          data-slot="settings-marketplace-custom-dir-confirm-btn"
                        >
                          {t('sections.marketplace.customDirsConfirmBtn')}
                        </Button>
                      </div>
                      {customDirError ? (
                        <p
                          role="alert"
                          data-slot="settings-marketplace-custom-dir-error"
                          className="text-[12px] leading-5 text-destructive"
                        >
                          {customDirError}
                        </p>
                      ) : null}
                    </form>
                  ) : null}
                </div>
              </div>
            </div>
          </SettingsGroupCard>

          <SettingsSectionDivider />

          {/* 章节 4 · 直达应用市场桥接卡 */}
          <div
            data-slot="settings-marketplace-bridge-card"
            className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-card px-4 py-3.5"
          >
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <span
                aria-hidden="true"
                className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-emphasis/12 text-emphasis"
              >
                <Store className="size-4" strokeWidth={1.75} />
              </span>
              <div className="min-w-0">
                <div className="text-[13.5px] font-medium text-foreground">
                  {t('sections.marketplace.bridgeTitle')}
                </div>
                <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
                  {t('sections.marketplace.bridgeDesc')}
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="settings-marketplace-bridge-btn"
              onClick={() => handleOpenMarket('installed', 'plugins')}
              className="shrink-0"
            >
              <span>{t('sections.marketplace.bridgeAction')}</span>
              <ArrowRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
};
MarketplaceSection.displayName = 'MarketplaceSection';
