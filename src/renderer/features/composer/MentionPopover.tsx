/**
 * `[Renderer]` 输入舱 `@` 触发的 Daemon 内置工作区文件/图片与历史会话补全浮层模块（对应 `design/0019`、`design/0016`、`design/0057`）。
 */

import * as React from 'react';
import { AtSign, Image as ImageIcon, Loader2, MessageSquare } from 'lucide-react';
import type {
  DirectoryEntry__Output,
  MentionCandidate__Output,
} from '@shared/types/index';
import { MountLabel } from '@/components/common/MountLabel';
import { FileTypeColorIcon, FolderTypeColorIcon } from '@/components/icons/index';
import {
  renderAnchoredPortal,
  useAnchoredPortalPosition,
} from '@/components/ui/anchored-portal';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore, workspaceRelativePath } from '@/stores/workspace.store';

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

/** 多挂载场景下 `@` 检索目标仓库描述（BUG 0173）。 */
export interface MentionWorkspaceTarget {
  readonly root: string;
  readonly mountId?: string;
  readonly mountAlias?: string;
}

/** 带仓库归属的文件/目录补全候选项（支持多仓并排消歧与正确别名前缀回写）。 */
export interface ScopedMentionCandidate {
  readonly root: string;
  readonly mountAlias?: string;
  readonly candidate: MentionCandidate__Output;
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
      readonly mountAlias?: string;
      readonly sourceMountAlias?: string;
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
    };

/**
 * {@link MentionPopover} 组件的输入属性。
 */
export interface MentionPopoverProps {
  /** 受控打开状态；`false` 时组件直接返回 `null` 并重置高亮索引与错误消息。 */
  open: boolean;
  /** 用于查询工作区文件的根目录绝对路径；为空串时仅展示历史会话引用并提示挂载项目。 */
  workspaceRoot: string;
  /** 多挂载场景下的全部活跃检索目标仓库（传入后并发检索全部挂载仓并按匹配度归并排序，BUG 0173）。 */
  workspaceTargets?: readonly MentionWorkspaceTarget[];
  /** 多挂载时当前聚焦的仓库别名。 */
  mountAlias?: string;
  /** 当前活跃会话 ID（用于在历史会话候选中排除自身）。 */
  currentSessionId?: string | null;
  /** `@` 之后的当前过滤关键词文本。 */
  query: string;
  /** 用户通过鼠标或键盘确认选择某个文件/目录候选项时的回调（多仓时通过 `meta.mountAlias` 透传来源仓库别名）。 */
  onSelect: (candidate: MentionCandidate__Output, meta?: { readonly mountAlias?: string }) => void;
  /** 用户选择历史对话（`session:`）引用时的回调。 */
  onSelectSession?: (session: { readonly sessionId: string; readonly title: string }) => void;
  /** 请求关闭弹窗的回调（如按下 `Escape`）。 */
  onClose: () => void;
  /** 附加到弹窗 `role="listbox"` 容器的自定义样式类名。 */
  className?: string;
}

const IMAGE_EXT_REGEX = /\.(?:png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i;
const EMPTY_DIRECTORY_CACHE: Readonly<Record<string, readonly DirectoryEntry__Output[]>> = {};

/**
 * 合并多挂载仓库的 `completeMention` RPC 结果与已浏览 `directoryCache` 兜底条目，按匹配分数与 Unicode 字符长度排序（BUG 0173）。
 */
export function mergeMentionCandidatesFromTargets(params: {
  readonly targets: readonly MentionWorkspaceTarget[];
  readonly query: string;
  readonly rpcResultsByRoot: ReadonlyMap<string, readonly MentionCandidate__Output[]>;
  readonly directoryCache: Readonly<Record<string, readonly DirectoryEntry__Output[]>>;
  readonly activeMountAlias?: string;
  readonly limit?: number;
}): ScopedMentionCandidate[] {
  const { targets, query, rpcResultsByRoot, directoryCache, activeMountAlias, limit = 20 } = params;
  const normQuery = normalizeMentionQuery(query);
  const merged: ScopedMentionCandidate[] = [];

  for (const target of targets) {
    const byPath = new Map<string, ScopedMentionCandidate>();
    const rpcList = rpcResultsByRoot.get(target.root) ?? [];
    for (const candidate of rpcList) {
      const rel = normalizeTargetRelPath(target.root, candidate.path);
      if (!rel || byPath.has(rel)) continue;
      byPath.set(rel, {
        root: target.root,
        mountAlias: target.mountAlias,
        candidate: {
          ...candidate,
          path: rel,
        },
      });
    }

    // 融合本地已展开的 directoryCache（仅非忽略条目），兜底右侧文件树已可见的文件与目录（BUG 0173）。
    if (normQuery || rpcList.length === 0) {
      const prefix = `${target.root}::`;
      for (const [cacheKey, entries] of Object.entries(directoryCache)) {
        if (!cacheKey.startsWith(prefix)) continue;
        for (const entry of entries) {
          if (entry.isIgnored) continue;
          const rel = normalizeTargetRelPath(target.root, entry.path);
          if (!rel || byPath.has(rel)) continue;
          const score = scoreLocalDirectoryEntry(rel, entry.name, normQuery, entry.isDir);
          if (score === null) continue;
          byPath.set(rel, {
            root: target.root,
            mountAlias: target.mountAlias,
            candidate: {
              path: rel,
              kind: entry.isDir ? 'dir' : 'file',
              label: entry.name || splitPathParts(rel).fileName,
              score,
            },
          });
        }
      }
    }

    for (const item of byPath.values()) {
      merged.push(item);
    }
  }

  merged.sort((a, b) => {
    const scoreDiff = (b.candidate.score ?? 0) - (a.candidate.score ?? 0);
    if (Math.abs(scoreDiff) > 1e-6) return scoreDiff;
    const lenDiff = [...a.candidate.path].length - [...b.candidate.path].length;
    if (lenDiff !== 0) return lenDiff;
    if (activeMountAlias) {
      const aFocused = a.mountAlias === activeMountAlias ? 1 : 0;
      const bFocused = b.mountAlias === activeMountAlias ? 1 : 0;
      if (aFocused !== bFocused) return bFocused - aFocused;
    }
    return a.candidate.path.localeCompare(b.candidate.path);
  });

  return merged.slice(0, limit);
}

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
      workspaceTargets,
      mountAlias,
      currentSessionId,
      query,
      onSelect,
      onSelectSession,
      onClose,
      className,
    },
    ref,
  ) {
    const { t } = useAppTranslation('composer');
    const completeMention = useWorkspaceStore((s) => s.completeMention);
    const directoryCache = useWorkspaceStore((s) => (open ? s.directoryCache : EMPTY_DIRECTORY_CACHE));
    const sessions = useSessionStore((s) => s.sessions);

    const effectiveTargets = React.useMemo<readonly MentionWorkspaceTarget[]>(() => {
      const raw =
        workspaceTargets && workspaceTargets.length > 0
          ? workspaceTargets
          : workspaceRoot
            ? [{ root: workspaceRoot, mountAlias }]
            : [];
      const seen = new Set<string>();
      const out: MentionWorkspaceTarget[] = [];
      for (const target of raw) {
        const cleanRoot = target.root.trim();
        if (!cleanRoot || seen.has(cleanRoot)) continue;
        seen.add(cleanRoot);
        out.push({ ...target, root: cleanRoot });
      }
      return out;
    }, [mountAlias, workspaceRoot, workspaceTargets]);
    const isMultiTarget = effectiveTargets.length >= 2;
    const targetsSig = React.useMemo(
      () => effectiveTargets.map((t) => `${t.root}::${t.mountAlias ?? ''}`).join('|'),
      [effectiveTargets],
    );
    const effectiveTargetsRef = React.useRef(effectiveTargets);
    effectiveTargetsRef.current = effectiveTargets;

    const [rpcResultsByRoot, setRpcResultsByRoot] = React.useState<
      ReadonlyMap<string, readonly MentionCandidate__Output[]>
    >(() => new Map());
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

      const currentTargets = effectiveTargetsRef.current;
      const hasWorkspaceTargets = currentTargets.length > 0;
      if (!hasWorkspaceTargets) {
        requestSeqRef.current += 1;
        setRpcResultsByRoot(new Map());
        setLoading(false);
        setErrorText(null);
        return;
      }

      const seq = ++requestSeqRef.current;
      setLoading(true);
      setErrorText(null);

      const timer = window.setTimeout(() => {
        // 多仓并发检索全部活跃挂载根，单仓异常不拖累其余健康仓库（BUG 0173）。
        void Promise.allSettled(
          currentTargets.map(async (target) => ({
            root: target.root,
            list: await completeMention(target.root, query, 20),
          })),
        )
          .then((settled) => {
            if (requestSeqRef.current !== seq) return;
            const nextMap = new Map<string, readonly MentionCandidate__Output[]>();
            let firstError: unknown = null;
            for (const outcome of settled) {
              if (outcome.status === 'fulfilled') {
                nextMap.set(outcome.value.root, outcome.value.list);
              } else if (firstError === null) {
                firstError = outcome.reason;
              }
            }
            setRpcResultsByRoot(nextMap);
            if (nextMap.size === 0 && firstError !== null) {
              setErrorText(presentError(firstError, t('mention.loadFailed')).message);
            } else {
              setErrorText(null);
            }
            setActiveIndex(0);
          })
          .finally(() => {
            if (requestSeqRef.current === seq) {
              setLoading(false);
            }
          });
      }, 65);

      return () => {
        window.clearTimeout(timer);
      };
    }, [open, targetsSig, query, completeMention]);

    const fileCandidates = React.useMemo(
      () =>
        mergeMentionCandidatesFromTargets({
          targets: effectiveTargets,
          query,
          rpcResultsByRoot,
          directoryCache,
          activeMountAlias: mountAlias,
          limit: 20,
        }),
      [directoryCache, effectiveTargets, mountAlias, query, rpcResultsByRoot],
    );

    const mergedItems = React.useMemo<DaemonMentionItem[]>(() => {
      const items: DaemonMentionItem[] = fileCandidates.map(({ candidate, mountAlias: itemAlias }) => {
        const isDir = candidate.kind === 'dir' || candidate.kind === 'directory';
        const isImage = !isDir && IMAGE_EXT_REGEX.test(candidate.path);
        const { fileName, dirPath } = splitPathParts(candidate.path);
        const scopedPath =
          isMultiTarget && itemAlias && !candidate.path.startsWith(`${itemAlias}/`)
            ? `${itemAlias}/${candidate.path}`
            : candidate.path;
        return {
          group: 'file',
          targetKey: isDir
            ? `folder:${scopedPath}`
            : isImage
              ? `img:${scopedPath}`
              : `file:${scopedPath}`,
          label: candidate.label || fileName,
          subtitle: dirPath,
          mountAlias: isMultiTarget ? itemAlias : undefined,
          sourceMountAlias: itemAlias,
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
          label: t('mention.sessionLabel', { title: sess.title || sess.sessionId.slice(0, 12) }),
          subtitle: sess.workspaceRoot || t('mention.sessionFallbackSubtitle'),
        });
      }

      return items;
    }, [currentSessionId, fileCandidates, isMultiTarget, query, sessions, t]);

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
        onSelect(
          item.rawCandidate,
          item.sourceMountAlias ? { mountAlias: item.sourceMountAlias } : undefined,
        );
      },
      [onSelect, onSelectSession],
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
            aria-label={t('mention.ariaLabel')}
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
            {t('mention.headerTitle')}
            {!isMultiTarget ? <MountLabel alias={mountAlias} /> : null}
            <span className="truncate">
              {query ? t('mention.querySuffix', { query }) : t('mention.insertAtCaretSuffix')}
            </span>
          </span>
          {loading ? (
            <Loader2 className="size-3 shrink-0 spin-slow text-muted-foreground" strokeWidth={1.75} />
          ) : (
            <span className="shrink-0 font-mono text-[10.5px] tabular">{mergedItems.length}</span>
          )}
        </div>

        <div ref={listRef} className="max-h-60 space-y-0.5 overflow-y-auto py-0.5">
          {errorText && mergedItems.length === 0 ? (
            <div className="px-2.5 py-3 text-[12px] text-muted-foreground">{errorText}</div>
          ) : mergedItems.length === 0 && !loading ? (
            <div className="px-2.5 py-3 text-[12px] text-muted-foreground">
              {effectiveTargets.length > 0
                ? t('mention.emptyMatched')
                : t('mention.emptyNeedProject')}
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
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-mono text-[12px] font-medium text-foreground">
                        {item.label}
                      </span>
                      {item.group === 'file' && item.mountAlias ? (
                        <MountLabel alias={item.mountAlias} />
                      ) : null}
                    </div>
                    {item.subtitle ? (
                      <div className="truncate font-mono text-[10.5px] text-muted-foreground">
                        {item.subtitle}
                      </div>
                    ) : null}
                  </div>
                  <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                    {item.group === 'session'
                      ? t('mention.badgeSession')
                      : item.isDir
                        ? t('mention.badgeDir')
                        : item.isImage
                          ? t('mention.badgeImage')
                          : t('mention.badgeFile')}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border/80 px-2.5 pt-1.5 pb-0.5 text-[10.5px] text-muted-foreground">
          <span>{t('mention.footerNav')}</span>
          <span>{t('mention.footerClose')}</span>
        </div>
      </div>,
        )}
      </>
    );
  },
);

// ==============================
// 私有路径拆分与本地兜底匹配辅助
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

function normalizeMentionQuery(rawQuery: string): string {
  return rawQuery.trim().replace(/^@/, '').replace(/\\/g, '/').normalize('NFC').toLowerCase();
}

function normalizeTargetRelPath(root: string, rawPath: string): string {
  const rel = workspaceRelativePath(root, rawPath).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!rel || rel.split('/').includes('..')) return '';
  return rel;
}

function scoreLocalDirectoryEntry(
  relPath: string,
  baseName: string,
  normQuery: string,
  isDir: boolean,
): number | null {
  if (!normQuery) {
    const depth = relPath.split('/').length - 1;
    return Math.max(1, 100 - depth * 5 - (isDir ? 2 : 0));
  }
  const lowRel = relPath.normalize('NFC').toLowerCase();
  const lowBase = (baseName || splitPathParts(relPath).fileName).normalize('NFC').toLowerCase();
  const queryLen = [...normQuery].length;

  if (lowBase === normQuery || lowRel === normQuery) return 100;
  if (lowBase.startsWith(normQuery)) return 90 - ([...lowBase].length - queryLen) * 0.05;
  if (lowRel.startsWith(normQuery)) return 82 - ([...lowRel].length - queryLen) * 0.02;
  const baseIdx = lowBase.indexOf(normQuery);
  if (baseIdx >= 0) return 72 - [...lowBase.slice(0, baseIdx)].length * 0.1;
  const relIdx = lowRel.indexOf(normQuery);
  if (relIdx >= 0) return 60 - [...lowRel.slice(0, relIdx)].length * 0.05;

  const textChars = [...lowRel];
  const patternChars = [...normQuery];
  let ti = 0;
  let consecutive = 0;
  let maxConsecutive = 0;
  let firstMatch = -1;
  for (let pi = 0; pi < patternChars.length; pi += 1) {
    let found = false;
    while (ti < textChars.length) {
      if (textChars[ti] === patternChars[pi]) {
        if (firstMatch < 0) firstMatch = ti;
        consecutive += 1;
        if (consecutive > maxConsecutive) maxConsecutive = consecutive;
        ti += 1;
        found = true;
        break;
      }
      consecutive = 0;
      ti += 1;
    }
    if (!found) return null;
  }
  const rawScore =
    35 + maxConsecutive * 2.5 - firstMatch * 0.1 - (textChars.length - patternChars.length) * 0.05;
  return Math.max(5, Math.min(55, rawScore));
}
