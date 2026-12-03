import * as React from 'react';
import { Slash, AlertTriangle } from 'lucide-react';
import type {
  HarnessCapabilities__Output,
  HarnessInfo__Output,
  SlashCommandInfo__Output,
} from '@shared/types/index';
import { evaluateHarnessFeature } from '@/entities/harness/capabilities';
import { cn } from '@/lib/utils';

// ==============================
// 导出条目契约、命令合并与弹窗组件
// ==============================

/**
 * 合并内置命令与节点远端命令并经过 Harness 能力矩阵评估后的斜杠命令条目。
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
}

/**
 * {@link SlashCommandPopover} 通过 `React.useImperativeHandle` 对外暴露的命令式键盘句柄。
 */
export interface SlashCommandPopoverHandle {
  /**
   * 拦截并消费文本域键盘事件（`ArrowUp` / `ArrowDown` / `Enter` / `Tab` / `Escape`）。
   * 即使当前选中项处于禁用态，按下 `Enter` / `Tab` 仍返回 `true` 以拦截误发送，但不会触发 `onSelect`。
   */
  handleKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => boolean;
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
 * 合并内置标准命令（`/undo`、`/redo`、`/compact`）与节点返回的动态斜杠命令，
 * 并结合 Harness 能力评估计算每项的诚实可用态与不可用理由。
 *
 * @remarks
 * 检查点回滚类命令（`undo` / `redo`）受 `checkpointUndo` 特性严格门控；
 * 同名远端命令会覆盖内置项的文案与用法，但仍受底层引擎能力上限约束。
 *
 * @param remoteCommands - 节点返回的动态斜杠命令列表
 * @param harness - 可选当前引擎元信息
 * @param capabilities - 可选当前会话实时能力位图
 * @returns 去重合并后的斜杠命令列表
 */
export function buildMergedSlashCommands(
  remoteCommands: readonly SlashCommandInfo__Output[],
  harness?: HarnessInfo__Output | null,
  capabilities?: HarnessCapabilities__Output | null,
): SlashCommandEntry[] {
  const effectiveHarnessOrCaps =
    harness && capabilities
      ? { ...harness, capabilities }
      : (harness ?? capabilities ?? null);

  const checkpointEval = evaluateHarnessFeature(effectiveHarnessOrCaps, 'checkpointUndo');
  const slashEval = evaluateHarnessFeature(effectiveHarnessOrCaps, 'slashCommands');

  const map = new Map<string, SlashCommandEntry>();

  for (const builtin of BUILTIN_SLASH_COMMANDS) {
    let available = true;
    let unavailableReason: string | null = null;
    if (builtin.requiresCheckpoint && !checkpointEval.supported) {
      available = false;
      unavailableReason = checkpointEval.reason;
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
    });
  }

  for (const remote of remoteCommands) {
    const cleanName = normalizeCommandName(remote.name);
    if (!cleanName) continue;
    const isCheckpointCmd = cleanName === 'undo' || cleanName === 'redo';

    let available = remote.available;
    let unavailableReason: string | null = remote.unavailableReason || null;

    if (isCheckpointCmd && !checkpointEval.supported) {
      available = false;
      unavailableReason = unavailableReason || checkpointEval.reason;
    } else if (!available && !unavailableReason) {
      unavailableReason = slashEval.reason || '当前 Harness 不支持该命令';
    }

    map.set(cleanName, {
      name: cleanName,
      description: remote.description || map.get(cleanName)?.description || '会话斜杠命令',
      usage: remote.usage || `/${cleanName}`,
      available,
      unavailableReason,
    });
  }

  return Array.from(map.values());
}

/**
 * `[Renderer]` 键盘驱动的 `/slash` 斜杠命令补全浮层。
 *
 * @remarks
 * 根据 {@link buildMergedSlashCommands} 诚实置灰当前 Harness 不支持的命令，并附带 `aria-disabled`
 * 与可见原因说明；支持 React 19 `ref` 获取 {@link SlashCommandPopoverHandle} 消费输入域按键，
 * 鼠标点击条目时通过 `onMouseDown` 调用 `e.preventDefault()` 以保留 `<textarea>` 焦点。
 */
export const SlashCommandPopover = React.forwardRef<
  SlashCommandPopoverHandle,
  SlashCommandPopoverProps
>(function SlashCommandPopover(
  { open, query, commands, harness, capabilities, onSelect, onClose, className },
  ref,
) {
  const [activeIndex, setActiveIndex] = React.useState(0);
  const listRef = React.useRef<HTMLDivElement | null>(null);

  const merged = React.useMemo(
    () => buildMergedSlashCommands(commands, harness, capabilities),
    [commands, harness, capabilities],
  );

  const filtered = React.useMemo(() => {
    const q = normalizeCommandName(query).toLowerCase();
    if (!q) return merged;
    return merged.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q),
    );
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

  return (
    <div
      role="listbox"
      aria-label="Slash 斜杠命令"
      data-slot="slash-command-popover"
      className={cn(
        'verdor-popover-content absolute bottom-[calc(100%+8px)] left-0 z-30 w-84 max-w-[min(23rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg',
        className,
      )}
    >
      <div className="flex items-center justify-between px-2.5 py-1 text-[11.5px] font-medium text-muted-foreground">
        <span>Slash 命令</span>
        <span className="font-mono text-[11px] tabular">{filtered.length}</span>
      </div>

      <div ref={listRef} className="max-h-64 overflow-y-auto py-0.5">
        {filtered.length === 0 ? (
          <div className="px-2.5 py-3 text-[12px] text-muted-foreground">
            未找到匹配的命令 “/{normalizeCommandName(query)}”
          </div>
        ) : (
          filtered.map((cmd, idx) => {
            const isActive = idx === activeIndex;
            return (
              <button
                key={cmd.name}
                type="button"
                role="option"
                aria-selected={isActive}
                aria-disabled={!cmd.available}
                data-slash-index={idx}
                onMouseEnter={() => setActiveIndex(idx)}
                onMouseDown={(e) => {
                  // 阻止文本域失去焦点而提前销毁触发上下文。
                  e.preventDefault();
                  if (cmd.available) {
                    onSelect(cmd);
                  }
                }}
                title={cmd.unavailableReason ?? cmd.usage}
                className={cn(
                  'flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-1.5 text-left tx-fast',
                  cmd.available
                    ? cn(
                        'cursor-pointer',
                        isActive
                          ? 'bg-accent text-accent-foreground'
                          : 'text-foreground hover:bg-accent/70',
                      )
                    : cn(
                        'cursor-not-allowed opacity-55',
                        isActive && 'bg-muted/60',
                      ),
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5 font-mono text-[12.5px] font-medium">
                    <Slash className="size-3 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                    <span className="truncate">{cmd.name}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                    {cmd.available ? cmd.usage : '不支持'}
                  </span>
                </div>
                <div className="truncate text-[12px] text-muted-foreground">
                  {cmd.description}
                </div>
                {!cmd.available && cmd.unavailableReason ? (
                  <div className="mt-0.5 flex items-center gap-1 text-[11px] text-amber">
                    <AlertTriangle className="size-3 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">{cmd.unavailableReason}</span>
                  </div>
                ) : null}
              </button>
            );
          })
        )}
      </div>

      <div className="flex items-center justify-between border-t border-border/80 px-2.5 pt-1.5 pb-0.5 text-[11px] text-muted-foreground">
        <span>↑↓ 选择 · Enter / Tab 补全</span>
        <span>Esc 关闭</span>
      </div>
    </div>
  );
});

// ==============================
// 私有内置命令定义与规范化辅助
// ==============================

// 桌面端内置展示的默认斜杠命令基线条目描述。
interface BuiltinSlashCommandDef {
  name: string; // 不带前导斜杠的标准命令标识
  description: string; // 在候选菜单展示的功能简介
  usage: string; // 命令参数用法占位模板
  requiresCheckpoint?: boolean; // 是否要求底层 Harness 支持 checkpointUndo 能力
}

const BUILTIN_SLASH_COMMANDS: readonly BuiltinSlashCommandDef[] = [
  {
    name: 'undo',
    description: '回滚至上一个文件系统检查点',
    usage: '/undo [steps]',
    requiresCheckpoint: true,
  },
  {
    name: 'redo',
    description: '重做最近一次回滚的检查点',
    usage: '/redo',
    requiresCheckpoint: true,
  },
  {
    name: 'compact',
    description: '压缩当前对话历史上下文以释放窗口预算',
    usage: '/compact [focus]',
  },
];

// 去除输入文本首尾空白与一个或多个前导斜杠。
function normalizeCommandName(raw: string): string {
  return raw.trim().replace(/^\/+/, '');
}
