/**
 * `[Renderer]` 会话级输入草稿内存 LRU 缓存（24 槽）、`blob:` URL 生命周期管理与 Daemon SQLite 异步落盘同步模块。
 *
 * @remarks
 * 承接 `design/0019`、`design/0085`（多设备节点隔离，切换焦点节点绝不清空在线副设备草稿）
 * 与 `incidents/0017`（24 槽有界 LRU 保护 `welcome`、在途请求与未落盘脏改，并在离场/删改时及时回收 `blob:` URL）。
 */

import * as React from 'react';
import type { ComposerDraft__Output, TurnAttachmentInput } from '@shared/types/index';
import { getVerdorClient } from '@/platform';
import type { ComposerQuote, PendingReviewComment } from '@/stores/workspace.store';
import { formatPendingReviewForComposer } from '@/stores/workspace/helpers';
import type { ExternalAttachmentItem } from './ComposerAttachments';
import { tComposer } from './composerI18n';

// ==============================
// 导出草稿数据结构、键构造与字节格式化
// ==============================

/**
 * 将字节数格式化为紧凑人类可读体积文本（置于零 UI 依赖模块，供 `composerDraft` 与 `ComposerAttachments` 共用，杜绝循环导入）。
 */
export function formatAttachmentBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 单个会话或欢迎态输入舱持有的草稿快照。 */
export interface ComposerDraft {
  /** 行内富文本序列化标记文本（含 `{{ref:...}}` 原子芯片标记）。 */
  readonly markup: string;
  /** 待发送的外部图片与文件附件列表。 */
  readonly files: readonly ExternalAttachmentItem[];
  /** 当前草稿槽位关联的输入舱上方待发引用芯片（按 draftKey 严格会话隔离，随 payloadJson 持久化，BUG 0174）。 */
  readonly quotes?: readonly ComposerQuote[];
  /** 当前草稿槽位关联的右侧待发审阅批注（按 draftKey 严格会话隔离，随 payloadJson 持久化，BUG 0174）。 */
  readonly reviewComments?: readonly PendingReviewComment[];
  /** 仅当从 Daemon SQLite 异步水合出远端草稿时递增，驱动 `InlineRichEditor` 同步重建可见 DOM。 */
  readonly hydratedVersion?: number;
}

/** 序列化写入 Daemon SQLite `session_drafts.payload_json` 的结构化草稿载荷（BUG 0174）。 */
export interface PersistedDraftPayload {
  /** 载荷格式版本号（固定 `1`）。 */
  readonly v: 1;
  /** 随草稿持久化的结构化引用芯片列表。 */
  readonly quotes?: readonly ComposerQuote[];
  /** 随草稿持久化的待发审阅批注列表。 */
  readonly reviewComments?: readonly PendingReviewComment[];
}

/** 从 Daemon 水合出草稿附加引用/审阅载荷后回写 `workspace.store` 的桥接回调类型。 */
export type DraftPayloadHydrator = (
  sessionId: string,
  payload: {
    readonly quotes: readonly ComposerQuote[];
    readonly reviewComments: readonly PendingReviewComment[];
  },
) => void;

/**
 * 向当前输入舱光标处直插行内原子芯片的载荷（与 `InlineRichEditor` 保持同构）。
 */
export interface InlineChipInsertRequest {
  /** 目标资源引用键（如 `file:src/app.ts` 或规范化插件实体 URL）。 */
  readonly targetKey: string;
  /** 可选显示标签文本。 */
  readonly displayName?: string;
}

/** 实时编辑器直插回调返回态：`inserted` 已插入、`blocked` 当前编辑器锁定/禁用需跳过。 */
export type ActiveInlineChipInsertOutcome = 'inserted' | 'blocked';

/** 注册于当前活跃输入舱实例上的光标处行内芯片直插函数签名。 */
export type ActiveInlineChipInserter = (
  payload: InlineChipInsertRequest,
) => ActiveInlineChipInsertOutcome;

/** 构造按 `(node, sessionId)` 严格隔离的会话级草稿缓存键。 */
export function sessionDraftKey(node: string, sessionId: string) {
  return JSON.stringify([node, 'session', sessionId]);
}

/** 新建对话（欢迎态 / 虚拟工作区）统一按节点整体保留草稿，不随虚拟工作区选中或变更项目拆分槽位。 */
export function welcomeDraftKey(node: string) {
  return JSON.stringify([node, 'welcome']);
}

interface ParsedServerDraftTarget {
  readonly nodeKey: string;
  readonly daemonDraftKey: string;
  readonly sessionId: string;
}

/** 将前端按节点隔离的草稿键解析为 Daemon SQLite `session_drafts` 的主键与会话归属（BUG 0133）。 */
export function parseDraftKeyToServerTarget(key: string): ParsedServerDraftTarget | null {
  try {
    const parsed = JSON.parse(key) as unknown;
    if (!Array.isArray(parsed) || parsed.length < 2) return null;
    const nodeKey = typeof parsed[0] === 'string' ? parsed[0].trim() : '';
    if (parsed[1] === 'welcome') {
      return { nodeKey, daemonDraftKey: 'welcome', sessionId: '' };
    }
    if (parsed[1] === 'session' && typeof parsed[2] === 'string' && parsed[2].trim()) {
      const sid = parsed[2].trim();
      return { nodeKey, daemonDraftKey: `session:${sid}`, sessionId: sid };
    }
  } catch {
    return null;
  }
  return null;
}

const DRAFT_PERSIST_DEBOUNCE_MS = 350;
const MAX_DRAFT_INLINE_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_DRAFT_INLINE_FILE_BYTES = 256 * 1024;
const MAX_COMPOSER_DRAFTS = 24;
/** 单条浏览器元素标注截图 Data URL 落盘体积上限（1 MiB），防止单条超大截图占用过多存储。 */
const MAX_DRAFT_ANNOTATION_SNAPSHOT_CHARS = 1024 * 1024;
/** 整份 `payload_json` 落盘安全上限（6 MiB），预留余量严防多张截图叠加突破 Daemon 8 MiB 上限。 */
const MAX_DRAFT_PAYLOAD_JSON_CHARS = 6 * 1024 * 1024;

// 内存中同步持有当前窗口的草稿（含原始 File 与 blob 预览 URL），并防抖落盘到 Daemon SQLite `session_drafts`。
const drafts = new Map<string, ComposerDraft>();
const localMutationVersion = new Map<string, number>();
const persistTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pendingServerSyncKeys = new Set<string>();
// 记录存在尚未确认落盘至服务端的本地脏改键，防止 LRU 裁剪误丢未保存草稿（含 BUG 0174 quotes/reviewComments）。
const unsavedDirtyKeys = new Set<string>();

function pruneComposerDraftsLru(protectedKey?: string): void {
  if (drafts.size <= MAX_COMPOSER_DRAFTS) return;
  for (const key of [...drafts.keys()]) {
    if (drafts.size <= MAX_COMPOSER_DRAFTS) break;
    if (
      key === protectedKey ||
      parseDraftKeyToServerTarget(key)?.daemonDraftKey === 'welcome' ||
      persistTimers.has(key) ||
      pendingServerSyncKeys.has(key) ||
      unsavedDirtyKeys.has(key)
    ) {
      continue;
    }
    const evicted = drafts.get(key);
    drafts.delete(key);
    localMutationVersion.delete(key);
    if (evicted) {
      revokeRemovedPreviewUrls(evicted.files, []);
    }
  }
}

function cancelPendingDraftTimersForNode(nodeKey: string): void {
  const clean = nodeKey.trim();
  if (!clean) return;
  for (const [k, timer] of persistTimers.entries()) {
    if (parseDraftKeyToServerTarget(k)?.nodeKey === clean) {
      clearTimeout(timer);
      persistTimers.delete(k);
      pendingServerSyncKeys.delete(k);
    }
  }
  for (const k of [...pendingServerSyncKeys]) {
    if (parseDraftKeyToServerTarget(k)?.nodeKey === clean) {
      pendingServerSyncKeys.delete(k);
    }
  }
}
const empty: ComposerDraft = { markup: '', files: [] };
const listeners = new Set<() => void>();
const activeInlineChipInserters = new Map<string, ActiveInlineChipInserter>();
let globalHydrationCounter = 0;
let activeDraftNodeKey: string | null = null;
let lifecycleFlushBound = false;
let draftPayloadHydrator: DraftPayloadHydrator | null = null;
let unifiedCommentsModeProbe: ((nodeKey?: string) => boolean) | null = null;
let draftNodePoolProbe: ((nodeKey: string) => boolean | null) | null = null;

function getScopedDraftClient(nodeKey: string | null | undefined) {
  const client = getVerdorClient();
  const clean = (nodeKey ?? '').trim();
  if (clean && clean !== 'default' && typeof client.forNode === 'function') {
    return client.forNode(clean);
  }
  return client;
}

/**
 * 注册多设备池连接态探针（返回 `true` 表示该节点在并发池中在线、`false` 表示离线、`null` 表示非多节点池降级回单节点守卫）。
 */
export function registerDraftNodePoolProbe(
  probe: ((nodeKey: string) => boolean | null) | null,
): void {
  draftNodePoolProbe = probe;
}

/**
 * 单节点断连/重置时取消该节点的未决草稿防抖定时器，仅释放已确认落库服务端的干净缓存草稿与 Blob URL；
 * 严格跳过仍位于 `unsavedDirtyKeys` 中的未落盘用户草稿（提示词/图片/引用/审阅批注，守护 BUG 0174），
 * 并在节点恢复在线后通过 {@link rescheduleUnsavedDraftsForNode} 自动重新调度落盘。
 */
export function resetDraftNode(nodeKey: string): void {
  const clean = nodeKey.trim();
  if (!clean) return;
  cancelPendingDraftTimersForNode(clean);
  let removedAny = false;
  for (const [k, prevDraft] of [...drafts.entries()]) {
    if (parseDraftKeyToServerTarget(k)?.nodeKey === clean) {
      if (unsavedDirtyKeys.has(k)) {
        continue;
      }
      drafts.delete(k);
      localMutationVersion.delete(k);
      revokeRemovedPreviewUrls(prevDraft.files, []);
      removedAny = true;
    }
  }
  if (removedAny) {
    notifyAll();
  }
}

/**
 * 节点重新恢复在线或切回活跃态时，为断连期保留在内存中的未落盘草稿（`unsavedDirtyKeys`）
 * 重新调度 `schedulePersistDraft` 落盘，防止断连期间编辑的提示词与批注永久滞留内存（守护 BUG 0174）。
 *
 * @returns 本次成功重新调度的未落盘草稿条目数
 */
export function rescheduleUnsavedDraftsForNode(nodeKey: string): number {
  const clean = nodeKey.trim();
  if (!clean) return 0;
  let scheduled = 0;
  for (const key of [...unsavedDirtyKeys]) {
    const target = parseDraftKeyToServerTarget(key);
    if (!target || target.nodeKey !== clean) continue;
    if (!drafts.has(key)) {
      unsavedDirtyKeys.delete(key);
      continue;
    }
    if (!matchesActiveNode(target)) continue;
    if (persistTimers.has(key) || pendingServerSyncKeys.has(key)) continue;
    schedulePersistDraft(key, false);
    scheduled += 1;
  }
  return scheduled;
}

/**
 * 注册 `payload_json` 水合回调（由 `workspace.store.ts` 初始化时注入，避免 Store 循环依赖）。
 */
export function registerDraftPayloadHydrator(hydrator: DraftPayloadHydrator | null): void {
  draftPayloadHydrator = hydrator;
}

/**
 * 注册当前节点是否启用 `artifacts.v1` 统一持久化评论模式的探针（由 `workspace.store.ts` 注入，避免循环依赖）。
 *
 * @remarks
 * 在 `artifacts.v1` 模式下，已落库至 SQLite `comment_threads` 的评论正文不再冗余双写至 `session_drafts`，
 * 仅保留轻量线程引用或未入库的 Git 行级批注。
 */
export function registerUnifiedCommentsModeProbe(
  probe: ((nodeKey?: string) => boolean) | null,
): void {
  unifiedCommentsModeProbe = probe;
}

/**
 * 注册指定草稿槽位对应的活跃 {@link InlineRichEditor} 实时光标插入器（由 `ComposerBar` 挂载期绑定，卸载期解绑）。
 */
export function registerActiveInlineChipInserter(
  key: string,
  inserter: ActiveInlineChipInserter,
): () => void {
  activeInlineChipInserters.set(key, inserter);
  return () => {
    if (activeInlineChipInserters.get(key) === inserter) {
      activeInlineChipInserters.delete(key);
    }
  };
}

function buildFallbackInlineRefToken(targetKey: string, displayName?: string): string {
  const cleanKey = targetKey.trim().replace(/[|}]/g, '');
  const cleanLabel = displayName?.trim().replace(/[}]/g, '');
  if (!cleanLabel || cleanLabel === cleanKey) {
    return `{{ref:${cleanKey}}}`;
  }
  return `{{ref:${cleanKey}|${cleanLabel}}}`;
}

/**
 * 将行内原子芯片直接插入目标草稿槽位：
 * - 若该槽位对应的输入舱正处于挂载态，直接调用 `InlineRichEditor.insertChipAtCaret` 精准插在当前光标之后；
 * - 若该槽位已挂载但处于提交锁定/断连禁用态，返回 `false` 且绝不篡改在途草稿；
 * - 若该槽位尚未挂载实时编辑器（如无 DOM 单测或切换瞬间），安全兜底追加至草稿 `markup` 并递增 `hydratedVersion`。
 */
export function insertInlineChipIntoDraft(
  key: string,
  payload: InlineChipInsertRequest,
): boolean {
  const targetKey = payload.targetKey.trim();
  if (!targetKey) return false;
  const normalized: InlineChipInsertRequest = {
    targetKey,
    ...(payload.displayName?.trim() ? { displayName: payload.displayName.trim() } : {}),
  };

  const liveInserter = activeInlineChipInserters.get(key);
  if (liveInserter) {
    return liveInserter(normalized) === 'inserted';
  }

  const current = readDraft(key);
  const token = buildFallbackInlineRefToken(normalized.targetKey, normalized.displayName);
  const needsLeadSpace = current.markup.length > 0 && !/\s$/.test(current.markup);
  const nextMarkup = `${current.markup}${needsLeadSpace ? ' ' : ''}${token} `;
  updateDraft(key, {
    markup: nextMarkup,
    hydratedVersion: (current.hydratedVersion ?? 0) + 1,
  });
  return true;
}

/**
 * 同步当前活跃连接节点标识，用于防止防抖草稿在切节点窗口期内跨节点串写到另一台 Daemon SQLite（BUG 0133）。
 * 传入 `null` 表示未绑定（保持单测与早期启动态透明兼容）。
 */
export function setActiveDraftNodeKey(nodeKey: string | null): void {
  const normalized = nodeKey?.trim() || null;
  if (activeDraftNodeKey && activeDraftNodeKey !== normalized) {
    // 若处于多节点并发池且旧节点仍在线，其防抖草稿由 locked `client.forNode(target.nodeKey)` 安全落盘，不取消定时器；
    // 仅在单节点切换模式或旧节点已离线时取消其挂起定时器（绝不清空旧节点内存草稿，由 resetDraftNode 负责离线释放）。
    const prevNodeKey = activeDraftNodeKey;
    const prevPoolOnline = draftNodePoolProbe?.(prevNodeKey);
    if (prevPoolOnline !== true) {
      cancelPendingDraftTimersForNode(prevNodeKey);
    }
  }
  activeDraftNodeKey = normalized;
  if (normalized) {
    rescheduleUnsavedDraftsForNode(normalized);
  }
}

function matchesActiveNode(target: ParsedServerDraftTarget): boolean {
  if (!target.nodeKey) return true;
  const poolResult = draftNodePoolProbe?.(target.nodeKey);
  if (typeof poolResult === 'boolean') {
    return poolResult;
  }
  if (!activeDraftNodeKey) return true;
  return target.nodeKey === activeDraftNodeKey;
}

function ensureLifecycleFlushListeners(): void {
  if (lifecycleFlushBound || typeof globalThis === 'undefined') return;
  const win = (globalThis as { window?: Window }).window;
  const doc = (globalThis as { document?: Document }).document;
  if (!win || typeof win.addEventListener !== 'function') return;
  lifecycleFlushBound = true;
  const handleFlush = () => {
    if (persistTimers.size === 0 && pendingServerSyncKeys.size === 0) return;
    void flushPendingDraftPersistence();
  };
  win.addEventListener('pagehide', handleFlush);
  win.addEventListener('beforeunload', handleFlush);
  if (doc && typeof doc.addEventListener === 'function') {
    doc.addEventListener('visibilitychange', () => {
      if (doc.visibilityState === 'hidden') {
        handleFlush();
      }
    });
  }
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

function notifyAll() {
  listeners.forEach((notify) => notify());
}

const revokedPreviewUrls = new Set<string>();
let revokedPreviewUrlsByFile = new WeakMap<Blob, Set<string>>();
const MAX_TRACKED_REVOKED_PREVIEW_URLS = 512;

function rememberRevokedPreviewUrl(url: string, file?: Blob): void {
  if (revokedPreviewUrls.size >= MAX_TRACKED_REVOKED_PREVIEW_URLS) {
    const oldest = revokedPreviewUrls.values().next().value;
    if (oldest) revokedPreviewUrls.delete(oldest);
  }
  revokedPreviewUrls.add(url);
  if (file) {
    let perFile = revokedPreviewUrlsByFile.get(file);
    if (!perFile) {
      perFile = new Set<string>();
      revokedPreviewUrlsByFile.set(file, perFile);
    }
    perFile.add(url);
  }
}

/** 判断指定附件 `blob:` 预览 URL 是否已被 `URL.revokeObjectURL` 销毁。 */
export function isPreviewUrlRevoked(url: string | undefined, file?: Blob): boolean {
  if (!url) return false;
  if (file) {
    return Boolean(revokedPreviewUrlsByFile.get(file)?.has(url));
  }
  return revokedPreviewUrls.has(url);
}

/**
 * 若图片附件持有原始 `File` 且其 `previewUrl` 缺失或已被 `URL.revokeObjectURL` 销毁，
 * 自动重新创建有效的 `blob:` 预览 URL，杜绝移除后撤销（Restore）或退出队列编辑后出现裂图（DSK-05）。
 */
export function ensureLiveAttachmentPreviewUrl(
  item: ExternalAttachmentItem,
): ExternalAttachmentItem {
  if (item.kind !== 'image' || !item.file) return item;
  const url = item.previewUrl;
  const revokedForFile = revokedPreviewUrlsByFile.get(item.file);
  const needsRegen = !url || Boolean(url.startsWith('blob:') && revokedForFile?.has(url));
  if (!needsRegen) return item;
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return item;
  }
  try {
    const freshUrl = URL.createObjectURL(item.file);
    revokedPreviewUrls.delete(freshUrl);
    revokedForFile?.delete(freshUrl);
    return { ...item, previewUrl: freshUrl };
  } catch {
    return item;
  }
}

/** 批量确保附件列表中的图片预览 `blob:` URL 均处于有效未撤销状态。 */
export function ensureLiveAttachmentPreviewUrls(
  files: readonly ExternalAttachmentItem[],
): readonly ExternalAttachmentItem[] {
  if (files.length === 0) return files;
  let changed = false;
  const next = files.map((item) => {
    const live = ensureLiveAttachmentPreviewUrl(item);
    if (live !== item) changed = true;
    return live;
  });
  return changed ? next : files;
}

function revokeRemovedPreviewUrls(
  previousFiles: readonly ExternalAttachmentItem[],
  nextFiles: readonly ExternalAttachmentItem[],
) {
  if (previousFiles === nextFiles) return;
  for (const item of previousFiles) {
    if (
      item.previewUrl?.startsWith('blob:') &&
      !nextFiles.some((nextItem) => nextItem.previewUrl === item.previewUrl)
    ) {
      rememberRevokedPreviewUrl(item.previewUrl, item.file);
      URL.revokeObjectURL(item.previewUrl);
    }
  }
}

function sanitizePersistedReviewComment(
  item: unknown,
  sessionId: string,
): PendingReviewComment | null {
  if (!item || typeof item !== 'object') return null;
  const candidate = item as Record<string, unknown>;
  const hasPersistedThreadId =
    typeof candidate.threadId === 'string' && candidate.threadId.trim().length > 0;
  const hasCommentBody =
    typeof candidate.comment === 'string' && candidate.comment.trim().length > 0;
  if (
    typeof candidate.id !== 'string' ||
    !candidate.id.trim() ||
    typeof candidate.filePath !== 'string' ||
    !candidate.filePath.trim() ||
    (!hasCommentBody && !hasPersistedThreadId)
  ) {
    return null;
  }
  const startLine =
    typeof candidate.startLine === 'number' && Number.isFinite(candidate.startLine)
      ? candidate.startLine
      : 0;
  const endLine =
    typeof candidate.endLine === 'number' && Number.isFinite(candidate.endLine)
      ? candidate.endLine
      : startLine;
  return {
    ...(candidate as unknown as PendingReviewComment),
    comment: typeof candidate.comment === 'string' ? candidate.comment : '',
    startLine,
    endLine,
    sessionId,
  };
}

function stripRedundantPersistedReviewBodiesFromQuote(quote: ComposerQuote): ComposerQuote {
  if (
    (quote.kind !== 'review_comments' && quote.kind !== 'code') ||
    !quote.reviewItems?.length
  ) {
    return quote;
  }
  const hasPersistedItems = quote.reviewItems.some((item) => Boolean(item.threadId?.trim()));
  if (!hasPersistedItems) {
    return quote;
  }
  // 仅剥离合并后的大字符串 `quote.snippet`，严格保留每条 `reviewItem.comment` 与锚点字段，
  // 确保反序列化与离线重连时可同步调用 `formatPendingReviewForComposer` 无损重建发送正文。
  return {
    ...quote,
    snippet: '',
  };
}

/**
 * 将当前会话的引用芯片与未发送审阅批注编码为版本化 `payload_json`（自动过滤瞬态解析中/失败插件项与超大截图）。
 *
 * @remarks
 * 当连接支持 `artifacts.v1` 统一持久化评论的新版 Daemon（`unifiedCommentsMode === true`）时：
 * - `reviewComments` 中已持久化到 SQLite `comment_threads` 的条目（携带 `threadId`）不再冗余写入 `session_drafts`，
 *   仅保留未入库的 Git 行级批注；
 * - 已暂存进输入舱芯片区的 `review_comments` 引用对携带 `threadId` 的条目仅保存轻量线程引用，剥离冗余正文与 `snippet`。
 */
export function serializeDraftPayloadJson(
  quotes: readonly ComposerQuote[] | undefined,
  reviewComments: readonly PendingReviewComment[] | undefined,
  options?: { readonly unifiedCommentsMode?: boolean; readonly nodeKey?: string },
): string {
  const unifiedMode =
    options?.unifiedCommentsMode ?? Boolean(unifiedCommentsModeProbe?.(options?.nodeKey));
  const sanitizedQuotes: ComposerQuote[] = [];
  if (quotes && quotes.length > 0) {
    for (const q of quotes) {
      if (q.kind === 'plugin_mention' && q.status !== 'ready') {
        continue;
      }
      if (
        q.kind === 'browser_annotation' &&
        q.elementSnapshotDataUrl &&
        q.elementSnapshotDataUrl.length > MAX_DRAFT_ANNOTATION_SNAPSHOT_CHARS
      ) {
        const { elementSnapshotDataUrl: _dropped, ...rest } = q;
        sanitizedQuotes.push(rest);
        continue;
      }
      sanitizedQuotes.push(
        unifiedMode ? stripRedundantPersistedReviewBodiesFromQuote(q) : q,
      );
    }
  }

  const sanitizedReviews = reviewComments
    ? unifiedMode
      ? reviewComments.filter((item) => !item.threadId?.trim())
      : [...reviewComments]
    : [];
  if (sanitizedQuotes.length === 0 && sanitizedReviews.length === 0) {
    return '';
  }

  const payload: PersistedDraftPayload = {
    v: 1,
    ...(sanitizedQuotes.length > 0 ? { quotes: sanitizedQuotes } : {}),
    ...(sanitizedReviews.length > 0 ? { reviewComments: sanitizedReviews } : {}),
  };
  let serialized = JSON.stringify(payload);
  // 多张浏览器标注截图叠加超出整包安全预算时，统一剥离截图 Data URL 降级保留纯文本元素上下文，确保整条草稿可稳定落盘。
  if (serialized.length > MAX_DRAFT_PAYLOAD_JSON_CHARS && sanitizedQuotes.length > 0) {
    const strippedQuotes = sanitizedQuotes.map((q) => {
      if (q.kind === 'browser_annotation' && q.elementSnapshotDataUrl) {
        const { elementSnapshotDataUrl: _dropped, ...rest } = q;
        return rest;
      }
      return q;
    });
    const downgradedPayload: PersistedDraftPayload = {
      v: 1,
      ...(strippedQuotes.length > 0 ? { quotes: strippedQuotes } : {}),
      ...(sanitizedReviews.length > 0 ? { reviewComments: sanitizedReviews } : {}),
    };
    serialized = JSON.stringify(downgradedPayload);
  }
  return serialized;
}

/**
 * 从 Daemon SQLite `session_drafts.payload_json` 安全反序列化引用与审阅批注，并强制绑定目标 `sessionId`。
 */
export function deserializeDraftPayloadJson(
  payloadJson: string | null | undefined,
  sessionId: string,
): {
  readonly quotes: readonly ComposerQuote[];
  readonly reviewComments: readonly PendingReviewComment[];
} {
  if (!payloadJson || !payloadJson.trim()) {
    return { quotes: [], reviewComments: [] };
  }
  try {
    const raw = JSON.parse(payloadJson) as unknown;
    if (!raw || typeof raw !== 'object') {
      return { quotes: [], reviewComments: [] };
    }
    const obj = raw as Record<string, unknown>;
    const quotes: ComposerQuote[] = [];
    if (Array.isArray(obj.quotes)) {
      for (const item of obj.quotes) {
        if (!item || typeof item !== 'object') continue;
        const candidate = item as Record<string, unknown>;
        if (typeof candidate.id !== 'string' || !candidate.id.trim()) continue;
        if (typeof candidate.filePath !== 'string' || typeof candidate.label !== 'string') continue;
        const kind = candidate.kind;
        // 彻底丢弃历史遗留的顶部整文件引用（kind: 'file'），确保旧版 SQLite 草稿也不会把文件芯片复活到输入框顶部。
        if (
          kind !== 'code' &&
          kind !== 'review_comments' &&
          kind !== 'browser_annotation' &&
          kind !== 'plugin_mention'
        ) {
          continue;
        }
        if (kind === 'plugin_mention' && candidate.status !== 'ready') {
          continue;
        }
        if ((kind === 'code' || kind === 'review_comments') && Array.isArray(candidate.reviewItems)) {
          const normalizedReviewItems: PendingReviewComment[] = [];
          for (const entry of candidate.reviewItems) {
            const sanitized = sanitizePersistedReviewComment(entry, sessionId);
            if (sanitized) normalizedReviewItems.push(sanitized);
          }
          const rawSnippet = typeof candidate.snippet === 'string' ? candidate.snippet : '';
          const rebuiltSnippet =
            rawSnippet === '' && normalizedReviewItems.length > 0
              ? formatPendingReviewForComposer(normalizedReviewItems)
              : rawSnippet;
          quotes.push({
            ...(candidate as unknown as ComposerQuote),
            ...(kind === 'review_comments' || (rawSnippet === '' && normalizedReviewItems.length > 0)
              ? { snippet: rebuiltSnippet }
              : {}),
            sourceSessionId: sessionId,
            ...(normalizedReviewItems.length > 0
              ? { reviewItems: normalizedReviewItems }
              : { reviewItems: undefined }),
          } as ComposerQuote);
          continue;
        }
        quotes.push({
          ...(candidate as unknown as ComposerQuote),
          sourceSessionId: sessionId,
        } as ComposerQuote);
      }
    }

    const reviewComments: PendingReviewComment[] = [];
    if (Array.isArray(obj.reviewComments)) {
      for (const item of obj.reviewComments) {
        const sanitized = sanitizePersistedReviewComment(item, sessionId);
        if (sanitized) {
          reviewComments.push(sanitized);
        }
      }
    }

    return { quotes, reviewComments };
  } catch {
    return { quotes: [], reviewComments: [] };
  }
}

async function serializeExternalFilesForDraft(
  files: readonly ExternalAttachmentItem[],
): Promise<TurnAttachmentInput[]> {
  if (!files.length) return [];
  const results: TurnAttachmentInput[] = [];
  for (const item of files) {
    const isImage = item.kind === 'image';
    let data: Uint8Array | undefined;
    let sizeBytes = item.file?.size ?? 0;
    const mimeType = item.file?.type || (isImage ? 'image/png' : 'application/octet-stream');
    if (item.file && typeof item.file.arrayBuffer === 'function') {
      const limit = isImage ? MAX_DRAFT_INLINE_IMAGE_BYTES : MAX_DRAFT_INLINE_FILE_BYTES;
      if (item.file.size <= limit && (isImage || !item.localPath)) {
        try {
          const buf = await item.file.arrayBuffer();
          data = new Uint8Array(buf);
          sizeBytes = data.byteLength;
        } catch {
          data = undefined;
        }
      }
    }
    if (!data && !item.localPath) {
      continue;
    }
    results.push({
      name: item.name,
      mimeType,
      kind: isImage
        ? 'ATTACHMENT_KIND_IMAGE'
        : data
          ? 'ATTACHMENT_KIND_INLINE_FILE'
          : 'ATTACHMENT_KIND_FILE_LINK',
      ...(data ? { data } : {}),
      ...(item.localPath ? { localPath: item.localPath } : {}),
      ...(sizeBytes > 0 ? { sizeBytes } : {}),
    });
  }
  return results;
}

function deserializeDraftAttachments(
  attachments: ComposerDraft__Output['attachments'] | undefined,
): ExternalAttachmentItem[] {
  if (!attachments?.length) return [];
  return attachments.map((att, idx) => {
    const isImage = att.kind === 'ATTACHMENT_KIND_IMAGE';
    const rawData =
      att.data instanceof Uint8Array && att.data.byteLength > 0
        ? new Uint8Array(att.data)
        : null;
    const byteLength = rawData?.byteLength ?? Number(att.sizeBytes ?? 0);
    let file: File | undefined;
    if (rawData && typeof File === 'function') {
      try {
        file = new File([rawData], att.name || `draft-attachment-${idx + 1}`, {
          type: att.mimeType || (isImage ? 'image/png' : 'application/octet-stream'),
        });
      } catch {
        file = undefined;
      }
    }
    let previewUrl: string | undefined;
    if (isImage && file && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      try {
        previewUrl = URL.createObjectURL(file);
      } catch {
        previewUrl = undefined;
      }
    }
    return {
      id: `draft-att-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      kind: isImage ? 'image' : 'file',
      name: att.name || tComposer('attachments.fallbackName', { index: idx + 1 }),
      sizeLabel: formatAttachmentBytes(byteLength),
      ...(previewUrl ? { previewUrl } : {}),
      ...(att.localPath ? { localPath: att.localPath } : {}),
      ...(file ? { file } : {}),
    };
  });
}

function hasAnyPersistedDraftContent(draft: ComposerDraft): boolean {
  if (draft.markup.trim() || draft.files.length > 0) return true;
  if (serializeDraftPayloadJson(draft.quotes, draft.reviewComments).length > 0) return true;
  return false;
}

async function persistDraftNow(key: string): Promise<void> {
  const target = parseDraftKeyToServerTarget(key);
  if (!target) return;
  if (!matchesActiveNode(target)) {
    pendingServerSyncKeys.delete(key);
    return;
  }
  let client: ReturnType<typeof getScopedDraftClient> | null = null;
  try {
    client = getScopedDraftClient(target.nodeKey);
  } catch {
    return;
  }
  if (!client) return;

  const current = readDraft(key);
  const expectedVersion = localMutationVersion.get(key) ?? 0;
  const payloadJson = serializeDraftPayloadJson(current.quotes, current.reviewComments, {
    nodeKey: target.nodeKey,
  });
  const hasContent = Boolean(current.markup.trim() || current.files.length > 0 || payloadJson);
  try {
    if (!hasContent) {
      if (typeof client.deleteComposerDraft === 'function') {
        await client.deleteComposerDraft(target.daemonDraftKey);
      }
      if ((localMutationVersion.get(key) ?? 0) === expectedVersion) {
        unsavedDirtyKeys.delete(key);
      }
      return;
    }
    if (typeof client.upsertComposerDraft !== 'function') return;
    const attachments = await serializeExternalFilesForDraft(current.files);
    // 异步读取 File 期间若用户继续编辑或目标节点已离线，放弃陈旧版本。
    if ((localMutationVersion.get(key) ?? 0) !== expectedVersion || !matchesActiveNode(target)) {
      return;
    }
    await client.upsertComposerDraft({
      draftKey: target.daemonDraftKey,
      sessionId: target.sessionId,
      markup: current.markup,
      ...(attachments.length ? { attachments } : {}),
      ...(payloadJson ? { payloadJson } : {}),
      updatedUnixMs: Date.now(),
    });
    if ((localMutationVersion.get(key) ?? 0) === expectedVersion) {
      unsavedDirtyKeys.delete(key);
    }
  } catch {
    // 未连接节点或旧版 Daemon 尚未提供草稿 RPC 时静默降级为本窗口内存保留。
  } finally {
    if ((localMutationVersion.get(key) ?? 0) === expectedVersion) {
      pendingServerSyncKeys.delete(key);
    }
  }
}

function schedulePersistDraft(key: string, immediate = false) {
  ensureLifecycleFlushListeners();
  const existingTimer = persistTimers.get(key);
  if (existingTimer) {
    clearTimeout(existingTimer);
    persistTimers.delete(key);
  }
  const target = parseDraftKeyToServerTarget(key);
  if (!target || !matchesActiveNode(target)) return;
  pendingServerSyncKeys.add(key);
  if (immediate) {
    void persistDraftNow(key);
    return;
  }
  const timer = setTimeout(() => {
    persistTimers.delete(key);
    void persistDraftNow(key);
  }, DRAFT_PERSIST_DEBOUNCE_MS);
  persistTimers.set(key, timer);
}

// ==============================
// 导出草稿读写、订阅 Hook 与消费/恢复接口
// ==============================

/** 同步读取指定 `key` 槽位的当前草稿快照（未命中返回只读空草稿单例）。 */
export function readDraft(key: string): ComposerDraft {
  return drafts.get(key) ?? empty;
}

/**
 * 订阅指定草稿槽位变化的 React Hook（基于 `useSyncExternalStore`）。
 *
 * @param key - 由 {@link sessionDraftKey} 或 {@link welcomeDraftKey} 生成的槽位键
 * @returns 当前槽位最新的只读 {@link ComposerDraft} 快照
 */
export function useComposerDraft(key: string) {
  const snapshot = () => readDraft(key);
  return React.useSyncExternalStore(subscribe, snapshot, snapshot);
}

/**
 * 增量更新指定槽位的草稿内容、刷新 24 槽 LRU 顺序、自动回收被移除附件的 `blob:` URL，并调度防抖落盘。
 *
 * @param key - 目标草稿槽位键
 * @param patch - 局部变更字段
 * @param options - 可选控制项；`keepPreviewUrls: true` 用于异步乐观发送期间延迟回收预览 URL
 */
export function updateDraft(
  key: string,
  patch: Partial<ComposerDraft>,
  options?: { readonly keepPreviewUrls?: boolean },
) {
  const previous = readDraft(key);
  const normalizedPatch =
    patch.files !== undefined
      ? { ...patch, files: ensureLiveAttachmentPreviewUrls(patch.files) }
      : patch;
  const next: ComposerDraft = { ...previous, ...normalizedPatch };
  if (
    previous.markup === next.markup &&
    previous.files === next.files &&
    previous.quotes === next.quotes &&
    previous.reviewComments === next.reviewComments
  ) {
    return;
  }
  const isNowEmpty =
    !next.markup &&
    !next.files.length &&
    !(next.quotes?.length) &&
    !(next.reviewComments?.length);
  if (!isNowEmpty) {
    unsavedDirtyKeys.add(key);
    drafts.delete(key);
    drafts.set(key, next);
    pruneComposerDraftsLru(key);
  } else {
    drafts.delete(key);
    unsavedDirtyKeys.delete(key);
  }
  if (options?.keepPreviewUrls !== true) {
    revokeRemovedPreviewUrls(previous.files, next.files);
  }
  localMutationVersion.set(key, (localMutationVersion.get(key) ?? 0) + 1);
  notifyAll();
  // 清空草稿立即向数据库删除，常规输入走防抖落盘。
  schedulePersistDraft(key, isNowEmpty || !hasAnyPersistedDraftContent(next));
}

/**
 * 同步会话级引用芯片与待发送审阅批注到指定草稿槽位并调度 `payload_json` 落盘（BUG 0174）。
 */
export function updateDraftSessionPayload(
  key: string,
  payload: {
    readonly quotes?: readonly ComposerQuote[];
    readonly reviewComments?: readonly PendingReviewComment[];
  },
): void {
  const previous = readDraft(key);
  const nextQuotes = payload.quotes !== undefined ? payload.quotes : previous.quotes;
  const nextReviews =
    payload.reviewComments !== undefined ? payload.reviewComments : previous.reviewComments;
  updateDraft(key, {
    quotes: nextQuotes && nextQuotes.length > 0 ? nextQuotes : undefined,
    reviewComments: nextReviews && nextReviews.length > 0 ? nextReviews : undefined,
  });
}

/**
 * 在提交发送成功后精确消费本次实际提交的草稿正文与附件（不误删并发新增输入或右侧未发送审阅批注）。
 *
 * @param key - 目标草稿槽位键
 * @param submitted - 发起提交瞬间捕获的草稿快照引用
 * @param options - 可选控制项；`keepPreviewUrls: true` 允许外部在确认落盘后再释放 `blob:` URL
 */
export function consumeDraft(
  key: string,
  submitted: ComposerDraft,
  options?: { readonly keepPreviewUrls?: boolean },
) {
  const current = readDraft(key);
  if (current === submitted) {
    updateDraft(key, { markup: '', files: [] }, options);
  } else if (submitted.files.length) {
    const files = current.files.filter((item) => !submitted.files.includes(item));
    if (files.length !== current.files.length) updateDraft(key, { files }, options);
  }
}

/**
 * 释放此前因异步乐观发送而延后保留的附件 `blob:` 预览 URL；仅回收已不在当前草稿中的条目，防止误伤回滚或复用附件。
 */
export function releaseDraftFilesPreviewUrls(
  key: string,
  files: readonly ExternalAttachmentItem[],
): void {
  if (files.length === 0) return;
  const currentFiles = readDraft(key).files;
  revokeRemovedPreviewUrls(files, currentFiles);
}

/**
 * 当后台异步发送最终失败且确认未落盘时，按原草稿槽位无损恢复文字与外部附件。
 *
 * @remarks
 * 若用户在等待期间已经在该草稿槽位输入了新内容或添加了新附件，绝不覆写用户新输入，
 * 仅安全释放旧备份中不再使用的预览 URL 并返回 `false`。
 */
export function restoreDraftIfEmpty(
  key: string,
  backup: {
    readonly markup: string;
    readonly files: readonly ExternalAttachmentItem[];
  },
): boolean {
  const current = readDraft(key);
  if (current.markup.trim().length > 0 || current.files.length > 0) {
    revokeRemovedPreviewUrls(backup.files, current.files);
    return false;
  }
  if (!backup.markup && backup.files.length === 0) {
    return false;
  }
  globalHydrationCounter += 1;
  const next: ComposerDraft = {
    ...current,
    markup: backup.markup,
    files: [...ensureLiveAttachmentPreviewUrls(backup.files)],
    hydratedVersion: globalHydrationCounter,
  };
  unsavedDirtyKeys.add(key);
  drafts.delete(key);
  drafts.set(key, next);
  pruneComposerDraftsLru(key);
  localMutationVersion.set(key, (localMutationVersion.get(key) ?? 0) + 1);
  notifyAll();
  schedulePersistDraft(key, false);
  return true;
}

function rehydrateLocalDraftPayload(key: string): void {
  const target = parseDraftKeyToServerTarget(key);
  if (!target) return;
  const local = readDraft(key);
  const quotes = local.quotes ?? [];
  const reviewComments = local.reviewComments ?? [];
  if (quotes.length === 0 && reviewComments.length === 0) return;
  draftPayloadHydrator?.(target.sessionId, { quotes, reviewComments });
}

/**
 * 将 Daemon SQLite 返回的持久化草稿（含 `payload_json` 会话引用与审阅批注）无损水合进内存缓存（BUG 0133 / 0174）。
 *
 * @remarks
 * 若本窗口内该 `key` 已有用户本地编辑（`localMutationVersion > 0`），绝不用较早的服务端快照覆盖用户输入，
 * 但仍会将本窗口缓存的引用/批注幂等回填至 `workspace.store`，防止断连 `reset()` 后丢失待发上下文。
 */
export function hydrateDraftFromServer(
  key: string,
  serverDraft: ComposerDraft__Output | null | undefined,
): boolean {
  if ((localMutationVersion.get(key) ?? 0) > 0) {
    rehydrateLocalDraftPayload(key);
    return false;
  }
  if (!serverDraft) return false;

  const target = parseDraftKeyToServerTarget(key);
  const targetSessionId = target?.sessionId ?? '';
  const markup = serverDraft.markup ?? '';
  const files = deserializeDraftAttachments(serverDraft.attachments);
  const { quotes, reviewComments } = deserializeDraftPayloadJson(
    serverDraft.payloadJson,
    targetSessionId,
  );
  if (!markup && files.length === 0 && quotes.length === 0 && reviewComments.length === 0) {
    return false;
  }

  const previous = readDraft(key);
  const prevPayloadSig = serializeDraftPayloadJson(previous.quotes, previous.reviewComments);
  const nextPayloadSig = serializeDraftPayloadJson(quotes, reviewComments);
  if (
    previous.markup === markup &&
    previous.files.length === 0 &&
    files.length === 0 &&
    prevPayloadSig === nextPayloadSig
  ) {
    if (quotes.length > 0 || reviewComments.length > 0) {
      draftPayloadHydrator?.(targetSessionId, { quotes, reviewComments });
    }
    return false;
  }

  globalHydrationCounter += 1;
  const next: ComposerDraft = {
    markup,
    files,
    ...(quotes.length > 0 ? { quotes } : {}),
    ...(reviewComments.length > 0 ? { reviewComments } : {}),
    hydratedVersion: globalHydrationCounter,
  };
  drafts.delete(key);
  drafts.set(key, next);
  pruneComposerDraftsLru(key);
  revokeRemovedPreviewUrls(previous.files, next.files);
  if (quotes.length > 0 || reviewComments.length > 0) {
    draftPayloadHydrator?.(targetSessionId, { quotes, reviewComments });
  }
  notifyAll();
  return true;
}

/** 主动从 Daemon SQLite 拉取并水合指定键的草稿（用于欢迎页草稿或独立恢复）。 */
export async function loadDraftFromServer(key: string): Promise<boolean> {
  if ((localMutationVersion.get(key) ?? 0) > 0) {
    rehydrateLocalDraftPayload(key);
    return false;
  }
  const target = parseDraftKeyToServerTarget(key);
  if (!target || !matchesActiveNode(target)) return false;
  let client: ReturnType<typeof getScopedDraftClient> | null = null;
  try {
    client = getScopedDraftClient(target.nodeKey);
  } catch {
    return false;
  }
  if (!client || typeof client.getComposerDraft !== 'function') return false;
  try {
    const draft = await client.getComposerDraft(target.daemonDraftKey);
    if (!matchesActiveNode(target)) return false;
    return hydrateDraftFromServer(key, draft);
  } catch {
    return false;
  }
}

/** 立即冲刷尚未落盘的防抖草稿（如切换会话、关闭窗口或单测断言前调用）。 */
export async function flushPendingDraftPersistence(key?: string): Promise<void> {
  const keys = key ? [key] : [...new Set([...persistTimers.keys(), ...pendingServerSyncKeys])];
  await Promise.all(
    keys.map((k) => {
      const timer = persistTimers.get(k);
      if (timer) {
        clearTimeout(timer);
        persistTimers.delete(k);
      }
      return persistDraftNow(k);
    }),
  );
}

/** 仅限单元测试复位模块状态，避免跨用例污染内存缓存与防抖计时器。 */
export function resetComposerDraftStoreForTests(): void {
  for (const timer of persistTimers.values()) {
    clearTimeout(timer);
  }
  persistTimers.clear();
  pendingServerSyncKeys.clear();
  for (const draft of drafts.values()) {
    revokeRemovedPreviewUrls(draft.files, []);
  }
  revokedPreviewUrls.clear();
  revokedPreviewUrlsByFile = new WeakMap<Blob, Set<string>>();
  drafts.clear();
  activeInlineChipInserters.clear();
  localMutationVersion.clear();
  unsavedDirtyKeys.clear();
  globalHydrationCounter = 0;
  activeDraftNodeKey = null;
  draftNodePoolProbe = null;
  notifyAll();
}
