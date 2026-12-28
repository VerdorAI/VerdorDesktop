/**
 * `[Renderer]` 输入舱 `/` 触发的斜杠指令、插件 `command.slash@v1` 与工作区技能合并路由浮层模块（对应 `design/0019`、`design/0057`、`spec/0005`）。
 */

import * as React from 'react';
import { AlertTriangle, Sparkles, Terminal } from 'lucide-react';
import type {
  HarnessCapabilities__Output,
  HarnessInfo__Output,
  PluginSlashCommandDescriptorDto,
  SkillInfo__Output,
  SlashCommandInfo__Output,
} from '@shared/types/index';
import { evaluateHarnessFeature } from '@/entities/harness/capabilities';
import {
  renderAnchoredPortal,
  useAnchoredPortalPosition,
} from '@/components/ui/anchored-portal';
import { PopoverEmptyState, PopoverSectionLabel } from '@/components/ui/headless-popover';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { tComposer } from './composerI18n';

// ==============================
// 导出条目契约、命令合并与弹窗组件
// ==============================

/**
 * 斜杠命令提交时的权威派发归属：
 * - `'local'`：前端本地直接处理（如 `/clear-draft`）；
 * - `'plugin'`：经 `pluginStore.invokePluginSlashCommand` 执行的 `command.slash@v1` 协议级扩展；
 * - `'daemon_slash'`：经 `sendCommand({ slashCommand })` 发往 Daemon / 底层引擎执行的权威命令；
 * - `'turn_prompt'`：仅来自工作区技能目录（`ListSkills`）的快捷调用，未在引擎斜杠表声明，须走普通对话消息以免触发 `unknown slash command`。
 */
export type SlashCommandDispatchKind = 'local' | 'plugin' | 'daemon_slash' | 'turn_prompt';

/**
 * 合并内置命令、节点远端命令与动态 Skill 兼容指令后的斜杠命令条目。
 */
export interface SlashCommandEntry {
  /** 不含前导 `/` 的命令名称。 */
  readonly name: string;
  /** 命令功能简要中文说明。 */
  readonly description: string;
  /** 用法提示文本（如 `'/undo [steps]'`）。 */
  readonly usage: string;
  /** 在当前节点/引擎能力配置下是否允许执行。 */
  readonly available: boolean;
  /** 当 `available` 为 `false` 时的诚实降级/不可用原因说明；可用时为 `null`。 */
  readonly unavailableReason: string | null;
  /** 命令来源分类：`'builtin'` 内建 / `'verdor'` 常用 / `'remote'` 远端动态 / `'skill'` 技能 / `'prompt'` 模板 / `'extension'` 扩展。 */
  readonly sourceGroup?: 'builtin' | 'verdor' | 'remote' | 'skill' | 'prompt' | 'extension';
  /** 面向 UI 展示的来源微标文本。 */
  readonly sourceLabel?: string;
  /** 可选：来自 `command.slash@v1` 协议级扩展的所属扩展 ID。 */
  readonly pluginId?: string;
  /** 提交路由派发方式，区分本机指令、插件指令、后端斜杠指令与工作区技能对话触发（BUG 0182）。 */
  readonly dispatchKind?: SlashCommandDispatchKind;
}

/**
 * 合并 RPC 拉取的会话斜杠命令列表与实时事件流上报的动态引擎命令列表（后者覆盖同名旧项，按小写命令名去重）。
 */
export function mergeRemoteSlashCommands(
  loadedCommands: readonly SlashCommandInfo__Output[],
  liveAvailableCommands?: readonly SlashCommandInfo__Output[],
): SlashCommandInfo__Output[] {
  if (!liveAvailableCommands || liveAvailableCommands.length === 0) {
    return [...loadedCommands];
  }
  const byName = new Map<string, SlashCommandInfo__Output>();
  for (const cmd of loadedCommands) {
    const key = normalizeCommandName(cmd.name).toLowerCase();
    if (!key) continue;
    byName.set(key, cmd);
  }
  for (const cmd of liveAvailableCommands) {
    const key = normalizeCommandName(cmd.name).toLowerCase();
    if (!key) continue;
    byName.set(key, cmd);
  }
  return Array.from(byName.values());
}

/**
 * {@link SlashCommandPopover} 通过 `React.useImperativeHandle` 对外暴露的命令式键盘句柄。
 */
export interface SlashCommandPopoverHandle {
  /**
   * 拦截并消费键盘事件（`ArrowUp` / `ArrowDown` / `Enter` / `Tab` / `Escape`）。
   * 即使当前选中项处于禁用态，按下 `Enter` / `Tab` 仍返回 `true` 以拦截误发送，但不会触发 `onSelect`。
   */
  handleKeyDown: (event: React.KeyboardEvent<HTMLElement>) => boolean;
}

/**
 * {@link SlashCommandPopover} 组件的输入属性。
 */
export interface SlashCommandPopoverProps {
  /** 受控弹窗开启状态；`false` 时直接返回 `null`。 */
  open: boolean;
  /** 不含或含前导 `/` 的检索关键词。 */
  query: string;
  /** 由远端 Daemon 声明返回的可用斜杠命令原始列表。 */
  commands: readonly SlashCommandInfo__Output[];
  /** 可选动态 Skill 清单，合入 `/` Skill 兼容层（如 `/ui-ux-pro-max`）。 */
  skills?: readonly SkillInfo__Output[];
  /** 可选：由已启用 `command.slash@v1` 扩展注册的协议级斜杠命令。 */
  pluginCommands?: readonly PluginSlashCommandDescriptorDto[];
  /** 当前活跃 Harness 描述信息，用于综合判断命令可用性。 */
  harness?: HarnessInfo__Output | null;
  /** 会话级能力位图（若存在则覆盖或补充 `harness` 默认能力）。 */
  capabilities?: HarnessCapabilities__Output | null;
  /** 用户确认选择一个可用命令时触发的回调。 */
  onSelect: (command: SlashCommandEntry) => void;
  /** 请求关闭弹窗的回调（如按下 `Escape`）。 */
  onClose: () => void;
  /** 附加到弹窗 `role="listbox"` 容器的自定义样式类名。 */
  className?: string;
}

/**
 * 合并内置标准命令（`/compact`、`/clear-draft`、`/undo`、`/redo`）、节点动态斜杠命令与
 * 动态 Skill 兼容指令，并结合 Harness 能力评估计算每项的诚实可用态与不可用理由。
 */
export function buildMergedSlashCommands(
  remoteCommands: readonly SlashCommandInfo__Output[],
  harness?: HarnessInfo__Output | null,
  capabilities?: HarnessCapabilities__Output | null,
  skills?: readonly SkillInfo__Output[],
  pluginCommands?: readonly PluginSlashCommandDescriptorDto[],
): SlashCommandEntry[] {
  const effectiveHarnessOrCaps =
    harness && capabilities
      ? { ...harness, capabilities }
      : (harness ?? capabilities ?? null);

  const effectiveCaps = capabilities ?? harness?.capabilities ?? null;
  const checkpointEval = evaluateHarnessFeature(effectiveHarnessOrCaps, 'checkpointUndo');
  const slashEval = evaluateHarnessFeature(effectiveHarnessOrCaps, 'slashCommands');
  const undoRedoSupported =
    checkpointEval.supported || Boolean(effectiveCaps?.supportsConversationRollback);
  const undoRedoReason = undoRedoSupported
    ? null
    : tComposer('slash.undoRedoUnsupported');

  const map = new Map<string, SlashCommandEntry>();

  for (const builtin of BUILTIN_SLASH_COMMANDS) {
    let available = true;
    let unavailableReason: string | null = null;
    if (builtin.localOnly) {
      available = true;
      unavailableReason = null;
    } else if (builtin.requiresCheckpoint && !undoRedoSupported) {
      available = false;
      unavailableReason = undoRedoReason;
    } else if (!builtin.requiresCheckpoint && !slashEval.supported) {
      available = false;
      unavailableReason = slashEval.reason;
    }
    map.set(builtin.name, {
      name: builtin.name,
      description: tComposer(builtin.descriptionKey),
      usage: builtin.usage,
      available,
      unavailableReason,
      sourceGroup: 'builtin',
      sourceLabel: builtin.localOnly ? tComposer('slash.sourceBuiltin') : tComposer('slash.sourceSession'),
      dispatchKind: builtin.localOnly ? 'local' : 'daemon_slash',
    });
  }

  for (const remote of remoteCommands) {
    const cleanName = normalizeCommandName(remote.name);
    if (!cleanName) continue;
    const isCheckpointCmd = cleanName === 'undo' || cleanName === 'redo';

    let available = remote.available;
    let unavailableReason: string | null = remote.unavailableReason || null;

    if (isCheckpointCmd && !undoRedoSupported) {
      available = false;
      unavailableReason = unavailableReason || undoRedoReason;
    } else if (!available && !unavailableReason) {
      unavailableReason = slashEval.reason || tComposer('slash.agentUnsupported');
    }

    const normalizedSource = (remote.source || '').trim().toLowerCase();
    const mappedSource: Pick<SlashCommandEntry, 'sourceGroup' | 'sourceLabel'> =
      normalizedSource === 'verdor'
        ? { sourceGroup: 'verdor', sourceLabel: tComposer('slash.sourceVerdor') }
        : normalizedSource === 'skill'
          ? { sourceGroup: 'skill', sourceLabel: tComposer('slash.sourceSkill') }
          : normalizedSource === 'prompt'
            ? { sourceGroup: 'prompt', sourceLabel: tComposer('slash.sourcePrompt') }
            : normalizedSource === 'extension'
              ? { sourceGroup: 'extension', sourceLabel: tComposer('slash.sourceExtension') }
              : { sourceGroup: 'remote', sourceLabel: tComposer('slash.sourceRemote') };

    map.set(cleanName, {
      name: cleanName,
      description: remote.description || map.get(cleanName)?.description || tComposer('slash.defaultDescription'),
      usage: remote.usage || `/${cleanName}`,
      available,
      unavailableReason,
      ...mappedSource,
      dispatchKind: 'daemon_slash',
    });
  }

  // 合入动态 Skill 快捷调用（如 `/ui-ux-pro-max`），同名系统/引擎指令优先不被覆盖；
  // 仅来自工作区技能目录而未在远端引擎斜杠表声明的技能标记为 `turn_prompt`，发送时走普通对话消息由模型触发技能，
  // 避免在 Bamboo / Codex / ACP 等未注册对应 slash RPC 的引擎上误报 `unknown slash command`（BUG 0182）。
  for (const skill of skills ?? []) {
    const cleanName = normalizeCommandName(skill.name);
    if (!cleanName || map.has(cleanName)) continue;
    map.set(cleanName, {
      name: cleanName,
      description: skill.description || tComposer('slash.skillDescription', { name: cleanName }),
      usage: `/${cleanName}`,
      available: true,
      unavailableReason: null,
      sourceGroup: 'skill',
      sourceLabel: tComposer('slash.sourceSkill'),
      dispatchKind: 'turn_prompt',
    });
  }

  // 合入已启用扩展注册的协议级斜杠命令（`command.slash@v1`），严禁覆盖宿主保留命令。
  for (const pcmd of pluginCommands ?? []) {
    const cleanName = normalizeCommandName(pcmd.qualifiedCommand || pcmd.name);
    if (!cleanName || map.has(cleanName)) continue;
    const hint = (pcmd.argumentHint || '').trim();
    map.set(cleanName, {
      name: cleanName,
      description:
        pcmd.description ||
        tComposer('slash.extensionDescription', { plugin: pcmd.pluginDisplayName || pcmd.pluginId }),
      usage: hint ? `/${cleanName} ${hint}` : `/${cleanName}`,
      available: true,
      unavailableReason: null,
      sourceGroup: 'extension',
      sourceLabel: pcmd.pluginDisplayName || tComposer('slash.sourceExtension'),
      pluginId: pcmd.pluginId,
      dispatchKind: 'plugin',
    });
  }

  return Array.from(map.values());
}

/**
 * 权威斜杠命令路由解析：Popover 展示与 Submit 提交共用同一份优先级规则
 * （宿主内建 > 远端引擎 > 技能 > 协议级扩展），严禁扩展劫持宿主保留命令。
 */
export function resolveSlashCommandRoute(
  rawName: string,
  remoteCommands: readonly SlashCommandInfo__Output[],
  skills: readonly SkillInfo__Output[],
  pluginCommands: readonly PluginSlashCommandDescriptorDto[],
  harness?: HarnessInfo__Output | null,
  capabilities?: HarnessCapabilities__Output | null,
): SlashCommandEntry | null {
  const cleanName = normalizeCommandName(rawName).toLowerCase();
  if (!cleanName) return null;
  const merged = buildMergedSlashCommands(
    remoteCommands,
    harness,
    capabilities,
    skills,
    pluginCommands,
  );
  const directMatch = merged.find((entry) => entry.name.toLowerCase() === cleanName);
  if (directMatch) return directMatch;

  // 若 ListCommands 尚未返回，仍兜底识别 Daemon 固定内置的 Verdor 会话斜杠命令（/help /status /cost /clear）。
  const verdorFallback = VERDOR_DAEMON_BUILTIN_FALLBACKS[cleanName];
  if (verdorFallback) {
    return {
      name: cleanName,
      description: tComposer(verdorFallback.descriptionKey),
      usage: verdorFallback.usage,
      available: true,
      unavailableReason: null,
      sourceGroup: 'verdor',
      sourceLabel: tComposer('slash.sourceVerdor'),
      dispatchKind: 'daemon_slash',
    };
  }
  return null;
}

/**
 * 按「常用指令 / 技能 / 模板 / 扩展」分组并保持键盘上下导航与视觉顺序一致。
 */
export function groupSlashCommands(commands: readonly SlashCommandEntry[]): {
  readonly sections: ReadonlyArray<{
    readonly key: 'commands' | 'skills' | 'prompts' | 'extensions';
    readonly title: string;
    readonly items: readonly SlashCommandEntry[];
  }>;
  readonly ordered: readonly SlashCommandEntry[];
} {
  const commandItems = commands.filter(
    (cmd) =>
      cmd.sourceGroup !== 'skill' &&
      cmd.sourceGroup !== 'prompt' &&
      cmd.sourceGroup !== 'extension',
  );
  const skillItems = commands.filter((cmd) => cmd.sourceGroup === 'skill');
  const promptItems = commands.filter((cmd) => cmd.sourceGroup === 'prompt');
  const extensionItems = commands.filter((cmd) => cmd.sourceGroup === 'extension');
  const sections: Array<{
    readonly key: 'commands' | 'skills' | 'prompts' | 'extensions';
    readonly title: string;
    readonly items: readonly SlashCommandEntry[];
  }> = [];
  if (commandItems.length > 0) {
    sections.push({ key: 'commands', title: tComposer('slash.sectionCommands'), items: commandItems });
  }
  if (skillItems.length > 0) {
    sections.push({ key: 'skills', title: tComposer('slash.sectionSkills'), items: skillItems });
  }
  if (promptItems.length > 0) {
    sections.push({ key: 'prompts', title: tComposer('slash.sectionPrompts'), items: promptItems });
  }
  if (extensionItems.length > 0) {
    sections.push({ key: 'extensions', title: tComposer('slash.sectionExtensions'), items: extensionItems });
  }
  return {
    sections,
    ordered: [...commandItems, ...skillItems, ...promptItems, ...extensionItems],
  };
}

/**
 * 共享指令/技能列表渲染内容：供 `/` 实时浮层与 `+` 聚合子页统一复用。
 */
export const SlashCommandListContent: React.FC<{
  commands: readonly SlashCommandEntry[];
  activeIndex?: number;
  emptyTitle: string;
  emptyDescription?: string;
  onHoverIndex?: (index: number) => void;
  onSelect: (command: SlashCommandEntry) => void;
  useMouseDownSelect?: boolean;
}> = ({
  commands,
  activeIndex = -1,
  emptyTitle,
  emptyDescription,
  onHoverIndex,
  onSelect,
  useMouseDownSelect = false,
}) => {
  const { t, locale } = useAppTranslation('composer');
  const { sections } = React.useMemo(() => groupSlashCommands(commands), [commands, locale]);

  if (commands.length === 0) {
    return (
      <PopoverEmptyState
        title={emptyTitle}
        description={emptyDescription}
      />
    );
  }

  let runningIndex = 0;
  return (
    <div className="space-y-2.5">
      {sections.map((section) => (
        <div key={section.key} className="space-y-0.5">
          {sections.length > 1 ? (
            <PopoverSectionLabel
              title={section.title}
              trailing={
                <span className="font-mono text-[10.5px] opacity-80 tabular">
                  {section.items.length}
                </span>
              }
            />
          ) : null}
          {section.items.map((cmd) => {
            const idx = runningIndex++;
            const isActive = idx === activeIndex;
            const isSkill = cmd.sourceGroup === 'skill';
            const argHint = extractCommandArgHint(cmd.name, cmd.usage);
            return (
              <button
                key={cmd.name}
                type="button"
                role="option"
                aria-selected={isActive}
                aria-disabled={!cmd.available}
                data-slash-index={idx}
                onMouseEnter={() => onHoverIndex?.(idx)}
                onMouseDown={
                  useMouseDownSelect
                    ? (e) => {
                        e.preventDefault();
                        if (cmd.available) {
                          onSelect(cmd);
                        }
                      }
                    : undefined
                }
                onClick={
                  useMouseDownSelect
                    ? undefined
                    : () => {
                        if (cmd.available) {
                          onSelect(cmd);
                        }
                      }
                }
                title={cmd.unavailableReason ?? cmd.usage}
                className={cn(
                  'group flex w-full items-start gap-2.5 rounded-md px-2.5 py-1.5 text-left tx-fast',
                  cmd.available
                    ? cn(
                        'cursor-pointer',
                        isActive
                          ? 'bg-accent text-foreground'
                          : 'text-foreground hover:bg-accent/70',
                      )
                    : cn(
                        'cursor-not-allowed opacity-55',
                        isActive && 'bg-muted/60',
                      ),
                )}
              >
                <span
                  className={cn(
                    'mt-0.5 flex size-4 shrink-0 items-center justify-center',
                    !cmd.available
                      ? 'text-muted-foreground'
                      : isSkill || isActive
                        ? 'text-emphasis'
                        : 'text-muted-foreground',
                  )}
                >
                  {isSkill ? (
                    <Sparkles className="size-3.5" strokeWidth={1.8} />
                  ) : (
                    <Terminal className="size-3.5" strokeWidth={1.8} />
                  )}
                </span>

                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-baseline gap-1.5">
                      <span className="truncate font-mono text-[12px] font-medium text-foreground">
                        /{cmd.name}
                      </span>
                      {argHint ? (
                        <span className="truncate font-mono text-[11px] text-muted-foreground/75">
                          {argHint}
                        </span>
                      ) : null}
                    </span>

                    <span className="flex shrink-0 items-center gap-1">
                      {!cmd.available ? (
                        <span className="rounded-sm bg-muted px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground">
                          {t('slash.unavailableBadge')}
                        </span>
                      ) : cmd.sourceLabel ? (
                        <span
                          className={cn(
                            'rounded-sm px-1.5 py-0.5 text-[10px] font-medium leading-none',
                            isSkill
                              ? 'bg-emphasis/10 text-emphasis'
                              : 'bg-muted/80 text-muted-foreground',
                          )}
                        >
                          {cmd.sourceLabel}
                        </span>
                      ) : null}
                    </span>
                  </span>

                  <span className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-muted-foreground">
                    {cmd.description}
                  </span>

                  {!cmd.available && cmd.unavailableReason ? (
                    <span className="mt-1 flex items-center gap-1 text-[11px] text-amber">
                      <AlertTriangle className="size-3 shrink-0" strokeWidth={1.75} />
                      <span className="truncate">{cmd.unavailableReason}</span>
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
};

/**
 * `[Renderer]` 键盘驱动的 `/`（快捷指令与技能）ProKit 三段式补全浮层。
 */
export const SlashCommandPopover = React.forwardRef<
  SlashCommandPopoverHandle,
  SlashCommandPopoverProps
>(function SlashCommandPopover(
  {
    open,
    query,
    commands,
    skills,
    pluginCommands,
    harness,
    capabilities,
    onSelect,
    onClose,
    className,
  },
  ref,
) {
  const { t, locale } = useAppTranslation('composer');
  const [activeIndex, setActiveIndex] = React.useState(0);
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const beaconRef = React.useRef<HTMLSpanElement | null>(null);
  const popupRef = React.useRef<HTMLDivElement | null>(null);
  const { isPortaled, portalStyle } = useAnchoredPortalPosition({
    open,
    beaconRef,
    popupRef,
    placement: 'top-start',
    offset: 8,
  });

  const merged = React.useMemo(
    () => buildMergedSlashCommands(commands, harness, capabilities, skills, pluginCommands),
    [commands, harness, capabilities, skills, pluginCommands, locale],
  );

  const filtered = React.useMemo(() => {
    const q = normalizeCommandName(query).toLowerCase();
    const matched = !q
      ? merged
      : merged.filter(
          (item) =>
            item.name.toLowerCase().includes(q) ||
            item.description.toLowerCase().includes(q) ||
            (item.sourceLabel ?? '').toLowerCase().includes(q),
        );
    return groupSlashCommands(matched).ordered;
  }, [merged, query]);

  React.useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  React.useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(
      `[data-slash-index="${activeIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  React.useImperativeHandle(
    ref,
    () => ({
      handleKeyDown: (event) => {
        if (!open) return false;
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
          return true;
        }
        if (filtered.length === 0) return false;

        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setActiveIndex((prev) => (prev + 1) % filtered.length);
          return true;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
          return true;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          const chosen = filtered[activeIndex];
          if (!chosen) return false;
          event.preventDefault();
          if (chosen.available) {
            onSelect(chosen);
          }
          return true;
        }
        return false;
      },
    }),
    [open, filtered, activeIndex, onSelect, onClose],
  );

  if (!open) return null;

  const cleanQuery = normalizeCommandName(query);

  return (
    <>
      <span ref={beaconRef} aria-hidden="true" className="hidden" />
      {renderAnchoredPortal(
        <div
          ref={popupRef}
          role="listbox"
          aria-label={t('slash.ariaLabel')}
          data-slot="slash-command-popover"
          style={portalStyle}
          className={cn(
            'popover-glass z-[var(--z-popover)] w-[min(392px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border)] p-1.5 text-[12px] text-popover-foreground select-none',
            !isPortaled && 'absolute bottom-[calc(100%+8px)] left-0',
            className,
          )}
        >
          {/* 无头分组直出清单（对齐 @ / # 浮层，零页眉零脚栏） */}
          <div ref={listRef} className="max-h-72 overflow-y-auto">
            <SlashCommandListContent
              commands={filtered}
              activeIndex={activeIndex}
              emptyTitle={cleanQuery ? t('slash.emptyQuery', { query: cleanQuery }) : t('slash.emptyDefault')}
              emptyDescription={t('slash.emptyHint')}
              onHoverIndex={setActiveIndex}
              onSelect={onSelect}
              useMouseDownSelect
            />
          </div>
        </div>,
      )}
    </>
  );
});

// ==============================
// 私有内置命令定义与规范化辅助
// ==============================

interface BuiltinSlashCommandDef {
  name: string;
  descriptionKey: string;
  usage: string;
  requiresCheckpoint?: boolean;
  localOnly?: boolean;
}

const BUILTIN_SLASH_COMMANDS: readonly BuiltinSlashCommandDef[] = [
  {
    name: 'compact',
    descriptionKey: 'slash.builtinCompactDesc',
    usage: '/compact [focus]',
  },
  {
    name: 'clear-draft',
    descriptionKey: 'slash.builtinClearDraftDesc',
    usage: '/clear-draft',
    localOnly: true,
  },
  {
    name: 'undo',
    descriptionKey: 'slash.builtinUndoDesc',
    usage: '/undo [steps] [--chat|--files|--all]',
    requiresCheckpoint: true,
  },
  {
    name: 'redo',
    descriptionKey: 'slash.builtinRedoDesc',
    usage: '/redo [steps]',
    requiresCheckpoint: true,
  },
];

const VERDOR_DAEMON_BUILTIN_FALLBACKS: Readonly<
  Record<string, { readonly descriptionKey: string; readonly usage: string }>
> = {
  help: { descriptionKey: 'slash.verdorHelpDesc', usage: '/help' },
  status: { descriptionKey: 'slash.verdorStatusDesc', usage: '/status' },
  cost: { descriptionKey: 'slash.verdorCostDesc', usage: '/cost' },
  clear: { descriptionKey: 'slash.verdorClearDesc', usage: '/clear' },
};

function normalizeCommandName(raw: string): string {
  return raw.trim().replace(/^\/+/, '');
}

function extractCommandArgHint(name: string, usage: string): string {
  const cleanUsage = usage.trim();
  const prefix = `/${name}`;
  if (!cleanUsage.startsWith(prefix)) return '';
  return cleanUsage.slice(prefix.length).trim();
}
