/**
 * `[Renderer]` 外部智能体引擎（Codex / Claude Code）第三方模型与提供商读写编辑区块（`BUG 0160`）。
 *
 * @remarks
 * 嵌入 {@link EngineDetailView} 中，承接「设置 → 智能体引擎 → 单引擎详情页」的第三方模型配置管理：
 * - 自动从守护进程读取本机原生配置（`~/.codex/config.toml`、`~/.claude/settings.json`）或独立账号隔离目录配置；
 * - 支持增删改第三方服务商、自定义模型与默认模型，保存时双向原位写回原生配置并自动刷新模型选择器；
 * - 严格遵守 `spec/0007`（自然中文、零协议黑话）、`spec/0008`（100% 语义 Token、零 `transition-all`、输入区 `select-text`）
 *   以及 Write-Only 密钥安全边界（绝不回显明文令牌）。
 */

import * as React from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  FileCode2,
  KeyRound,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Server,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import {
  DEFAULT_HARNESS_ACCOUNT_ID,
  normalizeAccountId,
  type HarnessAccountSummary__Output,
  type HarnessThirdPartyModelsConfig__Output,
  type ModelCatalogBinding__Output,
  type ModelCatalogCandidate__Output,
  type UnregisteredModelEntry__Output,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { formatContextBadgeText } from '@/features/composer/providerCatalog';
import { invalidateModelMetadataCatalog } from '@/features/composer/useModelMetadataCatalog';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { getSettingsScopedClient, useSettingsTargetDevice } from '../settingsTargetNode';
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
import { SettingsCheckbox, SettingsGroupCard, SettingsRow } from './SettingRow';
import { SettingsSelect } from './SettingsSelect';

// ==============================
// 导出属性契约与支持判定辅助
// ==============================

/** {@link EngineThirdPartyModelsSection} 组件输入属性。 */
export interface EngineThirdPartyModelsSectionProps {
  /** 当前引擎标识（如 `codex`、`claude-code`）。 */
  readonly providerId: string;
  /** 当前引擎展示名称。 */
  readonly displayName: string;
  /** 当前引擎可用账号列表（用于多账号下按账号查看/编辑各自配置）。 */
  readonly accounts: readonly HarnessAccountSummary__Output[];
  /** 当前引擎默认账号 ID。 */
  readonly defaultAccountId: string;
  /** 可选：来自底栏或外部深链定位的目标模型 ID（加载完成后自动滚动并柔和高亮，`design/0069`）。 */
  readonly focusModelId?: string | null;
  /** 配置保存并同步成功后的回调（用于刷新引擎与模型选择器缓存）。 */
  readonly onMutated: () => void;
}

/** 判断指定外部引擎是否支持原生第三方模型配置读取与双向同步编辑。 */
export function supportsEngineThirdPartyModels(providerId: string): boolean {
  const norm = providerId.trim().toLowerCase();
  return norm === 'codex' || norm === 'claude-code' || norm === 'claude_code';
}

// ==============================
// 私有草稿模型与映射工具
// ==============================

/** 外部引擎（Codex / Claude Code）原生配置中的第三方服务商编辑草稿结构（`design/0069`）。 */
export interface ThirdPartyProviderDraft {
  /** 表单列表稳定渲染键。 */
  readonly key: string;
  /** 服务商标识 ID。 */
  readonly id: string;
  /** 服务商展示名称。 */
  readonly displayName: string;
  /** 自定义 API 接入地址。 */
  readonly baseUrl: string;
  /** 凭据读取环境变量名。 */
  readonly envKey: string;
  /** 底层协议线格式标识（如 `responses` / `chat`）。 */
  readonly wireApi: string;
  /** 是否依赖 OpenAI 原生认证链路。 */
  readonly requiresOpenaiAuth: boolean;
  /** 服务端是否已配置内联访问令牌。 */
  readonly hasInlineToken: boolean;
  /** 已配置内联令牌的脱敏尾号提示。 */
  readonly inlineTokenHint: string;
  /** 本次表单待单向写入的新明文令牌（仅存内存）。 */
  readonly inlineToken: string;
  /** 是否请求清除既有内联令牌。 */
  readonly clearInlineToken: boolean;
}

/** 外部引擎原生配置中的单条自定义模型及上下文映射草稿结构（`design/0069`）。 */
export interface ThirdPartyModelDraft {
  /** 表单列表稳定渲染键。 */
  readonly key: string;
  /** 模型唯一标识符。 */
  readonly modelId: string;
  /** 模型可读展示名。 */
  readonly displayName: string;
  /** 关联的服务商标识。 */
  readonly providerId: string;
  /** Codex 对应的 Profile 名称。 */
  readonly profileName: string;
  /** 默认推理强度档位。 */
  readonly reasoningEffort: string;
  /** 原生配置中声明的上下文长度（Codex 对应 `model_context_window`，保存时原位透传）。 */
  readonly contextWindow: number;
  /** 当前生效的标准目录映射引用（只读富化字段）。 */
  readonly catalogRef: string;
  /** 当前生效的上下文来源标识（`native_codex` / `explicit` / `catalog_ref` / `catalog_auto` 等）。 */
  readonly matchSource: string;
  /** 经五级优先级计算出的最终生效上下文上限（Token 数）。 */
  readonly effectiveContextWindow: number;
  /** 映射目标模型展示名或离线快照名。 */
  readonly cachedDisplayName: string;
}

/** 近期会话观测到但未出现在引擎原生自定义列表中的模型展示条目（`design/0069`）。 */
export interface ObservedEngineModelItem {
  readonly modelId: string;
  readonly displayName: string;
  readonly effectiveContextWindow: number;
  readonly catalogRef: string;
  readonly matchSource: string;
  readonly cachedDisplayName: string;
  readonly bindingId: string;
  readonly recommended: readonly ModelCatalogCandidate__Output[];
  readonly sourceLabels: readonly string[];
}

/** Claude Code 原生多槽位（Sonnet / Opus / Haiku / SmallFast）与自定义默认模型草稿结构。 */
export interface ThirdPartyClaudeSlotsDraft {
  /** Sonnet 槽位覆盖模型 ID。 */
  readonly sonnetModel: string;
  /** Opus 槽位覆盖模型 ID。 */
  readonly opusModel: string;
  /** Haiku 槽位覆盖模型 ID。 */
  readonly haikuModel: string;
  /** 轻量快速槽位覆盖模型 ID。 */
  readonly smallFastModel: string;
  /** 自定义模型选项 ID。 */
  readonly customModelOption: string;
  /** 自定义模型选项展示名。 */
  readonly customModelOptionName: string;
}

function makeDraftKey(prefix: string, idx: number, seed: string): string {
  return `${prefix}-${idx}-${seed || 'item'}`;
}

function parsePositiveContextTokens(raw?: string | number | null): number {
  const n = typeof raw === 'number' ? raw : Number(raw ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

function normalizeScopeId(raw?: string | null): string {
  const clean = (raw ?? '').trim().toLowerCase();
  return clean === 'claude_code' ? 'claude-code' : clean;
}

/** 将账号 ID 归一化为 `ModelCatalogBinding` 维度（默认账号统一映射为空串 `''`）。 */
export function normalizeBindingAccount(accountId?: string | null): string {
  const clean = (accountId ?? '').trim().toLowerCase();
  return !clean || clean === DEFAULT_HARNESS_ACCOUNT_ID ? '' : clean;
}

/** 从概览绑定的 `registered` 列表中按 `(scopeProviderId, accountId, modelId)` 精确查找绑定记录。 */
export function findExactBindingForModel(
  bindings: readonly ModelCatalogBinding__Output[] | undefined,
  scopeProviderId: string,
  accountId: string,
  modelId: string,
): ModelCatalogBinding__Output | null {
  if (!bindings || bindings.length === 0) return null;
  const normScope = normalizeScopeId(scopeProviderId);
  const normAcct = normalizeBindingAccount(accountId);
  const normModel = modelId.trim().toLowerCase();
  if (!normScope || !normModel) return null;
  for (const b of bindings) {
    if (
      normalizeScopeId(b.scopeProviderId) === normScope &&
      normalizeBindingAccount(b.accountId) === normAcct &&
      (b.modelId || '').trim().toLowerCase() === normModel
    ) {
      return b;
    }
  }
  return null;
}

/**
 * 从跨引擎概览中筛选属于当前引擎与账号、且未出现在原生自定义 `models` 列表中的近期会话模型，
 * 以便在「近期会话使用」轻分组中原地完成标准映射或上下文上限补充（均落盘至幽篁配置）。
 */
export function deriveObservedEngineModels(
  scopeProviderId: string,
  selectedAccountId: string,
  nativeModels: readonly Pick<ThirdPartyModelDraft, 'modelId'>[],
  unregistered: readonly UnregisteredModelEntry__Output[],
  registered: readonly ModelCatalogBinding__Output[],
  t?: SettingsTranslateFn,
): readonly ObservedEngineModelItem[] {
  const registeredSourceLabel = t
    ? t('components.engineThirdParty.registeredBindingSourceLabel')
    : String(
        rendererI18n.t('components.engineThirdParty.registeredBindingSourceLabel', {
          ns: 'settings',
          lng: getActiveRendererLocale(),
        }),
      );
  const normScope = normalizeScopeId(scopeProviderId);
  const normAcct = normalizeBindingAccount(selectedAccountId);
  const nativeSet = new Set(
    nativeModels.map((m) => m.modelId.trim().toLowerCase()).filter(Boolean),
  );
  const seen = new Set<string>();
  const out: ObservedEngineModelItem[] = [];

  for (const u of unregistered) {
    const mid = (u.modelId || '').trim();
    if (!mid) continue;
    const low = mid.toLowerCase();
    if (nativeSet.has(low) || seen.has(low)) continue;
    const entryAcct = normalizeBindingAccount(u.accountId);
    if (entryAcct !== '' && entryAcct !== normAcct) continue;

    seen.add(low);
    const binding = findExactBindingForModel(registered, normScope, normAcct, mid);
    const effectiveCtx = binding
      ? parsePositiveContextTokens(
          binding.resolvedPreview?.contextWindow ??
            binding.contextWindow ??
            binding.cachedContextWindow,
        )
      : 0;
    const matchSource = binding
      ? (binding.resolvedPreview?.matchSource || '').trim() ||
        (parsePositiveContextTokens(binding.contextWindow) > 0
          ? 'explicit'
          : binding.catalogRef
            ? 'catalog_ref'
            : '')
      : '';

    out.push({
      modelId: mid,
      displayName: (binding?.displayName || mid).trim(),
      effectiveContextWindow: effectiveCtx,
      catalogRef: (binding?.catalogRef || '').trim(),
      matchSource,
      cachedDisplayName: (
        binding?.cachedDisplayName ||
        binding?.resolvedPreview?.name ||
        ''
      ).trim(),
      bindingId: binding?.bindingId || '',
      recommended: u.recommended ?? [],
      sourceLabels: u.sourceLabels ?? [],
    });
  }

  for (const b of registered) {
    if (normalizeScopeId(b.scopeProviderId) !== normScope) continue;
    if (normalizeBindingAccount(b.accountId) !== normAcct) continue;
    const mid = (b.modelId || '').trim();
    if (!mid) continue;
    const low = mid.toLowerCase();
    if (nativeSet.has(low) || seen.has(low)) continue;

    seen.add(low);
    const effectiveCtx = parsePositiveContextTokens(
      b.resolvedPreview?.contextWindow ?? b.contextWindow ?? b.cachedContextWindow,
    );
    const matchSource =
      (b.resolvedPreview?.matchSource || '').trim() ||
      (parsePositiveContextTokens(b.contextWindow) > 0
        ? 'explicit'
        : b.catalogRef
          ? 'catalog_ref'
          : '');

    out.push({
      modelId: mid,
      displayName: (b.displayName || mid).trim(),
      effectiveContextWindow: effectiveCtx,
      catalogRef: (b.catalogRef || '').trim(),
      matchSource,
      cachedDisplayName: (b.cachedDisplayName || b.resolvedPreview?.name || '').trim(),
      bindingId: b.bindingId || '',
      recommended: [],
      sourceLabels: [registeredSourceLabel],
    });
  }

  return out;
}

/** 将守护进程返回的脱敏原生配置水合为页面编辑草稿（严守 Write-Only 零明文令牌）。 */
export function hydrateThirdPartyModelsDraft(cfg: HarnessThirdPartyModelsConfig__Output): {
  activeProviderId: string;
  defaultModel: string;
  providers: ThirdPartyProviderDraft[];
  models: ThirdPartyModelDraft[];
  claudeSlots: ThirdPartyClaudeSlotsDraft;
  authTokenEnvKey: 'ANTHROPIC_AUTH_TOKEN' | 'ANTHROPIC_API_KEY';
} {
  const providers: ThirdPartyProviderDraft[] = (cfg.providers ?? []).map((p, idx) => ({
    key: makeDraftKey('prov', idx, p.id),
    id: p.id,
    displayName: p.displayName,
    baseUrl: p.baseUrl,
    envKey: p.envKey,
    wireApi: p.wireApi || 'responses',
    requiresOpenaiAuth: p.requiresOpenaiAuth,
    hasInlineToken: p.hasInlineToken,
    inlineTokenHint: p.inlineTokenHint,
    inlineToken: '',
    clearInlineToken: false,
  }));

  const models: ThirdPartyModelDraft[] = (cfg.models ?? []).map((m, idx) => ({
    key: makeDraftKey('model', idx, m.modelId),
    modelId: m.modelId,
    displayName: m.displayName || m.modelId,
    providerId: m.providerId,
    profileName: m.profileName,
    reasoningEffort: m.reasoningEffort,
    contextWindow: parsePositiveContextTokens(m.contextWindow),
    catalogRef: m.catalogRef || '',
    matchSource: m.matchSource || '',
    effectiveContextWindow: parsePositiveContextTokens(m.effectiveContextWindow),
    cachedDisplayName: m.cachedDisplayName || '',
  }));

  const slots = cfg.claudeSlots;
  const authTokenEnvKey =
    cfg.authTokenEnvKey === 'ANTHROPIC_API_KEY' ? 'ANTHROPIC_API_KEY' : 'ANTHROPIC_AUTH_TOKEN';

  return {
    activeProviderId: cfg.activeProviderId || '',
    defaultModel: cfg.defaultModel || '',
    providers,
    models,
    claudeSlots: {
      sonnetModel: slots?.sonnetModel ?? '',
      opusModel: slots?.opusModel ?? '',
      haikuModel: slots?.haikuModel ?? '',
      smallFastModel: slots?.smallFastModel ?? '',
      customModelOption: slots?.customModelOption ?? '',
      customModelOptionName: slots?.customModelOptionName ?? '',
    },
    authTokenEnvKey,
  };
}

// ==============================
// 导出第三方模型配置区块组件
// ==============================

/**
 * `[Renderer]` 外部引擎（Codex / Claude Code）第三方服务商与自定义模型配置卡片。
 */
export const EngineThirdPartyModelsSection: React.FC<EngineThirdPartyModelsSectionProps> = ({
  providerId,
  displayName,
  accounts,
  defaultAccountId,
  focusModelId = null,
  onMutated,
}) => {
  const { t } = useAppTranslation('settings');
  const { targetNodeId, nodeKey } = useSettingsTargetDevice();
  const pushToast = useUiStore((s) => s.pushToast);

  const codexWireApiOptions = React.useMemo(
    () => [
      { value: 'responses', label: t('components.engineThirdParty.codexWireApiResponses') },
      { value: 'chat', label: t('components.engineThirdParty.codexWireApiChat') },
    ],
    [t],
  );
  const codexModelEffortOptions = React.useMemo(
    () => [
      { value: '', label: t('components.engineThirdParty.effortDefault') },
      { value: 'low', label: t('components.engineThirdParty.effortLow') },
      { value: 'medium', label: t('components.engineThirdParty.effortMedium') },
      { value: 'high', label: t('components.engineThirdParty.effortHigh') },
      { value: 'xhigh', label: t('components.engineThirdParty.effortXhigh') },
    ],
    [t],
  );
  const normProviderId = providerId.trim().toLowerCase() === 'claude_code'
    ? 'claude-code'
    : providerId.trim().toLowerCase();
  const isCodex = normProviderId === 'codex';
  const isClaude = normProviderId === 'claude-code';

  const { overview, unregisteredByProvider, refresh: refreshOverview } =
    useModelRegistryOverview(nodeKey);

  const [selectedAccountId, setSelectedAccountId] = React.useState<string>(() =>
    normalizeAccountId(defaultAccountId),
  );
  const [loadedConfig, setLoadedConfig] = React.useState<HarnessThirdPartyModelsConfig__Output | null>(
    null,
  );
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [dirty, setDirty] = React.useState(false);
  const [codexShadowHint, setCodexShadowHint] = React.useState<string | null>(null);
  const [editingContextRowKey, setEditingContextRowKey] = React.useState<string | null>(null);
  const [busyModelId, setBusyModelId] = React.useState<string | null>(null);
  const [highlightedModelId, setHighlightedModelId] = React.useState<string | null>(null);

  // 表单草稿状态
  const [activeProviderId, setActiveProviderId] = React.useState('');
  const [defaultModel, setDefaultModel] = React.useState('');
  const [providers, setProviders] = React.useState<ThirdPartyProviderDraft[]>([]);
  const [models, setModels] = React.useState<ThirdPartyModelDraft[]>([]);
  const [claudeSlots, setClaudeSlots] = React.useState<ThirdPartyClaudeSlotsDraft>({
    sonnetModel: '',
    opusModel: '',
    haikuModel: '',
    smallFastModel: '',
    customModelOption: '',
    customModelOptionName: '',
  });
  const [authTokenEnvKey, setAuthTokenEnvKey] = React.useState<
    'ANTHROPIC_AUTH_TOKEN' | 'ANTHROPIC_API_KEY'
  >('ANTHROPIC_AUTH_TOKEN');

  // 展开/新建行内状态
  const [expandedProviderKey, setExpandedProviderKey] = React.useState<string | null>(null);
  const [newModelId, setNewModelId] = React.useState('');
  const [newModelProviderId, setNewModelProviderId] = React.useState('');
  const [newModelEffort, setNewModelEffort] = React.useState('');
  const [claudeSlotsOpen, setClaudeSlotsOpen] = React.useState(false);

  const sectionRootRef = React.useRef<HTMLDivElement | null>(null);
  const reqGenRef = React.useRef(0);
  const bindingActionSeqRef = React.useRef(0);
  const activeNodeKeyRef = React.useRef(nodeKey);
  const lastFocusedKeyRef = React.useRef<string | null>(null);
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      reqGenRef.current += 1;
      bindingActionSeqRef.current += 1;
    };
  }, []);

  // 当账号列表变化且当前所选账号被删除时回落默认账号
  React.useEffect(() => {
    if (accounts.length === 0) return;
    const exists = accounts.some((a) => normalizeAccountId(a.accountId) === selectedAccountId);
    if (!exists) {
      setSelectedAccountId(normalizeAccountId(defaultAccountId));
    }
  }, [accounts, defaultAccountId, selectedAccountId]);

  const applyConfigToDraft = React.useCallback(
    (
      cfg: HarnessThirdPartyModelsConfig__Output,
      options?: {
        readonly preserveShadowClearedModelId?: string;
        readonly shadowFallback?: {
          readonly catalogRef: string;
          readonly effectiveContextWindow: number;
          readonly cachedDisplayName: string;
        };
      },
    ) => {
      const hydrated = hydrateThirdPartyModelsDraft(cfg);
      setLoadedConfig(cfg);
      setActiveProviderId(hydrated.activeProviderId);
      setDefaultModel(hydrated.defaultModel);
      setProviders(hydrated.providers);

      const shadowModelLower = (options?.preserveShadowClearedModelId ?? '').trim().toLowerCase();
      if (shadowModelLower) {
        setModels(
          hydrated.models.map((item) =>
            item.modelId.trim().toLowerCase() === shadowModelLower
              ? {
                  ...item,
                  contextWindow: 0,
                  catalogRef: options?.shadowFallback?.catalogRef || item.catalogRef,
                  matchSource: 'catalog_ref',
                  effectiveContextWindow:
                    options?.shadowFallback?.effectiveContextWindow || item.effectiveContextWindow,
                  cachedDisplayName:
                    options?.shadowFallback?.cachedDisplayName || item.cachedDisplayName,
                }
              : item,
          ),
        );
        setDirty(true);
      } else {
        setModels(hydrated.models);
        setDirty(false);
        setCodexShadowHint(null);
      }

      setClaudeSlots(hydrated.claudeSlots);
      setAuthTokenEnvKey(hydrated.authTokenEnvKey);
      setNewModelProviderId(hydrated.activeProviderId || hydrated.providers[0]?.id || '');
      // 若 Claude 已有别名映射值，自动展开以便直观查看
      if (
        hydrated.claudeSlots.sonnetModel ||
        hydrated.claudeSlots.opusModel ||
        hydrated.claudeSlots.haikuModel ||
        hydrated.claudeSlots.smallFastModel
      ) {
        setClaudeSlotsOpen(true);
      }
    },
    [],
  );

  const fetchConfig = React.useCallback(
    async (
      targetAccountId: string,
      options?: {
        readonly preserveShadowClearedModelId?: string;
        readonly shadowFallback?: {
          readonly catalogRef: string;
          readonly effectiveContextWindow: number;
          readonly cachedDisplayName: string;
        };
      },
    ) => {
      const client = getSettingsScopedClient(targetNodeId);
      if (typeof client.getHarnessThirdPartyModels !== 'function') {
        setLoadError(t('components.engineThirdParty.errorReadUnsupported'));
        return;
      }
      const gen = ++reqGenRef.current;
      const expectedNodeKey = activeNodeKeyRef.current;
      setLoading(true);
      setLoadError(null);
      try {
        const res = await client.getHarnessThirdPartyModels({
          providerId: normProviderId,
          accountId: targetAccountId,
        });
        if (
          !mountedRef.current ||
          reqGenRef.current !== gen ||
          activeNodeKeyRef.current !== expectedNodeKey
        ) {
          return;
        }
        if (res.config) {
          applyConfigToDraft(res.config, options);
        }
      } catch (err) {
        if (
          !mountedRef.current ||
          reqGenRef.current !== gen ||
          activeNodeKeyRef.current !== expectedNodeKey
        ) {
          return;
        }
        setLoadError(
          presentError(err, t('components.engineThirdParty.errorReadContext')).message,
        );
      } finally {
        if (
          mountedRef.current &&
          reqGenRef.current === gen &&
          activeNodeKeyRef.current === expectedNodeKey
        ) {
          setLoading(false);
        }
      }
    },
    [applyConfigToDraft, normProviderId, t],
  );

  React.useEffect(() => {
    activeNodeKeyRef.current = nodeKey;
    reqGenRef.current += 1;
    bindingActionSeqRef.current += 1;
    setEditingContextRowKey(null);
    setBusyModelId(null);
    setCodexShadowHint(null);
    if (!supportsEngineThirdPartyModels(normProviderId)) return;
    void fetchConfig(selectedAccountId);
  }, [fetchConfig, nodeKey, normProviderId, selectedAccountId]);

  const handleAddCodexProvider = React.useCallback(() => {
    const existingIds = new Set(providers.map((p) => p.id.toLowerCase()));
    let suffix = providers.length + 1;
    let nextId = suffix === 1 ? 'custom_provider' : `custom_provider_${suffix}`;
    while (existingIds.has(nextId)) {
      suffix += 1;
      nextId = `custom_provider_${suffix}`;
    }
    const key = `prov-${Date.now()}-${suffix}`;
    const next: ThirdPartyProviderDraft = {
      key,
      id: nextId,
      displayName: '',
      baseUrl: '',
      envKey: '',
      wireApi: 'responses',
      requiresOpenaiAuth: false,
      hasInlineToken: false,
      inlineTokenHint: '',
      inlineToken: '',
      clearInlineToken: false,
    };
    setProviders((prev) => [...prev, next]);
    if (!activeProviderId) {
      setActiveProviderId(nextId);
    }
    if (!newModelProviderId) {
      setNewModelProviderId(nextId);
    }
    setExpandedProviderKey(key);
    setDirty(true);
  }, [activeProviderId, newModelProviderId, providers]);

  const handleUpdateProvider = React.useCallback(
    (key: string, patch: Partial<ThirdPartyProviderDraft>) => {
      setProviders((prev) => {
        const old = prev.find((p) => p.key === key);
        const nextList = prev.map((p) => (p.key === key ? { ...p, ...patch } : p));
        if (old && patch.id !== undefined && old.id !== patch.id) {
          if (activeProviderId === old.id) {
            setActiveProviderId(patch.id);
          }
          setModels((prevModels) =>
            prevModels.map((m) => (m.providerId === old.id ? { ...m, providerId: patch.id! } : m)),
          );
          if (newModelProviderId === old.id) {
            setNewModelProviderId(patch.id);
          }
        }
        return nextList;
      });
      setDirty(true);
    },
    [activeProviderId, newModelProviderId],
  );

  const handleRemoveProvider = React.useCallback(
    (key: string) => {
      setProviders((prev) => {
        const removed = prev.find((p) => p.key === key);
        const remaining = prev.filter((p) => p.key !== key);
        if (removed && activeProviderId === removed.id) {
          setActiveProviderId(remaining[0]?.id ?? '');
        }
        return remaining;
      });
      if (expandedProviderKey === key) {
        setExpandedProviderKey(null);
      }
      setDirty(true);
    },
    [activeProviderId, expandedProviderKey],
  );

  const handleAddModel = React.useCallback(() => {
    const trimmed = newModelId.trim();
    if (!trimmed) return;
    const dup = models.some((m) => m.modelId.toLowerCase() === trimmed.toLowerCase());
    if (dup) {
      pushToast(t('components.engineThirdParty.toastModelExists', { modelId: trimmed }));
      return;
    }
    const targetProvider = isCodex
      ? newModelProviderId.trim() || activeProviderId || providers[0]?.id || ''
      : 'anthropic';
    const nextItem: ThirdPartyModelDraft = {
      key: `model-${Date.now()}-${models.length}`,
      modelId: trimmed,
      displayName: trimmed,
      providerId: targetProvider,
      profileName: '',
      reasoningEffort: isCodex ? newModelEffort : '',
      contextWindow: 0,
      catalogRef: '',
      matchSource: '',
      effectiveContextWindow: 0,
      cachedDisplayName: '',
    };
    setModels((prev) => [...prev, nextItem]);
    if (!defaultModel) {
      setDefaultModel(trimmed);
    }
    setNewModelId('');
    setDirty(true);
  }, [
    activeProviderId,
    defaultModel,
    isCodex,
    models,
    newModelEffort,
    newModelId,
    newModelProviderId,
    providers,
    pushToast,
    t,
  ]);

  const handleRemoveModel = React.useCallback(
    (key: string) => {
      setModels((prev) => {
        const removed = prev.find((m) => m.key === key);
        const remaining = prev.filter((m) => m.key !== key);
        if (removed && defaultModel.toLowerCase() === removed.modelId.toLowerCase()) {
          setDefaultModel(remaining[0]?.modelId ?? '');
        }
        return remaining;
      });
      setDirty(true);
    },
    [defaultModel],
  );

  const handleSetDefaultModel = React.useCallback((m: ThirdPartyModelDraft) => {
    setDefaultModel(m.modelId);
    if (m.providerId && m.providerId !== 'anthropic') {
      setActiveProviderId(m.providerId);
    }
    setDirty(true);
  }, []);

  const handleSave = React.useCallback(async () => {
    const client = getSettingsScopedClient(targetNodeId);
    if (typeof client.saveHarnessThirdPartyModels !== 'function') {
      pushToast(t('components.engineThirdParty.errorSaveUnsupported'), 'error');
      return;
    }
    if (isCodex) {
      for (const p of providers) {
        if (!p.id.trim()) {
          pushToast(t('components.engineThirdParty.errorProviderIdRequired'), 'error');
          return;
        }
      }
    }
    const expectedNodeKey = activeNodeKeyRef.current;
    setSaving(true);
    setLoadError(null);
    try {
      const effectiveProviders = isClaude
        ? [
            providers[0] ?? {
              key: 'claude-anthropic',
              id: 'anthropic',
              displayName: t('components.engineThirdParty.claudeCompatProviderName'),
              baseUrl: '',
              envKey: authTokenEnvKey,
              wireApi: '',
              requiresOpenaiAuth: false,
              hasInlineToken: false,
              inlineTokenHint: '',
              inlineToken: '',
              clearInlineToken: false,
            },
          ]
        : providers;

      const res = await client.saveHarnessThirdPartyModels({
        providerId: normProviderId,
        accountId: selectedAccountId,
        activeProviderId: isCodex ? activeProviderId.trim() : '',
        defaultModel: defaultModel.trim(),
        providers: effectiveProviders.map((p) => ({
          id: p.id.trim(),
          displayName: p.displayName.trim(),
          baseUrl: p.baseUrl.trim(),
          envKey: isClaude ? authTokenEnvKey : p.envKey.trim(),
          wireApi: isCodex ? p.wireApi.trim() : '',
          requiresOpenaiAuth: isCodex ? p.requiresOpenaiAuth : false,
          ...(p.inlineToken.trim() ? { inlineToken: p.inlineToken.trim() } : {}),
          ...(p.clearInlineToken ? { clearInlineToken: true } : {}),
        })),
        models: models.map((m) => ({
          modelId: m.modelId.trim(),
          displayName: m.displayName.trim() || m.modelId.trim(),
          providerId: isCodex ? m.providerId.trim() : 'anthropic',
          profileName: m.profileName.trim(),
          isDefault:
            defaultModel.trim() !== '' &&
            m.modelId.trim().toLowerCase() === defaultModel.trim().toLowerCase(),
          reasoningEffort: isCodex ? m.reasoningEffort.trim() : '',
          contextWindow: m.contextWindow,
        })),
        ...(isClaude
          ? {
              claudeSlots: {
                sonnetModel: claudeSlots.sonnetModel.trim(),
                opusModel: claudeSlots.opusModel.trim(),
                haikuModel: claudeSlots.haikuModel.trim(),
                smallFastModel: claudeSlots.smallFastModel.trim(),
                customModelOption: claudeSlots.customModelOption.trim(),
                customModelOptionName: claudeSlots.customModelOptionName.trim(),
              },
              authTokenEnvKey,
            }
          : {}),
      });
      if (!mountedRef.current || activeNodeKeyRef.current !== expectedNodeKey) return;
      setCodexShadowHint(null);
      if (res.config) {
        applyConfigToDraft(res.config);
      } else {
        setDirty(false);
      }
      invalidateModelMetadataCatalog(expectedNodeKey);
      invalidateModelRegistryOverview(expectedNodeKey);
      pushToast(t('components.engineThirdParty.toastSaved', { name: displayName }));
      onMutated();
    } catch (err) {
      if (!mountedRef.current || activeNodeKeyRef.current !== expectedNodeKey) return;
      const msg = presentError(err, t('components.engineThirdParty.errorSaveContext')).message;
      setLoadError(msg);
      pushToast(msg, 'error');
    } finally {
      if (mountedRef.current && activeNodeKeyRef.current === expectedNodeKey) {
        setSaving(false);
      }
    }
  }, [
    activeProviderId,
    applyConfigToDraft,
    authTokenEnvKey,
    claudeSlots,
    defaultModel,
    displayName,
    isClaude,
    isCodex,
    models,
    normProviderId,
    onMutated,
    providers,
    pushToast,
    selectedAccountId,
    t,
  ]);

  const observedModels = React.useMemo(
    () =>
      deriveObservedEngineModels(
        normProviderId,
        selectedAccountId,
        models,
        unregisteredByProvider.get(normProviderId) ?? [],
        overview?.registered ?? [],
        t,
      ),
    [models, normProviderId, overview?.registered, selectedAccountId, t, unregisteredByProvider],
  );

  const recommendedByModel = React.useMemo(() => {
    const map = new Map<string, readonly ModelCatalogCandidate__Output[]>();
    for (const u of unregisteredByProvider.get(normProviderId) ?? []) {
      const k = (u.modelId || '').trim().toLowerCase();
      if (k && u.recommended.length > 0 && !map.has(k)) {
        map.set(k, u.recommended);
      }
    }
    return map;
  }, [normProviderId, unregisteredByProvider]);

  const loadedNativeCtxByModel = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const m of loadedConfig?.models ?? []) {
      const k = (m.modelId || '').trim().toLowerCase();
      if (k) {
        map.set(k, parsePositiveContextTokens(m.contextWindow));
      }
    }
    return map;
  }, [loadedConfig?.models]);

  // 深链定位：异步加载完成后自动滚动至匹配模型行并附带约 2 秒柔和高亮
  React.useEffect(() => {
    lastFocusedKeyRef.current = null;
  }, [focusModelId, nodeKey, selectedAccountId]);

  React.useEffect(() => {
    const target = (focusModelId ?? '').trim();
    if (!target || loading) return;
    const targetLower = target.toLowerCase();
    const matchedNative = models.find((m) => m.modelId.trim().toLowerCase() === targetLower);
    const matchedObserved = observedModels.find(
      (m) => m.modelId.trim().toLowerCase() === targetLower,
    );
    const resolvedModelId = matchedNative?.modelId ?? matchedObserved?.modelId;
    if (!resolvedModelId) return;

    const focusKey = `${nodeKey}:${normProviderId}:${selectedAccountId}:${resolvedModelId.toLowerCase()}`;
    if (lastFocusedKeyRef.current === focusKey) return;
    lastFocusedKeyRef.current = focusKey;

    setHighlightedModelId(resolvedModelId);
    const rowId = buildEngineModelRowId(normProviderId, resolvedModelId);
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
        cur?.toLowerCase() === resolvedModelId.toLowerCase() ? null : cur,
      );
    }, 2000);

    return () => {
      if (rafId !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId);
      }
      clearTimeout(timer);
    };
  }, [focusModelId, loading, models, nodeKey, normProviderId, observedModels, selectedAccountId]);

  const handleSelectCatalogCandidate = React.useCallback(
    async (
      modelId: string,
      modelDisplayName: string,
      candidate: ModelCatalogCandidate__Output,
      options?: { readonly nativeRowKey?: string; readonly currentNativeContextWindow?: number },
    ) => {
      const client = getSettingsScopedClient(targetNodeId);
      if (typeof client?.upsertModelCatalogBinding !== 'function') {
        pushToast(t('components.engineThirdParty.errorSaveBindingUnsupported'), 'error');
        return;
      }
      const expectedNodeKey = activeNodeKeyRef.current;
      const seq = ++bindingActionSeqRef.current;
      setBusyModelId(modelId);
      try {
        const existing = findExactBindingForModel(
          overview?.registered,
          normProviderId,
          selectedAccountId,
          modelId,
        );
        await client.upsertModelCatalogBinding({
          ...(existing?.bindingId ? { bindingId: existing.bindingId } : {}),
          scopeProviderId: normProviderId,
          accountId: normalizeBindingAccount(selectedAccountId),
          modelId,
          displayName: modelDisplayName || modelId,
          catalogRef: candidate.catalogRef,
          contextWindow: 0,
        });
        if (
          !mountedRef.current ||
          activeNodeKeyRef.current !== expectedNodeKey ||
          bindingActionSeqRef.current !== seq
        ) {
          return;
        }
        invalidateModelMetadataCatalog(expectedNodeKey);
        invalidateModelRegistryOverview(expectedNodeKey);
        setEditingContextRowKey(null);

        const needsCodexShadowClear =
          isCodex && Boolean(options?.nativeRowKey) && (options?.currentNativeContextWindow ?? 0) > 0;
        if (needsCodexShadowClear) {
          const candidateCtx = parsePositiveContextTokens(candidate.contextWindow);
          await fetchConfig(selectedAccountId, {
            preserveShadowClearedModelId: modelId,
            shadowFallback: {
              catalogRef: candidate.catalogRef,
              effectiveContextWindow: candidateCtx,
              cachedDisplayName: candidate.displayName || candidate.modelId,
            },
          });
          if (!mountedRef.current || activeNodeKeyRef.current !== expectedNodeKey) return;
          const hint = t('components.engineThirdParty.codexShadowHint');
          setCodexShadowHint(hint);
          pushToast(hint);
        } else {
          pushToast(
            t('components.engineThirdParty.toastMapped', {
              modelId,
              target: candidate.displayName || candidate.modelId,
            }),
          );
          await fetchConfig(selectedAccountId);
        }
        onMutated();
      } catch (err) {
        if (!mountedRef.current || activeNodeKeyRef.current !== expectedNodeKey) return;
        const msg = isConfigRpcUnimplemented(err)
          ? t('components.engineThirdParty.errorSaveBindingUnsupported')
          : presentError(err, t('components.engineThirdParty.errorSaveBindingContext')).message;
        pushToast(msg, 'error');
      } finally {
        if (mountedRef.current && bindingActionSeqRef.current === seq) {
          setBusyModelId(null);
        }
      }
    },
    [
      fetchConfig,
      isCodex,
      normProviderId,
      onMutated,
      overview?.registered,
      pushToast,
      selectedAccountId,
      t,
    ],
  );

  const handleSaveCodexNativeContextDraft = React.useCallback(
    (rowKey: string, tokens: number) => {
      setModels((prev) =>
        prev.map((item) =>
          item.key === rowKey
            ? {
                ...item,
                contextWindow: tokens,
                effectiveContextWindow: tokens,
                matchSource: 'native_codex',
              }
            : item,
        ),
      );
      setDirty(true);
      setCodexShadowHint(null);
      setEditingContextRowKey(null);
    },
    [],
  );

  const handleClearCodexNativeContextDraft = React.useCallback((rowKey: string) => {
    setModels((prev) =>
      prev.map((item) =>
        item.key === rowKey
          ? {
              ...item,
              contextWindow: 0,
              effectiveContextWindow: 0,
              matchSource: item.catalogRef ? 'catalog_ref' : '',
            }
          : item,
      ),
    );
    setDirty(true);
    setCodexShadowHint(null);
    setEditingContextRowKey(null);
  }, []);

  const handleSaveManualContextViaBinding = React.useCallback(
    async (modelId: string, modelDisplayName: string, tokens: number) => {
      const client = getSettingsScopedClient(targetNodeId);
      if (typeof client?.upsertModelCatalogBinding !== 'function') {
        pushToast(t('components.engineThirdParty.errorSaveContextUnsupported'), 'error');
        return;
      }
      const expectedNodeKey = activeNodeKeyRef.current;
      const seq = ++bindingActionSeqRef.current;
      setBusyModelId(modelId);
      try {
        const existing = findExactBindingForModel(
          overview?.registered,
          normProviderId,
          selectedAccountId,
          modelId,
        );
        await client.upsertModelCatalogBinding({
          ...(existing?.bindingId ? { bindingId: existing.bindingId } : {}),
          scopeProviderId: normProviderId,
          accountId: normalizeBindingAccount(selectedAccountId),
          modelId,
          displayName: modelDisplayName || modelId,
          catalogRef: '',
          contextWindow: tokens,
        });
        if (
          !mountedRef.current ||
          activeNodeKeyRef.current !== expectedNodeKey ||
          bindingActionSeqRef.current !== seq
        ) {
          return;
        }
        invalidateModelMetadataCatalog(expectedNodeKey);
        invalidateModelRegistryOverview(expectedNodeKey);
        setEditingContextRowKey(null);
        pushToast(
          t('components.engineThirdParty.toastContextSaved', {
            modelId,
            context: formatContextBadgeText(tokens),
          }),
        );
        await fetchConfig(selectedAccountId);
        onMutated();
      } catch (err) {
        if (!mountedRef.current || activeNodeKeyRef.current !== expectedNodeKey) return;
        const msg = isConfigRpcUnimplemented(err)
          ? t('components.engineThirdParty.errorSaveContextUnsupported')
          : presentError(err, t('components.engineThirdParty.errorSaveContextContext')).message;
        pushToast(msg, 'error');
      } finally {
        if (mountedRef.current && bindingActionSeqRef.current === seq) {
          setBusyModelId(null);
        }
      }
    },
    [
      fetchConfig,
      normProviderId,
      onMutated,
      overview?.registered,
      pushToast,
      selectedAccountId,
      t,
    ],
  );

  const handleClearModelBinding = React.useCallback(
    async (modelId: string) => {
      const existing = findExactBindingForModel(
        overview?.registered,
        normProviderId,
        selectedAccountId,
        modelId,
      );
      if (!existing?.bindingId) {
        pushToast(t('components.engineThirdParty.toastNoBindingToClear'));
        return;
      }
      const client = getSettingsScopedClient(targetNodeId);
      if (typeof client?.deleteModelCatalogBinding !== 'function') {
        pushToast(t('components.engineThirdParty.errorClearBindingUnsupported'), 'error');
        return;
      }
      const expectedNodeKey = activeNodeKeyRef.current;
      const seq = ++bindingActionSeqRef.current;
      setBusyModelId(modelId);
      try {
        await client.deleteModelCatalogBinding({ bindingId: existing.bindingId });
        if (
          !mountedRef.current ||
          activeNodeKeyRef.current !== expectedNodeKey ||
          bindingActionSeqRef.current !== seq
        ) {
          return;
        }
        invalidateModelMetadataCatalog(expectedNodeKey);
        invalidateModelRegistryOverview(expectedNodeKey);
        setEditingContextRowKey(null);
        pushToast(t('components.engineThirdParty.toastBindingCleared', { modelId }));
        await fetchConfig(selectedAccountId);
        onMutated();
      } catch (err) {
        if (!mountedRef.current || activeNodeKeyRef.current !== expectedNodeKey) return;
        const msg = isConfigRpcUnimplemented(err)
          ? t('components.engineThirdParty.errorClearBindingUnsupported')
          : presentError(err, t('components.engineThirdParty.errorClearBindingContext')).message;
        pushToast(msg, 'error');
      } finally {
        if (mountedRef.current && bindingActionSeqRef.current === seq) {
          setBusyModelId(null);
        }
      }
    },
    [
      fetchConfig,
      normProviderId,
      onMutated,
      overview?.registered,
      pushToast,
      selectedAccountId,
      t,
    ],
  );

  if (!supportsEngineThirdPartyModels(normProviderId)) {
    return null;
  }

  const accountOptions = accounts.map((a) => {
    const aid = normalizeAccountId(a.accountId);
    return {
      value: aid,
      label:
        a.label ||
        (aid === DEFAULT_HARNESS_ACCOUNT_ID
          ? t('components.engineThirdParty.hostDefaultAccountLabel')
          : aid),
    };
  });
  const isHostDefaultAccount = selectedAccountId === DEFAULT_HARNESS_ACCOUNT_ID;
  const isReadOnly = Boolean(loadedConfig?.readOnly);

  const codexProviderSelectOptions = [
    {
      value: '',
      label: activeProviderId
        ? t('components.engineThirdParty.defaultProviderWithId', { id: activeProviderId })
        : t('components.engineThirdParty.followDefaultProvider'),
    },
    ...providers
      .filter((p) => p.id.trim().length > 0)
      .map((p) => ({
        value: p.id.trim(),
        label: p.displayName.trim()
          ? t('components.engineThirdParty.providerOptionWithId', {
              name: p.displayName.trim(),
              id: p.id.trim(),
            })
          : p.id.trim(),
      })),
  ];

  // Claude Code 单服务商草稿（自动补齐占位项）
  const claudeProvider: ThirdPartyProviderDraft = providers[0] ?? {
    key: 'claude-anthropic',
    id: 'anthropic',
    displayName: t('components.engineThirdParty.claudeCompatProviderName'),
    baseUrl: '',
    envKey: authTokenEnvKey,
    wireApi: '',
    requiresOpenaiAuth: false,
    hasInlineToken: false,
    inlineTokenHint: '',
    inlineToken: '',
    clearInlineToken: false,
  };

  const updateClaudeProvider = (patch: Partial<ThirdPartyProviderDraft>) => {
    setProviders((prev) => {
      if (prev.length === 0) {
        return [{ ...claudeProvider, ...patch }];
      }
      return [{ ...prev[0], ...patch }, ...prev.slice(1)];
    });
    setDirty(true);
  };

  const renderNativeModelRow = (m: ThirdPartyModelDraft) => {
    const isDef =
      defaultModel.trim() !== '' &&
      defaultModel.trim().toLowerCase() === m.modelId.trim().toLowerCase();
    const rowEditorKey = `native:${m.key}`;
    const isEditingCtx = editingContextRowKey === rowEditorKey;
    const isBusy = busyModelId === m.modelId;
    const isHighlighted =
      highlightedModelId !== null &&
      highlightedModelId.trim().toLowerCase() === m.modelId.trim().toLowerCase();
    const effectiveCtx = m.effectiveContextWindow > 0 ? m.effectiveContextWindow : m.contextWindow;
    const loadedNativeCtx = loadedNativeCtxByModel.get(m.modelId.trim().toLowerCase()) ?? 0;
    const hasUnsavedCodexCtxDraft = isCodex && m.contextWindow !== loadedNativeCtx;
    const existingBinding = findExactBindingForModel(
      overview?.registered,
      normProviderId,
      selectedAccountId,
      m.modelId,
    );
    const canClearBinding = Boolean(existingBinding?.bindingId);
    const sourceText = hasUnsavedCodexCtxDraft
      ? m.contextWindow > 0
        ? t('components.engineThirdParty.codexDraftManualPending')
        : t('components.engineThirdParty.codexDraftClearPending')
      : formatLocalizedModelContextMatchSource(m.matchSource, m.cachedDisplayName, t);
    const initialCandidates = recommendedByModel.get(m.modelId.trim().toLowerCase()) ?? [];

    return (
      <div
        key={m.key}
        data-slot={isCodex ? `codex-model-item-${m.modelId}` : `claude-model-item-${m.modelId}`}
        data-settings-row-id={buildEngineModelRowId(normProviderId, m.modelId)}
        className={cn(
          'px-3.5 py-2.5 tx-fast',
          isHighlighted && 'settings-row-focus-pulse bg-emphasis/5',
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate font-mono text-[12.5px] font-medium text-foreground select-text">
                {m.modelId}
              </span>
              {isDef ? (
                <span className="inline-flex items-center gap-0.5 rounded-md border border-emphasis/30 bg-emphasis/10 px-1.5 py-0.5 text-[10px] font-medium text-emphasis">
                  <Check className="size-2.5" strokeWidth={2} />
                  <span>{t('components.engineThirdParty.preferredBadge')}</span>
                </span>
              ) : null}
              {isCodex && m.providerId ? (
                <span className="rounded-md border border-border/75 bg-muted/45 px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                  {m.providerId}
                </span>
              ) : null}
              {isCodex && m.reasoningEffort ? (
                <span className="rounded-md bg-muted/45 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                  {t('components.engineThirdParty.effortBadge', { effort: m.reasoningEffort })}
                </span>
              ) : null}
              {effectiveCtx > 0 ? (
                <span
                  data-slot={`${normProviderId}-model-context-badge-${m.modelId}`}
                  className="rounded-md border border-emphasis/30 bg-emphasis/10 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-emphasis tabular"
                >
                  {formatContextBadgeText(effectiveCtx)}
                </span>
              ) : (
                <span
                  data-slot={`${normProviderId}-model-context-badge-${m.modelId}`}
                  className="rounded-md border border-amber/35 bg-amber/10 px-1.5 py-0.5 text-[10.5px] font-medium text-amber"
                >
                  {t('components.engineThirdParty.unmatchedContextBadge')}
                </span>
              )}
            </div>
            <div
              data-slot={`${normProviderId}-model-context-source-${m.modelId}`}
              className="text-[11px] text-muted-foreground"
            >
              {effectiveCtx > 0 ? sourceText : t('components.engineThirdParty.nativeContextMissingHint')}
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1">
            <ModelCatalogMatchPopover
              modelId={m.modelId}
              providerId={normProviderId}
              currentCatalogRef={m.catalogRef}
              initialCandidates={initialCandidates}
              canClear={canClearBinding}
              disabled={saving || isBusy}
              onSelectCandidate={(candidate) =>
                handleSelectCatalogCandidate(m.modelId, m.displayName, candidate, {
                  nativeRowKey: m.key,
                  currentNativeContextWindow: m.contextWindow,
                })
              }
              onRequestManualFill={
                isCodex && isReadOnly ? undefined : () => setEditingContextRowKey(rowEditorKey)
              }
              onClearBinding={
                canClearBinding ? () => handleClearModelBinding(m.modelId) : undefined
              }
              trigger={
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-[11.5px]"
                  disabled={saving || isBusy}
                  data-slot={`${normProviderId}-model-match-btn-${m.modelId}`}
                >
                  <Link2 className="size-3" strokeWidth={1.75} />
                  <span>
                    {m.catalogRef
                      ? t('components.engineThirdParty.changeMapping')
                      : t('components.engineThirdParty.selectMapping')}
                  </span>
                </Button>
              }
            />
            <Button
              type="button"
              size="sm"
              variant={isEditingCtx ? 'secondary' : 'ghost'}
              className="h-7 px-2 text-[11.5px]"
              disabled={saving || isBusy || (isCodex && isReadOnly)}
              data-slot={`${normProviderId}-model-manual-btn-${m.modelId}`}
              onClick={() =>
                setEditingContextRowKey((cur) => (cur === rowEditorKey ? null : rowEditorKey))
              }
            >
              <Pencil className="size-3" strokeWidth={1.75} />
              <span>
                {effectiveCtx > 0
                  ? t('components.engineThirdParty.editContextLimit')
                  : t('components.engineThirdParty.fillContextLimit')}
              </span>
            </Button>
            {!isDef ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-[11.5px]"
                disabled={saving || isReadOnly}
                onClick={() => handleSetDefaultModel(m)}
              >
                {t('components.engineThirdParty.setPreferredButton')}
              </Button>
            ) : null}
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              title={t('components.engineThirdParty.removeModelTitle')}
              disabled={saving || isReadOnly}
              onClick={() => handleRemoveModel(m.key)}
            >
              <Trash2 className="size-3.5 text-destructive" strokeWidth={1.75} />
            </Button>
          </div>
        </div>

        {isEditingCtx ? (
          isCodex ? (
            <InlineContextWindowEditor
              initialContextWindow={m.contextWindow > 0 ? m.contextWindow : effectiveCtx}
              saveModeHint={t('components.engineThirdParty.codexContextSaveHint')}
              confirmLabel={t('components.engineThirdParty.applyToDraft')}
              canClear={m.contextWindow > 0}
              saving={saving}
              onConfirm={(tokens) => handleSaveCodexNativeContextDraft(m.key, tokens)}
              onCancel={() => setEditingContextRowKey(null)}
              onClear={
                m.contextWindow > 0 ? () => handleClearCodexNativeContextDraft(m.key) : undefined
              }
            />
          ) : (
            <InlineContextWindowEditor
              initialContextWindow={effectiveCtx}
              saveModeHint={t('components.engineThirdParty.claudeContextSaveHint')}
              confirmLabel={t('components.engineThirdParty.save')}
              canClear={canClearBinding}
              saving={isBusy}
              onConfirm={(tokens) =>
                handleSaveManualContextViaBinding(m.modelId, m.displayName, tokens)
              }
              onCancel={() => setEditingContextRowKey(null)}
              onClear={canClearBinding ? () => handleClearModelBinding(m.modelId) : undefined}
            />
          )
        ) : null}
      </div>
    );
  };

  const renderObservedModelsBlock = () => {
    if (observedModels.length === 0) return null;
    return (
      <div
        data-slot={`${normProviderId}-observed-models-section`}
        className="space-y-2 pt-1"
      >
        <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
          <span>{t('components.engineThirdParty.observedSectionTitle')}</span>
          <span className="font-mono text-[11px] text-muted-foreground tabular">
            · {observedModels.length}
          </span>
        </div>
        <div
          data-slot={`${normProviderId}-observed-models-list`}
          className="overflow-hidden rounded-xl border border-border/80 bg-card/60 divide-y divide-border/60"
        >
          {observedModels.map((item) => {
            const rowEditorKey = `observed:${item.modelId}`;
            const isEditingCtx = editingContextRowKey === rowEditorKey;
            const isBusy = busyModelId === item.modelId;
            const isHighlighted =
              highlightedModelId !== null &&
              highlightedModelId.trim().toLowerCase() === item.modelId.trim().toLowerCase();
            const hasEffectiveCtx = item.effectiveContextWindow > 0;
            const canClearBinding = Boolean(item.bindingId);
            const sourceText = formatLocalizedModelContextMatchSource(
              item.matchSource,
              item.cachedDisplayName,
              t,
            );

            return (
              <div
                key={item.modelId}
                data-slot={`${normProviderId}-observed-model-item-${item.modelId}`}
                data-settings-row-id={buildEngineModelRowId(normProviderId, item.modelId)}
                className={cn(
                  'px-3.5 py-2.5 tx-fast',
                  isHighlighted && 'settings-row-focus-pulse bg-emphasis/5',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-mono text-[12.5px] font-medium text-foreground select-text">
                        {item.modelId}
                      </span>
                      {hasEffectiveCtx ? (
                        <span
                          data-slot={`${normProviderId}-observed-context-badge-${item.modelId}`}
                          className="rounded-md border border-emphasis/30 bg-emphasis/10 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-emphasis tabular"
                        >
                          {formatContextBadgeText(item.effectiveContextWindow)}
                        </span>
                      ) : (
                        <span
                          data-slot={`${normProviderId}-observed-context-badge-${item.modelId}`}
                          className="rounded-md border border-amber/35 bg-amber/10 px-1.5 py-0.5 text-[10.5px] font-medium text-amber"
                        >
                          {t('components.engineThirdParty.unmatchedContextBadge')}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span>
                        {hasEffectiveCtx
                          ? sourceText
                          : t('components.engineThirdParty.observedContextMissingHint')}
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
                      providerId={normProviderId}
                      currentCatalogRef={item.catalogRef}
                      initialCandidates={item.recommended}
                      canClear={canClearBinding}
                      disabled={saving || isBusy}
                      onSelectCandidate={(candidate) =>
                        handleSelectCatalogCandidate(item.modelId, item.displayName, candidate)
                      }
                      onRequestManualFill={() => setEditingContextRowKey(rowEditorKey)}
                      onClearBinding={
                        canClearBinding ? () => handleClearModelBinding(item.modelId) : undefined
                      }
                      trigger={
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11.5px]"
                          disabled={saving || isBusy}
                          data-slot={`${normProviderId}-observed-match-btn-${item.modelId}`}
                        >
                          <Link2 className="size-3" strokeWidth={1.75} />
                          <span>
                            {item.catalogRef
                              ? t('components.engineThirdParty.changeMapping')
                              : t('components.engineThirdParty.selectMapping')}
                          </span>
                        </Button>
                      }
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant={isEditingCtx ? 'secondary' : 'ghost'}
                      className="h-7 px-2 text-[11.5px]"
                      disabled={saving || isBusy}
                      data-slot={`${normProviderId}-observed-manual-btn-${item.modelId}`}
                      onClick={() =>
                        setEditingContextRowKey((cur) =>
                          cur === rowEditorKey ? null : rowEditorKey,
                        )
                      }
                    >
                      <Pencil className="size-3" strokeWidth={1.75} />
                      <span>
                        {hasEffectiveCtx
                          ? t('components.engineThirdParty.editContextLimit')
                          : t('components.engineThirdParty.fillContextLimit')}
                      </span>
                    </Button>
                  </div>
                </div>

                {isEditingCtx ? (
                  <InlineContextWindowEditor
                    initialContextWindow={item.effectiveContextWindow}
                    saveModeHint={t('components.engineThirdParty.observedContextSaveHint')}
                    confirmLabel={t('components.engineThirdParty.save')}
                    canClear={canClearBinding}
                    saving={isBusy}
                    onConfirm={(tokens) =>
                      handleSaveManualContextViaBinding(item.modelId, item.displayName, tokens)
                    }
                    onCancel={() => setEditingContextRowKey(null)}
                    onClear={canClearBinding ? () => handleClearModelBinding(item.modelId) : undefined}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div ref={sectionRootRef}>
      <SettingsGroupCard
      title={t('components.engineThirdParty.title')}
      description={
        isCodex
          ? t('components.engineThirdParty.descCodex')
          : t('components.engineThirdParty.descClaude')
      }
      dataSlot={`engine-third-party-models-${normProviderId}`}
      headerRight={
        <div className="flex flex-wrap items-center gap-2">
          {accountOptions.length > 1 ? (
            <SettingsSelect
              ariaLabel={t('components.engineThirdParty.selectAccountAria')}
              value={selectedAccountId}
              disabled={loading || saving}
              options={accountOptions}
              onValueChange={(val) => setSelectedAccountId(normalizeAccountId(val))}
              dataSlot="engine-third-party-account-select"
            />
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loading || saving}
            data-slot="engine-third-party-reload-btn"
            onClick={() => {
              refreshOverview();
              void fetchConfig(selectedAccountId);
            }}
          >
            <RefreshCw className={cn('size-3.5', loading && 'spin-slow')} strokeWidth={1.75} />
            <span>{t('components.engineThirdParty.reloadButton')}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant={dirty ? 'default' : 'outline'}
            disabled={loading || saving || isReadOnly || !dirty}
            data-slot="engine-third-party-save-btn"
            onClick={() => void handleSave()}
          >
            <Save className="size-3.5" strokeWidth={1.75} />
            <span>
              {saving
                ? t('components.engineThirdParty.syncingButton')
                : t('components.engineThirdParty.saveAndSyncButton')}
            </span>
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* 当前同步目标文件路径与状态提示 */}
        <div
          data-slot="engine-third-party-config-meta"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/75 bg-muted/30 px-3 py-2 text-[11.5px] text-muted-foreground"
        >
          <div className="flex min-w-0 items-center gap-2">
            <FileCode2 className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
            <span className="shrink-0">
              {isHostDefaultAccount
                ? t('components.engineThirdParty.metaSyncHostLabel')
                : t('components.engineThirdParty.metaSyncIsolatedLabel')}
            </span>
            <span className="truncate font-mono text-foreground/90 select-text">
              {loadedConfig?.configPath ||
                (loading
                  ? t('components.engineThirdParty.loadingPath')
                  : t('components.engineThirdParty.unresolvedPath'))}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {loadedConfig && !loadedConfig.configExists ? (
              <span className="rounded-md border border-border bg-background/70 px-1.5 py-0.5 text-[10.5px]">
                {t('components.engineThirdParty.noFileYetBadge')}
              </span>
            ) : null}
            {dirty ? (
              <span
                data-slot="engine-third-party-dirty-badge"
                className="rounded-md border border-amber/35 bg-amber/10 px-1.5 py-0.5 text-[10.5px] font-medium text-amber"
              >
                {t('components.engineThirdParty.unsavedChangesBadge')}
              </span>
            ) : null}
          </div>
        </div>

        {loadedConfig?.warning ? (
          <div
            role="status"
            data-slot="engine-third-party-warning"
            className="flex items-start gap-2 rounded-lg border border-amber/35 bg-amber/8 px-3 py-2 text-[12px] text-foreground"
          >
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber" strokeWidth={1.8} />
            <span>{loadedConfig.warning}</span>
          </div>
        ) : null}

        {loadError ? (
          <div
            role="alert"
            data-slot="engine-third-party-error"
            className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
          >
            {loadError}
          </div>
        ) : null}

        {codexShadowHint ? (
          <div
            role="status"
            data-slot="codex-context-shadow-hint"
            className="flex items-start gap-2 rounded-lg border border-amber/35 bg-amber/8 px-3 py-2 text-[12px] text-foreground"
          >
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber" strokeWidth={1.8} />
            <span>{codexShadowHint}</span>
          </div>
        ) : null}

        {/* Codex 配置表单 */}
        {isCodex ? (
          <div className="space-y-4">
            {/* 1. 第三方服务商列表 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
                  <Server className="size-3.5 text-emphasis" strokeWidth={1.75} />
                  <span>{t('components.engineThirdParty.codexProvidersTitle')}</span>
                  <span className="font-mono text-[11px] text-muted-foreground tabular">
                    · {providers.length}
                  </span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={saving || isReadOnly}
                  data-slot="codex-add-provider-btn"
                  onClick={handleAddCodexProvider}
                >
                  <Plus className="size-3.5" strokeWidth={1.75} />
                  <span>{t('components.engineThirdParty.addProviderButton')}</span>
                </Button>
              </div>

              {providers.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border/80 bg-card/40 px-4 py-3 text-[12px] text-muted-foreground">
                  {t('components.engineThirdParty.codexProvidersEmpty')}
                </div>
              ) : (
                <div
                  data-slot="codex-providers-list"
                  className="overflow-hidden rounded-xl border border-border/80 bg-card/60 divide-y divide-border/60"
                >
                  {providers.map((p) => {
                    const isActive =
                      activeProviderId !== '' &&
                      activeProviderId.toLowerCase() === p.id.trim().toLowerCase();
                    const expanded = expandedProviderKey === p.key;
                    return (
                      <div key={p.key} data-slot={`codex-provider-item-${p.id}`} className="px-3.5 py-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedProviderKey((cur) => (cur === p.key ? null : p.key))
                            }
                            className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                          >
                            <ChevronDown
                              className={cn(
                                'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                                !expanded && '-rotate-90',
                              )}
                              strokeWidth={1.75}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-[13px] font-medium text-foreground">
                                  {p.displayName ||
                                    p.id ||
                                    t('components.engineThirdParty.unnamedProvider')}
                                </span>
                                {p.displayName && p.id ? (
                                  <span className="font-mono text-[11px] text-muted-foreground">
                                    {p.id}
                                  </span>
                                ) : null}
                                {isActive ? (
                                  <span className="rounded-md border border-emphasis/30 bg-emphasis/10 px-1.5 py-0.5 text-[10px] font-medium text-emphasis">
                                    {t('components.engineThirdParty.currentDefaultBadge')}
                                  </span>
                                ) : null}
                                {p.hasInlineToken && !p.clearInlineToken ? (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-muted/50 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                    <KeyRound className="size-2.5" strokeWidth={1.75} />
                                    <span>
                                      {p.inlineTokenHint ||
                                        t('components.engineThirdParty.tokenConfiguredBadge')}
                                    </span>
                                  </span>
                                ) : null}
                              </div>
                              <div className="truncate font-mono text-[11px] text-muted-foreground">
                                {p.baseUrl || t('components.engineThirdParty.noBaseUrl')}
                                {p.envKey
                                  ? t('components.engineThirdParty.envKeySuffix', {
                                      envKey: p.envKey,
                                    })
                                  : ''}
                              </div>
                            </div>
                          </button>

                          <div className="flex shrink-0 items-center gap-1">
                            {!isActive && p.id.trim() ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-[11.5px]"
                                disabled={saving || isReadOnly}
                                onClick={() => {
                                  setActiveProviderId(p.id.trim());
                                  setDirty(true);
                                }}
                              >
                                <Star className="size-3" strokeWidth={1.75} />
                                <span>{t('components.engineThirdParty.setDefaultButton')}</span>
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              size="icon-sm"
                              variant="ghost"
                              title={t('components.engineThirdParty.removeProviderTitle')}
                              disabled={saving || isReadOnly}
                              onClick={() => handleRemoveProvider(p.key)}
                            >
                              <Trash2 className="size-3.5 text-destructive" strokeWidth={1.75} />
                            </Button>
                          </div>
                        </div>

                        {expanded ? (
                          <div className="mt-3 grid grid-cols-1 gap-2.5 border-t border-border/60 pt-3 sm:grid-cols-2">
                            <div className="space-y-1">
                              <label className="block text-[11.5px] font-medium text-foreground">
                                {t('components.engineThirdParty.providerIdLabel')}
                              </label>
                              <input
                                type="text"
                                value={p.id}
                                disabled={saving || isReadOnly}
                                onChange={(e) => handleUpdateProvider(p.key, { id: e.target.value })}
                                placeholder={t('components.engineThirdParty.providerIdPlaceholder')}
                                className="h-8 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-[12px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="block text-[11.5px] font-medium text-foreground">
                                {t('components.engineThirdParty.providerDisplayNameLabel')}
                              </label>
                              <input
                                type="text"
                                value={p.displayName}
                                disabled={saving || isReadOnly}
                                onChange={(e) =>
                                  handleUpdateProvider(p.key, { displayName: e.target.value })
                                }
                                placeholder={t(
                                  'components.engineThirdParty.providerDisplayNamePlaceholder',
                                )}
                                className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-[12px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                              />
                            </div>
                            <div className="space-y-1 sm:col-span-2">
                              <label className="block text-[11.5px] font-medium text-foreground">
                                {t('components.engineThirdParty.baseUrlLabel')}
                              </label>
                              <input
                                type="text"
                                value={p.baseUrl}
                                disabled={saving || isReadOnly}
                                onChange={(e) =>
                                  handleUpdateProvider(p.key, { baseUrl: e.target.value })
                                }
                                placeholder="https://api.example.com/v1"
                                className="h-8 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-[12px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="block text-[11.5px] font-medium text-foreground">
                                {t('components.engineThirdParty.envKeyLabel')}
                              </label>
                              <input
                                type="text"
                                value={p.envKey}
                                disabled={saving || isReadOnly}
                                onChange={(e) =>
                                  handleUpdateProvider(p.key, { envKey: e.target.value })
                                }
                                placeholder={t('components.engineThirdParty.envKeyPlaceholder')}
                                className="h-8 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-[12px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="block text-[11.5px] font-medium text-foreground">
                                {t('components.engineThirdParty.wireApiLabel')}
                              </label>
                              <SettingsSelect
                                ariaLabel={t('components.engineThirdParty.wireApiAria')}
                                value={p.wireApi || 'responses'}
                                disabled={saving || isReadOnly}
                                options={codexWireApiOptions}
                                align="start"
                                className="h-8 w-full justify-between"
                                onValueChange={(val) =>
                                  handleUpdateProvider(p.key, { wireApi: val })
                                }
                              />
                            </div>
                            <div className="space-y-1 sm:col-span-2">
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-[11.5px] font-medium text-foreground">
                                  {t('components.engineThirdParty.inlineTokenLabel')}
                                </label>
                                {p.hasInlineToken && !p.clearInlineToken ? (
                                  <button
                                    type="button"
                                    disabled={saving || isReadOnly}
                                    onClick={() =>
                                      handleUpdateProvider(p.key, {
                                        clearInlineToken: true,
                                        inlineToken: '',
                                      })
                                    }
                                    className="text-[11px] text-destructive hover:underline cursor-pointer"
                                  >
                                    {t('components.engineThirdParty.clearSavedToken')}
                                  </button>
                                ) : null}
                              </div>
                              <input
                                type="password"
                                value={p.inlineToken}
                                disabled={saving || isReadOnly}
                                onChange={(e) =>
                                  handleUpdateProvider(p.key, {
                                    inlineToken: e.target.value,
                                    clearInlineToken: false,
                                  })
                                }
                                placeholder={
                                  p.hasInlineToken && !p.clearInlineToken
                                    ? t('components.engineThirdParty.tokenSavedPlaceholder', {
                                        hint:
                                          p.inlineTokenHint ||
                                          t('components.engineThirdParty.protectedFallback'),
                                      })
                                    : t('components.engineThirdParty.codexTokenPlaceholder')
                                }
                                className="h-8 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-[12px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                              />
                            </div>
                            <div className="sm:col-span-2">
                              <label className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-muted/25 px-3 py-2 cursor-pointer">
                                <div className="min-w-0">
                                  <div className="text-[12px] font-medium text-foreground">
                                    {t('components.engineThirdParty.skipOpenaiAuthTitle')}
                                  </div>
                                  <div className="text-[11px] text-muted-foreground">
                                    {t('components.engineThirdParty.skipOpenaiAuthDesc')}
                                  </div>
                                </div>
                                <SettingsCheckbox
                                  variant="switch"
                                  checked={!p.requiresOpenaiAuth}
                                  disabled={saving || isReadOnly}
                                  onChange={(e) =>
                                    handleUpdateProvider(p.key, {
                                      requiresOpenaiAuth: !e.target.checked,
                                    })
                                  }
                                />
                              </label>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 2. 自定义模型清单 */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
                <Sparkles className="size-3.5 text-emphasis" strokeWidth={1.75} />
                <span>{t('components.engineThirdParty.customModelsTitle')}</span>
                <span className="font-mono text-[11px] text-muted-foreground tabular">
                  · {models.length}
                </span>
              </div>

              {models.length > 0 ? (
                <div
                  data-slot="codex-models-list"
                  className="overflow-hidden rounded-xl border border-border/80 bg-card/60 divide-y divide-border/60"
                >
                  {models.map(renderNativeModelRow)}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={newModelId}
                  disabled={saving || isReadOnly}
                  onChange={(e) => setNewModelId(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddModel();
                    }
                  }}
                  placeholder={t('components.engineThirdParty.codexNewModelPlaceholder')}
                  data-slot="codex-new-model-input"
                  className="h-8 min-w-[200px] flex-1 rounded-lg border border-input bg-background px-2.5 font-mono text-[12px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
                {providers.length > 0 ? (
                  <SettingsSelect
                    ariaLabel={t('components.engineThirdParty.selectModelProviderAria')}
                    value={newModelProviderId}
                    disabled={saving || isReadOnly}
                    options={codexProviderSelectOptions}
                    onValueChange={setNewModelProviderId}
                  />
                ) : null}
                <SettingsSelect
                  ariaLabel={t('components.engineThirdParty.selectModelEffortAria')}
                  value={newModelEffort}
                  disabled={saving || isReadOnly}
                  options={codexModelEffortOptions}
                  onValueChange={setNewModelEffort}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={saving || isReadOnly || !newModelId.trim()}
                  data-slot="codex-add-model-btn"
                  onClick={handleAddModel}
                >
                  <Plus className="size-3.5" strokeWidth={1.75} />
                  <span>{t('components.engineThirdParty.addModelButton')}</span>
                </Button>
              </div>

              {renderObservedModelsBlock()}
            </div>
          </div>
        ) : null}

        {/* Claude Code 配置表单 */}
        {isClaude ? (
          <div className="space-y-4">
            {/* 1. 第三方接口与凭据 */}
            <div className="space-y-0.5 rounded-xl border border-border/80 bg-card/60 px-3.5 py-1">
              <SettingsRow
                title={t('components.engineThirdParty.claudeBaseUrlTitle')}
                description={t('components.engineThirdParty.claudeBaseUrlDesc')}
                vertical
              >
                <input
                  type="text"
                  value={claudeProvider.baseUrl}
                  disabled={saving || isReadOnly}
                  onChange={(e) => updateClaudeProvider({ baseUrl: e.target.value })}
                  placeholder="https://api.example.com"
                  data-slot="claude-base-url-input"
                  className="h-8 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-[12px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
              </SettingsRow>

              <SettingsRow
                title={t('components.engineThirdParty.claudeAuthModeTitle')}
                description={t('components.engineThirdParty.claudeAuthModeDesc')}
                vertical
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <SegmentedControl
                      role="radiogroup"
                      ariaLabel={t('components.engineThirdParty.claudeAuthModeAria')}
                      value={authTokenEnvKey}
                      onChange={(val) => {
                        setAuthTokenEnvKey(val);
                        setDirty(true);
                      }}
                      options={[
                        {
                          value: 'ANTHROPIC_AUTH_TOKEN',
                          label: t('components.engineThirdParty.claudeAuthTokenOption'),
                        },
                        {
                          value: 'ANTHROPIC_API_KEY',
                          label: t('components.engineThirdParty.claudeApiKeyOption'),
                        },
                      ]}
                    />
                    {claudeProvider.hasInlineToken && !claudeProvider.clearInlineToken ? (
                      <button
                        type="button"
                        disabled={saving || isReadOnly}
                        onClick={() =>
                          updateClaudeProvider({ clearInlineToken: true, inlineToken: '' })
                        }
                        className="text-[11.5px] text-destructive hover:underline cursor-pointer"
                      >
                        {t('components.engineThirdParty.clearSavedCredential')}
                      </button>
                    ) : null}
                  </div>
                  <input
                    type="password"
                    value={claudeProvider.inlineToken}
                    disabled={saving || isReadOnly}
                    onChange={(e) =>
                      updateClaudeProvider({
                        inlineToken: e.target.value,
                        clearInlineToken: false,
                      })
                    }
                    placeholder={
                      claudeProvider.hasInlineToken && !claudeProvider.clearInlineToken
                        ? t('components.engineThirdParty.tokenSavedPlaceholder', {
                            hint:
                              claudeProvider.inlineTokenHint ||
                              t('components.engineThirdParty.protectedFallback'),
                          })
                        : t('components.engineThirdParty.claudeTokenPlaceholder')
                    }
                    data-slot="claude-token-input"
                    className="h-8 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-[12px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                  />
                </div>
              </SettingsRow>
            </div>

            {/* 2. 自定义可选模型列表 */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
                <Sparkles className="size-3.5 text-emphasis" strokeWidth={1.75} />
                <span>{t('components.engineThirdParty.customModelsTitle')}</span>
                <span className="font-mono text-[11px] text-muted-foreground tabular">
                  · {models.length}
                </span>
              </div>

              {models.length > 0 ? (
                <div
                  data-slot="claude-models-list"
                  className="overflow-hidden rounded-xl border border-border/80 bg-card/60 divide-y divide-border/60"
                >
                  {models.map(renderNativeModelRow)}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={newModelId}
                  disabled={saving || isReadOnly}
                  onChange={(e) => setNewModelId(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddModel();
                    }
                  }}
                  placeholder={t('components.engineThirdParty.claudeNewModelPlaceholder')}
                  data-slot="claude-new-model-input"
                  className="h-8 min-w-[220px] flex-1 rounded-lg border border-input bg-background px-2.5 font-mono text-[12px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={saving || isReadOnly || !newModelId.trim()}
                  data-slot="claude-add-model-btn"
                  onClick={handleAddModel}
                >
                  <Plus className="size-3.5" strokeWidth={1.75} />
                  <span>{t('components.engineThirdParty.addModelButton')}</span>
                </Button>
              </div>

              {renderObservedModelsBlock()}
            </div>

            {/* 3. 可折叠模型别名映射 */}
            <div className="pt-0.5">
              <button
                type="button"
                aria-expanded={claudeSlotsOpen}
                data-slot="claude-slots-toggle"
                onClick={() => setClaudeSlotsOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[12px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground cursor-pointer"
              >
                <span>{t('components.engineThirdParty.claudeSlotsToggle')}</span>
                <ChevronDown
                  className={cn(
                    'size-3.5 transition-transform duration-150',
                    claudeSlotsOpen && 'rotate-180',
                  )}
                  strokeWidth={1.75}
                />
              </button>

              {claudeSlotsOpen ? (
                <div
                  data-slot="claude-slots-panel"
                  className="mt-2 grid grid-cols-1 gap-2.5 rounded-xl border border-border/75 bg-muted/25 p-3 sm:grid-cols-2"
                >
                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium text-foreground">
                      {t('components.engineThirdParty.claudeSlotSonnet')}
                    </label>
                    <input
                      type="text"
                      value={claudeSlots.sonnetModel}
                      disabled={saving || isReadOnly}
                      onChange={(e) => {
                        setClaudeSlots((p) => ({ ...p, sonnetModel: e.target.value }));
                        setDirty(true);
                      }}
                      placeholder={t('components.engineThirdParty.leaveEmptyDefaultPlaceholder')}
                      className="h-8 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-[12px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium text-foreground">
                      {t('components.engineThirdParty.claudeSlotOpus')}
                    </label>
                    <input
                      type="text"
                      value={claudeSlots.opusModel}
                      disabled={saving || isReadOnly}
                      onChange={(e) => {
                        setClaudeSlots((p) => ({ ...p, opusModel: e.target.value }));
                        setDirty(true);
                      }}
                      placeholder={t('components.engineThirdParty.leaveEmptyDefaultPlaceholder')}
                      className="h-8 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-[12px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium text-foreground">
                      {t('components.engineThirdParty.claudeSlotHaiku')}
                    </label>
                    <input
                      type="text"
                      value={claudeSlots.haikuModel}
                      disabled={saving || isReadOnly}
                      onChange={(e) => {
                        setClaudeSlots((p) => ({ ...p, haikuModel: e.target.value }));
                        setDirty(true);
                      }}
                      placeholder={t('components.engineThirdParty.leaveEmptyDefaultPlaceholder')}
                      className="h-8 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-[12px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium text-foreground">
                      {t('components.engineThirdParty.claudeSlotSmallFast')}
                    </label>
                    <input
                      type="text"
                      value={claudeSlots.smallFastModel}
                      disabled={saving || isReadOnly}
                      onChange={(e) => {
                        setClaudeSlots((p) => ({ ...p, smallFastModel: e.target.value }));
                        setDirty(true);
                      }}
                      placeholder={t('components.engineThirdParty.leaveEmptyDefaultPlaceholder')}
                      className="h-8 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-[12px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                    />
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </SettingsGroupCard>
    </div>
  );
};
EngineThirdPartyModelsSection.displayName = 'EngineThirdPartyModelsSection';
