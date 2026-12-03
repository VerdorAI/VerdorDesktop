import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import { Check, ChevronDown, Settings } from 'lucide-react';
import type { HarnessKind } from '@shared/types/index';
import { HarnessBrandIcon } from '@/components/icons/index';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { toHarnessIconKind } from './composerTriggers';
import {
  filterVisibleProviders,
  partitionProvidersByReadiness,
  type NamedProviderEntry,
} from './providerCatalog';

// ==============================
// 导出属性契约与品牌徽标辅助
// ==============================

/**
 * {@link ProviderSelectorPopover} 组件的输入属性。
 */
export interface ProviderSelectorPopoverProps {
  /** 当前所处阶段：`'welcome'` 下向上附着展开并可切换；`'chat'` 下向上附着并转为只读徽标与能力矩阵。 */
  mode: 'welcome' | 'chat';
  /** 当前选定或会话绑定的具名 Provider。 */
  activeProvider: NamedProviderEntry;
  /** 当前节点探测到的候选 Provider 列表（内部会再次兜底过滤裸 `ACP` 项）。 */
  providers: readonly NamedProviderEntry[];
  /** 是否强制只读（对话态默认为只读）。 */
  readOnly?: boolean;
  /** 欢迎态切换选中某个可用或待授权 Provider 时触发。 */
  onSelectProvider?: (provider: NamedProviderEntry) => void;
  /** 对话态点击「携当前工作区与摘要，换用其他 Provider 新建对话 →」时触发。 */
  onForkToWelcome?: () => void;
  /** 点击未就绪项的「前往设置」入口时触发。 */
  onOpenSettings?: () => void;
  /** 受控初始展开状态（常用于单测预览）。 */
  defaultOpen?: boolean;
  /** 附加到触发按钮的类名。 */
  className?: string;
}

/**
 * 面向具名 Provider 的多色品牌 SVG 徽标（复用已有 `HarnessBrandIcon`，并补齐 Antigravity / Gemini / 自定义首字母徽章）。
 */
export function ProviderBrandBadge({
  providerId,
  displayName,
  harnessKind,
  size = 16,
  className,
}: {
  readonly providerId: string;
  readonly displayName: string;
  readonly harnessKind?: HarnessKind | string;
  readonly size?: number;
  readonly className?: string;
}) {
  const idLower = providerId.toLowerCase();
  const gradId = React.useId();

  if (
    idLower === 'bamboo' ||
    idLower === 'claude-code' ||
    idLower === 'claude_code' ||
    idLower === 'codex' ||
    idLower === 'pi'
  ) {
    return (
      <HarnessBrandIcon
        kind={harnessKind !== undefined ? toHarnessIconKind(harnessKind) : idLower}
        size={size}
        className={className}
      />
    );
  }

  if (idLower.includes('antigravity')) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className={cn('shrink-0', className)}
      >
        <defs>
          <linearGradient id={gradId} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#60a5fa" />
            <stop offset="55%" stopColor="#818cf8" />
            <stop offset="100%" stopColor="#34d399" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="20" height="20" rx="6" fill={`url(#${gradId})`} />
        <path
          d="M12 6.5 17 17h-2.5l-1-2.3h-3L9.5 17H7l5-10.5Zm0 3.7-1.1 2.7h2.2L12 10.2Z"
          fill="#ffffff"
        />
      </svg>
    );
  }

  if (idLower.includes('gemini')) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className={cn('shrink-0', className)}
      >
        <defs>
          <linearGradient id={gradId} x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#3b82f6" />
            <stop offset="100%" stopColor="#a855f7" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="20" height="20" rx="6" fill={`url(#${gradId})`} />
        <path
          d="M12 5.8c.7 3.2 2.9 5.5 6.2 6.2-3.3.7-5.5 3-6.2 6.2-.7-3.2-2.9-5.5-6.2-6.2 3.3-.7 5.5-3 6.2-6.2Z"
          fill="#ffffff"
        />
      </svg>
    );
  }

  // 其余外部具名或自定义 Provider：生成沉静低饱和度的首字母圆角徽章
  const initial = (displayName.trim()[0] || providerId[0] || 'P').toUpperCase();
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.58)) }}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-[5px] border border-border/80 bg-muted font-mono font-semibold leading-none text-foreground/85',
        className,
      )}
    >
      {initial}
    </span>
  );
}

// ==============================
// 导出具名 Provider 选择器组件
// ==============================

const CAPABILITY_MATRIX_ITEMS: ReadonlyArray<{
  readonly key: keyof NamedProviderEntry['capabilities'];
  readonly label: string;
}> = [
  { key: 'supportsPlan', label: 'Plan' },
  { key: 'supportsElicitation', label: 'Elicitation' },
  { key: 'supportsMultimodalImage', label: '多模态图' },
  { key: 'supportsSteer', label: 'Steer' },
  { key: 'supportsFollowUp', label: 'FollowUp' },
  { key: 'supportsCheckpointUndo', label: '检查点' },
];

/**
 * `[Renderer]` 具名 Provider 选择器（基于 `@base-ui/react/popover` 附着卡片）。
 *
 * @remarks
 * - 彻底过滤隐藏裸 `ACP` 条目，界面仅呈现具名 Provider，协议策略退居右侧极淡等宽副标；
 * - 欢迎态支持三段分组（可用 / 待授权·可直接选中 / 默认折叠的未就绪）与底部悬停 Capability 摘要；
 * - 对话态转为只读徽标，点击展示能力矩阵与「携当前工作区与摘要，换用其他 Provider 新建对话 →」；
 * - 展开期间经 `useUiStore.setPopoverOpen` 广播遮挡信号防止 Electron 原生浏览视图穿透。
 */
export const ProviderSelectorPopover: React.FC<ProviderSelectorPopoverProps> = ({
  mode,
  activeProvider,
  providers,
  readOnly,
  onSelectProvider,
  onForkToWelcome,
  onOpenSettings,
  defaultOpen = false,
  className,
}) => {
  const [open, setOpen] = React.useState(defaultOpen);
  const [showUnavailable, setShowUnavailable] = React.useState(false);
  const [hoveredProviderId, setHoveredProviderId] = React.useState<string | null>(null);

  const isReadOnly = readOnly ?? mode === 'chat';
  const popSide = mode === 'welcome' ? 'bottom' : 'top';

  const visibleProviders = React.useMemo(() => filterVisibleProviders(providers), [providers]);
  const partitioned = React.useMemo(
    () => partitionProvidersByReadiness(visibleProviders),
    [visibleProviders],
  );

  const previewProvider = React.useMemo(() => {
    if (!hoveredProviderId) return activeProvider;
    return (
      visibleProviders.find((p) => p.providerId === hoveredProviderId) ?? activeProvider
    );
  }, [activeProvider, hoveredProviderId, visibleProviders]);

  React.useEffect(() => {
    if (!open) return;
    useUiStore.getState().setPopoverOpen(true);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [open]);

  const handleOpenChange = React.useCallback((nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      setHoveredProviderId(null);
    }
  }, []);

  const needsAuth = activeProvider.authStatus === 'auth_required';

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <Popover.Trigger
        type="button"
        data-slot="provider-selector-trigger"
        data-provider-id={activeProvider.providerId}
        data-readonly={isReadOnly ? 'true' : 'false'}
        aria-label={
          isReadOnly
            ? `当前会话 Provider：${activeProvider.displayName}（${activeProvider.transportLabel}）`
            : `选择智能体 Provider：当前 ${activeProvider.displayName}`
        }
        className={cn(
          'inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-lg border border-border/85 bg-muted/35 px-2 text-[12px] text-foreground tx-fast cursor-pointer hover:bg-accent',
          open && 'border-primary/50 bg-accent/80',
          className,
        )}
      >
        <ProviderBrandBadge
          providerId={activeProvider.providerId}
          displayName={activeProvider.displayName}
          harnessKind={activeProvider.harnessKind}
          size={15}
        />
        <span className="max-w-[116px] truncate font-medium text-foreground">
          {activeProvider.displayName}
        </span>
        {needsAuth ? (
          <span
            data-slot="provider-auth-dot"
            className="size-1.5 shrink-0 rounded-full bg-amber"
            title="当前 Provider 需完成授权"
          />
        ) : null}
        <span className="hidden font-mono text-[10px] text-muted-foreground/75 sm:inline">
          {activeProvider.transportLabel}
        </span>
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
            data-slot="provider-selector-popover"
            className="composer-baseui-popup popover-glass w-[min(352px,calc(100vw-24px))] overflow-hidden rounded-xl border border-border text-[12px] text-popover-foreground outline-none"
          >
            {isReadOnly ? (
              <div data-slot="provider-readonly-card" className="space-y-2.5 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2 font-medium text-foreground">
                    <ProviderBrandBadge
                      providerId={activeProvider.providerId}
                      displayName={activeProvider.displayName}
                      harnessKind={activeProvider.harnessKind}
                      size={16}
                    />
                    <span className="truncate">{activeProvider.displayName}</span>
                    {activeProvider.version ? (
                      <span className="truncate text-[11px] font-normal text-muted-foreground">
                        {activeProvider.version}
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                    {activeProvider.transportLabel}
                  </span>
                </div>

                <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                  {activeProvider.summary}
                </p>

                <div
                  data-slot="provider-capability-matrix"
                  className="flex flex-wrap gap-1"
                >
                  {CAPABILITY_MATRIX_ITEMS.map(({ key, label }) => {
                    const supported = Boolean(activeProvider.capabilities[key]);
                    return (
                      <span
                        key={key}
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[11px]',
                          supported
                            ? 'bg-primary/12 text-primary'
                            : 'bg-muted text-muted-foreground/70 line-through',
                        )}
                      >
                        {label}
                      </span>
                    );
                  })}
                </div>

                {onForkToWelcome ? (
                  <button
                    type="button"
                    data-slot="provider-fork-action"
                    onClick={() => {
                      handleOpenChange(false);
                      onForkToWelcome();
                    }}
                    className="w-full rounded-lg border border-border bg-muted/45 px-2.5 py-1.5 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                  >
                    携当前工作区与摘要，换用其他 Provider 新建对话 →
                  </button>
                ) : null}
              </div>
            ) : (
              <div>
                <div className="flex items-center justify-between border-b border-border/70 px-3 py-2 text-[11.5px] text-muted-foreground">
                  <span className="font-medium text-foreground">选择智能体 Provider</span>
                  <span>协议策略仅作副标</span>
                </div>

                <div className="max-h-64 space-y-2 overflow-y-auto p-1.5">
                  {/* 第一段：可用分组（默认展开） */}
                  {partitioned.ready.length > 0 ? (
                    <div data-slot="provider-group-ready">
                      <div className="px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                        可用 ({partitioned.ready.length})
                      </div>
                      <div className="space-y-0.5">
                        {partitioned.ready.map((item) => {
                          const isSelected = item.providerId === activeProvider.providerId;
                          return (
                            <button
                              key={item.providerId}
                              type="button"
                              data-slot="provider-option"
                              data-provider-id={item.providerId}
                              data-auth-status="ready"
                              onMouseEnter={() => setHoveredProviderId(item.providerId)}
                              onFocus={() => setHoveredProviderId(item.providerId)}
                              onClick={() => {
                                onSelectProvider?.(item);
                                handleOpenChange(false);
                              }}
                              className={cn(
                                'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left tx-fast cursor-pointer',
                                isSelected
                                  ? 'bg-accent text-foreground'
                                  : 'text-foreground hover:bg-accent/70',
                              )}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <ProviderBrandBadge
                                  providerId={item.providerId}
                                  displayName={item.displayName}
                                  harnessKind={item.harnessKind}
                                  size={16}
                                />
                                <span className="truncate text-[13px] font-medium text-foreground">
                                  {item.displayName}
                                </span>
                                {item.version ? (
                                  <span className="truncate text-[11px] text-muted-foreground/80">
                                    {item.version}
                                  </span>
                                ) : null}
                              </span>
                              <span className="flex shrink-0 items-center gap-1.5">
                                <span className="font-mono text-[10.5px] text-muted-foreground/75">
                                  {item.transportLabel}
                                </span>
                                {isSelected ? (
                                  <Check className="size-3.5 text-primary" strokeWidth={2} />
                                ) : null}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {/* 第二段：待授权分组（绝不禁用置灰，允许直接选中） */}
                  {partitioned.authRequired.length > 0 ? (
                    <div data-slot="provider-group-auth">
                      <div className="px-2 py-0.5 text-[10.5px] font-medium text-amber">
                        待授权 · 可直接选中 ({partitioned.authRequired.length})
                      </div>
                      <div className="space-y-0.5">
                        {partitioned.authRequired.map((item) => {
                          const isSelected = item.providerId === activeProvider.providerId;
                          return (
                            <button
                              key={item.providerId}
                              type="button"
                              data-slot="provider-option"
                              data-provider-id={item.providerId}
                              data-auth-status="auth_required"
                              onMouseEnter={() => setHoveredProviderId(item.providerId)}
                              onFocus={() => setHoveredProviderId(item.providerId)}
                              onClick={() => {
                                onSelectProvider?.(item);
                                handleOpenChange(false);
                              }}
                              className={cn(
                                'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left tx-fast cursor-pointer',
                                isSelected
                                  ? 'bg-accent text-foreground'
                                  : 'text-foreground hover:bg-accent/70',
                              )}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <ProviderBrandBadge
                                  providerId={item.providerId}
                                  displayName={item.displayName}
                                  harnessKind={item.harnessKind}
                                  size={16}
                                />
                                <span className="truncate text-[13px] font-medium text-foreground">
                                  {item.displayName}
                                </span>
                                <span className="shrink-0 rounded bg-amber-soft px-1.5 py-0.5 text-[10px] font-medium text-amber">
                                  需授权
                                </span>
                              </span>
                              <span className="flex shrink-0 items-center gap-1.5">
                                <span className="font-mono text-[10.5px] text-muted-foreground/75">
                                  {item.transportLabel}
                                </span>
                                {isSelected ? (
                                  <Check className="size-3.5 text-primary" strokeWidth={2} />
                                ) : null}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {/* 第三段：未就绪分组（默认折叠收拢） */}
                  {partitioned.unavailable.length > 0 ? (
                    <div
                      data-slot="provider-group-unavailable"
                      className="border-t border-border/60 pt-1"
                    >
                      <button
                        type="button"
                        data-slot="provider-unavailable-toggle"
                        aria-expanded={showUnavailable}
                        onClick={() => setShowUnavailable((prev) => !prev)}
                        className="flex w-full items-center justify-between rounded-lg px-2 py-1 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent/60"
                      >
                        <span>查看 {partitioned.unavailable.length} 个未就绪 Provider</span>
                        <ChevronDown
                          className={cn(
                            'size-3.5 transition-transform duration-150',
                            showUnavailable && 'rotate-180',
                          )}
                          strokeWidth={1.75}
                        />
                      </button>

                      {showUnavailable ? (
                        <div className="mt-1 space-y-1">
                          {partitioned.unavailable.map((item) => (
                            <div
                              key={item.providerId}
                              data-slot="provider-option-unavailable"
                              data-provider-id={item.providerId}
                              onMouseEnter={() => setHoveredProviderId(item.providerId)}
                              className="rounded-lg px-2.5 py-1.5 opacity-60 hover:bg-accent/40"
                            >
                              <div className="flex items-center justify-between gap-2 text-[12.5px]">
                                <span className="flex min-w-0 items-center gap-2">
                                  <ProviderBrandBadge
                                    providerId={item.providerId}
                                    displayName={item.displayName}
                                    harnessKind={item.harnessKind}
                                    size={15}
                                  />
                                  <span className="truncate">{item.displayName}</span>
                                </span>
                                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                                  {item.transportLabel}
                                </span>
                              </div>
                              <div className="mt-0.5 flex items-center justify-between gap-2 pl-6 text-[11px] text-muted-foreground">
                                <span className="truncate">
                                  {item.unavailableReason || '当前节点尚未检测到该运行时'}
                                </span>
                                {onOpenSettings ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      handleOpenChange(false);
                                      onOpenSettings();
                                    }}
                                    className="inline-flex shrink-0 items-center gap-0.5 text-primary hover:underline cursor-pointer"
                                  >
                                    <Settings className="size-3" strokeWidth={1.75} />
                                    <span>设置</span>
                                  </button>
                                ) : null}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                {/* 底部固定一行悬停 Capability 摘要 */}
                <div
                  data-slot="provider-capability-summary"
                  className="border-t border-border/80 bg-muted/45 px-3 py-2 text-[11.5px] leading-snug text-muted-foreground"
                >
                  {previewProvider.summary}
                </div>
              </div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
};
ProviderSelectorPopover.displayName = 'ProviderSelectorPopover';
