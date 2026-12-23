/**
 * `[Renderer]` 右侧审阅待发批注悬浮坞与 Git ↔ 文件双面板跳转路由。
 *
 * @remarks
 * 统一承接 Git Diff 行级批注与 Markdown 渲染段落批注（`anchorKind === 'paragraph'`），
 * 通过工作区全局发送互斥锁防止分屏双坞重复提交，并在提交成功后仅清理本次快照的批注 ID。
 * 对应设计与规范见 `design/0009`、`design/0055`、`spec/0007` 与 `spec/0008`。
 */

import * as React from 'react';
import { MessageSquareQuote, Pencil, Send, X } from 'lucide-react';
import {
  InlineReviewCommentEditor,
  shouldEnterInlineEditOnBodyClick,
} from '@/components/ui/inline-review-comment-editor';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  resolveActiveMountForSession,
  resolveSessionMounts,
  sanitizeWorkspaceRpcRoot,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore, type RightSideFsViewMode } from '@/stores/ui.store';
import {
  buildReviewQuoteUpdate,
  collectReviewCommentMentionPaths,
  useWorkspaceStore,
  type PendingReviewComment,
} from '@/stores/workspace.store';
import { splitGitChanges } from '@/stores/workspace/helpers';

// ==============================
// 导出契约与跨面板跳转桥接
// ==============================

/** 待发审阅批注悬浮坞属性契约。 */
export interface PendingReviewProps {
  /** 当前展示的待发批注列表。 */
  comments: readonly PendingReviewComment[];
  /** 点击批注条目时的定位回调。 */
  onJump: (comment: PendingReviewComment) => void;
  /** 批注清单抽屉是否展开。 */
  open: boolean;
  /** 切换批注清单抽屉展开状态。 */
  setOpen: (open: boolean) => void;
  /** 可选调用方局部发送状态（将与全局共享互斥锁合并生效）。 */
  sending?: boolean;
  /** 可选调用方局部发送状态更新回调。 */
  setSending?: (sending: boolean) => void;
}

/** 供跨面板路由参考的 Git 变更条目摘要。 */
export interface PendingReviewJumpGitEntry {
  readonly path: string;
  readonly staged: boolean;
  readonly status?: string;
}

/** {@link jumpToPendingReviewComment} 的可选路由上下文参数。 */
export interface JumpToPendingReviewOptions {
  /** 调用方所在右侧分栏索引（单栏或未找到已开目标模块时回退使用）。 */
  readonly preferredPaneIdx?: 0 | 1;
  /** 调用方当前聚焦的工作区物理根（批注未携带 `workspaceRoot` 时回退使用）。 */
  readonly currentRoot?: string;
  /** 可选由 Git 面板传入的当前仓库变更列表；省略时从工作区状态读取目标根快照。 */
  readonly gitChanges?: readonly PendingReviewJumpGitEntry[];
  /** 可选由 Git 面板传入的本地 Diff 跳转回调（保留精确滚动高亮与多挂载切换）。 */
  readonly onGitJump?: (match: {
    readonly workspaceRoot: string;
    readonly filePath: string;
    readonly staged: boolean;
    readonly status: string;
    readonly comment: PendingReviewComment;
  }) => void;
}

/** 跨面板从文件视图跳往 Git Diff 视图时传递的精确行定位请求。 */
export interface PendingGitCommentJumpTarget {
  readonly workspaceRoot: string;
  readonly filePath: string;
  readonly staged: boolean;
  readonly comment: PendingReviewComment;
  readonly sequence: number;
  readonly createdAt: number;
}

/** 兼容并行 Wave 1B 扩展的段落锚点批注字段。 */
type ExtendedPendingReviewComment = PendingReviewComment & {
  readonly anchorKind?: 'line' | 'paragraph';
  readonly startBlock?: number;
  readonly endBlock?: number;
  readonly blockTextHash?: string;
  readonly quoteText?: string;
};

/** 兼容并行 Wave 1B 扩展的工作区审阅互斥锁与 Markdown 段落定位契约。 */
type PendingReviewWorkspaceStore = ReturnType<typeof useWorkspaceStore.getState> & {
  pendingReviewSending?: boolean;
  setPendingReviewSending?: (sending: boolean) => void;
  removePendingReviewComments?: (ids: readonly string[]) => void;
  requestRevealMarkdownBlock?: (req: {
    workspaceRoot: string;
    filePath: string;
    startBlock: number;
    endBlock: number;
    blockTextHash?: string;
    quoteText?: string;
  }) => void;
};

/** 兼容并行 Wave 1B 扩展的带未保存草稿保护的文件标签打开契约。 */
type GuardedRightPaneUiStore = ReturnType<typeof useUiStore.getState> & {
  openFileTabGuarded?: (
    paneIdx: 0 | 1,
    root: string,
    path: string,
    options?: {
      readonly pinned?: boolean;
      readonly mode?: RightSideFsViewMode;
      readonly isExternal?: boolean;
    },
  ) => Promise<boolean | void> | boolean | void;
};

const PENDING_GIT_JUMP_TTL_MS = 10_000;
const PENDING_REVIEW_SUBMIT_TIMEOUT_MS = 25_000;

let pendingGitCommentJumpSeq = 0;
let pendingGitCommentJump: PendingGitCommentJumpTarget | null = null;
const pendingGitJumpListeners = new Set<() => void>();

/** 读取当前尚未消费且未过期的跨面板 Git 批注行定位请求。 */
export function peekPendingGitCommentJump(): PendingGitCommentJumpTarget | null {
  if (!pendingGitCommentJump) return null;
  if (Date.now() - pendingGitCommentJump.createdAt > PENDING_GIT_JUMP_TTL_MS) {
    pendingGitCommentJump = null;
    return null;
  }
  return pendingGitCommentJump;
}

/** 消费指定序号的跨面板 Git 批注行定位请求，避免重复触发滚动。 */
export function consumePendingGitCommentJump(sequence: number): void {
  if (pendingGitCommentJump?.sequence === sequence) {
    pendingGitCommentJump = null;
  }
}

/** 清空尚未消费的跨面板 Git 批注行定位请求（用于用户手动切换文件时取消残留跳转）。 */
export function clearPendingGitCommentJump(): void {
  pendingGitCommentJump = null;
}

/** 订阅跨面板 Git 批注行定位请求信号，供 {@link RightGitPane} 在已挂载态即时响应。 */
export function subscribePendingGitCommentJump(listener: () => void): () => void {
  pendingGitJumpListeners.add(listener);
  return () => {
    pendingGitJumpListeners.delete(listener);
  };
}

/**
 * 统一的待发审阅批注跨面板双向跳转路由（供 `RightGitPane` 与 `FilePreviewSheet` 共用）。
 *
 * @remarks
 * - `anchorKind === 'paragraph'`：固定分流至文件面板（`fsViewMode: 'render'`），同步工作区挂载并触发
 *   `requestRevealMarkdownBlock`，严禁将无 Git 变更的文档批注伪造为 `status: 'M'`；
 * - 其余行级批注：目标文件存在对应 Git 变更条目时定位至 Git Diff 视图并高亮对应行，否则在文件面板以
 *   `source` 模式打开对应源码文件。
 */
export function jumpToPendingReviewComment(
  item: PendingReviewComment,
  options?: JumpToPendingReviewOptions,
): void | Promise<void> {
  const ext = item as ExtendedPendingReviewComment;
  const ui = useUiStore.getState();
  const ws = useWorkspaceStore.getState() as PendingReviewWorkspaceStore;

  const filePath = (ext.filePath || '').trim();
  if (!filePath) {
    ui.pushToast(
      rendererI18n.t('rightSide:git.pendingReview.locateFileFailed', {
        lng: getActiveRendererLocale(),
      }),
      'error',
    );
    return;
  }

  const preferredPaneIdx: 0 | 1 = options?.preferredPaneIdx ?? 0;
  const workspaceRoot =
    sanitizeWorkspaceRpcRoot(ext.workspaceRoot) ||
    sanitizeWorkspaceRpcRoot(options?.currentRoot) ||
    sanitizeWorkspaceRpcRoot(ws.workspaceRoot);

  // 1. Markdown 段落批注：始终跳往文件面板渲染态并触发段落定位，绝不伪造 Git 变更。
  if (ext.anchorKind === 'paragraph') {
    const targetPaneIdx = resolveTargetPaneIdx(ui, 'files', preferredPaneIdx);
    const startBlock = Math.max(1, ext.startBlock ?? 1);
    const endBlock = Math.max(startBlock, ext.endBlock ?? startBlock);
    return openFileTabWithGuard(targetPaneIdx, workspaceRoot, filePath, 'render', () => {
      syncActiveMountForWorkspaceRoot(workspaceRoot);
      const latestWs = useWorkspaceStore.getState() as PendingReviewWorkspaceStore;
      latestWs.selectFile(filePath);
      if (workspaceRoot) {
        latestWs.revealFileInTree(workspaceRoot, filePath);
        latestWs.ensureWorkspaceWatch(workspaceRoot, { force: true });
      }
      latestWs.requestRevealMarkdownBlock?.({
        workspaceRoot,
        filePath,
        startBlock,
        endBlock,
        ...(ext.blockTextHash !== undefined ? { blockTextHash: ext.blockTextHash } : {}),
        ...(ext.quoteText !== undefined ? { quoteText: ext.quoteText } : {}),
      });
    });
  }

  // 2. 行级批注：若目标文件命中 Git 变更（或尚未拉取状态但带显式 Diff 侧别/冲突标记），跳往 Git 面板。
  const rawGitStatus = workspaceRoot
    ? ws.gitStatusByRoot[workspaceRoot] ??
      (ws.gitStatusRoot === workspaceRoot || !ws.gitStatusRoot ? ws.gitStatus : null)
    : ws.gitStatus;
  const useProvidedChanges =
    Boolean(options?.gitChanges) &&
    (!ext.workspaceRoot ||
      sanitizeWorkspaceRpcRoot(ext.workspaceRoot) === sanitizeWorkspaceRpcRoot(options?.currentRoot));
  const candidateChanges: readonly PendingReviewJumpGitEntry[] = useProvidedChanges
    ? (options?.gitChanges ?? [])
    : rawGitStatus?.isGitRepo
      ? splitGitChanges(rawGitStatus.changes)
      : [];

  const exactGitMatch =
    candidateChanges.find(
      (entry) => entry.path === filePath && (ext.staged === undefined || entry.staged === ext.staged),
    ) ?? candidateChanges.find((entry) => entry.path === filePath);

  const isDeferredGitDiffComment =
    !exactGitMatch &&
    !rawGitStatus &&
    !useProvidedChanges &&
    (ext.side !== undefined || Boolean(ext.isConflict));

  if (exactGitMatch || isDeferredGitDiffComment) {
    const staged = exactGitMatch ? exactGitMatch.staged : Boolean(ext.staged);
    const status = exactGitMatch?.status ?? (ext.isConflict ? 'UU' : 'M');

    if (options?.onGitJump) {
      options.onGitJump({
        workspaceRoot,
        filePath,
        staged,
        status,
        comment: item,
      });
      return;
    }

    const targetPaneIdx = resolveTargetPaneIdx(ui, 'git', preferredPaneIdx);
    syncActiveMountForWorkspaceRoot(workspaceRoot);
    dispatchPendingGitCommentJump({
      workspaceRoot,
      filePath,
      staged,
      comment: item,
    });
    ui.openModuleInPane(targetPaneIdx, 'git');
    const shouldResetFilter =
      ws.diffFilter !== 'all' && (ws.diffFilter === 'staged') !== staged;
    useWorkspaceStore.setState({
      gitSubView: 'changes',
      ...(shouldResetFilter ? { diffFilter: 'all' as const } : {}),
      selectedDiffStaged: staged,
      selectedFilePath: filePath,
      inspectorTab: 'diff',
    });
    if (workspaceRoot) {
      if (!rawGitStatus) {
        void ws.loadWorkspaceGit(workspaceRoot, { silent: true }).catch(() => {});
      }
      void ws.loadFileDiff(workspaceRoot, filePath, staged, { priority: 'high' }).catch(() => {});
    }
    ui.selectItemForSheet(targetPaneIdx, filePath);
    return;
  }

  // 3. 无 Git 变更匹配的行级批注：回退至文件面板源码模式打开并滚至目标行。
  const targetPaneIdx = resolveTargetPaneIdx(ui, 'files', preferredPaneIdx);
  return openFileTabWithGuard(targetPaneIdx, workspaceRoot, filePath, 'source', () => {
    syncActiveMountForWorkspaceRoot(workspaceRoot);
    const latestWs = useWorkspaceStore.getState();
    latestWs.selectFile(filePath);
    if (workspaceRoot) {
      latestWs.revealFileInTree(workspaceRoot, filePath);
      latestWs.ensureWorkspaceWatch(workspaceRoot, { force: true });
    }
    if (item.startLine > 0) {
      latestWs.requestRevealSourceLine({
        workspaceRoot,
        filePath,
        line: Math.max(1, item.startLine),
      });
    }
  });
}

// ==============================
// 导出组件
// ==============================

/**
 * 底部待发审阅批注悬浮坞组件（Git 变更与文件预览共享同一队列与全局发送互斥锁）。
 */
export function PendingReview({
  comments,
  onJump,
  open,
  setOpen,
  sending,
  setSending,
}: PendingReviewProps) {
  const { t } = useAppTranslation('rightSide');
  const sessionId = useSessionStore((state) => state.activeSessionId);
  const globalSending = useWorkspaceStore(
    (state) => (state as PendingReviewWorkspaceStore).pendingReviewSending ?? false,
  );
  const [localSending, setLocalSending] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 收起抽屉或正在编辑的批注已被外部移除时自动复位编辑态，避免重开残留或锁死底部发送（BUG 0177）。
  React.useEffect(() => {
    if (!open) {
      setEditingId(null);
      return;
    }
    if (editingId !== null && !comments.some((item) => item.id === editingId)) {
      setEditingId(null);
    }
  }, [comments, editingId, open]);

  const effectiveSending = Boolean(sending) || localSending || globalSending;
  const hasActiveEdit = open && editingId !== null && comments.some((item) => item.id === editingId);

  if (!comments.length) return null;

  const submit = async (direct: boolean) => {
    const ws = useWorkspaceStore.getState() as PendingReviewWorkspaceStore;
    // BUG 0110：废除脱离节点生命周期的模块级全局布尔锁，仅使用受 workspace.store.reset() 管理的 pendingReviewSending。
    if (effectiveSending || hasActiveEdit || ws.pendingReviewSending) return;
    if (direct && !sessionId) return;

    // 在异步发送前固化本次批次及 ID，避免发送期间新增的批注被连带误删。
    const batch = [...comments];
    const batchIds = batch.map(({ id }) => id);
    if (batchIds.length === 0) return;

    const quotePayload = buildReviewQuoteUpdate(batch);
    const prompt = quotePayload.snippet ?? '';
    const mentionPaths = collectReviewCommentMentionPaths(batch);

    ws.setPendingReviewSending?.(true);
    setLocalSending(true);
    setSending?.(true);
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    try {
      if (direct) {
        if (!sessionId) return;
        const response = await Promise.race([
          useSessionStore.getState().sendCommand({
            sessionId,
            submitTurn: { prompt, mentions: mentionPaths },
          }),
          new Promise<never>((_, reject) => {
            timeoutHandle = setTimeout(() => {
              reject(new Error(t('git.pendingReview.submitTimeout')));
            }, PENDING_REVIEW_SUBMIT_TIMEOUT_MS);
          }),
        ]);
        if (response.status === 'COMMAND_ACK_STATUS_REJECTED') {
          throw new Error(response.message || t('git.pendingReview.rejected'));
        }
      } else {
        ws.enqueueComposerQuote({
          ...quotePayload,
          kind: 'review_comments',
          sourceSessionId: sessionId ?? '',
        });
      }
      const latestWs = useWorkspaceStore.getState() as PendingReviewWorkspaceStore;
      if (typeof latestWs.removePendingReviewComments === 'function') {
        latestWs.removePendingReviewComments(batchIds);
      } else {
        batchIds.forEach((id) => latestWs.removePendingReviewComment(id));
      }
      if (mountedRef.current) setOpen(false);
      useUiStore
        .getState()
        .pushToast(
          direct ? t('git.pendingReview.sentDirectToast') : t('git.pendingReview.addedToComposerToast'),
        );
    } catch (err) {
      useUiStore.getState().pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      if (timeoutHandle !== null) clearTimeout(timeoutHandle);
      (useWorkspaceStore.getState() as PendingReviewWorkspaceStore).setPendingReviewSending?.(false);
      if (mountedRef.current) setLocalSending(false);
      setSending?.(false);
    }
  };

  return (
    <aside
      data-slot="pending-review-dock"
      data-outside-collapse-exempt="true"
      aria-label={t('git.pendingReview.dockAria')}
      className="popover-glass mx-auto w-full max-w-xl rounded-xl border border-border bg-popover p-2.5 text-xs shadow-[var(--shadow-popover)] select-none"
    >
      {open && (
        <ul className="mb-2 max-h-48 space-y-1 overflow-auto border-b border-border/70 pb-2">
          {comments.map((rawItem) => {
            const item = rawItem as ExtendedPendingReviewComment;
            const locationLabel = formatPendingReviewLocation(item);
            const quoteExcerpt =
              item.anchorKind === 'paragraph'
                ? (item.quoteText ?? '').replace(/\s+/g, ' ').trim()
                : '';
            const isEditing = editingId === item.id;
            return (
              <li
                key={item.id}
                data-slot="pending-review-item"
                className="flex flex-col gap-1.5 rounded-md px-1.5 py-1 hover:bg-accent/65"
              >
                <div className="flex items-start gap-1.5">
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      className="block max-w-full text-left cursor-pointer"
                      onClick={() => onJump(item)}
                    >
                      <span
                        className="block truncate font-mono text-[length:var(--code-font-size)] text-[var(--verdor-lapis)]"
                        title={locationLabel}
                      >
                        {locationLabel}
                      </span>
                      {quoteExcerpt ? (
                        <span
                          className="block truncate text-[11px] text-muted-foreground"
                          title={quoteExcerpt}
                        >
                          「{quoteExcerpt}」
                        </span>
                      ) : null}
                    </button>
                    {!isEditing ? (
                      <p
                        data-slot="pending-review-item-comment"
                        title={t('files.reviewDraft.clickToEditTitle')}
                        onClick={() => {
                          if (shouldEnterInlineEditOnBodyClick()) {
                            setEditingId(item.id);
                          }
                        }}
                        className="mt-0.5 cursor-text select-text whitespace-pre-wrap break-words text-foreground/85"
                      >
                        {item.comment}
                      </p>
                    ) : null}
                  </div>
                  {!isEditing ? (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        data-slot="review-comment-edit-btn"
                        className="rounded p-1 text-muted-foreground tx-fast hover:bg-accent hover:text-foreground cursor-pointer"
                        aria-label={t('files.reviewDraft.editAria')}
                        title={t('files.reviewDraft.editAria')}
                        onClick={() => setEditingId(item.id)}
                      >
                        <Pencil className="size-3" strokeWidth={1.75} />
                      </button>
                      <button
                        type="button"
                        className="rounded p-1 text-muted-foreground tx-fast hover:text-destructive cursor-pointer"
                        aria-label={t('files.reviewDraft.deleteAria')}
                        title={t('git.pendingReview.removeCommentTitle')}
                        onClick={() => useWorkspaceStore.getState().removePendingReviewComment(item.id)}
                      >
                        <X className="size-3.5" />
                      </button>
                    </div>
                  ) : null}
                </div>

                {isEditing ? (
                  <InlineReviewCommentEditor
                    initialValue={item.comment}
                    compact
                    onSave={(nextText) => {
                      useWorkspaceStore.getState().updatePendingReviewComment(item.id, nextText);
                      setEditingId(null);
                    }}
                    onCancel={() => setEditingId(null)}
                    onRemove={() => {
                      useWorkspaceStore.getState().removePendingReviewComment(item.id);
                      setEditingId(null);
                    }}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          className="mr-auto inline-flex items-center gap-2 text-foreground cursor-pointer"
          onClick={() => setOpen(!open)}
        >
          <span
            aria-hidden="true"
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-[var(--verdor-lapis)]/12 text-[var(--verdor-lapis)]"
          >
            <MessageSquareQuote className="size-3.5" strokeWidth={1.75} />
          </span>
          <span className="font-medium">{t('git.pendingReview.dockTitle')}</span>
          <StatusMicroBadge tone="lapis" className="tabular">
            {t('git.pendingReview.countBadge', { count: comments.length })}
          </StatusMicroBadge>
        </button>
        <button
          type="button"
          data-slot="pending-review-send-to-composer-btn"
          disabled={effectiveSending || hasActiveEdit}
          title={hasActiveEdit ? t('git.pendingReview.finishEditHint') : undefined}
          className="h-7 rounded-md border border-border bg-secondary px-2.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
          onClick={() => void submit(false)}
        >
          {t('git.pendingReview.sendToComposer')}
        </button>
        <button
          type="button"
          data-slot="pending-review-send-direct-btn"
          disabled={!sessionId || effectiveSending || hasActiveEdit}
          title={hasActiveEdit ? t('git.pendingReview.finishEditHint') : undefined}
          className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          onClick={() => void submit(true)}
        >
          <Send className="size-3" />
          <span>{t('git.pendingReview.sendDirect')}</span>
        </button>
      </div>
    </aside>
  );
}

// ==============================
// 私有格式化与路由辅助
// ==============================

function formatPendingReviewLocation(item: ExtendedPendingReviewComment): string {
  if (item.anchorKind === 'paragraph') {
    const startBlock = Math.max(1, item.startBlock ?? 1);
    const endBlock = Math.max(startBlock, item.endBlock ?? startBlock);
    const blockLabel = endBlock > startBlock ? `§${startBlock}–§${endBlock}` : `§${startBlock}`;
    return `${item.filePath} · ${blockLabel}`;
  }
  const lineLabel =
    item.endLine > item.startLine ? `L${item.startLine}–L${item.endLine}` : `L${item.startLine}`;
  return `${item.filePath}:${lineLabel}`;
}

function resolveTargetPaneIdx(
  ui: ReturnType<typeof useUiStore.getState>,
  targetModule: 'files' | 'git',
  preferredPaneIdx: 0 | 1,
): 0 | 1 {
  if (!ui.rightSplit) return preferredPaneIdx;
  const order: readonly (0 | 1)[] = preferredPaneIdx === 0 ? [0, 1] : [1, 0];
  const activeMatch = order.find(
    (idx) => ui.panes[idx].activeTab === targetModule && !ui.panes[idx].activePluginTabId,
  );
  if (activeMatch !== undefined) return activeMatch;
  const openMatch = order.find((idx) => ui.panes[idx].openTabs.includes(targetModule));
  if (openMatch !== undefined) return openMatch;
  return preferredPaneIdx;
}

function syncActiveMountForWorkspaceRoot(targetRoot: string): void {
  const cleanRoot = sanitizeWorkspaceRpcRoot(targetRoot);
  if (!cleanRoot) return;
  const session = useSessionStore.getState().view.session;
  if (!session?.sessionId) return;
  const { projectsById, activeMountIdBySession, setActiveMountForSession } =
    useProjectStore.getState();
  const mounts = resolveSessionMounts(session, projectsById);
  const matched = mounts.find(
    (mount) =>
      sanitizeWorkspaceRpcRoot(mount.activeTargetPath || mount.originRootPath || '') === cleanRoot,
  );
  if (!matched) return;
  const activeMount = resolveActiveMountForSession(session, projectsById, activeMountIdBySession);
  if (activeMount?.mountId !== matched.mountId) {
    setActiveMountForSession(session.sessionId, matched.mountId);
  }
}

function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

function openFileTabWithGuard(
  paneIdx: 0 | 1,
  workspaceRoot: string,
  filePath: string,
  mode: 'render' | 'source',
  onCommitted: () => void,
): void | Promise<void> {
  const ui = useUiStore.getState() as GuardedRightPaneUiStore;
  if (typeof ui.openFileTabGuarded === 'function') {
    const result = ui.openFileTabGuarded(paneIdx, workspaceRoot, filePath, { mode });
    if (isPromiseLike<boolean | void>(result)) {
      return Promise.resolve(result).then((allowed) => {
        if (allowed === false) return;
        onCommitted();
      });
    }
    if (result === false) return;
    onCommitted();
    return;
  }
  ui.openFileTabInPane(paneIdx, workspaceRoot, filePath, { mode });
  onCommitted();
}

function dispatchPendingGitCommentJump(
  target: Omit<PendingGitCommentJumpTarget, 'sequence' | 'createdAt'>,
): void {
  pendingGitCommentJumpSeq += 1;
  pendingGitCommentJump = {
    ...target,
    sequence: pendingGitCommentJumpSeq,
    createdAt: Date.now(),
  };
  for (const listener of pendingGitJumpListeners) {
    listener();
  }
}
