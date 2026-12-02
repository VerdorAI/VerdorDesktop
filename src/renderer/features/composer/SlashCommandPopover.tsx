import * as React from 'react';
import { Slash, AlertTriangle } from 'lucide-react';
import type {
  HarnessCapabilities__Output,
  HarnessInfo__Output,
  SlashCommandInfo__Output,
} from '@shared/types/index';
import { evaluateHarnessFeature } from '@/entities/harness/capabilities';
import { cn } from '@/lib/utils';

export interface SlashCommandEntry {
  readonly name: string;
  readonly description: string;
  readonly usage: string;
  readonly available: boolean;
  readonly unavailableReason: string | null;
}

export interface SlashCommandPopoverHandle {
  handleKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => boolean;
}

export interface SlashCommandPopoverProps {
  open: boolean;
  query: string;
  commands: readonly SlashCommandInfo__Output[];
  harness?: HarnessInfo__Output | null;
  capabilities?: HarnessCapabilities__Output | null;
  onSelect: (command: SlashCommandEntry) => void;
  onClose: () => void;
  className?: string;
}

const BUILTIN_SLASH_COMMANDS: readonly {
  name: string;
  description: string;
  usage: string;
  requiresCheckpoint?: boolean;
}[] = [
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

function normalizeCommandName(raw: string): string {
  return raw.trim().replace(/^\/+/, '');
}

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
 * Keyboard-driven `/slash` command completion popover.
 * Honestly greys out unsupported commands per Harness capabilities (`design/0006 §3.6`).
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
        'zephyr-popover-content absolute bottom-[calc(100%+8px)] left-0 z-30 w-84 max-w-[min(23rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg',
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
