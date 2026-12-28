/**
 * `[Renderer]` 输入舱 `#` 触发的插件开放实体补全浮层组件模块（`context.mention@v1`，对应 `design/0019`、`design/0078`、`spec/0005`）。
 */

import * as React from 'react';
import {
  CircleCheck,
  CircleDot,
  CircleSlash,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Globe,
  Hash,
  Layers,
  Loader2,
  Puzzle,
} from 'lucide-react';
import type { PluginMentionCandidateDto } from '@shared/types/index';
import {
  renderAnchoredPortal,
  useAnchoredPortalPosition,
} from '@/components/ui/anchored-portal';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { usePluginStore } from '@/stores/plugin.store';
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
  /** 当前工作区根目录（透传给插件检索回调与 `CompletePluginMention`）。 */
  workspaceRoot?: string;
  /** 当前绑定项目 ID（透传给 `CompletePluginMention`）。 */
  projectId?: string;
  /** 当前活跃会话 ID（透传给插件检索回调与 `CompletePluginMention`）。 */
  sessionId?: string | null;
  /** 可选外部注入的额外插件实体候选（常用于单测或插件静态声明）。 */
  extraItems?: readonly PluginMentionItem[];
  /** 用户确认选择本地/注册表型插件实体时触发。 */
  onSelect: (item: PluginMentionItem) => void;
  /** 用户确认选择守护进程协议级 `context.mention@v1` 插件候选时触发（用于展开预览并注入上下文）。 */
  onSelectPluginCandidate?: (candidate: PluginMentionCandidateDto) => void;
  /** 关闭浮层回调。 */
  onClose: () => void;
  /** 附加自定义类名。 */
  className?: string;
}

type HashMentionEntry =
  | {
      readonly kind: 'protocol';
      readonly key: string;
      readonly label: string;
      readonly note?: string;
      readonly badgeLabel: string;
      readonly icon?: string;
      readonly candidate: PluginMentionCandidateDto;
    }
  | {
      readonly kind: 'local';
      readonly key: string;
      readonly label: string;
      readonly note?: string;
      readonly badgeLabel: string;
      readonly icon?: string;
      readonly item: PluginMentionItem;
    };

/**
 * `[Renderer]` 键盘驱动的 `#`（插件开放扩展 · `context.mention@v1` + Plugin Mention API）补全浮层。
 *
 * @remarks
 * - 并行查询守护进程已启用 `context.mention@v1` 插件（`CompletePluginMention`）与经
 *   `registerPluginMentionProvider` 注册的前端实体源，确保 `@` 专注本地文件/会话、`#` 专注插件扩展；
 * - 内置 `55ms` 防抖与单调请求序号防过期覆盖；
 * - 所有 Hook 无条件位于早期 `return` 之前（`incidents/0004`）。
 */
export const HashMentionPopover = React.forwardRef<
  HashMentionPopoverHandle,
  HashMentionPopoverProps
>(function HashMentionPopover(
  {
    open,
    query,
    workspaceRoot,
    projectId,
    sessionId,
    extraItems,
    onSelect,
    onSelectPluginCandidate,
    onClose,
    className,
  },
  ref,
) {
  const { t } = useAppTranslation('composer');
  const completePluginMention = usePluginStore((s) => s.completePluginMention);
  const hasMentionPlugins = usePluginStore((s) =>
    s.plugins.some((p) => p.enabled && p.trusted && p.supportsMention),
  );

  const [localItems, setLocalItems] = React.useState<readonly PluginMentionItem[]>([]);
  const [protocolCandidates, setProtocolCandidates] = React.useState<
    readonly PluginMentionCandidateDto[]
  >([]);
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
      requestSeqRef.current += 1;
      setActiveIndex(0);
      setLoading(false);
      return;
    }

    const seq = ++requestSeqRef.current;
    let pendingTasks = 1 + (hasMentionPlugins ? 1 : 0);
    setLoading(true);

    const finishOne = () => {
      pendingTasks -= 1;
      if (requestSeqRef.current === seq && pendingTasks <= 0) {
        setLoading(false);
      }
    };

    const timer = window.setTimeout(() => {
      void queryPluginMentionItems(query, { workspaceRoot, sessionId, extraItems })
        .then((res) => {
          if (requestSeqRef.current !== seq) return;
          setLocalItems(res);
        })
        .catch(() => {
          if (requestSeqRef.current !== seq) return;
          setLocalItems([]);
        })
        .finally(finishOne);

      if (hasMentionPlugins) {
        void completePluginMention({
          workspaceRoot: workspaceRoot ?? '',
          projectId: projectId ?? '',
          sessionId: sessionId ?? '',
          query,
          limit: 15,
        })
          .then((res) => {
            if (requestSeqRef.current !== seq) return;
            setProtocolCandidates(res.candidates);
          })
          .catch(() => {
            if (requestSeqRef.current !== seq) return;
            setProtocolCandidates([]);
          })
          .finally(finishOne);
      } else {
        setProtocolCandidates([]);
      }
    }, 55);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    open,
    query,
    workspaceRoot,
    projectId,
    sessionId,
    extraItems,
    hasMentionPlugins,
    completePluginMention,
  ]);

  const mergedEntries = React.useMemo<readonly HashMentionEntry[]>(() => {
    const entries: HashMentionEntry[] = [];
    const seenKeys = new Set<string>();

    for (const candidate of protocolCandidates) {
      const key = candidate.insertToken || `plugin:${candidate.pluginId}:${candidate.id}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      entries.push({
        kind: 'protocol',
        key,
        label: candidate.label || candidate.id,
        note: candidate.subtitle || candidate.insertToken || undefined,
        badgeLabel: candidate.pluginDisplayName || candidate.pluginId,
        icon: candidate.icon || undefined,
        candidate,
      });
    }

    for (const item of localItems) {
      if (seenKeys.has(item.key)) continue;
      seenKeys.add(item.key);
      entries.push({
        kind: 'local',
        key: item.key,
        label: item.label,
        note: item.note,
        badgeLabel: item.pluginId,
        icon: item.leadingIcon,
        item,
      });
    }

    return entries;
  }, [localItems, protocolCandidates]);

  React.useEffect(() => {
    setActiveIndex(0);
  }, [query, open, mergedEntries.length]);

  React.useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(
      `[data-hash-index="${activeIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  const commitEntry = React.useCallback(
    (entry: HashMentionEntry) => {
      if (entry.kind === 'protocol') {
        if (onSelectPluginCandidate) {
          onSelectPluginCandidate(entry.candidate);
        } else {
          onSelect({
            key: entry.key,
            label: entry.label,
            pluginId: entry.candidate.pluginId,
            note: entry.note,
            leadingIcon: entry.icon,
            tone: 'plugin-indigo',
          });
        }
        return;
      }
      onSelect(entry.item);
    },
    [onSelect, onSelectPluginCandidate],
  );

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
        if (mergedEntries.length === 0) return false;

        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setActiveIndex((prev) => (prev + 1) % mergedEntries.length);
          return true;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setActiveIndex((prev) => (prev - 1 + mergedEntries.length) % mergedEntries.length);
          return true;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          event.preventDefault();
          const chosen = mergedEntries[activeIndex] ?? mergedEntries[0];
          if (chosen) {
            commitEntry(chosen);
          }
          return true;
        }
        return false;
      },
    }),
    [open, mergedEntries, activeIndex, commitEntry, onClose],
  );

  if (!open) return null;

  return (
    <>
      <span ref={beaconRef} aria-hidden="true" className="hidden" />
      {renderAnchoredPortal(
        <div
          ref={popupRef}
          role="listbox"
          aria-label={t('hashMention.ariaLabel')}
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
          <Hash className="size-3.5 text-emphasis" strokeWidth={1.85} />
          <span>{t('hashMention.headerTitle')}</span>
        </span>
        {loading ? (
          <Loader2 className="size-3 spin-slow text-muted-foreground" strokeWidth={1.75} />
        ) : (
          <span className="font-mono text-[10.5px] tabular">{mergedEntries.length}</span>
        )}
      </div>

      <div ref={listRef} className="max-h-60 space-y-0.5 overflow-y-auto py-0.5">
        {mergedEntries.length === 0 && !loading ? (
          <div className="px-2.5 py-3 text-[12px] text-muted-foreground">
            {query
              ? t('hashMention.emptyQuery', { query })
              : t('hashMention.emptyDefault')}
          </div>
        ) : (
          mergedEntries.map((entry, idx) => {
            const isActive = idx === activeIndex;
            return (
              <button
                key={entry.key}
                type="button"
                role="option"
                aria-selected={isActive}
                data-hash-index={idx}
                data-hash-kind={entry.kind}
                onMouseEnter={() => setActiveIndex(idx)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  commitEntry(entry);
                }}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] tx-fast cursor-pointer',
                  isActive
                    ? 'bg-accent text-accent-foreground'
                    : 'text-foreground hover:bg-accent/70',
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 text-emphasis">
                    {renderPluginIcon(entry.icon)}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[12px] font-medium text-foreground">
                      {entry.label}
                    </span>
                    {entry.note ? (
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {entry.note}
                      </span>
                    ) : null}
                  </span>
                </span>
                <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                  {entry.badgeLabel}
                </span>
              </button>
            );
          })
        )}
      </div>

      <div className="flex items-center justify-between border-t border-border/80 px-2.5 pt-1.5 pb-0.5 text-[10.5px] text-muted-foreground">
        <span>{t('hashMention.footerNav')}</span>
        <span>{t('hashMention.footerClose')}</span>
      </div>
    </div>,
      )}
    </>
  );
});

// ==============================
// 私有图标映射辅助
// ==============================

function renderPluginIcon(icon?: string) {
  switch ((icon ?? '').trim().toLowerCase()) {
    case 'pr':
    case 'pr-open':
    case 'git-pull-request':
    case 'gitpullrequest':
      return <GitPullRequest className="size-3.5 text-[var(--verdor-done)]" strokeWidth={1.85} />;
    case 'pr-closed':
    case 'git-pull-request-closed':
    case 'gitpullrequestclosed':
      return <GitPullRequestClosed className="size-3.5 text-destructive" strokeWidth={1.85} />;
    case 'pr-draft':
    case 'git-pull-request-draft':
    case 'gitpullrequestdraft':
      return <GitPullRequestDraft className="size-3.5 text-muted-foreground" strokeWidth={1.85} />;
    case 'pr-merged':
    case 'git-merge':
    case 'gitmerge':
      return (
        <GitMerge
          className="size-3.5 text-[var(--label-plugin-indigo,var(--verdor-plum))]"
          strokeWidth={1.85}
        />
      );
    case 'issue':
    case 'issue-open':
    case 'circle-dot':
    case 'circledot':
      return <CircleDot className="size-3.5 text-[var(--verdor-done)]" strokeWidth={1.85} />;
    case 'issue-closed':
    case 'circle-check':
    case 'circlecheck':
    case 'check-circle-2':
      return (
        <CircleCheck
          className="size-3.5 text-[var(--label-plugin-indigo,var(--verdor-plum))]"
          strokeWidth={1.85}
        />
      );
    case 'issue-not-planned':
    case 'circle-slash':
    case 'circleslash':
      return <CircleSlash className="size-3.5 text-muted-foreground" strokeWidth={1.85} />;
    case 'commit':
    case 'git-commit':
    case 'git-commit-horizontal':
    case 'gitcommithorizontal':
      return <GitCommitHorizontal className="size-3.5" strokeWidth={1.8} />;
    case 'layers':
      return <Layers className="size-3.5" strokeWidth={1.8} />;
    case 'globe':
      return <Globe className="size-3.5" strokeWidth={1.8} />;
    default:
      return <Puzzle className="size-3.5" strokeWidth={1.8} />;
  }
}
