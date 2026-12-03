import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import { Check, ChevronDown, Gauge, Loader2, Zap } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { ProviderBrandBadge, ProviderPickerContent } from './ProviderSelectorPopover';
import {
  formatModelTriggerSummary,
  splitCompositeModelValue,
  type NamedProviderEntry,
  type PartialSessionConfigPatch,
  type SessionConfigOption,
} from './providerCatalog';

// ==============================
// 导出三段式模型配置面板属性契约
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
  /** 合并进同一选项框内的候选 Provider 列表；传入后将同时支持选择 Provider 与模型配置。 */
  providers?: readonly NamedProviderEntry[];
  /** Provider 是否处于只读态（对话态默认只读）。 */
  readOnlyProvider?: boolean;
  /** 欢迎态切换选中某个可用或待授权 Provider 时触发。 */
  onSelectProvider?: (provider: NamedProviderEntry) => void;
  /** 对话态点击「携当前工作区与摘要，换用其他 Provider 新建对话 →」时触发。 */
  onForkToWelcome?: () => void;
  /** 点击未就绪 Provider「设置」入口时触发。 */
  onOpenSettings?: () => void;
  /** 当前生效配置项集合（空数组时诚实展示「建会后水合」）。 */
  configOptions: readonly SessionConfigOption[];
  /** 可选外部模型名兜底（如会话摘要已记录 `modelId` 但配置选项尚未水合）。 */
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
// 导出三段式模型 + Effort + 速度 + 权限面板组件
// ==============================

/**
 * `[Renderer]` 三段式模型 + 推理 Effort + 响应速度 + 执行权限附着面板（`@base-ui/react/popover`）。
 *
 * @remarks
 * - **主栏收敛**：仅露单一复合触发胶囊（模型名 + Effort/模式微标 + 极速闪电标）；
 * - **三段式层次**：
 *   1. 模型单列清晰选中行（右上角诚实标注 `models.json` / `ACP ConfigOptions`，无缓存快照时诚实展示「建会后水合」）；
 *   2. 独立微浅底区呈现「推理 Effort 分段胶囊轨道」与「响应速度分段切换」；
 *   3. 执行权限模式等宽分段轨道 + 原生 `role="switch"` 布尔开关；
 * - **严守 `incidents/0004` 与 `incidents/0008`**：所有 Hook 置于顶层；每次仅发单项局部 Patch，
 *   并通过 `(activeSessionIdRef, requestGenRef)` 双向守卫阻止快速切会话期间旧回包覆盖新会话状态。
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
  const [providerDetailOpen, setProviderDetailOpen] = React.useState(false);
  const [busyOptionId, setBusyOptionId] = React.useState<string | null>(null);
  const [errorText, setErrorText] = React.useState<string | null>(null);

  const hasProviders = Boolean(providers && providers.length > 0);
  const isProviderReadOnly = readOnlyProvider ?? mode === 'chat';
  const needsAuth = provider.authStatus === 'auth_required';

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
  const modeOpt = React.useMemo(
    () => configOptions.find((o) => o.category === 'mode') ?? null,
    [configOptions],
  );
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
      // 单选重复点击当前值时直接忽略，减少无效请求。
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

  const popSide = mode === 'welcome' ? 'bottom' : 'top';
  const sourceLabel =
    modelOpt?.sourceLabel ||
    (provider.usesCoreModelCatalog ? 'models.json' : 'ACP ConfigOptions');
  const activeEffortLabel = effortOpt?.choices?.find(
    (c) => c.value === effortOpt.currentValue,
  )?.label;

  return (
    <Popover.Root
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setProviderDetailOpen(false);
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
            title="当前 Provider 需完成授权"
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
            className="composer-baseui-popup popover-glass w-[min(372px,calc(100vw-24px))] max-h-[min(560px,75vh)] overflow-y-auto rounded-2xl border border-border text-[12.5px] text-popover-foreground outline-none"
          >
            {errorText ? (
              <div
                role="alert"
                className="border-b border-destructive/25 bg-destructive/8 px-3 py-2 text-[11.5px] text-destructive"
              >
                {errorText}
              </div>
            ) : null}

            {/* 区块 0：内置 Provider 选择（欢迎态直接展开切换；对话态收拢为能力详情与换用新建入口） */}
            {hasProviders && providers ? (
              <div
                data-slot="unified-provider-section"
                className="border-b border-border/75"
              >
                {!isProviderReadOnly ? (
                  <ProviderPickerContent
                    activeProvider={provider}
                    providers={providers}
                    isReadOnly={false}
                    onSelectProvider={onSelectProvider}
                    onOpenSettings={onOpenSettings}
                    onRequestClose={() => setOpen(false)}
                    closeOnSelect={false}
                    listClassName="max-h-40"
                  />
                ) : (
                  <div>
                    <button
                      type="button"
                      data-slot="provider-readonly-toggle"
                      aria-expanded={providerDetailOpen}
                      onClick={() => setProviderDetailOpen((prev) => !prev)}
                      className="flex w-full items-center justify-between gap-2 bg-muted/25 px-3 py-2 text-left text-[12px] tx-fast cursor-pointer hover:bg-accent/50"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <ProviderBrandBadge
                          providerId={provider.providerId}
                          displayName={provider.displayName}
                          harnessKind={provider.harnessKind}
                          size={15}
                        />
                        <span className="truncate font-medium text-foreground">
                          {provider.displayName}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                          {provider.transportLabel}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                        <span>能力与切换</span>
                        <ChevronDown
                          className={cn(
                            'size-3.5 transition-transform duration-150',
                            providerDetailOpen && 'rotate-180',
                          )}
                          strokeWidth={1.75}
                        />
                      </span>
                    </button>
                    {providerDetailOpen ? (
                      <div className="border-t border-border/60">
                        <ProviderPickerContent
                          activeProvider={provider}
                          providers={providers}
                          isReadOnly
                          onForkToWelcome={onForkToWelcome}
                          onRequestClose={() => setOpen(false)}
                        />
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            ) : null}

            {configOptions.length === 0 ? (
              <div data-slot="model-config-pending-hydrate" className="p-3.5">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">
                    {provider.displayName} · 动态模型与能力
                  </span>
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                    建会后水合
                  </span>
                </div>
                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  尚无缓存快照；为保持诚实不编造静态模型列表，将在建会握手后自动水合真实模型、推理 Effort 与权限配置。
                </p>
              </div>
            ) : (
              <div>
                {/* 区块 1：选择模型（单列清晰选中行 + 来源标注） */}
                {modelOpt && modelOpt.choices && modelOpt.choices.length > 0 ? (
                  <div data-slot="model-config-section-model" className="space-y-1 p-2">
                    <div className="flex items-center justify-between px-2 py-1 text-[11px] text-muted-foreground">
                      <span className="font-medium text-foreground/85">选择模型</span>
                      <span
                        data-slot="model-config-source"
                        className="font-mono text-[10px] opacity-80"
                      >
                        {sourceLabel}
                      </span>
                    </div>
                    <div className="max-h-48 space-y-1 overflow-y-auto pr-0.5">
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
                              'flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left tx-fast cursor-pointer disabled:opacity-60',
                              selected
                                ? 'bg-primary/12 text-foreground ring-1 ring-primary/35'
                                : 'text-foreground/90 hover:bg-accent/70',
                            )}
                          >
                            <span className="min-w-0">
                              <div
                                className={cn(
                                  'truncate text-[12.5px]',
                                  selected ? 'font-semibold text-foreground' : 'font-medium',
                                )}
                              >
                                {choice.label}
                              </div>
                              {choice.meta ? (
                                <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                                  {choice.meta}
                                </div>
                              ) : null}
                            </span>
                            {isBusy && selected ? (
                              <Loader2 className="size-3.5 shrink-0 spin-slow text-primary" />
                            ) : selected ? (
                              <Check
                                className="size-4 shrink-0 text-primary"
                                strokeWidth={2.2}
                              />
                            ) : (
                              <span className="size-4 shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {/* 区块 2：推理 Effort 与响应速度（独立微浅底区） */}
                {effortOpt || speedOpt ? (
                  <div
                    data-slot="model-config-section-effort-speed"
                    className="space-y-3 border-t border-border/70 bg-muted/30 p-3"
                  >
                    {effortOpt && effortOpt.choices && effortOpt.choices.length > 0 ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="flex items-center gap-1.5 font-medium text-foreground/85">
                            <Gauge className="size-3.5 text-primary" strokeWidth={1.8} />
                            <span>推理 Effort</span>
                          </span>
                          <span className="font-mono text-[10.5px] text-primary">
                            {activeEffortLabel ?? effortOpt.currentValue}
                          </span>
                        </div>
                        <div
                          role="radiogroup"
                          aria-label="推理 Effort"
                          className="grid gap-1 rounded-xl border border-border/70 bg-background/70 p-1"
                          style={{
                            gridTemplateColumns: `repeat(${effortOpt.choices.length}, minmax(0, 1fr))`,
                          }}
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
                                  'rounded-lg py-1 text-center text-[11.5px] tx-fast cursor-pointer',
                                  selected
                                    ? 'bg-card font-semibold text-foreground shadow-sm ring-1 ring-border/70'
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
                      <div className="flex items-center justify-between gap-3">
                        <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-foreground/85">
                          <Zap className="size-3.5 text-amber" strokeWidth={1.8} />
                          <span>响应速度</span>
                        </span>
                        <div
                          role="radiogroup"
                          aria-label="响应速度"
                          className="inline-flex items-center rounded-xl border border-border/70 bg-background/70 p-0.5"
                        >
                          {speedOpt.choices.map((choice) => {
                            const selected = speedOpt.currentValue === choice.value;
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
                                  'rounded-lg px-2.5 py-0.5 text-[11.5px] tx-fast cursor-pointer',
                                  selected
                                    ? 'bg-card font-medium text-foreground shadow-sm'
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
                  </div>
                ) : null}

                {/* 区块 3：执行权限模式等宽分段轨道 + 布尔 Switch 开关 */}
                {modeOpt || boolOpts.length > 0 ? (
                  <div
                    data-slot="model-config-section-permissions"
                    className="space-y-2.5 border-t border-border/70 p-3"
                  >
                    {modeOpt && modeOpt.choices && modeOpt.choices.length > 0 ? (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-muted-foreground">
                          执行权限模式
                        </div>
                        <div
                          role="radiogroup"
                          aria-label="执行权限模式"
                          className="grid gap-1 rounded-xl border border-border/70 bg-muted/40 p-1"
                          style={{
                            gridTemplateColumns: `repeat(${modeOpt.choices.length}, minmax(0, 1fr))`,
                          }}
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
                                  'truncate rounded-lg px-1 py-1 text-center text-[11px] tx-fast cursor-pointer',
                                  selected
                                    ? 'bg-card font-medium text-foreground shadow-sm'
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
                          className="flex w-full items-center justify-between rounded-lg px-1 py-0.5 text-left tx-fast cursor-pointer hover:text-foreground disabled:opacity-55"
                        >
                          <span className="text-[12px] text-foreground/90">{opt.name}</span>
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
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
};
ModelConfigPopover.displayName = 'ModelConfigPopover';
