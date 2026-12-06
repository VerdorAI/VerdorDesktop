import * as React from 'react';
import { GitPullRequest, Globe, Hash, Layers, Loader2, Puzzle } from 'lucide-react';
import {
  renderAnchoredPortal,
  useAnchoredPortalPosition,
} from '@/components/ui/anchored-portal';
import { cn } from '@/lib/utils';
import { queryPluginMentionItems, type PluginMentionItem } from './composerTriggers';

// ==============================
// 导出句柄接口与 `#` 插件实体补全弹窗
// ==============================

/**
 * {@link HashMentionPopover} 命令式键盘句柄。
 */
export interface HashMentionPopoverHandle {
  handleKeyDown: (event: React.KeyboardEvent<HTMLElement>) => boolean;
}

/**
 * {@link HashMentionPopover} 组件输入属性。
 */
export interface HashMentionPopoverProps {
  /** 受控打开状态。 */
  open: boolean;
  /** `#` 之后的当前过滤关键词。 */
  query: string;
  /** 当前工作区根目录（透传给插件检索回调）。 */
  workspaceRoot?: string;
  /** 当前活跃会话 ID（透传给插件检索回调）。 */
  sessionId?: string | null;
  /** 可选外部注入的额外插件实体候选（常用于单测或插件静态声明）。 */
  extraItems?: readonly PluginMentionItem[];
  /** 用户确认选择某个插件实体时触发。 */
  onSelect: (item: PluginMentionItem) => void;
  /** 关闭浮层回调。 */
  onClose: () => void;
  /** 附加自定义类名。 */
  className?: string;
}

/**
 * `[Renderer]` 键盘驱动的 `#`（插件开放扩展 · Plugin Mention API）补全浮层。
 *
 * @remarks
 * - 并行查询经 `registerPluginMentionProvider` 注册的第三方插件实体检索器；
 * - 内置 `55ms` 防抖与单调请求序号防过期覆盖；
 * - 所有 Hook 无条件位于早期 `return` 之前（`incidents/0004`）。
 */
export const HashMentionPopover = React.forwardRef<
  HashMentionPopoverHandle,
  HashMentionPopoverProps
>(function HashMentionPopover(
  { open, query, workspaceRoot, sessionId, extraItems, onSelect, onClose, className },
  ref,
) {
  const [items, setItems] = React.useState<readonly PluginMentionItem[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(0);
  const requestSeqRef = React.useRef(0);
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

  React.useEffect(() => {
    if (!open) {
      setActiveIndex(0);
      return;
    }

    const seq = ++requestSeqRef.current;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void queryPluginMentionItems(query, { workspaceRoot, sessionId, extraItems })
        .then((res) => {
          if (requestSeqRef.current !== seq) return;
          setItems(res);
          setActiveIndex(0);
          setLoading(false);
        })
        .catch(() => {
          if (requestSeqRef.current !== seq) return;
          setItems([]);
          setLoading(false);
        });
    }, 55);

    return () => {
      window.clearTimeout(timer);
    };
  }, [open, query, workspaceRoot, sessionId, extraItems]);

  React.useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(
      `[data-hash-index="${activeIndex}"]`,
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
        if (items.length === 0) return false;

        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setActiveIndex((prev) => (prev + 1) % items.length);
          return true;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
          return true;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          event.preventDefault();
          const chosen = items[activeIndex] ?? items[0];
          if (chosen) {
            onSelect(chosen);
          }
          return true;
        }
        return false;
      },
    }),
    [open, items, activeIndex, onSelect, onClose],
  );

  if (!open) return null;

  return (
    <>
      <span ref={beaconRef} aria-hidden="true" className="hidden" />
      {renderAnchoredPortal(
        <div
          ref={popupRef}
          role="listbox"
          aria-label="扩展引用 (#)"
          data-slot="hash-mention-popover"
          style={portalStyle}
          className={cn(
            'popover-glass z-[var(--z-popover)] w-[min(392px,calc(100vw-24px))] overflow-hidden rounded-xl border border-border p-1.5 text-popover-foreground',
            !isPortaled && 'absolute bottom-[calc(100%+8px)] left-0',
            className,
          )}
        >
      <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
        <span className="flex items-center gap-1.5 text-foreground">
          <Hash className="size-3.5 text-primary" strokeWidth={1.85} />
          <span>扩展引用 (#) · 插入光标位置</span>
        </span>
        {loading ? (
          <Loader2 className="size-3 spin-slow text-muted-foreground" strokeWidth={1.75} />
        ) : (
          <span className="font-mono text-[10.5px] tabular">{items.length}</span>
        )}
      </div>

      <div ref={listRef} className="max-h-60 space-y-0.5 overflow-y-auto py-0.5">
        {items.length === 0 && !loading ? (
          <div className="px-2.5 py-3 text-[12px] text-muted-foreground">
            {query
              ? `未找到匹配 “#${query}” 的扩展引用`
              : '暂无可用扩展引用'}
          </div>
        ) : (
          items.map((item, idx) => {
            const isActive = idx === activeIndex;
            return (
              <button
                key={item.key}
                type="button"
                role="option"
                aria-selected={isActive}
                data-hash-index={idx}
                onMouseEnter={() => setActiveIndex(idx)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onSelect(item);
                }}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] tx-fast cursor-pointer',
                  isActive
                    ? 'bg-accent text-accent-foreground'
                    : 'text-foreground hover:bg-accent/70',
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 text-primary">
                    {renderPluginIcon(item.leadingIcon)}
                  </span>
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
                </span>
                <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                  {item.pluginId}
                </span>
              </button>
            );
          })
        )}
      </div>

      <div className="flex items-center justify-between border-t border-border/80 px-2.5 pt-1.5 pb-0.5 text-[10.5px] text-muted-foreground">
        <span>↑↓ 选择 · Enter / Tab 插入光标后</span>
        <span>Esc 关闭</span>
      </div>
    </div>,
      )}
    </>
  );
});

function renderPluginIcon(icon?: string) {
  switch (icon) {
    case 'pr':
      return <GitPullRequest className="size-3.5" strokeWidth={1.8} />;
    case 'layers':
      return <Layers className="size-3.5" strokeWidth={1.8} />;
    case 'globe':
      return <Globe className="size-3.5" strokeWidth={1.8} />;
    default:
      return <Puzzle className="size-3.5" strokeWidth={1.8} />;
  }
}
