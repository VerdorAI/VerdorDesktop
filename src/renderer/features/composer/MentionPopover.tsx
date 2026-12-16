import * as React from 'react';
import { AtSign, Image as ImageIcon, Loader2, MessageSquare, Puzzle } from 'lucide-react';
import type {
  MentionCandidate__Output,
  PluginMentionCandidateDto,
} from '@shared/types/index';
import { MountLabel } from '@/components/common/MountLabel';
import { FileTypeColorIcon, FolderTypeColorIcon } from '@/components/icons/index';
import {
  renderAnchoredPortal,
  useAnchoredPortalPosition,
} from '@/components/ui/anchored-portal';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 导出句柄接口、属性与补全弹窗
// ==============================

/**
 * {@link MentionPopover} 通过 `React.useImperativeHandle` 对外暴露的命令式键盘句柄。
 *
 * @remarks
 * 兼容 `HTMLDivElement`（`InlineRichEditor`）与 `HTMLTextAreaElement`，保证用户按上下方向键、
 * 回车或 Tab 时光标与输入焦点始终留驻在编辑器内部而不发生失焦。
 */
export interface MentionPopoverHandle {
  /**
   * 拦截并消费键盘事件（`ArrowUp` / `ArrowDown` / `Enter` / `Tab` / `Escape`）。
   * 返回 `true` 表示事件已被本弹窗消费，外层不应继续触发消息提交。
   */
  handleKeyDown: (event: React.KeyboardEvent<HTMLElement>) => boolean;
}

/**
 * `@` Daemon 内置引用统一候选条目（覆盖工作区文件/图片与历史会话 `session:`）。
 */
export type DaemonMentionItem =
  | {
      readonly group: 'file';
      readonly targetKey: string;
      readonly label: string;
      readonly subtitle: string;
      readonly isDir: boolean;
      readonly isImage: boolean;
      readonly rawCandidate: MentionCandidate__Output;
    }
  | {
      readonly group: 'session';
      readonly targetKey: string;
      readonly sessionId: string;
      readonly label: string;
      readonly subtitle: string;
    }
  | {
      readonly group: 'plugin';
      readonly targetKey: string;
      readonly label: string;
      readonly subtitle: string;
      readonly pluginDisplayName: string;
      readonly rawPluginCandidate: PluginMentionCandidateDto;
    };

/**
 * {@link MentionPopover} 组件的输入属性。
 */
export interface MentionPopoverProps {
  /** 受控打开状态；`false` 时组件直接返回 `null` 并重置高亮索引与错误消息。 */
  open: boolean;
  /** 用于查询工作区文件的根目录绝对路径；为空串时仅展示历史会话引用并提示挂载项目。 */
  workspaceRoot: string;
  /** 多挂载时当前聚焦的仓库别名。 */
  mountAlias?: string;
  /** 当前活跃会话 ID（用于在历史会话候选中排除自身）。 */
  currentSessionId?: string | null;
  /** `@` 之后的当前过滤关键词文本。 */
  query: string;
  /** 用户通过鼠标或键盘确认选择某个文件/目录候选项时的兼容回调。 */
  onSelect: (candidate: MentionCandidate__Output) => void;
  /** 用户选择历史对话（`session:`）引用时的回调。 */
  onSelectSession?: (session: { readonly sessionId: string; readonly title: string }) => void;
  /** 用户选择协议级扩展 `@` 引用候选项（`context.mention@v1`）时的回调。 */
  onSelectPluginMention?: (candidate: PluginMentionCandidateDto) => void;
  /** 请求关闭弹窗的回调（如按下 `Escape`）。 */
  onClose: () => void;
  /** 附加到弹窗 `role="listbox"` 容器的自定义样式类名。 */
  className?: string;
}

const IMAGE_EXT_REGEX = /\.(?:png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i;

/**
 * `[Renderer]` 键盘驱动的 `@`（Daemon 内置索引：工作区文件/图片 + 历史对话）补全浮层。
 *
 * @remarks
 * - 通过 `65ms` 防抖与递增 `requestSeqRef` 防止过期响应覆盖；
 * - 遵守 `incidents/0004`：所有 React Hook 无条件位于早期 `if (!open) return null;` 之前；
 * - 鼠标点击条目使用 `onMouseDown` 阻止编辑器失焦。
 */
export const MentionPopover = React.forwardRef<MentionPopoverHandle, MentionPopoverProps>(
  function MentionPopover(
    {
      open,
      workspaceRoot,
      mountAlias,
      currentSessionId,
      query,
      onSelect,
      onSelectSession,
      onSelectPluginMention,
      onClose,
      className,
    },
    ref,
  ) {
    const completeMention = useWorkspaceStore((s) => s.completeMention);
    const completePluginMention = usePluginStore((s) => s.completePluginMention);
    const hasMentionPlugins = usePluginStore((s) =>
      s.plugins.some((p) => p.enabled && p.trusted && p.supportsMention),
    );
    const activeProjectId = useSessionStore((s) => s.view.session?.projectId ?? '');
    const sessions = useSessionStore((s) => s.sessions);

    const [fileCandidates, setFileCandidates] = React.useState<readonly MentionCandidate__Output[]>(
      [],
    );
    const [pluginCandidates, setPluginCandidates] = React.useState<
      readonly PluginMentionCandidateDto[]
    >([]);
    const [loading, setLoading] = React.useState(false);
    const [errorText, setErrorText] = React.useState<string | null>(null);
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
        // 关闭时递增代际，立即使所有在途文件/插件异步查询失效，防止延迟回写。
        requestSeqRef.current += 1;
        setActiveIndex(0);
        setErrorText(null);
        setLoading(false);
        return;
      }

      if (!workspaceRoot && !hasMentionPlugins) {
        requestSeqRef.current += 1;
        setFileCandidates([]);
        setPluginCandidates([]);
        setLoading(false);
        setErrorText(null);
        return;
      }

      const seq = ++requestSeqRef.current;
      let pendingTasks = (workspaceRoot ? 1 : 0) + (hasMentionPlugins ? 1 : 0);
      setLoading(pendingTasks > 0);
      setErrorText(null);

      const finishOne = () => {
        pendingTasks -= 1;
        if (requestSeqRef.current === seq && pendingTasks <= 0) {
          setLoading(false);
        }
      };

      const timer = window.setTimeout(() => {
        // 文件补全与插件补全各自独立异步更新：慢插件绝不拖慢本地文件补全呈现。
        if (workspaceRoot) {
          void completeMention(workspaceRoot, query, 20)
            .then((list) => {
              if (requestSeqRef.current !== seq) return;
              setFileCandidates(list);
              setActiveIndex(0);
            })
            .catch((err) => {
              if (requestSeqRef.current !== seq) return;
              setFileCandidates([]);
              setErrorText(presentError(err, '加载文件候选失败').message);
            })
            .finally(finishOne);
        } else {
          setFileCandidates([]);
        }

        if (hasMentionPlugins) {
          void completePluginMention({
            workspaceRoot,
            projectId: activeProjectId,
            sessionId: currentSessionId ?? '',
            query,
            limit: 8,
          })
            .then((res) => {
              if (requestSeqRef.current !== seq) return;
              setPluginCandidates(res.candidates);
            })
            .catch(() => {
              if (requestSeqRef.current !== seq) return;
              setPluginCandidates([]);
            })
            .finally(finishOne);
        } else {
          setPluginCandidates([]);
        }
      }, 65);

      return () => {
        window.clearTimeout(timer);
      };
    }, [
      open,
      workspaceRoot,
      query,
      completeMention,
      completePluginMention,
      hasMentionPlugins,
      activeProjectId,
      currentSessionId,
    ]);

    const mergedItems = React.useMemo<DaemonMentionItem[]>(() => {
      const items: DaemonMentionItem[] = fileCandidates.map((candidate) => {
        const isDir = candidate.kind === 'dir' || candidate.kind === 'directory';
        const isImage = !isDir && IMAGE_EXT_REGEX.test(candidate.path);
        const { fileName, dirPath } = splitPathParts(candidate.path);
        return {
          group: 'file',
          targetKey: isDir
            ? `folder:${candidate.path}`
            : isImage
              ? `img:${candidate.path}`
              : `file:${candidate.path}`,
          label: candidate.label || fileName,
          subtitle: dirPath,
          isDir,
          isImage,
          rawCandidate: candidate,
        };
      });

      const q = query.trim().toLowerCase().replace(/^session:/, '');
      const matchingSessions = sessions
        .filter((s) => s.sessionId && s.sessionId !== currentSessionId)
        .filter((s) => {
          if (!q) return true;
          const title = (s.title || '').toLowerCase();
          return title.includes(q) || s.sessionId.toLowerCase().includes(q);
        })
        .slice(0, 6);

      for (const sess of matchingSessions) {
        items.push({
          group: 'session',
          targetKey: `session:${sess.sessionId}`,
          sessionId: sess.sessionId,
          label: `对话 · ${sess.title || sess.sessionId.slice(0, 12)}`,
          subtitle: sess.workspaceRoot || '历史对话',
        });
      }

      for (const pc of pluginCandidates) {
        items.push({
          group: 'plugin',
          targetKey: pc.insertToken || `plugin:${pc.pluginId}:${pc.id}`,
          label: pc.label || pc.id,
          subtitle: pc.subtitle || pc.insertToken,
          pluginDisplayName: pc.pluginDisplayName || pc.pluginId,
          rawPluginCandidate: pc,
        });
      }

      return items;
    }, [currentSessionId, fileCandidates, pluginCandidates, query, sessions]);

    React.useEffect(() => {
      setActiveIndex(0);
    }, [query, open, mergedItems.length]);

    React.useEffect(() => {
      if (!open || !listRef.current) return;
      const activeEl = listRef.current.querySelector<HTMLElement>(
        `[data-mention-index="${activeIndex}"]`,
      );
      activeEl?.scrollIntoView({ block: 'nearest' });
    }, [activeIndex, open]);

    const commitItem = React.useCallback(
      (item: DaemonMentionItem) => {
        if (item.group === 'session') {
          if (onSelectSession) {
            onSelectSession({ sessionId: item.sessionId, title: item.label });
          } else {
            onSelect({
              path: `session:${item.sessionId}`,
              label: item.label,
              kind: 'session',
              score: 1,
            });
          }
          return;
        }
        if (item.group === 'plugin') {
          if (onSelectPluginMention) {
            onSelectPluginMention(item.rawPluginCandidate);
          } else {
            onSelect({
              path: item.rawPluginCandidate.insertToken || item.targetKey,
              label: item.label,
              kind: 'plugin',
              score: 1,
            });
          }
          return;
        }
        onSelect(item.rawCandidate);
      },
      [onSelect, onSelectPluginMention, onSelectSession],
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
          if (mergedItems.length === 0) return false;

          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActiveIndex((prev) => (prev + 1) % mergedItems.length);
            return true;
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActiveIndex((prev) => (prev - 1 + mergedItems.length) % mergedItems.length);
            return true;
          }
          if (event.key === 'Enter' || event.key === 'Tab') {
            event.preventDefault();
            const chosen = mergedItems[activeIndex] ?? mergedItems[0];
            if (chosen) {
              commitItem(chosen);
            }
            return true;
          }
          return false;
        },
      }),
      [open, mergedItems, activeIndex, commitItem, onClose],
    );

    if (!open) return null;

    return (
      <>
        <span ref={beaconRef} aria-hidden="true" className="hidden" />
        {renderAnchoredPortal(
          <div
            ref={popupRef}
            role="listbox"
            aria-label="文件与对话 (@)"
            data-slot="mention-popover"
            style={portalStyle}
            className={cn(
              'popover-glass z-[var(--z-popover)] w-[min(392px,calc(100vw-24px))] overflow-hidden rounded-xl border border-border p-1.5 text-popover-foreground',
              !isPortaled && 'absolute bottom-[calc(100%+8px)] left-0',
              className,
            )}
          >
        <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
          <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-foreground">
            <AtSign className="size-3.5 shrink-0 text-lapis" strokeWidth={1.85} />
            文件与对话
            <MountLabel alias={mountAlias} />
            <span className="truncate">
              {query ? ` · "${query}"` : ' · 插入光标位置'}
            </span>
          </span>
          {loading ? (
            <Loader2 className="size-3 shrink-0 spin-slow text-muted-foreground" strokeWidth={1.75} />
          ) : (
            <span className="shrink-0 font-mono text-[10.5px] tabular">{mergedItems.length}</span>
          )}
        </div>

        <div ref={listRef} className="max-h-60 space-y-0.5 overflow-y-auto py-0.5">
          {errorText ? (
            <div className="px-2.5 py-3 text-[12px] text-muted-foreground">{errorText}</div>
          ) : mergedItems.length === 0 && !loading ? (
            <div className="px-2.5 py-3 text-[12px] text-muted-foreground">
              {workspaceRoot
                ? '未找到匹配的工作区文件或历史对话'
                : '关联项目文件夹后可引用工作区文件'}
            </div>
          ) : (
            mergedItems.map((item, idx) => {
              const isActive = idx === activeIndex;
              return (
                <button
                  key={`${item.targetKey}-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  data-mention-index={idx}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    commitItem(item);
                  }}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] tx-fast cursor-pointer',
                    isActive
                      ? 'bg-accent text-accent-foreground'
                      : 'text-foreground hover:bg-accent/70',
                  )}
                >
                  {item.group === 'session' ? (
                    <MessageSquare className="size-4 shrink-0 text-amber" strokeWidth={1.75} />
                  ) : item.group === 'plugin' ? (
                    <Puzzle className="size-4 shrink-0 text-primary" strokeWidth={1.75} />
                  ) : item.isDir ? (
                    <FolderTypeColorIcon
                      folderPath={item.rawCandidate.path}
                      size={16}
                      className="shrink-0"
                    />
                  ) : item.isImage ? (
                    <ImageIcon className="size-4 shrink-0 text-violet-500" strokeWidth={1.75} />
                  ) : (
                    <FileTypeColorIcon
                      filePath={item.rawCandidate.path}
                      size={16}
                      className="shrink-0"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-[12px] font-medium text-foreground">
                      {item.label}
                    </div>
                    {item.subtitle ? (
                      <div className="truncate font-mono text-[10.5px] text-muted-foreground">
                        {item.subtitle}
                      </div>
                    ) : null}
                  </div>
                  <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                    {item.group === 'session'
                      ? '对话'
                      : item.group === 'plugin'
                        ? item.pluginDisplayName
                        : item.isDir
                          ? '目录'
                          : item.isImage
                            ? '图片'
                            : '文件'}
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
  },
);

// ==============================
// 私有路径拆分辅助函数
// ==============================

function splitPathParts(rawPath: string): { fileName: string; dirPath: string } {
  const normalized = rawPath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  if (idx < 0) return { fileName: normalized, dirPath: '' };
  return {
    fileName: normalized.slice(idx + 1),
    dirPath: normalized.slice(0, idx),
  };
}
