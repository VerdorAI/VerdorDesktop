import * as React from 'react';
import { Folder, Loader2 } from 'lucide-react';
import type { MentionCandidate__Output } from '@shared/types/index';
import { FileTypeColorIcon } from '@/components/icons/index';
import { cn } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspace.store';

export interface MentionPopoverHandle {
  handleKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => boolean;
}

export interface MentionPopoverProps {
  open: boolean;
  workspaceRoot: string;
  query: string;
  onSelect: (candidate: MentionCandidate__Output) => void;
  onClose: () => void;
  className?: string;
}

function splitPathParts(rawPath: string): { fileName: string; dirPath: string } {
  const normalized = rawPath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  if (idx < 0) return { fileName: normalized, dirPath: '' };
  return {
    fileName: normalized.slice(idx + 1),
    dirPath: normalized.slice(0, idx),
  };
}

/**
 * Keyboard-driven `@mention` file completion popover backed by `useWorkspaceStore.completeMention`.
 * Uses imperative keydown handling so the PromptInput textarea retains focus without flicker.
 */
export const MentionPopover = React.forwardRef<MentionPopoverHandle, MentionPopoverProps>(
  function MentionPopover({ open, workspaceRoot, query, onSelect, onClose, className }, ref) {
    const completeMention = useWorkspaceStore((s) => s.completeMention);
    const [candidates, setCandidates] = React.useState<readonly MentionCandidate__Output[]>([]);
    const [loading, setLoading] = React.useState(false);
    const [errorText, setErrorText] = React.useState<string | null>(null);
    const [activeIndex, setActiveIndex] = React.useState(0);
    const requestSeqRef = React.useRef(0);
    const listRef = React.useRef<HTMLDivElement | null>(null);

    React.useEffect(() => {
      if (!open) {
        setActiveIndex(0);
        setErrorText(null);
        return;
      }

      if (!workspaceRoot) {
        setCandidates([]);
        setLoading(false);
        setErrorText('当前会话尚未绑定工作区根目录');
        return;
      }

      const seq = ++requestSeqRef.current;
      setLoading(true);
      setErrorText(null);

      const timer = window.setTimeout(() => {
        void completeMention(workspaceRoot, query, 20)
          .then((list) => {
            if (requestSeqRef.current !== seq) return;
            setCandidates(list);
            setActiveIndex(0);
            setLoading(false);
          })
          .catch((err) => {
            if (requestSeqRef.current !== seq) return;
            setCandidates([]);
            setLoading(false);
            setErrorText(err instanceof Error ? err.message : '无法加载文件候选');
          });
      }, 65);

      return () => {
        window.clearTimeout(timer);
      };
    }, [open, workspaceRoot, query, completeMention]);

    React.useEffect(() => {
      if (!open || !listRef.current) return;
      const activeEl = listRef.current.querySelector<HTMLElement>(
        `[data-mention-index="${activeIndex}"]`,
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
          if (candidates.length === 0) return false;

          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActiveIndex((prev) => (prev + 1) % candidates.length);
            return true;
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActiveIndex((prev) => (prev - 1 + candidates.length) % candidates.length);
            return true;
          }
          if (event.key === 'Enter' || event.key === 'Tab') {
            event.preventDefault();
            const chosen = candidates[activeIndex];
            if (chosen) {
              onSelect(chosen);
            }
            return true;
          }
          return false;
        },
      }),
      [open, candidates, activeIndex, onSelect, onClose],
    );

    if (!open) return null;

    return (
      <div
        role="listbox"
        aria-label="引用工作区文件"
        data-slot="mention-popover"
        className={cn(
          'zephyr-popover-content absolute bottom-[calc(100%+8px)] left-0 z-30 w-80 max-w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg',
          className,
        )}
      >
        <div className="flex items-center justify-between px-2.5 py-1 text-[11.5px] font-medium text-muted-foreground">
          <span>引用文件 {query ? `· "${query}"` : ''}</span>
          {loading ? (
            <Loader2 className="size-3 spin-slow text-muted-foreground" strokeWidth={1.75} />
          ) : (
            <span className="font-mono text-[11px] tabular">{candidates.length}</span>
          )}
        </div>

        <div ref={listRef} className="max-h-60 overflow-y-auto py-0.5">
          {errorText ? (
            <div className="px-2.5 py-3 text-[12px] text-muted-foreground">{errorText}</div>
          ) : candidates.length === 0 && !loading ? (
            <div className="px-2.5 py-3 text-[12px] text-muted-foreground">
              未找到匹配的工作区文件
            </div>
          ) : (
            candidates.map((candidate, idx) => {
              const isActive = idx === activeIndex;
              const isDir = candidate.kind === 'dir' || candidate.kind === 'directory';
              const { fileName, dirPath } = splitPathParts(candidate.path);
              return (
                <button
                  key={`${candidate.path}-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  data-mention-index={idx}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => {
                    // Prevent textarea blur before selection completes.
                    e.preventDefault();
                    onSelect(candidate);
                  }}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] tx-fast cursor-pointer',
                    isActive
                      ? 'bg-accent text-accent-foreground'
                      : 'text-foreground hover:bg-accent/70',
                  )}
                >
                  {isDir ? (
                    <Folder className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                  ) : (
                    <FileTypeColorIcon filePath={candidate.path} size={16} className="shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-[12.5px] font-medium text-foreground">
                      {candidate.label || fileName}
                    </div>
                    {dirPath ? (
                      <div className="truncate font-mono text-[11px] text-muted-foreground">
                        {dirPath}
                      </div>
                    ) : null}
                  </div>
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {isDir ? '目录' : '文件'}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border/80 px-2.5 pt-1.5 pb-0.5 text-[11px] text-muted-foreground">
          <span>↑↓ 选择 · Enter / Tab 插入</span>
          <span>Esc 关闭</span>
        </div>
      </div>
    );
  },
);
