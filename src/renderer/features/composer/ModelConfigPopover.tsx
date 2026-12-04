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
import { ModelBrandIcon } from '@/components/icons/index';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { ProviderBrandBadge } from './ProviderSelectorPopover';
import {
  filterVisibleProviders,
  formatModelTriggerSummary,
  partitionProvidersByReadiness,
  splitCompositeModelValue,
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
  /** 是否禁用交互。 */
  disabled?: boolean;
  /** 追加至触发胶囊的类名。 */
  className?: string;
}

// ==============================
// 私有能力徽标与权限说明映射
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

function describePermissionMode(value?: string, label?: string): string | null {
  const key = `${value ?? ''} ${label ?? ''}`.toLowerCase();
  if (!key.trim()) return null;
  if (
    key.includes('yolo') ||
    key.includes('full') ||
    key.includes('bypass') ||
    key.includes('托管') ||
    key.includes('完全') ||
    key.includes('全自动')
  ) {
    return '全程自动执行编辑与命令，适合受信任的工作区；对话途中切换会在当前工具完成后自动重启并继续';
  }
  if (key.includes('accept') || key.includes('edit') || key.includes('auto') || key.includes('自动')) {
    return '常规文件编辑自动生效，涉及高风险命令时再征求确认';
  }
  if (key.includes('plan') || key.includes('只读') || key.includes('规划')) {
    return '仅分析与制定方案，不直接改动本地文件';
  }
  if (key.includes('ask') || key.includes('default') || key.includes('confirm') || key.includes('确认')) {
    return '修改文件与执行命令前，均先征求你的确认';
  }
  return null;
}

// ==============================
// 导出 Master-Detail 双栏模型配置面板组件
// ==============================

/**
 * `[Renderer]` ProKit 风格左右 Master-Detail 智能体与模型配置弹出面板（`@base-ui/react/popover`）。
 *
 * @remarks
 * - **单一触发胶囊**：收口智能体品牌图标、当前模型、思考深度微标与极速闪电指示；
 * - **左右 Master-Detail 骨架（宽屏 `524px`，窄屏平滑退化为上下双区）**：
 *   - 左栏（`174px` 微深侧轨）：纵向罗列智能体列表（支持 `↑↓` 切换与 `Tab` 切栏），区分已就绪与需登录态；
 *   - 右栏（主详情区）：顶栏展示选中智能体摘要与状态胶囊，中段呈现高可读模型列表或饱满就绪/待登录引导，
 *     底栏以微浅底双行紧凑呈现「思考深度 / 响应速度 / 执行权限 / 布尔开关」；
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
  disabled = false,
  className,
}) => {
  const [open, setOpen] = React.useState(defaultOpen);
  const [showUnavailable, setShowUnavailable] = React.useState(false);
  const [previewProviderId, setPreviewProviderId] = React.useState<string | null>(null);
  const [activePane, setActivePane] = React.useState<'providers' | 'models'>('models');
  const [busyOptionId, setBusyOptionId] = React.useState<string | null>(null);
  const [errorText, setErrorText] = React.useState<string | null>(null);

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
    () => configOptions.find((o) => o.category === 'thought_level') ?? null,
    [configOptions],
  );
  const speedOpt = React.useMemo(
    () => configOptions.find((o) => o.category === 'speed') ?? null,
    [configOptions],
  );
  const modeOpt = React.useMemo<SessionConfigOption | null>(() => {
    const existing = configOptions.find((o) => o.category === 'mode') ?? null;
    if (existing) {
      const choices = existing.choices ?? [];
      const hasYoloChoice = choices.some((c) => {
        const v = c.value.trim().toLowerCase();
        return v === 'yolo' || v === 'bypass' || v === 'bypasspermissions' || v === 'dangerously-skip-permissions' || v === 'full';
      });
      if (hasYoloChoice) return existing;
      return {
        ...existing,
        choices: [
          ...choices,
          { value: 'yolo', label: '全自动 (YOLO)', meta: '跳过常规工具确认' },
        ],
      };
    }
    return {
      id: 'mode',
      name: '执行权限',
      category: 'mode',
      kind: 'select',
      currentValue: 'default',
      choices: [
        { value: 'default', label: '按需确认' },
        { value: 'yolo', label: '全自动 (YOLO)', meta: '跳过常规工具确认' },
      ],
    };
  }, [configOptions]);
  const boolOpts = React.useMemo(
    () => configOptions.filter((o) => o.kind === 'boolean'),
    [configOptions],
  );

  const triggerSummary = React.useMemo(
    () => formatModelTriggerSummary(configOptions, fallbackModelLabel),
    [configOptions, fallbackModelLabel],
  );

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

      if (activePane === 'models' && modelOpt?.choices && modelOpt.choices.length > 1) {
        event.preventDefault();
        const choices = modelOpt.choices;
        const idx = choices.findIndex((c) => c.value === modelOpt.currentValue);
        const nextIdx = idx < 0 ? 0 : (idx + delta + choices.length) % choices.length;
        const target = choices[nextIdx];
        if (target) {
          void commitPartialPatch(modelOpt, target.value);
        }
      }
    },
    [
      activePane,
      commitPartialPatch,
      hasProviderRail,
      inspectedProvider.providerId,
      isProviderReadOnly,
      modelOpt,
      onSelectProvider,
      provider.providerId,
      selectableProviders,
    ],
  );

  const popSide = mode === 'welcome' ? 'bottom' : 'top';
  const activeModeChoice = modeOpt?.choices?.find((c) => c.value === modeOpt.currentValue);
  const permissionHint = describePermissionMode(
    activeModeChoice?.value ?? modeOpt?.currentValue,
    activeModeChoice?.label,
  );
  const hasBottomControls = Boolean(
    !isPreviewingOtherInChat &&
      (effortOpt?.choices?.length ||
        speedOpt?.choices?.length ||
        modeOpt?.choices?.length ||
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
          'inline-flex h-7 max-w-[260px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-border/80 bg-muted/45 px-2 text-[12px] text-foreground/90 tx-fast cursor-pointer hover:bg-accent disabled:pointer-events-none disabled:opacity-50 sm:max-w-[330px] sm:px-2.5',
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
        <span className="max-w-[120px] truncate font-medium text-foreground">
          {provider.displayName}
        </span>
        {needsAuth ? (
          <span
            data-slot="provider-auth-dot"
            className="size-1.5 shrink-0 rounded-full bg-amber"
            title="需要完成登录"
          />
        ) : null}
        <span className="text-muted-foreground/50" aria-hidden="true">
          ·
        </span>
        <span className="truncate text-foreground/85">{triggerSummary.model}</span>
        {triggerSummary.meta ? (
          <span
            data-slot="model-config-meta-badge"
            className="hidden shrink-0 rounded bg-background/80 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline"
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
            onKeyDown={handlePopupKeyDown}
            className={cn(
              'composer-baseui-popup popover-glass overflow-hidden rounded-2xl border text-[12.5px] text-popover-foreground outline-none',
              hasProviderRail
                ? 'w-[min(544px,calc(100vw-24px))]'
                : 'w-[min(372px,calc(100vw-24px))]',
            )}
          >
            <div
              className={cn(
                'grid max-h-[min(488px,76vh)]',
                hasProviderRail ? 'grid-cols-1 sm:grid-cols-[176px_minmax(0,1fr)]' : 'grid-cols-1',
              )}
            >
              {/* 左栏 Master：智能体侧轨（宽屏固定 174px，窄屏置顶） */}
              {hasProviderRail ? (
                <aside
                  data-slot="unified-provider-section"
                  aria-label="智能体列表"
                  onMouseEnter={() => setActivePane('providers')}
                  className="flex max-h-[190px] flex-col border-b border-[var(--popover-hairline)] bg-[var(--popover-rail)] sm:max-h-[min(488px,76vh)] sm:border-r sm:border-b-0"
                >
                  <div className="flex shrink-0 items-center justify-between px-3 pt-2.5 pb-1.5 text-[11px] font-medium text-muted-foreground">
                    <span>智能体</span>
                    <span className="font-mono text-[10.5px] tabular opacity-80">
                      {selectableProviders.length}
                    </span>
                  </div>

                  <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1.5 pb-1.5">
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
                          onClick={() => {
                            setActivePane('providers');
                            if (isProviderReadOnly) {
                              setPreviewProviderId(item.providerId);
                            } else {
                              onSelectProvider?.(item);
                            }
                          }}
                          className={cn(
                            'group flex w-full items-center gap-2 rounded-[10px] px-2 py-1.5 text-left tx-fast cursor-pointer',
                            isInspected
                              ? 'bg-accent text-foreground shadow-xs ring-1 ring-border/75'
                              : 'text-foreground/85 hover:bg-accent/55 hover:text-foreground',
                          )}
                        >
                          <ProviderBrandBadge
                            providerId={item.providerId}
                            displayName={item.displayName}
                            harnessKind={item.harnessKind}
                            size={18}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[12.5px] font-medium leading-tight text-foreground">
                              {item.displayName}
                            </span>
                            <span
                              className={cn(
                                'mt-0.5 block truncate text-[10.5px] leading-tight',
                                itemNeedsAuth
                                  ? 'font-medium text-amber'
                                  : isProviderReadOnly && isCurrent
                                    ? 'text-primary'
                                    : 'font-mono text-muted-foreground/80',
                              )}
                            >
                              {itemNeedsAuth
                                ? '需登录'
                                : isProviderReadOnly && isCurrent
                                  ? '当前会话'
                                  : item.version || '已就绪'}
                            </span>
                          </span>
                          <span
                            aria-hidden="true"
                            className={cn(
                              'size-1.5 shrink-0 rounded-full',
                              itemNeedsAuth
                                ? 'bg-amber'
                                : isCurrent
                                  ? 'bg-primary'
                                  : 'bg-primary/45',
                            )}
                          />
                        </button>
                      );
                    })}

                    {/* 更多未检测到/不可用智能体折叠区 */}
                    {partitioned.unavailable.length > 0 ? (
                      <div
                        data-slot="provider-group-unavailable"
                        className="mt-1 border-t border-[var(--popover-hairline)] pt-1"
                      >
                        <button
                          type="button"
                          data-slot="provider-unavailable-toggle"
                          aria-expanded={showUnavailable}
                          onClick={() => setShowUnavailable((prev) => !prev)}
                          className="flex w-full items-center justify-between rounded-lg px-2 py-1 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent/50 hover:text-foreground"
                        >
                          <span>更多 ({partitioned.unavailable.length})</span>
                          <ChevronDown
                            className={cn(
                              'size-3 transition-transform duration-150',
                              showUnavailable && 'rotate-180',
                            )}
                            strokeWidth={1.75}
                          />
                        </button>
                        {showUnavailable ? (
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
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  {/* 左栏极简键盘指引（无 kbd 边框卡片） */}
                  <div className="hidden shrink-0 items-center justify-between border-t border-[var(--popover-hairline)] px-3 py-2 text-[10.5px] text-muted-foreground/75 sm:flex">
                    <span>↑↓ 切换</span>
                    <span>Tab 切栏</span>
                  </div>
                </aside>
              ) : null}

              {/* 右栏 Detail：智能体摘要 + 模型选择 + 紧凑双行参数舱 */}
              <div
                onMouseEnter={() => setActivePane('models')}
                className="flex min-h-0 min-w-0 flex-col bg-popover/60"
              >
                {/* 顶栏智能体摘要头 */}
                <div className="shrink-0 border-b border-[var(--popover-hairline)] px-3.5 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      {!hasProviderRail ? (
                        <ProviderBrandBadge
                          providerId={inspectedProvider.providerId}
                          displayName={inspectedProvider.displayName}
                          harnessKind={inspectedProvider.harnessKind}
                          size={16}
                        />
                      ) : null}
                      <span className="truncate text-[13.5px] font-semibold tracking-[-0.01em] text-foreground">
                        {inspectedProvider.displayName}
                      </span>
                      {inspectedProvider.version ? (
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular">
                          {inspectedProvider.version}
                        </span>
                      ) : null}
                    </div>
                    <span
                      className={cn(
                        'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium',
                        inspectedProvider.authStatus === 'auth_required'
                          ? 'bg-amber/15 text-amber'
                          : 'bg-primary/14 text-primary',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'size-1.5 rounded-full',
                          inspectedProvider.authStatus === 'auth_required'
                            ? 'bg-amber'
                            : 'bg-primary',
                        )}
                      />
                      {inspectedProvider.authStatus === 'auth_required' ? '需登录' : '已就绪'}
                    </span>
                  </div>
                  {inspectedProvider.summary ? (
                    <p className="mt-1 line-clamp-2 text-[11.5px] leading-snug text-muted-foreground">
                      {inspectedProvider.summary}
                    </p>
                  ) : null}
                </div>

                {errorText ? (
                  <div
                    role="alert"
                    className="shrink-0 border-b border-destructive/25 bg-destructive/8 px-3.5 py-2 text-[11.5px] text-destructive"
                  >
                    {errorText}
                  </div>
                ) : null}

                {/* 中段主体：预览其他智能体 / 需登录引导 / 首次未连接状态 / 完整模型列表 */}
                <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2.5">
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
                            className="rounded-md bg-muted px-2 py-0.5 text-[11px] text-foreground/85"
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
                          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-primary/35 bg-primary/12 px-3 py-2 text-[12px] font-medium text-primary tx-fast cursor-pointer hover:bg-primary/18"
                        >
                          <span>换用其他智能体新建对话</span>
                          <ArrowRight className="size-3.5" strokeWidth={1.75} />
                        </button>
                      ) : null}
                    </div>
                  ) : needsAuth && configOptions.length === 0 ? (
                    <div
                      data-slot="model-config-pending-hydrate"
                      className="space-y-3 rounded-xl border border-amber/30 bg-amber/8 p-3.5"
                    >
                      <div className="flex items-start gap-2.5">
                        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-amber/15 text-amber">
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
                          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                        >
                          <Settings className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                          <span>前往设置查看配置</span>
                        </button>
                      ) : null}
                    </div>
                  ) : configOptions.length === 0 ? (
                    <div
                      data-slot="model-config-pending-hydrate"
                      className="space-y-3 rounded-xl border border-[var(--popover-hairline)] bg-[var(--popover-subsurface)] p-3.5"
                    >
                      <div className="flex items-start gap-2.5">
                        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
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
                            className="rounded-md border border-[var(--popover-hairline)] bg-card/70 px-2 py-0.5 text-[10.5px] text-muted-foreground"
                          >
                            {label}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {modelOpt && modelOpt.choices && modelOpt.choices.length > 0 ? (
                        <div data-slot="model-config-section-model" className="space-y-1">
                          <div className="flex items-center justify-between px-2 pb-1 text-[11px] font-medium text-muted-foreground">
                            <span>可用模型</span>
                            <span className="tabular opacity-80">{modelOpt.choices.length} 项</span>
                          </div>
                          <div className="space-y-0.5">
                            {modelOpt.choices.map((choice) => {
                              const selected = modelOpt.currentValue === choice.value;
                              const isBusy = busyOptionId === modelOpt.id;
                              return (
                                <button
                                  key={choice.value}
                                  type="button"
                                  disabled={isBusy}
                                  data-slot="model-choice-row"
                                  data-selected={selected ? 'true' : 'false'}
                                  onClick={() => void commitPartialPatch(modelOpt, choice.value)}
                                  className={cn(
                                    'flex w-full items-center justify-between gap-2.5 rounded-[10px] px-2.5 py-2 text-left tx-fast cursor-pointer disabled:opacity-60',
                                    selected
                                      ? 'bg-primary/12 text-foreground ring-1 ring-primary/35'
                                      : 'text-foreground/90 hover:bg-accent/65',
                                  )}
                                >
                                  <span className="min-w-0 flex-1">
                                    <span className="flex items-center gap-1.5">
                                      <ModelBrandIcon
                                        modelId={choice.value}
                                        modelProvider={choice.providerId}
                                        size={14}
                                      />
                                      <span
                                        className={cn(
                                          'truncate text-[12.5px] leading-snug',
                                          selected ? 'font-semibold text-foreground' : 'font-medium',
                                        )}
                                      >
                                        {choice.label}
                                      </span>
                                    </span>
                                    {choice.meta ? (
                                      <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                                        {choice.meta}
                                      </span>
                                    ) : null}
                                  </span>
                                  <span className="flex shrink-0 items-center gap-1.5">
                                    {isBusy && selected ? (
                                      <Loader2 className="size-3.5 spin-slow text-primary" />
                                    ) : selected ? (
                                      <Check
                                        className="size-3.5 text-primary"
                                        strokeWidth={2.25}
                                      />
                                    ) : (
                                      <span className="size-3.5" aria-hidden="true" />
                                    )}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>

                {/* 底部双行紧凑参数控制舱 */}
                {hasBottomControls ? (
                  <div
                    data-slot="model-config-section-effort-speed"
                    className="shrink-0 space-y-2 border-t border-[var(--popover-hairline)] bg-[var(--popover-subsurface)] px-3.5 py-2.5"
                  >
                    {/* 第一行：思考深度 + 响应速度并排 */}
                    {effortOpt?.choices?.length || speedOpt?.choices?.length ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {effortOpt && effortOpt.choices && effortOpt.choices.length > 0 ? (
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <span className="shrink-0 text-[11px] font-medium text-muted-foreground">
                              思考
                            </span>
                            <div
                              role="radiogroup"
                              aria-label="思考深度"
                              className="inline-flex min-w-0 flex-1 items-center gap-0.5 rounded-lg border border-[var(--popover-hairline)] bg-background/70 p-0.5"
                            >
                              {effortOpt.choices.map((choice) => {
                                const selected = effortOpt.currentValue === choice.value;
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
                                      'min-w-0 flex-1 truncate rounded-md px-1.5 py-0.5 text-center text-[11px] tx-fast cursor-pointer',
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
                        ) : null}

                        {speedOpt && speedOpt.choices && speedOpt.choices.length > 0 ? (
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="text-[11px] font-medium text-muted-foreground">
                              速度
                            </span>
                            <div
                              role="radiogroup"
                              aria-label="响应速度"
                              className="inline-flex items-center rounded-lg border border-[var(--popover-hairline)] bg-background/70 p-0.5"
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
                                      'inline-flex items-center gap-0.5 rounded-md px-2 py-0.5 text-[11px] tx-fast cursor-pointer',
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
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {/* 第二行：执行权限 + 布尔开关 */}
                    {modeOpt?.choices?.length || boolOpts.length > 0 ? (
                      <div
                        data-slot="model-config-section-permissions"
                        className="space-y-1.5"
                      >
                        {modeOpt && modeOpt.choices && modeOpt.choices.length > 0 ? (
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="shrink-0 text-[11px] font-medium text-muted-foreground">
                                执行权限
                              </span>
                              <div
                                role="radiogroup"
                                aria-label="执行权限模式"
                                className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--popover-hairline)] bg-background/70 p-0.5"
                              >
                                {modeOpt.choices.map((choice) => {
                                  const selected = modeOpt.currentValue === choice.value;
                                  return (
                                    <button
                                      key={choice.value}
                                      type="button"
                                      role="radio"
                                      aria-checked={selected}
                                      disabled={busyOptionId === modeOpt.id}
                                      data-slot="permission-mode-btn"
                                      onClick={() => void commitPartialPatch(modeOpt, choice.value)}
                                      className={cn(
                                        'truncate rounded-md px-2 py-0.5 text-center text-[11px] tx-fast cursor-pointer',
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
                            {permissionHint ? (
                              <div className="text-[10.5px] leading-snug text-muted-foreground/85">
                                {permissionHint}
                              </div>
                            ) : null}
                          </div>
                        ) : null}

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
                              className="flex w-full items-center justify-between rounded-lg px-0.5 py-0.5 text-left tx-fast cursor-pointer hover:text-foreground disabled:opacity-55"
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
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
};
ModelConfigPopover.displayName = 'ModelConfigPopover';
