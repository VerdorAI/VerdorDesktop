/**
 * `[Renderer]` 对话与欢迎态复用的双栏极简模型与思考深度配置 Popover 组件。
 *
 * @remarks
 * 对应设计与故障复盘见 `design/0019`、`design/0026`、`design/0030`、`spec/0008` 与 `incidents/0008`。
 * - 左侧 `50px` 竖向智能体图标轨（选中态左缘 `2.5px` 主色竖条 + 柔底高亮，底部固定设置齿轮）；
 * - 右侧固定高度三段主区：抬头（渠道名 · 套餐 | 账号切换）+ 精炼单行模型列表（超过 5 项经「更多模型 N >」弹出侧边二级菜单）
 *   + 底部常驻展开的全宽思考深度分段按钮组与极速/自定义行 + 底部无框即时搜索与 `[↑↓] [↵]` 键帽提示条；
 * - 严格遵守 `spec/0007`、`spec/0008` 与 `incidents/0008`（单向局部 Patch + 切会话双向防脏写守卫）。
 */

import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  KeyRound,
  Lightbulb,
  Loader2,
  Settings,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import {
  accountScopeKey,
  normalizeAccountId,
  type HarnessAccountSummary__Output,
} from '@shared/types/index';
import { ModelBrandIcon } from '@/components/icons/index';
import { PopoverActionRow } from '@/components/ui/headless-popover';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { useUsageStore } from '@/stores/usage.store';
import { ProviderBrandBadge } from './ProviderSelectorPopover';
import {
  filterVisibleProviders,
  formatContextBadgeText,
  formatEffortTriggerLabel,
  formatModelTriggerSummary,
  partitionProvidersByReadiness,
  protoConfigOptionsToSessionConfigOptions,
  resolveEffectiveEffortOption,
  splitCompositeModelValue,
  type NamedProviderEntry,
  type PartialSessionConfigPatch,
  type SessionConfigChoice,
  type SessionConfigOption,
} from './providerCatalog';
import { useAsyncOptionSwitch } from './useAsyncOptionSwitch';

// ==============================
// 导出双栏模型配置面板属性契约
// ==============================

/**
 * 在对话态模型选择器中点选其他渠道具体模型触发跨渠道接续时回传的目标描述符（`design/0050`）。
 */
export interface ContinuationTargetSelection {
  /** 目标具名智能体条目。 */
  readonly provider: NamedProviderEntry;
  /** 可选目标账号 ID（`design/0068`，用于同引擎跨账号接续或指定目标渠道账号）。 */
  readonly accountId?: string;
  /** 可选目标账号展示别名。 */
  readonly accountLabel?: string;
  /** 模型配置项原始选项值（可能为 `provider::modelId` 复合格式）。 */
  readonly modelValue: string;
  /** 面向界面的目标模型展示名。 */
  readonly modelLabel: string;
  /** 可选底层模型服务商标识。 */
  readonly modelProvider?: string;
  /** 规范化后的目标模型 ID。 */
  readonly modelId: string;
}

/**
 * {@link ModelConfigPopover} 组件的输入属性。
 */
export interface ModelConfigPopoverProps {
  /** 当前所处模式：欢迎态向下附着、对话态向上附着。 */
  mode: 'welcome' | 'chat';
  /** 当前会话 ID（欢迎态为 `null`；用于 `incidents/0008` 切会话脏回包守卫）。 */
  sessionId?: string | null;
  /** 可选目标设备节点 ID（多设备下严格按 `client.forNode(targetNodeId)` 预热与读取智能体账号）。 */
  targetNodeId?: string | null;
  /** 当前活跃具名 Provider 元信息。 */
  provider: NamedProviderEntry;
  /** 合并进同一选项框内的候选 Provider 列表；传入后以左右双栏呈现。 */
  providers?: readonly NamedProviderEntry[];
  /** Provider 是否处于只读态（对话态默认只读）。 */
  readOnlyProvider?: boolean;
  /** 欢迎态切换选中某个可用或待授权 Provider 时触发。 */
  onSelectProvider?: (provider: NamedProviderEntry) => void;
  /** 当前引擎选中的账号 ID（`design/0068`，欢迎态为草稿选择，对话态为当前会话绑定账号）。 */
  selectedAccountId?: string;
  /** 欢迎态切换多账号引擎的当前选中账号时触发。 */
  onSelectAccount?: (providerId: string, accountId: string) => void;
  /** 是否允许在对话态预览其他智能体时点选具体模型发起跨渠道对话接续（`design/0050`）。 */
  continuationEnabled?: boolean;
  /** 对话态点选目标渠道具体模型时触发（不修改当前会话配置与偏好，仅进入确认面板）。 */
  onSelectContinuationTarget?: (target: ContinuationTargetSelection) => void;
  /** 当前已选但尚未确认提交的待切换目标（用于保持「当前」与「待切换」清晰标识）。 */
  pendingContinuationTarget?: {
    readonly providerId: string;
    readonly accountId?: string;
    readonly modelValue?: string;
    readonly modelId?: string;
  } | null;
  /** 重新点选当前已选模型时清除待切换目标回调。 */
  onCancelPendingContinuation?: () => void;
  /** 对话态点击「换用其他智能体新建对话 →」时触发。 */
  onForkToWelcome?: () => void;
  /** 点击未就绪 Provider 或左下角「设置」入口时触发。 */
  onOpenSettings?: () => void;
  /** 当前生效配置项集合（空数组时展示就绪引导态）。 */
  configOptions: readonly SessionConfigOption[];
  /** 可选外部模型名兜底（如会话摘要已记录 `modelId` 但配置选项尚未加载）。 */
  fallbackModelLabel?: string;
  /**
   * 局部单项变更回调：严格只提交用户点击的那 1 项配置补丁（遵循 `incidents/0008`）。
   */
  onChangeOption?: (patch: PartialSessionConfigPatch) => Promise<void> | void;
  /** 受控初始展开状态（单测与布局验收用）。 */
  defaultOpen?: boolean;
  /** 后台是否正在异步切换/重启引擎以应用模型或思考深度切换（静默微加载态，零 Toast）。 */
  modelSwitching?: boolean;
  /** 后台是否正在异步切换/重启引擎以应用模型思考深度（静默微加载态，零 Toast）。 */
  effortSwitching?: boolean;
  /** 当前所选智能体是否正在后台预热探测模型列表与思考深度（欢迎态）。 */
  warmingUp?: boolean;
  /** 是否禁用交互。 */
  disabled?: boolean;
  /** 追加至触发胶囊的类名。 */
  className?: string;
}

// ==============================
// 私有常量、能力微标与模型折叠辅助
// ==============================

const DEFAULT_COLLAPSED_MODEL_LIMIT = 4;
const COLLAPSE_MODEL_THRESHOLD = 5;

const CAPABILITY_BADGES: ReadonlyArray<{
  readonly key: keyof NamedProviderEntry['capabilities'];
  readonly labelKey: string;
}> = [
  { key: 'supportsPlan', labelKey: 'provider.capPlan' },
  { key: 'supportsElicitation', labelKey: 'provider.capElicitation' },
  { key: 'supportsMultimodalImage', labelKey: 'provider.capMultimodalImage' },
  { key: 'supportsSteer', labelKey: 'provider.capSteer' },
  { key: 'supportsFollowUp', labelKey: 'provider.capFollowUp' },
  { key: 'supportsCheckpointUndo', labelKey: 'provider.capCheckpointUndo' },
];

type ModelCapKey = 'reasoning' | 'vision' | 'attachment';

const MODEL_CAP_LABEL_KEYS: Record<ModelCapKey, string> = {
  reasoning: 'modelConfig.capReasoning',
  vision: 'modelConfig.capVision',
  attachment: 'modelConfig.capAttachment',
};

const MODEL_CAP_ORDER: readonly ModelCapKey[] = ['reasoning', 'vision', 'attachment'];

function readModelCaps(choice: SessionConfigChoice): Record<ModelCapKey, boolean> {
  return {
    reasoning: Boolean(choice.reasoning),
    vision: Boolean(
      choice.inputModalities?.some((modality) => modality.toLowerCase() === 'image'),
    ),
    attachment: Boolean(choice.attachment),
  };
}

function splitModelChoiceMeta(meta?: string): { contextBadge: string | null; subtitle: string } {
  const raw = (meta ?? '').trim();
  if (!raw) {
    return { contextBadge: null, subtitle: '' };
  }
  const match = raw.match(/^\s*(\d+(?:\.\d+)?\s*[KM])\s*(?:上下文|context)?\s*(?:[·|—-]\s*)?(.*)$/i);
  if (!match) {
    return { contextBadge: null, subtitle: raw };
  }
  const contextBadge = match[1].replace(/\s+/g, '').toUpperCase();
  const subtitle = (match[2] ?? '').trim();
  return { contextBadge, subtitle };
}

function resolveModelContextLabel(choice: SessionConfigChoice): string | null {
  if (choice.contextWindow && choice.contextWindow > 0) {
    return formatContextBadgeText(choice.contextWindow) || null;
  }
  return splitModelChoiceMeta(choice.meta).contextBadge;
}

function buildModelRowTooltip(
  t: (key: string, options?: Record<string, unknown>) => string,
  choice: SessionConfigChoice,
  contextLabel: string | null,
): string {
  const caps = readModelCaps(choice);
  const parts: string[] = [choice.label];
  if (contextLabel) parts.push(t('modelConfig.contextSuffix', { context: contextLabel }));
  const activeCaps = MODEL_CAP_ORDER.filter((key) => caps[key]).map((key) =>
    t(MODEL_CAP_LABEL_KEYS[key]),
  );
  if (activeCaps.length > 0) parts.push(activeCaps.join(' · '));
  return parts.join(' · ');
}

function renderHighlightedLabel(label: string, query: string): React.ReactNode {
  const keyword = query.trim();
  if (!keyword) return label;
  const index = label.toLowerCase().indexOf(keyword.toLowerCase());
  if (index < 0) return label;
  return (
    <>
      {label.slice(0, index)}
      <span className="text-emphasis">{label.slice(index, index + keyword.length)}</span>
      {label.slice(index + keyword.length)}
    </>
  );
}

function formatEffortDisplay(choice: SessionConfigChoice): string {
  return formatEffortTriggerLabel(choice.value, choice.label) || choice.label;
}

// ==============================
// 导出双栏极简模型配置面板组件
// ==============================

/**
 * `[Renderer]` 左窄图标轨 + 右清爽三段主区的智能体与模型配置弹出面板（`@base-ui/react/popover`）。
 */
export const ModelConfigPopover: React.FC<ModelConfigPopoverProps> = ({
  mode,
  sessionId = null,
  targetNodeId = null,
  provider,
  providers,
  readOnlyProvider,
  onSelectProvider,
  selectedAccountId,
  onSelectAccount,
  continuationEnabled = false,
  onSelectContinuationTarget,
  pendingContinuationTarget = null,
  onCancelPendingContinuation,
  onForkToWelcome,
  onOpenSettings,
  configOptions: allConfigOptions,
  fallbackModelLabel,
  onChangeOption,
  defaultOpen = false,
  modelSwitching = false,
  effortSwitching = false,
  warmingUp = false,
  disabled = false,
  className,
}) => {
  const { t, locale } = useAppTranslation('composer');
  const [open, setOpen] = React.useState(defaultOpen);
  const [previewProviderId, setPreviewProviderId] = React.useState<string | null>(null);
  const [previewAccountByProvider, setPreviewAccountByProvider] = React.useState<
    Record<string, string>
  >({});
  const [activePane, setActivePane] = React.useState<'providers' | 'models'>('models');
  const [moreMenuOpen, setMoreMenuOpen] = React.useState(false);
  const [accountStripOpen, setAccountStripOpen] = React.useState(false);

  const connectionHarnesses = useConnectionStore((s) => {
    const clean = (targetNodeId ?? '').trim();
    if (clean && s.devicesById[clean]) {
      return s.devicesById[clean].harnesses;
    }
    return s.connection.harnesses;
  });
  const snapshotsByProvider = useUsageStore((s) => s.snapshotsByProvider);

  const configOptions = React.useMemo(
    () =>
      allConfigOptions.filter(
        (option) =>
          !/^merge[_-]?(steering|follow[_-]?up)$/i.test(option.id) &&
          !(
            provider.harnessKind === 'HARNESS_KIND_PI' &&
            /^(steering_mode|follow_up_mode|auto_compaction)$/i.test(option.id)
          ),
      ),
    [allConfigOptions, provider.harnessKind],
  );

  const [busyOptionId, setBusyOptionId] = React.useState<string | null>(null);
  const [errorText, setErrorText] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState('');
  const [activeChoiceValue, setActiveChoiceValue] = React.useState<string | null>(null);
  const [rowsFade, setRowsFade] = React.useState(false);

  const visibleProviders = React.useMemo(
    () => (providers ? filterVisibleProviders(providers) : []),
    [providers],
  );
  const partitioned = React.useMemo(
    () => partitionProvidersByReadiness(visibleProviders),
    [visibleProviders],
  );
  const selectableProviders = React.useMemo(
    () => [...partitioned.ready, ...partitioned.authRequired],
    [partitioned.authRequired, partitioned.ready],
  );

  // 将 Bamboo 内置核心置于左轨最顶段并用细横线分隔外部智能体，视觉节奏清爽分明
  const { primaryRailProviders, secondaryRailProviders } = React.useMemo(() => {
    const bamboo = selectableProviders.filter((p) => p.harnessKind === 'HARNESS_KIND_BAMBOO');
    const others = selectableProviders.filter((p) => p.harnessKind !== 'HARNESS_KIND_BAMBOO');
    if (bamboo.length > 0 && others.length > 0) {
      return { primaryRailProviders: bamboo, secondaryRailProviders: others };
    }
    return { primaryRailProviders: selectableProviders, secondaryRailProviders: [] as NamedProviderEntry[] };
  }, [selectableProviders]);

  const hasProviderRail = visibleProviders.length > 0;
  const isProviderReadOnly = readOnlyProvider ?? mode === 'chat';
  const needsAuth = provider.authStatus === 'auth_required';

  // 对话只读态下允许点击左侧其他智能体预览能力、发起跨渠道接续或新开对话，默认聚焦当前锁定智能体
  const inspectedProvider = React.useMemo(() => {
    if (!isProviderReadOnly || !previewProviderId) return provider;
    return visibleProviders.find((p) => p.providerId === previewProviderId) ?? provider;
  }, [isProviderReadOnly, previewProviderId, provider, visibleProviders]);
  const isPreviewingOtherInChat =
    isProviderReadOnly && inspectedProvider.providerId !== provider.providerId;

  // incidents/0008 双向守卫：会话标识 + 单调请求代次
  const sessionKey = `${sessionId ?? '__draft__'}::${provider.providerId}`;
  const activeSessionKeyRef = React.useRef(sessionKey);
  const requestGenRef = React.useRef(0);
  const mountedRef = React.useRef(true);
  const modelSwitch = useAsyncOptionSwitch({
    sessionKey,
    fallbackErrorMessage: t('modelConfig.updateFailed'),
  });
  const effortSwitch = useAsyncOptionSwitch({
    sessionKey,
    fallbackErrorMessage: t('modelConfig.updateFailed'),
  });

  if (activeSessionKeyRef.current !== sessionKey) {
    activeSessionKeyRef.current = sessionKey;
    requestGenRef.current += 1;
  }

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 切换会话或 Provider 时推进请求代次并清空残留忙态与错误提示。
  React.useEffect(() => {
    activeSessionKeyRef.current = sessionKey;
    requestGenRef.current += 1;
    setBusyOptionId(null);
    setErrorText(null);
    setPreviewProviderId(null);
    setMoreMenuOpen(false);
    setAccountStripOpen(false);
  }, [sessionKey]);

  // 弹层开启期间广播遮挡态保护原生 WebContentsView。
  React.useEffect(() => {
    if (!open) return;
    useUiStore.getState().setPopoverOpen(true);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [open]);

  // 预览不写入会话或草稿。按 (nodeId, providerId, authStatus, catalogRev) 独立缓存目录。
  const connected = useConnectionStore((s) => {
    const clean = (targetNodeId ?? '').trim();
    if (clean && s.devicesById[clean]) {
      return s.devicesById[clean].status === 'connected';
    }
    return s.connection.status === 'connected';
  });
  const activeNodeKey = useConnectionStore(
    (s) => (targetNodeId ?? '').trim() || s.activeNodeId || s.connection.endpointAddress || 'default',
  );
  const { providerId, harnessKind, authStatus } = inspectedProvider;
  const catalog = isPreviewingOtherInChat ? inspectedProvider.configOptions : configOptions;
  const catalogModel = catalog.find((o) => o.category === 'model');
  const catalogRev = `${inspectedProvider.version ?? ''}::${inspectedProvider.authState ?? ''}::${inspectedProvider.configOptions.length}`;
  const [previewRetryByKey, setPreviewRetryByKey] = React.useState<Record<string, number>>({});
  const basePreviewCacheKey = `${activeNodeKey}::${providerId}::${authStatus}::${catalogRev}`;
  const previewRetrySeq = previewRetryByKey[basePreviewCacheKey] ?? 0;
  const previewCacheKey = `${basePreviewCacheKey}::r${previewRetrySeq}`;
  const fetchPreview =
    open &&
    isPreviewingOtherInChat &&
    connected &&
    authStatus === 'ready' &&
    !catalogModel?.choices?.length;
  const [previewCacheByKey, setPreviewCacheByKey] = React.useState<
    Record<
      string,
      {
        readonly status: 'loading' | 'ready' | 'auth_required' | 'error';
        readonly model?: SessionConfigOption;
      }
    >
  >({});
  const previewInflightKeysRef = React.useRef<Set<string>>(new Set());
  const cachedPreview = previewCacheByKey[previewCacheKey];

  React.useEffect(() => {
    if (!fetchPreview) return;
    if (cachedPreview && cachedPreview.status !== 'loading') return;
    if (previewInflightKeysRef.current.has(previewCacheKey)) return;

    const reqCacheKey = previewCacheKey;
    const reqProviderId = providerId;
    const reqHarnessKind = harnessKind;
    const forceRefresh = previewRetrySeq > 0;
    previewInflightKeysRef.current.add(reqCacheKey);
    setPreviewCacheByKey((prev) =>
      prev[reqCacheKey]?.status === 'loading'
        ? prev
        : { ...prev, [reqCacheKey]: { status: 'loading' } },
    );

    void (async () => {
      try {
        const baseClient = getVerdorClient();
        const cleanNode = (targetNodeId ?? '').trim();
        const client =
          cleanNode && typeof baseClient.forNode === 'function'
            ? baseClient.forNode(cleanNode)
            : baseClient;
        const result =
          typeof reqHarnessKind === 'string'
            ? await client.warmupHarness?.({
                providerId: reqProviderId,
                harnessKind: reqHarnessKind,
                forceRefresh,
              })
            : undefined;
        if (!mountedRef.current) return;
        if (!result) {
          setPreviewCacheByKey((prev) => ({
            ...prev,
            [reqCacheKey]: { status: 'error' },
          }));
          return;
        }
        if (result.authRequired) {
          setPreviewCacheByKey((prev) => ({
            ...prev,
            [reqCacheKey]: { status: 'auth_required' },
          }));
          return;
        }
        const model = protoConfigOptionsToSessionConfigOptions(result.configOptions ?? []).find(
          (o) => o.category === 'model',
        );
        setPreviewCacheByKey((prev) => ({
          ...prev,
          [reqCacheKey]: model?.choices?.length
            ? { status: 'ready', model }
            : { status: 'error' },
        }));
      } catch {
        if (!mountedRef.current) return;
        setPreviewCacheByKey((prev) => ({
          ...prev,
          [reqCacheKey]: { status: 'error' },
        }));
      } finally {
        previewInflightKeysRef.current.delete(reqCacheKey);
      }
    })();
  }, [cachedPreview, fetchPreview, harnessKind, previewCacheKey, previewRetrySeq, providerId]);

  const handleRetryPreviewCatalog = React.useCallback(() => {
    setPreviewRetryByKey((prev) => ({
      ...prev,
      [basePreviewCacheKey]: (prev[basePreviewCacheKey] ?? 0) + 1,
    }));
  }, [basePreviewCacheKey]);

  const previewNeedsAuth =
    authStatus === 'auth_required' || cachedPreview?.status === 'auth_required';
  const previewLoading =
    fetchPreview && (!cachedPreview || cachedPreview.status === 'loading');
  const previewFailed =
    isPreviewingOtherInChat &&
    !previewNeedsAuth &&
    !catalogModel?.choices?.length &&
    cachedPreview?.status === 'error';
  const modelOpt =
    isPreviewingOtherInChat && previewNeedsAuth
      ? null
      : cachedPreview?.status === 'ready' && cachedPreview.model
        ? cachedPreview.model
        : catalogModel;

  const targetSupportsContinuation =
    (inspectedProvider.capabilities as { readonly supportsCrossProviderContinuation?: boolean })
      .supportsCrossProviderContinuation !== false;
  const canSelectContinuationTarget =
    isPreviewingOtherInChat &&
    continuationEnabled &&
    Boolean(onSelectContinuationTarget) &&
    targetSupportsContinuation &&
    inspectedProvider.available &&
    !previewNeedsAuth;

  React.useEffect(() => {
    setQuery('');
    setActiveChoiceValue(null);
    setMoreMenuOpen(false);
    setAccountStripOpen(false);
  }, [providerId]);

  const modelPatchedOptions = React.useMemo(() => {
    if (
      !modelOpt ||
      isPreviewingOtherInChat ||
      !modelSwitch.pendingValue ||
      modelSwitch.pendingValue === modelOpt.currentValue
    ) {
      return configOptions;
    }
    return configOptions.map((opt) =>
      opt.id === modelOpt.id && opt.category === modelOpt.category
        ? { ...opt, currentValue: modelSwitch.pendingValue! }
        : opt,
    );
  }, [configOptions, isPreviewingOtherInChat, modelOpt, modelSwitch.pendingValue]);

  const effortOpt = React.useMemo(
    () => resolveEffectiveEffortOption(modelPatchedOptions),
    [modelPatchedOptions],
  );
  const effectiveModelValue = modelSwitch.pendingValue ?? modelOpt?.currentValue;
  const effectiveEffortValue = effortSwitch.pendingValue ?? effortOpt?.currentValue;
  const showEffortSpinner = effortSwitch.switching || effortSwitching;
  const showModelSwitchSpinner =
    modelSwitch.switching || effortSwitch.switching || modelSwitching || effortSwitching;
  const speedOpt = React.useMemo(
    () => configOptions.find((o) => o.category === 'speed') ?? null,
    [configOptions],
  );
  const boolOpts = React.useMemo(
    () => configOptions.filter((o) => o.kind === 'boolean'),
    [configOptions],
  );
  const customSelectOpts = React.useMemo(
    () =>
      configOptions.filter(
        (o) =>
          o.category === '_custom' &&
          o.kind === 'select' &&
          (o.choices?.length ?? 0) > 0,
      ),
    [configOptions],
  );

  const displayConfigOptions = React.useMemo(() => {
    const hasPendingModel = Boolean(
      modelOpt &&
        !isPreviewingOtherInChat &&
        modelSwitch.pendingValue &&
        modelSwitch.pendingValue !== modelOpt.currentValue,
    );
    const hasPendingEffort = Boolean(
      effortOpt &&
        effortSwitch.pendingValue &&
        effortSwitch.pendingValue !== effortOpt.currentValue,
    );
    if (!hasPendingModel && !hasPendingEffort) {
      return configOptions;
    }
    return configOptions.map((opt) => {
      if (hasPendingModel && modelOpt && opt.id === modelOpt.id && opt.category === modelOpt.category) {
        return { ...opt, currentValue: modelSwitch.pendingValue! };
      }
      if (hasPendingEffort && effortOpt && opt.id === effortOpt.id && opt.category === effortOpt.category) {
        return { ...opt, currentValue: effortSwitch.pendingValue! };
      }
      return opt;
    });
  }, [
    configOptions,
    effortOpt,
    effortSwitch.pendingValue,
    isPreviewingOtherInChat,
    modelOpt,
    modelSwitch.pendingValue,
  ]);

  const triggerSummary = React.useMemo(
    () => formatModelTriggerSummary(displayConfigOptions, fallbackModelLabel),
    [displayConfigOptions, fallbackModelLabel, locale],
  );

  const modelChoices = React.useMemo(() => modelOpt?.choices ?? [], [modelOpt]);

  const filteredChoices = React.useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return modelChoices;
    return modelChoices.filter((choice) => {
      const haystack = `${choice.label} ${choice.value} ${choice.meta ?? ''} ${choice.providerId ?? ''}`.toLowerCase();
      return haystack.includes(keyword);
    });
  }, [modelChoices, query]);

  // 未输入搜索词且模型数量 > 5 时，主列表固定展示主力前 4 项（确保当前选中项与待切换项可见），其余放入「更多模型 N >」二级菜单
  const hasCollapsedMore =
    !query.trim() && filteredChoices.length > COLLAPSE_MODEL_THRESHOLD;

  const visibleChoices = React.useMemo(() => {
    if (!hasCollapsedMore) return filteredChoices;
    const pinned = filteredChoices.slice(0, DEFAULT_COLLAPSED_MODEL_LIMIT);
    const ensureVisible = (predicate: (c: SessionConfigChoice) => boolean) => {
      const match = filteredChoices.find(predicate);
      if (match && !pinned.some((item) => item.value === match.value)) {
        pinned[pinned.length - 1] = match;
      }
    };
    if (!isPreviewingOtherInChat && effectiveModelValue) {
      ensureVisible((c) => c.value === effectiveModelValue);
    }
    if (
      isPreviewingOtherInChat &&
      pendingContinuationTarget?.providerId === inspectedProvider.providerId
    ) {
      ensureVisible(
        (c) =>
          c.value === pendingContinuationTarget.modelValue ||
          c.value === pendingContinuationTarget.modelId,
      );
    }
    return pinned;
  }, [
    filteredChoices,
    hasCollapsedMore,
    inspectedProvider.providerId,
    isPreviewingOtherInChat,
    modelOpt?.currentValue,
    pendingContinuationTarget?.modelId,
    pendingContinuationTarget?.modelValue,
    pendingContinuationTarget?.providerId,
  ]);

  const overflowChoices = React.useMemo(() => {
    if (!hasCollapsedMore) return [] as SessionConfigChoice[];
    const pinnedValues = new Set(visibleChoices.map((choice) => choice.value));
    return filteredChoices.filter((choice) => !pinnedValues.has(choice.value));
  }, [filteredChoices, hasCollapsedMore, visibleChoices]);

  const hiddenModelCount = overflowChoices.length;

  React.useEffect(() => {
    if (hiddenModelCount === 0 && moreMenuOpen) {
      setMoreMenuOpen(false);
    }
  }, [hiddenModelCount, moreMenuOpen]);

  // 仅当存在 >= 2 个不同底层服务商（如 Bamboo 多服务商或 Pi 多源）时才展示简洁分组标题，单一渠道保持零噪音平铺
  const buildChoiceGroups = React.useCallback((choices: readonly SessionConfigChoice[]) => {
    const map = new Map<string, SessionConfigChoice[]>();
    for (const choice of choices) {
      const key = choice.providerId ?? '';
      const bucket = map.get(key);
      if (bucket) bucket.push(choice);
      else map.set(key, [choice]);
    }
    const showGroupHeaders = map.size >= 2;
    return [...map.entries()].map(([key, items]) => ({
      key,
      label: showGroupHeaders ? key || null : null,
      items,
    }));
  }, []);

  const groupedChoices = React.useMemo(
    () => buildChoiceGroups(visibleChoices),
    [buildChoiceGroups, visibleChoices],
  );

  const overflowGroupedChoices = React.useMemo(
    () => buildChoiceGroups(overflowChoices),
    [buildChoiceGroups, overflowChoices],
  );

  const activeChoice = React.useMemo(() => {
    const preferred = activeChoiceValue ?? modelOpt?.currentValue ?? null;
    return visibleChoices.find((choice) => choice.value === preferred) ?? visibleChoices[0] ?? null;
  }, [activeChoiceValue, modelOpt?.currentValue, visibleChoices]);

  // 行间滑板：一块柔底高亮板在模型行间平滑滑动（二级菜单同样共享丝绒滑板）
  const rowsRef = React.useRef<HTMLDivElement>(null);
  const plateRef = React.useRef<HTMLDivElement>(null);
  const rowRefs = React.useRef(new Map<string, HTMLButtonElement>());
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const submenuHoverPlate = useHoverPlate();

  const syncPlate = React.useCallback(() => {
    const plate = plateRef.current;
    if (!plate) return;
    if (moreMenuOpen) {
      plate.style.opacity = '0';
      return;
    }
    const row = activeChoice ? rowRefs.current.get(activeChoice.value) : undefined;
    if (!row) {
      plate.style.opacity = '0';
      return;
    }
    plate.style.opacity = '1';
    plate.style.height = `${row.offsetHeight}px`;
    plate.style.transform = `translateY(${row.offsetTop}px)`;
  }, [activeChoice, moreMenuOpen]);

  const syncRowsFade = React.useCallback(() => {
    const rows = rowsRef.current;
    if (!rows) return;
    setRowsFade(rows.scrollHeight - rows.scrollTop - rows.clientHeight > 2);
  }, []);

  React.useEffect(() => {
    syncPlate();
    syncRowsFade();
  }, [groupedChoices, syncPlate, syncRowsFade]);

  const commitPartialPatch = React.useCallback(
    async (option: SessionConfigOption, nextValue: string | boolean) => {
      if (disabled || isPreviewingOtherInChat || !onChangeOption) return;
      if (mode === 'chat' && option.kind === 'select' && option.currentValue === nextValue) {
        return;
      }

      const targetSessionKey = activeSessionKeyRef.current;
      const gen = ++requestGenRef.current;
      setBusyOptionId(option.id);
      setErrorText(null);
      modelSwitch.clearError();
      effortSwitch.clearError();

      const modelParts =
        option.category === 'model' && typeof nextValue === 'string'
          ? splitCompositeModelValue(nextValue)
          : {};
      const matchedChoice =
        option.category === 'model' && typeof nextValue === 'string'
          ? option.choices?.find((c) => c.value === nextValue)
          : undefined;

      const patch: PartialSessionConfigPatch = {
        providerId: provider.providerId,
        optionId: option.id,
        category: option.category,
        value: nextValue,
        ...(matchedChoice?.providerId || modelParts.modelProvider
          ? { modelProvider: matchedChoice?.providerId || modelParts.modelProvider }
          : {}),
      };

      try {
        await onChangeOption(patch);
      } catch (err) {
        if (
          !mountedRef.current ||
          activeSessionKeyRef.current !== targetSessionKey ||
          requestGenRef.current !== gen
        ) {
          return;
        }
        setErrorText(err instanceof Error ? err.message : t('modelConfig.updateFailed'));
      } finally {
        if (
          mountedRef.current &&
          activeSessionKeyRef.current === targetSessionKey &&
          requestGenRef.current === gen
        ) {
          setBusyOptionId(null);
        }
      }
    },
    [disabled, effortSwitch, isPreviewingOtherInChat, mode, modelSwitch, onChangeOption, provider.providerId, t],
  );

  // 复用静默异步非阻塞切换模块切换模型（与思考深度归入同一「切换模型」范畴，零 Toast、绝不锁死交互）。
  const handleSelectModel = React.useCallback(
    (option: SessionConfigOption, choice: SessionConfigChoice) => {
      if (disabled || isPreviewingOtherInChat || !onChangeOption) return;
      const currentEffective = modelSwitch.pendingValue ?? option.currentValue;
      if (mode === 'chat' && currentEffective === choice.value && !modelSwitch.switching) {
        return;
      }
      setErrorText(null);
      effortSwitch.clearError();
      const modelParts = splitCompositeModelValue(choice.value);
      const patch: PartialSessionConfigPatch = {
        providerId: provider.providerId,
        optionId: option.id,
        category: option.category,
        value: choice.value,
        ...(choice.providerId || modelParts.modelProvider
          ? { modelProvider: choice.providerId || modelParts.modelProvider }
          : {}),
      };
      modelSwitch.triggerSwitch(choice.value, () => onChangeOption(patch));
    },
    [disabled, effortSwitch, isPreviewingOtherInChat, mode, modelSwitch, onChangeOption, provider.providerId],
  );

  // 复用静默异步非阻塞切换模块切换模型思考深度（零 Toast、绝不锁死控件、连续点选代次守卫）。
  const handleSelectEffort = React.useCallback(
    (option: SessionConfigOption, nextValue: string) => {
      if (disabled || isPreviewingOtherInChat || !onChangeOption) return;
      const currentEffective = effortSwitch.pendingValue ?? option.currentValue;
      if (mode === 'chat' && currentEffective === nextValue && !effortSwitch.switching) {
        return;
      }
      setErrorText(null);
      modelSwitch.clearError();
      effortSwitch.triggerSwitch(nextValue, () =>
        onChangeOption({
          providerId: provider.providerId,
          optionId: option.id,
          category: option.category,
          value: nextValue,
        }),
      );
    },
    [disabled, effortSwitch, isPreviewingOtherInChat, mode, modelSwitch, onChangeOption, provider.providerId],
  );

  const activeErrorText = errorText || modelSwitch.errorText || effortSwitch.errorText;

  const inspectedHarness = React.useMemo(() => {
    const pid = inspectedProvider.providerId.trim().toLowerCase();
    return connectionHarnesses.find((h) => h.id.trim().toLowerCase() === pid) ?? null;
  }, [connectionHarnesses, inspectedProvider.providerId]);

  const inspectedAccounts = React.useMemo<readonly HarnessAccountSummary__Output[]>(() => {
    const raw = inspectedHarness?.accounts ?? [];
    return raw.filter((acct) => acct.enabled);
  }, [inspectedHarness?.accounts]);

  const activeInspectedAccountId = React.useMemo(() => {
    const pid = inspectedProvider.providerId.trim().toLowerCase();
    const isSameProvider = pid === provider.providerId.trim().toLowerCase();
    if (isSameProvider) {
      return normalizeAccountId(selectedAccountId || inspectedHarness?.defaultAccountId);
    }
    return normalizeAccountId(
      previewAccountByProvider[pid] || inspectedHarness?.defaultAccountId,
    );
  }, [
    inspectedHarness?.defaultAccountId,
    inspectedProvider.providerId,
    previewAccountByProvider,
    provider.providerId,
    selectedAccountId,
  ]);

  const defaultAccountLabel = t('modelConfig.defaultAccountLabel');
  const activeInspectedAccountLabel = React.useMemo(() => {
    const matched = inspectedAccounts.find(
      (a) => normalizeAccountId(a.accountId) === activeInspectedAccountId,
    );
    return (
      matched?.label ||
      (activeInspectedAccountId === 'default' ? defaultAccountLabel : activeInspectedAccountId)
    );
  }, [activeInspectedAccountId, defaultAccountLabel, inspectedAccounts]);

  const activeQuotaSnapshot = React.useMemo(() => {
    const key = accountScopeKey(inspectedProvider.providerId, activeInspectedAccountId);
    return (
      snapshotsByProvider[key] ??
      snapshotsByProvider[inspectedProvider.providerId.trim().toLowerCase()] ??
      null
    );
  }, [activeInspectedAccountId, inspectedProvider.providerId, snapshotsByProvider]);

  const headerPlanLabel = (activeQuotaSnapshot?.planLabel || '').trim();
  const headerAccountRight = React.useMemo(() => {
    const masked = (activeQuotaSnapshot?.maskedAccount || '').trim();
    if (inspectedAccounts.length >= 2) {
      return activeInspectedAccountLabel || masked;
    }
    if (masked) return masked;
    if (activeInspectedAccountLabel && activeInspectedAccountLabel !== defaultAccountLabel) {
      return activeInspectedAccountLabel;
    }
    return '';
  }, [
    activeInspectedAccountLabel,
    activeQuotaSnapshot?.maskedAccount,
    defaultAccountLabel,
    inspectedAccounts.length,
  ]);

  const handleSelectContinuationModel = React.useCallback(
    (choice: SessionConfigChoice) => {
      if (!canSelectContinuationTarget || !onSelectContinuationTarget) return;
      const modelParts = splitCompositeModelValue(choice.value);
      const modelProvider = choice.providerId || modelParts.modelProvider;
      const modelId = modelParts.modelId || choice.value;
      onSelectContinuationTarget({
        provider: inspectedProvider,
        ...(inspectedAccounts.length >= 2
          ? {
              accountId: activeInspectedAccountId,
              accountLabel: activeInspectedAccountLabel,
            }
          : {}),
        modelValue: choice.value,
        modelLabel: choice.label,
        ...(modelProvider ? { modelProvider } : {}),
        modelId,
      });
      setOpen(false);
      setPreviewProviderId(null);
    },
    [
      activeInspectedAccountId,
      activeInspectedAccountLabel,
      canSelectContinuationTarget,
      inspectedAccounts.length,
      inspectedProvider,
      onSelectContinuationTarget,
    ],
  );

  const handleModelChoiceClick = React.useCallback(
    (option: SessionConfigOption, choice: SessionConfigChoice) => {
      if (isPreviewingOtherInChat) {
        if (canSelectContinuationTarget) {
          handleSelectContinuationModel(choice);
        }
        return;
      }
      if (
        pendingContinuationTarget &&
        (effectiveModelValue ?? option.currentValue) === choice.value &&
        onCancelPendingContinuation
      ) {
        onCancelPendingContinuation();
        setOpen(false);
        return;
      }
      handleSelectModel(option, choice);
    },
    [
      canSelectContinuationTarget,
      effectiveModelValue,
      handleSelectContinuationModel,
      handleSelectModel,
      isPreviewingOtherInChat,
      onCancelPendingContinuation,
      pendingContinuationTarget,
    ],
  );

  const handlePopupKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.nativeEvent?.isComposing || event.keyCode === 229) return;
      if (!hasProviderRail && !modelOpt?.choices?.length) return;

      if (event.key === 'Escape') {
        if (moreMenuOpen) {
          event.preventDefault();
          event.stopPropagation();
          setMoreMenuOpen(false);
          return;
        }
        if (query.trim()) {
          event.preventDefault();
          event.stopPropagation();
          setQuery('');
          return;
        }
      }

      if (
        event.key === 'Enter' &&
        activePane === 'models' &&
        modelOpt &&
        activeChoice &&
        (event.target as HTMLElement | null)?.tagName === 'INPUT'
      ) {
        event.preventDefault();
        handleModelChoiceClick(modelOpt, activeChoice);
        return;
      }

      if (event.key === 'Tab' && hasProviderRail && modelOpt?.choices?.length) {
        event.preventDefault();
        setActivePane((prev) => (prev === 'providers' ? 'models' : 'providers'));
        return;
      }

      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const delta = event.key === 'ArrowDown' ? 1 : -1;

      if (activePane === 'providers' && selectableProviders.length > 1) {
        event.preventDefault();
        const currentId = isProviderReadOnly ? inspectedProvider.providerId : provider.providerId;
        const idx = selectableProviders.findIndex((p) => p.providerId === currentId);
        const nextIdx =
          idx < 0
            ? 0
            : (idx + delta + selectableProviders.length) % selectableProviders.length;
        const target = selectableProviders[nextIdx];
        if (!target) return;
        if (isProviderReadOnly) {
          setPreviewProviderId(target.providerId);
        } else {
          onSelectProvider?.(target);
        }
        return;
      }

      if (activePane === 'models' && visibleChoices.length > 1) {
        event.preventDefault();
        const idx = visibleChoices.findIndex((choice) => choice.value === activeChoice?.value);
        const nextIdx =
          idx < 0 ? 0 : (idx + delta + visibleChoices.length) % visibleChoices.length;
        const target = visibleChoices[nextIdx];
        if (target) {
          setActiveChoiceValue(target.value);
        }
      }
    },
    [
      activeChoice,
      activePane,
      handleModelChoiceClick,
      hasProviderRail,
      inspectedProvider.providerId,
      isProviderReadOnly,
      modelOpt,
      moreMenuOpen,
      onSelectProvider,
      provider.providerId,
      query,
      selectableProviders,
      visibleChoices,
    ],
  );

  const popSide = mode === 'welcome' ? 'bottom' : 'top';
  const hasBottomControls = Boolean(
    !isPreviewingOtherInChat &&
      (effortOpt?.choices?.length ||
        speedOpt?.choices?.length ||
        customSelectOpts.length > 0 ||
        boolOpts.length > 0),
  );

  const isDenseEffort = React.useMemo(() => {
    const choices = effortOpt?.choices ?? [];
    return (
      choices.length > 5 ||
      choices.some((choice) => formatEffortDisplay(choice).length > 8)
    );
  }, [effortOpt?.choices]);

  const renderRailProviderButton = (item: NamedProviderEntry) => {
    const isCurrent = item.providerId === provider.providerId;
    const isInspected = item.providerId === inspectedProvider.providerId;
    const isPendingTarget =
      Boolean(pendingContinuationTarget) &&
      pendingContinuationTarget?.providerId === item.providerId &&
      !isCurrent;
    const itemNeedsAuth = item.authStatus === 'auth_required';
    return (
      <div
        key={item.providerId}
        className="relative flex w-full items-center justify-center"
      >
        {isInspected ? (
          <span
            data-slot="provider-rail-active-bar"
            aria-hidden="true"
            className="absolute left-0.5 top-1/2 h-4 w-[2.5px] -translate-y-1/2 rounded-full bg-primary"
          />
        ) : null}
        <button
          type="button"
          data-slot="provider-option"
          data-provider-id={item.providerId}
          data-auth-status={itemNeedsAuth ? 'auth_required' : 'ready'}
          data-selected={isInspected ? 'true' : 'false'}
          data-pending-target={isPendingTarget ? 'true' : 'false'}
          title={
            isPendingTarget
              ? t('modelConfig.railPendingTitle', { name: item.displayName })
              : isProviderReadOnly && isCurrent
                ? t('modelConfig.railCurrentTitle', { name: item.displayName })
                : item.displayName
          }
          aria-label={
            isPendingTarget
              ? t('modelConfig.railPendingTitle', { name: item.displayName })
              : item.displayName
          }
          onClick={() => {
            setActivePane('providers');
            if (isProviderReadOnly) {
              setPreviewProviderId(item.providerId);
            } else {
              onSelectProvider?.(item);
            }
          }}
          className={cn(
            'relative inline-flex size-9 shrink-0 items-center justify-center rounded-lg outline-none focus-visible:ring-1 focus-visible:ring-primary/50 tx-fast cursor-pointer',
            isInspected
              ? 'bg-accent/85 text-foreground shadow-2xs'
              : 'text-foreground/75 hover:bg-accent/55 hover:text-foreground',
          )}
        >
          <ProviderBrandBadge
            providerId={item.providerId}
            displayName={item.displayName}
            harnessKind={item.harnessKind}
            iconKey={item.iconKey}
            size={18}
          />
          {itemNeedsAuth ? (
            <span
              aria-label={t('modelConfig.railNeedsAuth')}
              title={t('modelConfig.railNeedsAuth')}
              className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-amber"
            />
          ) : isPendingTarget && !isInspected ? (
            <span
              aria-hidden="true"
              title={t('modelConfig.railPendingBadge')}
              className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-primary"
            />
          ) : isProviderReadOnly && isCurrent && !isInspected ? (
            <span
              aria-hidden="true"
              title={t('modelConfig.railCurrentBadge')}
              className="absolute right-1.5 bottom-1.5 size-1.5 rounded-full bg-primary/80"
            />
          ) : null}
        </button>
      </div>
    );
  };

  const renderModelChoiceRow = (
    option: SessionConfigOption,
    choice: SessionConfigChoice,
    inSubmenu = false,
  ) => {
    const selected = !isPreviewingOtherInChat && (effectiveModelValue ?? option.currentValue) === choice.value;
    const isPendingModel =
      isPreviewingOtherInChat &&
      pendingContinuationTarget?.providerId === inspectedProvider.providerId &&
      (pendingContinuationTarget.modelValue === choice.value ||
        pendingContinuationTarget.modelId === choice.value);
    const isBusy =
      !isPreviewingOtherInChat &&
      (modelSwitch.switching || modelSwitching || busyOptionId === option.id);
    const rowDisabled = isPreviewingOtherInChat ? !canSelectContinuationTarget : disabled;
    const contextLabel = resolveModelContextLabel(choice);
    const caps = readModelCaps(choice);
    const hasAnyCap = caps.reasoning || caps.vision || caps.attachment;

    return (
      <button
        key={choice.value}
        ref={
          inSubmenu
            ? undefined
            : (node) => {
                if (node) {
                  rowRefs.current.set(choice.value, node);
                } else {
                  rowRefs.current.delete(choice.value);
                }
              }
        }
        type="button"
        disabled={rowDisabled}
        data-slot="model-choice-row"
        data-in-submenu={inSubmenu ? 'true' : undefined}
        data-selected={selected ? 'true' : 'false'}
        data-continuation-selectable={canSelectContinuationTarget ? 'true' : 'false'}
        data-pending-target={isPendingModel ? 'true' : 'false'}
        title={buildModelRowTooltip(t, choice, contextLabel)}
        onMouseEnter={
          inSubmenu
            ? (event) => {
                if (!rowDisabled) submenuHoverPlate.moveTo(event.currentTarget);
              }
            : () => setActiveChoiceValue(choice.value)
        }
        onFocus={
          inSubmenu
            ? (event) => {
                if (!rowDisabled) submenuHoverPlate.moveTo(event.currentTarget);
              }
            : () => setActiveChoiceValue(choice.value)
        }
        onClick={() => {
          if (inSubmenu) {
            setMoreMenuOpen(false);
          }
          handleModelChoiceClick(option, choice);
        }}
        className={cn(
          'relative flex h-[38px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left outline-none focus-visible:bg-accent/55 tx-fast cursor-pointer disabled:opacity-60',
          isPreviewingOtherInChat &&
            !canSelectContinuationTarget &&
            'disabled:cursor-default disabled:opacity-100',
          isPendingModel ? 'bg-emphasis/10 text-foreground' : 'text-foreground/95',
        )}
      >
        <ModelBrandIcon
          modelId={choice.value}
          modelProvider={choice.providerId}
          size={17}
        />
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <span
            className={cn(
              'truncate text-[13px]',
              selected ? 'font-medium text-foreground' : 'font-normal text-foreground/90',
            )}
          >
            {renderHighlightedLabel(choice.label, query)}
          </span>
          {isBusy && selected ? (
            <Loader2 className="size-3.5 shrink-0 spin-slow text-emphasis" />
          ) : selected ? (
            <Check
              data-slot="model-choice-check"
              className="size-3.5 shrink-0 text-emphasis"
              strokeWidth={2.4}
            />
          ) : isPendingModel ? (
            <span className="shrink-0 rounded-sm bg-emphasis/14 px-1 py-0.5 text-[10px] font-medium text-emphasis">
              {t('modelConfig.railPendingBadge')}
            </span>
          ) : null}
        </span>

        {/* 右侧精致指标：能力刻度短条 + 上下文微标 */}
        <span className="flex shrink-0 items-center gap-2">
          {hasAnyCap ? (
            <span
              data-slot="model-cap-bars"
              aria-hidden="true"
              className="flex items-center gap-1"
            >
              {MODEL_CAP_ORDER.map((key) => (
                <span
                  key={key}
                  className={cn(
                    'h-1 w-2.5 rounded-full',
                    caps[key]
                      ? selected
                        ? 'bg-primary'
                        : 'bg-foreground/35'
                      : 'bg-muted-foreground/20',
                  )}
                />
              ))}
            </span>
          ) : null}
          {contextLabel ? (
            <span className="min-w-[32px] text-right font-mono text-[11px] text-muted-foreground/80 tabular">
              {contextLabel}
            </span>
          ) : null}
        </span>
      </button>
    );
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) {
          setPreviewProviderId(null);
          setQuery('');
          setMoreMenuOpen(false);
          setAccountStripOpen(false);
          setErrorText(null);
          modelSwitch.clearError();
          effortSwitch.clearError();
        } else {
          setActivePane(hasProviderRail && !modelOpt?.choices?.length ? 'providers' : 'models');
        }
      }}
    >
      <Popover.Trigger
        type="button"
        disabled={disabled}
        data-slot="model-config-trigger"
        data-provider-id={provider.providerId}
        data-readonly={isProviderReadOnly ? 'true' : 'false'}
        data-model-switching={showModelSwitchSpinner ? 'true' : 'false'}
        data-effort-switching={showEffortSpinner ? 'true' : 'false'}
        aria-label={t('modelConfig.triggerAriaLabel', {
          provider: provider.displayName,
          model: triggerSummary.model,
          metaSuffix: triggerSummary.meta ? ` · ${triggerSummary.meta}` : '',
        })}
        className={cn(
          'inline-flex h-7 max-w-[240px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-border/75 bg-muted/45 px-2.5 text-[12.5px] text-foreground/90 tx-fast cursor-pointer hover:bg-accent/80 disabled:pointer-events-none disabled:opacity-50 sm:max-w-[300px]',
          open && 'border-emphasis/45 bg-accent/80',
          className,
        )}
      >
        <ProviderBrandBadge
          providerId={provider.providerId}
          displayName={provider.displayName}
          harnessKind={provider.harnessKind}
          size={15}
        />
        {needsAuth ? (
          <span
            data-slot="provider-auth-dot"
            className="size-1.5 shrink-0 rounded-full bg-amber"
            title={t('modelConfig.needsAuthTitle')}
          />
        ) : null}
        <span
          className={cn(
            'truncate font-medium',
            open ? 'text-emphasis' : 'text-foreground',
          )}
        >
          {warmingUp && !triggerSummary.hydrated ? t('modelConfig.loadingModels') : triggerSummary.model}
        </span>
        {warmingUp && !triggerSummary.hydrated ? (
          <Loader2
            data-slot="model-config-warmup-spinner"
            className="size-3 shrink-0 spin-slow text-emphasis"
            aria-label={t('modelConfig.loadingModelsAriaLabel')}
          />
        ) : (
          <>
            {triggerSummary.meta ? (
              <span
                data-slot="model-config-meta-badge"
                className="shrink-0 text-[12px] font-normal text-muted-foreground"
              >
                {triggerSummary.meta}
              </span>
            ) : null}
            {showModelSwitchSpinner ? (
              <Loader2
                data-slot="model-config-effort-spinner"
                className="size-3 shrink-0 spin-slow text-emphasis"
                aria-label={
                  showEffortSpinner
                    ? t('modelConfig.effortUpdatingAriaLabel')
                    : t('modelConfig.modelUpdatingAriaLabel')
                }
              />
            ) : null}
          </>
        )}
        {triggerSummary.fast ? (
          <Zap
            data-slot="model-config-fast-icon"
            className="size-3 shrink-0 fill-amber text-amber"
            strokeWidth={1.75}
            aria-label={t('modelConfig.fastModeOnAriaLabel')}
          />
        ) : null}
        <ChevronDown
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground/80 transition-transform duration-150 ease-out',
            open && 'rotate-180',
          )}
          strokeWidth={1.75}
        />
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Positioner
          side={popSide}
          align="end"
          sideOffset={8}
          collisionPadding={12}
          className="z-[var(--z-popover)]"
        >
          <Popover.Popup
            initialFocus={searchInputRef}
            data-slot="model-config-popover"
            data-layout="rail-dual-pane"
            onKeyDown={handlePopupKeyDown}
            className={cn(
              'composer-baseui-popup popover-glass overflow-hidden rounded-xl border border-[var(--popover-border)] p-0 text-[12.5px] text-popover-foreground outline-none select-none',
              hasProviderRail
                ? 'w-[min(436px,calc(100vw-24px))]'
                : 'w-[min(386px,calc(100vw-24px))]',
            )}
          >
            <div
              data-slot="model-config-layout"
              className="flex h-[min(420px,calc(100vh-120px))]"
            >
              {/* 1. 左侧竖向智能体图标轨（选中左缘竖条 + 底部设置齿轮） */}
              {hasProviderRail ? (
                <div
                  data-slot="unified-provider-section"
                  aria-label={t('modelConfig.providerRailAriaLabel')}
                  onMouseEnter={() => setActivePane('providers')}
                  className="flex w-[50px] shrink-0 flex-col items-center border-r border-border/50 py-2.5"
                >
                  <div className="flex w-full flex-col items-center gap-1.5 overflow-y-auto">
                    {primaryRailProviders.map(renderRailProviderButton)}
                    {secondaryRailProviders.length > 0 ? (
                      <>
                        <div
                          aria-hidden="true"
                          className="my-1 h-px w-5 shrink-0 bg-border/60"
                        />
                        {secondaryRailProviders.map(renderRailProviderButton)}
                      </>
                    ) : null}
                  </div>

                  {onOpenSettings ? (
                    <div className="mt-auto pt-2">
                      <button
                        type="button"
                        data-slot="provider-install-more-action"
                        aria-label={
                          partitioned.unavailable.length > 0
                            ? t('modelConfig.manageMoreAriaLabel', {
                                count: partitioned.unavailable.length,
                              })
                            : t('modelConfig.manageAllAriaLabel')
                        }
                        title={t('modelConfig.manageTitle')}
                        onClick={() => {
                          setOpen(false);
                          onOpenSettings();
                        }}
                        className="inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground tx-fast cursor-pointer hover:bg-accent/60 hover:text-foreground"
                      >
                        <Settings className="size-4" strokeWidth={1.7} />
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* 2. 右侧三段主内容区 */}
              <div className="flex min-w-0 flex-1 flex-col">
                {/* 2A. 抬头行：渠道名 · 套餐/状态 | 右侧账号标识 */}
                <div
                  data-slot="model-config-header"
                  className="flex shrink-0 items-center justify-between gap-2 px-4 pt-3.5 pb-2"
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    {!hasProviderRail ? (
                      <ProviderBrandBadge
                        providerId={inspectedProvider.providerId}
                        displayName={inspectedProvider.displayName}
                        harnessKind={inspectedProvider.harnessKind}
                        iconKey={inspectedProvider.iconKey}
                        size={15}
                      />
                    ) : null}
                    <span className="truncate text-[13px] font-medium text-foreground">
                      {inspectedProvider.displayName}
                    </span>
                    {headerPlanLabel ? (
                      <>
                        <span className="text-muted-foreground/50" aria-hidden="true">
                          ·
                        </span>
                        <span className="truncate text-[12px] text-muted-foreground">
                          {headerPlanLabel}
                        </span>
                      </>
                    ) : previewNeedsAuth ? (
                      <StatusMicroBadge tone="amber" appearance="soft">
                        {t('modelConfig.railNeedsAuth')}
                      </StatusMicroBadge>
                    ) : null}
                    {warmingUp && !isPreviewingOtherInChat && configOptions.length > 0 ? (
                      <Loader2
                        data-slot="model-config-refreshing-badge"
                        className="size-3 shrink-0 spin-slow text-emphasis"
                        aria-label={t('modelConfig.refreshingAriaLabel')}
                      />
                    ) : null}
                    {isProviderReadOnly &&
                    inspectedProvider.providerId === provider.providerId &&
                    pendingContinuationTarget ? (
                      <span className="shrink-0 rounded-sm bg-muted px-1 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {t('modelConfig.railCurrentBadge')}
                      </span>
                    ) : null}
                  </div>

                  {inspectedAccounts.length >= 2 ? (
                    <button
                      type="button"
                      data-slot="model-config-account-toggle"
                      aria-expanded={accountStripOpen}
                      onClick={() => setAccountStripOpen((prev) => !prev)}
                      className="inline-flex max-w-[168px] shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent/60 hover:text-foreground"
                    >
                      <span className="truncate">{headerAccountRight}</span>
                      <ChevronDown
                        className={cn(
                          'size-3 shrink-0 opacity-70 transition-transform duration-150 ease-out',
                          accountStripOpen && 'rotate-180',
                        )}
                        strokeWidth={1.75}
                      />
                    </button>
                  ) : headerAccountRight ? (
                    <span
                      data-slot="model-config-account-label"
                      title={headerAccountRight}
                      className="max-w-[168px] shrink-0 truncate text-[12px] text-muted-foreground/85"
                    >
                      {headerAccountRight}
                    </span>
                  ) : !headerPlanLabel && !previewNeedsAuth ? (
                    <StatusMicroBadge
                      tone="primary"
                      appearance="ghost"
                      icon={<Check className="size-2.5" strokeWidth={2.4} />}
                    >
                      {t('modelConfig.readyBadge')}
                    </StatusMicroBadge>
                  ) : null}
                </div>

                {/* 多账号切换行（>= 2 个账号点击右上角账号名展开，零首屏噪音） */}
                {inspectedAccounts.length >= 2 && accountStripOpen ? (
                  <div
                    data-slot="model-config-account-strip"
                    aria-label={t('modelConfig.accountSwitchAriaLabel', {
                      provider: inspectedProvider.displayName,
                    })}
                    className="mx-3 mb-1.5 flex items-center gap-1 overflow-x-auto rounded-lg border border-border/60 bg-muted/35 p-1"
                  >
                    {inspectedAccounts.map((acct) => {
                      const aid = normalizeAccountId(acct.accountId);
                      const isSameProvider =
                        inspectedProvider.providerId.trim().toLowerCase() ===
                        provider.providerId.trim().toLowerCase();
                      const isSelectedAcct = aid === activeInspectedAccountId;
                      const isPendingAcct =
                        Boolean(pendingContinuationTarget) &&
                        pendingContinuationTarget?.providerId.toLowerCase() ===
                          inspectedProvider.providerId.trim().toLowerCase() &&
                        normalizeAccountId(pendingContinuationTarget?.accountId) === aid;
                      const snap =
                        snapshotsByProvider[accountScopeKey(inspectedProvider.providerId, aid)];
                      let tightestRem: number | null = null;
                      if (snap && snap.windows.length > 0) {
                        let peakUsed = -1;
                        for (const w of snap.windows) {
                          if (Number.isFinite(w.usedPercent) && w.usedPercent > peakUsed) {
                            peakUsed = w.usedPercent;
                          }
                        }
                        if (peakUsed >= 0) {
                          tightestRem = Math.max(0, Math.min(100, Math.round(100 - peakUsed)));
                        }
                      }

                      return (
                        <button
                          key={aid}
                          type="button"
                          data-slot="model-config-account-pill"
                          data-account-id={aid}
                          data-selected={isSelectedAcct ? 'true' : 'false'}
                          onClick={() => {
                            const pid = inspectedProvider.providerId.trim().toLowerCase();
                            if (!isProviderReadOnly) {
                              onSelectAccount?.(inspectedProvider.providerId, aid);
                              setAccountStripOpen(false);
                              return;
                            }
                            if (isSameProvider) {
                              if (aid === normalizeAccountId(selectedAccountId)) {
                                onCancelPendingContinuation?.();
                                setOpen(false);
                                return;
                              }
                              if (continuationEnabled && onSelectContinuationTarget) {
                                const curChoice =
                                  modelChoices.find((c) => c.value === modelOpt?.currentValue) ??
                                  modelChoices[0];
                                const rawVal = curChoice?.value || fallbackModelLabel || '';
                                const parts = splitCompositeModelValue(rawVal);
                                onSelectContinuationTarget({
                                  provider: inspectedProvider,
                                  accountId: aid,
                                  accountLabel: acct.label || aid,
                                  modelValue: rawVal,
                                  modelLabel:
                                    curChoice?.label ||
                                    fallbackModelLabel ||
                                    t('input.currentModelFallback'),
                                  ...(curChoice?.providerId || parts.modelProvider
                                    ? { modelProvider: curChoice?.providerId || parts.modelProvider }
                                    : {}),
                                  modelId: parts.modelId || rawVal,
                                });
                                setOpen(false);
                                setPreviewProviderId(null);
                              }
                              return;
                            }
                            setPreviewAccountByProvider((prev) => ({ ...prev, [pid]: aid }));
                            setAccountStripOpen(false);
                          }}
                          className={cn(
                            'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium tx-fast cursor-pointer',
                            isSelectedAcct
                              ? 'bg-card text-foreground shadow-2xs'
                              : isPendingAcct
                                ? 'bg-emphasis/12 text-emphasis'
                                : 'text-muted-foreground hover:bg-accent/70 hover:text-foreground',
                          )}
                        >
                          <span className="max-w-[100px] truncate">
                            {acct.label || defaultAccountLabel}
                          </span>
                          {tightestRem !== null ? (
                            <span
                              className={cn(
                                'font-mono text-[10px] tabular',
                                tightestRem <= 15
                                  ? 'text-destructive'
                                  : tightestRem <= 30
                                    ? 'text-[var(--verdor-amber)]'
                                    : 'text-muted-foreground',
                              )}
                            >
                              {tightestRem}%
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {activeErrorText ? (
                  <div
                    role="alert"
                    className="mx-3 mb-1.5 rounded-lg bg-destructive/8 px-2.5 py-1.5 text-[11.5px] text-destructive"
                  >
                    <ErrorMessage error={activeErrorText} action={t('modelConfig.updateFailed')} />
                  </div>
                ) : null}

                {/* 2B. 模型主列表区（固定高度内精炼展示，超过 5 项经「更多模型 N >」打开二级菜单） */}
                <div
                  data-slot="model-config-list-pane"
                  onMouseEnter={() => setActivePane('models')}
                  className="flex min-h-0 flex-1 flex-col px-2 pb-2"
                >
                  {modelOpt && modelOpt.choices && modelOpt.choices.length > 0 ? (
                    <div
                      ref={rowsRef}
                      onScroll={syncRowsFade}
                      style={
                        rowsFade
                          ? {
                              maskImage:
                                'linear-gradient(to bottom, black calc(100% - 18px), transparent)',
                            }
                          : undefined
                      }
                      className="relative flex-1 overflow-y-auto"
                    >
                      <div
                        ref={plateRef}
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 top-0 rounded-lg bg-accent/55 opacity-0 transition-[transform,height,opacity] duration-150 ease-out"
                      />

                      {visibleChoices.length > 0 ? (
                        <div data-slot="model-config-section-model" className="space-y-0.5">
                          {groupedChoices.map((group) => (
                            <React.Fragment key={group.key || '__default__'}>
                              {group.label ? (
                                <div className="px-2.5 pt-2 pb-0.5 text-[10.5px] font-medium tracking-[0.06em] text-muted-foreground/80 uppercase">
                                  {group.label}
                                </div>
                              ) : null}
                              {group.items.map((choice) =>
                                renderModelChoiceRow(modelOpt, choice, false),
                              )}
                            </React.Fragment>
                          ))}

                          {/* 「更多模型 N >」嵌套二级菜单（不撑开主面板固定高度） */}
                          {hiddenModelCount > 0 ? (
                            <Popover.Root
                              open={moreMenuOpen}
                              onOpenChange={(nextSubOpen) => {
                                setMoreMenuOpen(nextSubOpen);
                                if (!nextSubOpen) {
                                  submenuHoverPlate.hide();
                                }
                              }}
                            >
                              <Popover.Trigger
                                type="button"
                                data-slot="model-config-more-models-btn"
                                data-open={moreMenuOpen ? 'true' : 'false'}
                                openOnHover
                                delay={120}
                                closeDelay={180}
                                onKeyDown={(event) => {
                                  if (event.key === 'ArrowRight') {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    setMoreMenuOpen(true);
                                  }
                                }}
                                className={cn(
                                  'relative flex h-[38px] w-full items-center justify-between rounded-lg px-2.5 text-[12.5px] outline-none focus-visible:bg-accent/65 tx-fast cursor-pointer',
                                  moreMenuOpen
                                    ? 'bg-accent/70 text-foreground'
                                    : 'text-muted-foreground hover:bg-accent/55 hover:text-foreground',
                                )}
                              >
                                <span>{t('modelConfig.moreModels')}</span>
                                <span className="inline-flex items-center gap-1 font-mono text-[12px] tabular">
                                  <span>{hiddenModelCount}</span>
                                  <ChevronRight
                                    className={cn(
                                      'size-3.5 transition-transform duration-150 ease-out',
                                      moreMenuOpen ? 'translate-x-0.5 text-foreground/85' : 'opacity-70',
                                    )}
                                    strokeWidth={1.75}
                                  />
                                </span>
                              </Popover.Trigger>

                              <Popover.Portal>
                                <Popover.Positioner
                                  side="right"
                                  align="center"
                                  sideOffset={14}
                                  collisionPadding={12}
                                  className="z-[var(--z-popover)] outline-none"
                                >
                                  <Popover.Popup
                                    data-slot="model-config-more-submenu"
                                    onKeyDown={(event) => {
                                      if (event.key === 'ArrowLeft') {
                                        event.preventDefault();
                                        event.stopPropagation();
                                        setMoreMenuOpen(false);
                                      }
                                    }}
                                    className="composer-baseui-popup popover-glass flex max-h-[min(360px,calc(100vh-140px))] w-[min(324px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border border-[var(--popover-border)] p-1.5 text-[12.5px] text-popover-foreground outline-none select-none"
                                  >
                                    <div className="shrink-0 px-2.5 pt-1 pb-1 text-[11px] font-medium text-muted-foreground/80">
                                      {t('modelConfig.moreModels')}
                                    </div>
                                    <div
                                      ref={submenuHoverPlate.containerRef}
                                      onMouseLeave={submenuHoverPlate.hide}
                                      className="relative min-h-0 flex-1 overflow-y-auto"
                                    >
                                      <div
                                        ref={submenuHoverPlate.plateRef}
                                        aria-hidden="true"
                                        className="pointer-events-none absolute top-0 left-0 z-0 rounded-lg bg-accent/55 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
                                      />
                                      <div className="relative z-[1] space-y-0.5">
                                        {overflowGroupedChoices.map((group, groupIdx) => (
                                          <React.Fragment key={group.key || '__submenu_default__'}>
                                            {group.label ? (
                                              <div
                                                className={cn(
                                                  'px-2.5 pb-0.5 text-[10.5px] font-medium tracking-[0.06em] text-muted-foreground/80 uppercase',
                                                  groupIdx === 0 ? 'pt-0.5' : 'pt-2',
                                                )}
                                              >
                                                {group.label}
                                              </div>
                                            ) : null}
                                            {group.items.map((choice) =>
                                              renderModelChoiceRow(modelOpt, choice, true),
                                            )}
                                          </React.Fragment>
                                        ))}
                                      </div>
                                    </div>
                                  </Popover.Popup>
                                </Popover.Positioner>
                              </Popover.Portal>
                            </Popover.Root>
                          ) : null}
                        </div>
                      ) : (
                        <div className="flex flex-col items-center gap-2 px-3 py-8 text-center text-[12px] text-muted-foreground">
                          <span>{t('modelConfig.noMatchingModels', { query: query.trim() })}</span>
                          <button
                            type="button"
                            onClick={() => setQuery('')}
                            className="rounded-md bg-muted/60 px-2.5 py-1 text-[11.5px] text-foreground/85 tx-fast cursor-pointer hover:bg-accent"
                          >
                            {t('modelConfig.clearSearch')}
                          </button>
                        </div>
                      )}
                    </div>
                  ) : isPreviewingOtherInChat ? (
                    <div
                      role="status"
                      data-slot="preview-catalog-status"
                      className="flex flex-1 items-center justify-center gap-1.5 px-3 py-6 text-center text-[12px] text-muted-foreground"
                    >
                      {previewNeedsAuth ? (
                        <span>{t('modelConfig.loginToViewModels')}</span>
                      ) : previewLoading ? (
                        <>
                          <Loader2
                            className="size-3.5 shrink-0 spin-slow text-emphasis"
                            aria-hidden="true"
                          />
                          <span>
                            {t('modelConfig.loadingProviderModels', {
                              provider: inspectedProvider.displayName,
                            })}
                          </span>
                        </>
                      ) : previewFailed || connected ? (
                        <button
                          type="button"
                          data-slot="preview-retry-btn"
                          onClick={handleRetryPreviewCatalog}
                          className="rounded-md px-2.5 py-1 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                        >
                          {t('modelConfig.retryPreviewModels')}
                        </button>
                      ) : (
                        <span>{t('modelConfig.retryPreviewModels')}</span>
                      )}
                    </div>
                  ) : needsAuth && configOptions.length === 0 ? (
                    <div
                      data-slot="model-config-pending-hydrate"
                      className="mx-1.5 my-2 space-y-2 rounded-lg bg-amber/10 p-3"
                    >
                      <div className="flex items-start gap-2">
                        <KeyRound
                          className="mt-0.5 size-3.5 shrink-0 text-amber"
                          strokeWidth={1.8}
                        />
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-[12px] font-medium text-foreground">
                            {t('modelConfig.needsAuthHeading')}
                          </div>
                          <p className="text-[11px] leading-relaxed text-muted-foreground">
                            {t('modelConfig.needsAuthBody', { provider: provider.displayName })}
                          </p>
                        </div>
                      </div>
                      {onOpenSettings ? (
                        <PopoverActionRow
                          onClick={() => {
                            setOpen(false);
                            onOpenSettings();
                          }}
                          className="px-2 py-1"
                          icon={
                            <Settings
                              className="size-3.5 text-muted-foreground"
                              strokeWidth={1.75}
                            />
                          }
                        >
                          {t('modelConfig.openSettingsToConfigure')}
                        </PopoverActionRow>
                      ) : null}
                    </div>
                  ) : warmingUp && configOptions.length === 0 ? (
                    <div
                      data-slot="model-config-warming-up"
                      className="mx-1.5 my-2 flex items-center gap-2 rounded-lg bg-muted/45 px-3 py-3 text-[12px] text-muted-foreground"
                    >
                      <Loader2
                        className="size-3.5 shrink-0 spin-slow text-emphasis"
                        strokeWidth={1.75}
                      />
                      <span>
                        {t('modelConfig.warmingUpModels', { provider: provider.displayName })}
                      </span>
                    </div>
                  ) : configOptions.length === 0 ? (
                    <div
                      data-slot="model-config-pending-hydrate"
                      className="mx-1.5 my-2 space-y-1.5 rounded-lg bg-muted/45 p-3"
                    >
                      <div className="flex items-start gap-2">
                        <Sparkles
                          className="mt-0.5 size-3.5 shrink-0 text-emphasis"
                          strokeWidth={1.75}
                        />
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-[12px] font-medium text-foreground">
                            {t('modelConfig.defaultModelHeading', {
                              provider: provider.displayName,
                            })}
                          </div>
                          <p className="text-[11px] leading-relaxed text-muted-foreground">
                            {t('modelConfig.defaultModelBody')}
                          </p>
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {/* 对话中浏览其他智能体时的轻量引导与新开入口 */}
                  {isPreviewingOtherInChat ? (
                    <div
                      data-slot={
                        canSelectContinuationTarget
                          ? 'provider-continuation-card'
                          : 'provider-readonly-card'
                      }
                      className="mx-1.5 mt-2 space-y-1.5 rounded-lg bg-muted/40 p-2.5"
                    >
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        {canSelectContinuationTarget
                          ? t('modelConfig.continuationHint', {
                              provider: inspectedProvider.displayName,
                            })
                          : t('modelConfig.readonlyHint', {
                              current: provider.displayName,
                              target: inspectedProvider.displayName,
                            })}
                      </p>
                      <div data-slot="provider-capability-matrix" className="flex flex-wrap gap-1">
                        {CAPABILITY_BADGES.filter(({ key }) =>
                          Boolean(inspectedProvider.capabilities[key]),
                        ).map(({ key, labelKey }) => (
                          <span
                            key={key}
                            className="rounded-sm bg-background/70 px-1.5 py-0.5 text-[10px] text-muted-foreground"
                          >
                            {t(labelKey)}
                          </span>
                        ))}
                      </div>
                      {onForkToWelcome ? (
                        <PopoverActionRow
                          data-slot="provider-fork-action"
                          onClick={() => {
                            setOpen(false);
                            onForkToWelcome();
                          }}
                          className="bg-emphasis/10 text-emphasis hover:bg-emphasis/16 hover:text-emphasis"
                          trailing={<ArrowRight className="size-3.5" strokeWidth={1.75} />}
                        >
                          {t('modelConfig.forkWithProvider', {
                            provider: inspectedProvider.displayName,
                          })}
                        </PopoverActionRow>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                {/* 2C. 底部思考深度 & 极速/自定义控制区（思考深度常驻展开、全宽分段按钮组不可折叠） */}
                {hasBottomControls ? (
                  <div
                    data-slot="model-config-section-effort-speed"
                    className="shrink-0 space-y-2 border-t border-border/50 px-4 py-2.5"
                  >
                    {effortOpt && effortOpt.choices && effortOpt.choices.length > 0 ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-2 text-[12.5px] text-foreground/85">
                            <Lightbulb
                              className="size-4 shrink-0 text-muted-foreground"
                              strokeWidth={1.65}
                              aria-hidden="true"
                            />
                            <span>{t('modelConfig.effortLabel')}</span>
                          </span>
                          {showEffortSpinner ? (
                            <Loader2
                              className="size-3.5 shrink-0 spin-slow text-emphasis"
                              aria-label={t('modelConfig.effortUpdatingAriaLabel')}
                            />
                          ) : null}
                        </div>

                        <SegmentedControl
                          role="radiogroup"
                          ariaLabel={t('modelConfig.effortLabel')}
                          tone="default"
                          size={isDenseEffort ? 'sm' : 'md'}
                          dataSlot="effort-choices-panel"
                          dataAttributes={{
                            'data-switching': showEffortSpinner ? 'true' : 'false',
                          }}
                          value={effectiveEffortValue}
                          disabled={disabled}
                          onChange={(next) => handleSelectEffort(effortOpt, next)}
                          className={cn(
                            'flex w-full items-center rounded-lg bg-muted/65 p-0.5',
                            isDenseEffort ? 'flex-wrap gap-0.5' : 'flex-nowrap',
                          )}
                          itemClassName={cn(
                            'rounded-md py-0 font-medium',
                            isDenseEffort
                              ? 'h-[26px] flex-auto px-2.5 text-[12px]'
                              : 'h-7 flex-1 px-2 text-[12px]',
                          )}
                          activeIndicatorClassName="rounded-md bg-primary dark:bg-primary shadow-2xs ring-0"
                          activeTextClassName="font-medium text-primary-foreground"
                          options={effortOpt.choices.map((choice) => ({
                            value: choice.value,
                            label: formatEffortDisplay(choice),
                            dataSlot: 'effort-choice-btn',
                            dataAttributes: {
                              'data-selected':
                                effectiveEffortValue === choice.value ? 'true' : 'false',
                            },
                          }))}
                        />
                      </div>
                    ) : null}

                    {speedOpt && speedOpt.choices && speedOpt.choices.length > 0
                      ? (() => {
                          const fastChoice = speedOpt.choices.find((c) =>
                            /fast|极速|快/i.test(`${c.value} ${c.label}`),
                          );
                          const normalChoice = speedOpt.choices.find((c) => c !== fastChoice);
                          if (fastChoice && normalChoice && speedOpt.choices.length === 2) {
                            const isFastActive = speedOpt.currentValue === fastChoice.value;
                            return (
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-2 text-[12.5px] text-foreground/85">
                                  <Zap
                                    className={cn(
                                      'size-4 shrink-0',
                                      isFastActive
                                        ? 'fill-amber text-amber'
                                        : 'text-muted-foreground',
                                    )}
                                    strokeWidth={1.65}
                                    aria-hidden="true"
                                  />
                                  <span>{t('modelConfig.fastResponseLabel')}</span>
                                </span>
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={isFastActive}
                                  aria-label={t('modelConfig.fastResponseLabel')}
                                  title={
                                    isFastActive
                                      ? t('modelConfig.fastResponseActiveTitle')
                                      : t('modelConfig.fastResponseInactiveTitle')
                                  }
                                  disabled={busyOptionId === speedOpt.id}
                                  data-slot="speed-choice-btn"
                                  data-fast-active={isFastActive ? 'true' : 'false'}
                                  onClick={() =>
                                    void commitPartialPatch(
                                      speedOpt,
                                      isFastActive ? normalChoice.value : fastChoice.value,
                                    )
                                  }
                                  className={cn(
                                    'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium tx-fast cursor-pointer disabled:opacity-55',
                                    isFastActive
                                      ? 'bg-amber/14 text-amber'
                                      : 'bg-muted/70 text-muted-foreground hover:bg-accent hover:text-foreground',
                                  )}
                                >
                                  <span>Fast</span>
                                  <span
                                    aria-hidden="true"
                                    data-slot="speed-switch-track"
                                    className={cn(
                                      'inline-flex h-3.5 w-6 shrink-0 items-center rounded-full p-0.5 transition-colors',
                                      isFastActive
                                        ? 'justify-end bg-amber'
                                        : 'justify-start bg-muted-foreground/30',
                                    )}
                                  >
                                    <span className="size-2.5 rounded-full bg-card shadow-2xs" />
                                  </span>
                                </button>
                              </div>
                            );
                          }
                          return (
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-2 text-[12.5px] text-foreground/85">
                                <Zap
                                  className="size-4 shrink-0 text-muted-foreground"
                                  strokeWidth={1.65}
                                  aria-hidden="true"
                                />
                                <span>{t('modelConfig.speedLabel')}</span>
                              </span>
                              <SegmentedControl
                                role="radiogroup"
                                tone="surface"
                                size="xs"
                                ariaLabel={t('modelConfig.speedLabel')}
                                value={speedOpt.currentValue}
                                disabled={busyOptionId === speedOpt.id}
                                onChange={(next) => void commitPartialPatch(speedOpt, next)}
                                className="shrink-0"
                                itemClassName="gap-0.5 rounded-md"
                                options={speedOpt.choices.map((choice) => ({
                                  value: choice.value,
                                  dataSlot: 'speed-choice-btn',
                                  label: choice.label,
                                }))}
                              />
                            </div>
                          );
                        })()
                      : null}

                    {customSelectOpts.length > 0 ? (
                      <div
                        data-slot="model-config-section-custom-selects"
                        className="space-y-1.5"
                      >
                        {customSelectOpts.map((opt) => (
                          <div key={opt.id} className="flex items-center justify-between gap-2">
                            <span className="shrink-0 text-[12px] text-muted-foreground">
                              {opt.name}
                            </span>
                            <SegmentedControl
                              role="radiogroup"
                              tone="surface"
                              size="xs"
                              ariaLabel={opt.name}
                              value={opt.currentValue}
                              disabled={busyOptionId === opt.id}
                              onChange={(next) => void commitPartialPatch(opt, next)}
                              dataAttributes={{ 'data-option-id': opt.id }}
                              className="min-w-0 gap-0.5"
                              itemClassName="rounded-md px-1.5"
                              options={(opt.choices ?? []).map((choice) => ({
                                value: choice.value,
                                label: choice.label,
                                dataSlot: 'custom-select-choice-btn',
                                dataAttributes: {
                                  'data-option-id': opt.id,
                                  'data-choice-value': choice.value,
                                },
                              }))}
                            />
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {boolOpts.length > 0 ? (
                      <div data-slot="model-config-section-booleans" className="space-y-1.5">
                        {boolOpts.map((opt) => {
                          const checked = Boolean(opt.currentBool);
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="switch"
                              aria-checked={checked}
                              disabled={busyOptionId === opt.id}
                              data-slot="config-bool-switch"
                              data-option-id={opt.id}
                              onClick={() => void commitPartialPatch(opt, !checked)}
                              className="flex w-full items-center justify-between rounded-md py-0.5 text-left tx-fast cursor-pointer hover:text-foreground disabled:opacity-55"
                            >
                              <span className="text-[12px] text-foreground/85">{opt.name}</span>
                              <span
                                className={cn(
                                  'inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors',
                                  checked
                                    ? 'justify-end bg-primary'
                                    : 'justify-start bg-muted-foreground/30',
                                )}
                              >
                                <span className="size-3 rounded-full bg-card shadow-xs" />
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* 2D. 最底极简即时搜索 & 键盘导引条（静默态柔和显示当前模型名 + [↑↓] [↵] 键帽） */}
                <div
                  data-slot="model-config-footer-bar"
                  className="flex h-10 shrink-0 items-center justify-between gap-2 border-t border-border/50 px-4"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={query}
                      onChange={(e) => {
                        setActivePane('models');
                        setQuery(e.target.value);
                      }}
                      onFocus={() => setActivePane('models')}
                      placeholder={
                        activeChoice?.label ||
                        triggerSummary.model ||
                        t('modelConfig.searchPlaceholder')
                      }
                      aria-label={t('modelConfig.searchAriaLabel')}
                      data-slot="model-config-search-input"
                      className="w-full min-w-0 bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground/75 outline-none select-text"
                    />
                    {query ? (
                      <button
                        type="button"
                        aria-label={t('modelConfig.clearSearchAriaLabel')}
                        onClick={() => {
                          setQuery('');
                          searchInputRef.current?.focus();
                        }}
                        className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                      >
                        <X className="size-3" strokeWidth={2} />
                      </button>
                    ) : null}
                  </div>

                  <div
                    aria-hidden="true"
                    data-slot="model-config-kbd-hints"
                    className="flex shrink-0 items-center gap-1"
                  >
                    <kbd className="inline-flex h-5 min-w-6 items-center justify-center rounded-sm border border-border/70 bg-muted/40 px-1 font-mono text-[10px] leading-none text-muted-foreground">
                      ↑↓
                    </kbd>
                    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-sm border border-border/70 bg-muted/40 px-1 font-mono text-[10px] leading-none text-muted-foreground">
                      ↵
                    </kbd>
                  </div>
                </div>
              </div>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
};
ModelConfigPopover.displayName = 'ModelConfigPopover';
