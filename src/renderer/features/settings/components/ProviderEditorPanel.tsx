/**
 * `[Renderer]` 设置页「模型服务商与密钥」内联添加 / 编辑表单面板（Write-Only）。
 *
 * @remarks
 * - **Write-Only 零泄漏**：明文密钥仅存于 React 局部受控状态，提交、取消、卸载或切换节点时立即置空 `""`，
 *   绝不写入 `localStorage` / `sessionStorage` / `preferences` 或任何全局 Store；
 * - **保存顺序（`design/0002 §3`）**：若填写了新密钥或环境变量引用，先调用 `setProviderAuth` 并立即清零输入态，
 *   再调用 `upsertModelProvider`；编辑已有服务商时若密钥留空则跳过 `setProviderAuth`，保留服务端既有凭据；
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
  type ModelDefinitionInput,
  type ModelDefinition__Output,
  type ModelProviderSummary__Output,
  type ProviderPreset__Output,
} from '@shared/types/index';
import { AsyncActionButton } from '@/components/common';
import { AiBrandIcon } from '@/components/icons';
import { Badge, Button } from '@/components/ui';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useUiStore } from '@/stores/ui.store';
import { useSettingsInnerEscape } from '../SettingsModal';
import { SettingsSegmentedControl } from './SettingRow';
import {
  PROVIDER_API_PROTOCOL_OPTIONS,
  deriveProviderIdSlug,
  extractEnvVarNameFromHint,
  formatContextWindowShort,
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

function modelOutputToInput(model: ModelDefinition__Output): ModelDefinitionInput {
  return {
    id: model.id,
    name: model.name || model.id,
    reasoning: Boolean(model.reasoning),
    input: model.input ? [...model.input] : [],
    contextWindow: model.contextWindow || '0',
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
  };
}

// ==============================
// 导出内联服务商编辑器组件
// ==============================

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
  const pushToast = useUiStore((s) => s.pushToast);
  const isEditMode = editingProvider !== null;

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
  const [selectedModels, setSelectedModels] = React.useState<ModelDefinitionInput[]>(() =>
    (editingProvider?.models ?? []).map(modelOutputToInput),
  );
  const [fetchedModels, setFetchedModels] = React.useState<ModelDefinitionInput[]>([]);
  const [modelFilter, setModelFilter] = React.useState('');
  const [fetchingModels, setFetchingModels] = React.useState(false);
  const [fetchFeedback, setFetchFeedback] = React.useState<{
    readonly tone: 'info' | 'warning' | 'error';
    readonly text: string;
  } | null>(null);
  const [manualModelId, setManualModelId] = React.useState('');
  const [manualModelName, setManualModelName] = React.useState('');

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

  // 单层 Escape 优先收起编辑器，不误关设置大卡片（design/0025）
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
    void getVerdorClient()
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
      { value: 'api_key' as const, label: '输入密钥', dataSlot: 'auth-mode-api-key' },
      { value: 'env_var' as const, label: '读取设备环境变量', dataSlot: 'auth-mode-env-var' },
    ];
    if (allowNoAuth) {
      return [...base, { value: 'none' as const, label: '无需密钥', dataSlot: 'auth-mode-none' }];
    }
    return base;
  }, [allowNoAuth]);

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

  const selectedModelIdSet = React.useMemo(
    () => new Set(selectedModels.map((m) => m.id)),
    [selectedModels],
  );

  // 合并已选模型与在线拉取模型（已选置顶，并支持关键词筛选）
  const visibleModelCandidates = React.useMemo(() => {
    const byId = new Map<string, ModelDefinitionInput>();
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

  const handleToggleModel = React.useCallback((candidate: ModelDefinitionInput) => {
    setSelectedModels((prev) => {
      if (prev.some((m) => m.id === candidate.id)) {
        return prev.filter((m) => m.id !== candidate.id);
      }
      return [...prev, candidate];
    });
  }, []);

  const handleAddManualModel = React.useCallback(() => {
    const id = manualModelId.trim();
    if (!id) return;
    const name = manualModelName.trim() || id;
    setSelectedModels((prev) => {
      if (prev.some((m) => m.id === id)) return prev;
      return [...prev, { id, name }];
    });
    setManualModelId('');
    setManualModelName('');
  }, [manualModelId, manualModelName]);

  const handleFetchModels = React.useCallback(async () => {
    if (!baseUrl.trim() && !editingProvider?.providerId) {
      setFetchFeedback({ tone: 'warning', text: '请先填写接口地址后再获取模型列表。' });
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
      const res = await getVerdorClient().fetchProviderModels({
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
          text: res.message || '该接口不支持自动获取模型列表，请手动添加模型 ID',
        });
        manualInputRef.current?.focus();
        return;
      }

      if (!res.ok) {
        setFetchFeedback({
          tone: 'error',
          text: res.message || '获取模型列表失败，请检查密钥与接口地址',
        });
        return;
      }

      const normalized = (res.models ?? []).map(modelOutputToInput);
      setFetchedModels(normalized);
      if (normalized.length === 0) {
        setFetchFeedback({
          tone: 'info',
          text: '未获取到可用模型，可直接在下方手动添加模型 ID',
        });
        manualInputRef.current?.focus();
      } else {
        setFetchFeedback({
          tone: 'info',
          text: `已获取 ${normalized.length} 个可用模型，勾选需要启用的模型后保存即可。`,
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
  }, [api, authMode, baseUrl, editingProvider?.providerId, onUnimplemented, resolveDraftEphemeralKey]);

  const handleTestConnection = React.useCallback(async () => {
    if (!baseUrl.trim() && !editingProvider?.providerId) {
      setProbeResult({ status: 'error', message: '请先填写接口地址后再测试连接' });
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
      const res = await getVerdorClient().testProviderConnection({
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
          message: res.message || '连接验证未通过，请检查密钥与地址',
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
  }, [api, authMode, baseUrl, editingProvider?.providerId, onUnimplemented, resolveDraftEphemeralKey]);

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
      await getVerdorClient().deleteProviderAuth({ providerId: editingProvider.providerId });
      if (isStale()) return;
      clearSecretState();
      setEnvVarDraft('');
      setHasSavedAuth(false);
      setSavedAuthHint('');
      pushToast('已清除该服务商保存的密钥', 'info');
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
  }, [clearSecretState, editingProvider, onAuthCleared, onUnimplemented, pushToast]);

  const handleSubmit = React.useCallback(async () => {
    const trimmedName = displayName.trim();
    const trimmedUrl = baseUrl.trim();
    if (!trimmedName) {
      setSubmitError('请填写服务商名称');
      return;
    }
    if (!trimmedUrl) {
      setSubmitError('请填写接口地址（API Base URL）');
      return;
    }

    let credentialToWrite = '';
    if (authMode === 'api_key') {
      const trimmedKey = apiKeyDraft.trim();
      if (trimmedKey) {
        credentialToWrite = trimmedKey;
      } else if (!isEditMode || !hasSavedAuth) {
        setSubmitError('请输入 API 密钥，或切换为环境变量 / 免密钥模式');
        return;
      }
    } else if (authMode === 'env_var') {
      const normalizedExpr = normalizeEnvVarExpression(envVarDraft);
      if (envVarDraft.trim() && !normalizedExpr) {
        setSubmitError('环境变量名仅支持字母、数字与下划线，且不能以数字开头');
        return;
      }
      if (normalizedExpr) {
        const unchangedExistingEnv =
          isEditMode && hasSavedAuth && existingEnvVarName && normalizedExpr === `\${${existingEnvVarName}}`;
        if (!unchangedExistingEnv) {
          credentialToWrite = normalizedExpr;
        }
      } else if (!isEditMode || !hasSavedAuth) {
        setSubmitError('请输入设备环境变量名，例如 OPENAI_API_KEY');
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
      const client = getVerdorClient();

      // BUG 0115：原子单次提交服务商定义与可选内联凭据（由 Daemon 先校验落盘配置再写凭据），
      // 彻底避免配置校验失败遗留孤儿凭据或提前清空用户密钥；兼容旧版 Daemon 时仅在配置落盘成功后再补写凭据。
      const savedProvider = await client.upsertModelProvider({
        providerId,
        displayName: trimmedName,
        presetId: selectedPresetId,
        api,
        baseUrl: trimmedUrl,
        authOptional: authMode === 'none',
        models: selectedModels,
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

      pushToast(
        isEditMode ? `已更新服务商「${trimmedName}」` : `已添加服务商「${trimmedName}」`,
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
    onSaved,
    onUnimplemented,
    pushToast,
    selectedModels,
    selectedPresetId,
  ]);

  const showInsecureHttpWarning = isInsecureRemoteHttpUrl(baseUrl);

  return (
    <div
      data-slot="provider-editor-panel"
      data-settings-inner-escape="true"
      className="space-y-4 bg-background/50 px-4 py-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AiBrandIcon
            brand={selectedPresetId || undefined}
            providerId={editingProvider?.providerId || selectedPresetId}
            fallbackName={displayName || 'AI'}
            size={18}
            framed
          />
          <span className="text-[13.5px] font-medium text-foreground">
            {isEditMode ? `编辑服务商 · ${editingProvider.displayName || editingProvider.providerId}` : '添加模型服务商'}
          </span>
        </div>
        <button
          type="button"
          aria-label="收起编辑器"
          data-slot="editor-close-icon-btn"
          onClick={handleCancel}
          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          <X className="size-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* 步骤 1：新建模式预置服务商快选 */}
      {!isEditMode ? (
        <div className="space-y-2">
          <div className="text-[12px] font-medium text-muted-foreground">选择服务商或自定义接口</div>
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
                      ? 'border-primary/60 bg-primary/10 font-medium text-foreground'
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
          <span className="text-[12px] font-medium text-foreground">名称</span>
          <input
            type="text"
            data-slot="provider-name-input"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="例如 OpenAI、公司内网网关"
            className="h-8.5 w-full select-text rounded-md border border-border bg-card px-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus:outline-none"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-[12px] font-medium text-foreground">接口协议</span>
          <select
            data-slot="provider-api-select"
            value={api}
            onChange={(e) => setApi(e.target.value)}
            className="h-8.5 w-full rounded-md border border-border bg-card px-2.5 text-[12.5px] text-foreground tx-fast focus:border-primary focus:outline-none"
          >
            {PROVIDER_API_PROTOCOL_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* 字段 3：接口地址 */}
      <div className="space-y-1.5">
        <label className="flex flex-col gap-1.5">
          <span className="text-[12px] font-medium text-foreground">接口地址（API Base URL）</span>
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
            <span>该接口未使用加密连接，密钥在网络传输中存在泄露风险</span>
          </div>
        ) : null}
      </div>

      {/* 字段 4：认证方式（Write-Only） */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12px] font-medium text-foreground">认证方式</span>
          <SettingsSegmentedControl
            value={authMode}
            options={authModeOptions}
            onChange={(next) => {
              setAuthMode(next);
              setShowSecret(false);
            }}
            ariaLabel="认证方式"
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
                        ? `已保存（${savedAuthHint}），留空保持不变`
                        : '已保存，留空保持不变'
                      : '请输入 API 密钥'
                  }
                  className="h-8.5 w-full select-text rounded-md border border-border bg-card pr-9 pl-2.5 font-mono text-[12px] text-foreground placeholder:font-sans placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus:outline-none"
                />
                <button
                  type="button"
                  aria-label={showSecret ? '隐藏密钥' : '显示密钥'}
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
                  loadingText="清除中…"
                  data-slot="clear-provider-auth-btn"
                  onClick={handleClearSavedAuth}
                >
                  <Trash2 className="size-3.5" strokeWidth={1.75} />
                  <span>清除已存密钥</span>
                </AsyncActionButton>
              ) : null}
            </div>
            <div className="text-[11.5px] text-muted-foreground">
              密钥将加密发送并安全保存在当前设备服务中，提交后自动清空输入框。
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
                    ? `例如 ${activePreset.suggestedEnvVar}`
                    : '例如 OPENAI_API_KEY'
                }
                className="h-8.5 flex-1 select-text rounded-md border border-border bg-card px-2.5 font-mono text-[12px] text-foreground placeholder:font-sans placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus:outline-none"
              />
              {isEditMode && hasSavedAuth ? (
                <AsyncActionButton
                  variant="outline"
                  size="sm"
                  loading={clearingAuth}
                  loadingText="清除中…"
                  data-slot="clear-provider-auth-btn"
                  onClick={handleClearSavedAuth}
                >
                  <span>清除已存密钥</span>
                </AsyncActionButton>
              ) : null}
            </div>
            <div className="text-[11.5px] text-muted-foreground">
              将从当前运行设备的环境变量中读取，客户端不保存密钥明文。
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-border bg-card px-3 py-2 text-[12px] text-muted-foreground">
            本机服务无需密钥，将直接访问指定接口地址。
          </div>
        )}
      </div>

      {/* 字段 5：可用模型（在线获取 + 搜索勾选 + 手动添加） */}
      <div className="space-y-2.5 rounded-lg border border-border bg-card p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[12.5px] font-medium text-foreground">可用模型</span>
            <Badge variant="secondary" data-slot="editor-selected-model-count">
              已选 {selectedModels.length} 个
            </Badge>
          </div>
          <AsyncActionButton
            variant="outline"
            size="sm"
            loading={fetchingModels}
            loadingText="获取中…"
            data-slot="fetch-models-btn"
            onClick={handleFetchModels}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
            <span>获取模型列表</span>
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
                placeholder="筛选模型…"
                className="h-8 w-full select-text rounded-md border border-border bg-background pr-2.5 pl-8 text-[12px] text-foreground placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus:outline-none"
              />
            </div>

            <div
              data-slot="model-candidates-list"
              className="max-h-48 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-background/60"
            >
              {visibleModelCandidates.length === 0 ? (
                <div className="px-3 py-4 text-center text-[12px] text-muted-foreground">
                  未匹配到相关模型
                </div>
              ) : (
                visibleModelCandidates.map((model) => {
                  const checked = selectedModelIdSet.has(model.id);
                  const ctxBadge = formatContextWindowShort(model.contextWindow);
                  const supportsVision =
                    Boolean(model.attachment) ||
                    (model.input ?? []).some((i) => i.toLowerCase().includes('image'));
                  return (
                    <label
                      key={model.id}
                      data-slot="model-candidate-row"
                      data-model-id={model.id}
                      className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 tx-fast hover:bg-accent/50"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleModel(model)}
                          className="size-3.5 shrink-0 accent-primary"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[12.5px] font-medium text-foreground">
                            {model.name || model.id}
                          </div>
                          {model.name && model.name !== model.id ? (
                            <div className="truncate font-mono text-[11px] text-muted-foreground">
                              {model.id}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {ctxBadge ? <Badge variant="muted">{ctxBadge}</Badge> : null}
                        {model.reasoning ? <Badge variant="default">推理</Badge> : null}
                        {supportsVision ? <Badge variant="secondary">视觉</Badge> : null}
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        ) : null}

        {/* 手动添加模型 */}
        <div className="space-y-1.5 border-t border-border pt-2.5">
          <div className="text-[11.5px] font-medium text-muted-foreground">手动添加模型</div>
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
              placeholder="输入模型 ID（如 gpt-4o-mini）"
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
              placeholder="可选显示名"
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
              <span>添加</span>
            </Button>
          </div>
        </div>
      </div>

      {/* 测速反馈 */}
      {probeResult.status === 'ok' ? (
        <div
          role="status"
          data-slot="editor-probe-ok"
          className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/8 px-3 py-2 text-[12px] text-primary"
        >
          <CheckCircle2 className="size-3.5 shrink-0" strokeWidth={1.75} />
          <span className="font-mono tabular">连通正常 · {probeResult.latencyMs ?? 0}ms</span>
        </div>
      ) : probeResult.status === 'error' ? (
        <div
          role="alert"
          data-slot="editor-probe-error"
          className="space-y-1.5 rounded-lg border border-destructive/35 bg-destructive/8 px-3 py-2 text-[12px] text-foreground"
        >
          <div className="flex items-center gap-1.5 font-medium text-destructive">
            <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>连接失败</span>
          </div>
          {probeResult.message ? (
            <details className="text-[11.5px] text-muted-foreground">
              <summary className="cursor-pointer select-none hover:text-foreground">查看详情</summary>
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
          loadingText="测试中…"
          data-slot="editor-test-connection-btn"
          onClick={handleTestConnection}
        >
          {probeResult.status === 'testing' ? (
            <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
          ) : (
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
          )}
          <span>测试连接</span>
        </AsyncActionButton>

        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            data-slot="editor-cancel-btn"
            disabled={saving}
            onClick={handleCancel}
          >
            取消
          </Button>
          <AsyncActionButton
            variant="default"
            size="sm"
            loading={saving}
            loadingText="保存中…"
            data-slot="editor-save-btn"
            onClick={handleSubmit}
          >
            保存服务商
          </AsyncActionButton>
        </div>
      </div>
    </div>
  );
};
ProviderEditorPanel.displayName = 'ProviderEditorPanel';
