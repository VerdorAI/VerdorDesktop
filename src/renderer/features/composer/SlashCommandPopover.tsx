import * as React from 'react';
import { AlertTriangle, Slash, Sparkles, Terminal } from 'lucide-react';
import type {
  HarnessCapabilities__Output,
  HarnessInfo__Output,
  SkillInfo__Output,
  SlashCommandInfo__Output,
} from '@shared/types/index';
import { evaluateHarnessFeature } from '@/entities/harness/capabilities';
import {
  renderAnchoredPortal,
  useAnchoredPortalPosition,
} from '@/components/ui/anchored-portal';
import { cn } from '@/lib/utils';

// ==============================
// 导出条目契约、命令合并与弹窗组件
// ==============================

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
    : '当前对话暂不支持撤销与重做';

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
      description: builtin.description,
      usage: builtin.usage,
      available,
      unavailableReason,
      sourceGroup: 'builtin',
      sourceLabel: builtin.localOnly ? '内建' : '会话',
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
      unavailableReason = slashEval.reason || '当前智能体不支持该指令';
    }

    const normalizedSource = (remote.source || '').trim().toLowerCase();
    const mappedSource: Pick<SlashCommandEntry, 'sourceGroup' | 'sourceLabel'> =
      normalizedSource === 'verdor'
        ? { sourceGroup: 'verdor', sourceLabel: '常用' }
        : normalizedSource === 'skill'
          ? { sourceGroup: 'skill', sourceLabel: '技能' }
          : normalizedSource === 'prompt'
            ? { sourceGroup: 'prompt', sourceLabel: '模板' }
            : normalizedSource === 'extension'
              ? { sourceGroup: 'extension', sourceLabel: '扩展' }
              : { sourceGroup: 'remote', sourceLabel: '引擎' };

    map.set(cleanName, {
      name: cleanName,
      description: remote.description || map.get(cleanName)?.description || '会话快捷指令',
      usage: remote.usage || `/${cleanName}`,
      available,
      unavailableReason,
      ...mappedSource,
    });
  }

  // 合入动态 Skill 快捷调用（如 `/ui-ux-pro-max`），同名系统指令优先不被覆盖。
  for (const skill of skills ?? []) {
    const cleanName = normalizeCommandName(skill.name);
    if (!cleanName || map.has(cleanName)) continue;
    map.set(cleanName, {
      name: cleanName,
      description: skill.description || `调用技能：${cleanName}`,
      usage: `/${cleanName}`,
      available: true,
      unavailableReason: null,
      sourceGroup: 'skill',
      sourceLabel: '技能',
    });
  }

  return Array.from(map.values());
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
    sections.push({ key: 'commands', title: '常用 · 会话指令', items: commandItems });
  }
  if (skillItems.length > 0) {
    sections.push({ key: 'skills', title: '技能快捷调用', items: skillItems });
  }
  if (promptItems.length > 0) {
    sections.push({ key: 'prompts', title: '模板', items: promptItems });
  }
  if (extensionItems.length > 0) {
    sections.push({ key: 'extensions', title: '扩展', items: extensionItems });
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
  const { sections } = React.useMemo(() => groupSlashCommands(commands), [commands]);

  if (commands.length === 0) {
    return (
      <div className="rounded-lg border border-[var(--popover-hairline)] bg-[var(--popover-subsurface)] px-3.5 py-4 text-center">
        <div className="text-[12.5px] font-medium text-foreground">{emptyTitle}</div>
        {emptyDescription ? (
          <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
            {emptyDescription}
          </p>
        ) : null}
      </div>
    );
  }

  let runningIndex = 0;
  return (
    <div className="space-y-2.5">
      {sections.map((section) => (
        <div key={section.key} className="space-y-0.5">
          <div className="flex items-center justify-between px-2 pb-0.5 text-[10.5px] font-medium text-muted-foreground/85">
            <span>{section.title}</span>
            <span className="font-mono tabular opacity-80">{section.items.length}</span>
          </div>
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
                  'group flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left tx-fast',
                  cmd.available
                    ? cn(
                        'cursor-pointer',
                        isActive
                          ? 'bg-primary/10 text-foreground ring-1 ring-primary/25'
                          : 'text-foreground hover:bg-accent/65',
                      )
                    : cn(
                        'cursor-not-allowed opacity-55',
                        isActive && 'bg-muted/60',
                      ),
                )}
              >
                <span
                  className={cn(
                    'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border',
                    !cmd.available
                      ? 'border-border/70 bg-muted/60 text-muted-foreground'
                      : isSkill
                        ? 'border-primary/25 bg-primary/10 text-primary'
                        : 'border-[var(--popover-hairline)] bg-[var(--popover-subsurface)] text-foreground/80',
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
                      <span className="truncate font-mono text-[12px] font-semibold text-foreground">
                        /{cmd.name}
                      </span>
                      {argHint ? (
                        <span className="truncate font-mono text-[11px] text-muted-foreground/75">
                          {argHint}
                        </span>
                      ) : null}
                    </span>

                    <span className="flex shrink-0 items-center gap-1">
                      <span
                        className={cn(
                          'rounded border px-1.5 py-0.2 text-[10px] font-medium leading-tight',
                          !cmd.available
                            ? 'border-border bg-muted text-muted-foreground'
                            : isSkill
                              ? 'border-primary/25 bg-primary/10 text-primary'
                              : 'border-border/80 bg-muted/70 text-muted-foreground',
                        )}
                      >
                        {cmd.available ? cmd.sourceLabel || '指令' : '不可用'}
                      </span>
                      {isActive && cmd.available ? (
                        <span className="rounded border border-primary/25 bg-primary/10 px-1 py-0.2 font-mono text-[10px] text-primary">
                          ↵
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
  { open, query, commands, skills, harness, capabilities, onSelect, onClose, className },
  ref,
) {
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
    () => buildMergedSlashCommands(commands, harness, capabilities, skills),
    [commands, harness, capabilities, skills],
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

  const availableCount = React.useMemo(
    () => filtered.reduce((count, cmd) => count + (cmd.available ? 1 : 0), 0),
    [filtered],
  );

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
          aria-label="快捷指令与技能 (/)"
          data-slot="slash-command-popover"
          style={portalStyle}
          className={cn(
            'popover-glass z-[var(--z-popover)] w-[min(420px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border)] p-0 text-[12px] text-popover-foreground',
            !isPortaled && 'absolute bottom-[calc(100%+8px)] left-0',
            className,
          )}
        >
      {/* 1. 微沉页眉 */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--popover-hairline)] bg-[var(--popover-rail)] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-primary/25 bg-primary/12 text-primary">
            <Slash className="size-3.5" strokeWidth={1.85} />
          </span>
          <span className="truncate text-[12.5px] font-semibold text-foreground">
            快捷指令与技能
          </span>
          {cleanQuery ? (
            <span className="truncate rounded-sm bg-muted/90 px-1.5 py-0.5 font-mono text-[10.5px] text-foreground/85">
              /{cleanQuery}
            </span>
          ) : null}
        </div>
        <span className="shrink-0 rounded-full bg-muted/80 px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground tabular">
          {availableCount}/{filtered.length}
        </span>
      </div>

      {/* 2. 主体分组清单 */}
      <div ref={listRef} className="max-h-72 overflow-y-auto px-2 py-2.5">
        <SlashCommandListContent
          commands={filtered}
          activeIndex={activeIndex}
          emptyTitle={cleanQuery ? `未找到匹配「/${cleanQuery}」的指令或技能` : '暂无可用指令'}
          emptyDescription="试试输入 compact、clear-draft 或关键词筛选。"
          onHoverIndex={setActiveIndex}
          onSelect={onSelect}
          useMouseDownSelect
        />
      </div>

      {/* 3. 贴底状态脚栏 */}
      <div className="flex items-center justify-between gap-2 border-t border-[var(--popover-hairline)] bg-[var(--popover-footer)] px-3.5 py-2 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <kbd className="rounded border border-border/80 bg-background/70 px-1 py-0.2 font-mono text-[10px]">
            ↑↓
          </kbd>
          <span>选择</span>
          <span className="opacity-50">·</span>
          <kbd className="rounded border border-border/80 bg-background/70 px-1 py-0.2 font-mono text-[10px]">
            Enter
          </kbd>
          <span>/</span>
          <kbd className="rounded border border-border/80 bg-background/70 px-1 py-0.2 font-mono text-[10px]">
            Tab
          </kbd>
          <span>插入</span>
        </span>
        <span className="opacity-80">Esc 关闭</span>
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
  description: string;
  usage: string;
  requiresCheckpoint?: boolean;
  localOnly?: boolean;
}

const BUILTIN_SLASH_COMMANDS: readonly BuiltinSlashCommandDef[] = [
  {
    name: 'compact',
    description: '压缩当前对话历史上下文以释放窗口预算',
    usage: '/compact [focus]',
  },
  {
    name: 'clear-draft',
    description: '清空当前输入舱草稿正文与外部附件托盘',
    usage: '/clear-draft',
    localOnly: true,
  },
  {
    name: 'undo',
    description: '回退近期轮次的对话与/或工作区文件',
    usage: '/undo [steps] [--chat|--files|--all]',
    requiresCheckpoint: true,
  },
  {
    name: 'redo',
    description: '恢复最近一次回退的对话与/或工作区文件',
    usage: '/redo [steps]',
    requiresCheckpoint: true,
  },
];

function normalizeCommandName(raw: string): string {
  return raw.trim().replace(/^\/+/, '');
}

function extractCommandArgHint(name: string, usage: string): string {
  const cleanUsage = usage.trim();
  const prefix = `/${name}`;
  if (!cleanUsage.startsWith(prefix)) return '';
  return cleanUsage.slice(prefix.length).trim();
}
