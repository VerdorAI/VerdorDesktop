/**
 * `[Renderer]` 设置页「模型服务商与密钥」内联添加 / 编辑表单面板（Write-Only）。
 *
 * @remarks
 * - **Write-Only 零泄漏**：明文密钥仅存于 React 局部受控状态，提交、取消、卸载或切换节点时立即置空 `""`，
 *   绝不写入 `localStorage` / `sessionStorage` / `preferences` 或任何全局 Store；
 * - **保存顺序（`design/0002 §3`）**：若填写了新密钥或环境变量引用，先调用 `setProviderAuth` 并立即清零输入态，
 *   再调用 `upsertModelProvider`；编辑已有服务商时若密钥留空则跳过 `setProviderAuth`，保留服务端既有凭据；
 * - **上下文防富化固化（`design/0069`）**：目录自动匹配与标准映射来源仅保留于展示态 `effectiveContextWindow`，
 *   提交持久化字段 `contextWindow` 严格置 `0` 并透传 `catalogRef` / `matchSource` / `cachedContextWindow`；
 * - **单层 Escape 栈**：通过 `useSettingsInnerEscape` 注册高优先级收起动作，按 `Esc` 仅关闭编辑器不误关设置大卡片。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_PROVIDER_PRESETS,
  type ModelCatalogCandidate__Output,
  type ModelDefinitionInput,
  type ModelDefinition__Output,
  type ModelProviderSummary__Output,
  type ProviderPreset__Output,
} from '@shared/types/index';
import { AsyncActionButton } from '@/components/common';
import { AiBrandIcon } from '@/components/icons';
import { Badge, Button } from '@/components/ui';
import { formatContextBadgeText } from '@/features/composer/providerCatalog';
import { invalidateModelMetadataCatalog } from '@/features/composer/useModelMetadataCatalog';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { invalidateModelRegistryOverview } from '../hooks/useModelRegistryOverview';
import { useSettingsInnerEscape } from '../SettingsModal';
import { getSettingsScopedClient } from '../settingsTargetNode';
import { InlineContextWindowEditor } from './InlineContextWindowEditor';
import { ModelCatalogMatchPopover } from './ModelCatalogMatchPopover';
import { SettingsCheckbox, SettingsSegmentedControl } from './SettingRow';
import { SettingsSelect } from './SettingsSelect';
import {
  deriveProviderIdSlug,
  extractEnvVarNameFromHint,
  formatLocalizedModelContextMatchSource,
  getProviderApiProtocolOptions,
  isConfigRpcUnimplemented,
  isInsecureRemoteHttpUrl,
  normalizeEnvVarExpression,
} from './modelProviderUtils';

// ==============================
// 导出属性契约与内部类型
// ==============================

type AuthMode = 'api_key' | 'env_var' | 'none';

/** {@link ProviderEditorPanel} 组件输入属性。 */
export interface ProviderEditorPanelProps {
  /** 当前活跃节点稳定键（切节点时自动清空草稿密钥并作废在途请求）。 */
  readonly nodeKey: string;
  /** 若传入则进入编辑模式；为空则进入新建模式。 */
  readonly editingProvider: ModelProviderSummary__Output | null;
  /** 新建模式下可选预选的模板 ID（如从空态快捷芯片进入）。 */
  readonly initialPresetId?: string | null;
  /** 当前已存在的所有 `providerId` 集合（新建模式用于避免 ID 冲突）。 */
  readonly existingProviderIds: ReadonlySet<string>;
  /** 取消或关闭编辑器回调。 */
  readonly onCancel: () => void;
  /** 服务商保存成功回调。 */
  readonly onSaved: (providerId: string) => void;
  /** 在编辑模式下清除了已存凭据时通知父级刷新摘要。 */
  readonly onAuthCleared?: () => void;
  /** 检测到旧版设备服务返回 `UNIMPLEMENTED` 时通知父级降级为只读视图。 */
  readonly onUnimplemented: () => void;
}

interface EditorProbeResult {
  readonly status: 'idle' | 'testing' | 'ok' | 'error';
  readonly latencyMs?: number;
  readonly message?: string;
}

/**
 * 编辑器草稿模型条目：将「持久化写入的显式上下文长度 `contextWindow`」与「仅用于界面展示的有效上下文长度 `effectiveContextWindow`」严格解耦。
 */
interface EditableModelDraft extends ModelDefinitionInput {
  /** 待持久化至服务端的显式上下文上限（仅用户手填或上游实报时为正整数，目录衍生来源恒为 `0`）。 */
  readonly contextWindow: number;
  /** 仅用于界面徽标展示的有效上下文上限（Token 数）。 */
  readonly effectiveContextWindow: number;
  /** 标准目录映射引用（如 `deepseek/deepseek-chat`）。 */
  readonly catalogRef: string;
  /** 当前上下文规格来源标识（`explicit` / `upstream` / `catalog_ref` / `catalog_ref_cached` / `catalog_auto` / `''`）。 */
  readonly matchSource: string;
  /** 离线兜底快照上下文上限（Token 数）。 */
  readonly cachedContextWindow: number;
  /** 仅用于界面副行展示的映射目标或自动命中模型展示名。 */
  readonly cachedDisplayName: string;
  /** 服务端即时探测预计算的推荐候选列表（供标准目录浮层零延迟渲染）。 */
  readonly initialCandidates?: readonly ModelCatalogCandidate__Output[];
}

const CATALOG_DERIVED_MATCH_SOURCES = new Set([
  'catalog_auto',
  'catalog_ref',
  'catalog_ref_cached',
]);

function parsePositiveContextInt(raw?: string | number | null): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  }
  const parsed = Number.parseInt(String(raw ?? '').trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * 将服务端返回的 `ModelDefinition__Output` 归一化为带防固化保护的编辑器草稿。
 */
function modelOutputToDraft(model: ModelDefinition__Output): EditableModelDraft {
  const matchSource = (model.matchSource || '').trim();
  const rawContextWindow = parsePositiveContextInt(model.contextWindow);
  const cachedContextWindow = parsePositiveContextInt(model.cachedContextWindow);
  const isCatalogDerived = CATALOG_DERIVED_MATCH_SOURCES.has(matchSource);
  const shouldPersistContextWindow =
    !isCatalogDerived &&
    (matchSource === 'explicit' ||
      matchSource === 'upstream' ||
      (!matchSource && rawContextWindow > 0));

  return {
    id: model.id,
    name: model.name || model.id,
    reasoning: Boolean(model.reasoning),
    input: model.input ? [...model.input] : [],
    contextWindow: shouldPersistContextWindow ? rawContextWindow : 0,
    effectiveContextWindow: rawContextWindow > 0 ? rawContextWindow : cachedContextWindow,
    maxTokens: model.maxTokens || '0',
    cost: model.cost ? { ...model.cost } : null,
    api: model.api || '',
    baseUrl: model.baseUrl || '',
    output: model.output ? [...model.output] : [],
    attachment: Boolean(model.attachment),
    toolCall: Boolean(model.toolCall),
    structuredOutput: Boolean(model.structuredOutput),
    reasoningEfforts: model.reasoningEfforts ? [...model.reasoningEfforts] : [],
    inputLimit: model.inputLimit || '0',
    status: model.status || '',
    canonicalId: model.canonicalId || '',
    catalogRef: model.catalogRef || '',
    matchSource,
    cachedContextWindow,
    cachedDisplayName: '',
  };
}

/**
 * 将编辑器草稿剥离纯 UI 字段后转换为提交至 `UpsertModelProvider` 的持久化载荷。
 */
function draftToModelDefinitionInput(draft: EditableModelDraft): ModelDefinitionInput {
  return {
    id: draft.id,
    name: draft.name,
    reasoning: draft.reasoning,
    input: draft.input,
    contextWindow: draft.contextWindow,
    maxTokens: draft.maxTokens,
    cost: draft.cost,
    api: draft.api,
    baseUrl: draft.baseUrl,
    output: draft.output,
    attachment: draft.attachment,
    toolCall: draft.toolCall,
    structuredOutput: draft.structuredOutput,
    reasoningEfforts: draft.reasoningEfforts,
    inputLimit: draft.inputLimit,
    status: draft.status,
    canonicalId: draft.canonicalId,
    catalogRef: draft.catalogRef,
    matchSource: draft.matchSource,
    cachedContextWindow: draft.cachedContextWindow,
  };
}

// ==============================
// 导出内联服务商编辑器组件
// ==============================

/**
 * `[Renderer]` 模型服务商内联新建/编辑表单面板，严守 Write-Only 密钥内存隔离、在线拉模与单层 `Escape` 收起契约（`design/0030`、`design/0045`、`design/0069`）。
 */
export const ProviderEditorPanel: React.FC<ProviderEditorPanelProps> = ({
  nodeKey,
  editingProvider,
  initialPresetId = null,
  existingProviderIds,
  onCancel,
  onSaved,
  onAuthCleared,
  onUnimplemented,
}) => {
  const { t } = useAppTranslation('settings');
  const pushToast = useUiStore((s) => s.pushToast);
  const isEditMode = editingProvider !== null;
  const apiProtocolOptions = React.useMemo(() => getProviderApiProtocolOptions(t), [t]);

  const existingEnvVarName = React.useMemo(
    () => extractEnvVarNameFromHint(editingProvider?.authHint),
    [editingProvider?.authHint],
  );

  const [presets, setPresets] = React.useState<readonly ProviderPreset__Output[]>(
    DEFAULT_PROVIDER_PRESETS,
  );
  const [selectedPresetId, setSelectedPresetId] = React.useState<string>(() => {
    if (editingProvider) return editingProvider.presetId || '';
    return initialPresetId || 'openai';
  });
  const [displayName, setDisplayName] = React.useState<string>(() => {
    if (editingProvider) return editingProvider.displayName || editingProvider.providerId;
    const preset = DEFAULT_PROVIDER_PRESETS.find((p) => p.presetId === (initialPresetId || 'openai'));
    return preset?.displayName ?? '';
  });
  const [api, setApi] = React.useState<string>(() => {
    if (editingProvider) return editingProvider.api || 'openai-completions';
    const preset = DEFAULT_PROVIDER_PRESETS.find((p) => p.presetId === (initialPresetId || 'openai'));
    return preset?.defaultApi ?? 'openai-completions';
  });
  const [baseUrl, setBaseUrl] = React.useState<string>(() => {
    if (editingProvider) return editingProvider.baseUrl || '';
    const preset = DEFAULT_PROVIDER_PRESETS.find((p) => p.presetId === (initialPresetId || 'openai'));
    return preset?.defaultBaseUrl ?? '';
  });

  // 密钥状态严格限定于组件局部内存，永不写入持久化存储
  const [authMode, setAuthMode] = React.useState<AuthMode>(() => {
    if (editingProvider) {
      if (editingProvider.authOptional && !editingProvider.authConfigured) return 'none';
      if (existingEnvVarName) return 'env_var';
      return 'api_key';
    }
    const preset = DEFAULT_PROVIDER_PRESETS.find((p) => p.presetId === (initialPresetId || 'openai'));
    return preset?.authOptional ? 'none' : 'api_key';
  });
  const [apiKeyDraft, setApiKeyDraft] = React.useState('');
  const [showSecret, setShowSecret] = React.useState(false);
  const [envVarDraft, setEnvVarDraft] = React.useState(() => existingEnvVarName);
  const [hasSavedAuth, setHasSavedAuth] = React.useState(() =>
    Boolean(editingProvider?.authConfigured),
  );
  const [savedAuthHint, setSavedAuthHint] = React.useState(() => editingProvider?.authHint ?? '');
  const [clearingAuth, setClearingAuth] = React.useState(false);

  // 模型列表与勾选状态
  const [selectedModels, setSelectedModels] = React.useState<EditableModelDraft[]>(() =>
    (editingProvider?.models ?? []).map(modelOutputToDraft),
  );
  const [fetchedModels, setFetchedModels] = React.useState<EditableModelDraft[]>([]);
  const [modelFilter, setModelFilter] = React.useState('');
  const [fetchingModels, setFetchingModels] = React.useState(false);
  const [fetchFeedback, setFetchFeedback] = React.useState<{
    readonly tone: 'info' | 'warning' | 'error';
    readonly text: string;
  } | null>(null);
  const [manualModelId, setManualModelId] = React.useState('');
  const [manualModelName, setManualModelName] = React.useState('');
  const [editingContextModelId, setEditingContextModelId] = React.useState<string | null>(null);

  // 测速与提交状态
  const [probeResult, setProbeResult] = React.useState<EditorProbeResult>({ status: 'idle' });
  const [saving, setSaving] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);

  const manualInputRef = React.useRef<HTMLInputElement | null>(null);
  // BUG 0111：严格分离「节点/生命周期失效代次」与各独立异步动作槽位 token，严禁并发动作互相踩踏 finally 解锁。
  const mountedRef = React.useRef(true);
  const nodeEpochRef = React.useRef(0);
  const presetsGenRef = React.useRef(0);
  const fetchModelsGenRef = React.useRef(0);
  const probeGenRef = React.useRef(0);
  const clearAuthGenRef = React.useRef(0);
  const saveGenRef = React.useRef(0);
  const activeNodeKeyRef = React.useRef(nodeKey);

  const clearSecretState = React.useCallback(() => {
    setApiKeyDraft('');
    setShowSecret(false);
  }, []);

  const handleCancel = React.useCallback(() => {
    nodeEpochRef.current += 1;
    clearSecretState();
    setEnvVarDraft('');
    onCancel();
  }, [clearSecretState, onCancel]);

  // 单层 Escape 优先收起编辑器，不误关设置中心（design/0045）
  useSettingsInnerEscape(true, handleCancel);

  // 切节点或卸载时立即清空内存密钥、作废所有在途异步回包并复位全部动作锁（incidents/0008, BUG 0111）
  React.useEffect(() => {
    mountedRef.current = true;
    activeNodeKeyRef.current = nodeKey;
    nodeEpochRef.current += 1;
    clearSecretState();
    setFetchingModels(false);
    setClearingAuth(false);
    setSaving(false);
    setProbeResult({ status: 'idle' });
    setFetchFeedback(null);
    setSubmitError(null);
    setEditingContextModelId(null);
    return () => {
      mountedRef.current = false;
      nodeEpochRef.current += 1;
      setApiKeyDraft('');
      setShowSecret(false);
    };
  }, [clearSecretState, nodeKey]);

  // 新建模式拉取 Daemon 权威预置模板清单（旧版 Daemon 回退内置默认列表）
  React.useEffect(() => {
    if (isEditMode) return;
    const epoch = nodeEpochRef.current;
    const token = ++presetsGenRef.current;
    const expectedNode = activeNodeKeyRef.current;
    void getSettingsScopedClient(expectedNode)
      .listProviderPresets()
      .then((list) => {
        if (
          !mountedRef.current ||
          nodeEpochRef.current !== epoch ||
          presetsGenRef.current !== token ||
          activeNodeKeyRef.current !== expectedNode
        ) {
          return;
        }
        if (Array.isArray(list) && list.length > 0) {
          setPresets(list);
        }
      })
      .catch(() => {
        // 保持内置 DEFAULT_PROVIDER_PRESETS 兜底
      });
  }, [isEditMode, nodeKey]);

  const activePreset = React.useMemo(
    () => presets.find((p) => p.presetId === selectedPresetId) ?? null,
    [presets, selectedPresetId],
  );

  const allowNoAuth =
    Boolean(activePreset?.authOptional) ||
    selectedPresetId === 'ollama' ||
    selectedPresetId.startsWith('custom_') ||
    Boolean(editingProvider?.authOptional);

  const authModeOptions = React.useMemo(() => {
    const base = [
      {
        value: 'api_key' as const,
        label: t('components.providerEditor.authModeApiKey'),
        dataSlot: 'auth-mode-api-key',
      },
      {
        value: 'env_var' as const,
        label: t('components.providerEditor.authModeEnvVar'),
        dataSlot: 'auth-mode-env-var',
      },
    ];
    if (allowNoAuth) {
      return [
        ...base,
        {
          value: 'none' as const,
          label: t('components.providerEditor.authModeNone'),
          dataSlot: 'auth-mode-none',
        },
      ];
    }
    return base;
  }, [allowNoAuth, t]);

  const handleSelectPreset = React.useCallback((preset: ProviderPreset__Output) => {
    setSelectedPresetId(preset.presetId);
    setDisplayName(preset.displayName);
    setApi(preset.defaultApi || 'openai-completions');
    setBaseUrl(preset.defaultBaseUrl || '');
    setAuthMode(preset.authOptional ? 'none' : 'api_key');
    setEnvVarDraft(preset.suggestedEnvVar || '');
    setApiKeyDraft('');
    setShowSecret(false);
    setFetchedModels([]);
    setFetchFeedback(null);
    setProbeResult({ status: 'idle' });
    setSubmitError(null);
  }, []);

  const resolveDraftEphemeralKey = React.useCallback((): string => {
    if (authMode === 'none') return '';
    if (authMode === 'api_key') return apiKeyDraft.trim();
    if (authMode === 'env_var') return normalizeEnvVarExpression(envVarDraft);
    return '';
  }, [apiKeyDraft, authMode, envVarDraft]);

  const draftProviderId = React.useMemo(
    () =>
      editingProvider
        ? editingProvider.providerId
        : deriveProviderIdSlug(
            displayName.trim() || selectedPresetId,
            selectedPresetId,
            existingProviderIds,
          ),
    [displayName, editingProvider, existingProviderIds, selectedPresetId],
  );

  const selectedModelIdSet = React.useMemo(
    () => new Set(selectedModels.map((m) => m.id)),
    [selectedModels],
  );

  // 合并已选模型与在线拉取模型（已选置顶，并支持关键词筛选）
  const visibleModelCandidates = React.useMemo(() => {
    const byId = new Map<string, EditableModelDraft>();
    for (const m of selectedModels) {
      byId.set(m.id, m);
    }
    for (const m of fetchedModels) {
      if (!byId.has(m.id)) {
        byId.set(m.id, m);
      }
    }
    const all = Array.from(byId.values());
    all.sort((a, b) => {
      const aSelected = selectedModelIdSet.has(a.id) ? 0 : 1;
      const bSelected = selectedModelIdSet.has(b.id) ? 0 : 1;
      if (aSelected !== bSelected) return aSelected - bSelected;
      return (a.name || a.id).localeCompare(b.name || b.id);
    });
    const kw = modelFilter.trim().toLowerCase();
    if (!kw) return all;
    return all.filter(
      (m) => m.id.toLowerCase().includes(kw) || (m.name || '').toLowerCase().includes(kw),
    );
  }, [fetchedModels, modelFilter, selectedModelIdSet, selectedModels]);

  const handleToggleModel = React.useCallback((candidate: EditableModelDraft) => {
    setSelectedModels((prev) => {
      if (prev.some((m) => m.id === candidate.id)) {
        return prev.filter((m) => m.id !== candidate.id);
      }
      return [...prev, candidate];
    });
  }, []);

  const updateModelDraft = React.useCallback(
    (
      modelId: string,
      updater: (draft: EditableModelDraft) => EditableModelDraft,
      ensureSelected = true,
    ) => {
      setSelectedModels((prev) => {
        const exists = prev.some((m) => m.id === modelId);
        if (exists) {
          return prev.map((m) => (m.id === modelId ? updater(m) : m));
        }
        if (!ensureSelected) return prev;
        const fromFetched = fetchedModels.find((m) => m.id === modelId);
        if (!fromFetched) return prev;
        return [...prev, updater(fromFetched)];
      });
      setFetchedModels((prev) =>
        prev.some((m) => m.id === modelId)
          ? prev.map((m) => (m.id === modelId ? updater(m) : m))
          : prev,
      );
    },
    [fetchedModels],
  );

  const handleSelectCatalogCandidate = React.useCallback(
    (modelId: string, candidate: ModelCatalogCandidate__Output) => {
      const candidateCtx = parsePositiveContextInt(candidate.contextWindow);
      const candidateMaxOut = parsePositiveContextInt(candidate.maxTokens);
      updateModelDraft(modelId, (prev) => ({
        ...prev,
        catalogRef: candidate.catalogRef,
        cachedContextWindow: candidateCtx,
        effectiveContextWindow: candidateCtx,
        contextWindow: 0,
        matchSource: 'catalog_ref',
        cachedDisplayName: candidate.displayName || candidate.modelId,
        ...(candidateMaxOut > 0 && parsePositiveContextInt(prev.maxTokens) === 0
          ? { maxTokens: String(candidateMaxOut) }
          : {}),
      }));
      setEditingContextModelId((prev) => (prev === modelId ? null : prev));
    },
    [updateModelDraft],
  );

  const handleApplyManualContextWindow = React.useCallback(
    (modelId: string, tokens: number) => {
      updateModelDraft(modelId, (prev) => ({
        ...prev,
        contextWindow: tokens,
        effectiveContextWindow: tokens,
        matchSource: 'explicit',
        catalogRef: '',
        cachedContextWindow: 0,
        cachedDisplayName: '',
      }));
      setEditingContextModelId(null);
    },
    [updateModelDraft],
  );

  const handleClearModelContext = React.useCallback(
    (modelId: string) => {
      updateModelDraft(modelId, (prev) => ({
        ...prev,
        catalogRef: '',
        cachedContextWindow: 0,
        contextWindow: 0,
        effectiveContextWindow: 0,
        matchSource: '',
        cachedDisplayName: '',
      }));
      setEditingContextModelId((prev) => (prev === modelId ? null : prev));
    },
    [updateModelDraft],
  );

  const handleAddManualModel = React.useCallback(() => {
    const id = manualModelId.trim();
    if (!id) return;
    const name = manualModelName.trim() || id;
    const alreadyExists = selectedModels.some((m) => m.id === id);
    if (!alreadyExists) {
      const freshDraft: EditableModelDraft = {
        id,
        name,
        contextWindow: 0,
        effectiveContextWindow: 0,
        catalogRef: '',
        matchSource: '',
        cachedContextWindow: 0,
        cachedDisplayName: '',
      };
      setSelectedModels((prev) => (prev.some((m) => m.id === id) ? prev : [...prev, freshDraft]));
    }
    setManualModelId('');
    setManualModelName('');

    if (alreadyExists) return;
    const client = getSettingsScopedClient(activeNodeKeyRef.current);
    if (typeof client?.resolveModelMetadata !== 'function') return;

    const epoch = nodeEpochRef.current;
    const expectedNode = activeNodeKeyRef.current;
    void client
      .resolveModelMetadata({
        queries: [{ providerId: draftProviderId, modelId: id }],
        refreshCatalog: true,
      })
      .then((res) => {
        if (
          !mountedRef.current ||
          nodeEpochRef.current !== epoch ||
          activeNodeKeyRef.current !== expectedNode
        ) {
          return;
        }
        const hit =
          (res.results ?? []).find(
            (r) => r.queryModelId.trim().toLowerCase() === id.toLowerCase(),
          ) ?? res.results?.[0];
        if (!hit) return;

        setSelectedModels((prev) =>
          prev.map((m) => {
            if (m.id !== id) return m;
            // 若用户在探测回包前已手动设置上下文或选择映射，则绝不覆盖用户草稿。
            if (m.catalogRef || m.matchSource === 'explicit' || m.contextWindow > 0) {
              return m;
            }
            if (hit.matched && hit.model) {
              const detectedCtx = parsePositiveContextInt(hit.model.contextWindow);
              return {
                ...m,
                contextWindow: 0,
                effectiveContextWindow: detectedCtx,
                matchSource: 'catalog_auto',
                cachedDisplayName: hit.model.name || '',
                reasoning: Boolean(hit.model.reasoning || m.reasoning),
                attachment: Boolean(hit.model.attachment || m.attachment),
                input: hit.model.input?.length ? [...hit.model.input] : m.input,
                initialCandidates: hit.candidates ?? [],
              };
            }
            if (hit.candidates && hit.candidates.length > 0) {
              return {
                ...m,
                initialCandidates: hit.candidates,
              };
            }
            return m;
          }),
        );
      })
      .catch(() => {
        // 探测失败或旧版服务静默保留未识别态，用户可原地手动选配或填配。
      });
  }, [draftProviderId, manualModelId, manualModelName, selectedModels]);

  const handleFetchModels = React.useCallback(async () => {
    if (!baseUrl.trim() && !editingProvider?.providerId) {
      setFetchFeedback({
        tone: 'warning',
        text: t('components.providerEditor.fetchNeedBaseUrl'),
      });
      return;
    }
    const epoch = nodeEpochRef.current;
    const token = ++fetchModelsGenRef.current;
    const expectedNode = activeNodeKeyRef.current;
    const isStale = () =>
      !mountedRef.current ||
      nodeEpochRef.current !== epoch ||
      fetchModelsGenRef.current !== token ||
      activeNodeKeyRef.current !== expectedNode;
    setFetchingModels(true);
    setFetchFeedback(null);
    try {
      const ephemeral = resolveDraftEphemeralKey();
      const res = await getSettingsScopedClient(expectedNode).fetchProviderModels({
        providerId: editingProvider?.providerId ?? '',
        baseUrl: baseUrl.trim(),
        api,
        ...(ephemeral ? { ephemeralApiKey: ephemeral } : {}),
        authOptional: authMode === 'none',
      });
      if (isStale()) return;

      if (!res.supportsModelListing) {
        setFetchFeedback({
          tone: 'warning',
          text: res.message || t('components.providerEditor.fetchUnsupported'),
        });
        manualInputRef.current?.focus();
        return;
      }

      if (!res.ok) {
        setFetchFeedback({
          tone: 'error',
          text: res.message || t('components.providerEditor.fetchFailed'),
        });
        return;
      }

      const normalized = (res.models ?? []).map(modelOutputToDraft);
      setFetchedModels(normalized);
      if (normalized.length === 0) {
        setFetchFeedback({
          tone: 'info',
          text: t('components.providerEditor.fetchEmpty'),
        });
        manualInputRef.current?.focus();
      } else {
        setFetchFeedback({
          tone: 'info',
          text: t('components.providerEditor.fetchSuccess', { count: normalized.length }),
        });
      }
    } catch (err) {
      if (isStale()) return;
      if (isConfigRpcUnimplemented(err)) {
        onUnimplemented();
        return;
      }
      setFetchFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (!isStale()) {
        setFetchingModels(false);
      }
    }
  }, [api, authMode, baseUrl, editingProvider?.providerId, onUnimplemented, resolveDraftEphemeralKey, t]);

  const handleTestConnection = React.useCallback(async () => {
    if (!baseUrl.trim() && !editingProvider?.providerId) {
      setProbeResult({
        status: 'error',
        message: t('components.providerEditor.probeNeedBaseUrl'),
      });
      return;
    }
    const epoch = nodeEpochRef.current;
    const token = ++probeGenRef.current;
    const expectedNode = activeNodeKeyRef.current;
    const isStale = () =>
      !mountedRef.current ||
      nodeEpochRef.current !== epoch ||
      probeGenRef.current !== token ||
      activeNodeKeyRef.current !== expectedNode;
    const startedAt = Date.now();
    let settled = false;
    setProbeResult({ status: 'testing' });
    try {
      const ephemeral = resolveDraftEphemeralKey();
      const res = await getSettingsScopedClient(expectedNode).testProviderConnection({
        providerId: editingProvider?.providerId ?? '',
        baseUrl: baseUrl.trim(),
        api,
        ...(ephemeral ? { ephemeralApiKey: ephemeral } : {}),
        authOptional: authMode === 'none',
      });
      if (isStale()) return;
      const parsedLatency = Number(res.latencyMs);
      const latencyMs =
        Number.isFinite(parsedLatency) && parsedLatency > 0
          ? Math.round(parsedLatency)
          : Math.max(1, Date.now() - startedAt);
      if (!res.ok) {
        settled = true;
        setProbeResult({
          status: 'error',
          latencyMs,
          message: res.message || t('components.providerEditor.probeFailedFallback'),
        });
        return;
      }
      settled = true;
      setProbeResult({
        status: 'ok',
        latencyMs,
        message: res.message,
      });
    } catch (err) {
      if (isStale()) return;
      if (isConfigRpcUnimplemented(err)) {
        settled = true;
        setProbeResult({ status: 'idle' });
        onUnimplemented();
        return;
      }
      settled = true;
      setProbeResult({
        status: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (!settled && !isStale()) {
        setProbeResult((prev) => (prev.status === 'testing' ? { status: 'idle' } : prev));
      }
    }
  }, [api, authMode, baseUrl, editingProvider?.providerId, onUnimplemented, resolveDraftEphemeralKey, t]);

  const handleClearSavedAuth = React.useCallback(async () => {
    if (!editingProvider) return;
    const epoch = nodeEpochRef.current;
    const token = ++clearAuthGenRef.current;
    const expectedNode = activeNodeKeyRef.current;
    const isStale = () =>
      !mountedRef.current ||
      nodeEpochRef.current !== epoch ||
      clearAuthGenRef.current !== token ||
      activeNodeKeyRef.current !== expectedNode;
    setClearingAuth(true);
    setSubmitError(null);
    try {
      await getSettingsScopedClient(expectedNode).deleteProviderAuth({ providerId: editingProvider.providerId });
      if (isStale()) return;
      clearSecretState();
      setEnvVarDraft('');
      setHasSavedAuth(false);
      setSavedAuthHint('');
      pushToast(t('components.providerEditor.toastAuthCleared'), 'info');
      onAuthCleared?.();
    } catch (err) {
      if (isStale()) return;
      if (isConfigRpcUnimplemented(err)) {
        onUnimplemented();
        return;
      }
      setSubmitError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!isStale()) {
        setClearingAuth(false);
      }
    }
  }, [clearSecretState, editingProvider, onAuthCleared, onUnimplemented, pushToast, t]);

  const handleSubmit = React.useCallback(async () => {
    const trimmedName = displayName.trim();
    const trimmedUrl = baseUrl.trim();
    if (!trimmedName) {
      setSubmitError(t('components.providerEditor.errorNeedName'));
      return;
    }
    if (!trimmedUrl) {
      setSubmitError(t('components.providerEditor.errorNeedBaseUrl'));
      return;
    }

    let credentialToWrite = '';
    if (authMode === 'api_key') {
      const trimmedKey = apiKeyDraft.trim();
      if (trimmedKey) {
        credentialToWrite = trimmedKey;
      } else if (!isEditMode || !hasSavedAuth) {
        setSubmitError(t('components.providerEditor.errorNeedApiKey'));
        return;
      }
    } else if (authMode === 'env_var') {
      const normalizedExpr = normalizeEnvVarExpression(envVarDraft);
      if (envVarDraft.trim() && !normalizedExpr) {
        setSubmitError(t('components.providerEditor.errorInvalidEnvVar'));
        return;
      }
      if (normalizedExpr) {
        const unchangedExistingEnv =
          isEditMode && hasSavedAuth && existingEnvVarName && normalizedExpr === `\${${existingEnvVarName}}`;
        if (!unchangedExistingEnv) {
          credentialToWrite = normalizedExpr;
        }
      } else if (!isEditMode || !hasSavedAuth) {
        setSubmitError(t('components.providerEditor.errorNeedEnvVar'));
        return;
      }
    }

    const providerId = editingProvider
      ? editingProvider.providerId
      : deriveProviderIdSlug(trimmedName, selectedPresetId, existingProviderIds);

    const epoch = nodeEpochRef.current;
    const token = ++saveGenRef.current;
    const expectedNode = activeNodeKeyRef.current;
    const isStale = () =>
      !mountedRef.current ||
      nodeEpochRef.current !== epoch ||
      saveGenRef.current !== token ||
      activeNodeKeyRef.current !== expectedNode;
    setSaving(true);
    setSubmitError(null);

    try {
      const client = getSettingsScopedClient(expectedNode);

      // BUG 0115：原子单次提交服务商定义与可选内联凭据（由 Daemon 先校验落盘配置再写凭据），
      // 彻底避免配置校验失败遗留孤儿凭据或提前清空用户密钥；兼容旧版 Daemon 时仅在配置落盘成功后再补写凭据。
      const savedProvider = await client.upsertModelProvider({
        providerId,
        displayName: trimmedName,
        presetId: selectedPresetId,
        api,
        baseUrl: trimmedUrl,
        authOptional: authMode === 'none',
        models: selectedModels.map(draftToModelDefinitionInput),
        ...(credentialToWrite ? { inlineApiKey: { apiKey: credentialToWrite } } : {}),
      });
      if (isStale()) return;

      if (credentialToWrite && savedProvider && !savedProvider.authConfigured) {
        await client.setProviderAuth({
          providerId,
          apiKey: credentialToWrite,
        });
        if (isStale()) return;
      }

      clearSecretState();
      setEnvVarDraft('');
      if (isStale()) return;

      invalidateModelMetadataCatalog(nodeKey);
      invalidateModelRegistryOverview(nodeKey);

      pushToast(
        isEditMode
          ? t('components.providerEditor.toastUpdated', { name: trimmedName })
          : t('components.providerEditor.toastAdded', { name: trimmedName }),
        'info',
      );
      onSaved(providerId);
    } catch (err) {
      if (isStale()) return;
      if (isConfigRpcUnimplemented(err)) {
        clearSecretState();
        onUnimplemented();
        return;
      }
      setSubmitError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!isStale()) {
        setSaving(false);
      }
    }
  }, [
    api,
    apiKeyDraft,
    authMode,
    baseUrl,
    clearSecretState,
    displayName,
    editingProvider,
    envVarDraft,
    existingEnvVarName,
    existingProviderIds,
    hasSavedAuth,
    isEditMode,
    nodeKey,
    onSaved,
    onUnimplemented,
    pushToast,
    selectedModels,
    selectedPresetId,
    t,
  ]);

  const showInsecureHttpWarning = isInsecureRemoteHttpUrl(baseUrl);

  return (
    <div
      data-slot="provider-editor-panel"
      data-settings-inner-escape="true"
      className="mb-3 space-y-4 rounded-xl border border-border/70 bg-card/70 p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <AiBrandIcon
            brand={selectedPresetId || undefined}
            providerId={editingProvider?.providerId || selectedPresetId}
            fallbackName={displayName || 'AI'}
            size={18}
            framed
          />
          <span className="truncate text-[13.5px] font-medium text-foreground">
            {isEditMode
              ? t('components.providerEditor.editTitle', {
                  name: editingProvider.displayName || editingProvider.providerId,
                })
              : t('components.providerEditor.createTitle')}
          </span>
        </div>
        <button
          type="button"
          aria-label={t('components.providerEditor.closeAria')}
          data-slot="editor-close-icon-btn"
          onClick={handleCancel}
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          <X className="size-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* 步骤 1：新建模式预置服务商快选 */}
      {!isEditMode ? (
        <div className="space-y-2">
          <div className="text-[12px] font-medium text-muted-foreground">
            {t('components.providerEditor.choosePresetLabel')}
          </div>
          <div data-slot="provider-preset-chips" className="flex flex-wrap gap-1.5">
            {presets.map((preset) => {
              const active = preset.presetId === selectedPresetId;
              return (
                <button
                  key={preset.presetId}
                  type="button"
                  data-slot={`provider-preset-chip-${preset.presetId}`}
                  aria-pressed={active}
                  onClick={() => handleSelectPreset(preset)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] tx-fast cursor-pointer',
                    active
                      ? 'border-emphasis/60 bg-emphasis/10 font-medium text-foreground'
                      : 'border-border bg-card text-muted-foreground hover:border-border/90 hover:text-foreground',
                  )}
                >
                  <AiBrandIcon
                    brand={preset.presetId}
                    providerId={preset.presetId}
                    fallbackName={preset.displayName}
                    size={14}
                  />
                  <span>{preset.displayName}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* 字段 1 & 2：名称与接口协议 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-[12px] font-medium text-foreground">
            {t('components.providerEditor.nameLabel')}
          </span>
          <input
            type="text"
            data-slot="provider-name-input"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder={t('components.providerEditor.namePlaceholder')}
            className="h-8.5 w-full select-text rounded-md border border-border bg-card px-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus:outline-none"
          />
        </label>

        <div className="flex flex-col gap-1.5">
          <span className="text-[12px] font-medium text-foreground">
            {t('components.providerEditor.protocolLabel')}
          </span>
          <SettingsSelect
            dataSlot="provider-api-select"
            ariaLabel={t('components.providerEditor.protocolLabel')}
            value={api}
            options={apiProtocolOptions}
            align="start"
            onValueChange={setApi}
            className="h-8.5 w-full"
            contentClassName="w-[260px]"
          />
        </div>
      </div>

      {/* 字段 3：接口地址 */}
      <div className="space-y-1.5">
        <label className="flex flex-col gap-1.5">
          <span className="text-[12px] font-medium text-foreground">
            {t('components.providerEditor.baseUrlLabel')}
          </span>
          <input
            type="url"
            data-slot="provider-base-url-input"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://api.example.com/v1"
            className="h-8.5 w-full select-text rounded-md border border-border bg-card px-2.5 font-mono text-[12px] text-foreground placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus:outline-none"
          />
        </label>
        {showInsecureHttpWarning ? (
          <div
            role="status"
            data-slot="insecure-http-warning"
            className="flex items-center gap-1.5 rounded-lg border border-amber/35 bg-amber/10 px-2.5 py-1.5 text-[11.5px] text-foreground"
          >
            <ShieldAlert className="size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
            <span>{t('components.providerEditor.insecureHttpWarning')}</span>
          </div>
        ) : null}
      </div>

      {/* 字段 4：认证方式（Write-Only） */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12px] font-medium text-foreground">
            {t('components.providerEditor.authModeLabel')}
          </span>
          <SettingsSegmentedControl
            value={authMode}
            options={authModeOptions}
            onChange={(next) => {
              setAuthMode(next);
              setShowSecret(false);
            }}
            ariaLabel={t('components.providerEditor.authModeLabel')}
          />
        </div>

        {authMode === 'api_key' ? (
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  type={showSecret ? 'text' : 'password'}
                  data-slot="provider-api-key-input"
                  autoComplete="off"
                  spellCheck={false}
                  value={apiKeyDraft}
                  onChange={(e) => setApiKeyDraft(e.target.value)}
                  onBlur={() => setShowSecret(false)}
                  placeholder={
                    isEditMode && hasSavedAuth
                      ? savedAuthHint
                        ? t('components.providerEditor.apiKeySavedHintPlaceholder', {
                            hint: savedAuthHint,
                          })
                        : t('components.providerEditor.apiKeySavedPlaceholder')
                      : t('components.providerEditor.apiKeyPlaceholder')
                  }
                  className="h-8.5 w-full select-text rounded-md border border-border bg-card pr-9 pl-2.5 font-mono text-[12px] text-foreground placeholder:font-sans placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus:outline-none"
                />
                <button
                  type="button"
                  aria-label={
                    showSecret
                      ? t('components.providerEditor.hideSecretAria')
                      : t('components.providerEditor.showSecretAria')
                  }
                  data-slot="toggle-secret-visibility-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setShowSecret((prev) => !prev)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex size-6 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
                >
                  {showSecret ? (
                    <EyeOff className="size-3.5" strokeWidth={1.75} />
                  ) : (
                    <Eye className="size-3.5" strokeWidth={1.75} />
                  )}
                </button>
              </div>
              {isEditMode && hasSavedAuth ? (
                <AsyncActionButton
                  variant="outline"
                  size="sm"
                  loading={clearingAuth}
                  loadingText={t('components.providerEditor.clearingAuth')}
                  data-slot="clear-provider-auth-btn"
                  onClick={handleClearSavedAuth}
                >
                  <Trash2 className="size-3.5" strokeWidth={1.75} />
                  <span>{t('components.providerEditor.clearSavedAuth')}</span>
                </AsyncActionButton>
              ) : null}
            </div>
            <div className="text-[11.5px] text-muted-foreground">
              {t('components.providerEditor.apiKeySecurityNote')}
            </div>
          </div>
        ) : authMode === 'env_var' ? (
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <input
                type="text"
                data-slot="provider-env-var-input"
                autoComplete="off"
                spellCheck={false}
                value={envVarDraft}
                onChange={(e) => setEnvVarDraft(e.target.value)}
                placeholder={
                  activePreset?.suggestedEnvVar
                    ? t('components.providerEditor.envVarExamplePlaceholder', {
                        envVar: activePreset.suggestedEnvVar,
                      })
                    : t('components.providerEditor.envVarDefaultPlaceholder')
                }
                className="h-8.5 flex-1 select-text rounded-md border border-border bg-card px-2.5 font-mono text-[12px] text-foreground placeholder:font-sans placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus:outline-none"
              />
              {isEditMode && hasSavedAuth ? (
                <AsyncActionButton
                  variant="outline"
                  size="sm"
                  loading={clearingAuth}
                  loadingText={t('components.providerEditor.clearingAuth')}
                  data-slot="clear-provider-auth-btn"
                  onClick={handleClearSavedAuth}
                >
                  <span>{t('components.providerEditor.clearSavedAuth')}</span>
                </AsyncActionButton>
              ) : null}
            </div>
            <div className="text-[11.5px] text-muted-foreground">
              {t('components.providerEditor.envVarSecurityNote')}
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-border bg-card px-3 py-2 text-[12px] text-muted-foreground">
            {t('components.providerEditor.noAuthNote')}
          </div>
        )}
      </div>

      {/* 字段 5：可用模型（在线获取 + 搜索勾选 + 手动添加） */}
      <div className="space-y-2.5 rounded-lg border border-border bg-card p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[12.5px] font-medium text-foreground">
              {t('components.providerEditor.availableModelsLabel')}
            </span>
            <Badge variant="secondary" data-slot="editor-selected-model-count">
              {t('components.providerEditor.selectedCount', { count: selectedModels.length })}
            </Badge>
          </div>
          <AsyncActionButton
            variant="outline"
            size="sm"
            loading={fetchingModels}
            loadingText={t('components.providerEditor.fetchingModels')}
            data-slot="fetch-models-btn"
            onClick={handleFetchModels}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
            <span>{t('components.providerEditor.fetchModels')}</span>
          </AsyncActionButton>
        </div>

        {fetchFeedback ? (
          <div
            role="status"
            data-slot="fetch-models-feedback"
            className={cn(
              'rounded-lg border px-2.5 py-1.5 text-[11.5px]',
              fetchFeedback.tone === 'error'
                ? 'border-destructive/35 bg-destructive/8 text-destructive'
                : fetchFeedback.tone === 'warning'
                  ? 'border-amber/35 bg-amber/10 text-foreground'
                  : 'border-border bg-muted/50 text-muted-foreground',
            )}
          >
            {presentError(fetchFeedback.text).message}
          </div>
        ) : null}

        {visibleModelCandidates.length > 0 || modelFilter.trim().length > 0 ? (
          <div className="space-y-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                strokeWidth={1.75}
              />
              <input
                type="text"
                data-slot="model-filter-input"
                value={modelFilter}
                onChange={(e) => setModelFilter(e.target.value)}
                placeholder={t('components.providerEditor.filterModelsPlaceholder')}
                className="h-8 w-full select-text rounded-md border border-border bg-background pr-2.5 pl-8 text-[12px] text-foreground placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus:outline-none"
              />
            </div>

            <div
              data-slot="model-candidates-list"
              className="max-h-80 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-background/60"
            >
              {visibleModelCandidates.length === 0 ? (
                <div className="px-3 py-4 text-center text-[12px] text-muted-foreground">
                  {t('components.providerEditor.noMatchingModels')}
                </div>
              ) : (
                visibleModelCandidates.map((model) => {
                  const checked = selectedModelIdSet.has(model.id);
                  const effectiveCtx = model.effectiveContextWindow;
                  const ctxBadge = effectiveCtx > 0 ? formatContextBadgeText(effectiveCtx) : '';
                  const sourceText =
                    model.matchSource || effectiveCtx === 0
                      ? formatLocalizedModelContextMatchSource(
                          model.matchSource,
                          model.cachedDisplayName,
                          t,
                        )
                      : t('components.providerEditor.contextConfigured');
                  const hasCustomBindingOrExplicit =
                    Boolean(model.catalogRef) ||
                    model.matchSource === 'explicit' ||
                    model.contextWindow > 0;
                  const supportsVision =
                    Boolean(model.attachment) ||
                    (model.input ?? []).some((i) => i.toLowerCase().includes('image'));
                  const isEditingContext = editingContextModelId === model.id;

                  return (
                    <div
                      key={model.id}
                      data-slot="model-candidate-row"
                      data-model-id={model.id}
                      className="px-3 py-2 tx-fast hover:bg-accent/40"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                          <SettingsCheckbox
                            checked={checked}
                            onChange={() => handleToggleModel(model)}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[12.5px] font-medium text-foreground">
                              {model.name || model.id}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                              {model.name && model.name !== model.id ? (
                                <span className="truncate font-mono">{model.id}</span>
                              ) : null}
                              <span data-slot="model-context-source" className="truncate">
                                {ctxBadge ? sourceText : t('components.providerEditor.contextMissingHint')}
                              </span>
                            </div>
                          </div>
                        </label>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          {ctxBadge ? (
                            <span
                              data-slot="model-context-badge"
                              className="rounded-md bg-emphasis/12 px-1.5 py-0.5 font-mono text-[11px] font-medium text-emphasis tabular"
                            >
                              {ctxBadge}
                            </span>
                          ) : (
                            <span
                              data-slot="model-context-unmatched-badge"
                              className="rounded-md bg-[var(--verdor-amber)]/14 px-1.5 py-0.5 text-[11px] font-medium text-[var(--verdor-amber)]"
                            >
                              {t('components.providerEditor.unmatchedContextBadge')}
                            </span>
                          )}
                          {model.reasoning ? (
                            <Badge variant="default">
                              {t('components.providerEditor.badgeReasoning')}
                            </Badge>
                          ) : null}
                          {supportsVision ? (
                            <Badge variant="secondary">
                              {t('components.providerEditor.badgeVision')}
                            </Badge>
                          ) : null}

                          <ModelCatalogMatchPopover
                            modelId={model.id}
                            providerId={draftProviderId}
                            currentCatalogRef={model.catalogRef}
                            initialCandidates={model.initialCandidates}
                            canClear={hasCustomBindingOrExplicit}
                            onSelectCandidate={(candidate) =>
                              handleSelectCatalogCandidate(model.id, candidate)
                            }
                            onRequestManualFill={() => setEditingContextModelId(model.id)}
                            onClearBinding={() => handleClearModelContext(model.id)}
                            trigger={
                              <button
                                type="button"
                                data-slot={`model-map-btn-${model.id}`}
                                className="h-6 rounded-md border border-border bg-card px-2 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                              >
                                {model.catalogRef || effectiveCtx > 0
                                  ? t('components.providerEditor.changeMapping')
                                  : t('components.providerEditor.selectMapping')}
                              </button>
                            }
                          />

                          <button
                            type="button"
                            data-slot={`model-fill-ctx-btn-${model.id}`}
                            onClick={() =>
                              setEditingContextModelId((prev) =>
                                prev === model.id ? null : model.id,
                              )
                            }
                            className="h-6 rounded-md border border-border bg-card px-2 text-[11px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                          >
                            {model.matchSource === 'explicit' || model.contextWindow > 0
                              ? t('components.providerEditor.editContextLimit')
                              : t('components.providerEditor.fillContextLimit')}
                          </button>
                        </div>
                      </div>

                      {isEditingContext ? (
                        <InlineContextWindowEditor
                          initialContextWindow={effectiveCtx}
                          saveModeHint={t('components.providerEditor.inlineContextSaveHint')}
                          confirmLabel={t('components.providerEditor.inlineContextConfirm')}
                          canClear={hasCustomBindingOrExplicit}
                          onConfirm={(tokens) => handleApplyManualContextWindow(model.id, tokens)}
                          onCancel={() => setEditingContextModelId(null)}
                          onClear={() => handleClearModelContext(model.id)}
                        />
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ) : null}

        {/* 手动添加模型 */}
        <div className="space-y-1.5 border-t border-border pt-2.5">
          <div className="text-[11.5px] font-medium text-muted-foreground">
            {t('components.providerEditor.manualAddTitle')}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={manualInputRef}
              type="text"
              data-slot="manual-model-id-input"
              value={manualModelId}
              onChange={(e) => setManualModelId(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddManualModel();
                }
              }}
              placeholder={t('components.providerEditor.manualModelIdPlaceholder')}
              className="h-8 min-w-[180px] flex-1 select-text rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-foreground placeholder:font-sans placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus:outline-none"
            />
            <input
              type="text"
              data-slot="manual-model-name-input"
              value={manualModelName}
              onChange={(e) => setManualModelName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddManualModel();
                }
              }}
              placeholder={t('components.providerEditor.manualModelNamePlaceholder')}
              className="h-8 w-36 select-text rounded-md border border-border bg-background px-2.5 text-[12px] text-foreground placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus:outline-none"
            />
            <Button
              variant="outline"
              size="sm"
              data-slot="manual-add-model-btn"
              disabled={!manualModelId.trim()}
              onClick={handleAddManualModel}
            >
              <Plus className="size-3.5" strokeWidth={1.75} />
              <span>{t('components.providerEditor.addButton')}</span>
            </Button>
          </div>
        </div>
      </div>

      {/* 测速反馈 */}
      {probeResult.status === 'ok' ? (
        <div
          role="status"
          data-slot="editor-probe-ok"
          className="flex items-center gap-2 rounded-lg border border-emphasis/30 bg-emphasis/8 px-3 py-2 text-[12px] text-emphasis"
        >
          <CheckCircle2 className="size-3.5 shrink-0" strokeWidth={1.75} />
          <span className="font-mono tabular">
            {t('components.providerEditor.probeOkWithLatency', {
              latencyMs: probeResult.latencyMs ?? 0,
            })}
          </span>
        </div>
      ) : probeResult.status === 'error' ? (
        <div
          role="alert"
          data-slot="editor-probe-error"
          className="space-y-1.5 rounded-lg border border-destructive/35 bg-destructive/8 px-3 py-2 text-[12px] text-foreground"
        >
          <div className="flex items-center gap-1.5 font-medium text-destructive">
            <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>{t('components.providerEditor.probeFailed')}</span>
          </div>
          {probeResult.message ? (
            <details className="text-[11.5px] text-muted-foreground">
              <summary className="cursor-pointer select-none hover:text-foreground">
                {t('components.providerEditor.viewDetails')}
              </summary>
              <pre className="mt-1.5 max-h-20 select-text overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-card p-2 font-mono text-[11px]">
                {presentError(probeResult.message).message}
              </pre>
            </details>
          ) : null}
        </div>
      ) : null}

      {/* 提交错误反馈 */}
      {submitError ? (
        <div
          role="alert"
          data-slot="editor-submit-error"
          className="space-y-1.5 rounded-lg border border-destructive/35 bg-destructive/8 px-3 py-2 text-[12px] text-foreground"
        >
          <div className="flex items-center gap-1.5 font-medium text-destructive">
            <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>{presentError(submitError).message}</span>
          </div>
        </div>
      ) : null}

      {/* 底部动作栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <AsyncActionButton
          variant="outline"
          size="sm"
          loading={probeResult.status === 'testing'}
          loadingText={t('components.providerEditor.testing')}
          data-slot="editor-test-connection-btn"
          onClick={handleTestConnection}
        >
          {probeResult.status === 'testing' ? (
            <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
          ) : (
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
          )}
          <span>{t('components.providerEditor.testConnection')}</span>
        </AsyncActionButton>

        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            data-slot="editor-cancel-btn"
            disabled={saving}
            onClick={handleCancel}
          >
            {t('components.providerEditor.cancel')}
          </Button>
          <AsyncActionButton
            variant="default"
            size="sm"
            loading={saving}
            loadingText={t('components.providerEditor.saving')}
            data-slot="editor-save-btn"
            onClick={handleSubmit}
          >
            {t('components.providerEditor.saveProvider')}
          </AsyncActionButton>
        </div>
      </div>
    </div>
  );
};
ProviderEditorPanel.displayName = 'ProviderEditorPanel';
