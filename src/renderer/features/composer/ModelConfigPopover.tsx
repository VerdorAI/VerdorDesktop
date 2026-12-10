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
  Search,
  Settings,
  Sparkles,
  Zap,
} from 'lucide-react';
import { ModelBrandIcon } from '@/components/icons/index';
import { StatusMicroBadge, StatusSpine } from '@/components/ui/status-badge';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { ProviderBrandBadge } from './ProviderSelectorPopover';
import {
  filterVisibleProviders,
  formatContextBadgeText,
  formatEffortTriggerLabel,
  formatModelTriggerSummary,
  partitionProvidersByReadiness,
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
  onForkToWelcome,
  onOpenSettings,
  configOptions,
  fallbackModelLabel,
  onChangeOption,
  defaultOpen = false,
  warmingUp = false,
  disabled = false,
  className,
}) => {
  const [open, setOpen] = React.useState(defaultOpen);
  const [showUnavailable, setShowUnavailable] = React.useState(false);
  const [previewProviderId, setPreviewProviderId] = React.useState<string | null>(null);
  const [activePane, setActivePane] = React.useState<'providers' | 'models'>('models');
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

  const modelOpt = React.useMemo(
    () => configOptions.find((o) => o.category === 'model') ?? null,
    [configOptions],
  );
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

  const maxContextWindow = React.useMemo(
    () => modelChoices.reduce((max, choice) => Math.max(max, choice.contextWindow ?? 0), 0),
    [modelChoices],
  );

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
      if (disabled || !onChangeOption) return;
      if (option.kind === 'select' && option.currentValue === nextValue) {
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
    [disabled, onChangeOption, provider.providerId],
  );

  const handlePopupKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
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
        void commitPartialPatch(modelOpt, activeChoice.value);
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
      commitPartialPatch,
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
          setShowUnavailable(false);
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
            data-layout="icon-rail-list-detail"
            onKeyDown={handlePopupKeyDown}
            className={cn(
              'composer-baseui-popup popover-glass overflow-hidden rounded-xl border text-[12.5px] text-popover-foreground outline-none select-none',
              hasProviderRail
                ? 'w-[min(640px,calc(100vw-24px))]'
                : 'w-[min(420px,calc(100vw-24px))]',
            )}
          >
            <div
              data-slot="model-config-layout"
              className={cn(
                'grid max-h-[min(468px,76vh)] grid-cols-1 grid-rows-[minmax(0,1fr)_auto] overflow-hidden',
                hasProviderRail
                  ? 'sm:grid-cols-[56px_316px_minmax(0,1fr)]'
                  : 'sm:grid-cols-[316px_minmax(0,1fr)]',
              )}
            >
              {/* 左轨：56px 纯图标智能体轨（v3） */}
              {hasProviderRail ? (
                <aside
                  data-slot="unified-provider-section"
                  aria-label="智能体列表"
                  onMouseEnter={() => setActivePane('providers')}
                  className="flex min-h-0 shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--popover-hairline)] bg-[var(--popover-rail)] px-2 py-2 sm:flex-col sm:overflow-x-visible sm:border-r sm:border-b-0 sm:px-0"
                >
                  {selectableProviders.map((item) => {
                    const isCurrent = item.providerId === provider.providerId;
                    const isInspected = item.providerId === inspectedProvider.providerId;
                    const itemNeedsAuth = item.authStatus === 'auth_required';
                    return (
                      <button
                        key={item.providerId}
                        type="button"
                        data-slot="provider-option"
                        data-provider-id={item.providerId}
                        data-auth-status={itemNeedsAuth ? 'auth_required' : 'ready'}
                        data-selected={isInspected ? 'true' : 'false'}
                        title={item.displayName}
                        aria-label={item.displayName}
                        onClick={() => {
                          setActivePane('providers');
                          if (isProviderReadOnly) {
                            setPreviewProviderId(item.providerId);
                          } else {
                            onSelectProvider?.(item);
                          }
                        }}
                        className={cn(
                          'relative grid size-8 shrink-0 place-items-center rounded-md tx-fast cursor-pointer',
                          isInspected
                            ? 'bg-accent/90 text-foreground'
                            : 'text-foreground/80 hover:bg-accent/50 hover:text-foreground',
                        )}
                      >
                        <StatusSpine
                          tone={isInspected ? (itemNeedsAuth ? 'amber' : 'primary') : 'none'}
                          className="top-1.5 bottom-1.5"
                        />
                        <ProviderBrandBadge
                          providerId={item.providerId}
                          displayName={item.displayName}
                          harnessKind={item.harnessKind}
                          size={16}
                        />
                        {itemNeedsAuth ? (
                          <span
                            aria-label="需登录"
                            title="需登录"
                            className="absolute top-1 right-1 size-1.5 rounded-full bg-amber"
                          />
                        ) : isProviderReadOnly && isCurrent ? (
                          <span
                            aria-hidden="true"
                            title="当前会话"
                            className="absolute right-1 bottom-1 size-1 rounded-full bg-primary"
                          />
                        ) : null}
                      </button>
                    );
                  })}

                  {partitioned.unavailable.length > 0 ? (
                    <>
                      <span
                        aria-hidden="true"
                        className="hidden h-px w-4 shrink-0 bg-[var(--popover-hairline)] sm:block"
                      />
                      <button
                        type="button"
                        data-slot="provider-unavailable-toggle"
                        aria-expanded={showUnavailable}
                        aria-label={`未检测到 (${partitioned.unavailable.length})`}
                        title={`未检测到 (${partitioned.unavailable.length})`}
                        onClick={() => setShowUnavailable((prev) => !prev)}
                        className={cn(
                          'grid size-8 shrink-0 place-items-center rounded-md font-mono text-[11px] tabular tx-fast cursor-pointer',
                          showUnavailable
                            ? 'bg-accent/90 text-foreground'
                            : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                        )}
                      >
                        {partitioned.unavailable.length}
                      </button>
                    </>
                  ) : null}
                </aside>
              ) : null}

              {/* 中列：智能体抬头 + 检索 + 能力筛选 + 模型列表（v3） */}
              <div
                data-slot="model-config-list-pane"
                onMouseEnter={() => setActivePane('models')}
                className="flex min-h-0 min-w-0 flex-col overflow-hidden border-b border-[var(--popover-hairline)] sm:border-r sm:border-b-0"
              >
                {/* 顶栏：单行极简智能体名 + 版本号 */}
                                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--popover-hairline)] px-3.5 py-2.5">
                                  <div className="flex min-w-0 items-center gap-2">
                                    {!hasProviderRail ? (
                                      <ProviderBrandBadge
                                        providerId={inspectedProvider.providerId}
                                        displayName={inspectedProvider.displayName}
                                        harnessKind={inspectedProvider.harnessKind}
                                        size={16}
                                      />
                                    ) : null}
                                    <span className="truncate text-[13px] font-semibold tracking-[-0.01em] text-foreground">
                                      {inspectedProvider.displayName}
                                    </span>
                                    {inspectedProvider.version ? (
                                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground/80 tabular">
                                        {inspectedProvider.version}
                                      </span>
                                    ) : null}
                                  </div>
                                  {inspectedProvider.authStatus === 'auth_required' ? (
                                    <StatusMicroBadge
                                      tone="amber"
                                      icon={<KeyRound className="size-[10px]" strokeWidth={2} />}
                                    >
                                      需登录
                                    </StatusMicroBadge>
                                  ) : warmingUp && !isPreviewingOtherInChat && configOptions.length > 0 ? (
                                    <StatusMicroBadge
                                      data-slot="model-config-refreshing-badge"
                                      tone="primary"
                                      icon={<Loader2 className="size-[10px] spin-slow" />}
                                    >
                                      刷新中
                                    </StatusMicroBadge>
                                  ) : isProviderReadOnly && !isPreviewingOtherInChat ? (
                                    <StatusMicroBadge tone="muted">当前会话</StatusMicroBadge>
                                  ) : (
                                    <StatusMicroBadge
                                      tone="primary"
                                      icon={<Check className="size-[10px]" strokeWidth={2.4} />}
                                    >
                                      已就绪
                                    </StatusMicroBadge>
                                  )}
                                </div>

                
                {errorText ? (
                                  <div
                                    role="alert"
                                    className="shrink-0 border-b border-destructive/25 bg-destructive/8 px-3.5 py-2 text-[11.5px] text-destructive"
                                  >
                                    {errorText}
                                  </div>
                                ) : null}

                
                <div className="flex h-9 shrink-0 items-center gap-2 border-b border-[var(--popover-hairline)] px-3">
                  <Search className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                  <input
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="搜索模型、厂商或用途…"
                    aria-label="搜索模型"
                    className="min-w-0 flex-1 bg-transparent text-[12.5px] text-foreground outline-none placeholder:text-muted-foreground select-text"
                  />
                  <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular">
                    {visibleChoices.length}
                  </span>
                </div>

                {modelChoices.length > 0 ? (
                  <div className="flex shrink-0 flex-wrap gap-1 px-3 pt-2 pb-1">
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
                            'inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11px] tx-fast cursor-pointer',
                            on
                              ? 'bg-primary/12 text-primary'
                              : 'bg-muted/60 text-muted-foreground hover:text-foreground',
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
                  className="relative min-h-0 flex-1 overflow-y-auto px-1.5 pt-1 pb-2"
                >
                  <div
                    ref={plateRef}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 rounded-lg bg-accent/55 opacity-0 transition-[transform,height,opacity] duration-150"
                  />

                  {modelOpt && modelOpt.choices && modelOpt.choices.length > 0 ? (
                    visibleChoices.length > 0 ? (
                      <div data-slot="model-config-section-model">
                        {groupedChoices.map((group) => (
                          <React.Fragment key={group.key || '__default__'}>
                            {group.label ? (
                              <div className="px-2 pt-2 pb-1 text-[10.5px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
                                {group.label}
                              </div>
                            ) : null}
                            {group.items.map((choice) => {
                              const selected = modelOpt.currentValue === choice.value;
                              const isBusy = busyOptionId === modelOpt.id;
                              const { contextBadge } = splitModelChoiceMeta(choice.meta);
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
                                  disabled={isBusy}
                                  data-slot="model-choice-row"
                                  data-selected={selected ? 'true' : 'false'}
                                  onMouseEnter={() => setActiveChoiceValue(choice.value)}
                                  onFocus={() => setActiveChoiceValue(choice.value)}
                                  onClick={() => void commitPartialPatch(modelOpt, choice.value)}
                                  className={cn(
                                    'relative flex h-[34px] w-full items-center gap-2 rounded-lg px-2 text-left tx-fast cursor-pointer disabled:opacity-60',
                                    selected ? 'text-foreground' : 'text-foreground/90',
                                  )}
                                >
                                  <StatusSpine
                                    tone={selected ? 'primary' : 'none'}
                                    className="top-2 bottom-2"
                                  />
                                  <ModelBrandIcon
                                    modelId={choice.value}
                                    modelProvider={choice.providerId}
                                    size={14}
                                  />
                                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">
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
                                          'size-[5px] rounded-full',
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
                      <div className="flex flex-col items-center gap-2 px-3 py-6 text-center text-[12px] text-muted-foreground">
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
                          className="rounded-md bg-muted/60 px-2 py-1 text-[11.5px] text-foreground/85 tx-fast cursor-pointer hover:bg-accent"
                        >
                          清除筛选
                        </button>
                      </div>
                    )
                  ) : null}

                  {showUnavailable && partitioned.unavailable.length > 0 ? (
                    <div
                      data-slot="provider-group-unavailable"
                      className="mt-1 border-t border-[var(--popover-hairline)] pt-1.5"
                    >
                      <div className="px-2 pb-1 text-[10.5px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
                        未检测到
                      </div>
                      <div className="mt-0.5 space-y-0.5">
                                                  {partitioned.unavailable.map((item) => (
                                                    <div
                                                      key={item.providerId}
                                                      data-slot="provider-option-unavailable"
                                                      data-provider-id={item.providerId}
                                                      className="rounded-lg px-2 py-1.5 opacity-65"
                                                    >
                                                      <div className="flex items-center justify-between gap-1.5">
                                                        <span className="flex min-w-0 items-center gap-1.5">
                                                          <ProviderBrandBadge
                                                            providerId={item.providerId}
                                                            displayName={item.displayName}
                                                            harnessKind={item.harnessKind}
                                                            size={14}
                                                          />
                                                          <span className="truncate text-[11.5px] text-foreground">
                                                            {item.displayName}
                                                          </span>
                                                        </span>
                                                        {onOpenSettings ? (
                                                          <button
                                                            type="button"
                                                            onClick={() => {
                                                              setOpen(false);
                                                              onOpenSettings();
                                                            }}
                                                            aria-label={`配置 ${item.displayName}`}
                                                            className="shrink-0 text-primary hover:underline cursor-pointer"
                                                          >
                                                            <Settings className="size-3" strokeWidth={1.75} />
                                                          </button>
                                                        ) : null}
                                                      </div>
                                                      <div className="mt-0.5 truncate pl-5 text-[10px] text-muted-foreground">
                                                        {item.unavailableReason || '当前设备未检测到'}
                                                      </div>
                                                    </div>
                                                  ))}
                                                </div>
                    </div>
                  ) : null}
                </div>
              </div>

              {/* 右栏：详解栏（当前高亮模型）或状态引导卡（v3） */}
              <aside
                data-slot="model-config-explain-pane"
                className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-popover/65"
              >
                {isPreviewingOtherInChat ? (

                  <div data-slot="provider-readonly-card" className="space-y-3 px-1 py-1">
                    <p className="text-[12px] leading-relaxed text-muted-foreground">
                      当前对话已绑定「{provider.displayName}」。若需改用「
                      {inspectedProvider.displayName}」，可快速开启一段新对话。
                    </p>
                    <div data-slot="provider-capability-matrix" className="flex flex-wrap gap-1.5">
                      {CAPABILITY_BADGES.filter(({ key }) =>
                        Boolean(inspectedProvider.capabilities[key]),
                      ).map(({ key, label }) => (
                        <span
                          key={key}
                          className="rounded-sm bg-muted px-2 py-0.5 text-[11px] text-foreground/85"
                        >
                          {label}
                        </span>
                      ))}
                    </div>
                    {onForkToWelcome ? (
                      <button
                        type="button"
                        data-slot="provider-fork-action"
                        onClick={() => {
                          setOpen(false);
                          onForkToWelcome();
                        }}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-primary/35 bg-primary/12 px-3 py-2 text-[12px] font-medium text-primary tx-fast cursor-pointer hover:bg-primary/18"
                      >
                        <span>换用其他智能体新建对话</span>
                        <ArrowRight className="size-3.5" strokeWidth={1.75} />
                      </button>
                    ) : null}
                  </div>
                  
                ) : needsAuth && configOptions.length === 0 ? (

                  <div
                    data-slot="model-config-pending-hydrate"
                    className="space-y-3 rounded-lg border border-amber/30 bg-amber/8 p-3.5"
                  >
                    <div className="flex items-start gap-2.5">
                      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-amber/15 text-amber">
                        <KeyRound className="size-3.5" strokeWidth={1.75} />
                      </span>
                      <div className="min-w-0 space-y-1">
                        <div className="text-[12.5px] font-semibold text-foreground">
                          需要完成账号登录
                        </div>
                        <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                          已选中 {provider.displayName}，发送首条消息时将自动引导你完成登录并载入可用模型。
                        </p>
                      </div>
                    </div>
                    {onOpenSettings ? (
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          onOpenSettings();
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                      >
                        <Settings className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                        <span>前往设置查看配置</span>
                      </button>
                    ) : null}
                  </div>
                  
                ) : warmingUp && configOptions.length === 0 ? (

                  <div
                    data-slot="model-config-warming-up"
                    className="space-y-3 rounded-lg border border-[var(--popover-hairline)] bg-[var(--popover-subsurface)] p-3.5"
                  >
                    <div className="flex items-start gap-2.5">
                      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary">
                        <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} />
                      </span>
                      <div className="min-w-0 space-y-1">
                        <div className="text-[12.5px] font-semibold text-foreground">
                          正在获取可用模型…
                        </div>
                        <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                          正在从 {provider.displayName} 读取模型列表与思考深度选项
                        </p>
                      </div>
                    </div>
                    <div className="space-y-1.5 pt-0.5" aria-hidden="true">
                      <div className="h-7 w-full rounded-md bg-muted/60" />
                      <div className="h-7 w-4/5 rounded-md bg-muted/45" />
                    </div>
                  </div>
                  
                ) : configOptions.length === 0 ? (

                  <div
                    data-slot="model-config-pending-hydrate"
                    className="space-y-3 rounded-lg border border-[var(--popover-hairline)] bg-[var(--popover-subsurface)] p-3.5"
                  >
                    <div className="flex items-start gap-2.5">
                      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary">
                        <Sparkles className="size-3.5" strokeWidth={1.75} />
                      </span>
                      <div className="min-w-0 space-y-1">
                        <div className="text-[12.5px] font-semibold text-foreground">
                          {provider.displayName} · 默认模型
                        </div>
                        <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                          发送首条消息连接后，即可切换具体模型与思考深度
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {CAPABILITY_BADGES.filter(({ key }) =>
                        Boolean(provider.capabilities[key]),
                      ).map(({ key, label }) => (
                        <span
                          key={key}
                          className="rounded-sm border border-[var(--popover-hairline)] bg-card/70 px-2 py-0.5 text-[10.5px] text-muted-foreground"
                        >
                          {label}
                        </span>
                      ))}
                    </div>
                  </div>
                  
                ) : (
                  <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3.5">
                    {activeChoice
                      ? (() => {
                          const { contextBadge, subtitle } = splitModelChoiceMeta(activeChoice.meta);
                          const caps = readModelCaps(activeChoice);
                          const capTags = (Object.keys(MODEL_CAP_LABELS) as ModelCapKey[])
                            .filter((key) => caps[key])
                            .map((key) => MODEL_CAP_LABELS[key]);
                          if (activeChoice.toolCall) capTags.push('工具调用');
                          const contextPct =
                            maxContextWindow > 0 && activeChoice.contextWindow
                              ? Math.max(
                                  4,
                                  Math.round((activeChoice.contextWindow / maxContextWindow) * 100),
                                )
                              : 0;
                          const selected = modelOpt?.currentValue === activeChoice.value;
                          return (
                            <>
                              <div className="flex items-center gap-2.5">
                                <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted/60">
                                  <ModelBrandIcon
                                    modelId={activeChoice.value}
                                    modelProvider={activeChoice.providerId}
                                    size={16}
                                  />
                                </span>
                                <div className="min-w-0">
                                  <div className="truncate text-[14px] font-semibold tracking-[-0.01em] text-foreground">
                                    {activeChoice.label}
                                  </div>
                                  <div className="truncate text-[11.5px] text-muted-foreground">
                                    {[
                                      activeChoice.providerId,
                                      contextBadge ? `${contextBadge} 上下文` : null,
                                    ]
                                      .filter(Boolean)
                                      .join(' · ') || '当前智能体'}
                                  </div>
                                </div>
                              </div>

                              {subtitle ? (
                                <p className="text-[12.5px] leading-relaxed text-foreground/85 select-text">
                                  {subtitle}
                                </p>
                              ) : null}

                              <div className="space-y-2">
                                <div className="flex items-center gap-2 text-[11.5px]">
                                  <span className="w-11 shrink-0 text-muted-foreground">上下文</span>
                                  <span className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                                    <span
                                      className="block h-full rounded-full bg-lapis transition-[width] duration-200"
                                      style={{ width: `${contextPct}%` }}
                                    />
                                  </span>
                                  <span className="w-10 shrink-0 text-right font-mono text-[10.5px] text-foreground/85 tabular">
                                    {contextBadge ?? '—'}
                                  </span>
                                </div>
                                {activeChoice.maxOutputTokens &&
                                activeChoice.maxOutputTokens > 0 ? (
                                  <div className="flex items-center gap-2 text-[11.5px]">
                                    <span className="w-11 shrink-0 text-muted-foreground">输出</span>
                                    <span className="min-w-0 flex-1" />
                                    <span className="w-10 shrink-0 text-right font-mono text-[10.5px] text-foreground/85 tabular">
                                      {formatContextBadgeText(activeChoice.maxOutputTokens)}
                                    </span>
                                  </div>
                                ) : null}
                              </div>

                              {capTags.length > 0 ? (
                                <div
                                  data-slot="selected-model-capabilities"
                                  className="flex flex-wrap gap-1"
                                >
                                  {capTags.map((tag) => (
                                    <span
                                      key={tag}
                                      className="rounded-sm border border-[var(--popover-hairline)] bg-[var(--popover-subsurface)] px-1.5 py-0.5 text-[10.5px] text-muted-foreground"
                                    >
                                      {tag}
                                    </span>
                                  ))}
                                </div>
                              ) : null}

                              <div className="mt-auto border-t border-[var(--popover-hairline)] pt-2 text-[11px] text-muted-foreground">
                                {selected ? '当前选中 · 回车确认' : '回车选为当前模型'}
                              </div>
                            </>
                          );
                        })()
                      : null}
                  </div>
                )}
              </aside>

              {/* 底栏：思考深度 + 极速 + 自定义单选 + 布尔开关（跨三列） */}
              {hasBottomControls ? (
                <div className="sm:col-span-full">
                  <div
                                      data-slot="model-config-section-effort-speed"
                                      className="shrink-0 space-y-2 border-t border-[var(--popover-hairline)] bg-[var(--popover-subsurface)] px-3.5 py-2.5"
                                    >
                                      {effortOpt?.choices?.length || speedOpt?.choices?.length ? (
                                        <div className="flex items-center justify-between gap-2">
                                          {effortOpt && effortOpt.choices && effortOpt.choices.length > 0 ? (
                                            <div className="flex min-w-0 flex-1 items-center gap-2">
                                              <span className="shrink-0 text-[11px] font-medium text-muted-foreground">
                                                Effort
                                              </span>
                                              <div
                                                role="radiogroup"
                                                aria-label="思考深度"
                                                className="inline-flex min-w-0 flex-1 items-center gap-0.5 rounded-lg border border-[var(--popover-hairline)] bg-background/70 p-0.5"
                                              >
                                                {effortOpt.choices.map((choice) => {
                                                  const selected = effortOpt.currentValue === choice.value;
                                                  const hasDistinctMax =
                                                    effortOpt.choices?.some((c) => c.value === 'max') ?? false;
                                                  const displayEffort =
                                                    choice.value === 'xhigh' && hasDistinctMax
                                                      ? 'XHigh'
                                                      : formatEffortTriggerLabel(choice.value, choice.label) ||
                                                        choice.label;
                                                  return (
                                                    <button
                                                      key={choice.value}
                                                      type="button"
                                                      role="radio"
                                                      aria-checked={selected}
                                                      disabled={busyOptionId === effortOpt.id}
                                                      data-slot="effort-choice-btn"
                                                      onClick={() => void commitPartialPatch(effortOpt, choice.value)}
                                                      className={cn(
                                                        'min-w-0 flex-1 truncate rounded-sm px-1.5 py-0.5 text-center text-[11px] tx-fast cursor-pointer',
                                                        selected
                                                          ? 'bg-card font-semibold text-foreground shadow-xs ring-1 ring-border/60'
                                                          : 'text-muted-foreground hover:text-foreground',
                                                      )}
                                                    >
                                                      {displayEffort}
                                                    </button>
                                                  );
                                                })}
                                              </div>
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
                                                    'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium tx-fast cursor-pointer disabled:opacity-55',
                                                    isFastActive
                                                      ? 'border-amber/45 bg-amber/12 text-amber'
                                                      : 'border-[var(--popover-hairline)] bg-background/70 text-muted-foreground hover:text-foreground',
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
                                              <div
                                                role="radiogroup"
                                                aria-label="响应速度"
                                                className="inline-flex shrink-0 items-center rounded-lg border border-[var(--popover-hairline)] bg-background/70 p-0.5"
                                              >
                                                {speedOpt.choices.map((choice) => {
                                                  const selected = speedOpt.currentValue === choice.value;
                                                  const isFastChoice =
                                                    /fast|极速|快/i.test(`${choice.value} ${choice.label}`);
                                                  return (
                                                    <button
                                                      key={choice.value}
                                                      type="button"
                                                      role="radio"
                                                      aria-checked={selected}
                                                      disabled={busyOptionId === speedOpt.id}
                                                      data-slot="speed-choice-btn"
                                                      onClick={() => void commitPartialPatch(speedOpt, choice.value)}
                                                      className={cn(
                                                        'inline-flex items-center gap-0.5 rounded-sm px-2 py-0.5 text-[11px] tx-fast cursor-pointer',
                                                        selected
                                                          ? 'bg-card font-semibold text-foreground shadow-xs ring-1 ring-border/60'
                                                          : 'text-muted-foreground hover:text-foreground',
                                                      )}
                                                    >
                                                      {isFastChoice ? (
                                                        <Zap
                                                          className="size-2.5 text-amber"
                                                          strokeWidth={2}
                                                          aria-hidden="true"
                                                        />
                                                      ) : null}
                                                      <span>{choice.label}</span>
                                                    </button>
                                                  );
                                                })}
                                              </div>
                                            );
                                          })() : null}
                                        </div>
                                      ) : null}

                                      {/* 自定义单选策略项（如引导队列 / 追问队列行为模式） */}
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
                                              <div
                                                role="radiogroup"
                                                aria-label={opt.name}
                                                data-option-id={opt.id}
                                                className="inline-flex min-w-0 items-center gap-0.5 rounded-lg border border-[var(--popover-hairline)] bg-background/70 p-0.5"
                                              >
                                                {(opt.choices ?? []).map((choice) => {
                                                  const selected = opt.currentValue === choice.value;
                                                  return (
                                                    <button
                                                      key={choice.value}
                                                      type="button"
                                                      role="radio"
                                                      aria-checked={selected}
                                                      disabled={busyOptionId === opt.id}
                                                      data-slot="custom-select-choice-btn"
                                                      data-option-id={opt.id}
                                                      data-choice-value={choice.value}
                                                      onClick={() => void commitPartialPatch(opt, choice.value)}
                                                      className={cn(
                                                        'rounded-sm px-1.5 py-0.5 text-center text-[11px] tx-fast cursor-pointer disabled:opacity-55',
                                                        selected
                                                          ? 'bg-card font-semibold text-foreground shadow-xs ring-1 ring-border/60'
                                                          : 'text-muted-foreground hover:text-foreground',
                                                      )}
                                                    >
                                                      {choice.label}
                                                    </button>
                                                  );
                                                })}
                                              </div>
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
                  <div className="bg-[var(--popover-subsurface)] px-3.5 pb-2 text-[11px] text-muted-foreground">
                    ↑↓ 选择 · ↵ 确认 · Esc 关闭
                  </div>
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
