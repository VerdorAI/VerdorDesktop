import * as React from 'react';
import type { ComposerDraft__Output, TurnAttachmentInput } from '@shared/types/index';
import { getVerdorClient } from '@/platform';
import { formatAttachmentBytes, type ExternalAttachmentItem } from './ComposerAttachments';

export interface ComposerDraft {
  readonly markup: string;
  readonly files: readonly ExternalAttachmentItem[];
  /** 仅当从 Daemon SQLite 异步水合出远端草稿时递增，驱动 `InlineRichEditor` 同步重建可见 DOM。 */
  readonly hydratedVersion?: number;
}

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

// 内存中同步持有当前窗口的草稿（含原始 File 与 blob 预览 URL），并防抖落盘到 Daemon SQLite `session_drafts`。
const drafts = new Map<string, ComposerDraft>();
const localMutationVersion = new Map<string, number>();
const persistTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pendingServerSyncKeys = new Set<string>();
const empty: ComposerDraft = { markup: '', files: [] };
const listeners = new Set<() => void>();
let globalHydrationCounter = 0;
let activeDraftNodeKey: string | null = null;
let lifecycleFlushBound = false;

/**
 * 同步当前活跃连接节点标识，用于防止防抖草稿在切节点窗口期内跨节点串写到另一台 Daemon SQLite（BUG 0133）。
 * 传入 `null` 表示未绑定（保持单测与早期启动态透明兼容）。
 */
export function setActiveDraftNodeKey(nodeKey: string | null): void {
  const normalized = nodeKey?.trim() || null;
  if (activeDraftNodeKey && activeDraftNodeKey !== normalized) {
    // 节点已切换时立即取消尚未触发的旧节点防抖计时器，严禁将其落盘到新节点的 Daemon SQLite。
    // 旧节点草稿的主动冲刷由 connection.store 在真正切换底层连接前调用 flushPendingDraftPersistence 完成。
    const prevNodeKey = activeDraftNodeKey;
    for (const [k, timer] of persistTimers.entries()) {
      if (parseDraftKeyToServerTarget(k)?.nodeKey === prevNodeKey) {
        clearTimeout(timer);
        persistTimers.delete(k);
        pendingServerSyncKeys.delete(k);
      }
    }
    for (const k of [...pendingServerSyncKeys]) {
      if (parseDraftKeyToServerTarget(k)?.nodeKey === prevNodeKey) {
        pendingServerSyncKeys.delete(k);
      }
    }
  }
  activeDraftNodeKey = normalized;
}

function matchesActiveNode(target: ParsedServerDraftTarget): boolean {
  if (!activeDraftNodeKey) return true;
  if (!target.nodeKey) return true;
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
  return () => { listeners.delete(notify); };
}

function notifyAll() {
  listeners.forEach((notify) => notify());
}

function revokeRemovedPreviewUrls(
  previousFiles: readonly ExternalAttachmentItem[],
  nextFiles: readonly ExternalAttachmentItem[],
) {
  if (previousFiles === nextFiles) return;
  for (const item of previousFiles) {
    if (!nextFiles.includes(item) && item.previewUrl?.startsWith('blob:')) {
      URL.revokeObjectURL(item.previewUrl);
    }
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
      name: att.name || `附件 ${idx + 1}`,
      sizeLabel: formatAttachmentBytes(byteLength),
      ...(previewUrl ? { previewUrl } : {}),
      ...(att.localPath ? { localPath: att.localPath } : {}),
      ...(file ? { file } : {}),
    };
  });
}

async function persistDraftNow(key: string): Promise<void> {
  const target = parseDraftKeyToServerTarget(key);
  if (!target) return;
  if (!matchesActiveNode(target)) {
    pendingServerSyncKeys.delete(key);
    return;
  }
  let client: ReturnType<typeof getVerdorClient> | null = null;
  try {
    client = getVerdorClient();
  } catch {
    return;
  }
  if (!client) return;

  const current = readDraft(key);
  const expectedVersion = localMutationVersion.get(key) ?? 0;
  const hasContent = Boolean(current.markup.trim() || current.files.length > 0);
  try {
    if (!hasContent) {
      if (typeof client.deleteComposerDraft === 'function') {
        await client.deleteComposerDraft(target.daemonDraftKey);
      }
      return;
    }
    if (typeof client.upsertComposerDraft !== 'function') return;
    const attachments = await serializeExternalFilesForDraft(current.files);
    // 异步读取 File 期间若用户继续编辑或已切换至其他节点，放弃陈旧版本。
    if ((localMutationVersion.get(key) ?? 0) !== expectedVersion || !matchesActiveNode(target)) {
      return;
    }
    await client.upsertComposerDraft({
      draftKey: target.daemonDraftKey,
      sessionId: target.sessionId,
      markup: current.markup,
      ...(attachments.length ? { attachments } : {}),
      updatedUnixMs: Date.now(),
    });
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

export function readDraft(key: string): ComposerDraft {
  return drafts.get(key) ?? empty;
}

export function useComposerDraft(key: string) {
  const snapshot = () => readDraft(key);
  return React.useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function updateDraft(key: string, patch: Partial<ComposerDraft>) {
  const previous = readDraft(key);
  const next: ComposerDraft = { ...previous, ...patch };
  if (previous.markup === next.markup && previous.files === next.files) return;
  const isNowEmpty = !next.markup && !next.files.length;
  if (!isNowEmpty) drafts.set(key, next);
  else drafts.delete(key);
  revokeRemovedPreviewUrls(previous.files, next.files);
  localMutationVersion.set(key, (localMutationVersion.get(key) ?? 0) + 1);
  notifyAll();
  // 清空草稿立即向数据库删除，常规输入走防抖落盘。
  schedulePersistDraft(key, isNowEmpty || !next.markup.trim() && !next.files.length);
}

// 回执可能晚于路由切换、删除或再次编辑。只消费本次实际发送的内容。
export function consumeDraft(key: string, submitted: ComposerDraft) {
  const current = readDraft(key);
  if (current === submitted) {
    updateDraft(key, empty);
  } else if (submitted.files.length) {
    const files = current.files.filter((item) => !submitted.files.includes(item));
    if (files.length !== current.files.length) updateDraft(key, { files });
  }
}

/**
 * 将 Daemon SQLite 返回的持久化草稿无损水合进内存缓存，供 `InlineRichEditor` 自动回显（BUG 0133）。
 *
 * @remarks
 * 若本窗口内该 `key` 已有用户本地编辑（`localMutationVersion > 0`），绝不用较早的服务端快照覆盖用户输入。
 */
export function hydrateDraftFromServer(
  key: string,
  serverDraft: ComposerDraft__Output | null | undefined,
): boolean {
  if (!serverDraft) return false;
  if ((localMutationVersion.get(key) ?? 0) > 0) return false;

  const markup = serverDraft.markup ?? '';
  const files = deserializeDraftAttachments(serverDraft.attachments);
  if (!markup && files.length === 0) return false;

  const previous = readDraft(key);
  if (previous.markup === markup && previous.files.length === 0 && files.length === 0) {
    return false;
  }

  globalHydrationCounter += 1;
  const next: ComposerDraft = {
    markup,
    files,
    hydratedVersion: globalHydrationCounter,
  };
  drafts.set(key, next);
  revokeRemovedPreviewUrls(previous.files, next.files);
  notifyAll();
  return true;
}

/** 主动从 Daemon SQLite 拉取并水合指定键的草稿（用于欢迎页草稿或独立恢复）。 */
export async function loadDraftFromServer(key: string): Promise<boolean> {
  if ((localMutationVersion.get(key) ?? 0) > 0) return false;
  const target = parseDraftKeyToServerTarget(key);
  if (!target || !matchesActiveNode(target)) return false;
  let client: ReturnType<typeof getVerdorClient> | null = null;
  try {
    client = getVerdorClient();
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
  drafts.clear();
  localMutationVersion.clear();
  globalHydrationCounter = 0;
  activeDraftNodeKey = null;
  notifyAll();
}
