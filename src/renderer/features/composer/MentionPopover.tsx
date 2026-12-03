import * as React from 'react';
import { Folder, Loader2 } from 'lucide-react';
import type { MentionCandidate__Output } from '@shared/types/index';
import { FileTypeColorIcon } from '@/components/icons/index';
import { cn } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 导出句柄接口、属性与补全弹窗
// ==============================

/**
 * {@link MentionPopover} 通过 `React.useImperativeHandle` 对外暴露的命令式键盘句柄。
 *
 * @remarks
 * 由外层 `ComposerBar` 捕获文本域 `onKeyDown` 后转发，保证用户按上下方向键或回车时
 * 光标与输入焦点始终留驻在 `<textarea>` 内部而不发生闪烁失焦。
 */
export interface MentionPopoverHandle {
  /**
   * 拦截并消费文本域键盘事件（`ArrowUp` / `ArrowDown` / `Enter` / `Tab` / `Escape`）。
   * 返回 `true` 表示事件已被本弹窗消费，外层不应继续触发消息提交。
   */
  handleKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => boolean;
}

/**
 * {@link MentionPopover} 组件的输入属性。
 */
export interface MentionPopoverProps {
  /** 受控打开状态；`false` 时组件直接返回 `null` 并重置高亮索引与错误消息。 */
  open: boolean;
  /** 用于查询工作区文件的根目录绝对路径；为空串时提示未挂载项目。 */
  workspaceRoot: string;
  /** 多挂载态下当前聚焦仓库的挂载别名（用于展示 `[<mount_alias>]` 提示）。 */
  mountAlias?: string;
  /** `@` 之后的当前过滤关键词文本。 */
  query: string;
  /** 用户通过鼠标或键盘确认选择某个文件/目录候选项时的回调。 */
  onSelect: (candidate: MentionCandidate__Output) => void;
  /** 请求关闭弹窗的回调（如按下 `Escape`）。 */
  onClose: () => void;
  /** 附加到弹窗 `role="listbox"` 容器的自定义样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 键盘驱动的 `@mention` 工作区文件补全浮层。
 *
 * @remarks
 * ## 竞态防护与防抖契约
 *
 * - 通过 `65ms` `setTimeout` 防抖后调用 `useWorkspaceStore.completeMention` 检索至多 20 条候选，
 *   并在依赖变更或卸载时清除未触发的定时器；
 * - 每次触发查询递增局部单调序列号 `requestSeqRef`，慢返回的过期 Promise 结果或异常会被直接丢弃，
 *   防止快速连续键入时旧列表反覆盖新检索结果。
 *
 * ## ARIA 与 Ref 契约
 *
 * - 支持通过 React 19 `ref`（`React.forwardRef`）获取 {@link MentionPopoverHandle}；
 * - 列表项在 `onMouseDown` 中调用 `e.preventDefault()` 完成选中，避免鼠标点击夺走文本域焦点；
 * - 无障碍语义采用 `role="listbox"` 与子项 `role="option"` + `aria-selected`。
 */
export const MentionPopover = React.forwardRef<MentionPopoverHandle, MentionPopoverProps>(
  function MentionPopover({ open, workspaceRoot, mountAlias, query, onSelect, onClose, className }, ref) {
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
        setErrorText('当前对话未挂载项目，请先在顶栏挂载项目库中的仓库');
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
          'verdor-popover-content absolute bottom-[calc(100%+8px)] left-0 z-30 w-80 max-w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg',
          className,
        )}
      >
        <div className="flex items-center justify-between px-2.5 py-1 text-[11.5px] font-medium text-muted-foreground">
          <span className="truncate">
            引用文件 {mountAlias ? `[${mountAlias}]` : ''} {query ? `· "${query}"` : ''}
          </span>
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
                    // 阻止文本域失去焦点而提前销毁触发上下文。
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

// ==============================
// 私有路径拆分辅助函数
// ==============================

// 将候选文件路径规范化为文件名与父目录两段，便于分主次排版展示。
function splitPathParts(rawPath: string): { fileName: string; dirPath: string } {
  const normalized = rawPath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  if (idx < 0) return { fileName: normalized, dirPath: '' };
  return {
    fileName: normalized.slice(idx + 1),
    dirPath: normalized.slice(0, idx),
  };
}
