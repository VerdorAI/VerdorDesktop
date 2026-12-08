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
  Search,
  Slash,
  SlashSquare,
  Square,
  X,
} from 'lucide-react';
import type { MentionCandidate__Output } from '@shared/types/index';
import { PromptInputAction } from '@/components/ui/prompt-input';
import type { HarnessCapabilitySummary } from '@/entities/harness/capabilities';
import { cn } from '@/lib/utils';
import { useUiStore, type ChatStageStyle } from '@/stores/ui.store';
import type { PluginMentionItem, RunningSubmitMode } from './composerTriggers';
import { ModelConfigPopover } from './ModelConfigPopover';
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
  /** 纯对话主区风格预设（风格 C「精密手账」启用内联 4 段权限速切）。 */
  chatStageStyle?: ChatStageStyle;
  /** 当前会话 ID（欢迎态为 `null`）。 */
  sessionId?: string | null;
  /** 是否处于断连状态。 */
  isDisconnected: boolean;
  /** 当前是否处于发送/建会提交中。 */
  isSubmitting?: boolean;
  /** 活跃对话轮次是否正在执行中。 */
  isTurnRunning: boolean;
  /** 当前选择的运行态提交模式（`'steer'` 或 `'follow_up'`）。 */
  runningMode: RunningSubmitMode;
  /** 切换运行态提交模式（`'steer'` / `'follow_up'`）。 */
  onSelectRunningMode: (mode: RunningSubmitMode) => void;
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
  /** 对话态点击「携当前工作区与摘要，换用其他 Provider 新建对话 →」回调。 */
  onForkToWelcome?: () => void;
  /** 打开设置的轻量回调。 */
  onOpenSettings?: () => void;
  /** 当前生效的三段式模型/Effort/速度/权限配置项。 */
  configOptions: readonly SessionConfigOption[];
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
  chatStageStyle = 'quiet-tactile',
  sessionId = null,
  isDisconnected,
  isSubmitting = false,
  isTurnRunning,
  runningMode,
  onSelectRunningMode,
  capabilitySummary,
  activeProvider,
  providers,
  canSwitchProvider,
  onSelectProvider,
  onForkToWelcome,
  onOpenSettings,
  configOptions,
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
  const steerSupported = capabilitySummary.features.steer.supported;
  const followUpSupported = capabilitySummary.features.followUp.supported;
  const hasServerQueue = steerSupported || followUpSupported;
  const supportsImage = activeProvider.capabilities.supportsMultimodalImage;

  const sendTooltip = isTurnRunning
    ? hasServerQueue
      ? runningMode === 'steer'
        ? '运行中插队调整方向 (Enter)'
        : '加入待发队列，完成后继续 (Enter)'
      : '加入待发队列 (Enter)'
    : '发送消息 (Enter)';

  // 对话运行中且无法发送排队内容（如输入框为空）时，在原发送按钮槽位原地切换为停止按钮，避免并排出现两个按钮。
  const showInterruptInPlace =
    mode === 'chat' && isTurnRunning && submitDisabled && !isSubmitting;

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
            disabled={isDisconnected}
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
                  'composer-baseui-popup popover-glass overflow-hidden rounded-xl border border-[var(--popover-border)] text-[12.5px] text-popover-foreground outline-none',
                  plusView === 'slash'
                    ? 'w-[min(380px,calc(100vw-24px))] p-0 text-[12px]'
                    : plusView === 'root'
                      ? 'w-[min(324px,calc(100vw-24px))] p-1.5'
                      : 'w-[min(340px,calc(100vw-24px))] p-1.5',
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
                  <div className="space-y-0.5">
                    <div className="flex items-center justify-between px-2 py-1 text-[11px] text-muted-foreground">
                      <span className="font-medium text-foreground">文件与对话 (@)</span>
                      <button
                        type="button"
                        onClick={() => setPlusView('root')}
                        className="text-primary hover:underline cursor-pointer"
                      >
                        返回
                      </button>
                    </div>
                    <div className="max-h-52 space-y-0.5 overflow-y-auto">
                      {quickMentionCandidates.slice(0, 8).map((candidate) => (
                        <button
                          key={candidate.path}
                          type="button"
                          onClick={() => {
                            handlePlusOpenChange(false);
                            onQuickSelectMention?.(candidate);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
                        >
                          <span className="min-w-0 truncate font-mono text-[11.5px] text-foreground">
                            {candidate.label || candidate.path}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                            {candidate.kind === 'session' ? '对话' : '文件'}
                          </span>
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        handlePlusOpenChange(false);
                        onTriggerShortcut('mention');
                      }}
                      className="mt-1 w-full rounded-md border border-border/70 px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                    >
                      在输入框中键入 @ 实时检索全部文件…
                    </button>
                  </div>
                ) : null}

                {plusView === 'hash' ? (
                  <div className="space-y-0.5">
                    <div className="flex items-center justify-between px-2 py-1 text-[11px] text-muted-foreground">
                      <span className="font-medium text-foreground">扩展引用 (#)</span>
                      <button
                        type="button"
                        onClick={() => setPlusView('root')}
                        className="text-primary hover:underline cursor-pointer"
                      >
                        返回
                      </button>
                    </div>
                    <div className="max-h-52 space-y-0.5 overflow-y-auto">
                      {quickPluginItems.slice(0, 8).map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => {
                            handlePlusOpenChange(false);
                            onQuickSelectPluginItem?.(item);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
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
                          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                            {item.pluginId}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                {plusView === 'slash' ? (
                  <div data-slot="composer-plus-slash-view">
                    {/* 1. 微沉页眉 */}
                    <div className="flex items-center justify-between gap-2 border-b border-[var(--popover-hairline)] bg-[var(--popover-rail)] px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setPlusView('root');
                            setSlashQuery('');
                          }}
                          aria-label="返回上一级菜单"
                          className="flex size-6 items-center justify-center rounded-md border border-border/70 bg-background/60 text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                        >
                          <ArrowLeft className="size-3.5" strokeWidth={1.85} />
                        </button>
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-primary/25 bg-primary/12 text-primary">
                          <Slash className="size-3.5" strokeWidth={1.85} />
                        </span>
                        <span className="text-[12.5px] font-semibold text-foreground">
                          指令与技能
                        </span>
                      </div>
                      <span className="rounded-full bg-muted/80 px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground tabular">
                        {filteredSlashCommands.length}
                      </span>
                    </div>

                    {/* 2. 多项时浮现轻量筛选栏 */}
                    {availableSlashCommands.length >= 6 ? (
                      <div className="flex items-center gap-1.5 border-b border-[var(--popover-hairline)] px-3 py-2">
                        <Search
                          className="size-3 shrink-0 text-muted-foreground"
                          strokeWidth={1.75}
                        />
                        <input
                          type="text"
                          value={slashQuery}
                          onChange={(e) => setSlashQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape' && slashQuery) {
                              e.preventDefault();
                              e.stopPropagation();
                              setSlashQuery('');
                            }
                          }}
                          placeholder="筛选指令或技能名称…"
                          aria-label="筛选指令与技能"
                          className="min-w-0 flex-1 bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground/75 focus:outline-none"
                        />
                        {slashQuery ? (
                          <button
                            type="button"
                            onClick={() => setSlashQuery('')}
                            aria-label="清空指令筛选"
                            className="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                          >
                            <X className="size-3" strokeWidth={1.75} />
                          </button>
                        ) : null}
                      </div>
                    ) : null}

                    {/* 3. 分组指令与技能列表 */}
                    <div className="max-h-68 overflow-y-auto px-2 py-2.5">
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

                    {/* 4. 贴底跳转栏 */}
                    <div className="border-t border-[var(--popover-hairline)] bg-[var(--popover-footer)] px-2.5 py-2">
                      <button
                        type="button"
                        onClick={() => {
                          handlePlusOpenChange(false);
                          onTriggerShortcut('slash');
                        }}
                        className="flex w-full items-center justify-between rounded-md px-2 py-1 text-[11.5px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                      >
                        <span>在输入框中键入 / 实时补全…</span>
                        <span className="rounded border border-border/80 bg-background/70 px-1.5 py-0.2 font-mono text-[10px]">
                          /
                        </span>
                      </button>
                    </div>
                  </div>
                ) : null}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>

        <PermissionModePopover
          mode={mode}
          variant={
            mode === 'chat' && chatStageStyle === 'precision-workbench' ? 'segmented' : 'popover'
          }
          sessionId={sessionId}
          providerId={activeProvider.providerId}
          configOptions={configOptions}
          onChangeOption={onChangeConfigOption}
          disabled={isDisconnected}
        />
      </div>

      {/* 右侧严格按认知顺序：Provider 与模型/Effort/速度合一选项框 → 运行态队列/中断 → 发送 */}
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
          onForkToWelcome={onForkToWelcome}
          onOpenSettings={onOpenSettings}
          configOptions={configOptions}
          warmingUp={warmingUp}
          fallbackModelLabel={fallbackModelLabel}
          onChangeOption={onChangeConfigOption}
          disabled={isDisconnected}
        />

        {/* 运行流式态：按引擎能力展示 Steer/FollowUp 或诚实本机排队指示 */}
        {mode === 'chat' && isTurnRunning ? (
          hasServerQueue ? (
            <div
              data-slot="composer-running-mode-switch"
              className="flex items-center rounded-lg border border-border bg-muted/50 p-0.5 text-[11px]"
            >
              <button
                type="button"
                disabled={!steerSupported}
                title={
                  steerSupported
                    ? '运行中实时纠偏插队'
                    : capabilitySummary.features.steer.reason ?? '当前引擎不支持 Steer 插队'
                }
                onClick={() => onSelectRunningMode('steer')}
                className={cn(
                  'rounded-md px-2 py-0.5 tx-fast cursor-pointer disabled:cursor-not-allowed disabled:opacity-45',
                  runningMode === 'steer' && steerSupported
                    ? 'bg-card font-medium text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Steer
              </button>
              <button
                type="button"
                disabled={!followUpSupported}
                title={
                  followUpSupported
                    ? '交由服务端排队并在本轮结束后自动续跑'
                    : capabilitySummary.features.followUp.reason ??
                      '当前引擎不支持服务端 FollowUp 排队'
                }
                onClick={() => onSelectRunningMode('follow_up')}
                className={cn(
                  'rounded-md px-2 py-0.5 tx-fast cursor-pointer disabled:cursor-not-allowed disabled:opacity-45',
                  runningMode === 'follow_up' && followUpSupported
                    ? 'bg-card font-medium text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                FollowUp
              </button>
            </div>
          ) : (
            <span
              data-slot="composer-local-queue-badge"
              title="运行中发送的消息将排队，待本轮完成后自动发出"
              className="hidden items-center gap-1 rounded-sm bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground sm:inline-flex"
            >
              <span className="size-1.5 rounded-full bg-primary/70" />
              <span>自动排队</span>
            </span>
          )
        ) : null}

        {showInterruptInPlace ? (
          <PromptInputAction tooltip="中断当前轮次 (Esc)">
            <button
              type="button"
              onClick={onInterrupt}
              disabled={interrupting || isDisconnected}
              aria-label="中断当前轮次"
              data-slot="composer-interrupt-btn"
              className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-secondary text-foreground tx-fast cursor-pointer hover:bg-destructive/15 hover:text-destructive active:scale-95 disabled:pointer-events-none disabled:opacity-50"
            >
              <Square className="size-3.5 fill-current" strokeWidth={1.75} />
            </button>
          </PromptInputAction>
        ) : (
          <PromptInputAction tooltip={sendTooltip}>
            <button
              type="button"
              onClick={onSubmit}
              disabled={submitDisabled}
              aria-label="发送"
              data-slot="composer-send-btn"
              className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground tx-fast cursor-pointer hover:opacity-90 active:scale-95 disabled:pointer-events-none disabled:opacity-40"
            >
              {isSubmitting ? (
                <Loader2 className="size-4 spin-slow" strokeWidth={2} />
              ) : (
                <ArrowUp className="size-4" strokeWidth={2} />
              )}
            </button>
          </PromptInputAction>
        )}
      </div>
    </div>
  );
}
