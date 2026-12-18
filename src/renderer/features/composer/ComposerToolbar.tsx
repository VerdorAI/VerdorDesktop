import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import {
  ArrowLeft,
  ArrowUp,
  AtSign,
  Hash,
  Loader2,
  Paperclip,
  Plus,
  SlashSquare,
  Square,
} from 'lucide-react';
import type { MentionCandidate__Output } from '@shared/types/index';
import {
  PopoverActionRow,
  PopoverSearchRow,
  PopoverSectionLabel,
} from '@/components/ui/headless-popover';
import { PromptInputAction } from '@/components/ui/prompt-input';
import type { HarnessCapabilitySummary } from '@/entities/harness/capabilities';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import type { PluginMentionItem, RunningSubmitMode } from './composerTriggers';
import {
  ModelConfigPopover,
  type ContinuationTargetSelection,
} from './ModelConfigPopover';
import { PermissionModePopover } from './PermissionModePopover';
import type {
  NamedProviderEntry,
  PartialSessionConfigPatch,
  SessionConfigOption,
} from './providerCatalog';
import {
  SlashCommandListContent,
  type SlashCommandEntry,
} from './SlashCommandPopover';

// ==============================
// 导出极简底部操作行属性契约
// ==============================

/**
 * {@link ComposerToolbar} 组件的输入属性。
 */
export interface ComposerToolbarProps {
  /** 当前所处模式：欢迎态向下附着、对话态向上附着。 */
  mode: 'welcome' | 'chat';
  /** 当前会话 ID（欢迎态为 `null`）。 */
  sessionId?: string | null;
  /** 是否处于断连状态。 */
  isDisconnected: boolean;
  /** 当前是否处于发送/建会提交中。 */
  isSubmitting?: boolean;
  /** 活跃对话轮次是否正在执行中。 */
  isTurnRunning: boolean;
  /** 当前选择的运行态提交模式（`'steer'` 或 `'follow_up'`，由设置直接决定）。 */
  runningMode?: RunningSubmitMode;
  /** 当前会话是否支持运行中无中断同轮插入（BUG 0138）。 */
  steerSupported?: boolean;
  /** 是否处于旧版无服务端队列的本机暂存兜底模式。 */
  isLocalQueueMode?: boolean;
  /** 兼容保留：切换运行态提交模式回调（不再在输入栏直接呈现切换按钮）。 */
  onSelectRunningMode?: (mode: RunningSubmitMode) => void;
  /** 兼容保留：交替切换 Steer/FollowUp。 */
  onToggleRunningMode?: () => void;
  /** 当前 Harness 能力汇总。 */
  capabilitySummary: HarnessCapabilitySummary;
  /** 当前选定或会话绑定的具名 Provider。 */
  activeProvider: NamedProviderEntry;
  /** 节点探测并过滤裸 ACP 后的具名 Provider 目录。 */
  providers: readonly NamedProviderEntry[];
  /** 是否允许在当前状态切换 Provider（欢迎态为 `true`，对话态为只读 `false`）。 */
  canSwitchProvider: boolean;
  /** 欢迎态切换选中 Provider 回调。 */
  onSelectProvider: (provider: NamedProviderEntry) => void;
  /** 当前引擎选中的账号 ID（`design/0068`）。 */
  selectedAccountId?: string;
  /** 欢迎态切换多账号引擎所选账号回调（`design/0068`）。 */
  onSelectAccount?: (providerId: string, accountId: string) => void;
  /** 是否在对话态模型选择器中开启跨渠道对话接续目标点选（`design/0050`）。 */
  continuationEnabled?: boolean;
  /** 对话态点选目标渠道具体模型回调。 */
  onSelectContinuationTarget?: (target: ContinuationTargetSelection) => void;
  /** 当前已点选但尚未确认的待切换目标标识。 */
  pendingContinuationTarget?: {
    readonly providerId: string;
    readonly accountId?: string;
    readonly modelValue?: string;
    readonly modelId?: string;
  } | null;
  /** 重新点选当前模型时清除待切换目标回调。 */
  onCancelPendingContinuation?: () => void;
  /** 当前是否存在未确认的跨渠道接续目标（拦截直接发送）。 */
  hasPendingContinuation?: boolean;
  /** 对话态点击「携当前工作区与摘要，换用其他 Provider 新建对话 →」回调。 */
  onForkToWelcome?: () => void;
  /** 打开设置的轻量回调。 */
  onOpenSettings?: () => void;
  /** 当前生效的三段式模型/Effort/速度/权限配置项。 */
  configOptions: readonly SessionConfigOption[];
  /** 后台是否正在异步重启引擎以应用权限切换。 */
  permissionSwitching?: boolean;
  /** 当前所选智能体是否正在后台预热模型列表与思考深度。 */
  warmingUp?: boolean;
  /** 可选兜底模型显示名。 */
  fallbackModelLabel?: string;
  /** 单项局部配置更新回调（遵循 `incidents/0008`）。 */
  onChangeConfigOption?: (patch: PartialSessionConfigPatch) => Promise<void> | void;
  /** 点击 `+` 菜单「添加外部图片 / 文件」时触发。 */
  onPickExternalFiles: () => void;
  /** 点击 `+` 菜单打开或插入 `@` / `#` / `/` 触发器。 */
  onTriggerShortcut: (kind: 'mention' | 'hash' | 'slash') => void;
  /** 可选快速 `@` 候选（用于在 `+` 子视图直接点选并插入当前光标后）。 */
  quickMentionCandidates?: readonly MentionCandidate__Output[];
  /** 在 `+` 子视图直接选中 `@` 文件候选回调。 */
  onQuickSelectMention?: (candidate: MentionCandidate__Output) => void;
  /** 可选快速 `#` 插件实体候选（用于在 `+` 子视图直接点选并插入当前光标后）。 */
  quickPluginItems?: readonly PluginMentionItem[];
  /** 在 `+` 子视图直接选中 `#` 插件实体回调。 */
  onQuickSelectPluginItem?: (item: PluginMentionItem) => void;
  /** 可选 `/` 指令与 Skill 兼容条目（用于在 `+` 子视图直接点选）。 */
  quickSlashCommands?: readonly SlashCommandEntry[];
  /** 在 `+` 子视图直接选中 `/` 指令回调。 */
  onQuickSelectSlashCommand?: (command: SlashCommandEntry) => void;
  /** 是否正处于中断请求发送中。 */
  interrupting: boolean;
  /** 点击中断按钮回调。 */
  onInterrupt: () => void;
  /** 主发送按钮是否禁用。 */
  submitDisabled: boolean;
  /** 点击主发送按钮回调。 */
  onSubmit: () => void;
}

type PlusMenuView = 'root' | 'mention' | 'hash' | 'slash';

// ==============================
// 导出极简底部操作行组件（零 border-t / 零 hr）
// ==============================

/**
 * `[Renderer]` 独立浮起输入卡片底部的极简操作行（严格零 `hr` / 零 `border-t` 分割线）。
 *
 * @remarks
 * - **左侧**：**`+`** `@base-ui/react/popover` 聚合按钮（外部附件、`@` Daemon 引用、`#` 插件实体与 `/` 指令/技能）
 *   紧邻独立的 {@link PermissionModePopover} 执行权限切换胶囊；
 * - **右侧**：严格遵循 `design/0019` 认知顺序排布：
 *   **`ModelConfigPopover`（智能体与模型/思考/速度合一胶囊）→ 运行态队列指示 → 单槽位主动作按钮（空闲/可排队发送时为发送按钮，运行且无待发内容时原地切换为中断按钮）**。
 */
export function ComposerToolbar({
  mode,
  sessionId = null,
  isDisconnected,
  isSubmitting = false,
  isTurnRunning,
  runningMode = 'steer',
  steerSupported = false,
  isLocalQueueMode = false,
  onSelectRunningMode,
  activeProvider,
  providers,
  canSwitchProvider,
  onSelectProvider,
  selectedAccountId,
  onSelectAccount,
  continuationEnabled = false,
  onSelectContinuationTarget,
  pendingContinuationTarget = null,
  onCancelPendingContinuation,
  hasPendingContinuation = false,
  onForkToWelcome,
  onOpenSettings,
  configOptions,
  permissionSwitching = false,
  warmingUp = false,
  fallbackModelLabel,
  onChangeConfigOption,
  onPickExternalFiles,
  onTriggerShortcut,
  quickMentionCandidates = [],
  onQuickSelectMention,
  quickPluginItems = [],
  onQuickSelectPluginItem,
  quickSlashCommands = [],
  onQuickSelectSlashCommand,
  interrupting,
  onInterrupt,
  submitDisabled,
  onSubmit,
}: ComposerToolbarProps) {
  const [plusOpen, setPlusOpen] = React.useState(false);
  const [plusView, setPlusView] = React.useState<PlusMenuView>('root');
  const [slashQuery, setSlashQuery] = React.useState('');

  React.useEffect(() => {
    if (!plusOpen) return;
    useUiStore.getState().setPopoverOpen(true);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [plusOpen]);

  const handlePlusOpenChange = React.useCallback((nextOpen: boolean) => {
    setPlusOpen(nextOpen);
    if (!nextOpen) {
      setPlusView('root');
      setSlashQuery('');
    }
  }, []);

  const availableSlashCommands = React.useMemo(
    () => quickSlashCommands.filter((cmd) => cmd.available),
    [quickSlashCommands],
  );
  const filteredSlashCommands = React.useMemo(() => {
    const q = slashQuery.trim().replace(/^\/+/, '').toLowerCase();
    if (!q) return availableSlashCommands;
    return availableSlashCommands.filter(
      (cmd) =>
        cmd.name.toLowerCase().includes(q) ||
        cmd.description.toLowerCase().includes(q) ||
        (cmd.sourceLabel ?? '').toLowerCase().includes(q),
    );
  }, [availableSlashCommands, slashQuery]);

  const popSide = mode === 'welcome' ? 'bottom' : 'top';
  const supportsImage = activeProvider.capabilities.supportsMultimodalImage;

  const sendTooltip = hasPendingContinuation
    ? '请先在上方接续面板确认后再发送'
    : isTurnRunning
      ? runningMode === 'steer'
        ? isLocalQueueMode
          ? '本轮结束后优先发送 (Enter)'
          : steerSupported
            ? '插入当前轮 (Enter · ⌘/Ctrl+Enter 改为排队)'
            : '提交插入请求由服务端校验 (Enter · ⌘/Ctrl+Enter 改为排队)'
        : '排队等待本轮结束后发送 (Enter · ⌘/Ctrl+Enter 改为插入)'
      : '发送消息 (Enter)';

  // 对话运行中在主动作按钮左侧展示轻量的「插入 / 排队」模式指示与切换器（仅做意图展示与偏好切换，裁决全归后端）。
  const showRunningModeSwitch =
    mode === 'chat' && isTurnRunning && !hasPendingContinuation && !isLocalQueueMode;

  // 对话运行中且无法发送排队内容（如输入框为空）时，在原发送按钮槽位原地切换为停止按钮，避免并排出现两个按钮。
  const showInterruptInPlace =
    !hasPendingContinuation &&
    mode === 'chat' &&
    isTurnRunning &&
    submitDisabled &&
    !isSubmitting;

  return (
    <div
      data-slot="composer-toolbar"
      className="flex flex-wrap items-center justify-between gap-2 px-3 pt-1 pb-3 sm:px-3.5"
    >
      {/* 左侧：+ 聚合入口紧邻独立执行权限切换胶囊 */}
      <div className="flex items-center gap-1.5">
        <Popover.Root open={plusOpen} onOpenChange={handlePlusOpenChange}>
          <Popover.Trigger
            type="button"
            disabled={isDisconnected || isSubmitting}
            data-slot="composer-plus-trigger"
            aria-label="添加文件、引用或指令"
            title="添加图片或文件、引用文件与对话 (@)、扩展引用 (#) 或使用指令 (/)"
            className={cn(
              'flex size-7 items-center justify-center rounded-md border border-border/80 bg-muted/40 text-foreground/85 tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45',
              plusOpen && 'border-primary/45 bg-accent text-foreground',
            )}
          >
            <Plus
              className={cn(
                'size-3.5 transition-transform duration-150',
                plusOpen && 'rotate-45',
              )}
              strokeWidth={1.75}
            />
          </Popover.Trigger>

          <Popover.Portal>
            <Popover.Positioner
              side={popSide}
              align="start"
              sideOffset={8}
              collisionPadding={12}
              className="z-[var(--z-popover)]"
            >
              <Popover.Popup
                data-slot="composer-plus-popover"
                className={cn(
                  'composer-baseui-popup popover-glass overflow-hidden rounded-xl border border-[var(--popover-border)] p-1.5 text-[12px] text-popover-foreground outline-none select-none',
                  plusView === 'root'
                    ? 'w-[min(316px,calc(100vw-24px))]'
                    : 'w-[min(340px,calc(100vw-24px))]',
                )}
              >
                {plusView === 'root' ? (
                  <div className="space-y-0.5">
                    <button
                      type="button"
                      data-slot="plus-item-external-file"
                      onClick={() => {
                        handlePlusOpenChange(false);
                        onPickExternalFiles();
                      }}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left tx-fast cursor-pointer hover:bg-accent',
                        !supportsImage && 'opacity-70',
                      )}
                    >
                      <Paperclip className="size-4 shrink-0 text-primary" strokeWidth={1.75} />
                      <span className="min-w-0">
                        <span className="block font-medium text-foreground">
                          添加图片或文件
                        </span>
                        <span className="block truncate text-[11px] text-muted-foreground">
                          {supportsImage
                            ? '附加到当前消息'
                            : '当前智能体仅支持非图片文件'}
                        </span>
                      </span>
                    </button>

                    <button
                      type="button"
                      data-slot="plus-item-mention"
                      onClick={() => {
                        if (quickMentionCandidates.length > 0 && onQuickSelectMention) {
                          setPlusView('mention');
                        } else {
                          handlePlusOpenChange(false);
                          onTriggerShortcut('mention');
                        }
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left tx-fast cursor-pointer hover:bg-accent"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <AtSign className="size-4 shrink-0 text-lapis" strokeWidth={1.75} />
                        <span className="min-w-0">
                          <span className="block font-medium text-foreground">
                            文件与对话 (@)
                          </span>
                          <span className="block truncate text-[11px] text-muted-foreground">
                            引用项目文件或历史对话，插入光标位置
                          </span>
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                        @
                      </span>
                    </button>

                    <button
                      type="button"
                      data-slot="plus-item-hash"
                      onClick={() => {
                        if (quickPluginItems.length > 0 && onQuickSelectPluginItem) {
                          setPlusView('hash');
                        } else {
                          handlePlusOpenChange(false);
                          onTriggerShortcut('hash');
                        }
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left tx-fast cursor-pointer hover:bg-accent"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Hash className="size-4 shrink-0 text-primary" strokeWidth={1.75} />
                        <span className="min-w-0">
                          <span className="block font-medium text-foreground">扩展引用 (#)</span>
                          <span className="block truncate text-[11px] text-muted-foreground">
                            引用已启用扩展提供的内容
                          </span>
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                        #
                      </span>
                    </button>

                    <button
                      type="button"
                      data-slot="plus-item-slash"
                      onClick={() => {
                        if (quickSlashCommands.length > 0 && onQuickSelectSlashCommand) {
                          setPlusView('slash');
                        } else {
                          handlePlusOpenChange(false);
                          onTriggerShortcut('slash');
                        }
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left tx-fast cursor-pointer hover:bg-accent"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <SlashSquare
                          className="size-4 shrink-0 text-muted-foreground"
                          strokeWidth={1.75}
                        />
                        <span className="min-w-0">
                          <span className="block font-medium text-foreground">
                            指令与技能 (/)
                          </span>
                          <span className="block truncate text-[11px] text-muted-foreground">
                            使用快捷指令与工作流技能
                          </span>
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                        /
                      </span>
                    </button>
                  </div>
                ) : null}

                {plusView === 'mention' ? (
                  <div className="space-y-1">
                    <PopoverSectionLabel
                      className="px-1 py-0.5"
                      title={
                        <button
                          type="button"
                          onClick={() => setPlusView('root')}
                          className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent/70"
                        >
                          <ArrowLeft
                            className="size-3.5 text-muted-foreground"
                            strokeWidth={1.85}
                          />
                          <span>文件与对话</span>
                        </button>
                      }
                      trailing={
                        <span className="pr-1 font-mono text-[10.5px] tabular">
                          {Math.min(quickMentionCandidates.length, 8)}
                        </span>
                      }
                    />
                    <div className="max-h-52 space-y-0.5 overflow-y-auto">
                      {quickMentionCandidates.slice(0, 8).map((candidate) => (
                        <button
                          key={candidate.path}
                          type="button"
                          onClick={() => {
                            handlePlusOpenChange(false);
                            onQuickSelectMention?.(candidate);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent/70"
                        >
                          <span className="min-w-0 truncate font-mono text-[11.5px] text-foreground">
                            {candidate.label || candidate.path}
                          </span>
                          <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {candidate.kind === 'session' ? '对话' : '文件'}
                          </span>
                        </button>
                      ))}
                    </div>
                    <PopoverActionRow
                      onClick={() => {
                        handlePlusOpenChange(false);
                        onTriggerShortcut('mention');
                      }}
                      className="text-muted-foreground"
                      trailing={<span className="font-mono text-[11px]">@</span>}
                    >
                      在输入框键入 @ 检索全部文件
                    </PopoverActionRow>
                  </div>
                ) : null}

                {plusView === 'hash' ? (
                  <div className="space-y-1">
                    <PopoverSectionLabel
                      className="px-1 py-0.5"
                      title={
                        <button
                          type="button"
                          onClick={() => setPlusView('root')}
                          className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent/70"
                        >
                          <ArrowLeft
                            className="size-3.5 text-muted-foreground"
                            strokeWidth={1.85}
                          />
                          <span>扩展引用</span>
                        </button>
                      }
                      trailing={
                        <span className="pr-1 font-mono text-[10.5px] tabular">
                          {Math.min(quickPluginItems.length, 8)}
                        </span>
                      }
                    />
                    <div className="max-h-52 space-y-0.5 overflow-y-auto">
                      {quickPluginItems.slice(0, 8).map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => {
                            handlePlusOpenChange(false);
                            onQuickSelectPluginItem?.(item);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent/70"
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-[12px] font-medium text-foreground">
                              {item.label}
                            </span>
                            {item.note ? (
                              <span className="block truncate text-[11px] text-muted-foreground">
                                {item.note}
                              </span>
                            ) : null}
                          </span>
                          <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                            {item.pluginId}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                {plusView === 'slash' ? (
                  <div data-slot="composer-plus-slash-view" className="space-y-1">
                    {/* 1. 顶部无头返回 + 柔底搜索融合行（零重页眉、零横线） */}
                    {availableSlashCommands.length >= 6 ? (
                      <PopoverSearchRow
                        value={slashQuery}
                        onChange={setSlashQuery}
                        placeholder="筛选指令或技能…"
                        ariaLabel="筛选指令与技能"
                        clearAriaLabel="清空指令筛选"
                        leadingSlot={
                          <button
                            type="button"
                            onClick={() => {
                              setPlusView('root');
                              setSlashQuery('');
                            }}
                            aria-label="返回上一级菜单"
                            className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground"
                          >
                            <ArrowLeft className="size-3.5" strokeWidth={1.85} />
                          </button>
                        }
                        trailingSlot={
                          <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular">
                            {filteredSlashCommands.length}
                          </span>
                        }
                      />
                    ) : (
                      <PopoverSectionLabel
                        className="px-1 py-0.5"
                        title={
                          <button
                            type="button"
                            onClick={() => {
                              setPlusView('root');
                              setSlashQuery('');
                            }}
                            aria-label="返回上一级菜单"
                            className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent/70"
                          >
                            <ArrowLeft
                              className="size-3.5 text-muted-foreground"
                              strokeWidth={1.85}
                            />
                            <span>指令与技能</span>
                          </button>
                        }
                        trailing={
                          <span className="pr-1 font-mono text-[10.5px] tabular">
                            {filteredSlashCommands.length}
                          </span>
                        }
                      />
                    )}

                    {/* 2. 分组指令与技能列表 */}
                    <div className="max-h-60 overflow-y-auto">
                      <SlashCommandListContent
                        commands={filteredSlashCommands}
                        emptyTitle={
                          slashQuery.trim()
                            ? `未找到匹配「${slashQuery.trim()}」的指令或技能`
                            : '暂无可用指令或技能'
                        }
                        emptyDescription="试试输入 compact 或在输入框直接键入 / 查看全部。"
                        onSelect={(cmd) => {
                          handlePlusOpenChange(false);
                          onQuickSelectSlashCommand?.(cmd);
                        }}
                      />
                    </div>

                    {/* 3. 末行融入快捷键跳转（零横线、零脚栏底色、零键帽框） */}
                    <PopoverActionRow
                      onClick={() => {
                        handlePlusOpenChange(false);
                        onTriggerShortcut('slash');
                      }}
                      className="text-muted-foreground"
                      trailing={<span className="font-mono text-[11px]">/</span>}
                    >
                      在输入框键入 / 实时补全
                    </PopoverActionRow>
                  </div>
                ) : null}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>

        <PermissionModePopover
          mode={mode}
          variant="popover"
          sessionId={sessionId}
          providerId={activeProvider.providerId}
          configOptions={configOptions}
          onChangeOption={onChangeConfigOption}
          disabled={isDisconnected || isSubmitting}
          reopening={permissionSwitching}
        />
      </div>

      {/* 右侧严格按认知顺序：Provider 与模型/Effort/速度合一选项框 → 单槽位主动作按钮（与同排控件等高 `size-7`） */}
      <div
        data-slot="composer-toolbar-right"
        className="flex max-w-full min-w-0 flex-wrap items-center gap-1.5"
      >
        <ModelConfigPopover
          mode={mode}
          sessionId={sessionId}
          provider={activeProvider}
          providers={providers}
          readOnlyProvider={!canSwitchProvider}
          onSelectProvider={onSelectProvider}
          selectedAccountId={selectedAccountId}
          onSelectAccount={onSelectAccount}
          continuationEnabled={continuationEnabled}
          onSelectContinuationTarget={onSelectContinuationTarget}
          pendingContinuationTarget={pendingContinuationTarget}
          onCancelPendingContinuation={onCancelPendingContinuation}
          onForkToWelcome={onForkToWelcome}
          onOpenSettings={onOpenSettings}
          configOptions={configOptions}
          warmingUp={warmingUp}
          fallbackModelLabel={fallbackModelLabel}
          onChangeOption={onChangeConfigOption}
          disabled={isDisconnected || isSubmitting}
        />

        {showRunningModeSwitch ? (
          <div
            role="group"
            aria-label="运行中发送方式"
            data-slot="composer-running-mode-switch"
            data-running-mode={runningMode}
            data-steer-supported={steerSupported ? 'true' : 'false'}
            className="inline-flex h-7 shrink-0 items-center rounded-md border border-border/80 bg-muted/45 p-0.5 text-[11px] select-none"
          >
            <button
              type="button"
              data-slot="composer-mode-steer"
              aria-pressed={runningMode === 'steer'}
              disabled={isDisconnected || isSubmitting}
              title={
                steerSupported
                  ? '插入当前轮：在当前步骤完成后直接补充，不中断任务（Enter）'
                  : '当前助手暂未声明支持运行中插入，发送后由服务端校验并保留草稿'
              }
              onClick={() => onSelectRunningMode?.('steer')}
              className={cn(
                'inline-flex h-6 cursor-pointer items-center rounded-sm px-2 font-medium tx-fast disabled:pointer-events-none disabled:opacity-50',
                runningMode === 'steer'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              插入
            </button>
            <button
              type="button"
              data-slot="composer-mode-follow-up"
              aria-pressed={runningMode === 'follow_up'}
              disabled={isDisconnected || isSubmitting}
              title="排队发送：等待当前整轮正常结束后按顺序发送（Enter）"
              onClick={() => onSelectRunningMode?.('follow_up')}
              className={cn(
                'inline-flex h-6 cursor-pointer items-center rounded-sm px-2 font-medium tx-fast disabled:pointer-events-none disabled:opacity-50',
                runningMode === 'follow_up'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              排队
            </button>
          </div>
        ) : null}

        {showInterruptInPlace ? (
          <PromptInputAction tooltip="中断当前轮次 (Esc)">
            <button
              type="button"
              onClick={onInterrupt}
              disabled={interrupting || isDisconnected}
              aria-label="中断当前轮次"
              data-slot="composer-interrupt-btn"
              className="flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-secondary text-foreground tx-fast cursor-pointer hover:bg-destructive/15 hover:text-destructive active:scale-95 disabled:pointer-events-none disabled:opacity-50"
            >
              <Square className="size-3 fill-current" strokeWidth={1.75} />
            </button>
          </PromptInputAction>
        ) : (
          <PromptInputAction tooltip={sendTooltip}>
            <button
              type="button"
              onClick={onSubmit}
              disabled={submitDisabled && !hasPendingContinuation}
              aria-label={hasPendingContinuation ? '请在上方确认切换渠道后发送' : '发送'}
              data-slot="composer-send-btn"
              data-continuation-intercept={hasPendingContinuation ? 'true' : undefined}
              className={cn(
                'flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground tx-fast cursor-pointer hover:opacity-90 active:scale-95 disabled:pointer-events-none',
                isSubmitting ? 'disabled:opacity-85' : 'disabled:opacity-40',
              )}
            >
              {isSubmitting ? (
                <Loader2 className="size-3.5 spin-slow" strokeWidth={2} />
              ) : (
                <ArrowUp className="size-3.5" strokeWidth={2} />
              )}
            </button>
          </PromptInputAction>
        )}
      </div>
    </div>
  );
}
