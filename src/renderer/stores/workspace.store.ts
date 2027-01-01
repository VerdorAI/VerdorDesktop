/**
 * `[Renderer]` 工作区 Git 变更、Worktree、Skills/Slash 补全缓存与跨侧栏文件引用状态模块（`design/0009`、`design/0010`、`design/0085`、`incidents/0017`）。
 *
 * @remarks
 * 本模块按 `byNode[nodeId]` 独立分桶维护工作区版本控制与文件预览元信息，并对所有内存缓存施加有界 LRU
 * （`filePreviewCache` 40 / `directoryCache` 256 / `mentionsCache` 48 / `gitStatusByRoot` 16 / 干净 `fileDrafts` 12，
 * 淘汰时保护当前可见预览与脏草稿并释放 Blob ObjectURL，`incidents/0017`），同时通过 {@link useUiStore}
 * 协调从左侧聊天时间线/文件预览一键打开右侧栏 Git Diff 或文件浏览器 Sheet。
 */

import { DiffContentsQueue } from './diffContentsQueue';
import { create } from 'zustand';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { hasUnsentUserEntries } from '@shared/types/artifact';
import {
  extractFileLineRangeFromPath,
  hasArtifactsV1Capability,
  normalizeGetFileDiffContentsResponse,
  normalizeGetFileDiffResponse,
  normalizeGetGitCommitDetailResponse,
  normalizeListGitCommitsResponse,
  normalizeSkillList,
  type CallbackFrame__Output,
  type CommentThreadDto,
  type CommitWorkspaceChangesResponse__Output,
  type CreateWorktreeInput,
  type DirectoryEntry__Output,
  type DiscardWorkspaceFilesResponse__Output,
  type GetFileDiffContentsInput,
  type GetFileDiffContentsResponse__Output,
  type GetFileDiffResponse__Output,
  type GetGitCommitDetailResponse__Output,
  type GitCommitSummary__Output,
  type GitRefDecoration__Output,
  type ListSkillsInput,
  type RemoveWorktreeInput,
  type StageWorkspaceFilesResponse__Output,
  type GetGitStatusResponse__Output,
  type MentionCandidate__Output,
  type SkillInfo__Output,
  type SlashCommandInfo__Output,
  type WorktreeInfo__Output,
} from '@shared/types/index';
import {
  registerDraftPayloadHydrator,
  registerUnifiedCommentsModeProbe,
  sessionDraftKey,
  updateDraftSessionPayload,
  welcomeDraftKey,
} from '@/features/composer/composerDraft';
import {
  appendCommitsToGraphLayout,
  createInitialGraphCursor,
  type CommitGraphRowLayout,
  type GraphCursorState,
} from '@/features/right-side/git/commitGraphLayout';
import { buildWorkspaceFileTargetId } from '@/features/right-side/artifacts/viewer-types';
import { releaseConversationEntranceImmediately } from '@/app/layout/conversationEntranceGate';
import { getVerdorClient } from '@/platform/runtime';
import { resolveNodeHomeDir, useConnectionStore } from './connection.store';
import { isRightBaseInlineDetail, setFileTabLeaveGuard, useUiStore, type RightSideFsViewMode } from './ui.store';
import { useSessionStore } from './session.store';
import { buildSessionEditMap } from '@/features/right-side/rightPaneUtils';
import {
  DEFAULT_MAX_CONCURRENT_DIFF_LOADS,
  DiffLoadCancelledError,
  DiffLoadScheduler,
  FILE_DIFF_CACHE_MAX_ENTRIES,
  putWithLruLimit,
  type DiffLoadPriority,
} from './workspace/diffScheduler';
import {
  applyWorkspaceDiffCallbackToGitStatus,
  diffGitStatusSlots,
  isSameFileDiffData,
} from './workspace/diffSync';
import {
  createPreviewUrl, EXTERNAL_WORKSPACE_ROOT, externalFileCacheKey, FILE_PAGE_BYTES, FILE_PREVIEW_IDLE_TTL_MS,
  FILE_PREVIEW_LIMIT, fileDiffKey, formatPendingReviewForComposer, isArtifactReviewComment, joinWorkspacePathNormalized,
  isNotFoundError, isUnimplemented, mentionDirectoryEntries, normalizeReviewPath, parentDirectory, sanitizeWorkspaceRpcRoot, splitGitChanges,
  workspaceCacheKey, workspaceRelativePath,
} from './workspace/helpers';
import {
  formatOutsideWorkspaceMessage,
  getProjectPathContextSnapshot,
  isValidWorkspaceRelativePath,
  resolveWorkspacePathTarget,
  switchSessionActiveMount,
  tryNormalizeWorkspaceRelativePath,
  type WorkspacePathResolution,
} from './workspace/pathResolver';

export {
  DiffLoadCancelledError,
  FILE_DIFF_CACHE_MAX_ENTRIES,
  DEFAULT_MAX_CONCURRENT_DIFF_LOADS,
  type DiffLoadPriority,
} from './workspace/diffScheduler';

export {
  EXTERNAL_WORKSPACE_ROOT,
  FILE_PREVIEW_IDLE_TTL_MS,
  FILE_PREVIEW_LIMIT,
  externalFileCacheKey,
  fileDiffKey,
  formatPendingReviewForComposer,
  isNotFoundError,
  joinWorkspacePathNormalized,
  normalizeReviewPath,
  tryNormalizeWorkspaceRelativePath,
  workspaceCacheKey,
  workspaceRelativePath,
};

/**
 * {@link WorkspaceStoreState.openRightSideForFile} 的可选路径解析上下文参数。
 */
export interface OpenRightSideFileOptions {
  /** 相对链接所在当前文档目录（相对于 `workspaceRoot` 或其子绝对路径）。 */
  readonly baseDir?: string;
  /** 可选显式工作区根目录覆盖（如 Markdown 阅读器当前打开的挂载根）。 */
  readonly workspaceRoot?: string;
  /** 显式指定目标是否为文件夹（省略时按路径词法形态或目录缓存自动判断）。 */
  readonly isDir?: boolean;
  /** 可选指定打开文件时的初始视图模式（如 `'render'` 或 `'source'`）。 */
  readonly mode?: RightSideFsViewMode;
  /** 可选目标起始行号（1 基正整数）；传入时打开文件后自动滚动定位至该源码行。 */
  readonly startLine?: number;
}

/**
 * 从对话审阅卡片点击位置徽章打开文件并定位段落/源码行的锚点参数（BUG 0176）。
 */
export interface OpenReviewAnchorTarget {
  readonly filePath: string;
  readonly anchorKind: 'paragraph' | 'line';
  readonly startBlock?: number;
  readonly endBlock?: number;
  readonly startLine?: number;
  readonly endLine?: number;
  readonly quoteText?: string;
}

/**
 * 右侧文件系统目录树定位请求描述符（用于从对话链接或搜索结果跳转展开并滚动定位条目）。
 */
export interface RevealFileTreeRequest {
  /** 归属物理工作区根路径。 */
  readonly root: string;
  /** 相对工作区根的目标文件或文件夹路径。 */
  readonly path: string;
  /** 单调递增请求序号，保证重复点击同一文件夹时仍可重新触发滚动定位。 */
  readonly nonce: number;
  /** 触发定位前原本处于折叠状态的祖先相对目录（按由浅入深排列），供目录树逐级滑动展开寻路。 */
  readonly collapsedAncestors?: readonly string[];
}

// ==============================
// 导出类型与引用模型
// ==============================

/**
 * 全屏工作区检查器支持的子页签标识。
 */
export type InspectorTab = 'diff' | 'worktrees' | 'checkpoints';

/** Git 右侧模块的三合一子视图标识（`design/0009`、`design/0070`）。 */
export type GitSubView = 'changes' | 'history' | 'checkpoints';

/** 提交详情与提交内文件 Diff 内存 LRU 缓存上限条数。 */
export const GIT_COMMIT_CACHE_MAX_ENTRIES = 64;

/** 按物理仓库根 `root` 分桶隔离的 Git 只读提交历史与筛选状态（`design/0070`）。 */
export interface GitHistoryBucket {
  readonly commits: readonly GitCommitSummary__Output[];
  readonly layouts: readonly CommitGraphRowLayout[];
  readonly cursor: GraphCursorState;
  readonly availableRefs: readonly GitRefDecoration__Output[];
  readonly refFilter: string;
  readonly searchQuery: string;
  readonly sortOrder: 'topo' | 'date';
  readonly headCommit: string;
  readonly latestHeadHint: string | null;
  readonly isGitRepo: boolean;
  readonly isShallow: boolean;
  readonly hasMore: boolean;
  readonly nextSkip: number;
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly error: string | null;
  readonly unimplemented: boolean;
}

/** 当前选中的提交详情引用（强绑定物理仓库根，防多仓切换错查）。 */
export interface SelectedGitCommitRef {
  readonly root: string;
  readonly hash: string;
}

/** 构造提交详情 LRU 缓存键（绑定规范根、提交哈希与父提交索引）。 */
export function commitDetailKey(root: string, hash: string, parentIndex = 0): string {
  const safeRoot = sanitizeWorkspaceRpcRoot(root) || root;
  const pIdx = Math.max(0, Math.trunc(parentIndex));
  return `${safeRoot}::commit::${hash}::p${pIdx}`;
}

/** 构造提交内单文件 Diff LRU 缓存键（绑定规范根、提交哈希、父提交索引及新旧路径）。 */
export function commitFileDiffKey(
  root: string,
  hash: string,
  path: string,
  oldPath = '',
  parentIndex = 0,
): string {
  const safeRoot = sanitizeWorkspaceRpcRoot(root) || root;
  const pIdx = Math.max(0, Math.trunc(parentIndex));
  return `${safeRoot}::commit-diff::${hash}::p${pIdx}::${oldPath}::${path}`;
}

function createEmptyGitHistoryBucket(): GitHistoryBucket {
  return {
    commits: [],
    layouts: [],
    cursor: createInitialGraphCursor(),
    availableRefs: [],
    refFilter: '',
    searchQuery: '',
    sortOrder: 'topo',
    headCommit: '',
    latestHeadHint: null,
    isGitRepo: true,
    isShallow: false,
    hasMore: false,
    nextSkip: 0,
    loading: false,
    loadingMore: false,
    error: null,
    unimplemented: false,
  };
}

/** Git 变更列表筛选模式。 */
export type GitDiffFilter = 'all' | 'staged' | 'unstaged';

/** Git Diff 视图展示模式（`auto` 在宽 Sheet 下自动切 `split`）。 */
export type GitDiffViewMode = 'auto' | 'unified' | 'split';

/** 单文件 Diff 数据缓存模型（兼容 Daemon RPC 与会话补丁降级）。 */
export interface FileDiffData {
  readonly filePath: string;
  readonly oldPath?: string;
  readonly staged: boolean;
  readonly unifiedDiff: string;
  readonly additions: number;
  readonly deletions: number;
  readonly hunkCount: number;
  readonly isBinary: boolean;
  readonly truncated: boolean;
  readonly source: 'daemon_rpc' | 'session_fallback';
}

/** Git 连续多文件审阅流及 Markdown 段落审阅共用的 Pending Review 批注模型（`design/0009`、`design/0055`、`BUG 0174`）。 */
export interface PendingReviewComment {
  readonly id: string;
  /** 归属会话 ID（空串表示欢迎态；同项目不同会话严格隔离，BUG 0174）。 */
  readonly sessionId?: string;
  readonly filePath: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly side?: 'additions' | 'deletions';
  readonly comment: string;
  readonly isConflict?: boolean;
  readonly workspaceRoot?: string;
  readonly staged?: boolean;
  /** 批注锚点类别：`'line'`（默认，源码/Diff 行级）或 `'paragraph'`（Markdown 顶级块段落级）。 */
  readonly anchorKind?: 'line' | 'paragraph';
  /** 段落级批注的起始顶级内容块编号（1 基）。 */
  readonly startBlock?: number;
  /** 段落级批注的结束顶级内容块编号（1 基）。 */
  readonly endBlock?: number;
  /** 段落正文规范化摘要哈希，用于在文档编辑期间追踪锚点有效性。 */
  readonly blockTextHash?: string;
  /** 划选或段落摘录原文，格式化发送至对话输入框时附带上下文。 */
  readonly quoteText?: string;
  /** 统一评论持久化线程 ID（仅当服务端宣告 `artifacts.v1` 时自动桥接填充）。 */
  readonly threadId?: string;
  /** 统一评论首条未发消息 ID（用于撤回未发草稿时调用 `DeleteUnsentComment`）。 */
  readonly commentId?: string;
  /** 统一评论目标类别（工作区文件为 `'WORKSPACE_FILE'`，产物为 `'ARTIFACT'`）。 */
  readonly targetKind?: 'ARTIFACT' | 'WORKSPACE_FILE';
  /** 统一评论规范目标 ID（如 `repo:<repoId>:<posix_rel>`、`ws:<hash>:<posix_rel>` 或产物 ID）。 */
  readonly targetId?: string;
  /** 归属产物本体时的产物 ID 与版本号（供统一发送格式附带 `[artifact_id: ... vN]`）。 */
  readonly artifactId?: string;
  readonly artifactVersion?: number;
}

/** 全文本内存草稿保存状态机枚举（`design/0055`、`design/0059`）。 */
export type FileDraftSaveState = 'saved' | 'dirty' | 'saving' | 'conflict' | 'deleted' | 'error';

/** Markdown 内存草稿保存状态机枚举（{@link FileDraftSaveState} 兼容别名）。 */
export type MarkdownDraftSaveState = FileDraftSaveState;

/** 工作区单个可写文本文件的共享内存草稿与单飞写盘状态条目（`design/0055`、`design/0059`）。 */
export interface FileDraftEntry {
  readonly key: string;
  readonly workspaceRoot: string;
  readonly filePath: string;
  readonly baseSha256: string;
  readonly savedContent: string;
  readonly draftContent: string;
  readonly draftRevision: number;
  readonly savingRevision: number | null;
  readonly inFlight: boolean;
  readonly requestGen: number;
  readonly lastWrittenSha256: string;
  readonly saveState: FileDraftSaveState;
  readonly latestRemoteContent?: string;
  readonly latestRemoteSha256?: string;
  readonly errorMessage?: string;
  readonly loadedFromStart: boolean;
  readonly isComplete: boolean;
}

/** Markdown 内存草稿状态条目兼容别名（指向 {@link FileDraftEntry}）。 */
export type MarkdownDraftEntry = FileDraftEntry;

/** `saveFileDraft` / `saveMarkdownDraft` 单飞保存动作的标准化返回结果。 */
export interface SaveFileDraftResult {
  readonly ok: boolean;
  readonly conflict?: boolean;
  readonly deleted?: boolean;
  readonly unimplemented?: boolean;
  readonly error?: string;
  readonly sha256?: string;
}

/** `saveMarkdownDraft` 标准化返回结果兼容别名（指向 {@link SaveFileDraftResult}）。 */
export type SaveMarkdownDraftResult = SaveFileDraftResult;

/** 从 Git 审阅坞或跨面板点击行级批注跳转至源码编辑器指定行的定位请求描述符（`design/0059`）。 */
export interface RevealSourceLineRequest {
  readonly workspaceRoot: string;
  readonly filePath: string;
  readonly line: number;
  readonly nonce: number;
}

/** 关闭未保存的手动保存文件标签时的确认弹窗选项枚举。 */
export type UnsavedFileClosePromptChoice = 'save' | 'discard' | 'cancel';
/** 关闭未保存的手动保存文件标签时由 UI 层注入的异步确认弹窗处理器函数签名。 */
export type UnsavedFileClosePromptHandler = (
  root: string,
  path: string,
) => Promise<UnsavedFileClosePromptChoice>;

let unsavedFileClosePromptHandler: UnsavedFileClosePromptHandler | null = null;

/** 注册或注销关闭脏文件标签时的确认弹窗处理器（由 `RightSideCardHeader` 挂载）。 */
export function setUnsavedFileClosePromptHandler(
  handler: UnsavedFileClosePromptHandler | null,
): void {
  unsavedFileClosePromptHandler = handler;
}

/** 从 Git 审阅坞或跨面板点击段落批注跳转至 Markdown 渲染区指定段落的定位请求描述符。 */
export interface RevealMarkdownBlockRequest {
  readonly workspaceRoot: string;
  readonly filePath: string;
  readonly startBlock: number;
  readonly endBlock: number;
  readonly blockTextHash?: string;
  readonly quoteText?: string;
  readonly nonce: number;
}

/** 文件系统预览只读内容缓存条目（`design/0010`，LRU 上限 40 份）。 */
export interface CachedFilePreview {
  readonly path: string;
  readonly resolvedPath?: string;
  readonly textContent: string;
  readonly binaryObjectUrl?: string;
  readonly totalBytes: number;
  readonly truncated: boolean;
  readonly isBinary: boolean;
  readonly detectedMime: string;
  readonly sha256: string;
  readonly fetchedUnixMs: number;
  readonly nextOffsetBytes?: number;
  readonly requestedImage?: boolean;
  /** 是否从字节偏移 `0` 起连续读取（用于判定 >256 KiB 文件是否已完整载入可安全写盘）。 */
  readonly loadedFromStart?: boolean;
}

/**
 * 从右侧代码/终端/浏览器报错视图回注到左侧对话输入框的代码或日志摘录引用片段。
 *
 * @remarks
 * 整文件引用已统一改为直接插入编辑器光标后的行内原子芯片（`composerFileRef.ts`），
 * 不再挂载到输入框顶部托盘（`BUG 0174` 纠偏）。
 */
export interface CodeComposerQuote {
  /** 引用条目的本地唯一标识。 */
  readonly id: string;
  /** 被引用文件、终端或页面路径标识。 */
  readonly filePath: string;
  /** 可选起始行号（1 基）。 */
  readonly startLine?: number;
  /** 可选结束行号（1 基）。 */
  readonly endLine?: number;
  /** 可选截取的代码或日志片段预览文本。 */
  readonly snippet?: string;
  /** 在输入区展示的紧凑标签文案（如 `index.ts:L10-25`）。 */
  readonly label: string;
  /** 引用类别：仅承接带摘录正文的代码选区、终端日志与浏览器报错片段。 */
  readonly kind: 'code';
  /** 归属会话 ID（空串表示欢迎态，切会话严格隔离不串发，BUG 0174）。 */
  readonly sourceSessionId?: string;
  /** 历史审阅引用兼容字段（新版已迁至 `ReviewCommentsComposerQuote`）。 */
  readonly reviewIds?: readonly string[];
  /** 历史审阅引用兼容字段（新版已迁至 `ReviewCommentsComposerQuote`）。 */
  readonly reviewItems?: readonly PendingReviewComment[];
}

/**
 * 由审阅悬浮坞转入对话输入舱的专用结构化审阅意见引用（BUG 0176）：
 * 与普通 `kind: 'code'` 代码摘录解耦，发送时不再被强制包入无语言围栏代码块。
 */
export interface ReviewCommentsComposerQuote {
  readonly id: string;
  readonly kind: 'review_comments';
  readonly filePath: string;
  readonly label: string;
  readonly snippet: string;
  readonly sourceSessionId?: string;
  readonly reviewIds: readonly string[];
  readonly reviewItems: readonly PendingReviewComment[];
}

/**
 * 从右侧内置浏览器可视化圈选标注回注到左侧输入舱的元素上下文引用（`design/0061`）。
 */
export interface BrowserAnnotationQuote {
  /** 引用条目的本地唯一标识。 */
  readonly id: string;
  /** 引用类别标识。 */
  readonly kind: 'browser_annotation';
  /** 单次圈选标注唯一 ID（用于幂等去重）。 */
  readonly annotationId: string;
  /** 所属会话 ID（切会话后不串发）。 */
  readonly sourceSessionId?: string;
  /** 在输入区展示的紧凑标签文案。 */
  readonly label: string;
  /** 目标页面 URL。 */
  readonly url: string;
  /** 目标页面标题。 */
  readonly title: string;
  /** CSS 选择器。 */
  readonly selector: string;
  /** 可选无障碍角色与名称。 */
  readonly role?: string;
  readonly accessibleName?: string;
  /** 可选文本预览与精简外层 HTML。 */
  readonly textPreview?: string;
  readonly outerHtmlPreview?: string;
  /** 可选关键计算样式。 */
  readonly computedStyles?: Readonly<Record<string, string>>;
  /** 可选用户批注说明。 */
  readonly note: string;
  /** 可选元素局部裁切图 Data URL（发送时若模型支持图像则转入多模态附件，绝不内联进提示词正文）。 */
  readonly elementSnapshotDataUrl?: string;
  /** 兼容展示字段（存储页面 URL，绝不写入工作区 mentions）。 */
  readonly filePath: string;
}

/**
 * 协议级扩展 `@` 引用（`context.mention@v1`）的独立可见预览引用载荷（按会话隔离，解析与发送字段分离）。
 */
export interface PluginMentionQuote {
  readonly id: string;
  readonly kind: 'plugin_mention';
  readonly pluginId: string;
  readonly pluginDisplayName: string;
  readonly mentionId: string;
  readonly insertToken: string;
  readonly sourceSessionId: string;
  readonly label: string;
  readonly title: string;
  readonly previewMarkdown: string;
  readonly resolvedContext: string;
  readonly status: 'resolving' | 'ready' | 'failed';
  readonly errorMessage?: string;
  readonly filePath: string;
  /** 可选语义状态图标键名（如 `git-pull-request` / `git-merge` / `circle-dot`）。 */
  readonly icon?: string;
  /** 可选直开右侧插件详情 Sheet 的视图 ID（如 `pr-owner/repo#251`）。 */
  readonly openViewId?: string;
}

/**
 * 左侧输入舱统一支持的可区分引用片段联合类型。
 */
export type ComposerQuote =
  | CodeComposerQuote
  | ReviewCommentsComposerQuote
  | BrowserAnnotationQuote
  | PluginMentionQuote;

/** 入队引用片段载荷（自动分配 `id`）。 */
export type EnqueueComposerQuoteInput =
  | Omit<CodeComposerQuote, 'id'>
  | Omit<ReviewCommentsComposerQuote, 'id'>
  | Omit<BrowserAnnotationQuote, 'id'>
  | Omit<PluginMentionQuote, 'id'>;

/** 历史落盘的 `kind: 'code'` 审阅批注兼容子类型（至少携带 `reviewIds` 或 `reviewItems`）。 */
export type LegacyReviewCodeComposerQuote = CodeComposerQuote &
  (
    | { readonly reviewIds: readonly string[] }
    | { readonly reviewItems: readonly PendingReviewComment[] }
  );

/**
 * 判断给定输入舱引用是否为审阅意见批注引用（同时兼容新版 `review_comments` 与历史落盘的 `code + reviewItems/reviewIds`）。
 */
export function isReviewCommentsQuote(
  quote: ComposerQuote,
): quote is ReviewCommentsComposerQuote | LegacyReviewCodeComposerQuote {
  return (
    quote.kind === 'review_comments' ||
    (quote.kind === 'code' && Boolean(quote.reviewIds?.length || quote.reviewItems?.length))
  );
}

/**
 * 返回当前活跃会话 ID（空串表示欢迎态 / 新建对话），用于为新建引用与审阅批注绑定归属作用域（BUG 0174）。
 */
export function resolveActiveWorkspaceSessionId(): string {
  return (useSessionStore.getState().activeSessionId ?? '').trim();
}

/**
 * 按会话 ID 严格过滤输入框上方待发引用芯片（空串仅匹配欢迎态，彻底消除跨会话与欢迎态通配泄漏，BUG 0174）。
 */
export function filterComposerQuotesForSession(
  quotes: readonly ComposerQuote[],
  sessionId: string | null | undefined,
): ComposerQuote[] {
  const target = (sessionId ?? '').trim();
  return quotes.filter((q) => (q.sourceSessionId ?? '').trim() === target);
}

/**
 * 按会话 ID 严格过滤右侧待发送审阅批注（同项目跨会话完全隔离，BUG 0174）。
 */
export function filterPendingReviewsForSession(
  comments: readonly PendingReviewComment[],
  sessionId: string | null | undefined,
): PendingReviewComment[] {
  const target = (sessionId ?? '').trim();
  return comments.filter((item) => (item.sessionId ?? '').trim() === target);
}

/**
 * 将单条审阅批注的文件路径规范为无混合斜杠的干净 POSIX 路径（BUG 0176）：
 * - 单仓场景优先输出工作区相对 POSIX 路径，绝不逐条重复本机物理根路径；
 * - 多挂载场景输出 `<mountAlias>/<relativePath>` 消除跨仓歧义；
 * - 外部路径规范为统一 `/` 分隔符。
 */
export function resolveReviewCommentPromptPath(item: PendingReviewComment): string {
  const normFile = normalizeReviewPath(item.filePath);
  if (!normFile) return '';
  if (isArtifactReviewComment(item)) {
    return normFile;
  }
  const normRoot = normalizeReviewPath(item.workspaceRoot ?? '');
  const isAbsFile = normFile.startsWith('/') || /^[A-Za-z]:\//.test(normFile);
  const fullCandidate =
    normRoot && !isAbsFile ? joinWorkspacePathNormalized(normRoot, normFile) : normFile;

  const session = useSessionStore.getState().view.session;
  const ctx = getProjectPathContextSnapshot(session, normRoot);
  if (ctx.mounts.length > 0 || ctx.focusWorkspaceRoot) {
    const resolved = resolveWorkspacePathTarget({
      rawPath: fullCandidate,
      workspaceRoot: normRoot || ctx.focusWorkspaceRoot,
      mounts: ctx.mounts,
      activeMount: ctx.activeMount,
      projectionDirs: ctx.projectionDirs,
      registeredRepos: ctx.registeredRepos,
    });
    if (resolved.kind === 'resolved' && resolved.relativePath) {
      return ctx.mounts.length > 1 && resolved.mountAlias
        ? `${resolved.mountAlias}/${resolved.relativePath}`
        : resolved.relativePath;
    }
  }

  if (normRoot && isAbsFile) {
    const rootWithSlash = normRoot.endsWith('/') ? normRoot : `${normRoot}/`;
    const matchesPrefix = /^[A-Za-z]:\//.test(rootWithSlash)
      ? normFile.toLowerCase().startsWith(rootWithSlash.toLowerCase())
      : normFile.startsWith(rootWithSlash);
    if (matchesPrefix) {
      return normFile.slice(rootWithSlash.length);
    }
  }
  return normFile;
}

/**
 * 收集审阅批次内全部涉审工作区文件的去重规范路径，用于填充 `mentions` 字段（BUG 0176 / `design/0071`）。
 *
 * @remarks
 * 严格跳过产物评论条目（`targetKind === 'ARTIFACT'` / 携带 `artifactId` / `art_<ULID>` 标识），
 * 防止将非工作区产物 ID 误注入 `mentions[]`。
 */
export function collectReviewCommentMentionPaths(
  items: readonly PendingReviewComment[],
): string[] {
  const out = new Set<string>();
  for (const item of items) {
    if (isArtifactReviewComment(item)) continue;
    const p = resolveReviewCommentPromptPath(item);
    if (p && !/^https?:\/\//i.test(p) && !/^(?:[A-Za-z0-9._-]+:)?art_[0-9A-HJKMNP-TV-Z]{6,}$/i.test(p)) {
      out.add(p);
    }
  }
  return Array.from(out);
}

/**
 * 根据更新后的结构化审阅批注列表重算审阅意见芯片的展示标签与发送正文（BUG 0176 / 0177）。
 */
export function buildReviewQuoteUpdate(
  items: readonly PendingReviewComment[],
): Pick<ReviewCommentsComposerQuote, 'label' | 'snippet' | 'reviewIds' | 'reviewItems' | 'filePath'> {
  const normalizedItems = items.map((item) => ({
    ...item,
    filePath: resolveReviewCommentPromptPath(item),
  }));
  const prompt = formatPendingReviewForComposer(normalizedItems);
  return {
    filePath: normalizedItems[0]?.filePath ?? '',
    label: `审阅意见 · ${items.length} 条`,
    snippet: prompt,
    reviewIds: items.map((item) => item.id),
    reviewItems: items,
  };
}

function resolveWorkspaceNodeId(explicit?: string | null): string {
  const clean = (explicit ?? '').trim();
  if (clean) return clean;
  const conn = useConnectionStore.getState();
  return conn.focusedNodeId || conn.activeNodeId || conn.connection.endpointAddress || 'default';
}

function getScopedWorkspaceClient(nodeId?: string | null): VerdorClient {
  const client = getVerdorClient();
  const clean = (nodeId ?? '').trim();
  if (clean && clean !== 'default' && typeof client.forNode === 'function') {
    return client.forNode(clean) as VerdorClient;
  }
  return client;
}

function resolveWorkspaceDraftKeyForSession(sessionId: string, nodeId?: string | null): string {
  const nodeKey = resolveWorkspaceNodeId(nodeId);
  const normalized = sessionId.trim();
  return normalized ? sessionDraftKey(nodeKey, normalized) : welcomeDraftKey(nodeKey);
}

/**
 * 判断当前已连接节点是否启用 `ArtifactService` 统一评论双态桥接（`artifacts.v1`）。
 *
 * @remarks
 * 连接旧版 Daemon 或离线时恒返回 `false`，平滑回退原有内存 `pendingReviewComments` 队列。
 */
export function isUnifiedCommentsModeEnabled(nodeKey?: string): boolean {
  const connState = useConnectionStore.getState();
  const targetNode = (nodeKey ?? '').trim() || connState.focusedNodeId || connState.activeNodeId;
  if (targetNode && connState.devicesById[targetNode]) {
    const dev = connState.devicesById[targetNode];
    if (dev.status !== 'connected') return false;
    if (!hasArtifactsV1Capability(dev.handshake?.capabilities)) return false;
    return Boolean(getScopedWorkspaceClient(targetNode).artifact);
  }
  const conn = connState.connection;
  if (conn.status !== 'connected') return false;
  if (!hasArtifactsV1Capability(conn.handshake?.capabilities)) return false;
  return Boolean(getScopedWorkspaceClient(targetNode).artifact);
}

function resolveWorkspaceCommentTargetMeta(item: {
  readonly filePath: string;
  readonly workspaceRoot?: string;
}): {
  readonly targetId: string;
  readonly mountId: string;
  readonly relativePath: string;
} {
  const normFile = normalizeReviewPath(item.filePath);
  const normRoot = normalizeReviewPath(item.workspaceRoot ?? '');
  const isAbsFile = normFile.startsWith('/') || /^[A-Za-z]:\//.test(normFile);
  const fullCandidate =
    normRoot && !isAbsFile ? joinWorkspacePathNormalized(normRoot, normFile) : normFile;

  const session = useSessionStore.getState().view.session;
  const ctx = getProjectPathContextSnapshot(session, normRoot);
  let mountId = '';
  let repoId = '';
  let relativePath = normFile;
  let effectiveRoot = normRoot || ctx.focusWorkspaceRoot || '';

  if (ctx.mounts.length > 0 || ctx.focusWorkspaceRoot) {
    const resolved = resolveWorkspacePathTarget({
      rawPath: fullCandidate,
      workspaceRoot: effectiveRoot,
      mounts: ctx.mounts,
      activeMount: ctx.activeMount,
      projectionDirs: ctx.projectionDirs,
      registeredRepos: ctx.registeredRepos,
    });
    if (resolved.kind === 'resolved' && resolved.relativePath) {
      relativePath = resolved.relativePath;
      effectiveRoot = resolved.workspaceRoot || effectiveRoot;
      mountId = resolved.mountId ?? '';
      if (mountId) {
        const matchedMount = ctx.mounts.find((m) => m.mountId === mountId);
        if (matchedMount?.repoId) {
          repoId = matchedMount.repoId;
        }
      }
      if (!repoId && effectiveRoot) {
        const normEff = normalizeReviewPath(effectiveRoot);
        const matchedRepo = ctx.registeredRepos.find(
          (r) => normalizeReviewPath(r.originRootPath || '') === normEff,
        );
        if (matchedRepo?.repoId) {
          repoId = matchedRepo.repoId;
        }
      }
    }
  }

  return {
    targetId: buildWorkspaceFileTargetId({
      repoId,
      workspaceRoot: effectiveRoot,
      relativePath,
    }),
    mountId,
    relativePath,
  };
}

function projectThreadToPendingReviewComment(
  thread: CommentThreadDto,
  sessionId: string,
): PendingReviewComment | null {
  if (!hasUnsentUserEntries(thread)) return null;
  const isAlreadySent = thread.sentUnixMs > 0 || thread.sentSessionId.trim().length > 0;
  const unsentUserEntries = thread.entries.filter(
    (e) => e.authorKind === 'USER' && e.sentUnixMs <= 0,
  );
  const scopedUnsent =
    isAlreadySent && sessionId
      ? unsentUserEntries.filter(
          (e) => (e.authorSessionId || thread.creatorSessionId || '').trim() === sessionId,
        )
      : unsentUserEntries;
  const targetEntries =
    scopedUnsent.length > 0
      ? scopedUnsent
      : !isAlreadySent
        ? (() => {
            const first = thread.entries.find((e) => e.authorKind === 'USER') ?? thread.entries[0];
            return first ? [first] : [];
          })()
        : [];
  if (targetEntries.length === 0) return null;
  const combinedBody = targetEntries
    .map((e) => e.body.trim())
    .filter(Boolean)
    .join('\n');
  if (!combinedBody) return null;
  const firstUserEntry = targetEntries[0]!;
  const anchor = thread.anchor;
  const session = useSessionStore.getState().view.session;
  const ctx = getProjectPathContextSnapshot(session);
  let workspaceRoot = ctx.focusWorkspaceRoot || '';
  if (anchor.mountId) {
    const matched = ctx.mounts.find((m) => m.mountId === anchor.mountId);
    if (matched?.activeTargetPath || matched?.originRootPath) {
      workspaceRoot = matched.activeTargetPath || matched.originRootPath || workspaceRoot;
    }
  }
  const filePath = anchor.relativePath || anchor.path || thread.targetId;
  return {
    id: `thr-${thread.threadId}`,
    sessionId,
    filePath,
    startLine: anchor.startLine || 1,
    endLine: anchor.endLine || anchor.startLine || 1,
    comment: combinedBody,
    workspaceRoot: workspaceRoot || undefined,
    anchorKind: anchor.anchorKind === 'line' ? 'line' : 'paragraph',
    startBlock: anchor.startBlock || anchor.blockIndex || undefined,
    endBlock: anchor.endBlock || anchor.startBlock || anchor.blockIndex || undefined,
    blockTextHash: anchor.blockTextHash || undefined,
    quoteText: anchor.quoteText || undefined,
    threadId: thread.threadId,
    commentId: firstUserEntry.commentId,
    targetKind: thread.targetKind,
    targetId: thread.targetId,
    ...(anchor.artifactId ? { artifactId: anchor.artifactId } : {}),
    ...(anchor.version > 0 ? { artifactVersion: anchor.version } : {}),
  };
}

/** 追踪正在执行「删旧重建」同步的持久化未发草稿 ID，防止同步回拉在在途窗口回退为旧正文。 */
const inFlightPersistedReviewEdits = new Set<string>();

async function syncEditedPersistedReviewComment(
  id: string,
  snapshot: PendingReviewComment,
  sessionId: string,
): Promise<void> {
  if (!isUnifiedCommentsModeEnabled()) return;
  const oldThreadId = snapshot.threadId?.trim() ?? '';
  const oldCommentId = snapshot.commentId?.trim() ?? '';
  if (!oldThreadId || !oldCommentId) return;
  const targetNode = useWorkspaceStore.getState().activeNodeId;
  const artifactApi = getScopedWorkspaceClient(targetNode).artifact;
  if (!artifactApi) return;

  inFlightPersistedReviewEdits.add(id);
  try {
    const delRes = await artifactApi.deleteUnsentComment({ commentId: oldCommentId });
    if (!delRes?.deleted) return;

    const latest = useWorkspaceStore
      .getState()
      .pendingReviewComments.find((item) => item.id === id);
    if (!latest) return;

    if (delRes.threadDeleted === false) {
      const replied = await artifactApi.replyCommentThread({
        threadId: oldThreadId,
        authorKind: 'USER',
        authorSessionId: sessionId,
        body: latest.comment,
      });
      if (replied?.thread) {
        const newCommentId = replied.entry?.commentId;
        useWorkspaceStore.setState((prev) => ({
          pendingReviewComments: prev.pendingReviewComments.map((item) =>
            item.id === id
              ? {
                  ...item,
                  threadId: replied.thread!.threadId,
                  ...(newCommentId ? { commentId: newCommentId } : {}),
                }
              : item,
          ),
        }));
        syncWorkspaceDraftPayloadForSessions(useWorkspaceStore.getState(), [sessionId]);
      }
      return;
    }

    const targetKind: 'ARTIFACT' | 'WORKSPACE_FILE' =
      latest.targetKind === 'ARTIFACT' ? 'ARTIFACT' : 'WORKSPACE_FILE';
    let targetId = (latest.targetId ?? '').trim();
    let anchor: Record<string, unknown>;
    if (targetKind === 'ARTIFACT') {
      const artifactId = (latest.artifactId || targetId).trim();
      targetId = artifactId;
      anchor = {
        artifactId,
        version:
          latest.artifactVersion && latest.artifactVersion > 0 ? latest.artifactVersion : 1,
        path: latest.filePath,
        anchorKind: latest.anchorKind || 'paragraph',
        startBlock: latest.startBlock ?? 0,
        endBlock: latest.endBlock ?? latest.startBlock ?? 0,
        blockIndex: latest.startBlock ?? 0,
        startLine: latest.startLine,
        endLine: latest.endLine,
        blockTextHash: latest.blockTextHash ?? '',
        quoteText: latest.quoteText ?? '',
      };
    } else {
      const targetMeta = resolveWorkspaceCommentTargetMeta(latest);
      targetId = targetId || targetMeta.targetId;
      anchor = {
        mountId: targetMeta.mountId,
        relativePath: targetMeta.relativePath,
        path: targetMeta.relativePath,
        anchorKind: latest.anchorKind || 'paragraph',
        startBlock: latest.startBlock ?? 0,
        endBlock: latest.endBlock ?? latest.startBlock ?? 0,
        startLine: latest.startLine,
        endLine: latest.endLine,
        blockIndex: latest.startBlock ?? 0,
        blockTextHash: latest.blockTextHash ?? '',
        quoteText: latest.quoteText ?? '',
      };
    }

    const recreated = await artifactApi.createCommentThread({
      targetKind,
      targetId,
      creatorSessionId: sessionId,
      anchor,
      body: latest.comment,
    });
    if (!recreated) return;

    const stillPresent = useWorkspaceStore
      .getState()
      .pendingReviewComments.some((item) => item.id === id);
    if (!stillPresent) {
      void artifactApi.deleteCommentThread({ threadId: recreated.threadId }).catch(() => {});
      return;
    }

    const newCommentId = recreated.entries[0]?.commentId;
    useWorkspaceStore.setState((prev) => ({
      pendingReviewComments: prev.pendingReviewComments.map((item) =>
        item.id === id
          ? {
              ...item,
              threadId: recreated.threadId,
              commentId: newCommentId,
              targetKind: recreated.targetKind,
              targetId: recreated.targetId,
            }
          : item,
      ),
    }));
    syncWorkspaceDraftPayloadForSessions(useWorkspaceStore.getState(), [sessionId]);
  } catch {
    // 远端暂不可达时保留本地已修订正文
  } finally {
    inFlightPersistedReviewEdits.delete(id);
  }
}

function syncWorkspaceDraftPayloadForSessions(
  state: Pick<WorkspaceStoreState, 'composerQuotes' | 'pendingReviewComments'>,
  sessionIds: Iterable<string>,
): void {
  const unifiedActive = isUnifiedCommentsModeEnabled();
  const seen = new Set<string>();
  for (const rawId of sessionIds) {
    const sid = (rawId ?? '').trim();
    if (seen.has(sid)) continue;
    seen.add(sid);
    const key = resolveWorkspaceDraftKeyForSession(sid);
    const sessionReviews = filterPendingReviewsForSession(state.pendingReviewComments, sid);
    // `artifacts.v1` 模式下已落库至 SQLite `comment_threads` 的评论不再重复写入 `session_drafts`
    const draftOnlyReviews = unifiedActive
      ? sessionReviews.filter((item) => !item.threadId)
      : sessionReviews;
    updateDraftSessionPayload(key, {
      quotes: filterComposerQuotesForSession(state.composerQuotes, sid),
      reviewComments: draftOnlyReviews,
    });
  }
}

// ==============================
// 导出 Store 契约与实例
// ==============================

/**
 * 单节点工作区状态隔离分桶（确保两台设备上的同名 `/workspace/app` 永不覆盖彼此的目录树、Git、Diff 与预览缓存）。
 */
export interface WorkspaceNodeBucket {
  readonly workspaceRoot: string;
  readonly gitStatus: GetGitStatusResponse__Output | null;
  readonly worktrees: WorktreeInfo__Output[];
  readonly gitStatusRoot: string;
  readonly gitStatusByRoot: Record<string, GetGitStatusResponse__Output>;
  readonly mentionsCache: Record<string, MentionCandidate__Output[]>;
  readonly skills: SkillInfo__Output[];
  readonly skillsLoading: boolean;
  readonly slashCommands: SlashCommandInfo__Output[];
  readonly slashCommandsSessionId: string;
  readonly inspectorTab: InspectorTab;
  readonly selectedFilePath: string | null;
  readonly composerQuotes: ComposerQuote[];
  readonly loadingGit: boolean;
  readonly lastError: string | null;
  readonly gitSubView: GitSubView;
  readonly gitTargetRoot: string | null;
  readonly historyByRoot: Record<string, GitHistoryBucket>;
  readonly selectedGitCommit: SelectedGitCommitRef | null;
  readonly gitCommitDetails: Record<string, GetGitCommitDetailResponse__Output>;
  readonly gitCommitFileDiffs: Record<string, GetFileDiffResponse__Output>;
  readonly selectedCheckpointTurnId: string | null;
  readonly checkpointRevision: number;
  readonly diffFilter: GitDiffFilter;
  readonly diffViewMode: GitDiffViewMode;
  readonly selectedDiffStaged: boolean;
  readonly fileDiffCache: Record<string, FileDiffData>;
  readonly pendingReviewComments: PendingReviewComment[];
  readonly gitCapabilities: {
    supportsFileDiffRpc: boolean | null;
    supportsStageCommitRpc: boolean | null;
    supportsDiffCallback: boolean | null;
  };
  readonly diffActiveRoots: string[];
  readonly diffSheetActive: boolean;
  readonly diffSyncRevisionByRoot: Record<string, number>;
  readonly diffDirtyByRoot: Record<
    string,
    {
      readonly paths: readonly string[];
      readonly gitMetaChanged: boolean;
      readonly overflow: boolean;
    }
  >;
  readonly canonicalRoots: Record<string, string>;
  readonly directoryCache: Record<string, DirectoryEntry__Output[]>;
  readonly expandedDirs: Record<string, string[]>;
  readonly filePreviewCache: Record<string, CachedFilePreview>;
  readonly supportsFsRpc: boolean | null;
  readonly supportsFileWriteRpc: boolean | null;
  readonly fileDrafts: Record<string, FileDraftEntry>;
  readonly markdownDrafts: Record<string, MarkdownDraftEntry>;
  readonly pendingReviewSending: boolean;
  readonly revealFileRequest: RevealFileTreeRequest | null;
  readonly revealMarkdownBlockRequest: RevealMarkdownBlockRequest | null;
  readonly revealSourceLineRequest: RevealSourceLineRequest | null;
}

function createEmptyWorkspaceNodeBucket(): WorkspaceNodeBucket {
  return {
    workspaceRoot: '',
    gitStatus: null,
    worktrees: [],
    gitStatusRoot: '',
    gitStatusByRoot: {},
    mentionsCache: {},
    skills: [],
    skillsLoading: false,
    slashCommands: [],
    slashCommandsSessionId: '',
    inspectorTab: 'diff',
    selectedFilePath: null,
    composerQuotes: [],
    loadingGit: false,
    lastError: null,
    gitSubView: 'changes',
    gitTargetRoot: null,
    historyByRoot: {},
    selectedGitCommit: null,
    gitCommitDetails: {},
    gitCommitFileDiffs: {},
    selectedCheckpointTurnId: null,
    checkpointRevision: 0,
    diffFilter: 'all',
    diffViewMode: 'auto',
    selectedDiffStaged: false,
    fileDiffCache: {},
    pendingReviewComments: [],
    gitCapabilities: {
      supportsFileDiffRpc: null,
      supportsStageCommitRpc: null,
      supportsDiffCallback: null,
    },
    diffActiveRoots: [],
    diffSheetActive: false,
    diffSyncRevisionByRoot: {},
    diffDirtyByRoot: {},
    canonicalRoots: {},
    directoryCache: {},
    expandedDirs: {},
    filePreviewCache: {},
    supportsFsRpc: null,
    supportsFileWriteRpc: null,
    fileDrafts: {},
    markdownDrafts: {},
    pendingReviewSending: false,
    revealFileRequest: null,
    revealMarkdownBlockRequest: null,
    revealSourceLineRequest: null,
  };
}

function snapshotWorkspaceNodeBucket(state: WorkspaceStoreState): WorkspaceNodeBucket {
  return {
    workspaceRoot: state.workspaceRoot,
    gitStatus: state.gitStatus,
    worktrees: state.worktrees,
    gitStatusRoot: state.gitStatusRoot,
    gitStatusByRoot: state.gitStatusByRoot,
    mentionsCache: state.mentionsCache,
    skills: state.skills,
    skillsLoading: state.skillsLoading,
    slashCommands: state.slashCommands,
    slashCommandsSessionId: state.slashCommandsSessionId,
    inspectorTab: state.inspectorTab,
    selectedFilePath: state.selectedFilePath,
    composerQuotes: state.composerQuotes,
    loadingGit: state.loadingGit,
    lastError: state.lastError,
    gitSubView: state.gitSubView,
    gitTargetRoot: state.gitTargetRoot,
    historyByRoot: state.historyByRoot,
    selectedGitCommit: state.selectedGitCommit,
    gitCommitDetails: state.gitCommitDetails,
    gitCommitFileDiffs: state.gitCommitFileDiffs,
    selectedCheckpointTurnId: state.selectedCheckpointTurnId,
    checkpointRevision: state.checkpointRevision,
    diffFilter: state.diffFilter,
    diffViewMode: state.diffViewMode,
    selectedDiffStaged: state.selectedDiffStaged,
    fileDiffCache: state.fileDiffCache,
    pendingReviewComments: state.pendingReviewComments,
    gitCapabilities: state.gitCapabilities,
    diffActiveRoots: state.diffActiveRoots,
    diffSheetActive: state.diffSheetActive,
    diffSyncRevisionByRoot: state.diffSyncRevisionByRoot,
    diffDirtyByRoot: state.diffDirtyByRoot,
    canonicalRoots: state.canonicalRoots,
    directoryCache: state.directoryCache,
    expandedDirs: state.expandedDirs,
    filePreviewCache: state.filePreviewCache,
    supportsFsRpc: state.supportsFsRpc,
    supportsFileWriteRpc: state.supportsFileWriteRpc,
    fileDrafts: state.fileDrafts,
    markdownDrafts: state.markdownDrafts,
    pendingReviewSending: state.pendingReviewSending,
    revealFileRequest: state.revealFileRequest,
    revealMarkdownBlockRequest: state.revealMarkdownBlockRequest,
    revealSourceLineRequest: state.revealSourceLineRequest,
  };
}

/**
 * 工作区状态库（{@link useWorkspaceStore}）的状态字段与操作契约。
 */
export interface WorkspaceStoreState {
  /** 当前投影到顶层的活跃节点标识。 */
  activeNodeId: string;
  /** 按节点 ID 严格隔离的工作区状态分桶映射表。 */
  byNode: Record<string, WorkspaceNodeBucket>;
  /** 当前工作区根目录绝对路径；未绑定时为空字符串。 */
  workspaceRoot: string;
  /** 当前工作区 Git 变更状态快照；未加载或失败时为 `null`。 */
  gitStatus: GetGitStatusResponse__Output | null;
  /** 当前工作区关联的 Git Worktree 列表。 */
  worktrees: WorktreeInfo__Output[];
  gitStatusRoot: string;
  gitStatusByRoot: Record<string, GetGitStatusResponse__Output>;
  /** `@` 上下文路径补全结果内存缓存，键格式为 `${workspaceRoot}::${query}`。 */
  mentionsCache: Record<string, MentionCandidate__Output[]>;
  /** 当前工作区发现的可用技能（Skills）列表。 */
  skills: SkillInfo__Output[];
  /** 是否正在拉取当前工作区或草稿态可用技能列表。 */
  skillsLoading: boolean;
  /** 当前活跃会话支持的 Slash 指令列表。 */
  slashCommands: SlashCommandInfo__Output[];
  /** `slashCommands` 对应的所属会话 ID，用于防止快速切会话时的旧命令串扰。 */
  slashCommandsSessionId: string;
  /** 工作区检查器当前激活的子页签。 */
  inspectorTab: InspectorTab;
  /** 当前选中待预览或审阅的文件路径；无选中时为 `null`。 */
  selectedFilePath: string | null;
  /** 待发送至对话输入框的代码/文件引用胶囊队列。 */
  composerQuotes: ComposerQuote[];
  /** 是否正在并行拉取 Git 状态与 Worktree 列表。 */
  loadingGit: boolean;
  /** 最近一次加载工作区 Git 信息失败的错误描述；无错误时为 `null`。 */
  lastError: string | null;

  /** Git 右侧模块扩展状态（`design/0009`、`design/0043`、`design/0070`）。 */
  gitSubView: GitSubView;
  gitTargetRoot: string | null;
  /** 按物理仓库根 `root` 分桶隔离的只读提交历史缓存。 */
  historyByRoot: Record<string, GitHistoryBucket>;
  /** 当前选中的提交详情引用（强绑定 `{ root, hash }`，防多仓切换串查）。 */
  selectedGitCommit: SelectedGitCommitRef | null;
  /** 提交详情有界 LRU 缓存（上限 64 条）。 */
  gitCommitDetails: Record<string, GetGitCommitDetailResponse__Output>;
  /** 提交内单文件 Diff 有界 LRU 缓存（上限 64 条）。 */
  gitCommitFileDiffs: Record<string, GetFileDiffResponse__Output>;
  selectedCheckpointTurnId: string | null;
  checkpointRevision: number;
  diffFilter: GitDiffFilter;
  diffViewMode: GitDiffViewMode;
  selectedDiffStaged: boolean;
  fileDiffCache: Record<string, FileDiffData>;
  pendingReviewComments: PendingReviewComment[];
  gitCapabilities: {
    supportsFileDiffRpc: boolean | null;
    supportsStageCommitRpc: boolean | null;
    supportsDiffCallback: boolean | null;
  };
  /** 当前处于「激活态用户实际查看 Diff」的规范化仓库根路径列表（BUG 0127）。 */
  diffActiveRoots: string[];
  /** 当前 Diff 详情视图（覆盖 Sheet 或宽屏内嵌直显）是否处于激活展示态。 */
  diffSheetActive: boolean;
  /** 各仓库最近一次已应用的 `WorkspaceDiffChangedCallback.revision` 单调水位。 */
  diffSyncRevisionByRoot: Record<string, number>;
  /** 非激活查看态期间累计的轻量脏变更台账，待用户重新切回 Diff 激活态时再增量对齐。 */
  diffDirtyByRoot: Record<
    string,
    {
      readonly paths: readonly string[];
      readonly gitMetaChanged: boolean;
      readonly overflow: boolean;
    }
  >;

  /** 文件系统模块扩展状态（`design/0010`、`design/0055`）。 */
  directoryCache: Record<string, DirectoryEntry__Output[]>;
  expandedDirs: Record<string, string[]>;
  filePreviewCache: Record<string, CachedFilePreview>;
  supportsFsRpc: boolean | null;
  /** 当前连接节点是否支持 `WriteWorkspaceFile` RPC（按连接隔离，遇 `UNIMPLEMENTED` 置 `false`）。 */
  supportsFileWriteRpc: boolean | null;
  /** 按物理根与相对路径隔离的全文本统一共享内存草稿状态表（键为 `workspaceCacheKey(root, path)`）。 */
  fileDrafts: Record<string, FileDraftEntry>;
  /** {@link fileDrafts} 的向后兼容镜像导出（与 `fileDrafts` 共享同一不可变引用）。 */
  markdownDrafts: Record<string, MarkdownDraftEntry>;
  /** 全局 `<PendingReview />` 跨分栏共享发送互斥锁（防止 Git 与 Files 同批重复提交）。 */
  pendingReviewSending: boolean;
  /** 当前待滚动定位与聚焦的文件树请求（用于外部链接选中文件夹/文件定位）。 */
  revealFileRequest: RevealFileTreeRequest | null;
  /** 当前待滚动定位与高亮的 Markdown 段落请求（用于审阅坞跨面板回跳）。 */
  revealMarkdownBlockRequest: RevealMarkdownBlockRequest | null;
  /** 当前待滚动定位与高亮的源码行请求（用于审阅坞跨面板回跳至 `<UnifiedCodeEditor />`）。 */
  revealSourceLineRequest: RevealSourceLineRequest | null;

  /** 设置当前活跃工作区根路径。 */
  setWorkspaceRoot: (workspaceRoot: string) => void;
  /** 按用户输入路径记录 Daemon 返回的规范路径。 */
  canonicalRoots: Record<string, string>;
  rememberCanonicalRoot: (root: string, canonicalRoot: string) => void;
  /**
   * 并行拉取指定（或当前）工作区的 Git 状态与 Worktree 列表（默认启用 SWR 旧值兜底平滑替换）。
   *
   * @remarks
   * 目标根路径为空时直接清空 `gitStatus` 与 `worktrees` 而不发起远端请求；
   * 若已有旧快照或传入 `silent: true`，则后台静默刷新不触发 `loadingGit` 闪屏。
   */
  loadWorkspaceGit: (workspaceRoot?: string, options?: { silent?: boolean; background?: boolean }) => Promise<void>;
  /**
   * 防抖合并调度指定工作区的后台静默 Git 刷新（用于高频文件改动与回合结算）。
   */
  scheduleWorkspaceGitRefresh: (workspaceRoot?: string, delayMs?: number, options?: { background?: boolean }) => void;
  /**
   * 防抖合并调度指定工作区（或全部已监听活跃工作区）的目录树与检索缓存静默刷新（BUG 0050）。
   */
  scheduleWorkspaceFilesRefresh: (workspaceRoot?: string, delayMs?: number) => void;
  /**
   * 为指定工作区注册轻量化基础目录与 Git 元数据监听（独立于右侧栏是否展开）。
   */
  ensureWorkspaceWatch: (workspaceRoot: string, options?: { readonly force?: boolean }) => void;
  /** 主动取消并回收指定根目录的目录监听句柄（离开 `$HOME` 主目录浏览态时立即调用，`design/0102 §2.2`）。 */
  unwatchWorkspaceRoot: (workspaceRoot: string) => void;
  /** 连接恢复或重连时清空已缓存监听标记并重新向 Daemon 订阅当前工作区及展开目录。 */
  rearmWorkspaceWatches: () => void;
  /** 对已展开目录与已打开文件执行无闪烁静默 SWR 校对刷新（用于切回窗口/切页签/手动刷新）。 */
  revalidateWorkspaceFiles: (
    workspaceRoot: string,
    activePaths?: readonly string[],
    options?: { readonly clearMentions?: boolean },
  ) => Promise<void>;
  /**
   * 查询指定前缀的 `@` 引用候选文件列表并命中本地缓存。
   *
   * @param workspaceRoot - 目标工作区根目录
   * @param query - 路径或文件名查询关键字
   * @param limit - 最大返回候选数量；默认 `20`
   */
  completeMention: (
    workspaceRoot: string,
    query: string,
    limit?: number,
  ) => Promise<MentionCandidate__Output[]>;
  /** 加载指定（或当前）工作区可用的 Skills 列表；未挂载仓库时仍发现全局与已启用插件技能。 */
  loadSkills: (workspaceRoot?: string) => Promise<SkillInfo__Output[]>;
  /** 加载指定会话上下文可见的 Skills 列表，供 `/` 指令浮层等复用。 */
  loadSessionSkills: (input: ListSkillsInput) => Promise<SkillInfo__Output[]>;
  /** 欢迎态按预选仓库集合汇聚去重可用 Skills（0 仓库时发现全局与插件技能）。 */
  loadDraftSkills: (workspaceRoots?: readonly string[]) => Promise<SkillInfo__Output[]>;
  /** 加载指定会话关联的 Slash 指令列表；`sessionId` 为空时清空列表。 */
  loadSlashCommands: (sessionId: string) => Promise<SlashCommandInfo__Output[]>;
  /** 切换工作区检查器激活的子页签。 */
  setInspectorTab: (tab: InspectorTab) => void;
  /**
   * 选中文件路径；传入非空路径时会自动将 `inspectorTab` 切至 `'diff'`。
   */
  selectFile: (filePath: string | null) => void;
  /**
   * 向输入区引用队列追加条目前先按同会话 `(sourceSessionId, filePath, startLine, endLine, kind)` 去重，返回生成 ID。
   */
  enqueueComposerQuote: (quote: EnqueueComposerQuoteInput) => string;
  /** 按引用 ID 局部更新 `plugin_mention`、`code` 或 `review_comments` 引用载荷。 */
  updateComposerQuote: (
    id: string,
    patch:
      | Partial<Omit<PluginMentionQuote, 'id' | 'kind'>>
      | Partial<Omit<CodeComposerQuote, 'id' | 'kind'>>
      | Partial<Omit<ReviewCommentsComposerQuote, 'id' | 'kind'>>,
  ) => void;
  /** 按引用 ID 从队列移除对应条目。 */
  removeComposerQuote: (id: string) => void;
  /** 清空待发送引用条目；传入 `sessionId` 时仅清空目标会话，省略时清空全部。 */
  clearComposerQuotes: (sessionId?: string | null) => void;
  /**
   * 跨侧联动：在右侧栏目标分栏打开 Git 模块；若提供 `filePath` 则同时展开 Diff 预览 Sheet。
   *
   * @param filePath - 可选待审阅的文件路径
   * @param paneIdx - 目标右侧栏分栏索引（`0` 主卡片 / `1` 下半卡片）；默认 `0`
   */
  openRightSideForDiff: (
    filePath?: string | null,
    paneIdx?: 0 | 1,
    options?: Pick<OpenRightSideFileOptions, 'workspaceRoot' | 'baseDir'>,
  ) => void;
  /**
   * 跨侧联动：在右侧栏目标分栏打开 Git 模块「检查点」标签页，并聚焦预览指定回合检查点变更（`design/0043`）。
   */
  openRightSideForCheckpoint: (turnId?: string | null, paneIdx?: 0 | 1) => void;
  /** 递增检查点状态版本号，驱动对话时间轴与右侧检查点面板重新拉取最新摘要。 */
  bumpCheckpointRevision: () => void;
  /**
   * 跨侧联动：在右侧栏目标分栏打开文件系统模块；若提供 `filePath` 则结合当前会话工作区与虚拟项目
   * 挂载上下文解析相对链接/跨挂载路径并展开内容预览 Sheet；越界或未授权路径将友好提示而不发起无效 RPC。
   *
   * @param filePath - 可选待预览的文件路径
   * @param paneIdx - 目标右侧栏分栏索引；默认 `0`
   * @param options - 可选相对链接解析上下文（`baseDir` / `workspaceRoot`）
   */
  openRightSideForFile: (
    filePath?: string | null,
    paneIdx?: 0 | 1,
    options?: OpenRightSideFileOptions,
  ) => void;
  /**
   * 跨侧联动：打开审阅卡片对应的文件并定位滚动高亮指定段落或源码行（BUG 0176）。
   */
  openRightSideForReviewAnchor: (
    target: OpenReviewAnchorTarget,
    paneIdx?: 0 | 1,
  ) => void;
  /**
   * 跨侧联动：在右侧栏目标分栏打开文件系统模块并选中定位指定文件夹（不打开文件预览 Sheet）。
   *
   * @param folderPath - 目标文件夹路径（相对路径、绝对路径或 `file://` URI）
   * @param paneIdx - 目标右侧栏分栏索引；默认 `0`
   * @param options - 可选相对链接解析上下文（`baseDir` / `workspaceRoot`）
   */
  openRightSideForFolder: (
    folderPath?: string | null,
    paneIdx?: 0 | 1,
    options?: OpenRightSideFileOptions,
  ) => void;
  /** 展开目标路径全部祖先目录并触发文件树滚动定位高亮。 */
  revealFileInTree: (workspaceRoot: string, relativePath: string) => void;
  /** 切换 Git 子视图（`changes` / `history` / `checkpoints`）。 */
  setGitSubView: (view: GitSubView) => void;
  /** 切换 Git 审阅目标工作区根路径（`null` 表示跟随当前会话 `effectiveCwd`）。 */
  setGitTargetRoot: (root: string | null) => void;
  /** 加载或刷新指定仓库根的只读提交历史首页（带请求序号防乱序、静默无闪刷新与 `UNIMPLEMENTED` 降级）。 */
  loadGitHistory: (
    root: string,
    opts?: {
      refFilter?: string;
      searchQuery?: string;
      sortOrder?: 'topo' | 'date';
      forceRefresh?: boolean;
      silent?: boolean;
    },
  ) => Promise<void>;
  /** 防抖调度指定仓库提交历史的后台静默自动刷新（不闪烁、无变更时保留分页）。 */
  scheduleGitHistoryRefresh: (root: string, delayMs?: number) => void;
  /** 在 `hasMore` 为真时续拉下一页并衔接既有泳道游标（带防重入锁与 HEAD 漂移提示）。 */
  loadMoreGitHistory: (root: string) => Promise<void>;
  /** 更新指定仓库的提交历史筛选/搜索/排序条件并重置分页拉取首页。 */
  setGitHistoryQuery: (
    root: string,
    patch: Partial<Pick<GitHistoryBucket, 'refFilter' | 'searchQuery' | 'sortOrder'>>,
  ) => Promise<void>;
  /** 设置或清空当前选中的提交详情引用（强绑定 `{ root, hash }`）。 */
  selectGitCommit: (ref: SelectedGitCommitRef | null) => void;
  /** 按有界 LRU（64）读取指定提交的完整元信息与变更文件清单。 */
  loadGitCommitDetail: (
    root: string,
    hash: string,
    parentIndex?: number,
  ) => Promise<GetGitCommitDetailResponse__Output | null>;
  /** 按有界 LRU（64）读取指定提交内单个文件的 Unified Diff。 */
  loadGitCommitFileDiff: (
    root: string,
    hash: string,
    path: string,
    oldPath?: string,
    parentIndex?: number,
  ) => Promise<GetFileDiffResponse__Output | null>;
  /** 复用规范根↔挂载根映射将对应提交历史桶标脏，提示顶部温和刷新条。 */
  markGitHistoryStale: (root: string) => void;
  /** 切换 Git 变更筛选模式。 */
  setDiffFilter: (filter: GitDiffFilter) => void;
  /** 切换 Git Diff 布局模式。 */
  setDiffViewMode: (mode: GitDiffViewMode) => void;
  /** 新增一条 Pending Review 批注并返回生成 ID（未传 `sessionId` 时自动绑定当前活跃会话）。 */
  addPendingReviewComment: (item: Omit<PendingReviewComment, 'id'>) => string;
  /** 原地更新指定 ID 的 Pending Review 批注正文并保留全部原始锚点字段；空串或未命中返回 `false`（BUG 0177）。 */
  updatePendingReviewComment: (id: string, comment: string) => boolean;
  /** 移除指定 ID 的 Pending Review 批注；`skipServerDelete` 为 `true` 时仅清本地队列不删服务端已发线程。 */
  removePendingReviewComment: (
    id: string,
    options?: { readonly skipServerDelete?: boolean },
  ) => void;
  /** 精准移除本次已提交的批注 ID 集合，保留发送期间新追加的批注。 */
  removePendingReviewComments: (
    ids: readonly string[],
    options?: { readonly skipServerDelete?: boolean },
  ) => void;
  /** 更新跨分栏 `<PendingReview />` 共享发送互斥锁状态。 */
  setPendingReviewSending: (sending: boolean) => void;
  /** 清空 Pending Review 批注；传入 `sessionId` 时仅清空目标会话，省略时清空全部。 */
  clearPendingReviewComments: (
    sessionId?: string | null,
    options?: { readonly skipServerDelete?: boolean },
  ) => void;
  /** 在支持 `artifacts.v1` 的节点上，按 `sessionId` 拉取并投影服务端未发工作区评论草稿；旧节点静默跳过。 */
  syncUnsentWorkspaceCommentsFromDaemon: (sessionId: string) => Promise<void>;
  /** 将指定会话的未发统一评论线程投影同步至 `pendingReviewComments`（严格按 `sessionId` 隔离）。 */
  syncUnsentWorkspaceCommentsFromThreads: (
    sessionId: string,
    threads: readonly CommentThreadDto[],
  ) => void;
  /** 触发 Markdown 渲染视图滚动定位并高亮目标段落。 */
  requestRevealMarkdownBlock: (req: Omit<RevealMarkdownBlockRequest, 'nonce'>) => void;
  /** 清除已消费的 Markdown 段落定位请求（传入 `nonce` 时仅在序号匹配时清除）。 */
  clearRevealMarkdownBlockRequest: (nonce?: number) => void;
  /** 触发源码编辑器滚动定位并短暂高亮目标行（`design/0059`）。 */
  requestRevealSourceLine: (req: Omit<RevealSourceLineRequest, 'nonce'>) => void;
  /** 清除已消费的源码行定位请求（传入 `nonce` 时仅在序号匹配时清除）。 */
  clearRevealSourceLineRequest: (nonce?: number) => void;
  /** 同步全文本磁盘基线至统一内存草稿状态机（防自写回声、防覆盖 dirty/inFlight、感知外部冲突）。 */
  syncFileDraftBaseline: (
    root: string,
    path: string,
    content: string,
    sha256: string,
    opts?: { readonly complete?: boolean; readonly loadedFromStart?: boolean },
  ) => void;
  /** 更新指定文件的内存草稿正文并推进修订号 `draftRevision`。 */
  updateFileDraft: (
    root: string,
    path: string,
    nextContent: string,
    baseSha256: string,
    savedContent: string,
  ) => void;
  /** 按单飞串行协调器将指定文件草稿安全写回磁盘。 */
  saveFileDraft: (
    root: string,
    path: string,
    opts?: { readonly forceOverwrite?: boolean; readonly createIfMissing?: boolean },
  ) => Promise<SaveFileDraftResult>;
  /** 显式将指定文件草稿标记为外部修改冲突态并保留本地草稿。 */
  markFileDraftExternalConflict: (
    root: string,
    path: string,
    latestContent: string,
    latestSha256: string,
  ) => void;
  /** 显式将指定文件草稿标记为外部删除恢复态并保留本地草稿。 */
  markFileDraftDeleted: (root: string, path: string) => void;
  /** 放弃本地草稿并采纳远端最新磁盘内容与摘要，恢复为 `saved` 态。 */
  acceptFileDraftRemote: (
    root: string,
    path: string,
    remoteContent?: string,
    remoteSha256?: string,
  ) => void;
  /** 放弃未保存修改，将草稿回退至最近一次已保存基线（`savedContent`）。 */
  discardFileDraft: (root: string, path: string) => void;
  /** 清除指定文件的内存草稿条目。 */
  clearFileDraft: (root: string, path: string) => void;
  /** 同步 Markdown 磁盘基线至内存草稿状态机（{@link syncFileDraftBaseline} 兼容别名）。 */
  syncMarkdownDraftBaseline: (
    root: string,
    path: string,
    content: string,
    sha256: string,
    opts?: { readonly complete?: boolean; readonly loadedFromStart?: boolean },
  ) => void;
  /** 更新指定 Markdown 文件的内存草稿正文（{@link updateFileDraft} 兼容别名）。 */
  updateMarkdownDraft: (
    root: string,
    path: string,
    nextContent: string,
    baseSha256: string,
    savedContent: string,
  ) => void;
  /** 按单飞串行协调器保存指定 Markdown 草稿（{@link saveFileDraft} 兼容别名）。 */
  saveMarkdownDraft: (
    root: string,
    path: string,
    opts?: { readonly forceOverwrite?: boolean; readonly createIfMissing?: boolean },
  ) => Promise<SaveMarkdownDraftResult>;
  /** 显式将指定 Markdown 草稿标记为外部修改冲突态（{@link markFileDraftExternalConflict} 兼容别名）。 */
  markMarkdownDraftExternalConflict: (
    root: string,
    path: string,
    latestContent: string,
    latestSha256: string,
  ) => void;
  /** 显式将指定 Markdown 草稿标记为外部删除恢复态（{@link markFileDraftDeleted} 兼容别名）。 */
  markMarkdownDraftDeleted: (root: string, path: string) => void;
  /** 放弃本地草稿并采纳远端最新磁盘内容（{@link acceptFileDraftRemote} 兼容别名）。 */
  acceptMarkdownDraftRemote: (
    root: string,
    path: string,
    remoteContent?: string,
    remoteSha256?: string,
  ) => void;
  /** 清除指定文件的内存草稿条目（{@link clearFileDraft} 兼容别名）。 */
  clearMarkdownDraft: (root: string, path: string) => void;
  /** 标签离开/关闭/替换前的脏草稿保存守卫：干净或保存成功返回 `true`，冲突/删除/保存失败返回 `false`。 */
  flushDirtyDraftBeforeLeave: (root: string, path: string) => Promise<boolean>;
  /** 按并发限流与优先级队列加载单文件差异（高优目标文件插队执行，`force` 支持 SWR 原地无闪烁刷新）。 */
  loadFileDiff: (
    workspaceRoot: string,
    filePath: string,
    staged: boolean,
    options?: { readonly priority?: DiffLoadPriority; readonly force?: boolean },
  ) => Promise<FileDiffData>;
  /** 取消仍在队列中尚未发出的单文件差异请求（用于快速滚离视口时跳过无效拉取）。 */
  cancelQueuedFileDiff: (workspaceRoot: string, filePath: string, staged: boolean) => void;
  /** 取消全部尚未发出的低优渐进 Diff 预拉任务（失活/收起时即刻止住后台渐进加载）。 */
  cancelLowPriorityDiffLoads: () => void;
  /**
   * 声明当前「激活态用户实际查看 Diff」状态及目标仓库集合（BUG 0127）。
   * - 进入激活态时按轻量脏台账静默对账并局部刷新受影响文件；
   * - 离开激活态时立刻取消所有低优渐进预拉，避免后台空耗。
   */
  setDiffViewActivity: (
    active: boolean,
    roots: readonly string[],
    sheetActive?: boolean,
  ) => void;
  /** 消费来自 `CallbackService.SubscribeCallbacks` 的工作区 Diff 增量回调帧（BUG 0127）。 */
  handleCallbackFrame: (frame: CallbackFrame__Output & { readonly nodeId?: string }) => void;
  createWorktree: (input: CreateWorktreeInput) => Promise<WorktreeInfo__Output>;
  removeWorktree: (input: RemoveWorktreeInput) => Promise<boolean>;
  stageFiles: (workspaceRoot: string, paths: readonly string[], unstage?: boolean) => Promise<StageWorkspaceFilesResponse__Output>;
  discardFiles: (workspaceRoot: string, paths: readonly string[]) => Promise<DiscardWorkspaceFilesResponse__Output>;
  commitChanges: (workspaceRoot: string, message: string, amend?: boolean) => Promise<CommitWorkspaceChangesResponse__Output>;
  formatPendingReviewForComposer: () => string;
  loadDirectory: (workspaceRoot: string, relativeDir?: string, includeIgnored?: boolean, options?: { force?: boolean }) => Promise<DirectoryEntry__Output[]>;
  setExpandedDirs: (workspaceRoot: string, dirs: readonly string[]) => void;
  toggleExpandedDir: (workspaceRoot: string, dir: string) => void;
  /** 将已删除或移动失效的展开子目录及其子前缀静默剪枝，同时清理残留缓存（BUG 0131）。 */
  pruneExpandedDir: (workspaceRoot: string, staleDir: string) => void;
  invalidateDirectories: (
    workspaceRoot: string,
    changedDirs: readonly string[],
    gitChanged?: boolean,
    nodeId?: string,
  ) => void;
  readWorkspaceFile: (workspaceRoot: string, relativePath: string, opts?: ReadFileOptions) => Promise<CachedFilePreview | null>;
  /** 读取单文件双侧（或未合并冲突三阶段）完整 UTF-8 原文；旧版 Daemon `UNIMPLEMENTED` 时按节点静默返回 `null` 并缓存能力位（`design/0103`）。 */
  loadFileDiffContents: (
    input: GetFileDiffContentsInput,
    signal?: AbortSignal,
  ) => Promise<GetFileDiffContentsResponse__Output | null>;
  writeWorkspaceFile: (
    workspaceRoot: string,
    relativePath: string,
    textContent: string,
    expectedSha256?: string,
  ) => Promise<CachedFilePreview>;
  /** 按只读权限临时读取选中工作区之外的外部文件（不纳入目录监听与 Git 状态）。 */
  readExternalFile: (externalPath: string, opts?: ReadFileOptions) => Promise<CachedFilePreview | null>;
  /** 主动扫描并卸载已超过空闲 TTL 的非活跃文件预览缓存条目（同时释放 Blob ObjectURL），返回卸载条数。 */
  pruneExpiredFilePreviews: (now?: number) => number;
  /** 将顶层字段原子切换投影至目标节点分桶（同名路径按 `byNode[nodeId]` 彻底隔离）。 */
  projectNode: (nodeId: string) => void;
  /** 单节点断连时仅清理该节点的工作区缓存与监听（保留其他在线节点）。 */
  resetNode: (nodeId: string) => void;
  /** 重置工作区路径、Git 缓存、引用队列及错误信息至初始空状态。 */
  reset: () => void;
}

/** `[Renderer]` `readWorkspaceFile` 分页/强制读取与图片预览控制选项。 */
export interface ReadFileOptions {
  allowImage?: boolean;
  offsetBytes?: number;
  append?: boolean;
  force?: boolean;
}

/**
 * 管理当前工作区 Git 状态、补全缓存与跨侧栏文件联动动作的 Zustand Store。
 */
export const useWorkspaceStore = create<WorkspaceStoreState>((set, get) => {
  let generation = 0;
  let gitRequest = 0;
  const gitVersions = new Map<string, number>();
  const gitWrites = new Map<string, Promise<unknown>>();
  const gitReads = new Map<string, number>();
  const readVersions = new Map<string, number>();
  const watches = new Map<string, ReturnType<typeof setTimeout>>();
  const WORKSPACE_WATCH_SUBSCRIPTION_ID =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `ws-sub-${crypto.randomUUID()}`
      : `ws-sub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let watchSubscriptionRev = 0;
  const gitRefreshTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const filesRefreshTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const gitInflight = new Map<string, Promise<void>>();
  const activeWatchedRoots = new Set<string>();
  const unsupportedWatchRoots = new Set<string>();
  const contentsQueue = new DiffContentsQueue<GetFileDiffContentsResponse__Output>();
  const fullDiffContentsSupportByNode = new Map<string, boolean>();
  const filteredDirectories = new Set<string>();
  const directoryLoads = new Map<string, Promise<DirectoryEntry__Output[]>>();
  const diffRequests = new Map<string, Promise<FileDiffData>>();
  const diffScheduler = new DiffLoadScheduler(DEFAULT_MAX_CONCURRENT_DIFF_LOADS);
  const externalPathAliases = new Map<string, string>();
  const filePreviewExpiresAt = new Map<string, number>();
  let filePreviewEvictionTimer: ReturnType<typeof setTimeout> | null = null;
  let filePreviewScheduledAt: number | null = null;
  let skillsRequestSeq = 0;
  let slashCommandsRequestSeq = 0;
  let revealNonce = 0;
  let revealMarkdownNonce = 0;
  let revealSourceLineNonce = 0;
  const draftSaveInFlight = new Map<string, Promise<SaveFileDraftResult>>();
  const historyRequestSeq = new Map<string, number>();
  const historyLoadMoreInFlight = new Set<string>();
  const loadedGitHistoryRoots = new Set<string>();
  const historyRefreshTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const commitDetailInFlight = new Map<string, Promise<GetGitCommitDetailResponse__Output | null>>();
  const commitFileDiffInFlight = new Map<string, Promise<GetFileDiffResponse__Output | null>>();

  const isSameGitHistoryHome = (
    prevBucket: GitHistoryBucket,
    res: ReturnType<typeof normalizeListGitCommitsResponse>,
  ): boolean => {
    if (
      prevBucket.isGitRepo !== res.isGitRepo ||
      prevBucket.isShallow !== res.isShallow ||
      prevBucket.headCommit !== res.headCommit
    ) {
      return false;
    }
    if (prevBucket.availableRefs.length !== res.availableRefs.length) {
      return false;
    }
    for (let i = 0; i < res.availableRefs.length; i += 1) {
      const a = prevBucket.availableRefs[i];
      const b = res.availableRefs[i];
      if (!a || !b || a.fullRef !== b.fullRef || a.name !== b.name || a.isCurrent !== b.isCurrent) {
        return false;
      }
    }
    if (prevBucket.commits.length < res.commits.length) {
      return false;
    }
    if (!res.hasMore && prevBucket.commits.length !== res.commits.length) {
      return false;
    }
    if (prevBucket.commits.length === res.commits.length && prevBucket.hasMore !== res.hasMore) {
      return false;
    }
    for (let i = 0; i < res.commits.length; i += 1) {
      const a = prevBucket.commits[i];
      const b = res.commits[i];
      if (!a || !b || a.hash !== b.hash || a.isHead !== b.isHead || a.refs.length !== b.refs.length) {
        return false;
      }
      for (let j = 0; j < b.refs.length; j += 1) {
        const ra = a.refs[j];
        const rb = b.refs[j];
        if (!ra || !rb || ra.fullRef !== rb.fullRef || ra.isCurrent !== rb.isCurrent) {
          return false;
        }
      }
    }
    return true;
  };

  // BUG 0200: 收口跨项目无界缓存与干净草稿上限，防止长驻桌面端主渲染进程堆积 GB 级 V8 堆内存。
  const MAX_CLEAN_FILE_DRAFTS = 12;
  const MAX_DIRECTORY_CACHE_ENTRIES = 256;
  const MAX_MENTIONS_CACHE_ENTRIES = 48;
  const MAX_GIT_STATUS_ROOTS = 16;

  const trimRecordLru = <V>(
    record: Record<string, V>,
    maxEntries: number,
    protectedKeys?: ReadonlySet<string>,
  ): Record<string, V> => {
    const keys = Object.keys(record);
    if (keys.length <= maxEntries) return record;
    const next = { ...record };
    let size = keys.length;
    for (const k of keys) {
      if (size <= maxEntries) break;
      if (protectedKeys?.has(k)) continue;
      delete next[k];
      size -= 1;
    }
    return next;
  };

  // 真 LRU 写入：先 delete 再重新赋值以将已存在键移至键序末尾，防止高频键退化为 FIFO 被误驱逐。
  const upsertRecordLru = <V>(
    record: Readonly<Record<string, V>>,
    key: string,
    value: V,
    maxEntries: number,
    protectedKeys?: ReadonlySet<string>,
  ): Record<string, V> => {
    const next: Record<string, V> = { ...record };
    delete next[key];
    next[key] = value;
    return trimRecordLru(next, maxEntries, protectedKeys);
  };

  const collectProtectedDirectoryCacheKeys = (
    state: Pick<WorkspaceStoreState, 'workspaceRoot' | 'expandedDirs'>,
    extraKeys: readonly string[] = [],
  ): Set<string> => {
    const protectedSet = new Set<string>(extraKeys);
    const activeRoot = sanitizeWorkspaceRpcRoot(state.workspaceRoot);
    if (activeRoot) {
      protectedSet.add(workspaceCacheKey(activeRoot, ''));
      for (const dir of state.expandedDirs[activeRoot] ?? []) {
        protectedSet.add(workspaceCacheKey(activeRoot, dir));
      }
    }
    for (const [expRoot, dirs] of Object.entries(state.expandedDirs)) {
      const safeExpRoot = sanitizeWorkspaceRpcRoot(expRoot);
      if (!safeExpRoot) continue;
      protectedSet.add(workspaceCacheKey(safeExpRoot, ''));
      for (const dir of dirs) {
        protectedSet.add(workspaceCacheKey(safeExpRoot, dir));
      }
    }
    return protectedSet;
  };

  const withDrafts = (nextDrafts: Record<string, FileDraftEntry>) => {
    let bounded = nextDrafts;
    const cleanKeys = Object.keys(bounded).filter((k) => {
      const d = bounded[k];
      return Boolean(d && d.saveState === 'saved' && !d.inFlight && d.draftContent === d.savedContent);
    });
    if (cleanKeys.length > MAX_CLEAN_FILE_DRAFTS) {
      bounded = { ...bounded };
      const overflow = cleanKeys.length - MAX_CLEAN_FILE_DRAFTS;
      for (let i = 0; i < overflow; i += 1) {
        delete bounded[cleanKeys[i]!];
      }
    }
    return {
      fileDrafts: bounded,
      markdownDrafts: bounded,
    };
  };

  const isMarkdownPath = (filePath: string): boolean => /\.mdx?$/i.test(filePath);

  const resolveDraftTarget = (
    root: string,
    inputPath: string,
  ): { readonly safeRoot: string; readonly normPath: string; readonly key: string } | null => {
    const safeRoot = sanitizeWorkspaceRpcRoot(root);
    if (!safeRoot) return null;
    const normPath = tryNormalizeWorkspaceRelativePath(safeRoot, inputPath);
    if (!normPath) return null;
    return { safeRoot, normPath, key: workspaceCacheKey(safeRoot, normPath) };
  };

  const isSameDirectoryEntries = (
    a: readonly DirectoryEntry__Output[] | undefined,
    b: readonly DirectoryEntry__Output[] | undefined,
  ): boolean => {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      const ea = a[i];
      const eb = b[i];
      if (
        ea.name !== eb.name ||
        ea.path !== eb.path ||
        ea.isDir !== eb.isDir ||
        ea.sizeBytes !== eb.sizeBytes ||
        ea.modTimeUnixMs !== eb.modTimeUnixMs ||
        ea.isIgnored !== eb.isIgnored ||
        ea.gitStatus !== eb.gitStatus
      ) {
        return false;
      }
    }
    return true;
  };

  const isSameGitStatus = (
    a: GetGitStatusResponse__Output | null | undefined,
    b: GetGitStatusResponse__Output | null | undefined,
  ): boolean => {
    if (a === b) return true;
    if (!a || !b) return false;
    if (
      a.isGitRepo !== b.isGitRepo ||
      a.branch !== b.branch ||
      a.headCommit !== b.headCommit ||
      a.ahead !== b.ahead ||
      a.behind !== b.behind ||
      a.dirty !== b.dirty ||
      a.changes.length !== b.changes.length
    ) {
      return false;
    }
    for (let i = 0; i < a.changes.length; i += 1) {
      const ca = a.changes[i];
      const cb = b.changes[i];
      if (
        ca.path !== cb.path ||
        ca.status !== cb.status ||
        ca.staged !== cb.staged ||
        ca.oldPath !== cb.oldPath ||
        ca.additions !== cb.additions ||
        ca.deletions !== cb.deletions ||
        ca.hasStats !== cb.hasStats ||
        ca.isBinary !== cb.isBinary ||
        ca.stagedAdditions !== cb.stagedAdditions ||
        ca.stagedDeletions !== cb.stagedDeletions ||
        ca.hasStagedStats !== cb.hasStagedStats ||
        ca.stagedIsBinary !== cb.stagedIsBinary
      ) {
        return false;
      }
    }
    return true;
  };

  const collectOpenFileWatchDirs = (safeRoot: string): string[] => {
    const dirs: string[] = [];
    for (const pane of useUiStore.getState().panes) {
      for (const tab of pane.openFileTabs) {
        if (tab.isExternal || tab.root === EXTERNAL_WORKSPACE_ROOT) continue;
        if (tab.root && sanitizeWorkspaceRpcRoot(tab.root) !== safeRoot) continue;
        const parent = parentDirectory(tab.path);
        if (parent) dirs.push(parent);
      }
      const selectedIsExternal =
        Boolean(pane.selectedItemPath) &&
        pane.openFileTabs.some(
          (tab) =>
            (tab.isExternal || tab.root === EXTERNAL_WORKSPACE_ROOT) &&
            tab.path === pane.selectedItemPath,
        );
      if (
        pane.selectedItemPath &&
        !selectedIsExternal &&
        pane.activeTab === 'files' &&
        !pane.activePluginTabId
      ) {
        const norm = tryNormalizeWorkspaceRelativePath(safeRoot, pane.selectedItemPath);
        if (norm) {
          const parent = parentDirectory(norm);
          if (parent) dirs.push(parent);
        }
      }
    }
    return dirs;
  };

  const collectAutoSubdirWatchDirs = (safeRoot: string): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    const add = (dir: string) => {
      if (!dir || dir === '.' || seen.has(dir)) return;
      seen.add(dir);
      out.push(dir);
    };
    // 1. 纳入当前 Git 变更文件所在父目录（收敛上限 24，避免 macOS kqueue 单仓瞬开数百 FD，BUG 0202）。
    const gs = get().gitStatusByRoot[safeRoot];
    if (gs?.changes) {
      for (const ch of gs.changes) {
        const p = parentDirectory(ch.path);
        if (p) add(p);
        if (out.length >= 24) break;
      }
    }
    // 2. 纳入根目录缓存中非忽略的直接一级子目录（收敛上限 16，已展开目录由 dirs 独立精准覆盖，BUG 0202）。
    const rootEntries = get().directoryCache[workspaceCacheKey(safeRoot, '')];
    if (rootEntries) {
      let topCount = 0;
      for (const entry of rootEntries) {
        if (!entry.isDir || entry.isIgnored) continue;
        if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === 'target' || entry.name === 'dist' || entry.name === 'build') {
          continue;
        }
        add(entry.path);
        topCount += 1;
        if (topCount >= 16) break;
      }
    }
    return out;
  };

  const currentWsNodeId = () => {
    const active = get().activeNodeId;
    return active && active !== 'default' ? active : resolveWorkspaceNodeId();
  };
  const scopedClient = (nodeId?: string | null) => getScopedWorkspaceClient(nodeId ?? currentWsNodeId());

  const MAX_HOME_EXPLICIT_WATCH_DIRS = 16;
  const failedWatchDirsByKey = new Set<string>();

  const isNodeHomeWorkspaceRoot = (safeRoot: string, nodeId?: string): boolean => {
    const cleanRoot = safeRoot.trim().replace(/[\\/]+$/, '');
    if (!cleanRoot) return false;
    const conn = useConnectionStore.getState();
    const homeDir = resolveNodeHomeDir(conn, nodeId ?? currentWsNodeId())
      .trim()
      .replace(/[\\/]+$/, '');
    if (!homeDir) return false;
    return cleanRoot === homeDir;
  };

  const scheduleWatchRegistration = (safeRoot: string, dirs: readonly string[]) => {
    const targetNodeId = currentWsNodeId();
    const watchKey = `${targetNodeId}::${safeRoot}`;
    clearTimeout(watches.get(watchKey));
    if (unsupportedWatchRoots.has(watchKey)) return;
    const epoch = generation;
    const isHomeRoot = isNodeHomeWorkspaceRoot(safeRoot, targetNodeId);
    let relativeDirs: string[];
    if (isHomeRoot) {
      // design/0102：Home 根目录浏览严禁自动预监听顶层子目录（防 macOS TCC 弹窗风暴），
      // 过滤已报错子路径并将显式展开目录上限钳制为 16 个，且严格关闭 includeGitDir。
      const filteredExplicit = [...new Set(dirs.filter(Boolean))].filter(
        (dir) => !failedWatchDirsByKey.has(`${targetNodeId}::${workspaceCacheKey(safeRoot, dir)}`),
      );
      relativeDirs = filteredExplicit.slice(-MAX_HOME_EXPLICIT_WATCH_DIRS);
    } else {
      relativeDirs = [
        ...new Set([
          ...dirs,
          ...collectOpenFileWatchDirs(safeRoot),
          ...collectAutoSubdirWatchDirs(safeRoot),
        ].filter(Boolean)),
      ];
    }
    const nextWatchRevision = () => {
      watchSubscriptionRev += 1;
      return String(watchSubscriptionRev);
    };
    const lockedClient = scopedClient(targetNodeId);
    watches.set(watchKey, setTimeout(() => {
      watches.delete(watchKey);
      if (typeof lockedClient.watchWorkspaceDirs !== 'function') return;
      void lockedClient.watchWorkspaceDirs({
        workspaceRoot: safeRoot,
        relativeDirs: ['', ...relativeDirs],
        includeGitDir: !isHomeRoot,
        subscriptionId: WORKSPACE_WATCH_SUBSCRIPTION_ID,
        subscriptionRevision: nextWatchRevision(),
      }).then(({ workspaceRoot }) => {
        if (generation === epoch && currentWsNodeId() === targetNodeId) {
          activeWatchedRoots.add(watchKey);
          if (workspaceRoot) activeWatchedRoots.add(`${targetNodeId}::${workspaceRoot}`);
          get().rememberCanonicalRoot(safeRoot, workspaceRoot);
        }
      }).catch((error: unknown) => {
        if (generation !== epoch) return;
        if (isUnimplemented(error)) unsupportedWatchRoots.add(watchKey);
        else console.warn('工作区目录监听注册失败', error);
      });
    }, 50));
  };

  const isLexicalDirTarget = (rawPath: string): boolean => {
    const clean = rawPath.trim().split('#')[0].split('?')[0].trim();
    if (!clean) return false;
    if (clean === '.' || clean === '..' || /[\\/]$/.test(clean)) return true;
    const parts = clean.split(/[\\/]/);
    const last = parts[parts.length - 1];
    return last === '.' || last === '..';
  };

  // BUG 0114：移除硬编码 11 个无扩展名文件白名单猜测，凡无显式扩展名且不带行号的路径一律交由 Daemon 目录查询权威判定。
  const isAmbiguousExtensionlessFileCandidate = (rawPath: string, relativePath: string): boolean => {
    if (/(?::\d+|#L\d+)/i.test(rawPath)) return false;
    const baseName = relativePath.split('/').pop() ?? '';
    if (!baseName) return false;
    const hasExtension = /\.[A-Za-z0-9_-]{1,16}$/.test(baseName) && !baseName.startsWith('.');
    return !hasExtension;
  };

  const resolveRightSideTarget = (
    rawPath: string,
    options: OpenRightSideFileOptions | undefined,
    allowRoot: boolean,
  ): {
    readonly resolution: WorkspacePathResolution;
    readonly session: ReturnType<typeof useSessionStore.getState>['view']['session'];
    readonly effectiveRoot: string;
  } => {
    const session = useSessionStore.getState().view.session;
    const projectCtx = getProjectPathContextSnapshot(session, get().workspaceRoot);
    const effectiveRoot = sanitizeWorkspaceRpcRoot(
      options?.workspaceRoot || projectCtx.focusWorkspaceRoot || get().workspaceRoot,
    );
    const resolution = resolveWorkspacePathTarget({
      rawPath,
      workspaceRoot: effectiveRoot,
      baseDir: options?.baseDir,
      mounts: projectCtx.mounts,
      activeMount: projectCtx.activeMount,
      projectionDirs: projectCtx.projectionDirs,
      registeredRepos: projectCtx.registeredRepos,
      allowRoot,
    });
    return { resolution, session, effectiveRoot };
  };

  const expandAncestorsAndReveal = (root: string, relativePath: string) => {
    const safeRoot = sanitizeWorkspaceRpcRoot(root);
    if (!safeRoot || !relativePath) return;
    const parts = relativePath.split('/').filter(Boolean);
    const ancestors = parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join('/'));
    const existingExpanded = new Set(get().expandedDirs[safeRoot] ?? []);
    const collapsedAncestors = ancestors.filter((dir) => !existingExpanded.has(dir));
    if (ancestors.length > 0) {
      get().setExpandedDirs(safeRoot, [...existingExpanded, ...ancestors]);
    }
    revealNonce += 1;
    set({
      revealFileRequest: {
        root: safeRoot,
        path: relativePath,
        nonce: revealNonce,
        collapsedAncestors,
      },
    });
  };

  // 切换工作区时仅回收当前节点的旧工作区监听句柄，绝不干扰并发池中其他在线节点的监听。
  const releaseInactiveWatches = (keepRoots: ReadonlySet<string>) => {
    const targetNodeId = currentWsNodeId();
    const prefix = `${targetNodeId}::`;
    const canonicalRoots = get().canonicalRoots;
    const isKept = (root: string) => keepRoots.has(root) || (canonicalRoots[root] ? keepRoots.has(canonicalRoots[root]) : false);
    for (const [watchKey, timer] of watches) {
      if (!watchKey.startsWith(prefix)) continue;
      const root = watchKey.slice(prefix.length);
      if (!isKept(root)) {
        clearTimeout(timer);
        watches.delete(watchKey);
      }
    }
    const lockedClient = scopedClient(targetNodeId);
    for (const watchKey of [...activeWatchedRoots]) {
      if (!watchKey.startsWith(prefix)) continue;
      const root = watchKey.slice(prefix.length);
      if (isKept(root)) continue;
      activeWatchedRoots.delete(watchKey);
      if (unsupportedWatchRoots.has(watchKey)) continue;
      watchSubscriptionRev += 1;
      void lockedClient.watchWorkspaceDirs({
        workspaceRoot: root,
        relativeDirs: [],
        includeGitDir: false,
        subscriptionId: WORKSPACE_WATCH_SUBSCRIPTION_ID,
        subscriptionRevision: String(watchSubscriptionRev),
      }).catch(() => {});
    }
  };

  const version = (versions: Map<string, number>, key: string) => versions.get(key) ?? 0;
  const bump = (versions: Map<string, number>, key: string) => {
    versions.set(key, version(versions, key) + 1);
  };

  const invalidateDiffs = (root: string, paths?: readonly string[]) => {
    contentsQueue.invalidate(root, paths);
    const cache = { ...get().fileDiffCache };
    const prefix = `${root}::`;
    for (const key of new Set([...Object.keys(cache), ...diffRequests.keys()])) {
      if (!key.startsWith(prefix)) continue;
      const path = key.slice(prefix.length).replace(/^(staged|unstaged)::/, '');
      if (paths && !paths.includes(path)) continue;
      delete cache[key];
      diffRequests.delete(key);
      diffScheduler.cancel(key);
    }
    set({ fileDiffCache: cache });
  };

  const GIT_WRITE_TIMEOUT_MS = 25_000;
  const DRAFT_SAVE_TIMEOUT_MS = 15_000;
  const LEAVE_GUARD_FLUSH_TIMEOUT_MS = 6_000;

  const withBudgetTimeout = <T>(
    promise: Promise<T>,
    timeoutMs: number,
    message: string,
  ): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    });
    return Promise.race([promise, timeoutPromise]).finally(() => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    });
  };

  const applyGitMutation = async <T extends { status: GetGitStatusResponse__Output | null }>(
    root: string, run: () => Promise<T>, paths?: readonly string[],
  ): Promise<T> => {
    if (get().gitCapabilities.supportsStageCommitRpc === false) {
      throw new Error('当前 Daemon 版本不支持 Git 写操作');
    }
    const epoch = generation;
    try {
      const response = await withBudgetTimeout(
        run(),
        GIT_WRITE_TIMEOUT_MS,
        'Git 操作等待响应超时，请稍后刷新核对最新状态',
      );
      if (generation !== epoch) return response;
      bump(gitVersions, root);
      const relatedPaths = paths?.length ? new Set(paths) : undefined;
      if (relatedPaths) {
        const changes = [...(get().gitStatusByRoot[root]?.changes ?? []), ...(response.status?.changes ?? [])];
        for (const change of changes) {
          if (change.oldPath && (paths?.includes(change.path) || paths?.includes(change.oldPath))) {
            relatedPaths.add(change.path);
            relatedPaths.add(change.oldPath);
          }
        }
      }
      invalidateDiffs(root, relatedPaths ? [...relatedPaths] : undefined);
      set((prev) => ({
        gitCapabilities: { ...prev.gitCapabilities, supportsStageCommitRpc: true },
        ...(response.status && {
          gitStatusByRoot: upsertRecordLru(
            prev.gitStatusByRoot,
            root,
            response.status,
            MAX_GIT_STATUS_ROOTS,
            new Set(
              [root, prev.workspaceRoot, prev.gitTargetRoot, prev.gitStatusRoot].filter(
                (item): item is string => Boolean(item),
              ),
            ),
          ),
          ...((!prev.gitStatusRoot || prev.gitStatusRoot === root) && {
            gitStatusRoot: root, gitStatus: response.status, loadingGit: false,
          }),
        }),
      }));
      if (!response.status) await get().loadWorkspaceGit(root);
      return response;
    } catch (error) {
      if (generation === epoch && isUnimplemented(error)) {
        set((prev) => ({ gitCapabilities: { ...prev.gitCapabilities, supportsStageCommitRpc: false } }));
      }
      throw error;
    }
  };

  // 同一仓库的写操作按提交顺序处理，旧响应不会覆盖下一次操作的状态。
  const mutateGit = <T extends { status: GetGitStatusResponse__Output | null }>(
    root: string, run: () => Promise<T>, paths?: readonly string[],
  ): Promise<T> => {
    const epoch = generation;
    const prior = gitWrites.get(root) ?? Promise.resolve();
    const request = prior.catch(() => {}).then(() => {
      if (generation !== epoch) throw new Error('工作区已切换');
      return applyGitMutation(root, run, paths);
    }).finally(() => {
      if (gitWrites.get(root) === request) gitWrites.delete(root);
    });
    gitWrites.set(root, request);
    return request;
  };

  const clearFilePreviewEvictionTimer = () => {
    if (filePreviewEvictionTimer !== null) {
      clearTimeout(filePreviewEvictionTimer);
      filePreviewEvictionTimer = null;
      filePreviewScheduledAt = null;
    }
  };

  const collectRootAliases = (root: string): string[] => {
    const safeRoot = sanitizeWorkspaceRpcRoot(root);
    if (!safeRoot) return [];
    const canonicalRoots = get().canonicalRoots;
    const canonical = canonicalRoots[safeRoot] || safeRoot;
    const roots = new Set<string>([safeRoot, canonical]);
    for (const [alias, target] of Object.entries(canonicalRoots)) {
      if (target === safeRoot || target === canonical) {
        roots.add(alias);
      }
    }
    return [...roots];
  };

  const getActiveVisibleFilePreviewKeys = (): Set<string> => {
    const activeKeys = new Set<string>();
    const currentWorkspaceRoot = sanitizeWorkspaceRpcRoot(get().workspaceRoot);
    const uiState = useUiStore.getState();
    const inlineDetailActive = isRightBaseInlineDetail(uiState);
    for (const pane of uiState.panes) {
      if (
        (!pane.sheetOpen && !inlineDetailActive) ||
        pane.activeTab !== 'files' ||
        pane.activePluginTabId ||
        !pane.selectedItemPath
      ) {
        continue;
      }
      const selectedPath = pane.selectedItemPath;
      const matchedTab =
        pane.openFileTabs.find(
          (tab) =>
            tab.path === selectedPath &&
            (!pane.selectedItemRoot || tab.root === pane.selectedItemRoot),
        ) ?? pane.openFileTabs.find((tab) => tab.path === selectedPath);
      if (
        matchedTab &&
        (matchedTab.isExternal || matchedTab.root === EXTERNAL_WORKSPACE_ROOT)
      ) {
        activeKeys.add(externalFileCacheKey(selectedPath));
        const forwardAlias = externalPathAliases.get(selectedPath);
        if (forwardAlias) activeKeys.add(externalFileCacheKey(forwardAlias));
        for (const [rawAlias, resolvedAlias] of externalPathAliases.entries()) {
          if (resolvedAlias === selectedPath || (forwardAlias && resolvedAlias === forwardAlias)) {
            activeKeys.add(externalFileCacheKey(rawAlias));
          }
        }
        continue;
      }
      const tabRoot = sanitizeWorkspaceRpcRoot(
        matchedTab?.root || pane.selectedItemRoot || currentWorkspaceRoot,
      );
      if (tabRoot) {
        for (const rootCandidate of collectRootAliases(tabRoot)) {
          const norm = tryNormalizeWorkspaceRelativePath(rootCandidate, selectedPath);
          if (norm) {
            activeKeys.add(workspaceCacheKey(rootCandidate, norm));
          }
        }
      }
    }
    for (const [key, draft] of Object.entries(get().fileDrafts)) {
      if (draft.inFlight || draft.saveState !== 'saved') {
        activeKeys.add(key);
      }
    }
    return activeKeys;
  };

  const getActiveVisibleDiffKeys = (): Set<string> => {
    const activeKeys = new Set<string>();
    const currentWorkspaceRoot = sanitizeWorkspaceRpcRoot(get().workspaceRoot);
    const uiState = useUiStore.getState();
    const inlineDetailActive = isRightBaseInlineDetail(uiState);
    for (const pane of uiState.panes) {
      if ((!pane.sheetOpen && !inlineDetailActive) || pane.activePluginTabId || !pane.selectedItemPath) {
        continue;
      }
      if (pane.activeTab === 'files' && pane.fsViewMode === 'diff') {
        const selectedPath = pane.selectedItemPath;
        const matchedTab =
          pane.openFileTabs.find(
            (tab) =>
              tab.path === selectedPath &&
              (!pane.selectedItemRoot || tab.root === pane.selectedItemRoot),
          ) ?? pane.openFileTabs.find((tab) => tab.path === selectedPath);
        if (matchedTab && (matchedTab.isExternal || matchedTab.root === EXTERNAL_WORKSPACE_ROOT)) {
          continue;
        }
        const tabRoot = sanitizeWorkspaceRpcRoot(
          matchedTab?.root || pane.selectedItemRoot || currentWorkspaceRoot,
        );
        if (tabRoot) {
          for (const rootCandidate of collectRootAliases(tabRoot)) {
            const norm = tryNormalizeWorkspaceRelativePath(rootCandidate, selectedPath);
            if (norm) {
              activeKeys.add(fileDiffKey(rootCandidate, norm, false));
              activeKeys.add(fileDiffKey(rootCandidate, norm, true));
            }
          }
        }
      }
    }
    return activeKeys;
  };

  const scheduleFilePreviewEviction = (referenceNow = Date.now()) => {
    const currentCache = get().filePreviewCache;
    const keys = Object.keys(currentCache);
    if (keys.length === 0) {
      filePreviewExpiresAt.clear();
      clearFilePreviewEvictionTimer();
      return;
    }
    for (const trackedKey of [...filePreviewExpiresAt.keys()]) {
      if (!(trackedKey in currentCache)) {
        filePreviewExpiresAt.delete(trackedKey);
      }
    }
    let earliestExpiresAt = Infinity;
    for (const key of keys) {
      let expiresAt = filePreviewExpiresAt.get(key);
      if (expiresAt === undefined) {
        expiresAt = (currentCache[key].fetchedUnixMs || referenceNow) + FILE_PREVIEW_IDLE_TTL_MS;
        filePreviewExpiresAt.set(key, expiresAt);
      }
      if (expiresAt < earliestExpiresAt) {
        earliestExpiresAt = expiresAt;
      }
    }
    if (!Number.isFinite(earliestExpiresAt)) {
      clearFilePreviewEvictionTimer();
      return;
    }
    if (filePreviewEvictionTimer !== null && filePreviewScheduledAt === earliestExpiresAt) {
      return;
    }
    clearFilePreviewEvictionTimer();
    const delayMs = Math.max(1, earliestExpiresAt - referenceNow);
    filePreviewScheduledAt = earliestExpiresAt;
    const epoch = generation;
    const timer = setTimeout(() => {
      filePreviewEvictionTimer = null;
      filePreviewScheduledAt = null;
      if (generation !== epoch) return;
      get().pruneExpiredFilePreviews(Date.now());
    }, delayMs);
    if (
      typeof timer === 'object' &&
      timer !== null &&
      'unref' in timer &&
      typeof (timer as { unref?: unknown }).unref === 'function'
    ) {
      (timer as { unref: () => void }).unref();
    }
    filePreviewEvictionTimer = timer;
  };

  const upsertBoundedFilePreviewCache = (
    prevCache: Record<string, CachedFilePreview>,
    key: string,
    preview: CachedFilePreview,
    now = Date.now(),
  ): Record<string, CachedFilePreview> => {
    const cache = { ...prevCache };
    if (cache[key]?.binaryObjectUrl && cache[key].binaryObjectUrl !== preview.binaryObjectUrl) {
      URL.revokeObjectURL(cache[key].binaryObjectUrl);
    }
    delete cache[key];
    cache[key] = preview;
    filePreviewExpiresAt.set(key, now + FILE_PREVIEW_IDLE_TTL_MS);
    const cacheKeys = Object.keys(cache);
    if (cacheKeys.length > FILE_PREVIEW_LIMIT) {
      // BUG 0175: 淘汰旧预览时严格跳过当前正在可见阅读或存在未落盘脏改的文件，防止视图重载跳顶。
      const activeVisiblePreviewKeys = getActiveVisibleFilePreviewKeys();
      let size = cacheKeys.length;
      for (const candidateKey of cacheKeys) {
        if (size <= FILE_PREVIEW_LIMIT) break;
        if (candidateKey === key || activeVisiblePreviewKeys.has(candidateKey)) continue;
        const url = cache[candidateKey]?.binaryObjectUrl;
        if (url) URL.revokeObjectURL(url);
        delete cache[candidateKey];
        filePreviewExpiresAt.delete(candidateKey);
        size -= 1;
      }
    }
    return cache;
  };

  const usePreview = (key: string, preview: CachedFilePreview) => {
    const now = Date.now();
    const cache = upsertBoundedFilePreviewCache(get().filePreviewCache, key, preview, now);
    set({ filePreviewCache: cache });
    scheduleFilePreviewEviction(now);
    return preview;
  };

  const readCachedFilePage = async (params: {
    readonly versionScope: string;
    readonly cacheKey: string;
    readonly previewPath: string;
    readonly allowImage: boolean;
    readonly offsetBytes?: number;
    readonly append: boolean;
    readonly force: boolean;
    readonly markWorkspaceFsRpc: boolean;
    readonly rpcCall: (offsetBytes: number) => Promise<{
      readonly textContent: string;
      readonly binaryData?: Uint8Array;
      readonly totalBytes: number;
      readonly truncated: boolean;
      readonly isBinary: boolean;
      readonly detectedMime: string;
      readonly sha256: string;
      readonly resolvedPath?: string;
    }>;
    readonly resolveCanonicalTarget?: (resolvedPath?: string) => {
      readonly canonicalPath: string;
      readonly cacheKey: string;
    };
    readonly onCanonicalResolved?: (canonicalPath: string) => void;
    readonly shouldSkipCommit?: () => boolean;
    readonly retryFn: () => Promise<CachedFilePreview | null>;
  }): Promise<CachedFilePreview | null> => {
    const {
      versionScope,
      cacheKey,
      previewPath,
      allowImage,
      offsetBytes,
      append,
      force,
      markWorkspaceFsRpc,
      rpcCall,
      resolveCanonicalTarget,
      onCanonicalResolved,
      shouldSkipCommit,
      retryFn,
    } = params;
    const now = Date.now();
    let cached = get().filePreviewCache[cacheKey];
    if (!force && !append && !offsetBytes && cached && (!allowImage || cached.requestedImage)) {
      const expiresAt = filePreviewExpiresAt.get(cacheKey);
      if (expiresAt !== undefined && now >= expiresAt) {
        get().pruneExpiredFilePreviews(now);
        cached = get().filePreviewCache[cacheKey];
      }
      if (cached && (!allowImage || cached.requestedImage)) {
        return usePreview(cacheKey, cached);
      }
    }
    const epoch = generation;
    const revision = version(readVersions, versionScope);
    const current = () => generation === epoch && version(readVersions, versionScope) === revision;
    const offset = append && cached ? offsetBytes ?? cached.nextOffsetBytes ?? 0 : offsetBytes ?? 0;
    if (append && cached && cached.nextOffsetBytes !== undefined && offset !== cached.nextOffsetBytes) {
      throw new Error('文件预览分段偏移已失效');
    }
    let data;
    try {
      data = await rpcCall(offset);
    } catch (error) {
      if (isUnimplemented(error)) {
        if (markWorkspaceFsRpc) {
          if (current()) set({ supportsFsRpc: false });
          return null;
        }
        throw new Error('当前后台服务版本暂不支持读取外部文件，请升级并重启后台服务后重试');
      }
      throw error;
    }
    if (!current()) return null;
    if (append && cached && get().filePreviewCache[cacheKey] !== cached) {
      return get().filePreviewCache[cacheKey] ?? null;
    }
    if (append && cached && (cached.sha256 !== data.sha256 || data.isBinary)) {
      const cache = { ...get().filePreviewCache };
      delete cache[cacheKey];
      filePreviewExpiresAt.delete(cacheKey);
      if (cached.binaryObjectUrl) URL.revokeObjectURL(cached.binaryObjectUrl);
      set({ filePreviewCache: cache });
      scheduleFilePreviewEviction();
      return retryFn();
    }
    const nextResolvedPath = data.resolvedPath || cached?.resolvedPath;
    if (
      force &&
      !append &&
      !offset &&
      cached &&
      cached.sha256 === data.sha256 &&
      cached.totalBytes === data.totalBytes &&
      Boolean(cached.requestedImage) === allowImage &&
      cached.resolvedPath === nextResolvedPath
    ) {
      const touchNow = Date.now();
      filePreviewExpiresAt.set(cacheKey, touchNow + FILE_PREVIEW_IDLE_TTL_MS);
      if (markWorkspaceFsRpc && get().supportsFsRpc !== true) set({ supportsFsRpc: true });
      scheduleFilePreviewEviction(touchNow);
      return cached;
    }
    const textContent = (append && offset === cached?.nextOffsetBytes ? cached.textContent : '') + data.textContent;
    const binaryObjectUrl =
      allowImage && (!offset || append)
        ? createPreviewUrl(
            data.detectedMime,
            data.binaryData ?? new Uint8Array(),
            offset === 0 || append ? textContent : '',
            data.truncated,
          )
        : undefined;
    const canonicalTarget = resolveCanonicalTarget?.(nextResolvedPath);
    const canonicalPath = canonicalTarget?.canonicalPath ?? previewPath;
    const finalCacheKey = canonicalTarget?.cacheKey ?? cacheKey;
    const loadedFromStart = append
      ? Boolean(cached?.loadedFromStart) && offset === cached?.nextOffsetBytes
      : offset === 0;
    const preview: CachedFilePreview = {
      path: canonicalPath,
      ...(nextResolvedPath ? { resolvedPath: nextResolvedPath } : {}),
      textContent,
      binaryObjectUrl,
      totalBytes: data.totalBytes,
      detectedMime: data.detectedMime,
      isBinary: data.isBinary,
      truncated: data.truncated,
      sha256: data.sha256,
      fetchedUnixMs: Date.now(),
      nextOffsetBytes: offset + new TextEncoder().encode(data.textContent).byteLength,
      requestedImage: allowImage,
      loadedFromStart,
    };
    if (markWorkspaceFsRpc) set({ supportsFsRpc: true });
    if (shouldSkipCommit?.()) return get().filePreviewCache[finalCacheKey] ?? preview;
    if (offset && !append) return preview;
    if (finalCacheKey !== cacheKey) {
      const stale = get().filePreviewCache[cacheKey];
      if (stale) {
        const nextCache = { ...get().filePreviewCache };
        if (stale.binaryObjectUrl && stale.binaryObjectUrl !== binaryObjectUrl) {
          URL.revokeObjectURL(stale.binaryObjectUrl);
        }
        delete nextCache[cacheKey];
        filePreviewExpiresAt.delete(cacheKey);
        set({ filePreviewCache: nextCache });
      }
    }
    const stored = usePreview(finalCacheKey, preview);
    onCanonicalResolved?.(canonicalPath);
    return stored;
  };

  return {
    activeNodeId: 'default',
    byNode: {},
    ...createEmptyWorkspaceNodeBucket(),

    setWorkspaceRoot: (workspaceRoot) => {
      const safeRoot = sanitizeWorkspaceRpcRoot(workspaceRoot);
      const prevRoot = get().workspaceRoot;
      set({ workspaceRoot: safeRoot });
      if (prevRoot !== safeRoot && (Boolean(prevRoot) || activeWatchedRoots.size > 0 || watches.size > 0)) {
        const keep = new Set<string>();
        if (safeRoot) keep.add(safeRoot);
        const gitTarget = get().gitTargetRoot;
        if (gitTarget) keep.add(gitTarget);
        releaseInactiveWatches(keep);
      }
      if (safeRoot) {
        get().ensureWorkspaceWatch(safeRoot);
      }
    },

    ensureWorkspaceWatch: (workspaceRoot, options) => {
      const safeRoot = sanitizeWorkspaceRpcRoot(workspaceRoot);
      const watchKey = `${currentWsNodeId()}::${safeRoot}`;
      if (!safeRoot || unsupportedWatchRoots.has(watchKey)) return;
      if (!options?.force && (activeWatchedRoots.has(watchKey) || watches.has(watchKey))) return;
      scheduleWatchRegistration(safeRoot, get().expandedDirs[safeRoot] ?? []);
    },

    unwatchWorkspaceRoot: (workspaceRoot) => {
      const safeRoot = sanitizeWorkspaceRpcRoot(workspaceRoot);
      if (!safeRoot) return;
      const targetNodeId = currentWsNodeId();
      const watchKey = `${targetNodeId}::${safeRoot}`;
      const timer = watches.get(watchKey);
      if (timer !== undefined) {
        clearTimeout(timer);
        watches.delete(watchKey);
      }
      if (!activeWatchedRoots.has(watchKey)) return;
      activeWatchedRoots.delete(watchKey);
      if (unsupportedWatchRoots.has(watchKey)) return;
      const lockedClient = scopedClient(targetNodeId);
      if (typeof lockedClient.watchWorkspaceDirs !== 'function') return;
      watchSubscriptionRev += 1;
      void lockedClient.watchWorkspaceDirs({
        workspaceRoot: safeRoot,
        relativeDirs: [],
        includeGitDir: false,
        subscriptionId: WORKSPACE_WATCH_SUBSCRIPTION_ID,
        subscriptionRevision: String(watchSubscriptionRev),
      }).catch(() => {});
    },

    rearmWorkspaceWatches: () => {
      const targetNodeId = currentWsNodeId();
      const prefix = `${targetNodeId}::`;
      const roots = new Set<string>();
      for (const watchKey of [...activeWatchedRoots]) {
        if (watchKey.startsWith(prefix)) {
          roots.add(watchKey.slice(prefix.length));
          activeWatchedRoots.delete(watchKey);
        }
      }
      const currentRoot = sanitizeWorkspaceRpcRoot(get().workspaceRoot);
      if (currentRoot) roots.add(currentRoot);
      const gitTarget = sanitizeWorkspaceRpcRoot(get().gitTargetRoot);
      if (gitTarget) roots.add(gitTarget);
      for (const pane of useUiStore.getState().panes) {
        for (const tab of pane.openFileTabs) {
          if (tab.isExternal || tab.root === EXTERNAL_WORKSPACE_ROOT) continue;
          const tabRoot = sanitizeWorkspaceRpcRoot(tab.root);
          if (tabRoot) roots.add(tabRoot);
        }
      }
      for (const root of roots) {
        scheduleWatchRegistration(root, get().expandedDirs[root] ?? []);
      }
    },

    revalidateWorkspaceFiles: async (workspaceRoot, activePaths = [], options) => {
      const safeRoot = sanitizeWorkspaceRpcRoot(workspaceRoot);
      if (!safeRoot) return;
      get().ensureWorkspaceWatch(safeRoot);

      const expanded = get().expandedDirs[safeRoot] ?? [];
      const dirsToRefresh = new Set<string>(['', ...expanded]);
      for (const filePath of activePaths) {
        const norm = tryNormalizeWorkspaceRelativePath(safeRoot, filePath);
        if (!norm) continue;
        const parent = parentDirectory(norm);
        if (parent) dirsToRefresh.add(parent);
      }

      const rootPrefix = `${safeRoot}::`;
      const clearRootMentions = () => {
        set((prev) => {
          const hasMentions = Object.keys(prev.mentionsCache).some((k) => k.startsWith(rootPrefix));
          if (!hasMentions) return prev;
          return {
            mentionsCache: Object.fromEntries(
              Object.entries(prev.mentionsCache).filter(([k]) => !k.startsWith(rootPrefix)),
            ),
          };
        });
      };

      if (options?.clearMentions) {
        clearRootMentions();
      }

      const beforeRefs = new Map<string, readonly DirectoryEntry__Output[] | undefined>();
      const tasks: Promise<unknown>[] = [];
      const lockedClient = scopedClient();
      if (typeof lockedClient.listDirectory === 'function') {
        for (const dir of dirsToRefresh) {
          const cacheKey = workspaceCacheKey(safeRoot, dir);
          if (dir === '' || expanded.includes(dir) || get().directoryCache[cacheKey]) {
            beforeRefs.set(cacheKey, get().directoryCache[cacheKey]);
            tasks.push(get().loadDirectory(safeRoot, dir, true, { force: true }).catch(() => []));
          }
        }
      }

      const uniqueFiles = new Set<string>();
      for (const filePath of activePaths) {
        const norm = tryNormalizeWorkspaceRelativePath(safeRoot, filePath);
        if (norm) uniqueFiles.add(norm);
      }
      if (typeof lockedClient.readWorkspaceFile === 'function') {
        for (const filePath of uniqueFiles) {
          const cacheKey = workspaceCacheKey(safeRoot, filePath);
          if (get().markdownDrafts[cacheKey]?.inFlight) continue;
          const cached = get().filePreviewCache[cacheKey];
          const isImage = /\.(?:svg|png|jpe?g|gif|webp|ico)$/i.test(filePath);
          tasks.push(
            get()
              .readWorkspaceFile(safeRoot, filePath, {
                allowImage: cached?.requestedImage ?? isImage,
                force: true,
              })
              .catch(() => null),
          );
        }
      }

      await Promise.allSettled(tasks);

      if (!options?.clearMentions && beforeRefs.size > 0) {
        const afterCache = get().directoryCache;
        let anyDirectoryChanged = false;
        for (const [cacheKey, prevRef] of beforeRefs) {
          if (afterCache[cacheKey] !== prevRef) {
            anyDirectoryChanged = true;
            break;
          }
        }
        if (anyDirectoryChanged) {
          clearRootMentions();
        }
      }
    },

    rememberCanonicalRoot: (root, canonicalRoot) => {
      if (root && canonicalRoot && get().canonicalRoots[root] !== canonicalRoot) {
        set((prev) => ({ canonicalRoots: { ...prev.canonicalRoots, [root]: canonicalRoot } }));
      }
    },

    loadWorkspaceGit: async (workspaceRoot, options) => {
      const state = get();
      const targetRoot = sanitizeWorkspaceRpcRoot(workspaceRoot ?? state.gitTargetRoot ?? state.workspaceRoot);
      const foreground = !options?.background && (!state.gitTargetRoot || state.gitTargetRoot === targetRoot);
      if (!targetRoot) {
        set({ gitStatusRoot: '', gitStatus: null, worktrees: [], loadingGit: false, lastError: null });
        return;
      }

      const targetNodeId = currentWsNodeId();
      const flightKey = `${targetNodeId}::${targetRoot}`;
      const existingFlight = gitInflight.get(flightKey);
      if (existingFlight && options?.silent) {
        return existingFlight;
      }

      const request = foreground ? ++gitRequest : gitRequest;
      const epoch = generation;
      const revision = version(gitVersions, flightKey);

      bump(gitReads, flightKey);
      const read = version(gitReads, flightKey);
      const hasCachedStatus = Boolean(state.gitStatusByRoot[targetRoot]);
      const showLoading = !options?.silent && !hasCachedStatus;

      if (foreground) set((prev) => ({
        workspaceRoot: prev.gitTargetRoot ? prev.workspaceRoot || targetRoot : targetRoot,
        gitStatusRoot: targetRoot,
        gitStatus: prev.gitStatusByRoot[targetRoot] ?? (prev.gitStatusRoot === targetRoot ? prev.gitStatus : null),
        worktrees: prev.gitStatusRoot === targetRoot ? prev.worktrees : [],
        loadingGit: showLoading,
        lastError: null,
      }));

      const lockedClient = scopedClient(targetNodeId);
      const task = (async () => {
        const [status, worktrees] = await Promise.allSettled([
          lockedClient.getGitStatus(targetRoot),
          foreground && typeof lockedClient.listWorktrees === 'function'
            ? lockedClient.listWorktrees(targetRoot)
            : Promise.resolve(undefined),
        ]);
        if (generation !== epoch || currentWsNodeId() !== targetNodeId) return;
        const statusCurrent = revision === version(gitVersions, flightKey) && read === version(gitReads, flightKey);
        const show = foreground && request === gitRequest;
        let newlyChangedFileDirs: string[] = [];
        let swrRefreshSlots: Array<{ path: string; staged: boolean }> = [];
        let shouldAutoRefreshHistory = false;
        set((prev) => {
          const prevCached = prev.gitStatusByRoot[targetRoot];
          const nextStatus =
            statusCurrent && status.status === 'fulfilled'
              ? isSameGitStatus(prevCached, status.value)
                ? prevCached
                : status.value
              : undefined;
          if (nextStatus?.isGitRepo) {
            const histBucket = prev.historyByRoot[targetRoot];
            if (
              histBucket &&
              loadedGitHistoryRoots.has(targetRoot) &&
              (nextStatus.headCommit !== (prevCached?.headCommit ?? '') ||
                nextStatus.branch !== (prevCached?.branch ?? '') ||
                (Boolean(nextStatus.headCommit) && histBucket.headCommit !== nextStatus.headCommit))
            ) {
              shouldAutoRefreshHistory = true;
            }
          }
          let nextDiffCache = prev.fileDiffCache;
          if (nextStatus && nextStatus !== prevCached) {
            const prevPaths = new Set((prevCached?.changes ?? []).map((c) => c.path));
            const nextPaths = new Set(nextStatus.changes.map((c) => c.path));
            const dirSet = new Set<string>();
            for (const p of nextPaths) {
              if (!prevPaths.has(p)) {
                let d = parentDirectory(p);
                dirSet.add(d);
                while (d.includes('/')) {
                  d = parentDirectory(d);
                  dirSet.add(d);
                }
                dirSet.add('');
              }
            }
            for (const p of prevPaths) {
              if (!nextPaths.has(p)) {
                dirSet.add(parentDirectory(p));
                dirSet.add('');
              }
            }
            newlyChangedFileDirs = [...dirSet];

            // BUG 0127：仅清理已不再存在于权威变更集的失效 Diff 条目；保留未变化条目避免全局刷新闪屏。
            const slotDelta = diffGitStatusSlots(prevCached, nextStatus);
            const prefix = `${targetRoot}::`;
            const isActiveDiffRoot = prev.diffActiveRoots.includes(targetRoot);
            const activeVisibleDiffKeys = getActiveVisibleDiffKeys();
            const supportsCallback = prev.gitCapabilities.supportsDiffCallback === true;
            const changedSlotKeys = new Set(
              slotDelta.changedSlots.map((slot) => `${slot.staged ? 'staged' : 'unstaged'}::${slot.path}`),
            );
            let cacheMutated = false;
            const candidateCache: Record<string, FileDiffData> = {};
            for (const [k, entry] of Object.entries(prev.fileDiffCache)) {
              if (!k.startsWith(prefix)) {
                candidateCache[k] = entry;
                continue;
              }
              const slotKey = k.slice(prefix.length);
              if (!slotDelta.liveSlotKeys.has(slotKey)) {
                // 文件已提交、还原或移出变更集：局部移除死缓存。
                cacheMutated = true;
                diffRequests.delete(k);
                diffScheduler.cancel(k);
                continue;
              }
              if (changedSlotKeys.has(slotKey) && !supportsCallback) {
                if (isActiveDiffRoot || activeVisibleDiffKeys.has(k)) {
                  // 激活查看态（Git Diff 面板或文件预览 Diff 模式）下保留旧画面做 SWR 原地刷新，杜绝闪回「正在读取差异…」。
                  candidateCache[k] = entry;
                  swrRefreshSlots.push({ path: entry.filePath, staged: entry.staged });
                } else {
                  // 非激活态且旧版 Daemon 无回调时，仅精准淘汰已变化文件的旧缓存。
                  cacheMutated = true;
                }
                continue;
              }
              candidateCache[k] = entry;
            }
            if (cacheMutated) {
              nextDiffCache = candidateCache;
            }
          }
          return {
            ...(nextStatus !== undefined && {
              ...(prev.gitStatusRoot === targetRoot && { gitStatus: nextStatus }),
              gitStatusByRoot:
                nextStatus === prevCached
                  ? prev.gitStatusByRoot
                  : upsertRecordLru(
                      prev.gitStatusByRoot,
                      targetRoot,
                      nextStatus,
                      MAX_GIT_STATUS_ROOTS,
                      new Set(
                        [targetRoot, prev.workspaceRoot, prev.gitTargetRoot, prev.gitStatusRoot].filter(
                          (item): item is string => Boolean(item),
                        ),
                      ),
                    ),
            }),
            ...(nextDiffCache !== prev.fileDiffCache && { fileDiffCache: nextDiffCache }),
            ...(show && {
              worktrees: worktrees.status === 'fulfilled' && worktrees.value ? worktrees.value : prev.worktrees,
              loadingGit: false,
              lastError: statusCurrent && status.status === 'rejected' ? String(status.reason) : null,
            }),
          };
        });
        for (const slot of swrRefreshSlots) {
          void get()
            .loadFileDiff(targetRoot, slot.path, slot.staged, { priority: 'normal', force: true })
            .catch(() => {});
        }
        if (shouldAutoRefreshHistory) {
          get().scheduleGitHistoryRefresh(targetRoot, 120);
        }
        if (newlyChangedFileDirs.length > 0 && typeof lockedClient.listDirectory === 'function') {
          const rootPrefix = `${targetRoot}::`;
          set((prev) => {
            const hasMentions = Object.keys(prev.mentionsCache).some((k) => k.startsWith(rootPrefix));
            if (!hasMentions) return prev;
            return {
              mentionsCache: Object.fromEntries(
                Object.entries(prev.mentionsCache).filter(([k]) => !k.startsWith(rootPrefix)),
              ),
            };
          });
          const expandedSet = new Set(['', ...(get().expandedDirs[targetRoot] ?? [])]);
          for (const dir of newlyChangedFileDirs) {
            if (expandedSet.has(dir) || get().directoryCache[workspaceCacheKey(targetRoot, dir)]) {
              void get().loadDirectory(targetRoot, dir, true, { force: true }).catch(() => {});
            }
          }
          scheduleWatchRegistration(targetRoot, get().expandedDirs[targetRoot] ?? []);
        }
      })().finally(() => {
        if (gitInflight.get(flightKey) === task) gitInflight.delete(flightKey);
      });
      gitInflight.set(flightKey, task);
      return task;
    },

    scheduleWorkspaceGitRefresh: (workspaceRoot, delayMs = 240, options) => {
      const state = get();
      const targetNodeId = currentWsNodeId();
      const targetRoot = sanitizeWorkspaceRpcRoot(workspaceRoot ?? state.gitTargetRoot ?? state.workspaceRoot);
      if (!targetRoot) return;
      const timerKey = `${targetNodeId}::${targetRoot}`;
      const existing = gitRefreshTimers.get(timerKey);
      if (existing) clearTimeout(existing);
      const epoch = generation;
      const timer = setTimeout(() => {
        if (gitRefreshTimers.get(timerKey) === timer) gitRefreshTimers.delete(timerKey);
        if (generation !== epoch || currentWsNodeId() !== targetNodeId) return;
        const current = get();
        const activeRoot = current.gitTargetRoot || current.gitStatusRoot || current.workspaceRoot;
        const isBackground = Boolean(options?.background) || (Boolean(activeRoot) && activeRoot !== targetRoot);
        if (isBackground && !activeWatchedRoots.has(timerKey)) return;
        void current.loadWorkspaceGit(targetRoot, { silent: true, background: isBackground });
      }, delayMs);
      gitRefreshTimers.set(timerKey, timer);
    },

    scheduleWorkspaceFilesRefresh: (workspaceRoot, delayMs = 300) => {
      const state = get();
      const targetNodeId = currentWsNodeId();
      const prefix = `${targetNodeId}::`;
      const watchedForNode = [...activeWatchedRoots]
        .filter((k) => k.startsWith(prefix))
        .map((k) => k.slice(prefix.length));
      const targets = workspaceRoot
        ? [sanitizeWorkspaceRpcRoot(workspaceRoot)].filter(Boolean)
        : [
            ...new Set([
              ...watchedForNode,
              sanitizeWorkspaceRpcRoot(state.workspaceRoot),
              sanitizeWorkspaceRpcRoot(state.gitTargetRoot ?? ''),
            ].filter(Boolean)),
          ];
      if (targets.length === 0) return;
      const epoch = generation;
      for (const targetRoot of targets) {
        const existing = filesRefreshTimers.get(targetRoot);
        if (existing) clearTimeout(existing);
        const timer = setTimeout(() => {
          if (filesRefreshTimers.get(targetRoot) === timer) filesRefreshTimers.delete(targetRoot);
          if (generation !== epoch) return;
          void get().revalidateWorkspaceFiles(targetRoot, []);
        }, delayMs);
        filesRefreshTimers.set(targetRoot, timer);
      }
    },

    completeMention: async (workspaceRoot, query, limit = 20) => {
      const safeRoot = sanitizeWorkspaceRpcRoot(workspaceRoot);
      if (!safeRoot) return [];
      const normalizedQuery = query.normalize('NFC');
      const cacheKey = `${safeRoot}::${normalizedQuery}::${limit}`;
      const epoch = generation;
      const revision = version(readVersions, safeRoot);
      const cached = get().mentionsCache[cacheKey];
      if (cached && cached.length > 0) return cached;

      const targetNodeId = currentWsNodeId();
      const candidates = await scopedClient(targetNodeId).completeMention(safeRoot, normalizedQuery, limit);
      if (generation !== epoch || currentWsNodeId() !== targetNodeId || revision !== version(readVersions, safeRoot)) return candidates;
      // BUG 0173：不永久缓存空结果 []，避免新建文件或未命中监听子目录导致后续重复搜索一直命中死空缓存。
      if (candidates.length > 0) {
        set((prev) => ({
          mentionsCache: upsertRecordLru(
            prev.mentionsCache,
            cacheKey,
            candidates,
            MAX_MENTIONS_CACHE_ENTRIES,
            new Set([cacheKey]),
          ),
        }));
      }
      return candidates;
    },

    loadSkills: async (workspaceRoot) => {
      const targetRoot = sanitizeWorkspaceRpcRoot(workspaceRoot ?? get().workspaceRoot);
      const epoch = generation;
      const reqSeq = ++skillsRequestSeq;
      const targetNodeId = currentWsNodeId();
      set({ skillsLoading: true });
      try {
        const skills = normalizeSkillList(await scopedClient(targetNodeId).listSkills(targetRoot));
        if (generation === epoch && currentWsNodeId() === targetNodeId && skillsRequestSeq === reqSeq) {
          set({ skills });
        }
        return skills;
      } catch {
        return get().skills;
      } finally {
        if (generation === epoch && currentWsNodeId() === targetNodeId && skillsRequestSeq === reqSeq) {
          set({ skillsLoading: false });
        }
      }
    },

    loadSessionSkills: async (input) => {
      const sessionId = (input.sessionId ?? '').trim();
      if (!sessionId) {
        return get().loadDraftSkills(input.workspacePath ? [input.workspacePath] : []);
      }
      const targetNodeId = currentWsNodeId();
      const epoch = generation;
      const reqSeq = ++skillsRequestSeq;
      set({ skillsLoading: true });
      try {
        const skills = normalizeSkillList(
          await scopedClient(targetNodeId).listSkills({
            sessionId,
            projectId: input.projectId || undefined,
            workspacePath: sanitizeWorkspaceRpcRoot(input.workspacePath) || undefined,
          }),
        );
        if (generation === epoch && currentWsNodeId() === targetNodeId && skillsRequestSeq === reqSeq) {
          set({ skills });
        }
        return skills;
      } catch {
        return get().skills;
      } finally {
        if (generation === epoch && currentWsNodeId() === targetNodeId && skillsRequestSeq === reqSeq) {
          set({ skillsLoading: false });
        }
      }
    },

    loadDraftSkills: async (workspaceRoots = []) => {
      const uniqueRoots = Array.from(
        new Set(workspaceRoots.map((r) => sanitizeWorkspaceRpcRoot(r)).filter(Boolean)),
      );
      const targetNodeId = currentWsNodeId();
      const epoch = generation;
      const reqSeq = ++skillsRequestSeq;
      set({ skillsLoading: true });
      try {
        const client = scopedClient(targetNodeId);
        let merged: SkillInfo__Output[] = [];
        if (uniqueRoots.length === 0) {
          merged = normalizeSkillList(await client.listSkills(''));
        } else {
          const settled = await Promise.allSettled(
            uniqueRoots.map((root) => client.listSkills(root)),
          );
          const byName = new Map<string, SkillInfo__Output>();
          let anyFulfilled = false;
          for (const res of settled) {
            if (res.status !== 'fulfilled') continue;
            anyFulfilled = true;
            for (const skill of normalizeSkillList(res.value)) {
              if (skill.name && !byName.has(skill.name)) {
                byName.set(skill.name, skill);
              }
            }
          }
          if (!anyFulfilled) {
            merged = normalizeSkillList(await client.listSkills(''));
          } else {
            merged = Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
          }
        }
        if (generation === epoch && currentWsNodeId() === targetNodeId && skillsRequestSeq === reqSeq) {
          set({ skills: merged });
        }
        return merged;
      } catch {
        return get().skills;
      } finally {
        if (generation === epoch && currentWsNodeId() === targetNodeId && skillsRequestSeq === reqSeq) {
          set({ skillsLoading: false });
        }
      }
    },

    loadSlashCommands: async (sessionId) => {
      const normalizedSessionId = sessionId.trim();
      const targetNodeId = currentWsNodeId();
      const epoch = generation;
      const reqSeq = ++slashCommandsRequestSeq;
      if (!normalizedSessionId) {
        set({ slashCommands: [], slashCommandsSessionId: '' });
        return [];
      }
      if (get().slashCommandsSessionId && get().slashCommandsSessionId !== normalizedSessionId) {
        set({ slashCommands: [], slashCommandsSessionId: normalizedSessionId });
      }
      try {
        const slashCommands = await scopedClient(targetNodeId).listCommands(normalizedSessionId);
        if (generation === epoch && currentWsNodeId() === targetNodeId && slashCommandsRequestSeq === reqSeq) {
          set({ slashCommands, slashCommandsSessionId: normalizedSessionId });
        }
        return slashCommands;
      } catch {
        return get().slashCommands;
      }
    },

    setInspectorTab: (inspectorTab) => {
      set({ inspectorTab });
    },

    selectFile: (selectedFilePath) => {
      set((prev) => ({
        selectedFilePath,
        inspectorTab: selectedFilePath ? 'diff' : prev.inspectorTab,
      }));
    },

    enqueueComposerQuote: (quote) => {
      let resolvedId = `quote-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const resolvedSessionId = (
        quote.sourceSessionId !== undefined
          ? quote.sourceSessionId
          : resolveActiveWorkspaceSessionId()
      ).trim();
      const isTerminalOrScheduleQuote =
        quote.kind === 'code' &&
        typeof quote.filePath === 'string' &&
        /^(?:terminal|schedule):\/\//i.test(quote.filePath.trim());
      let mutated = false;
      set((prev) => {
        // 同一会话反复引用/拖入同一终端或定时调度时，原地刷新为最新日志快照与行号区间（防静默丢弃或重复堆叠，Q-13）
        if (isTerminalOrScheduleQuote) {
          const existingIndex = prev.composerQuotes.findIndex(
            (item) =>
              (item.sourceSessionId ?? '').trim() === resolvedSessionId &&
              item.kind === 'code' &&
              item.filePath === quote.filePath,
          );
          if (existingIndex >= 0) {
            const existing = prev.composerQuotes[existingIndex]!;
            resolvedId = existing.id;
            mutated = true;
            const nextQuotes = [...prev.composerQuotes];
            nextQuotes[existingIndex] = {
              ...existing,
              ...quote,
              id: existing.id,
              sourceSessionId: resolvedSessionId,
            } as ComposerQuote;
            return { composerQuotes: nextQuotes };
          }
        }

        const exists = prev.composerQuotes.some((item) => {
          if ((item.sourceSessionId ?? '').trim() !== resolvedSessionId) {
            return false;
          }
          if (quote.kind === 'browser_annotation' || item.kind === 'browser_annotation') {
            return (
              quote.kind === 'browser_annotation' &&
              item.kind === 'browser_annotation' &&
              item.annotationId === quote.annotationId
            );
          }
          if (quote.kind === 'plugin_mention' || item.kind === 'plugin_mention') {
            return (
              quote.kind === 'plugin_mention' &&
              item.kind === 'plugin_mention' &&
              item.pluginId === quote.pluginId &&
              item.mentionId === quote.mentionId
            );
          }
          if (
            (quote.kind === 'review_comments' || quote.reviewIds) ||
            (item.kind === 'review_comments' || item.reviewIds)
          ) {
            const qIds = quote.kind === 'review_comments' || quote.kind === 'code' ? quote.reviewIds : undefined;
            const iIds = item.kind === 'review_comments' || item.kind === 'code' ? item.reviewIds : undefined;
            return (
              Boolean(qIds) &&
              Boolean(iIds) &&
              qIds!.length === iIds!.length &&
              qIds!.every((reviewId, index) => reviewId === iIds![index])
            );
          }
          return (
            item.filePath === quote.filePath &&
            item.startLine === quote.startLine &&
            item.endLine === quote.endLine &&
            item.kind === quote.kind
          );
        });
        if (exists) return prev;
        mutated = true;
        return {
          composerQuotes: [
            ...prev.composerQuotes,
            { ...quote, id: resolvedId, sourceSessionId: resolvedSessionId } as ComposerQuote,
          ],
        };
      });
      if (mutated) {
        syncWorkspaceDraftPayloadForSessions(get(), [resolvedSessionId]);
      }
      return resolvedId;
    },

    updateComposerQuote: (id, patch) => {
      let affectedSessionId: string | null = null;
      set((prev) => {
        let changed = false;
        const nextQuotes = prev.composerQuotes.map((item) => {
          if (item.id !== id) return item;
          if (
            item.kind === 'plugin_mention' ||
            item.kind === 'code' ||
            item.kind === 'review_comments'
          ) {
            changed = true;
            affectedSessionId = (item.sourceSessionId ?? '').trim();
            return { ...item, ...patch } as ComposerQuote;
          }
          return item;
        });
        return changed ? { composerQuotes: nextQuotes } : prev;
      });
      if (affectedSessionId !== null) {
        syncWorkspaceDraftPayloadForSessions(get(), [affectedSessionId]);
      }
    },

    removeComposerQuote: (id) => {
      let affectedSessionId: string | null = null;
      set((prev) => {
        const target = prev.composerQuotes.find((item) => item.id === id);
        if (!target) return prev;
        affectedSessionId = (target.sourceSessionId ?? '').trim();
        return {
          composerQuotes: prev.composerQuotes.filter((item) => item.id !== id),
        };
      });
      if (affectedSessionId !== null) {
        syncWorkspaceDraftPayloadForSessions(get(), [affectedSessionId]);
      }
    },

    clearComposerQuotes: (sessionId) => {
      if (sessionId === undefined) {
        const affected = get().composerQuotes.map((item) => (item.sourceSessionId ?? '').trim());
        set({ composerQuotes: [] });
        if (affected.length > 0) {
          syncWorkspaceDraftPayloadForSessions(get(), affected);
        }
        return;
      }
      const target = (sessionId ?? '').trim();
      let changed = false;
      set((prev) => {
        const next = prev.composerQuotes.filter((item) => (item.sourceSessionId ?? '').trim() !== target);
        if (next.length === prev.composerQuotes.length) return prev;
        changed = true;
        return { composerQuotes: next };
      });
      if (changed) {
        syncWorkspaceDraftPayloadForSessions(get(), [target]);
      }
    },

    openRightSideForDiff: (filePath, paneIdx = 0, options) => {
      releaseConversationEntranceImmediately();
      const ui = useUiStore.getState();
      if (!filePath || !filePath.trim()) {
        ui.openModuleInPane(paneIdx, 'git');
        set({ inspectorTab: 'diff' });
        return;
      }

      const { resolution, session, effectiveRoot } = resolveRightSideTarget(filePath, options, false);

      if (resolution.kind === 'resolved' && resolution.relativePath) {
        if (resolution.switchedMount && resolution.mountId && session?.sessionId) {
          switchSessionActiveMount(session.sessionId, resolution.mountId);
        } else if (session?.sessionId && resolution.workspaceRoot) {
          const projectCtx = getProjectPathContextSnapshot(session, get().workspaceRoot);
          const matchedMount = projectCtx.mounts.find((m) => {
            if (m.status === 'detached') return false;
            const activeRoot = sanitizeWorkspaceRpcRoot(m.activeTargetPath || m.originRootPath || '');
            const originRoot = sanitizeWorkspaceRpcRoot(m.originRootPath || '');
            return activeRoot === resolution.workspaceRoot || originRoot === resolution.workspaceRoot;
          });
          if (matchedMount && matchedMount.mountId !== projectCtx.activeMount?.mountId) {
            switchSessionActiveMount(session.sessionId, matchedMount.mountId);
          }
        }
        const currentGitTarget = sanitizeWorkspaceRpcRoot(get().gitTargetRoot || '');
        const nextGitTarget =
          currentGitTarget && currentGitTarget !== resolution.workspaceRoot
            ? null
            : get().gitTargetRoot;
        ui.openModuleInPane(paneIdx, 'git');
        set({
          gitSubView: 'changes',
          diffFilter: 'all',
          selectedDiffStaged: false,
          selectedFilePath: resolution.relativePath,
          gitTargetRoot: nextGitTarget,
          inspectorTab: 'diff',
        });
        ui.selectItemForSheet(paneIdx, resolution.relativePath);
        if (
          resolution.workspaceRoot &&
          useConnectionStore.getState().connection.status === 'connected'
        ) {
          void get()
            .loadWorkspaceGit(resolution.workspaceRoot, { silent: true })
            .catch(() => {});
        }
        return;
      }

      if (resolution.kind === 'outside_workspace') {
        // 外部文件不属于当前 Git 仓库：直接转由右侧文件预览打开，避免把绝对路径塞进 Git Diff 导致无法定位。
        if (resolution.externalPath) {
          get().openRightSideForFile(filePath, paneIdx, options);
          return;
        }
        const trimmedRel = filePath.trim().replace(/\\/g, '/').replace(/^\.\//, '');
        if (
          resolution.reason === 'no_workspace' &&
          !session?.projectId &&
          !effectiveRoot &&
          isValidWorkspaceRelativePath(trimmedRel)
        ) {
          ui.openModuleInPane(paneIdx, 'git');
          set({
            gitSubView: 'changes',
            diffFilter: 'all',
            selectedDiffStaged: false,
            selectedFilePath: trimmedRel,
            inspectorTab: 'diff',
          });
          ui.selectItemForSheet(paneIdx, trimmedRel);
          return;
        }
      }

      const fallbackRel = workspaceRelativePath(effectiveRoot, filePath.trim());
      ui.openModuleInPane(paneIdx, 'git');
      set({
        gitSubView: 'changes',
        diffFilter: 'all',
        selectedDiffStaged: false,
        selectedFilePath: fallbackRel,
        inspectorTab: 'diff',
      });
      ui.selectItemForSheet(paneIdx, fallbackRel);
    },

    openRightSideForCheckpoint: (turnId, paneIdx = 0) => {
      releaseConversationEntranceImmediately();
      const ui = useUiStore.getState();
      ui.collapsePaneSheet(paneIdx);
      ui.openModuleInPane(paneIdx, 'git');
      set({
        gitSubView: 'checkpoints',
        inspectorTab: 'checkpoints',
        selectedCheckpointTurnId: turnId?.trim() ? turnId.trim() : null,
      });
    },

    bumpCheckpointRevision: () => {
      set((prev) => ({ checkpointRevision: prev.checkpointRevision + 1 }));
    },

    openRightSideForFile: (rawFilePath, paneIdx = 0, options) => {
      releaseConversationEntranceImmediately();
      const ui = useUiStore.getState();
      if (!rawFilePath || !rawFilePath.trim()) {
        ui.openModuleInPane(paneIdx, 'files');
        return;
      }

      const parsedLine = options?.isDir === true ? null : extractFileLineRangeFromPath(rawFilePath);
      const filePath = parsedLine
        ? rawFilePath
            .trim()
            .replace(/(?:#L\d+(?:C\d+)?(?:[-–]L?\d+(?:C\d+)?)?|:(?:L?\d+(?:[-–]L?\d+|:\d+)?))$/i, '')
            .trim() || rawFilePath
        : rawFilePath;
      const revealLine =
        options?.startLine !== undefined &&
        Number.isFinite(options.startLine) &&
        options.startLine >= 1
          ? Math.floor(options.startLine)
          : parsedLine?.startLine;

      const triggerRevealLine = (resolvedRoot: string, resolvedPath: string) => {
        if (revealLine !== undefined && revealLine >= 1 && resolvedPath) {
          get().requestRevealSourceLine({
            workspaceRoot: resolvedRoot,
            filePath: resolvedPath,
            line: revealLine,
          });
        }
      };

      if (options?.isDir === true || isLexicalDirTarget(filePath)) {
        get().openRightSideForFolder(filePath, paneIdx, options);
        return;
      }

      const { resolution, session, effectiveRoot } = resolveRightSideTarget(filePath, options, true);

      if (resolution.kind === 'outside_workspace') {
        if (resolution.externalPath) {
          if (resolution.matchedRegisteredRepoIsRoot) {
            get().openRightSideForFolder(filePath, paneIdx, { ...options, isDir: true });
            return;
          }
          const canonicalExternal =
            externalPathAliases.get(resolution.externalPath) ?? resolution.externalPath;
          set({ selectedFilePath: canonicalExternal });
          ui.openFileTabInPane(paneIdx, EXTERNAL_WORKSPACE_ROOT, canonicalExternal, {
            isExternal: true,
            ...(options?.mode ? { mode: options.mode } : {}),
          });
          triggerRevealLine(EXTERNAL_WORKSPACE_ROOT, canonicalExternal);
          return;
        }
        // 兼容无会话/无工作区上下文下的离线相对路径调用（如独立 UI 测试），其余越界/未挂载路径一律前置拦截
        const trimmedRel = filePath.trim().replace(/\\/g, '/').replace(/^\.\//, '');
        if (
          resolution.reason === 'no_workspace' &&
          !session?.projectId &&
          !effectiveRoot &&
          isValidWorkspaceRelativePath(trimmedRel)
        ) {
          set({ selectedFilePath: trimmedRel });
          ui.openFileTabInPane(paneIdx, '', trimmedRel, options?.mode ? { mode: options.mode } : undefined);
          triggerRevealLine('', trimmedRel);
          return;
        }
        ui.pushToast(formatOutsideWorkspaceMessage(resolution), 'error');
        return;
      }

      if (resolution.relativePath === '') {
        get().openRightSideForFolder(filePath, paneIdx, { ...options, isDir: true });
        return;
      }

      const commitFileOpen = () => {
        if (resolution.switchedMount && resolution.mountId && session?.sessionId) {
          switchSessionActiveMount(session.sessionId, resolution.mountId);
        }
        set({ selectedFilePath: resolution.relativePath });
        // BUG 0049：打开工作区文件时自动展开祖先目录并定位滚动右侧目录树。
        expandAncestorsAndReveal(resolution.workspaceRoot, resolution.relativePath);
        ui.openFileTabInPane(
          paneIdx,
          resolution.workspaceRoot,
          resolution.relativePath,
          options?.mode ? { mode: options.mode } : undefined,
        );
        triggerRevealLine(resolution.workspaceRoot, resolution.relativePath);
        get().ensureWorkspaceWatch(resolution.workspaceRoot, { force: true });
      };

      const parentDir = parentDirectory(resolution.relativePath);
      const cachedEntries = get().directoryCache[workspaceCacheKey(resolution.workspaceRoot, parentDir)];
      if (cachedEntries) {
        const matchedEntry = cachedEntries.find((entry) => entry.path === resolution.relativePath);
        if (matchedEntry?.isDir) {
          get().openRightSideForFolder(filePath, paneIdx, { ...options, isDir: true });
          return;
        }
        commitFileOpen();
        return;
      }

      if (
        options?.isDir === undefined &&
        isAmbiguousExtensionlessFileCandidate(filePath, resolution.relativePath) &&
        get().supportsFsRpc !== false &&
        useConnectionStore.getState().connection.status === 'connected'
      ) {
        void get()
          .loadDirectory(resolution.workspaceRoot, parentDir)
          .then((entries) => {
            const matchedEntry = entries.find((entry) => entry.path === resolution.relativePath);
            if (matchedEntry?.isDir) {
              get().openRightSideForFolder(filePath, paneIdx, { ...options, isDir: true });
            } else {
              commitFileOpen();
            }
          })
          .catch(() => {
            commitFileOpen();
          });
        return;
      }

      commitFileOpen();
    },

    openRightSideForReviewAnchor: (target, paneIdx = 0) => {
      const rawPath = (target.filePath || '').trim();
      if (!rawPath) return;
      releaseConversationEntranceImmediately();
      const desiredMode: RightSideFsViewMode = target.anchorKind === 'paragraph' ? 'render' : 'source';
      const { resolution } = resolveRightSideTarget(rawPath, undefined, true);
      get().openRightSideForFile(rawPath, paneIdx, { mode: desiredMode });

      let resolvedRoot = '';
      let resolvedPath = normalizeReviewPath(rawPath);
      if (resolution.kind === 'resolved' && resolution.relativePath) {
        resolvedRoot = resolution.workspaceRoot;
        resolvedPath = resolution.relativePath;
      } else if (resolution.kind === 'outside_workspace' && resolution.externalPath) {
        resolvedRoot = EXTERNAL_WORKSPACE_ROOT;
        resolvedPath = externalPathAliases.get(resolution.externalPath) ?? resolution.externalPath;
      }

      if (target.anchorKind === 'paragraph') {
        const startBlock = Math.max(1, Math.floor(target.startBlock ?? 1));
        const endBlock = Math.max(startBlock, Math.floor(target.endBlock ?? startBlock));
        get().requestRevealMarkdownBlock({
          workspaceRoot: resolvedRoot,
          filePath: resolvedPath,
          startBlock,
          endBlock,
          ...(target.quoteText ? { quoteText: target.quoteText } : {}),
        });
      } else if (target.startLine && target.startLine > 0) {
        get().requestRevealSourceLine({
          workspaceRoot: resolvedRoot,
          filePath: resolvedPath,
          line: Math.max(1, Math.floor(target.startLine)),
        });
      }
    },

    openRightSideForFolder: (folderPath, paneIdx = 0, options) => {
      releaseConversationEntranceImmediately();
      const ui = useUiStore.getState();
      if (!folderPath || !folderPath.trim()) {
        ui.openModuleInPane(paneIdx, 'files');
        return;
      }

      const { resolution, session, effectiveRoot } = resolveRightSideTarget(folderPath, options, true);

      if (resolution.kind === 'outside_workspace') {
        const trimmedRel = folderPath
          .trim()
          .replace(/\\/g, '/')
          .replace(/^\.\//, '')
          .replace(/\/+$/, '');
        if (resolution.reason === 'no_workspace' && !session?.projectId && !effectiveRoot) {
          if (trimmedRel === '.' || trimmedRel === '') {
            set({ selectedFilePath: null, revealFileRequest: null });
            ui.selectFolderInFilesPane(paneIdx, null);
            return;
          }
          if (isValidWorkspaceRelativePath(trimmedRel)) {
            set({ selectedFilePath: trimmedRel });
            ui.selectFolderInFilesPane(paneIdx, trimmedRel);
            return;
          }
        }
        if (resolution.matchedRegisteredRepoName) {
          ui.pushToast(formatOutsideWorkspaceMessage(resolution, { isFolder: true }), 'info');
          return;
        }
        if (resolution.externalPath) {
          ui.pushToast(
            '暂不支持直接浏览仓库外文件夹，请先在项目中挂载该仓库或打开具体文件',
            'info',
          );
          return;
        }
        ui.pushToast(formatOutsideWorkspaceMessage(resolution, { isFolder: true }), 'error');
        return;
      }

      if (resolution.switchedMount && resolution.mountId && session?.sessionId) {
        switchSessionActiveMount(session.sessionId, resolution.mountId);
      }

      const targetRel = resolution.relativePath;
      if (!targetRel) {
        set({ selectedFilePath: null, revealFileRequest: null });
        ui.selectFolderInFilesPane(paneIdx, null);
        return;
      }

      set({ selectedFilePath: targetRel });
      expandAncestorsAndReveal(resolution.workspaceRoot, targetRel);
      ui.selectFolderInFilesPane(paneIdx, targetRel);
    },

    revealFileInTree: (workspaceRoot, relativePath) => {
      if (!workspaceRoot || !relativePath) return;
      expandAncestorsAndReveal(workspaceRoot, relativePath);
    },

    setGitSubView: (gitSubView) => {
      set({ gitSubView });
    },

    setGitTargetRoot: (gitTargetRoot) => {
      set({ gitTargetRoot });
    },

    loadGitHistory: async (root, opts) => {
      const safeRoot = sanitizeWorkspaceRpcRoot(root);
      if (!safeRoot) return;
      const prevBucket = get().historyByRoot[safeRoot] ?? createEmptyGitHistoryBucket();
      const refFilter = opts?.refFilter !== undefined ? opts.refFilter : prevBucket.refFilter;
      const searchQuery = opts?.searchQuery !== undefined ? opts.searchQuery : prevBucket.searchQuery;
      const sortOrder = opts?.sortOrder !== undefined ? opts.sortOrder : prevBucket.sortOrder;
      const queryChanged =
        refFilter !== prevBucket.refFilter ||
        searchQuery !== prevBucket.searchQuery ||
        sortOrder !== prevBucket.sortOrder;

      if (
        !opts?.forceRefresh &&
        !queryChanged &&
        loadedGitHistoryRoots.has(safeRoot) &&
        !prevBucket.error &&
        !prevBucket.loading
      ) {
        return;
      }

      const epoch = generation;
      const seq = (historyRequestSeq.get(safeRoot) ?? 0) + 1;
      historyRequestSeq.set(safeRoot, seq);
      historyLoadMoreInFlight.delete(safeRoot);
      const isCurrent = () =>
        generation === epoch && historyRequestSeq.get(safeRoot) === seq;
      const isSilent = Boolean(opts?.silent && !queryChanged && prevBucket.commits.length > 0);

      if (!isSilent) {
        set((prev) => {
          const cur = prev.historyByRoot[safeRoot] ?? createEmptyGitHistoryBucket();
          return {
            historyByRoot: {
              ...prev.historyByRoot,
              [safeRoot]: {
                ...cur,
                ...(queryChanged
                  ? {
                      commits: [],
                      layouts: [],
                      cursor: createInitialGraphCursor(),
                      hasMore: false,
                      nextSkip: 0,
                      latestHeadHint: null,
                    }
                  : {
                      latestHeadHint: null,
                    }),
                refFilter,
                searchQuery,
                sortOrder,
                loading: true,
                loadingMore: false,
                error: null,
                unimplemented: false,
              },
            },
          };
        });
      }

      const client = scopedClient();
      if (typeof client.listGitCommits !== 'function') {
        if (!isCurrent()) return;
        set((prev) => {
          const cur = prev.historyByRoot[safeRoot] ?? createEmptyGitHistoryBucket();
          return {
            historyByRoot: {
              ...prev.historyByRoot,
              [safeRoot]: {
                ...cur,
                loading: false,
                loadingMore: false,
                error: null,
                unimplemented: true,
              },
            },
          };
        });
        return;
      }

      try {
        const raw = await client.listGitCommits({
          workspaceRoot: safeRoot,
          refFilter,
          searchQuery,
          pageSize: 80,
          skip: 0,
          sortOrder,
        });
        if (!isCurrent()) return;
        const res = normalizeListGitCommitsResponse(raw);
        loadedGitHistoryRoots.add(safeRoot);
        const currentBucket = get().historyByRoot[safeRoot];
        if (
          isSilent &&
          currentBucket &&
          currentBucket.refFilter === refFilter &&
          currentBucket.searchQuery === searchQuery &&
          currentBucket.sortOrder === sortOrder &&
          isSameGitHistoryHome(currentBucket, res)
        ) {
          if (currentBucket.latestHeadHint !== null || currentBucket.loading) {
            set((prev) => {
              const cur = prev.historyByRoot[safeRoot];
              if (!cur) return prev;
              return {
                historyByRoot: {
                  ...prev.historyByRoot,
                  [safeRoot]: { ...cur, latestHeadHint: null, loading: false },
                },
              };
            });
          }
          return;
        }
        const linearMode = searchQuery.trim().length > 0;
        const { layouts, cursor } = appendCommitsToGraphLayout(
          createInitialGraphCursor(),
          res.commits,
          { hasMore: res.hasMore, linearMode },
        );
        set((prev) => ({
          historyByRoot: {
            ...prev.historyByRoot,
            [safeRoot]: {
              commits: res.commits,
              layouts,
              cursor,
              availableRefs: res.availableRefs,
              refFilter,
              searchQuery,
              sortOrder,
              headCommit: res.headCommit,
              latestHeadHint: null,
              isGitRepo: res.isGitRepo,
              isShallow: res.isShallow,
              hasMore: res.hasMore,
              nextSkip: res.nextSkip || res.commits.length,
              loading: false,
              loadingMore: false,
              error: null,
              unimplemented: false,
            },
          },
        }));
      } catch (error) {
        if (!isCurrent()) return;
        const unimplemented = isUnimplemented(error);
        if (isSilent && !unimplemented) {
          return;
        }
        set((prev) => {
          const cur = prev.historyByRoot[safeRoot] ?? createEmptyGitHistoryBucket();
          return {
            historyByRoot: {
              ...prev.historyByRoot,
              [safeRoot]: {
                ...cur,
                loading: false,
                loadingMore: false,
                unimplemented,
                error: unimplemented
                  ? null
                  : error instanceof Error
                    ? error.message
                    : String(error),
              },
            },
          };
        });
      }
    },

    scheduleGitHistoryRefresh: (root, delayMs = 220) => {
      const safeRoot = sanitizeWorkspaceRpcRoot(root);
      if (!safeRoot) return;
      const targetNodeId = currentWsNodeId();
      const timerKey = `${targetNodeId}::${safeRoot}`;
      const existing = historyRefreshTimers.get(timerKey);
      if (existing) clearTimeout(existing);
      const epoch = generation;
      const timer = setTimeout(() => {
        historyRefreshTimers.delete(timerKey);
        if (generation !== epoch || currentWsNodeId() !== targetNodeId) return;
        const bucket = get().historyByRoot[safeRoot];
        if (!bucket || !bucket.isGitRepo || bucket.unimplemented) return;
        void get().loadGitHistory(safeRoot, { forceRefresh: true, silent: true });
      }, delayMs);
      historyRefreshTimers.set(timerKey, timer);
    },

    loadMoreGitHistory: async (root) => {
      const safeRoot = sanitizeWorkspaceRpcRoot(root);
      if (!safeRoot) return;
      const bucket = get().historyByRoot[safeRoot];
      if (
        !bucket ||
        !bucket.hasMore ||
        bucket.loading ||
        bucket.loadingMore ||
        bucket.unimplemented ||
        historyLoadMoreInFlight.has(safeRoot)
      ) {
        return;
      }

      const client = scopedClient();
      if (typeof client.listGitCommits !== 'function') {
        set((prev) => {
          const cur = prev.historyByRoot[safeRoot];
          if (!cur) return prev;
          return {
            historyByRoot: {
              ...prev.historyByRoot,
              [safeRoot]: { ...cur, loadingMore: false, unimplemented: true },
            },
          };
        });
        return;
      }

      const epoch = generation;
      const seq = historyRequestSeq.get(safeRoot) ?? 0;
      const skip = bucket.nextSkip;
      const linearMode = bucket.searchQuery.trim().length > 0;
      const isCurrent = () =>
        generation === epoch && (historyRequestSeq.get(safeRoot) ?? 0) === seq;

      historyLoadMoreInFlight.add(safeRoot);
      set((prev) => {
        const cur = prev.historyByRoot[safeRoot];
        if (!cur) return prev;
        return {
          historyByRoot: {
            ...prev.historyByRoot,
            [safeRoot]: { ...cur, loadingMore: true, error: null },
          },
        };
      });

      try {
        const raw = await client.listGitCommits({
          workspaceRoot: safeRoot,
          refFilter: bucket.refFilter,
          searchQuery: bucket.searchQuery,
          pageSize: 80,
          skip,
          sortOrder: bucket.sortOrder,
        });
        if (!isCurrent()) return;
        const res = normalizeListGitCommitsResponse(raw);
        let headDriftedDuringPage = false;
        set((prev) => {
          const latest = prev.historyByRoot[safeRoot];
          if (!latest) return prev;
          const existingHashes = new Set(latest.commits.map((c) => c.hash));
          const freshCommits = res.commits.filter((c) => c.hash && !existingHashes.has(c.hash));
          const nextGraph = appendCommitsToGraphLayout(latest.cursor, freshCommits, {
            hasMore: res.hasMore,
            linearMode,
          });
          const headDrifted = Boolean(
            latest.headCommit && res.headCommit && res.headCommit !== latest.headCommit,
          );
          if (headDrifted) headDriftedDuringPage = true;
          return {
            historyByRoot: {
              ...prev.historyByRoot,
              [safeRoot]: {
                ...latest,
                commits: [...latest.commits, ...freshCommits],
                layouts: [...latest.layouts, ...nextGraph.layouts],
                cursor: nextGraph.cursor,
                // 分页期间若 HEAD 漂移，稍后由自动静默刷新无缝补齐最新提交，不再弹手动刷新横幅。
                latestHeadHint: null,
                isShallow: latest.isShallow || res.isShallow,
                hasMore: res.hasMore,
                nextSkip: res.nextSkip || skip + res.commits.length,
                loadingMore: false,
                error: null,
              },
            },
          };
        });
        if (headDriftedDuringPage) {
          get().scheduleGitHistoryRefresh(safeRoot, 160);
        }
      } catch (error) {
        if (!isCurrent()) return;
        const unimplemented = isUnimplemented(error);
        set((prev) => {
          const cur = prev.historyByRoot[safeRoot];
          if (!cur) return prev;
          return {
            historyByRoot: {
              ...prev.historyByRoot,
              [safeRoot]: {
                ...cur,
                loadingMore: false,
                unimplemented: unimplemented || cur.unimplemented,
                error: unimplemented
                  ? null
                  : error instanceof Error
                    ? error.message
                    : String(error),
              },
            },
          };
        });
      } finally {
        historyLoadMoreInFlight.delete(safeRoot);
      }
    },

    setGitHistoryQuery: async (root, patch) => {
      const safeRoot = sanitizeWorkspaceRpcRoot(root);
      if (!safeRoot) return;
      const cur = get().historyByRoot[safeRoot] ?? createEmptyGitHistoryBucket();
      const nextRef = patch.refFilter !== undefined ? patch.refFilter : cur.refFilter;
      const nextSearch = patch.searchQuery !== undefined ? patch.searchQuery : cur.searchQuery;
      const nextSort = patch.sortOrder !== undefined ? patch.sortOrder : cur.sortOrder;
      const changed =
        nextRef !== cur.refFilter ||
        nextSearch !== cur.searchQuery ||
        nextSort !== cur.sortOrder;
      if (!changed && loadedGitHistoryRoots.has(safeRoot) && !cur.error) {
        return;
      }
      await get().loadGitHistory(safeRoot, {
        refFilter: nextRef,
        searchQuery: nextSearch,
        sortOrder: nextSort,
        forceRefresh: true,
      });
    },

    selectGitCommit: (ref) => {
      if (!ref) {
        set({ selectedGitCommit: null });
        return;
      }
      const safeRoot = sanitizeWorkspaceRpcRoot(ref.root) || ref.root.trim();
      const hash = ref.hash.trim();
      if (!safeRoot || !hash) {
        set({ selectedGitCommit: null });
        return;
      }
      set({ selectedGitCommit: { root: safeRoot, hash } });
    },

    loadGitCommitDetail: async (root, hash, parentIndex = 0) => {
      const safeRoot = sanitizeWorkspaceRpcRoot(root);
      const cleanHash = hash.trim();
      if (!safeRoot || !cleanHash) return null;
      const pIdx = Math.max(0, Math.trunc(parentIndex));
      const key = commitDetailKey(safeRoot, cleanHash, pIdx);
      const cached = get().gitCommitDetails[key];
      if (cached) {
        set((prev) => ({
          gitCommitDetails: putWithLruLimit(
            prev.gitCommitDetails,
            key,
            cached,
            GIT_COMMIT_CACHE_MAX_ENTRIES,
          ),
        }));
        return cached;
      }
      const pending = commitDetailInFlight.get(key);
      if (pending) return pending;

      const client = scopedClient();
      const fetchCommitDetail = client.getGitCommitDetail?.bind(client);
      if (!fetchCommitDetail) {
        throw new Error('UNIMPLEMENTED: WorkspaceService.GetGitCommitDetail');
      }
      const epoch = generation;
      const task = (async () => {
        const raw = await fetchCommitDetail({
          workspaceRoot: safeRoot,
          commitHash: cleanHash,
          parentIndex: pIdx,
        });
        const detail = normalizeGetGitCommitDetailResponse(raw);
        if (generation === epoch) {
          set((prev) => ({
            gitCommitDetails: putWithLruLimit(
              prev.gitCommitDetails,
              key,
              detail,
              GIT_COMMIT_CACHE_MAX_ENTRIES,
            ),
          }));
        }
        return detail;
      })().finally(() => {
        if (commitDetailInFlight.get(key) === task) {
          commitDetailInFlight.delete(key);
        }
      });
      commitDetailInFlight.set(key, task);
      return task;
    },

    loadGitCommitFileDiff: async (root, hash, path, oldPath, parentIndex = 0) => {
      const safeRoot = sanitizeWorkspaceRpcRoot(root);
      const cleanHash = hash.trim();
      const cleanPath = path.trim();
      if (!safeRoot || !cleanHash || !cleanPath) return null;
      const cleanOldPath = oldPath?.trim() ?? '';
      const pIdx = Math.max(0, Math.trunc(parentIndex));
      const key = commitFileDiffKey(safeRoot, cleanHash, cleanPath, cleanOldPath, pIdx);
      const cached = get().gitCommitFileDiffs[key];
      if (cached) {
        set((prev) => ({
          gitCommitFileDiffs: putWithLruLimit(
            prev.gitCommitFileDiffs,
            key,
            cached,
            GIT_COMMIT_CACHE_MAX_ENTRIES,
          ),
        }));
        return cached;
      }
      const pending = commitFileDiffInFlight.get(key);
      if (pending) return pending;

      const client = scopedClient();
      const fetchCommitFileDiff = client.getGitCommitFileDiff?.bind(client);
      if (!fetchCommitFileDiff) {
        throw new Error('UNIMPLEMENTED: WorkspaceService.GetGitCommitFileDiff');
      }
      const epoch = generation;
      const task = (async () => {
        const raw = await fetchCommitFileDiff({
          workspaceRoot: safeRoot,
          commitHash: cleanHash,
          relativePath: cleanPath,
          parentIndex: pIdx,
          oldRelativePath: cleanOldPath || undefined,
        });
        const diff = normalizeGetFileDiffResponse(raw);
        if (generation === epoch) {
          set((prev) => ({
            gitCommitFileDiffs: putWithLruLimit(
              prev.gitCommitFileDiffs,
              key,
              diff,
              GIT_COMMIT_CACHE_MAX_ENTRIES,
            ),
          }));
        }
        return diff;
      })().finally(() => {
        if (commitFileDiffInFlight.get(key) === task) {
          commitFileDiffInFlight.delete(key);
        }
      });
      commitFileDiffInFlight.set(key, task);
      return task;
    },

    markGitHistoryStale: (root) => {
      const rawRoot = sanitizeWorkspaceRpcRoot(root);
      if (!rawRoot) return;
      const state = get();
      const canonical = state.canonicalRoots[rawRoot];
      const aliases = Object.entries(state.canonicalRoots)
        .filter(([alias, target]) => alias !== rawRoot && (target === rawRoot || (canonical && target === canonical)))
        .map(([alias]) => alias);
      const targetRoots = [...new Set([rawRoot, ...(canonical ? [canonical] : []), ...aliases])];
      // 历史已全面升级为自动静默防抖刷新，不再同步写入已无 UI 读取的 latestHeadHint 触发多余重渲染。
      for (const target of targetRoots) {
        const bucket = state.historyByRoot[target];
        if (!bucket || !bucket.isGitRepo || bucket.unimplemented) continue;
        get().scheduleGitHistoryRefresh(target, 240);
      }
    },

    setDiffFilter: (diffFilter) => {
      set({ diffFilter });
    },

    setDiffViewMode: (diffViewMode) => {
      set({ diffViewMode });
    },

    addPendingReviewComment: (item) => {
      const id = `review-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const resolvedSessionId = (
        item.sessionId !== undefined ? item.sessionId : resolveActiveWorkspaceSessionId()
      ).trim();
      const entry: PendingReviewComment = { ...item, id, sessionId: resolvedSessionId };
      set((prev) => ({
        pendingReviewComments: [...prev.pendingReviewComments, entry],
      }));
      syncWorkspaceDraftPayloadForSessions(get(), [resolvedSessionId]);

      // 新版 Daemon（artifacts.v1）下将工作区 Markdown 段落评论异步桥接落库至 ArtifactService 统一评论
      if (
        isUnifiedCommentsModeEnabled() &&
        entry.anchorKind === 'paragraph' &&
        !entry.threadId &&
        entry.targetKind !== 'ARTIFACT'
      ) {
        const artifactApi = scopedClient().artifact;
        if (artifactApi) {
          const targetMeta = resolveWorkspaceCommentTargetMeta(entry);
          void artifactApi
            .createCommentThread({
              targetKind: 'WORKSPACE_FILE',
              targetId: targetMeta.targetId,
              creatorSessionId: resolvedSessionId,
              anchor: {
                mountId: targetMeta.mountId,
                relativePath: targetMeta.relativePath,
                path: targetMeta.relativePath,
                anchorKind: 'paragraph',
                startBlock: entry.startBlock ?? 0,
                endBlock: entry.endBlock ?? entry.startBlock ?? 0,
                startLine: entry.startLine,
                endLine: entry.endLine,
                blockIndex: entry.startBlock ?? 0,
                blockTextHash: entry.blockTextHash ?? '',
                quoteText: entry.quoteText ?? '',
              },
              body: entry.comment,
            })
            .then((thread) => {
              if (!thread) return;
              const latestItem = get().pendingReviewComments.find((c) => c.id === id);
              if (!latestItem) {
                // 条目在异步落库完成前已被本地删除，顺手清理远端未发线程防残留
                void artifactApi
                  .deleteCommentThread({ threadId: thread.threadId })
                  .catch(() => {});
                return;
              }
              const commentId = thread.entries[0]?.commentId;
              set((prev) => ({
                pendingReviewComments: prev.pendingReviewComments.map((c) =>
                  c.id === id
                    ? {
                        ...c,
                        threadId: thread.threadId,
                        commentId,
                        targetKind: 'WORKSPACE_FILE',
                        targetId: targetMeta.targetId,
                      }
                    : c,
                ),
              }));
              syncWorkspaceDraftPayloadForSessions(get(), [resolvedSessionId]);
              if (latestItem.comment !== entry.comment && commentId) {
                void syncEditedPersistedReviewComment(
                  id,
                  {
                    ...latestItem,
                    threadId: thread.threadId,
                    commentId,
                    targetKind: 'WORKSPACE_FILE',
                    targetId: targetMeta.targetId,
                  },
                  resolvedSessionId,
                );
              }
            })
            .catch(() => {
              // 远端暂不可达时静默保留本地内存草稿，零倒退
            });
        }
      }

      return id;
    },

    updatePendingReviewComment: (id, comment) => {
      const trimmed = comment.trim();
      if (!trimmed) return false;
      let affectedSessionId: string | null = null;
      let updated = false;
      let persistedSnapshot: PendingReviewComment | null = null;
      set((prev) => {
        const index = prev.pendingReviewComments.findIndex((item) => item.id === id);
        if (index < 0) return prev;
        const target = prev.pendingReviewComments[index]!;
        if (target.comment === trimmed) return prev;
        updated = true;
        affectedSessionId = (target.sessionId ?? '').trim();
        if (target.threadId?.trim() && target.commentId?.trim()) {
          persistedSnapshot = target;
        }
        const next = [...prev.pendingReviewComments];
        next[index] = {
          ...target,
          comment: trimmed,
        };
        return { pendingReviewComments: next };
      });
      if (updated && affectedSessionId !== null) {
        syncWorkspaceDraftPayloadForSessions(get(), [affectedSessionId]);
        if (persistedSnapshot) {
          void syncEditedPersistedReviewComment(id, persistedSnapshot, affectedSessionId);
        }
      }
      return updated;
    },

    removePendingReviewComment: (id, options) => {
      let affectedSessionId: string | null = null;
      let removedItem: PendingReviewComment | null = null;
      set((prev) => {
        const target = prev.pendingReviewComments.find((item) => item.id === id);
        if (!target) return prev;
        affectedSessionId = (target.sessionId ?? '').trim();
        removedItem = target;
        return {
          pendingReviewComments: prev.pendingReviewComments.filter((item) => item.id !== id),
        };
      });
      if (affectedSessionId !== null) {
        syncWorkspaceDraftPayloadForSessions(get(), [affectedSessionId]);
      }
      if (!options?.skipServerDelete && removedItem && isUnifiedCommentsModeEnabled()) {
        const artifactApi = scopedClient().artifact;
        const itemRef = removedItem as PendingReviewComment;
        if (artifactApi) {
          if (itemRef.commentId) {
            void artifactApi
              .deleteUnsentComment({ commentId: itemRef.commentId })
              .catch(() => {});
          } else if (itemRef.threadId) {
            void artifactApi
              .deleteCommentThread({ threadId: itemRef.threadId })
              .catch(() => {});
          }
        }
      }
    },

    removePendingReviewComments: (ids, options) => {
      if (!ids.length) return;
      const idSet = new Set(ids);
      const affected = new Set<string>();
      const removedItems: PendingReviewComment[] = [];
      set((prev) => {
        const next = prev.pendingReviewComments.filter((item) => {
          if (idSet.has(item.id)) {
            affected.add((item.sessionId ?? '').trim());
            removedItems.push(item);
            return false;
          }
          return true;
        });
        if (next.length === prev.pendingReviewComments.length) return prev;
        return { pendingReviewComments: next };
      });
      if (affected.size > 0) {
        syncWorkspaceDraftPayloadForSessions(get(), affected);
      }
      if (!options?.skipServerDelete && removedItems.length > 0 && isUnifiedCommentsModeEnabled()) {
        const artifactApi = scopedClient().artifact;
        if (artifactApi) {
          for (const item of removedItems) {
            if (item.commentId) {
              void artifactApi
                .deleteUnsentComment({ commentId: item.commentId })
                .catch(() => {});
            } else if (item.threadId) {
              void artifactApi
                .deleteCommentThread({ threadId: item.threadId })
                .catch(() => {});
            }
          }
        }
      }
    },

    setPendingReviewSending: (pendingReviewSending) => {
      set({ pendingReviewSending });
    },

    clearPendingReviewComments: (sessionId, options) => {
      const removedItems: PendingReviewComment[] = [];
      if (sessionId === undefined) {
        const prevItems = get().pendingReviewComments;
        removedItems.push(...prevItems);
        const affected = prevItems.map((item) => (item.sessionId ?? '').trim());
        set({ pendingReviewComments: [] });
        if (affected.length > 0) {
          syncWorkspaceDraftPayloadForSessions(get(), affected);
        }
      } else {
        const target = (sessionId ?? '').trim();
        let changed = false;
        set((prev) => {
          const next = prev.pendingReviewComments.filter((item) => {
            if ((item.sessionId ?? '').trim() === target) {
              removedItems.push(item);
              return false;
            }
            return true;
          });
          if (next.length === prev.pendingReviewComments.length) return prev;
          changed = true;
          return { pendingReviewComments: next };
        });
        if (changed) {
          syncWorkspaceDraftPayloadForSessions(get(), [target]);
        }
      }

      if (!options?.skipServerDelete && removedItems.length > 0 && isUnifiedCommentsModeEnabled()) {
        const artifactApi = scopedClient().artifact;
        if (artifactApi) {
          for (const item of removedItems) {
            if (item.commentId) {
              void artifactApi
                .deleteUnsentComment({ commentId: item.commentId })
                .catch(() => {});
            } else if (item.threadId) {
              void artifactApi
                .deleteCommentThread({ threadId: item.threadId })
                .catch(() => {});
            }
          }
        }
      }
    },

    syncUnsentWorkspaceCommentsFromDaemon: async (sessionId) => {
      const sid = sessionId.trim();
      if (!isUnifiedCommentsModeEnabled()) return;
      const artifactApi = scopedClient().artifact;
      if (!artifactApi) return;
      try {
        const res = await artifactApi.listCommentThreads({
          targetKind: 'WORKSPACE_FILE',
          creatorSessionId: sid,
          onlyUnsent: true,
          includeResolved: false,
        });
        get().syncUnsentWorkspaceCommentsFromThreads(sid, res.threads);
      } catch {
        // 连接旧版节点或短暂网络抖动时静默保持本地内存队列
      }
    },

    syncUnsentWorkspaceCommentsFromThreads: (sessionId, threads) => {
      const sid = sessionId.trim();
      const scopedThreads = threads.filter(
        (t) =>
          t.targetKind === 'WORKSPACE_FILE' &&
          hasUnsentUserEntries(t) &&
          (t.creatorSessionId.trim() === sid ||
            t.entries.some(
              (e) =>
                e.authorKind === 'USER' &&
                e.sentUnixMs <= 0 &&
                (e.authorSessionId || t.creatorSessionId || '').trim() === sid,
            )),
      );
      const projected = scopedThreads
        .map((t) => projectThreadToPendingReviewComment(t, sid))
        .filter((item): item is PendingReviewComment => item !== null);
      const serverThreadIds = new Set(projected.map((item) => item.threadId).filter(Boolean));

      set((prev) => {
        // 保留其他会话条目、保留当前会话纯内存（无 threadId）条目及在途编辑同步条目，用服务端权威未发列表替换其余 WORKSPACE_FILE 投影
        const kept = prev.pendingReviewComments.filter((item) => {
          if (inFlightPersistedReviewEdits.has(item.id)) return true;
          if ((item.sessionId ?? '').trim() !== sid) return true;
          if (!item.threadId || item.targetKind !== 'WORKSPACE_FILE') return true;
          return serverThreadIds.has(item.threadId);
        });
        const existingThreadIds = new Set(
          kept.map((item) => item.threadId).filter((tid): tid is string => Boolean(tid)),
        );
        const merged = kept.map((item) => {
          if (inFlightPersistedReviewEdits.has(item.id)) return item;
          if (!item.threadId || (item.sessionId ?? '').trim() !== sid) return item;
          const fresh = projected.find((p) => p.threadId === item.threadId);
          return fresh ? { ...fresh, id: item.id } : item;
        });
        for (const incoming of projected) {
          if (incoming.threadId && !existingThreadIds.has(incoming.threadId)) {
            merged.push(incoming);
          }
        }
        return { pendingReviewComments: merged };
      });
    },

    requestRevealMarkdownBlock: (req) => {
      revealMarkdownNonce += 1;
      set({
        revealMarkdownBlockRequest: {
          ...req,
          nonce: revealMarkdownNonce,
        },
      });
    },

    clearRevealMarkdownBlockRequest: (nonce) => {
      set((prev) => {
        if (!prev.revealMarkdownBlockRequest) return prev;
        if (nonce !== undefined && prev.revealMarkdownBlockRequest.nonce !== nonce) return prev;
        return { revealMarkdownBlockRequest: null };
      });
    },

    requestRevealSourceLine: (req) => {
      revealSourceLineNonce += 1;
      set({
        revealSourceLineRequest: {
          ...req,
          line: Math.max(1, Math.floor(req.line || 1)),
          nonce: revealSourceLineNonce,
        },
      });
    },

    clearRevealSourceLineRequest: (nonce) => {
      set((prev) => {
        if (!prev.revealSourceLineRequest) return prev;
        if (nonce !== undefined && prev.revealSourceLineRequest.nonce !== nonce) return prev;
        return { revealSourceLineRequest: null };
      });
    },

    syncFileDraftBaseline: (root, inputPath, content, sha256, opts) => {
      const target = resolveDraftTarget(root, inputPath);
      if (!target) return;
      const { safeRoot, normPath, key } = target;
      const loadedFromStart = opts?.loadedFromStart ?? true;
      const isComplete = opts?.complete ?? true;

      set((prev) => {
        const existing = prev.fileDrafts[key];
        if (!existing) {
          return withDrafts({
            ...prev.fileDrafts,
            [key]: {
              key,
              workspaceRoot: safeRoot,
              filePath: normPath,
              baseSha256: sha256,
              savedContent: content,
              draftContent: content,
              draftRevision: 0,
              savingRevision: null,
              inFlight: false,
              requestGen: 0,
              lastWrittenSha256: '',
              saveState: 'saved',
              loadedFromStart,
              isComplete,
            },
          });
        }

        // T09: 写盘 RPC 在途期间，忽略 fsnotify/SWR 基线覆写，防止光标跳动或误判冲突
        if (existing.inFlight) {
          return prev;
        }

        // T10: 命中最近一次自写摘要回声，避免冗余状态刷新与编辑器重建
        if (sha256 && existing.lastWrittenSha256 && sha256 === existing.lastWrittenSha256) {
          if (existing.saveState === 'saved' && content === existing.draftContent && existing.baseSha256 === sha256) {
            if (existing.loadedFromStart === loadedFromStart && existing.isComplete === isComplete) {
              return prev;
            }
            return withDrafts({
              ...prev.fileDrafts,
              [key]: { ...existing, loadedFromStart, isComplete },
            });
          }
          if (existing.saveState === 'dirty' || existing.saveState === 'saving') {
            return prev;
          }
        }

        // T11: dirty/saving/error 草稿收到远端不同摘要，切入 conflict 并保留本地草稿
        if (
          existing.saveState === 'dirty' ||
          existing.saveState === 'saving' ||
          existing.saveState === 'error'
        ) {
          if (sha256 && existing.baseSha256 && sha256 !== existing.baseSha256) {
            return withDrafts({
              ...prev.fileDrafts,
              [key]: {
                ...existing,
                saveState: 'conflict',
                latestRemoteContent: content,
                latestRemoteSha256: sha256,
                errorMessage: undefined,
                loadedFromStart: existing.loadedFromStart || loadedFromStart,
                isComplete: existing.isComplete || isComplete,
              },
            });
          }
          if (!existing.baseSha256 && sha256) {
            return withDrafts({
              ...prev.fileDrafts,
              [key]: {
                ...existing,
                baseSha256: sha256,
                loadedFromStart: existing.loadedFromStart || loadedFromStart,
                isComplete: existing.isComplete || isComplete,
              },
            });
          }
          return prev;
        }

        if (existing.saveState === 'conflict') {
          if (
            existing.latestRemoteContent === content &&
            existing.latestRemoteSha256 === sha256
          ) {
            return prev;
          }
          return withDrafts({
            ...prev.fileDrafts,
            [key]: {
              ...existing,
              latestRemoteContent: content,
              latestRemoteSha256: sha256,
            },
          });
        }

        if (existing.saveState === 'deleted') {
          if (existing.draftContent !== existing.savedContent) {
            return withDrafts({
              ...prev.fileDrafts,
              [key]: {
                ...existing,
                saveState: 'conflict',
                latestRemoteContent: content,
                latestRemoteSha256: sha256,
                errorMessage: undefined,
              },
            });
          }
          return withDrafts({
            ...prev.fileDrafts,
            [key]: {
              ...existing,
              baseSha256: sha256,
              savedContent: content,
              draftContent: content,
              saveState: 'saved',
              latestRemoteContent: undefined,
              latestRemoteSha256: undefined,
              errorMessage: undefined,
              loadedFromStart,
              isComplete,
            },
          });
        }

        // clean (saved) draft
        if (
          existing.baseSha256 === sha256 &&
          existing.savedContent === content &&
          existing.draftContent === content &&
          existing.loadedFromStart === loadedFromStart &&
          existing.isComplete === isComplete
        ) {
          return prev;
        }
        return withDrafts({
          ...prev.fileDrafts,
          [key]: {
            ...existing,
            baseSha256: sha256,
            savedContent: content,
            draftContent: content,
            saveState: 'saved',
            latestRemoteContent: undefined,
            latestRemoteSha256: undefined,
            errorMessage: undefined,
            loadedFromStart,
            isComplete,
          },
        });
      });
    },

    updateFileDraft: (root, inputPath, nextContent, baseSha256, savedContent) => {
      const target = resolveDraftTarget(root, inputPath);
      if (!target) return;
      const { safeRoot, normPath, key } = target;

      set((prev) => {
        const existing = prev.fileDrafts[key];
        if (existing && existing.draftContent === nextContent) {
          return prev;
        }
        const preview = prev.filePreviewCache[key];
        const effectiveSavedContent = existing ? existing.savedContent : savedContent;
        const effectiveBaseSha256 = existing ? existing.baseSha256 : baseSha256;
        const loadedFromStart = existing
          ? existing.loadedFromStart
          : preview
            ? preview.loadedFromStart !== false
            : true;
        const isComplete = existing
          ? existing.isComplete
          : preview
            ? !preview.truncated && preview.loadedFromStart !== false
            : true;
        const nextRevision = (existing?.draftRevision ?? 0) + 1;
        let nextSaveState: FileDraftSaveState;
        if (existing?.inFlight) {
          nextSaveState = 'saving';
        } else if (existing?.saveState === 'conflict' || existing?.saveState === 'deleted') {
          nextSaveState = existing.saveState;
        } else {
          nextSaveState = nextContent !== effectiveSavedContent ? 'dirty' : 'saved';
        }

        return withDrafts({
          ...prev.fileDrafts,
          [key]: {
            key,
            workspaceRoot: safeRoot,
            filePath: normPath,
            baseSha256: effectiveBaseSha256,
            savedContent: effectiveSavedContent,
            draftContent: nextContent,
            draftRevision: nextRevision,
            savingRevision: existing?.savingRevision ?? null,
            inFlight: existing?.inFlight ?? false,
            requestGen: existing?.requestGen ?? 0,
            lastWrittenSha256: existing?.lastWrittenSha256 ?? '',
            saveState: nextSaveState,
            latestRemoteContent: existing?.latestRemoteContent,
            latestRemoteSha256: existing?.latestRemoteSha256,
            errorMessage: undefined,
            loadedFromStart,
            isComplete,
          },
        });
      });
    },

    saveFileDraft: async (root, inputPath, opts) => {
      const target = resolveDraftTarget(root, inputPath);
      if (!target) {
        return { ok: false, error: '工作区或文件路径无效，无法保存' };
      }
      const { safeRoot, normPath, key } = target;

      // 单飞串行协调器（T08）：同一文件已有在途写盘时，先等待其落定，若期间产生了更新修订再串行补写一次
      const activePromise = draftSaveInFlight.get(key);
      if (activePromise) {
        const firstResult = await activePromise;
        const currentEntry = get().fileDrafts[key];
        if (!currentEntry) {
          return firstResult;
        }
        if (
          (currentEntry.saveState === 'conflict' && !opts?.forceOverwrite) ||
          (currentEntry.saveState === 'deleted' && !opts?.createIfMissing)
        ) {
          return firstResult;
        }
        const needsFollowUp =
          Boolean(opts?.forceOverwrite) ||
          Boolean(opts?.createIfMissing) ||
          currentEntry.saveState === 'dirty' ||
          currentEntry.draftContent !== currentEntry.savedContent;
        if (!needsFollowUp) {
          return firstResult;
        }
        return get().saveFileDraft(safeRoot, normPath, opts);
      }

      const entry = get().fileDrafts[key];
      if (!entry) {
        return { ok: true };
      }
      if (get().supportsFileWriteRpc === false) {
        return { ok: false, unimplemented: true, error: '当前后台服务版本暂不支持直接保存文件' };
      }
      // T20: 仅当从 offset=0 连续完整载入且未截断时才允许覆盖写盘
      if (!entry.isComplete || !entry.loadedFromStart) {
        const msg = '文件尚未从开头完整载入，已禁止覆盖写盘';
        set((prev) => {
          const cur = prev.fileDrafts[key];
          if (!cur) return prev;
          return withDrafts({
            ...prev.fileDrafts,
            [key]: { ...cur, saveState: 'error', errorMessage: msg },
          });
        });
        return { ok: false, error: msg };
      }

      if (!opts?.forceOverwrite && !opts?.createIfMissing) {
        if (entry.saveState === 'conflict') {
          return { ok: false, conflict: true };
        }
        if (entry.saveState === 'deleted') {
          return { ok: false, deleted: true };
        }
        if (entry.saveState === 'saved' && entry.draftContent === entry.savedContent) {
          return { ok: true, sha256: entry.baseSha256 };
        }
      }

      const client = scopedClient();
      if (typeof client.writeWorkspaceFile !== 'function') {
        set({ supportsFileWriteRpc: false });
        return { ok: false, unimplemented: true, error: '当前后台服务版本暂不支持直接保存文件' };
      }

      const epoch = generation;
      const nextRequestGen = entry.requestGen + 1;
      const savingRevision = entry.draftRevision;
      const writtenContent = entry.draftContent;
      const expectedSha256 =
        opts?.createIfMissing || opts?.forceOverwrite ? '' : entry.baseSha256;

      set((prev) => {
        const cur = prev.fileDrafts[key];
        if (!cur) return prev;
        return withDrafts({
          ...prev.fileDrafts,
          [key]: {
            ...cur,
            inFlight: true,
            savingRevision,
            requestGen: nextRequestGen,
            saveState: 'saving',
            errorMessage: undefined,
          },
        });
      });

      let runPromise: Promise<SaveFileDraftResult> | null = null;
      runPromise = (async () => {
        try {
          const res = await withBudgetTimeout(
            client.writeWorkspaceFile!({
              workspaceRoot: safeRoot,
              relativePath: normPath,
              textContent: writtenContent,
              ...(expectedSha256 ? { expectedSha256 } : {}),
              ...(opts?.createIfMissing ? { createIfMissing: true } : {}),
              ...(opts?.forceOverwrite ? { forceOverwrite: true } : {}),
            }),
            DRAFT_SAVE_TIMEOUT_MS,
            '保存文件等待响应超时，请检查连接后重试',
          );
          if (generation !== epoch) {
            return { ok: false, error: '工作区已重置' };
          }
          const cur = get().fileDrafts[key];
          if (!cur || cur.requestGen !== nextRequestGen) {
            return { ok: false, error: '草稿状态已变更' };
          }
          if (res.conflict) {
            set((prev) => {
              const latest = prev.fileDrafts[key];
              if (!latest || latest.requestGen !== nextRequestGen) return prev;
              return {
                supportsFileWriteRpc: true,
                ...withDrafts({
                  ...prev.fileDrafts,
                  [key]: {
                    ...latest,
                    inFlight: false,
                    savingRevision: null,
                    saveState: 'conflict',
                    latestRemoteContent: res.latestTextContent ?? '',
                    latestRemoteSha256: res.latestSha256 ?? '',
                    errorMessage: undefined,
                  },
                }),
              };
            });
            return { ok: false, conflict: true };
          }

          const newSha = res.sha256 ?? '';
          const totalBytes =
            Number(res.totalBytes ?? 0) || new TextEncoder().encode(writtenContent).byteLength;
          set((prev) => {
            const latest = prev.fileDrafts[key];
            if (!latest || latest.requestGen !== nextRequestGen) return prev;
            // T07: 写盘期间继续输入产生更新 draftRevision 时，仅推进基线并保持 dirty
            const stillDirty = latest.draftRevision !== savingRevision;
            const nextDraft: FileDraftEntry = {
              ...latest,
              baseSha256: newSha,
              lastWrittenSha256: newSha,
              savedContent: writtenContent,
              savingRevision: null,
              inFlight: false,
              saveState: stillDirty ? 'dirty' : 'saved',
              latestRemoteContent: undefined,
              latestRemoteSha256: undefined,
              errorMessage: undefined,
              loadedFromStart: true,
              isComplete: true,
            };
            const prevPreview = prev.filePreviewCache[key];
            const nextPreview: CachedFilePreview = {
              path: normPath,
              ...(prevPreview?.resolvedPath ? { resolvedPath: prevPreview.resolvedPath } : {}),
              textContent: writtenContent,
              truncated: false,
              isBinary: false,
              detectedMime:
                prevPreview?.detectedMime ||
                (isMarkdownPath(normPath) ? 'text/markdown; charset=utf-8' : 'text/plain; charset=utf-8'),
              totalBytes,
              sha256: newSha,
              fetchedUnixMs: Date.now(),
              nextOffsetBytes: totalBytes,
              loadedFromStart: true,
            };
            const nextDiffCache = { ...prev.fileDiffCache };
            delete nextDiffCache[fileDiffKey(safeRoot, normPath, false)];
            delete nextDiffCache[fileDiffKey(safeRoot, normPath, true)];
            return {
              supportsFileWriteRpc: true,
              ...withDrafts({
                ...prev.fileDrafts,
                [key]: nextDraft,
              }),
              filePreviewCache: upsertBoundedFilePreviewCache(
                prev.filePreviewCache,
                key,
                nextPreview,
              ),
              fileDiffCache: nextDiffCache,
            };
          });
          filePreviewExpiresAt.set(key, Date.now() + FILE_PREVIEW_IDLE_TTL_MS);
          scheduleFilePreviewEviction();
          contentsQueue.invalidate(safeRoot, [normPath]);
          get().scheduleWorkspaceGitRefresh(safeRoot, 240);
          return { ok: true, sha256: newSha };
        } catch (error) {
          if (generation !== epoch) {
            return { ok: false, error: '工作区已重置' };
          }
          const cur = get().fileDrafts[key];
          if (!cur || cur.requestGen !== nextRequestGen) {
            return { ok: false, error: '草稿状态已变更' };
          }
          if (isUnimplemented(error)) {
            const msg = '当前后台服务版本暂不支持直接保存文件';
            set((prev) => {
              const latest = prev.fileDrafts[key];
              if (!latest || latest.requestGen !== nextRequestGen) return prev;
              return {
                supportsFileWriteRpc: false,
                ...withDrafts({
                  ...prev.fileDrafts,
                  [key]: {
                    ...latest,
                    inFlight: false,
                    savingRevision: null,
                    saveState: 'error',
                    errorMessage: msg,
                  },
                }),
              };
            });
            return { ok: false, unimplemented: true, error: msg };
          }
          if (!opts?.createIfMissing && isNotFoundError(error)) {
            set((prev) => {
              const latest = prev.fileDrafts[key];
              if (!latest || latest.requestGen !== nextRequestGen) return prev;
              return withDrafts({
                ...prev.fileDrafts,
                [key]: {
                  ...latest,
                  inFlight: false,
                  savingRevision: null,
                  saveState: 'deleted',
                  errorMessage: undefined,
                },
              });
            });
            return { ok: false, deleted: true, error: '文件已在磁盘移除' };
          }
          const msg = error instanceof Error ? error.message : String(error);
          set((prev) => {
            const latest = prev.fileDrafts[key];
            if (!latest || latest.requestGen !== nextRequestGen) return prev;
            return withDrafts({
              ...prev.fileDrafts,
              [key]: {
                ...latest,
                inFlight: false,
                savingRevision: null,
                saveState: 'error',
                errorMessage: msg,
              },
            });
          });
          return { ok: false, error: msg };
        } finally {
          if (draftSaveInFlight.get(key) === runPromise) {
            draftSaveInFlight.delete(key);
          }
        }
      })();

      draftSaveInFlight.set(key, runPromise);
      return runPromise;
    },

    markFileDraftExternalConflict: (root, inputPath, latestContent, latestSha256) => {
      const target = resolveDraftTarget(root, inputPath);
      if (!target) return;
      const { key } = target;
      set((prev) => {
        const existing = prev.fileDrafts[key];
        if (!existing) return prev;
        return withDrafts({
          ...prev.fileDrafts,
          [key]: {
            ...existing,
            saveState: 'conflict',
            latestRemoteContent: latestContent,
            latestRemoteSha256: latestSha256,
            errorMessage: undefined,
          },
        });
      });
    },

    markFileDraftDeleted: (root, inputPath) => {
      const target = resolveDraftTarget(root, inputPath);
      if (!target) return;
      const { key } = target;
      set((prev) => {
        const existing = prev.fileDrafts[key];
        if (!existing) return prev;
        return withDrafts({
          ...prev.fileDrafts,
          [key]: {
            ...existing,
            inFlight: false,
            savingRevision: null,
            saveState: 'deleted',
            errorMessage: undefined,
          },
        });
      });
    },

    acceptFileDraftRemote: (root, inputPath, remoteContent, remoteSha256) => {
      const target = resolveDraftTarget(root, inputPath);
      if (!target) return;
      const { normPath, key } = target;
      set((prev) => {
        const existing = prev.fileDrafts[key];
        if (!existing) return prev;
        const content = remoteContent ?? existing.latestRemoteContent ?? existing.savedContent;
        const sha = remoteSha256 ?? existing.latestRemoteSha256 ?? existing.baseSha256;
        const totalBytes = new TextEncoder().encode(content).byteLength;
        const prevPreview = prev.filePreviewCache[key];
        const nextPreview: CachedFilePreview = {
          path: normPath,
          ...(prevPreview?.resolvedPath ? { resolvedPath: prevPreview.resolvedPath } : {}),
          textContent: content,
          truncated: false,
          isBinary: false,
          detectedMime:
            prevPreview?.detectedMime ||
            (isMarkdownPath(normPath) ? 'text/markdown; charset=utf-8' : 'text/plain; charset=utf-8'),
          totalBytes,
          sha256: sha,
          fetchedUnixMs: Date.now(),
          nextOffsetBytes: totalBytes,
          loadedFromStart: true,
        };
        return {
          ...withDrafts({
            ...prev.fileDrafts,
            [key]: {
              ...existing,
              baseSha256: sha,
              savedContent: content,
              draftContent: content,
              savingRevision: null,
              inFlight: false,
              requestGen: existing.requestGen + 1,
              saveState: 'saved',
              latestRemoteContent: undefined,
              latestRemoteSha256: undefined,
              errorMessage: undefined,
              loadedFromStart: true,
              isComplete: true,
            },
          }),
          filePreviewCache: upsertBoundedFilePreviewCache(
            prev.filePreviewCache,
            key,
            nextPreview,
          ),
        };
      });
      scheduleFilePreviewEviction();
    },

    discardFileDraft: (root, inputPath) => {
      const target = resolveDraftTarget(root, inputPath);
      if (!target) return;
      const { key } = target;
      const existing = get().fileDrafts[key];
      if (!existing) return;
      get().acceptFileDraftRemote(root, inputPath, existing.savedContent, existing.baseSha256);
    },

    clearFileDraft: (root, inputPath) => {
      const target = resolveDraftTarget(root, inputPath);
      if (!target) return;
      const { key } = target;
      set((prev) => {
        if (!(key in prev.fileDrafts)) return prev;
        const next = { ...prev.fileDrafts };
        delete next[key];
        return withDrafts(next);
      });
    },

    // 向后兼容 Markdown 草稿别名（直接委托至统一 fileDrafts 状态机）
    syncMarkdownDraftBaseline: (root, inputPath, content, sha256, opts) => {
      get().syncFileDraftBaseline(root, inputPath, content, sha256, opts);
    },
    updateMarkdownDraft: (root, inputPath, nextContent, baseSha256, savedContent) => {
      get().updateFileDraft(root, inputPath, nextContent, baseSha256, savedContent);
    },
    saveMarkdownDraft: (root, inputPath, opts) => get().saveFileDraft(root, inputPath, opts),
    markMarkdownDraftExternalConflict: (root, inputPath, latestContent, latestSha256) => {
      get().markFileDraftExternalConflict(root, inputPath, latestContent, latestSha256);
    },
    markMarkdownDraftDeleted: (root, inputPath) => {
      get().markFileDraftDeleted(root, inputPath);
    },
    acceptMarkdownDraftRemote: (root, inputPath, remoteContent, remoteSha256) => {
      get().acceptFileDraftRemote(root, inputPath, remoteContent, remoteSha256);
    },
    clearMarkdownDraft: (root, inputPath) => {
      get().clearFileDraft(root, inputPath);
    },

    flushDirtyDraftBeforeLeave: async (root, inputPath) => {
      const target = resolveDraftTarget(root, inputPath);
      if (!target) return true;
      const { safeRoot, normPath, key } = target;
      const entry = get().fileDrafts[key];
      if (!entry) return true;
      if (
        entry.saveState === 'saved' &&
        !entry.inFlight &&
        entry.draftContent === entry.savedContent
      ) {
        return true;
      }
      if (entry.saveState === 'conflict' || entry.saveState === 'deleted') {
        return false;
      }
      // BUG 0110：标签离开守卫限时等待自动保存，超时立即释放锁并放行关闭，绝不因写盘挂起锁死标签页。
      let timedOut = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const res = await Promise.race([
        get().saveFileDraft(safeRoot, normPath),
        new Promise<SaveFileDraftResult>((resolve) => {
          timer = setTimeout(() => {
            timedOut = true;
            resolve({ ok: false, error: '保存响应超时' });
          }, LEAVE_GUARD_FLUSH_TIMEOUT_MS);
        }),
      ]).finally(() => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
      });
      if (timedOut) {
        draftSaveInFlight.delete(key);
        set((prev) => {
          const cur = prev.fileDrafts[key];
          if (!cur) return prev;
          return withDrafts({
            ...prev.fileDrafts,
            [key]: {
              ...cur,
              inFlight: false,
              savingRevision: null,
              requestGen: cur.requestGen + 1,
              saveState: 'error',
              errorMessage: '保存响应超时，草稿仍保留在本地',
            },
          });
        });
        useUiStore.getState().pushToast('文件保存响应较慢，已解除关闭锁定，未保存内容仍保留在草稿中', 'warning');
        return true;
      }
      return res.ok;
    },

    formatPendingReviewForComposer: () => formatPendingReviewForComposer(get().pendingReviewComments),

    loadFileDiff: (root, inputPath, staged, options) => {
      const normalizedPath = tryNormalizeWorkspaceRelativePath(root, inputPath);
      if (!normalizedPath) {
        return Promise.reject(new Error('该路径不在当前工作区或已挂载仓库范围内，暂无法读取差异'));
      }
      const path = normalizedPath;
      const key = fileDiffKey(root, path, staged);
      const priority: DiffLoadPriority = options?.priority ?? 'normal';
      const force = Boolean(options?.force);
      const cached = get().fileDiffCache[key];
      const git = get().gitStatusByRoot[root] ?? (get().gitStatusRoot === root ? get().gitStatus : null);
      const oldPath = git?.changes.find((item) => item.path === path)?.oldPath || undefined;
      if (!force && cached?.source === 'daemon_rpc') return Promise.resolve(cached);
      const pending = diffRequests.get(key);
      if (pending && !force) {
        diffScheduler.prioritize(key, priority);
        return pending;
      }
      if (pending && force) {
        diffScheduler.cancel(key);
      }

      const diffClient = scopedClient();
      const request: Promise<FileDiffData> = diffScheduler
        .schedule(
          key,
          async () => {
            let result: FileDiffData | undefined;
            let unsupportedRpc = false;
            if (get().gitCapabilities.supportsFileDiffRpc !== false) {
              try {
                const response = await diffClient.getFileDiff({ workspaceRoot: root, relativePath: path, staged });
                result = { ...response, filePath: path, oldPath, staged, source: 'daemon_rpc' };
              } catch (error) {
                if (!isUnimplemented(error)) throw error;
                unsupportedRpc = true;
              }
            }
            if (!result) {
              // BUG 0114：严禁从聊天时间线工具输出启发式伪造 Unified Diff；旧版 Daemon 不支持 GetFileDiff 时诚实返回空差异。
              result = {
                filePath: path,
                oldPath,
                staged,
                unifiedDiff: '',
                additions: 0,
                deletions: 0,
                hunkCount: 0,
                isBinary: false,
                truncated: false,
                source: 'session_fallback',
              };
            }
            return { data: result, unsupportedRpc };
          },
          priority,
        )
        .then(({ data, unsupportedRpc }) => {
          if (diffRequests.get(key) === request) {
            set((prev) => {
              const unchanged = isSameFileDiffData(prev.fileDiffCache[key], data);
              const nextCaps =
                unsupportedRpc
                  ? { ...prev.gitCapabilities, supportsFileDiffRpc: false }
                  : data.source === 'daemon_rpc' && prev.gitCapabilities.supportsFileDiffRpc !== true
                    ? { ...prev.gitCapabilities, supportsFileDiffRpc: true }
                    : prev.gitCapabilities;
              if (unchanged && nextCaps === prev.gitCapabilities) {
                return prev;
              }
              return {
                ...(unchanged
                  ? {}
                  : {
                      fileDiffCache: putWithLruLimit(
                        prev.fileDiffCache,
                        key,
                        data,
                        FILE_DIFF_CACHE_MAX_ENTRIES,
                      ),
                    }),
                ...(nextCaps !== prev.gitCapabilities && { gitCapabilities: nextCaps }),
              };
            });
          }
          return data;
        })
        .finally(() => {
          if (diffRequests.get(key) === request) diffRequests.delete(key);
        });
      diffRequests.set(key, request);
      return request;
    },

    cancelQueuedFileDiff: (root, inputPath, staged) => {
      const normalizedPath = tryNormalizeWorkspaceRelativePath(root, inputPath);
      if (!normalizedPath) return;
      const key = fileDiffKey(root, normalizedPath, staged);
      if (diffScheduler.cancel(key)) {
        diffRequests.delete(key);
      }
    },

    cancelLowPriorityDiffLoads: () => {
      // 同一轮 effect 清理后可能立即挂载该文件，不能等 Promise.finally 才移除已取消的请求。
      diffScheduler.cancelLowPriority((key) => diffRequests.delete(key));
    },

    setDiffViewActivity: (active, roots, sheetActive = false) => {
      const normalizedRoots: string[] = [];
      const seen = new Set<string>();
      const canonicalMap = get().canonicalRoots;
      if (active) {
        for (const raw of roots) {
          const clean = sanitizeWorkspaceRpcRoot(raw);
          if (!clean) continue;
          if (!seen.has(clean)) {
            seen.add(clean);
            normalizedRoots.push(clean);
          }
          const canonical = canonicalMap[clean];
          if (canonical && !seen.has(canonical)) {
            seen.add(canonical);
            normalizedRoots.push(canonical);
          }
        }
      }

      const effectiveActive = active && normalizedRoots.length > 0;
      const effectiveSheetActive = effectiveActive && Boolean(sheetActive);
      const prev = get();
      const sameRoots =
        prev.diffActiveRoots.length === normalizedRoots.length &&
        prev.diffActiveRoots.every((item, idx) => item === normalizedRoots[idx]);

      if (!effectiveSheetActive) {
        get().cancelLowPriorityDiffLoads();
      }

      if (sameRoots && prev.diffSheetActive === effectiveSheetActive) {
        return;
      }

      const dirtyToReconcile: Array<{
        root: string;
        paths: readonly string[];
        gitMetaChanged: boolean;
        overflow: boolean;
      }> = [];
      let nextDirtyByRoot = prev.diffDirtyByRoot;
      if (effectiveActive) {
        for (const root of normalizedRoots) {
          const dirty = prev.diffDirtyByRoot[root];
          if (!dirty) continue;
          dirtyToReconcile.push({
            root,
            paths: dirty.paths,
            gitMetaChanged: dirty.gitMetaChanged,
            overflow: dirty.overflow,
          });
          if (nextDirtyByRoot === prev.diffDirtyByRoot) {
            nextDirtyByRoot = { ...prev.diffDirtyByRoot };
          }
          delete nextDirtyByRoot[root];
        }
      }

      set({
        diffActiveRoots: normalizedRoots,
        diffSheetActive: effectiveSheetActive,
        ...(nextDirtyByRoot !== prev.diffDirtyByRoot && { diffDirtyByRoot: nextDirtyByRoot }),
      });

      // 从非激活态切回实际查看 Diff 时，对累计脏记录做静默 SWR 对账与局部受影响文件补拉（绝不整仓清屏）。
      for (const item of dirtyToReconcile) {
        void get().loadWorkspaceGit(item.root, { silent: true }).catch(() => {});
        const cache = get().fileDiffCache;
        for (const relPath of item.paths) {
          for (const staged of [false, true] as const) {
            const key = fileDiffKey(item.root, relPath, staged);
            if (cache[key]) {
              void get()
                .loadFileDiff(item.root, relPath, staged, { priority: 'normal', force: true })
                .catch(() => {});
            }
          }
        }
      }
    },

    handleCallbackFrame: (frame) => {
      const frameNodeId = (frame.nodeId ?? '').trim();
      if (frameNodeId && get().activeNodeId !== 'default' && frameNodeId !== get().activeNodeId) {
        return;
      }
      const cb =
        frame.payload === 'workspaceDiffChanged'
          ? frame.workspaceDiffChanged
          : frame.workspaceDiffChanged ?? null;
      if (!cb) return;
      const rawRoot = sanitizeWorkspaceRpcRoot(cb.workspaceRoot);
      if (!rawRoot) return;

      const state = get();
      const aliases = Object.entries(state.canonicalRoots)
        .filter(([, canonical]) => canonical === rawRoot)
        .map(([alias]) => alias);
      const targetRoots = [...new Set([rawRoot, ...aliases])];
      const incomingRev = Number(cb.revision || 0) || 0;

      const swrRefetchTargets: Array<{
        root: string;
        path: string;
        staged: boolean;
        priority: DiffLoadPriority;
      }> = [];
      const reconcileStatusRoots: string[] = [];

      set((prev) => {
        let nextCaps = prev.gitCapabilities;
        if (nextCaps.supportsDiffCallback !== true) {
          nextCaps = { ...nextCaps, supportsDiffCallback: true };
        }
        let nextRevisions = prev.diffSyncRevisionByRoot;
        let nextDirtyByRoot = prev.diffDirtyByRoot;
        let nextDiffCache = prev.fileDiffCache;
        let nextGitStatusByRoot = prev.gitStatusByRoot;
        let nextGitStatus = prev.gitStatus;

        for (const root of targetRoots) {
          const prevRev = nextRevisions[root] ?? 0;
          if (incomingRev > 0 && incomingRev <= prevRev) {
            continue;
          }
          const revisionGap = prevRev > 0 && incomingRev > prevRev + 1;
          if (incomingRev > 0) {
            if (nextRevisions === prev.diffSyncRevisionByRoot) {
              nextRevisions = { ...prev.diffSyncRevisionByRoot };
            }
            nextRevisions[root] = incomingRev;
          }

          const isActiveDiffRoot = prev.diffActiveRoots.includes(root);
          const changedPathSet = new Set<string>();
          for (const p of cb.changedPaths ?? []) {
            if (p) changedPathSet.add(p);
          }
          for (const u of cb.fileUpdates ?? []) {
            if (u.relativePath) changedPathSet.add(u.relativePath);
          }

          contentsQueue.invalidate(root, revisionGap ? undefined : [...changedPathSet]);
          if (!isActiveDiffRoot) {
            // 非激活态（用户未在看 Diff）：零 GetFileDiff 请求、零重型 Diff 渲染，仅记录轻量脏水位供切回查看时对齐。
            const existingDirty = nextDirtyByRoot[root];
            const mergedPaths = new Set<string>(existingDirty?.paths ?? []);
            for (const p of changedPathSet) {
              if (mergedPaths.size >= 128) break;
              mergedPaths.add(p);
            }
            if (nextDirtyByRoot === prev.diffDirtyByRoot) {
              nextDirtyByRoot = { ...prev.diffDirtyByRoot };
            }
            nextDirtyByRoot[root] = {
              paths: [...mergedPaths],
              gitMetaChanged: Boolean(existingDirty?.gitMetaChanged || cb.gitMetaChanged || revisionGap),
              overflow: Boolean(existingDirty?.overflow || cb.overflow || mergedPaths.size >= 128),
            };
            continue;
          }

          // 激活查看态：按单文件回调原地增量更新 fileDiffCache 与 gitStatusByRoot，零全局刷新。
          for (const update of cb.fileUpdates ?? []) {
            const relPath = update.relativePath || update.change?.path || '';
            if (!relPath) continue;
            const staged = Boolean(update.staged);
            const key = fileDiffKey(root, relPath, staged);

            if (update.removed) {
              if (key in nextDiffCache) {
                if (nextDiffCache === prev.fileDiffCache) {
                  nextDiffCache = { ...prev.fileDiffCache };
                }
                delete nextDiffCache[key];
              }
              diffRequests.delete(key);
              diffScheduler.cancel(key);
              continue;
            }

            if (update.diff && !update.diffOmitted) {
              const nextEntry: FileDiffData = {
                unifiedDiff: update.diff.unifiedDiff ?? '',
                additions: update.diff.additions ?? 0,
                deletions: update.diff.deletions ?? 0,
                hunkCount: update.diff.hunkCount ?? 0,
                isBinary: Boolean(update.diff.isBinary),
                truncated: Boolean(update.diff.truncated),
                filePath: relPath,
                oldPath: update.change?.oldPath || nextDiffCache[key]?.oldPath || undefined,
                staged,
                source: 'daemon_rpc',
              };
              if (!isSameFileDiffData(nextDiffCache[key], nextEntry)) {
                nextDiffCache = putWithLruLimit(
                  nextDiffCache,
                  key,
                  nextEntry,
                  FILE_DIFF_CACHE_MAX_ENTRIES,
                );
              }
            } else if (
              key in nextDiffCache ||
              (prev.diffSheetActive &&
                prev.selectedFilePath === relPath &&
                prev.selectedDiffStaged === staged)
            ) {
              // 回调省略了超大/批量正文：保留旧画面（绝不删缓存闪白），仅对受影响单文件发起 SWR 原地补拉。
              swrRefetchTargets.push({
                root,
                path: relPath,
                staged,
                priority:
                  prev.selectedFilePath === relPath && prev.selectedDiffStaged === staged
                    ? 'high'
                    : 'normal',
              });
            }
          }

          const prevStatusForRoot =
            nextGitStatusByRoot[root] ?? (prev.gitStatusRoot === root ? prev.gitStatus : null);
          const patchedStatus = applyWorkspaceDiffCallbackToGitStatus(prevStatusForRoot, cb);
          if (patchedStatus && patchedStatus !== prevStatusForRoot) {
            if (nextGitStatusByRoot === prev.gitStatusByRoot) {
              nextGitStatusByRoot = { ...prev.gitStatusByRoot };
            }
            delete nextGitStatusByRoot[root];
            nextGitStatusByRoot[root] = patchedStatus;
            if (prev.gitStatusRoot === root) {
              nextGitStatus = patchedStatus;
            }
          }

          if (cb.gitMetaChanged || cb.overflow || revisionGap) {
            reconcileStatusRoots.push(root);
          }
        }

        if (
          nextCaps === prev.gitCapabilities &&
          nextRevisions === prev.diffSyncRevisionByRoot &&
          nextDirtyByRoot === prev.diffDirtyByRoot &&
          nextDiffCache === prev.fileDiffCache &&
          nextGitStatusByRoot === prev.gitStatusByRoot &&
          nextGitStatus === prev.gitStatus
        ) {
          return prev;
        }
        return {
          ...(nextCaps !== prev.gitCapabilities && { gitCapabilities: nextCaps }),
          ...(nextRevisions !== prev.diffSyncRevisionByRoot && { diffSyncRevisionByRoot: nextRevisions }),
          ...(nextDirtyByRoot !== prev.diffDirtyByRoot && { diffDirtyByRoot: nextDirtyByRoot }),
          ...(nextDiffCache !== prev.fileDiffCache && { fileDiffCache: nextDiffCache }),
          ...(nextGitStatusByRoot !== prev.gitStatusByRoot && {
            gitStatusByRoot: trimRecordLru(
              nextGitStatusByRoot,
              MAX_GIT_STATUS_ROOTS,
              new Set(
                [prev.workspaceRoot, prev.gitTargetRoot, prev.gitStatusRoot].filter(
                  (item): item is string => Boolean(item),
                ),
              ),
            ),
          }),
          ...(nextGitStatus !== prev.gitStatus && { gitStatus: nextGitStatus }),
        };
      });

      for (const target of swrRefetchTargets) {
        void get()
          .loadFileDiff(target.root, target.path, target.staged, {
            priority: target.priority,
            force: true,
          })
          .catch(() => {});
      }
      for (const root of reconcileStatusRoots) {
        get().scheduleWorkspaceGitRefresh(root, 180);
        if (loadedGitHistoryRoots.has(root)) {
          get().scheduleGitHistoryRefresh(root, 200);
        }
      }
    },

    createWorktree: async (input) => {
      const result = await scopedClient().createWorktree(input);
      await get().loadWorkspaceGit(get().gitTargetRoot ?? input.workspaceRoot);
      return result;
    },

    removeWorktree: async (input) => {
      const result = await scopedClient().removeWorktree(input);
      if (result && get().gitTargetRoot === input.worktreePath) get().setGitTargetRoot(null);
      await get().loadWorkspaceGit(get().gitTargetRoot ?? input.workspaceRoot);
      return result;
    },

    stageFiles: (workspaceRoot, paths, unstage = false) => {
      const client = scopedClient();
      return mutateGit(
        workspaceRoot,
        () => client.stageWorkspaceFiles({ workspaceRoot, paths, unstage }),
        paths,
      );
    },

    discardFiles: async (workspaceRoot, paths) => {
      if (!paths.length) throw new Error('请选择要回滚的文件');
      const client = scopedClient();
      const result = await mutateGit(
        workspaceRoot,
        () => client.discardWorkspaceFiles({ workspaceRoot, paths }),
        paths,
      );
      get().invalidateDirectories(workspaceRoot, paths.map(parentDirectory));
      return result;
    },

    commitChanges: (workspaceRoot, message, amend = false) => {
      if (!message.trim()) return Promise.reject(new Error('请输入提交说明'));
      const prior = get().gitStatusByRoot[workspaceRoot] ?? (get().gitStatusRoot === workspaceRoot ? get().gitStatus : null);
      const client = scopedClient();
      return mutateGit(
        workspaceRoot,
        () => client.commitWorkspaceChanges({ workspaceRoot, message: message.trim(), amend }),
        amend || !prior
          ? undefined
          : prior.changes.flatMap((item) => [item.path, item.oldPath].filter(Boolean)),
      ).then((res) => {
        get().scheduleGitHistoryRefresh(workspaceRoot, 80);
        return res;
      });
    },

    loadDirectory: async (root, dir = '', includeIgnored = true, options) => {
      const safeRoot = sanitizeWorkspaceRpcRoot(root);
      if (!safeRoot) return [];
      const targetNodeId = currentWsNodeId();
      const key = workspaceCacheKey(safeRoot, dir);
      const cached = get().directoryCache[key];
      if (!options?.force && cached && (!includeIgnored || !filteredDirectories.has(key))) {
        return includeIgnored ? cached : cached.filter((entry) => !entry.isIgnored);
      }
      const loadKey = `${targetNodeId}::${key}::${includeIgnored ? 'all' : 'visible'}${options?.force ? '::force' : ''}`;
      const existingLoad = directoryLoads.get(loadKey);
      if (existingLoad) return existingLoad;

      const epoch = generation;
      const revision = version(readVersions, safeRoot);
      const current = () =>
        generation === epoch &&
        currentWsNodeId() === targetNodeId &&
        version(readVersions, safeRoot) === revision;
      const lockedClient = scopedClient(targetNodeId);
      const loadPromise = (async () => {
        let entries: DirectoryEntry__Output[] | undefined;
        if (get().supportsFsRpc !== false) {
          try {
            ({ entries } = await lockedClient.listDirectory({ workspaceRoot: safeRoot, relativeDir: dir, includeIgnored }));
            failedWatchDirsByKey.delete(`${targetNodeId}::${key}`);
            if (current() && get().supportsFsRpc !== true) set({ supportsFsRpc: true });
          } catch (error) {
            if (dir !== '') {
              failedWatchDirsByKey.add(`${targetNodeId}::${key}`);
            }
            // BUG 0131：非工作区根目录在磁盘上已被删除/移动/切分支消失时，静默自愈剪枝陈旧 expandedDirs，
            // 严禁向上冒泡为整栏「无法加载文件列表」误报并导致重试死循环。
            if (dir !== '' && isNotFoundError(error)) {
              if (current()) {
                get().pruneExpandedDir(safeRoot, dir);
              }
              return [];
            }
            if (!isUnimplemented(error)) throw error;
            if (current() && get().supportsFsRpc !== false) set({ supportsFsRpc: false });
          }
        }
        entries ??= mentionDirectoryEntries(safeRoot, dir, await get().completeMention(safeRoot, '', 300));
        if (current() && (options?.force || includeIgnored || !get().directoryCache[key] || filteredDirectories.has(key))) {
          const prevEntries = get().directoryCache[key];
          const hadRootBefore = dir === '' && Boolean(prevEntries);
          const wasFiltered = filteredDirectories.has(key);
          if (includeIgnored) filteredDirectories.delete(key);
          else filteredDirectories.add(key);
          // 结果与旧缓存条目完全一致时跳过 setState，保持 directoryCache 引用稳定，零多余重渲染。
          const resolvedEntries = entries;
          const childDirPaths = new Set(
            resolvedEntries.filter((entry) => entry.isDir).map((entry) => entry.path),
          );
          const dirPrefix = dir ? `${dir}/` : '';
          const existingExpanded = get().expandedDirs[safeRoot] ?? [];
          const prunedExpanded = existingExpanded.filter((expandedPath) => {
            if (dirPrefix && !expandedPath.startsWith(dirPrefix)) return true;
            const remainder = dirPrefix ? expandedPath.slice(dirPrefix.length) : expandedPath;
            const directChildSegment = remainder.split('/')[0];
            if (!directChildSegment) return true;
            const directChildPath = dirPrefix ? `${dirPrefix}${directChildSegment}` : directChildSegment;
            return childDirPaths.has(directChildPath);
          });
          const didPruneExpanded = prunedExpanded.length !== existingExpanded.length;
          const cacheChanged =
            !prevEntries || !isSameDirectoryEntries(prevEntries, resolvedEntries) || (includeIgnored && wasFiltered);
          if (cacheChanged || didPruneExpanded) {
            set((prev) => {
              let nextDirCache = cacheChanged
                ? upsertRecordLru(
                    prev.directoryCache,
                    key,
                    resolvedEntries,
                    MAX_DIRECTORY_CACHE_ENTRIES,
                    collectProtectedDirectoryCacheKeys(prev, [key]),
                  )
                : prev.directoryCache;
              if (didPruneExpanded) {
                const keptSet = new Set(prunedExpanded);
                const removedPaths = existingExpanded.filter((p) => !keptSet.has(p));
                const filteredEntries = Object.entries(nextDirCache).filter(([cacheKey]) => {
                  if (!cacheKey.startsWith(`${safeRoot}::`)) return true;
                  const rel = cacheKey.slice(safeRoot.length + 2);
                  return !removedPaths.some((stale) => rel === stale || rel.startsWith(`${stale}/`));
                });
                if (filteredEntries.length !== Object.keys(nextDirCache).length) {
                  nextDirCache = Object.fromEntries(filteredEntries);
                }
                for (const stale of removedPaths) {
                  for (const fKey of filteredDirectories) {
                    if (fKey === workspaceCacheKey(safeRoot, stale) || fKey.startsWith(`${workspaceCacheKey(safeRoot, stale)}/`)) {
                      filteredDirectories.delete(fKey);
                    }
                  }
                }
              }
              return {
                ...(nextDirCache !== prev.directoryCache ? { directoryCache: nextDirCache } : {}),
                ...(didPruneExpanded
                  ? { expandedDirs: { ...prev.expandedDirs, [safeRoot]: prunedExpanded } }
                  : {}),
              };
            });
            if (didPruneExpanded) {
              scheduleWatchRegistration(safeRoot, prunedExpanded);
            }
          } else {
            entries = prevEntries;
          }
          // 首次加载根目录后自动将一级子目录纳入目录监听，消除未展开子目录新建文件的感知盲区（BUG 0050）；
          // Home 根目录浏览显式跳过自动预监听以防 macOS TCC 弹窗风暴（design/0102）。
          if (
            dir === '' &&
            !hadRootBefore &&
            activeWatchedRoots.has(safeRoot) &&
            !isNodeHomeWorkspaceRoot(safeRoot)
          ) {
            scheduleWatchRegistration(safeRoot, get().expandedDirs[safeRoot] ?? []);
          }
        }
        return includeIgnored ? entries : entries.filter((entry) => !entry.isIgnored);
      })().finally(() => {
        directoryLoads.delete(loadKey);
      });

      directoryLoads.set(loadKey, loadPromise);
      return loadPromise;
    },

    setExpandedDirs: (root, dirs) => {
      const safeRoot = sanitizeWorkspaceRpcRoot(root);
      if (!safeRoot) return;
      const relativeDirs = [...new Set(dirs.filter(Boolean))];
      set((prev) => ({ expandedDirs: { ...prev.expandedDirs, [safeRoot]: relativeDirs } }));
      scheduleWatchRegistration(safeRoot, relativeDirs);
    },

    toggleExpandedDir: (root, dir) => {
      const dirs = get().expandedDirs[root] ?? [];
      get().setExpandedDirs(root, dirs.includes(dir) ? dirs.filter((item) => item !== dir) : [...dirs, dir]);
    },

    pruneExpandedDir: (root, staleDir) => {
      const safeRoot = sanitizeWorkspaceRpcRoot(root);
      const cleanStale = staleDir.trim().replace(/^\/+|\/+$/g, '');
      if (!safeRoot || !cleanStale) return;
      const matchesStale = (candidate: string) =>
        candidate === cleanStale || candidate.startsWith(`${cleanStale}/`);
      const parentDir = parentDirectory(cleanStale);
      const parentCacheKey = workspaceCacheKey(safeRoot, parentDir);

      let nextExpandedForWatch: string[] | null = null;
      set((prev) => {
        const currentExpanded = prev.expandedDirs[safeRoot] ?? [];
        const nextExpanded = currentExpanded.filter((item) => !matchesStale(item));
        const expandedChanged = nextExpanded.length !== currentExpanded.length;
        if (expandedChanged) {
          nextExpandedForWatch = nextExpanded;
        }

        let dirCacheChanged = false;
        const nextDirCache: Record<string, DirectoryEntry__Output[]> = {};
        for (const [cacheKey, list] of Object.entries(prev.directoryCache)) {
          if (cacheKey.startsWith(`${safeRoot}::`)) {
            const rel = cacheKey.slice(safeRoot.length + 2);
            if (matchesStale(rel)) {
              dirCacheChanged = true;
              continue;
            }
          }
          if (cacheKey === parentCacheKey) {
            const filteredParent = list.filter((entry) => entry.path !== cleanStale);
            if (filteredParent.length !== list.length) {
              dirCacheChanged = true;
              nextDirCache[cacheKey] = filteredParent;
              continue;
            }
          }
          nextDirCache[cacheKey] = list;
        }

        for (const fKey of filteredDirectories) {
          if (fKey.startsWith(`${safeRoot}::`) && matchesStale(fKey.slice(safeRoot.length + 2))) {
            filteredDirectories.delete(fKey);
          }
        }

        if (!expandedChanged && !dirCacheChanged) {
          return prev;
        }
        return {
          ...(expandedChanged
            ? { expandedDirs: { ...prev.expandedDirs, [safeRoot]: nextExpanded } }
            : {}),
          ...(dirCacheChanged ? { directoryCache: nextDirCache } : {}),
        };
      });
      if (nextExpandedForWatch) {
        scheduleWatchRegistration(safeRoot, nextExpandedForWatch);
      }
    },

    invalidateDirectories: (changedRoot, changedDirs, gitChanged = false, nodeId) => {
      const cleanNodeId = (nodeId ?? '').trim();
      if (cleanNodeId && get().activeNodeId !== 'default' && cleanNodeId !== get().activeNodeId) {
        // 后台节点的目录失效仅精准清理其分桶缓存，绝不污染当前聚焦节点的同名路径缓存。
        set((prev) => {
          const bucket = prev.byNode[cleanNodeId];
          if (!bucket) return prev;
          const prefix = `${changedRoot}::`;
          const nextDirCache = Object.fromEntries(
            Object.entries(bucket.directoryCache).filter(([k]) => !k.startsWith(prefix)),
          );
          const nextMentions = Object.fromEntries(
            Object.entries(bucket.mentionsCache).filter(([k]) => !k.startsWith(prefix)),
          );
          return {
            byNode: {
              ...prev.byNode,
              [cleanNodeId]: {
                ...bucket,
                directoryCache: nextDirCache,
                mentionsCache: nextMentions,
              },
            },
          };
        });
        return;
      }
      const aliases = Object.entries(get().canonicalRoots)
        .filter(([alias, canonical]) => alias !== changedRoot && canonical === changedRoot)
        .map(([alias]) => alias);
      const foreground = get().gitTargetRoot || get().gitStatusRoot || get().workspaceRoot || aliases[0] || changedRoot;
      const changed = new Set(changedDirs.map((dir) => dir === '.' ? '' : dir));
      const hasExplicitDirs = changed.size > 0;
      const affected = (dir: string) => {
        if (changed.has(dir)) return true;
        while (dir.includes('/')) {
          dir = parentDirectory(dir);
          if (changed.has(dir)) return true;
        }
        return false;
      };
      const activeVisiblePreviewKeys = getActiveVisibleFilePreviewKeys();
      const canonicalRoots = get().canonicalRoots;
      for (const root of [changedRoot, ...aliases]) {
        contentsQueue.invalidate(root);
        bump(readVersions, root);
        const inRoot = (key: string) => key.startsWith(`${root}::`);
        for (const key of filteredDirectories) {
          if (inRoot(key) && (gitChanged || affected(key.slice(root.length + 2)))) filteredDirectories.delete(key);
        }
        // 纯 Git 状态变动（无明确目录结构增删）时保留 directoryCache 且不无条件重建无关缓存引用。
        set((prev) => {
          let nextDirCache = prev.directoryCache;
          if (hasExplicitDirs) {
            const hasDirMatch = Object.keys(prev.directoryCache).some(
              (key) => inRoot(key) && affected(key.slice(root.length + 2)),
            );
            if (hasDirMatch) {
              nextDirCache = Object.fromEntries(
                Object.entries(prev.directoryCache).filter(
                  ([key]) => !inRoot(key) || !affected(key.slice(root.length + 2)),
                ),
              );
            }
          }

          // BUG 0175：当前正在预览的文件严禁在目录变动通知到达时先同步删除 filePreviewCache，
          // 保留旧缓存交由后段异步 force:true 校对复用 SHA-256 短路，杜绝编辑/阅读组件闪卸与滚顶。
          const shouldKeepPreview = (key: string, entry: CachedFilePreview): boolean => {
            if (!inRoot(key) || !affected(parentDirectory(entry.path))) return true;
            if (activeVisiblePreviewKeys.has(key)) return true;
            const draft = prev.fileDrafts[key];
            if (
              draft &&
              (draft.inFlight ||
                draft.saveState !== 'saved' ||
                (Boolean(draft.lastWrittenSha256) && entry.sha256 === draft.lastWrittenSha256))
            ) {
              return true;
            }
            return false;
          };

          let nextPreviewCache = prev.filePreviewCache;
          const hasPreviewMatch = Object.entries(prev.filePreviewCache).some(
            ([key, entry]) => !shouldKeepPreview(key, entry),
          );
          if (hasPreviewMatch) {
            nextPreviewCache = Object.fromEntries(
              Object.entries(prev.filePreviewCache).filter(([key, entry]) => {
                if (shouldKeepPreview(key, entry)) return true;
                if (entry.binaryObjectUrl) URL.revokeObjectURL(entry.binaryObjectUrl);
                filePreviewExpiresAt.delete(key);
                return false;
              }),
            );
          }

          // 仅在明确目录结构变更时才清理 mentionsCache；纯 .git 波动交由 loadWorkspaceGit 检测到文件增删后再精准清理。
          let nextMentionsCache = prev.mentionsCache;
          if (hasExplicitDirs && Object.keys(prev.mentionsCache).some((key) => inRoot(key))) {
            nextMentionsCache = Object.fromEntries(
              Object.entries(prev.mentionsCache).filter(([key]) => !inRoot(key)),
            );
          }

          if (
            nextDirCache === prev.directoryCache &&
            nextPreviewCache === prev.filePreviewCache &&
            nextMentionsCache === prev.mentionsCache
          ) {
            return prev;
          }
          return {
            directoryCache: nextDirCache,
            filePreviewCache: nextPreviewCache,
            mentionsCache: nextMentionsCache,
          };
        });
        scheduleFilePreviewEviction();
        if (gitChanged) {
          // 同步将对应提交历史桶标记为待刷新，由顶部温和提示条驱动手动刷新（不强跳打断阅读，design/0070）。
          get().markGitHistoryStale(root);
          // BUG 0127：严禁在收到粗粒度 WorkspaceFsChangedNotice 时无差别清空整仓 fileDiffCache（杜绝全局闪屏重拉）。
          // - 支持 CallbackService Diff 回调时，由 WorkspaceDiffChangedCallback 按单文件粒度原地更新；
          // - 兼容旧版 Daemon 或非激活查看态时，仅标记轻量脏态并在 SWR Git 刷新返回后按差集精准剔除/局部补拉。
          const currentState = get();
          const supportsCallback = currentState.gitCapabilities.supportsDiffCallback === true;
          const isActiveDiffRoot = currentState.diffActiveRoots.includes(root);
          if (!isActiveDiffRoot && !supportsCallback) {
            set((prev) => {
              const existing = prev.diffDirtyByRoot[root];
              if (existing?.gitMetaChanged) return prev;
              return {
                diffDirtyByRoot: {
                  ...prev.diffDirtyByRoot,
                  [root]: {
                    paths: existing?.paths ?? [],
                    gitMetaChanged: true,
                    overflow: Boolean(existing?.overflow),
                  },
                },
              };
            });
          }
          // 活跃工作区与多挂载监听中的仓库均走防抖 SWR 静默刷新；未监听的非活跃工作区失效旧缓存。
          // 纯 Git 状态变动不再无差别强刷全部已缓存目录：RightFilesPane 的徽标直接叠加 gitStatusByRoot，
          // 若 Git 发现新增/删除文件，loadWorkspaceGit 会自动精准刷新受影响的父目录并失效 mentionsCache（BUG 0050）。
          if (foreground === root || activeWatchedRoots.has(root)) {
            if (!supportsCallback || !isActiveDiffRoot) {
              get().scheduleWorkspaceGitRefresh(root, 240, { background: foreground !== root });
            }
          } else {
            bump(gitVersions, root);
            set((prev) => {
              if (!(root in prev.gitStatusByRoot)) return prev;
              const nextByRoot = { ...prev.gitStatusByRoot };
              delete nextByRoot[root];
              return { gitStatusByRoot: nextByRoot };
            });
          }
        } else if (
          hasExplicitDirs &&
          (foreground === root || activeWatchedRoots.has(root)) &&
          get().gitStatusByRoot[root]?.isGitRepo
        ) {
          // 兼容旧版 Daemon 或纯目录变动事件：不误删无关文件 Diff 缓存，仅防抖静默刷新 Git 状态。
          get().scheduleWorkspaceGitRefresh(root, 320, { background: foreground !== root });
        }

        // 若前台活跃工作区收到目录变更通知且命中当前已展开目录，立即后台拉取目录与已打开预览，消除二次渲染等待。
        if (
          hasExplicitDirs &&
          (foreground === root || activeWatchedRoots.has(root)) &&
          typeof scopedClient().listDirectory === 'function'
        ) {
          const expandedSet = new Set(['', ...(get().expandedDirs[root] ?? [])]);
          for (const dir of expandedSet) {
            if (affected(dir)) {
              void get().loadDirectory(root, dir, true, { force: true }).catch(() => {});
            }
          }
          const uiState = useUiStore.getState();
          const inlineDetailActive = isRightBaseInlineDetail(uiState);
          const refreshedPaths = new Set<string>();
          for (const pane of uiState.panes) {
            const matchedTab = pane.selectedItemPath
              ? pane.openFileTabs.find(
                  (tab) =>
                    tab.path === pane.selectedItemPath &&
                    (!pane.selectedItemRoot || tab.root === pane.selectedItemRoot),
                ) ?? pane.openFileTabs.find((tab) => tab.path === pane.selectedItemPath)
              : undefined;
            const selectedIsExternal = Boolean(
              matchedTab && (matchedTab.isExternal || matchedTab.root === EXTERNAL_WORKSPACE_ROOT),
            );
            const paneRoot = sanitizeWorkspaceRpcRoot(matchedTab?.root || pane.selectedItemRoot || '');
            const matchesThisRoot =
              !paneRoot ||
              paneRoot === root ||
              canonicalRoots[paneRoot] === root ||
              canonicalRoots[root] === paneRoot;
            if (
              (pane.sheetOpen || inlineDetailActive) &&
              pane.activeTab === 'files' &&
              !pane.activePluginTabId &&
              pane.selectedItemPath &&
              !selectedIsExternal &&
              matchesThisRoot
            ) {
              const norm = tryNormalizeWorkspaceRelativePath(root, pane.selectedItemPath);
              if (norm && affected(parentDirectory(norm))) {
                const draft = get().fileDrafts[workspaceCacheKey(root, norm)];
                if (draft?.inFlight) continue;
                refreshedPaths.add(norm);
                const cachedEntry = get().filePreviewCache[workspaceCacheKey(root, norm)];
                const isImage =
                  cachedEntry?.requestedImage ?? /\.(?:svg|png|jpe?g|gif|webp|ico)$/i.test(norm);
                void get().readWorkspaceFile(root, norm, { allowImage: isImage, force: true }).catch(() => {});
              }
            }
          }
          // 后台未激活的 dirty/conflict 文本草稿也及时探测外部修改或删除（T11/T12）
          for (const draft of Object.values(get().fileDrafts)) {
            if (
              draft.workspaceRoot === root &&
              !draft.inFlight &&
              draft.saveState !== 'saved' &&
              !refreshedPaths.has(draft.filePath) &&
              affected(parentDirectory(draft.filePath))
            ) {
              refreshedPaths.add(draft.filePath);
              void get().readWorkspaceFile(root, draft.filePath, { force: true }).catch(() => {});
            }
          }
        }
      }
    },

    readWorkspaceFile: async (root, inputPath, { allowImage = false, offsetBytes, append = false, force = false } = {}) => {
      const safeRoot = sanitizeWorkspaceRpcRoot(root);
      if (!safeRoot || get().supportsFsRpc === false) return null;
      const path = tryNormalizeWorkspaceRelativePath(safeRoot, inputPath);
      if (!path) {
        throw new Error('该路径不在当前工作区或已挂载仓库范围内，暂无法直接预览');
      }
      const key = workspaceCacheKey(safeRoot, path);
      if (get().fileDrafts[key]?.inFlight) {
        return get().filePreviewCache[key] ?? null;
      }
      try {
        const preview = await readCachedFilePage({
          versionScope: safeRoot,
          cacheKey: key,
          previewPath: path,
          allowImage,
          offsetBytes,
          append,
          force,
          markWorkspaceFsRpc: true,
          shouldSkipCommit: () => Boolean(get().fileDrafts[key]?.inFlight),
          rpcCall: (offset) =>
            scopedClient().readWorkspaceFile({
              workspaceRoot: safeRoot,
              relativePath: path,
              offsetBytes: offset,
              maxBytes: FILE_PAGE_BYTES,
              allowBinaryImage: allowImage,
            }),
          retryFn: () => get().readWorkspaceFile(root, path, { allowImage }),
        });
        const draft = get().fileDrafts[key];
        if (preview && draft && !draft.inFlight) {
          const loadedFromStart = preview.loadedFromStart !== false;
          get().syncFileDraftBaseline(safeRoot, path, preview.textContent, preview.sha256, {
            loadedFromStart,
            complete: !preview.truncated && loadedFromStart,
          });
        }
        return preview;
      } catch (error) {
        if (isNotFoundError(error)) {
          const draft = get().fileDrafts[key];
          if (
            draft &&
            (draft.saveState === 'dirty' ||
              draft.saveState === 'saving' ||
              draft.saveState === 'conflict' ||
              draft.saveState === 'error' ||
              draft.draftContent !== draft.savedContent)
          ) {
            get().markFileDraftDeleted(safeRoot, path);
          } else if (key in get().filePreviewCache) {
            // 文件在外部被真实删除：淘汰保留在 SWR 中的旧预览，避免一直显示已删除文件的陈旧内容。
            set((prev) => {
              const existing = prev.filePreviewCache[key];
              if (!existing) return prev;
              if (existing.binaryObjectUrl) URL.revokeObjectURL(existing.binaryObjectUrl);
              filePreviewExpiresAt.delete(key);
              const nextCache = { ...prev.filePreviewCache };
              delete nextCache[key];
              return { filePreviewCache: nextCache };
            });
            scheduleFilePreviewEviction();
          }
        }
        throw error;
      }
    },

    loadFileDiffContents: async (input, signal) => {
      const safeRoot = sanitizeWorkspaceRpcRoot(input.workspaceRoot);
      if (!safeRoot) return null;
      const rel = input.commitHash
        ? input.relativePath.replace(/^\/+/, '')
        : tryNormalizeWorkspaceRelativePath(safeRoot, input.relativePath);
      if (!rel) return null;

      const nodeKey = get().activeNodeId || 'local';
      if (fullDiffContentsSupportByNode.get(nodeKey) === false) {
        return null;
      }

      const client = scopedClient();
      if (typeof client.getFileDiffContents !== 'function') {
        fullDiffContentsSupportByNode.set(nodeKey, false);
        return null;
      }

      const fetchContents = client.getFileDiffContents.bind(client);
      const key = JSON.stringify([nodeKey, safeRoot, rel, input]);
      return contentsQueue.load(key, safeRoot, rel, async () => {
        if (fullDiffContentsSupportByNode.get(nodeKey) === false) return null;
        try {
          const res = await fetchContents({ ...input, workspaceRoot: safeRoot, relativePath: rel });
          fullDiffContentsSupportByNode.set(nodeKey, true);
          return normalizeGetFileDiffContentsResponse(res);
        } catch (err) {
          if (!isUnimplemented(err)) throw err;
          fullDiffContentsSupportByNode.set(nodeKey, false);
          return null;
        }
      }, signal);
    },

    writeWorkspaceFile: async (root, inputPath, textContent, expectedSha256) => {
      const safeRoot = sanitizeWorkspaceRpcRoot(root);
      if (!safeRoot) {
        throw new Error('工作区路径无效，无法保存文件');
      }
      const path = tryNormalizeWorkspaceRelativePath(safeRoot, inputPath);
      if (!path) {
        throw new Error('该路径不在当前工作区或已挂载仓库范围内，无法保存');
      }
      const client = scopedClient();
      if (typeof client.writeWorkspaceFile !== 'function') {
        throw new Error('当前后台服务版本暂不支持直接保存文件，请升级并重启后台服务后重试');
      }
      const res = await client.writeWorkspaceFile({
        workspaceRoot: safeRoot,
        relativePath: path,
        textContent,
        ...(expectedSha256 ? { expectedSha256 } : {}),
      });
      const key = workspaceCacheKey(safeRoot, path);
      if (res.conflict) {
        set((state) => {
          const existingDraft = state.fileDrafts[key];
          if (!existingDraft) return state;
          return {
            fileDrafts: {
              ...state.fileDrafts,
              [key]: {
                ...existingDraft,
                saveState: 'conflict',
                inFlight: false,
                latestRemoteContent: res.latestTextContent,
                latestRemoteSha256: res.latestSha256,
              },
            },
          };
        });
        const conflictErr = Object.assign(
          new Error('文件已被外部修改，请对比差异后再决定保存方式'),
          {
            conflict: true,
            latestTextContent: res.latestTextContent,
            latestSha256: res.latestSha256,
          },
        );
        throw conflictErr;
      }
      const prev = get().filePreviewCache[key];
      const nextPreview: CachedFilePreview = {
        path,
        textContent,
        truncated: false,
        isBinary: false,
        detectedMime: prev?.detectedMime || 'text/plain; charset=utf-8',
        totalBytes: res.totalBytes,
        sha256: res.sha256,
        fetchedUnixMs: Date.now(),
        loadedFromStart: true,
      };
      contentsQueue.invalidate(safeRoot, [path]);
      const unstagedDiffKey = fileDiffKey(safeRoot, path, false);
      const stagedDiffKey = fileDiffKey(safeRoot, path, true);
      const activeVisibleDiffKeys = getActiveVisibleDiffKeys();
      const isDiffRootVisible = get().diffActiveRoots.includes(safeRoot);
      const keepUnstagedSwr =
        (isDiffRootVisible || activeVisibleDiffKeys.has(unstagedDiffKey)) &&
        unstagedDiffKey in get().fileDiffCache;
      const keepStagedSwr =
        (isDiffRootVisible || activeVisibleDiffKeys.has(stagedDiffKey)) &&
        stagedDiffKey in get().fileDiffCache;
      set((state) => {
        let nextDiffCache = state.fileDiffCache;
        if (
          (!keepUnstagedSwr && unstagedDiffKey in state.fileDiffCache) ||
          (!keepStagedSwr && stagedDiffKey in state.fileDiffCache)
        ) {
          nextDiffCache = { ...state.fileDiffCache };
          if (!keepUnstagedSwr) delete nextDiffCache[unstagedDiffKey];
          if (!keepStagedSwr) delete nextDiffCache[stagedDiffKey];
        }
        return {
          filePreviewCache: upsertBoundedFilePreviewCache(
            state.filePreviewCache,
            key,
            nextPreview,
          ),
          ...(nextDiffCache !== state.fileDiffCache ? { fileDiffCache: nextDiffCache } : {}),
        };
      });
      scheduleFilePreviewEviction();
      if (keepUnstagedSwr) {
        void get().loadFileDiff(safeRoot, path, false, { priority: 'high', force: true }).catch(() => {});
      }
      if (keepStagedSwr) {
        void get().loadFileDiff(safeRoot, path, true, { priority: 'high', force: true }).catch(() => {});
      }
      void get().loadWorkspaceGit(safeRoot).catch(() => {});
      return nextPreview;
    },

    readExternalFile: async (externalPath, { allowImage = false, offsetBytes, append = false, force = false } = {}) => {
      const cleanInput = (externalPath || '').trim();
      if (!cleanInput || cleanInput.includes('\0')) {
        throw new Error('外部文件路径无效');
      }
      const cleanPath = externalPathAliases.get(cleanInput) ?? cleanInput;
      const client = scopedClient();
      if (typeof client.readExternalFile !== 'function') {
        throw new Error('当前后台服务版本暂不支持读取外部文件，请升级并重启后台服务后重试');
      }
      const key = externalFileCacheKey(cleanPath);
      return readCachedFilePage({
        versionScope: EXTERNAL_WORKSPACE_ROOT,
        cacheKey: key,
        previewPath: cleanPath,
        allowImage,
        offsetBytes,
        append,
        force,
        markWorkspaceFsRpc: false,
        resolveCanonicalTarget: (resolved) => {
          const canonical = (resolved || '').trim() || cleanPath;
          externalPathAliases.set(cleanInput, canonical);
          externalPathAliases.set(cleanPath, canonical);
          return {
            canonicalPath: canonical,
            cacheKey: externalFileCacheKey(canonical),
          };
        },
        onCanonicalResolved: (canonical) => {
          if (canonical !== cleanPath) {
            if (get().selectedFilePath === cleanPath) {
              set({ selectedFilePath: canonical });
            }
            useUiStore.getState().resolveExternalFileTabPath(cleanPath, canonical);
          }
        },
        rpcCall: (offset) => {
          const cached = get().filePreviewCache[key];
          const targetPath = append && cached?.resolvedPath ? cached.resolvedPath : cleanPath;
          return client.readExternalFile!({
            path: targetPath,
            offsetBytes: offset,
            maxBytes: FILE_PAGE_BYTES,
            allowBinaryImage: allowImage,
          });
        },
        retryFn: () => get().readExternalFile(cleanPath, { allowImage }),
      });
    },

    pruneExpiredFilePreviews: (now = Date.now()) => {
      const currentCache = get().filePreviewCache;
      const entries = Object.entries(currentCache);
      if (entries.length === 0) {
        filePreviewExpiresAt.clear();
        clearFilePreviewEvictionTimer();
        return 0;
      }

      const activeKeys = getActiveVisibleFilePreviewKeys();
      let evicted = 0;
      const nextCache: Record<string, CachedFilePreview> = {};

      for (const [key, entry] of entries) {
        const expiresAt =
          filePreviewExpiresAt.get(key) ?? (entry.fetchedUnixMs || now) + FILE_PREVIEW_IDLE_TTL_MS;
        if (now >= expiresAt) {
          if (activeKeys.has(key)) {
            // 正在右侧预览面板可见阅读的文件顺延空闲窗口，避免阅读中途闪回加载态
            filePreviewExpiresAt.set(key, now + FILE_PREVIEW_IDLE_TTL_MS);
            nextCache[key] = entry;
          } else {
            if (entry.binaryObjectUrl) URL.revokeObjectURL(entry.binaryObjectUrl);
            filePreviewExpiresAt.delete(key);
            evicted += 1;
          }
        } else {
          filePreviewExpiresAt.set(key, expiresAt);
          nextCache[key] = entry;
        }
      }

      if (evicted > 0) {
        set({ filePreviewCache: nextCache });
      }
      scheduleFilePreviewEviction(now);
      return evicted;
    },

    projectNode: (nodeId) => {
      const nextNode = nodeId.trim() || 'default';
      set((prev) => {
        if (prev.activeNodeId === nextNode) return prev;
        const savedPrev = snapshotWorkspaceNodeBucket(prev);
        const nextByNode = {
          ...prev.byNode,
          [prev.activeNodeId]: savedPrev,
        };
        const targetBucket = nextByNode[nextNode] ?? createEmptyWorkspaceNodeBucket();
        return {
          activeNodeId: nextNode,
          byNode: nextByNode,
          ...targetBucket,
        };
      });
    },

    resetNode: (nodeId) => {
      const clean = nodeId.trim();
      if (!clean) return;
      const prefix = `${clean}::`;
      for (const [key, timer] of [...watches.entries()]) {
        if (key.startsWith(prefix)) {
          clearTimeout(timer);
          watches.delete(key);
        }
      }
      for (const [key, timer] of [...gitRefreshTimers.entries()]) {
        if (key.startsWith(prefix)) {
          clearTimeout(timer);
          gitRefreshTimers.delete(key);
        }
      }
      for (const key of [...gitInflight.keys()]) {
        if (key.startsWith(prefix)) gitInflight.delete(key);
      }
      for (const key of [...activeWatchedRoots]) {
        if (key.startsWith(prefix)) activeWatchedRoots.delete(key);
      }
      for (const key of [...unsupportedWatchRoots]) {
        if (key.startsWith(prefix)) unsupportedWatchRoots.delete(key);
      }
      contentsQueue.invalidate();
      fullDiffContentsSupportByNode.delete(clean);
      for (const key of [...directoryLoads.keys()]) {
        if (key.startsWith(prefix)) directoryLoads.delete(key);
      }
      const state = get();
      const targetBucket =
        state.activeNodeId === clean ? snapshotWorkspaceNodeBucket(state) : state.byNode[clean];
      if (targetBucket) {
        for (const preview of Object.values(targetBucket.filePreviewCache)) {
          if (preview.binaryObjectUrl) URL.revokeObjectURL(preview.binaryObjectUrl);
        }
      }
      set((prev) => {
        const nextByNode = { ...prev.byNode };
        delete nextByNode[clean];
        if (prev.activeNodeId === clean) {
          return {
            byNode: nextByNode,
            ...createEmptyWorkspaceNodeBucket(),
          };
        }
        return { byNode: nextByNode };
      });
    },

    reset: () => {
      generation++;
      gitVersions.clear();
      gitWrites.clear();
      gitReads.clear();
      readVersions.clear();
      diffScheduler.clearQueued();
      diffRequests.clear();
      externalPathAliases.clear();
      filePreviewExpiresAt.clear();
      clearFilePreviewEvictionTimer();
      skillsRequestSeq += 1;
      slashCommandsRequestSeq += 1;
      for (const timer of watches.values()) clearTimeout(timer);
      watches.clear();
      for (const timer of gitRefreshTimers.values()) clearTimeout(timer);
      gitRefreshTimers.clear();
      for (const timer of filesRefreshTimers.values()) clearTimeout(timer);
      filesRefreshTimers.clear();
      gitInflight.clear();
      activeWatchedRoots.clear();
      unsupportedWatchRoots.clear();
      contentsQueue.invalidate();
      fullDiffContentsSupportByNode.clear();
      failedWatchDirsByKey.clear();
      filteredDirectories.clear();
      directoryLoads.clear();
      draftSaveInFlight.clear();
      inFlightPersistedReviewEdits.clear();
      revealNonce = 0;
      revealMarkdownNonce = 0;
      revealSourceLineNonce = 0;
      historyRequestSeq.clear();
      historyLoadMoreInFlight.clear();
      loadedGitHistoryRoots.clear();
      for (const timer of historyRefreshTimers.values()) clearTimeout(timer);
      historyRefreshTimers.clear();
      commitDetailInFlight.clear();
      commitFileDiffInFlight.clear();
      const prevState = get();
      for (const preview of Object.values(prevState.filePreviewCache)) {
        if (preview.binaryObjectUrl) URL.revokeObjectURL(preview.binaryObjectUrl);
      }
      for (const bucket of Object.values(prevState.byNode)) {
        for (const preview of Object.values(bucket.filePreviewCache)) {
          if (preview.binaryObjectUrl) URL.revokeObjectURL(preview.binaryObjectUrl);
        }
      }
      set({
        activeNodeId: 'default',
        byNode: {},
        ...createEmptyWorkspaceNodeBucket(),
      });
    },
  };
});

setFileTabLeaveGuard((root, path, reason = 'close') => {
  const key = workspaceCacheKey(root, path);
  const ws = useWorkspaceStore.getState();
  const entry = ws.fileDrafts[key];
  if (
    !entry ||
    (entry.saveState === 'saved' && !entry.inFlight && entry.draftContent === entry.savedContent)
  ) {
    return true;
  }

  const ui = useUiStore.getState();
  const autoSaveEnabled = /\.mdx?$/i.test(path) ? ui.markdownAutoSave : ui.sourceAutoSave;
  if (autoSaveEnabled) {
    return ws.flushDirtyDraftBeforeLeave(root, path);
  }

  // 手动保存模式（design/0059 §三.2.4）：
  // 1) switch 切标签直接放行，草稿继续留在 Store 中；
  // 2) replace-preview 自动 pin 该脏预览标签避免被覆盖；
  // 3) close 弹出「保存 / 放弃修改 / 取消」确认对话框（无头单测缺省阻止误丢）。
  if (reason === 'switch') {
    return true;
  }
  if (reason === 'replace-preview') {
    ui.pinFileTabInPane(0, root, path);
    ui.pinFileTabInPane(1, root, path);
    return true;
  }
  if (entry.saveState === 'conflict' || entry.saveState === 'deleted') {
    return false;
  }
  if (unsavedFileClosePromptHandler) {
    return unsavedFileClosePromptHandler(root, path).then(async (choice) => {
      if (choice === 'save') {
        const res = await useWorkspaceStore.getState().saveFileDraft(root, path);
        return res.ok;
      }
      if (choice === 'discard') {
        useWorkspaceStore.getState().discardFileDraft(root, path);
        return true;
      }
      return false;
    });
  }
  return false;
});

// 注册统一评论能力位探针：`artifacts.v1` 模式下避免把已入库评论正文冗余写入 `session_drafts`。
registerUnifiedCommentsModeProbe(isUnifiedCommentsModeEnabled);

// 注册草稿 payload_json 水合器：从 Daemon SQLite 恢复会话级引用芯片与待发送审阅批注（BUG 0174）。
registerDraftPayloadHydrator((sessionId, payload) => {
  const targetSessionId = sessionId.trim();
  if (payload.quotes.length === 0 && payload.reviewComments.length === 0) return;
  useWorkspaceStore.setState((prev) => {
    const existingQuoteIds = new Set(prev.composerQuotes.map((item) => item.id));
    const incomingQuotes = payload.quotes
      .filter((item) => !existingQuoteIds.has(item.id))
      .map((item) => ({ ...item, sourceSessionId: targetSessionId }) as ComposerQuote);

    const existingReviewIds = new Set(prev.pendingReviewComments.map((item) => item.id));
    const incomingReviews = payload.reviewComments
      .filter((item) => !existingReviewIds.has(item.id))
      .map((item) => ({ ...item, sessionId: targetSessionId }));

    if (incomingQuotes.length === 0 && incomingReviews.length === 0) {
      return prev;
    }
    return {
      ...(incomingQuotes.length > 0
        ? { composerQuotes: [...prev.composerQuotes, ...incomingQuotes] }
        : {}),
      ...(incomingReviews.length > 0
        ? { pendingReviewComments: [...prev.pendingReviewComments, ...incomingReviews] }
        : {}),
    };
  });
});
