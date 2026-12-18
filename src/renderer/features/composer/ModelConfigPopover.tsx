/**
 * `[Renderer]` 对话与欢迎态复用的双栏模型与思考档位配置 Popover 组件。
 *
 * @remarks
 * 对应设计与故障复盘见 `design/0019`、`design/0026`、`design/0030`、`spec/0008` 与 `incidents/0008`。
 */

import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import {
  ArrowRight,
  Check,
  ChevronDown,
  KeyRound,
  Loader2,
  Settings,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  accountScopeKey,
  normalizeAccountId,
  type HarnessAccountSummary__Output,
} from '@shared/types/index';
import { ModelBrandIcon } from '@/components/icons/index';
import {
  PopoverActionRow,
  PopoverSearchRow,
  PopoverSectionLabel,
} from '@/components/ui/headless-popover';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { useUsageStore } from '@/stores/usage.store';
import { ProviderBrandBadge } from './ProviderSelectorPopover';
import {
  filterVisibleProviders,
  formatEffortTriggerLabel,
  formatModelTriggerSummary,
  partitionProvidersByReadiness,
  protoConfigOptionsToSessionConfigOptions,
  resolveEffectiveEffortOption,
  splitCompositeModelValue,
  type SessionConfigChoice,
  type NamedProviderEntry,
  type PartialSessionConfigPatch,
  type SessionConfigOption,
} from './providerCatalog';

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
  /** 当前活跃具名 Provider 元信息。 */
  provider: NamedProviderEntry;
  /** 合并进同一选项框内的候选 Provider 列表；传入后以左右 Master-Detail 双栏呈现。 */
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
  /** 点击未就绪 Provider「设置」入口时触发。 */
  onOpenSettings?: () => void;
  /** 当前生效配置项集合（空数组时展示就绪引导态）。 */
  configOptions: readonly SessionConfigOption[];
  /** 可选外部模型名兜底（如会话摘要已记录 `modelId` 但配置选项尚未加载）。 */
  fallbackModelLabel?: string;
  /**
   * 局部单项变更回调：严格只提交用户点击的那 1 项配置补丁（遵循 `incidents/0008`）。
   */
  onChangeOption?: (patch: PartialSessionConfigPatch) => Promise<void> | void;
  /** 受控初始展开状态（单测用）。 */
  defaultOpen?: boolean;
  /** 当前所选智能体是否正在后台预热探测模型列表与思考深度（欢迎态）。 */
  warmingUp?: boolean;
  /** 是否禁用交互。 */
  disabled?: boolean;
  /** 追加至触发胶囊的类名。 */
  className?: string;
}

// ==============================
// 私有能力徽标映射与模型副文解析
// ==============================

const CAPABILITY_BADGES: ReadonlyArray<{
  readonly key: keyof NamedProviderEntry['capabilities'];
  readonly label: string;
}> = [
  { key: 'supportsPlan', label: '执行计划' },
  { key: 'supportsElicitation', label: '表单与补充确认' },
  { key: 'supportsMultimodalImage', label: '图片理解' },
  { key: 'supportsSteer', label: '运行中纠偏' },
  { key: 'supportsFollowUp', label: '任务排队' },
  { key: 'supportsCheckpointUndo', label: '检查点回退' },
];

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

// ==============================
// v3 模型能力键、标签与检索高亮
// ==============================

type ModelCapKey = 'reasoning' | 'vision' | 'attachment';

const MODEL_CAP_LABELS: Record<ModelCapKey, string> = {
  reasoning: '推理',
  vision: '视觉',
  attachment: '附件',
};

function readModelCaps(choice: SessionConfigChoice): Record<ModelCapKey, boolean> {
  return {
    reasoning: Boolean(choice.reasoning),
    vision: Boolean(
      choice.inputModalities?.some((modality) => modality.toLowerCase() === 'image'),
    ),
    attachment: Boolean(choice.attachment),
  };
}

function renderHighlightedLabel(label: string, query: string): React.ReactNode {
  const keyword = query.trim();
  if (!keyword) return label;
  const index = label.toLowerCase().indexOf(keyword.toLowerCase());
  if (index < 0) return label;
  return (
    <>
      {label.slice(0, index)}
      <span className="text-primary">{label.slice(index, index + keyword.length)}</span>
      {label.slice(index + keyword.length)}
    </>
  );
}

// ==============================
// 导出 Master-Detail 双栏模型配置面板组件
// ==============================

/**
 * `[Renderer]` ProKit 风格左右 Master-Detail 智能体与模型配置弹出面板（`@base-ui/react/popover`）。
 *
 * @remarks
 * - **单一触发胶囊**：收口智能体品牌图标、当前模型、思考深度微标与极速闪电指示；
 * - **v3 骨架（`640px` = `56px` 图标轨 + `316px` 列表 + 详解栏 + 跨列底栏）**：
 *   - 左轨：纯图标智能体磁贴（名称走 `title` / `aria-label`），选中态柔和浅底 + 左侧 `2px` 独立直条导引；
 *   - 中列：智能体抬头 + 检索（命中高亮 + 计数）+ 能力筛选胶囊（带计数、多选取交集）+ 厂商分组模型行（行间滑板高亮）；
 *     右栏为详解栏（一句话用途 / 上下文刻度条 / 能力标签）或状态引导卡；底栏跨三列呈现「思考深度 / 极速 / 自定义单选 / 布尔开关」；
 * - **严守 `incidents/0004` 与 `incidents/0008`**：所有 Hook 置于顶层；每次仅提交单项局部 Patch，
 *   并通过 `(activeSessionKeyRef, requestGenRef)` 双向守卫防止快速切会话串台。
 */
export const ModelConfigPopover: React.FC<ModelConfigPopoverProps> = ({
  mode,
  sessionId = null,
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
  warmingUp = false,
  disabled = false,
  className,
}) => {
  const [open, setOpen] = React.useState(defaultOpen);
  const [previewProviderId, setPreviewProviderId] = React.useState<string | null>(null);
  const [previewAccountByProvider, setPreviewAccountByProvider] = React.useState<
    Record<string, string>
  >({});
  const [activePane, setActivePane] = React.useState<'providers' | 'models'>('models');
  const connectionHarnesses = useConnectionStore((s) => s.connection.harnesses);
  const snapshotsByProvider = useUsageStore((s) => s.snapshotsByProvider);
  const configOptions = React.useMemo(
    () =>
      allConfigOptions.filter(
        (option) =>
          !/^merge[_-]?(steering|follow[_-]?up)$/i.test(option.id) &&
          !(provider.harnessKind === 'HARNESS_KIND_PI' &&
            /^(steering_mode|follow_up_mode|auto_compaction)$/i.test(option.id)),
      ),
    [allConfigOptions, provider.harnessKind],
  );
  const [busyOptionId, setBusyOptionId] = React.useState<string | null>(null);
  const [errorText, setErrorText] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState('');
  const [capFilters, setCapFilters] = React.useState<readonly ModelCapKey[]>([]);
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

  const hasProviderRail = visibleProviders.length > 0;
  const isProviderReadOnly = readOnlyProvider ?? mode === 'chat';
  const needsAuth = provider.authStatus === 'auth_required';

  // 对话只读态下允许点击左侧其他智能体预览能力与跳转新开，默认聚焦当前锁定智能体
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
  }, [sessionKey]);

  // 弹层开启期间广播遮挡态保护原生 WebContentsView。
  React.useEffect(() => {
    if (!open) return;
    useUiStore.getState().setPopoverOpen(true);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [open]);

  // 预览不写入会话或草稿。按 (nodeId, providerId, authStatus, catalogRev) 独立缓存目录，
  // 切换目标时清空旧检索与焦点，迟到响应仅写回其自身缓存键（incidents/0008）。
  const connected = useConnectionStore((s) => s.connection.status === 'connected');
  const activeNodeKey = useConnectionStore(
    (s) => s.activeNodeId || s.connection.endpointAddress || 'default',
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
        const client = getVerdorClient();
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
    setCapFilters([]);
    setActiveChoiceValue(null);
  }, [providerId]);
  const effortOpt = React.useMemo(
    () => resolveEffectiveEffortOption(configOptions),
    [configOptions],
  );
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


  const triggerSummary = React.useMemo(
    () => formatModelTriggerSummary(configOptions, fallbackModelLabel),
    [configOptions, fallbackModelLabel],
  );

  // v3：模型列表的检索、能力筛选、厂商分组与当前高亮项
  const modelChoices = React.useMemo(() => modelOpt?.choices ?? [], [modelOpt]);

  const visibleChoices = React.useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return modelChoices.filter((choice) => {
      if (keyword) {
        const haystack = `${choice.label} ${choice.meta ?? ''} ${choice.providerId ?? ''}`.toLowerCase();
        if (!haystack.includes(keyword)) return false;
      }
      if (capFilters.length > 0) {
        const caps = readModelCaps(choice);
        if (!capFilters.every((key) => caps[key])) return false;
      }
      return true;
    });
  }, [capFilters, modelChoices, query]);

  const groupedChoices = React.useMemo(() => {
    const map = new Map<string, SessionConfigChoice[]>();
    for (const choice of visibleChoices) {
      const key = choice.providerId ?? '';
      const bucket = map.get(key);
      if (bucket) bucket.push(choice);
      else map.set(key, [choice]);
    }
    return [...map.entries()].map(([key, items]) => ({ key, label: key || null, items }));
  }, [visibleChoices]);

  const capCounts = React.useMemo(() => {
    const counts: Record<ModelCapKey, number> = { reasoning: 0, vision: 0, attachment: 0 };
    for (const choice of modelChoices) {
      const caps = readModelCaps(choice);
      (Object.keys(counts) as ModelCapKey[]).forEach((key) => {
        if (caps[key]) counts[key] += 1;
      });
    }
    return counts;
  }, [modelChoices]);

  const activeChoice = React.useMemo(() => {
    const preferred = activeChoiceValue ?? modelOpt?.currentValue ?? null;
    return visibleChoices.find((choice) => choice.value === preferred) ?? visibleChoices[0] ?? null;
  }, [activeChoiceValue, modelOpt?.currentValue, visibleChoices]);

  // 行间滑板：一块高亮板在行间滑动，取代逐行换底色
  const rowsRef = React.useRef<HTMLDivElement>(null);
  const plateRef = React.useRef<HTMLDivElement>(null);
  const rowRefs = React.useRef(new Map<string, HTMLButtonElement>());

  const syncPlate = React.useCallback(() => {
    const plate = plateRef.current;
    if (!plate) return;
    const row = activeChoice ? rowRefs.current.get(activeChoice.value) : undefined;
    if (!row) {
      plate.style.opacity = '0';
      return;
    }
    plate.style.opacity = '1';
    plate.style.height = `${row.offsetHeight}px`;
    plate.style.transform = `translateY(${row.offsetTop}px)`;
  }, [activeChoice]);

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
      // 对话态点选同值短路避免多余 RPC；欢迎态允许显式确认当前项并刷新持久化偏好
      if (mode === 'chat' && option.kind === 'select' && option.currentValue === nextValue) {
        return;
      }

      const targetSessionKey = activeSessionKeyRef.current;
      const gen = ++requestGenRef.current;
      setBusyOptionId(option.id);
      setErrorText(null);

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
        setErrorText(err instanceof Error ? err.message : '更新配置失败');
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
    [disabled, isPreviewingOtherInChat, onChangeOption, provider.providerId],
  );

  const inspectedHarness = React.useMemo(() => {
    const pid = inspectedProvider.providerId.trim().toLowerCase();
    return (
      connectionHarnesses.find((h) => h.id.trim().toLowerCase() === pid) ?? null
    );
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

  const activeInspectedAccountLabel = React.useMemo(() => {
    const matched = inspectedAccounts.find(
      (a) => normalizeAccountId(a.accountId) === activeInspectedAccountId,
    );
    return matched?.label || (activeInspectedAccountId === 'default' ? '本机默认账号' : activeInspectedAccountId);
  }, [activeInspectedAccountId, inspectedAccounts]);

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
    [canSelectContinuationTarget, inspectedProvider, onSelectContinuationTarget],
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
        option.currentValue === choice.value &&
        onCancelPendingContinuation
      ) {
        onCancelPendingContinuation();
        setOpen(false);
        return;
      }
      void commitPartialPatch(option, choice.value);
    },
    [
      canSelectContinuationTarget,
      commitPartialPatch,
      handleSelectContinuationModel,
      isPreviewingOtherInChat,
      onCancelPendingContinuation,
      pendingContinuationTarget,
    ],
  );

  const handlePopupKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.nativeEvent?.isComposing || event.keyCode === 229) return;
      if (!hasProviderRail && !modelOpt?.choices?.length) return;

      if (event.key === 'Escape' && (query.trim() || capFilters.length > 0)) {
        event.preventDefault();
        event.stopPropagation();
        setQuery('');
        setCapFilters([]);
        return;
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
      capFilters.length,
      handleModelChoiceClick,
      hasProviderRail,
      inspectedProvider.providerId,
      isProviderReadOnly,
      modelOpt,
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

  return (
    <Popover.Root
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) {
          setPreviewProviderId(null);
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
        aria-label={`智能体与模型配置：${provider.displayName} · ${triggerSummary.model}${triggerSummary.meta ? ` · ${triggerSummary.meta}` : ''}`}
        className={cn(
          'inline-flex h-7 max-w-[240px] items-center gap-1.5 whitespace-nowrap rounded-md border border-border/80 bg-muted/45 px-2 text-[12px] text-foreground/90 tx-fast cursor-pointer hover:bg-accent disabled:pointer-events-none disabled:opacity-50 sm:max-w-[300px] sm:px-2.5',
          open && 'border-primary/50 bg-accent/80',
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
            title="需要完成登录"
          />
        ) : null}
        <span className="truncate font-medium text-foreground">
          {warmingUp && !triggerSummary.hydrated ? '正在获取模型…' : triggerSummary.model}
        </span>
        {warmingUp && !triggerSummary.hydrated ? (
          <Loader2
            data-slot="model-config-warmup-spinner"
            className="size-3 shrink-0 spin-slow text-primary"
            aria-label="正在获取可用模型"
          />
        ) : triggerSummary.meta ? (
          <span
            data-slot="model-config-meta-badge"
            className="hidden shrink-0 text-[11px] font-medium text-muted-foreground sm:inline"
          >
            {triggerSummary.meta}
          </span>
        ) : null}
        {triggerSummary.fast ? (
          <Zap
            data-slot="model-config-fast-icon"
            className="size-3 shrink-0 fill-amber text-amber"
            strokeWidth={1.75}
            aria-label="极速响应已开启"
          />
        ) : null}
        <ChevronDown className="size-3 shrink-0 opacity-60" strokeWidth={1.75} />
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
            data-slot="model-config-popover"
            data-layout="compact-headless"
            onKeyDown={handlePopupKeyDown}
            className="composer-baseui-popup popover-glass w-[min(372px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border)] p-1.5 text-[12px] text-popover-foreground outline-none select-none"
          >
            <div data-slot="model-config-layout" className="flex flex-col">
              {/* 1. 顶部紧凑横向智能体切换轨（选中项展开名称，未选仅展精致图标，零竖轨撞角） */}
              {hasProviderRail ? (
                <div
                  data-slot="unified-provider-section"
                  aria-label="智能体列表"
                  onMouseEnter={() => setActivePane('providers')}
                  className="flex items-center gap-1 overflow-x-auto rounded-lg bg-muted/45 p-1"
                >
                  {selectableProviders.map((item) => {
                    const isCurrent = item.providerId === provider.providerId;
                    const isInspected = item.providerId === inspectedProvider.providerId;
                    const isPendingTarget =
                      Boolean(pendingContinuationTarget) &&
                      pendingContinuationTarget?.providerId === item.providerId &&
                      !isCurrent;
                    const itemNeedsAuth = item.authStatus === 'auth_required';
                    return (
                      <button
                        key={item.providerId}
                        type="button"
                        data-slot="provider-option"
                        data-provider-id={item.providerId}
                        data-auth-status={itemNeedsAuth ? 'auth_required' : 'ready'}
                        data-selected={isInspected ? 'true' : 'false'}
                        data-pending-target={isPendingTarget ? 'true' : 'false'}
                        title={
                          isPendingTarget
                            ? `${item.displayName}（待切换）`
                            : isProviderReadOnly && isCurrent
                              ? `${item.displayName}（当前）`
                              : item.displayName
                        }
                        aria-label={
                          isPendingTarget
                            ? `${item.displayName}（待切换）`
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
                          'relative inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md tx-fast cursor-pointer',
                          isInspected
                            ? 'bg-card px-2.5 text-foreground shadow-2xs'
                            : 'w-7 text-foreground/80 hover:bg-accent/70 hover:text-foreground',
                        )}
                      >
                        <ProviderBrandBadge
                          providerId={item.providerId}
                          displayName={item.displayName}
                          harnessKind={item.harnessKind}
                          iconKey={item.iconKey}
                          size={14}
                        />
                        {isInspected ? (
                          <span className="max-w-[116px] truncate text-[11.5px] font-medium">
                            {item.displayName}
                          </span>
                        ) : null}
                        {isInspected && isProviderReadOnly && isCurrent && pendingContinuationTarget ? (
                          <span className="rounded-sm bg-muted px-1 py-0.5 text-[9.5px] font-medium text-muted-foreground">
                            当前
                          </span>
                        ) : isInspected && isPendingTarget ? (
                          <span className="rounded-sm bg-primary/12 px-1 py-0.5 text-[9.5px] font-medium text-primary">
                            待切换
                          </span>
                        ) : null}
                        {itemNeedsAuth ? (
                          <span
                            aria-label="需登录"
                            title="需登录"
                            className={cn(
                              'size-1.5 shrink-0 rounded-full bg-amber',
                              !isInspected && 'absolute top-1 right-1',
                            )}
                          />
                        ) : isProviderReadOnly && isCurrent && !isInspected ? (
                          <span
                            aria-hidden="true"
                            title="当前"
                            className="absolute right-1 bottom-1 size-1 rounded-full bg-primary"
                          />
                        ) : isPendingTarget && !isInspected ? (
                          <span
                            aria-hidden="true"
                            title="待切换"
                            className="absolute top-1 right-1 size-1.5 rounded-full bg-primary"
                          />
                        ) : null}
                      </button>
                    );
                  })}

                  <div className="ml-auto flex shrink-0 items-center gap-1 pl-1">
                    {warmingUp && !isPreviewingOtherInChat && configOptions.length > 0 ? (
                      <Loader2
                        data-slot="model-config-refreshing-badge"
                        className="size-3 spin-slow text-primary"
                        aria-label="刷新中"
                      />
                    ) : previewNeedsAuth ? (
                      <StatusMicroBadge tone="amber" appearance="soft">
                        需登录
                      </StatusMicroBadge>
                    ) : (
                      <StatusMicroBadge
                        tone="primary"
                        appearance="ghost"
                        icon={<Check className="size-2.5" strokeWidth={2.4} />}
                      >
                        已就绪
                      </StatusMicroBadge>
                    )}
                    {partitioned.unavailable.length > 0 && onOpenSettings ? (
                      <button
                        type="button"
                        data-slot="provider-install-more-action"
                        aria-label={`前往设置安装更多编码助手（还有 ${partitioned.unavailable.length} 款）`}
                        title={`安装更多编码助手（还有 ${partitioned.unavailable.length} 款）`}
                        onClick={() => {
                          setOpen(false);
                          onOpenSettings();
                        }}
                        className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground"
                      >
                        <Settings className="size-3.5" strokeWidth={1.75} />
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : (
                <PopoverSectionLabel
                  title={
                    <span className="inline-flex items-center gap-1.5">
                      <ProviderBrandBadge
                        providerId={inspectedProvider.providerId}
                        displayName={inspectedProvider.displayName}
                        harnessKind={inspectedProvider.harnessKind}
                        iconKey={inspectedProvider.iconKey}
                        size={13}
                      />
                      <span className="text-foreground/90">{inspectedProvider.displayName}</span>
                      {inspectedProvider.version ? (
                        <span className="font-mono text-[10.5px] text-muted-foreground/75 tabular">
                          {inspectedProvider.version}
                        </span>
                      ) : null}
                    </span>
                  }
                  trailing={
                    warmingUp && !isPreviewingOtherInChat && configOptions.length > 0 ? (
                      <Loader2
                        data-slot="model-config-refreshing-badge"
                        className="size-3 spin-slow text-primary"
                        aria-label="刷新中"
                      />
                    ) : previewNeedsAuth ? (
                      <StatusMicroBadge tone="amber" appearance="soft">
                        需登录
                      </StatusMicroBadge>
                    ) : (
                      <StatusMicroBadge
                        tone="primary"
                        appearance="ghost"
                        icon={<Check className="size-2.5" strokeWidth={2.4} />}
                      >
                        已就绪
                      </StatusMicroBadge>
                    )
                  }
                />
              )}

              {/* 1.5 多账号单行快速选号胶囊条（仅当当前查看引擎存在 >= 2 个启用账号时显示，单账号零噪音） */}
              {inspectedAccounts.length >= 2 ? (
                <div
                  data-slot="model-config-account-strip"
                  aria-label={`${inspectedProvider.displayName} 账号切换`}
                  className="mt-1.5 flex items-center gap-1 overflow-x-auto rounded-lg border border-border/60 bg-muted/35 p-1"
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
                                modelLabel: curChoice?.label || fallbackModelLabel || '当前模型',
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
                        }}
                        className={cn(
                          'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium tx-fast cursor-pointer',
                          isSelectedAcct
                            ? 'bg-card text-foreground shadow-2xs'
                            : isPendingAcct
                              ? 'bg-primary/12 text-primary'
                              : 'text-muted-foreground hover:bg-accent/70 hover:text-foreground',
                        )}
                      >
                        <span className="max-w-[100px] truncate">{acct.label || '本机默认账号'}</span>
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

              {errorText ? (
                <div
                  role="alert"
                  className="mt-1.5 rounded-lg bg-destructive/8 px-2.5 py-1.5 text-[11.5px] text-destructive"
                >
                  <ErrorMessage error={errorText} action="更新配置失败" />
                </div>
              ) : null}

              {/* 2. 主体模型搜索、轻量能力筛选与精炼单列列表 */}
              <div
                data-slot="model-config-list-pane"
                onMouseEnter={() => setActivePane('models')}
                className="flex min-h-0 flex-col"
              >
                {modelChoices.length >= 4 ? (
                  <div className="mt-1.5">
                    <PopoverSearchRow
                      value={query}
                      onChange={setQuery}
                      placeholder="搜索模型、厂商或用途…"
                      ariaLabel="搜索模型"
                      clearAriaLabel="清空模型搜索"
                      trailingSlot={
                        <>
                          {warmingUp && !isPreviewingOtherInChat && configOptions.length > 0 ? (
                            <Loader2
                              data-slot="model-config-refreshing-badge"
                              className="size-3 shrink-0 spin-slow text-primary"
                              aria-label="刷新中"
                            />
                          ) : null}
                          <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular">
                            {visibleChoices.length}
                          </span>
                        </>
                      }
                    />
                  </div>
                ) : null}

                {modelChoices.length >= 4 ? (
                  <div className="mt-1.5 flex flex-wrap gap-1 px-0.5">
                    {(Object.keys(MODEL_CAP_LABELS) as ModelCapKey[]).map((key) => {
                      const on = capFilters.includes(key);
                      return (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={on}
                          onClick={() =>
                            setCapFilters((prev) =>
                              prev.includes(key)
                                ? prev.filter((item) => item !== key)
                                : [...prev, key],
                            )
                          }
                          className={cn(
                            'inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[10.5px] tx-fast cursor-pointer',
                            on
                              ? 'bg-primary/12 text-primary'
                              : 'bg-muted/55 text-muted-foreground hover:text-foreground',
                          )}
                        >
                          <span>{MODEL_CAP_LABELS[key]}</span>
                          <span className="font-mono text-[10px] tabular opacity-75">
                            {capCounts[key]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {modelOpt && modelOpt.choices && modelOpt.choices.length > 0 ? (
                  <div
                    ref={rowsRef}
                    onScroll={syncRowsFade}
                    style={
                      rowsFade
                        ? {
                            maskImage:
                              'linear-gradient(to bottom, black calc(100% - 20px), transparent)',
                          }
                        : undefined
                    }
                    className="relative mt-1 max-h-[248px] overflow-y-auto"
                  >
                    <div
                      ref={plateRef}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-0 rounded-md bg-accent/55 opacity-0 transition-[transform,height,opacity] duration-150"
                    />

                    {visibleChoices.length > 0 ? (
                      <div data-slot="model-config-section-model" className="space-y-0.5">
                        {groupedChoices.map((group) => (
                          <React.Fragment key={group.key || '__default__'}>
                            {group.label ? (
                              <div className="px-2 pt-2 pb-0.5 text-[10.5px] font-medium tracking-[0.06em] text-muted-foreground uppercase">
                                {group.label}
                              </div>
                            ) : null}
                            {group.items.map((choice) => {
                              const selected =
                                !isPreviewingOtherInChat && modelOpt.currentValue === choice.value;
                              const isPendingModel =
                                isPreviewingOtherInChat &&
                                pendingContinuationTarget?.providerId ===
                                  inspectedProvider.providerId &&
                                (pendingContinuationTarget.modelValue === choice.value ||
                                  pendingContinuationTarget.modelId === choice.value);
                              const isBusy =
                                !isPreviewingOtherInChat && busyOptionId === modelOpt.id;
                              const rowDisabled = isPreviewingOtherInChat
                                ? !canSelectContinuationTarget
                                : isBusy;
                              const { contextBadge, subtitle } = splitModelChoiceMeta(choice.meta);
                              const caps = readModelCaps(choice);
                              return (
                                <button
                                  key={choice.value}
                                  ref={(node) => {
                                    if (node) {
                                      rowRefs.current.set(choice.value, node);
                                    } else {
                                      rowRefs.current.delete(choice.value);
                                    }
                                  }}
                                  type="button"
                                  disabled={rowDisabled}
                                  data-slot="model-choice-row"
                                  data-selected={selected ? 'true' : 'false'}
                                  data-continuation-selectable={
                                    canSelectContinuationTarget ? 'true' : 'false'
                                  }
                                  data-pending-target={isPendingModel ? 'true' : 'false'}
                                  title={subtitle || choice.label}
                                  onMouseEnter={() => setActiveChoiceValue(choice.value)}
                                  onFocus={() => setActiveChoiceValue(choice.value)}
                                  onClick={() => handleModelChoiceClick(modelOpt, choice)}
                                  className={cn(
                                    'relative flex h-[34px] w-full items-center gap-2 rounded-md px-2 text-left tx-fast cursor-pointer disabled:opacity-60',
                                    isPreviewingOtherInChat &&
                                      !canSelectContinuationTarget &&
                                      'disabled:cursor-default disabled:opacity-100',
                                    selected || isPendingModel
                                      ? 'bg-primary/10 text-foreground'
                                      : 'text-foreground/90',
                                  )}
                                >
                                  <ModelBrandIcon
                                    modelId={choice.value}
                                    modelProvider={choice.providerId}
                                    size={14}
                                  />
                                  <span
                                    className={cn(
                                      'min-w-0 flex-1 truncate text-[12px]',
                                      selected ? 'font-semibold' : 'font-medium',
                                    )}
                                  >
                                    {renderHighlightedLabel(choice.label, query)}
                                  </span>
                                  <span
                                    className="flex shrink-0 items-center gap-[3px]"
                                    aria-hidden="true"
                                  >
                                    {(Object.keys(MODEL_CAP_LABELS) as ModelCapKey[]).map((key) => (
                                      <span
                                        key={key}
                                        className={cn(
                                          'size-[4.5px] rounded-full',
                                          caps[key] ? 'bg-lapis' : 'bg-muted',
                                        )}
                                      />
                                    ))}
                                  </span>
                                  <span className="w-9 shrink-0 text-right font-mono text-[10.5px] text-muted-foreground/85 tabular">
                                    {contextBadge ?? '—'}
                                  </span>
                                  {isBusy && selected ? (
                                    <Loader2 className="size-3.5 shrink-0 spin-slow text-primary" />
                                  ) : selected ? (
                                    <Check
                                      className="size-3.5 shrink-0 text-primary"
                                      strokeWidth={2.25}
                                    />
                                  ) : (
                                    <span className="size-3.5 shrink-0" aria-hidden="true" />
                                  )}
                                </button>
                              );
                            })}
                          </React.Fragment>
                        ))}
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-2 px-3 py-5 text-center text-[11.5px] text-muted-foreground">
                        <span>
                          {capFilters.length > 0
                            ? `没有模型同时满足 ${capFilters
                                .map((key) => MODEL_CAP_LABELS[key])
                                .join(' + ')}`
                            : `没有模型匹配「${query.trim()}」`}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setQuery('');
                            setCapFilters([]);
                          }}
                          className="rounded-md bg-muted/60 px-2 py-1 text-[11px] text-foreground/85 tx-fast cursor-pointer hover:bg-accent"
                        >
                          清除筛选
                        </button>
                      </div>
                    )}
                  </div>
                ) : isPreviewingOtherInChat ? (
                  <div
                    role="status"
                    data-slot="preview-catalog-status"
                    className="flex items-center justify-center gap-1.5 px-3 py-4 text-center text-[11.5px] text-muted-foreground"
                  >
                    {previewNeedsAuth ? (
                      <span>登录后查看模型</span>
                    ) : previewLoading ? (
                      <>
                        <Loader2
                          className="size-3 shrink-0 spin-slow text-primary"
                          aria-hidden="true"
                        />
                        <span>正在获取 {inspectedProvider.displayName} 的模型…</span>
                      </>
                    ) : previewFailed || connected ? (
                      <button
                        type="button"
                        data-slot="preview-retry-btn"
                        onClick={handleRetryPreviewCatalog}
                        className="rounded-md px-2 py-1 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                      >
                        暂时无法获取模型 · 重试
                      </button>
                    ) : (
                      <span>暂时无法获取模型 · 重试</span>
                    )}
                  </div>
                ) : needsAuth && configOptions.length === 0 ? (
                  <div
                    data-slot="model-config-pending-hydrate"
                    className="mt-1.5 space-y-2 rounded-lg bg-amber/10 p-3"
                  >
                    <div className="flex items-start gap-2">
                      <KeyRound className="mt-0.5 size-3.5 shrink-0 text-amber" strokeWidth={1.8} />
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-[12px] font-medium text-foreground">需要完成账号登录</div>
                        <p className="text-[11px] leading-relaxed text-muted-foreground">
                          已选中 {provider.displayName}，发送首条消息时将自动引导登录并载入模型。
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
                        icon={<Settings className="size-3.5 text-muted-foreground" strokeWidth={1.75} />}
                      >
                        前往设置查看配置
                      </PopoverActionRow>
                    ) : null}
                  </div>
                ) : warmingUp && configOptions.length === 0 ? (
                  <div
                    data-slot="model-config-warming-up"
                    className="mt-1.5 flex items-center gap-2 rounded-lg bg-muted/45 px-3 py-3 text-[11.5px] text-muted-foreground"
                  >
                    <Loader2 className="size-3.5 shrink-0 spin-slow text-primary" strokeWidth={1.75} />
                    <span>正在从 {provider.displayName} 获取可用模型…</span>
                  </div>
                ) : configOptions.length === 0 ? (
                  <div
                    data-slot="model-config-pending-hydrate"
                    className="mt-1.5 space-y-2 rounded-lg bg-muted/45 p-3"
                  >
                    <div className="flex items-start gap-2">
                      <Sparkles className="mt-0.5 size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-[12px] font-medium text-foreground">
                          {provider.displayName} · 默认模型
                        </div>
                        <p className="text-[11px] leading-relaxed text-muted-foreground">
                          发送首条消息连接后，即可切换具体模型与思考深度。
                        </p>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>

              {/* 3. 对话中浏览其他智能体时的轻量引导与新建入口 */}
              {isPreviewingOtherInChat ? (
                <div
                  data-slot={
                    canSelectContinuationTarget
                      ? 'provider-continuation-card'
                      : 'provider-readonly-card'
                  }
                  className="mt-1.5 space-y-2 rounded-lg bg-muted/45 p-2.5"
                >
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    {canSelectContinuationTarget
                      ? `点选上方模型即可切换至「${inspectedProvider.displayName}」继续当前对话，确认前不会发送任何内容。`
                      : `当前对话已绑定「${provider.displayName}」，如需改用「${inspectedProvider.displayName}」可新建对话。`}
                  </p>
                  <div data-slot="provider-capability-matrix" className="flex flex-wrap gap-1">
                    {CAPABILITY_BADGES.filter(({ key }) =>
                      Boolean(inspectedProvider.capabilities[key]),
                    ).map(({ key, label }) => (
                      <span
                        key={key}
                        className="rounded-sm bg-background/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground"
                      >
                        {label}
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
                      className="bg-primary/10 text-primary hover:bg-primary/16 hover:text-primary"
                      trailing={<ArrowRight className="size-3.5" strokeWidth={1.75} />}
                    >
                      换用 {inspectedProvider.displayName} 新建对话
                    </PopoverActionRow>
                  ) : null}
                </div>
              ) : null}

              {/* 4. 底部同心内嵌参数区（思考深度 / 极速 / 自定义单选 / 布尔开关，与顶轨严格等宽对齐） */}
              {hasBottomControls ? (
                <div
                  data-slot="model-config-section-effort-speed"
                  className="mt-1.5 space-y-2 rounded-lg bg-muted/45 px-2.5 py-2"
                >
                  {effortOpt?.choices?.length || speedOpt?.choices?.length ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {effortOpt && effortOpt.choices && effortOpt.choices.length > 0 ? (
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="shrink-0 text-[11px] font-medium text-muted-foreground">
                            思考深度
                          </span>
                          <SegmentedControl
                            role="radiogroup"
                            tone="surface"
                            size="xs"
                            ariaLabel="思考深度"
                            value={effortOpt.currentValue}
                            disabled={busyOptionId === effortOpt.id}
                            onChange={(next) => void commitPartialPatch(effortOpt, next)}
                            className="min-w-0 gap-0.5"
                            itemClassName="shrink-0 rounded-md"
                            activeIndicatorClassName="bg-primary shadow-none ring-0"
                            activeTextClassName="font-semibold text-primary-foreground"
                            options={effortOpt.choices.map((choice) => {
                              const hasDistinctMax =
                                effortOpt.choices?.some((c) => c.value === 'max') ?? false;
                              const displayEffort =
                                choice.value === 'xhigh' && hasDistinctMax
                                  ? 'XHigh'
                                  : formatEffortTriggerLabel(choice.value, choice.label) ||
                                    choice.label;
                              return {
                                value: choice.value,
                                label: displayEffort,
                                dataSlot: 'effort-choice-btn',
                              };
                            })}
                          />
                        </div>
                      ) : null}

                      {speedOpt && speedOpt.choices && speedOpt.choices.length > 0 ? (() => {
                        const fastChoice = speedOpt.choices.find((c) =>
                          /fast|极速|快/i.test(`${c.value} ${c.label}`),
                        );
                        const normalChoice = speedOpt.choices.find((c) => c !== fastChoice);
                        if (fastChoice && normalChoice && speedOpt.choices.length === 2) {
                          const isFastActive = speedOpt.currentValue === fastChoice.value;
                          return (
                            <button
                              type="button"
                              role="switch"
                              aria-checked={isFastActive}
                              aria-label="极速响应"
                              title={isFastActive ? '极速响应已开启（点击切回标准）' : '开启极速响应'}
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
                                'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium tx-fast cursor-pointer disabled:opacity-55',
                                isFastActive
                                  ? 'bg-amber/14 text-amber'
                                  : 'bg-background/75 text-muted-foreground hover:text-foreground',
                              )}
                            >
                              <Zap
                                className={cn(
                                  'size-3 shrink-0',
                                  isFastActive ? 'fill-amber text-amber' : 'text-muted-foreground',
                                )}
                                strokeWidth={1.9}
                                aria-hidden="true"
                              />
                              <span>Fast</span>
                              <span
                                aria-hidden="true"
                                data-slot="speed-switch-track"
                                className={cn(
                                  'inline-flex h-3.5 w-6 shrink-0 items-center rounded-full p-0.5 transition-colors',
                                  isFastActive ? 'justify-end bg-amber' : 'justify-start bg-muted',
                                )}
                              >
                                <span className="size-2.5 rounded-full bg-card shadow-2xs" />
                              </span>
                            </button>
                          );
                        }
                        return (
                          <SegmentedControl
                            role="radiogroup"
                            tone="surface"
                            size="xs"
                            ariaLabel="响应速度"
                            value={speedOpt.currentValue}
                            disabled={busyOptionId === speedOpt.id}
                            onChange={(next) => void commitPartialPatch(speedOpt, next)}
                            className="shrink-0"
                            itemClassName="gap-0.5 rounded-md"
                            options={speedOpt.choices.map((choice) => {
                              const isFastChoice =
                                /fast|极速|快/i.test(`${choice.value} ${choice.label}`);
                              return {
                                value: choice.value,
                                dataSlot: 'speed-choice-btn',
                                label: (
                                  <>
                                    {isFastChoice ? (
                                      <Zap
                                        className="size-2.5 text-amber"
                                        strokeWidth={2}
                                        aria-hidden="true"
                                      />
                                    ) : null}
                                    <span>{choice.label}</span>
                                  </>
                                ),
                              };
                            })}
                          />
                        );
                      })() : null}
                    </div>
                  ) : null}

                  {/* 自定义单选策略项 */}
                  {customSelectOpts.length > 0 ? (
                    <div
                      data-slot="model-config-section-custom-selects"
                      className="space-y-1.5"
                    >
                      {customSelectOpts.map((opt) => (
                        <div key={opt.id} className="flex items-center justify-between gap-2">
                          <span className="shrink-0 text-[11px] font-medium text-muted-foreground">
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

                  {/* 布尔开关 */}
                  {boolOpts.length > 0 ? (
                    <div
                      data-slot="model-config-section-booleans"
                      className="space-y-1.5"
                    >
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
                            className="flex w-full items-center justify-between rounded-md px-0.5 py-0.5 text-left tx-fast cursor-pointer hover:text-foreground disabled:opacity-55"
                          >
                            <span className="text-[11.5px] text-foreground/90">{opt.name}</span>
                            <span
                              className={cn(
                                'inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors',
                                checked ? 'justify-end bg-primary' : 'justify-start bg-muted',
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
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
};
ModelConfigPopover.displayName = 'ModelConfigPopover';
