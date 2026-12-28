/**
 * `[Renderer]` 产物（Artifact）多设备隔离分桶版本库、本地缓存降级态、实时落笔/占用锁与统一评论状态库（`design/0071`、`design/0085`、`design/0093`）。
 *
 * @remarks
 * 本 Store 按 `nodeId` 维护独立分桶（`byNode`），并向顶层聚合投影兼容视图：
 * - 全部 RPC 动作均支持显式或自动解析的 `targetNodeId`，严格经 `getVerdorClient().forNode(targetNodeId).artifact` 路由；
 * - `getArtifactsForScope(viewScope)` 在 `'all'` 视角下聚合全部已连设备的产物并附带真实 `nodeId`；
 * - `applyArtifactEvent(frame)` 按 `frame.nodeId` 精准落桶更新，绝不跨设备串写；
 * - `resetNode(nodeId)` 仅清理断连设备的分桶与归属该设备的选中状态，其余在线设备状态零受影响；
 * - `buildPreviewUrl` 恒定透传 `{ nodeId, daemonId }` 以绑定 `verdor-artifact://` 专属跨机 Origin。
 */

import { create } from 'zustand';
import type { ArtifactAPI } from '@shared/contracts/apis/artifact';
import {
  hasArtifactsV1Capability,
  hasUnsentUserEntries,
  normalizeProtoUint64,
  type ArtifactBlockedRequestReport,
  type ArtifactEventFrameDto,
  type ArtifactHoldStateDto,
  type ArtifactSummaryDto,
  type ArtifactTypeDescriptorDto,
  type ArtifactVersionSummaryDto,
  type ArtifactWritingEventDto,
  type BuildArtifactPreviewUrlInputDto,
  type BuildArtifactPreviewUrlResultDto,
  type ClearArtifactCacheResultDto,
  type CommentTargetKind,
  type CommentThreadDto,
  type CreateArtifactInputDto,
  type CreateArtifactResultDto,
  type CreateCommentThreadInputDto,
  type DeleteArtifactInputDto,
  type DeleteCommentThreadInputDto,
  type DeleteUnsentCommentInputDto,
  type EraseArtifactInputDto,
  type EraseArtifactResultDto,
  type GetArtifactDiffResultDto,
  type GetArtifactResultDto,
  type GetArtifactVersionResultDto,
  type ListArtifactsInputDto,
  type ListCommentThreadsInputDto,
  type MarkCommentsSentInputDto,
  type MarkCommentsSentResultDto,
  type PurgeExpiredArtifactsInputDto,
  type PurgeExpiredArtifactsResultDto,
  type RenameArtifactInputDto,
  type ReplyCommentThreadInputDto,
  type ReplyCommentThreadResultDto,
  type RestoreArtifactVersionInputDto,
  type RestoreArtifactVersionResultDto,
  type RestoreDeletedArtifactInputDto,
  type SetCommentThreadResolvedInputDto,
  type UpdateArtifactInputDto,
  type UpdateArtifactResultDto,
  type UploadArtifactBlobInputDto,
  type UploadArtifactBlobResultDto,
  type WatchArtifactEventsInputDto,
} from '@shared/types/artifact';
import { getVerdorClient } from '@/platform/runtime';
import { readActiveSessionNodeIdFromBridge } from './activeSessionBridge';
import { useConnectionStore } from './connection.store';

// ==============================
// 导出常量、多设备分桶类型与缓存键构造纯函数
// ==============================

/** 产物筛选作用域枚举。 */
export type ArtifactListScope = 'all' | 'session' | 'project' | 'trash';

/** 产物工作台筛选条件状态。 */
export interface ArtifactListFilters {
  readonly scope: ArtifactListScope;
  readonly projectId: string;
  readonly sessionId: string;
  readonly typeName: string;
  readonly query: string;
}

/** 附带明确归属设备节点 ID 的产物摘要条目。 */
export interface ArtifactWithNodeDto extends ArtifactSummaryDto {
  readonly nodeId: string;
}

/** 单节点产物运行态与评论隔离分桶。 */
export interface PerNodeArtifactBucket {
  readonly artifacts: ArtifactSummaryDto[];
  readonly artifactsById: Record<string, ArtifactSummaryDto>;
  readonly sessionArtifactIdsBySessionId: Record<string, readonly string[]>;
  readonly erasedArtifactIds: Record<string, true>;
  readonly nextCursor: string;
  readonly loadingList: boolean;
  readonly versionsByArtifactId: Record<string, ArtifactVersionSummaryDto[]>;
  readonly versionDetailByKey: Record<string, GetArtifactVersionResultDto>;
  readonly diffByKey: Record<string, GetArtifactDiffResultDto>;
  readonly offlineCachedOnlyIds: Record<string, boolean>;
  readonly writingByArtifactId: Record<string, ArtifactWritingEventDto>;
  readonly holdsByArtifactId: Record<string, ArtifactHoldStateDto>;
  readonly typesCatalog: ArtifactTypeDescriptorDto[];
  readonly typesLoaded: boolean;
  readonly commentsByTargetKey: Record<string, CommentThreadDto[]>;
  readonly unsentCommentsBySession: Record<string, CommentThreadDto[]>;
  readonly watching: boolean;
  readonly unimplemented: boolean;
  readonly lastError: string | null;
}

/** `NoticeFrame.artifactChanged` 的轻量宽松入参形态（兼容字符串化 `uint64` 与可选 `nodeId`）。 */
export interface ArtifactChangedNoticeLike {
  readonly nodeId?: string;
  readonly artifactId?: string;
  readonly projectId?: string;
  readonly sessionId?: string;
  readonly action?: string;
  readonly typeName?: string;
  readonly title?: string;
  readonly headVersion?: number | string;
  readonly seenVersion?: number | string;
}

/** 构造产物单版本详情缓存键。 */
export function artifactVersionDetailKey(artifactId: string, version: number): string {
  return `${artifactId.trim()}@v${Math.max(0, Math.floor(version))}`;
}

/** 构造产物版本差异缓存键。 */
export function artifactDiffKey(
  artifactId: string,
  fromVersion: number,
  toVersion: number,
): string {
  return `${artifactId.trim()}@v${Math.max(0, Math.floor(fromVersion))}->v${Math.max(0, Math.floor(toVersion))}`;
}

/** 构造统一评论线程目标缓存键。 */
export function commentTargetKey(targetKind: CommentTargetKind, targetId: string): string {
  return `${targetKind}:${targetId.trim()}`;
}

/**
 * 统一判断一条产物摘要是否应出现在当前筛选条件对应的活跃列表视图中。
 */
export function shouldIncludeInActiveList(
  item: ArtifactSummaryDto,
  filters: ArtifactListFilters,
  _prevList?: readonly ArtifactSummaryDto[],
): boolean {
  const isDeleted = item.deletedUnixMs > 0;
  if (filters.scope === 'trash' ? !isDeleted : isDeleted) {
    return false;
  }

  const cleanType = filters.typeName.trim();
  if (cleanType && item.typeName !== cleanType) {
    return false;
  }

  const cleanQuery = filters.query.trim().toLowerCase();
  if (cleanQuery) {
    const hayTitle = item.title.toLowerCase();
    const hayType = item.typeName.toLowerCase();
    if (!hayTitle.includes(cleanQuery) && !hayType.includes(cleanQuery)) {
      return false;
    }
  }

  if (filters.scope === 'project') {
    const cleanProject = filters.projectId.trim();
    if (cleanProject && item.projectId !== cleanProject) {
      return false;
    }
  }

  if (filters.scope === 'session') {
    const cleanSession = filters.sessionId.trim();
    if (!cleanSession) {
      return false;
    }
    const matchesSession =
      item.creatorSessionId === cleanSession || item.latestSessionId === cleanSession;
    if (!matchesSession) {
      return false;
    }
  }

  return true;
}

const DEFAULT_FILTERS: ArtifactListFilters = {
  scope: 'all',
  projectId: '',
  sessionId: '',
  typeName: '',
  query: '',
};

const MAX_MEMORY_BLOB_ENTRIES = 64;
const WRITING_IDLE_TTL_MS = 10_000;

const writingExpiryTimers = new Map<string, ReturnType<typeof setTimeout>>();
const loadArtifactsGenByScope = new Map<string, number>();

function buildLoadArtifactsGenScopeKey(
  nodeId: string,
  req: ListArtifactsInputDto,
): string {
  const scopeChannel = req.sessionId?.trim()
    ? 'session'
    : req.onlyDeleted
      ? 'trash'
      : 'global';
  return `${nodeId}::${scopeChannel}`;
}

function clearLoadArtifactsGenForNode(nodeId: string): void {
  const prefix = `${nodeId}::`;
  for (const key of [...loadArtifactsGenByScope.keys()]) {
    if (key.startsWith(prefix)) {
      loadArtifactsGenByScope.delete(key);
    }
  }
}

function syncItemIntoSessionIdsMap(
  prevMap: Readonly<Record<string, readonly string[]>>,
  item: ArtifactSummaryDto,
): Record<string, readonly string[]> {
  const sids = Array.from(
    new Set([item.creatorSessionId?.trim(), item.latestSessionId?.trim()].filter(Boolean)),
  ) as string[];
  if (sids.length === 0) return prevMap as Record<string, readonly string[]>;
  const isDeleted = item.deletedUnixMs > 0;
  let changed = false;
  const nextMap: Record<string, readonly string[]> = { ...prevMap };
  for (const sid of sids) {
    const existing = nextMap[sid];
    if (isDeleted) {
      if (existing && existing.includes(item.artifactId)) {
        nextMap[sid] = existing.filter((id) => id !== item.artifactId);
        changed = true;
      }
    } else if (existing && !existing.includes(item.artifactId)) {
      nextMap[sid] = [item.artifactId, ...existing];
      changed = true;
    }
  }
  return changed ? nextMap : (prevMap as Record<string, readonly string[]>);
}

function writingTimerKey(nodeId: string, artifactId: string): string {
  return `${nodeId}::${artifactId}`;
}

function clearWritingExpiryTimer(nodeId: string, artifactId: string): void {
  const key = writingTimerKey(nodeId, artifactId);
  const timer = writingExpiryTimers.get(key);
  if (timer !== undefined) {
    clearTimeout(timer);
    writingExpiryTimers.delete(key);
  }
}

function clearWritingExpiryTimersForNode(nodeId: string): void {
  const prefix = `${nodeId}::`;
  for (const [key, timer] of writingExpiryTimers.entries()) {
    if (key.startsWith(prefix)) {
      clearTimeout(timer);
      writingExpiryTimers.delete(key);
    }
  }
}

function clearAllWritingExpiryTimers(): void {
  for (const timer of writingExpiryTimers.values()) {
    clearTimeout(timer);
  }
  writingExpiryTimers.clear();
}

function createEmptyArtifactBucket(): PerNodeArtifactBucket {
  return {
    artifacts: [],
    artifactsById: {},
    sessionArtifactIdsBySessionId: {},
    erasedArtifactIds: {},
    nextCursor: '',
    loadingList: false,
    versionsByArtifactId: {},
    versionDetailByKey: {},
    diffByKey: {},
    offlineCachedOnlyIds: {},
    writingByArtifactId: {},
    holdsByArtifactId: {},
    typesCatalog: [],
    typesLoaded: false,
    commentsByTargetKey: {},
    unsentCommentsBySession: {},
    watching: false,
    unimplemented: false,
    lastError: null,
  };
}

function isUnimplementedArtifactError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return (
    /UNIMPLEMENTED/i.test(msg) ||
    /\bHTTP\s+(404|501)\b/i.test(msg) ||
    /unknown service.*ArtifactService/i.test(msg)
  );
}

function isOfflineOrUnavailableError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return /UNAVAILABLE|DEADLINE_EXCEEDED|ECONNREFUSED|Failed to fetch|NetworkError|disconnected|尚未连接/i.test(
    msg,
  );
}

function mergeArtifactSummary(
  prev: ArtifactSummaryDto | undefined,
  incoming: ArtifactSummaryDto,
): ArtifactSummaryDto {
  if (!prev) return incoming;
  return {
    ...incoming,
    // 单调不倒退：本地已知更高的 seenVersion 绝不被旧帧覆盖
    seenVersion: Math.max(prev.seenVersion, incoming.seenVersion),
  };
}

function upsertSummaryInList(
  list: readonly ArtifactSummaryDto[],
  item: ArtifactSummaryDto,
): ArtifactSummaryDto[] {
  const idx = list.findIndex((entry) => entry.artifactId === item.artifactId);
  if (idx < 0) {
    return [item, ...list];
  }
  const next = [...list];
  next[idx] = item;
  return next;
}

function removeSummaryFromList(
  list: readonly ArtifactSummaryDto[],
  artifactId: string,
): ArtifactSummaryDto[] {
  if (!list.some((item) => item.artifactId === artifactId)) {
    return list as ArtifactSummaryDto[];
  }
  return list.filter((item) => item.artifactId !== artifactId);
}

function putBoundedBlobCache(
  prev: Record<string, Uint8Array>,
  sha256: string,
  bytes: Uint8Array,
): Record<string, Uint8Array> {
  const key = sha256.trim().toLowerCase();
  const next: Record<string, Uint8Array> = { ...prev };
  delete next[key];
  next[key] = bytes;
  const keys = Object.keys(next);
  while (keys.length > MAX_MEMORY_BLOB_ENTRIES) {
    const oldest = keys.shift();
    if (oldest) delete next[oldest];
  }
  return next;
}

function resolveUnsentOwnerSessionId(thread: CommentThreadDto, fallbackSessionId = ''): string {
  if (thread.sentUnixMs > 0 || thread.sentSessionId.trim().length > 0) {
    for (let i = thread.entries.length - 1; i >= 0; i -= 1) {
      const entry = thread.entries[i]!;
      if (entry.authorKind === 'USER' && entry.sentUnixMs <= 0) {
        const authorSid = entry.authorSessionId.trim();
        if (authorSid) return authorSid;
      }
    }
  }
  return thread.creatorSessionId.trim() || fallbackSessionId.trim();
}

function threadHasUnsentForSession(thread: CommentThreadDto, sessionId: string): boolean {
  if (!hasUnsentUserEntries(thread)) return false;
  const sid = sessionId.trim();
  if (!sid) return false;
  if (thread.sentUnixMs <= 0 && !thread.sentSessionId.trim()) {
    return thread.creatorSessionId.trim() === sid;
  }
  return thread.entries.some(
    (entry) =>
      entry.authorKind === 'USER' &&
      entry.sentUnixMs <= 0 &&
      (entry.authorSessionId || thread.creatorSessionId || '').trim() === sid,
  );
}

function upsertThreadInList(
  list: readonly CommentThreadDto[] | undefined,
  thread: CommentThreadDto,
): CommentThreadDto[] {
  const current = list ?? [];
  const idx = current.findIndex((item) => item.threadId === thread.threadId);
  if (idx < 0) {
    return [...current, thread];
  }
  const next = [...current];
  next[idx] = thread;
  return next;
}

function resolveDefaultNodeId(): string {
  const conn = useConnectionStore.getState();
  return (
    conn.focusedNodeId ||
    conn.activeNodeId ||
    conn.localDeviceId ||
    readActiveSessionNodeIdFromBridge() ||
    'default'
  );
}

function getScopedArtifactApi(nodeId?: string | null): ArtifactAPI | undefined {
  const base = getVerdorClient();
  const clean = (nodeId ?? '').trim();
  const client =
    clean && clean !== 'default' && clean !== 'all' && typeof base.forNode === 'function'
      ? base.forNode(clean)
      : base;
  return client.artifact;
}

function canUseArtifactService(targetNodeId?: string | null): boolean {
  const conn = useConnectionStore.getState();
  const clean = (targetNodeId ?? '').trim();
  if (conn.devices.length > 0 && clean && clean !== 'default' && clean !== 'all') {
    const dev = conn.devicesById[clean];
    if (!dev || dev.status !== 'connected') return false;
    if (!hasArtifactsV1Capability(dev.handshake?.capabilities)) return false;
    return Boolean(getScopedArtifactApi(clean));
  }
  if (conn.connection.status !== 'connected') return false;
  if (!hasArtifactsV1Capability(conn.connection.handshake?.capabilities)) return false;
  return Boolean(getScopedArtifactApi(clean));
}

function findNodeIdForArtifact(
  state: Pick<ArtifactStoreState, 'nodeIdByArtifactId' | 'byNode' | 'artifactsById'>,
  artifactId?: string | null,
): string | null {
  const cleanId = (artifactId ?? '').trim();
  if (!cleanId) return null;
  const direct = state.nodeIdByArtifactId[cleanId];
  if (direct) return direct;
  for (const [nid, bucket] of Object.entries(state.byNode)) {
    if (cleanId in bucket.artifactsById || bucket.artifacts.some((a) => a.artifactId === cleanId)) {
      return nid;
    }
  }
  const summary = state.artifactsById[cleanId];
  if (summary?.daemonId) {
    const conn = useConnectionStore.getState();
    const matched = conn.devices.find(
      (d) => d.deviceId === summary.daemonId || d.handshake?.daemonId === summary.daemonId,
    );
    if (matched) return matched.deviceId;
  }
  return null;
}

function findNodeIdForThread(
  state: Pick<ArtifactStoreState, 'byNode'>,
  threadId?: string | null,
): string | null {
  const tid = (threadId ?? '').trim();
  if (!tid) return null;
  for (const [nid, bucket] of Object.entries(state.byNode)) {
    for (const list of Object.values(bucket.commentsByTargetKey)) {
      if (list.some((t) => t.threadId === tid)) return nid;
    }
    for (const list of Object.values(bucket.unsentCommentsBySession)) {
      if (list.some((t) => t.threadId === tid)) return nid;
    }
  }
  return null;
}

function findNodeIdForCommentEntry(
  state: Pick<ArtifactStoreState, 'byNode'>,
  commentId?: string | null,
): string | null {
  const cid = (commentId ?? '').trim();
  if (!cid) return null;
  for (const [nid, bucket] of Object.entries(state.byNode)) {
    for (const list of Object.values(bucket.commentsByTargetKey)) {
      if (list.some((t) => t.entries.some((e) => e.commentId === cid))) return nid;
    }
    for (const list of Object.values(bucket.unsentCommentsBySession)) {
      if (list.some((t) => t.entries.some((e) => e.commentId === cid))) return nid;
    }
  }
  return null;
}

function resolveTargetNodeId(
  state: Pick<ArtifactStoreState, 'nodeIdByArtifactId' | 'byNode' | 'artifactsById'>,
  options: {
    readonly explicitNodeId?: string | null;
    readonly artifactId?: string | null;
    readonly threadId?: string | null;
    readonly commentId?: string | null;
  },
): string {
  const cleanExplicit = (options.explicitNodeId ?? '').trim();
  if (cleanExplicit && cleanExplicit !== 'all') return cleanExplicit;
  const fromArtifact = findNodeIdForArtifact(state, options.artifactId);
  if (fromArtifact) return fromArtifact;
  const fromThread = findNodeIdForThread(state, options.threadId);
  if (fromThread) return fromThread;
  const fromComment = findNodeIdForCommentEntry(state, options.commentId);
  if (fromComment) return fromComment;
  return resolveDefaultNodeId();
}

function projectMergedFromBuckets(
  byNode: Readonly<Record<string, PerNodeArtifactBucket>>,
  preferredNodeId?: string,
) {
  const nodeEntries = Object.entries(byNode);
  const nodeIdByArtifactId: Record<string, string> = {};
  const artifactsById: Record<string, ArtifactSummaryDto> = {};
  const artifacts: ArtifactSummaryDto[] = [];
  const seenListIds = new Set<string>();
  const sessionArtifactIdsBySessionId: Record<string, readonly string[]> = {};
  const erasedArtifactIds: Record<string, true> = {};
  const versionsByArtifactId: Record<string, ArtifactVersionSummaryDto[]> = {};
  const versionDetailByKey: Record<string, GetArtifactVersionResultDto> = {};
  const diffByKey: Record<string, GetArtifactDiffResultDto> = {};
  const offlineCachedOnlyIds: Record<string, boolean> = {};
  const writingByArtifactId: Record<string, ArtifactWritingEventDto> = {};
  const holdsByArtifactId: Record<string, ArtifactHoldStateDto> = {};
  const commentsByTargetKey: Record<string, CommentThreadDto[]> = {};
  const unsentCommentsBySession: Record<string, CommentThreadDto[]> = {};

  let loadingList = false;
  let watchingAny = false;
  let typesLoadedAny = false;
  let allUnimplemented = nodeEntries.length > 0;

  for (const [nid, bucket] of nodeEntries) {
    if (bucket.loadingList) loadingList = true;
    if (bucket.watching) watchingAny = true;
    if (bucket.typesLoaded) typesLoadedAny = true;
    if (!bucket.unimplemented) allUnimplemented = false;

    for (const [aid, summary] of Object.entries(bucket.artifactsById)) {
      artifactsById[aid] = summary;
      nodeIdByArtifactId[aid] = nid;
    }
    for (const item of bucket.artifacts) {
      nodeIdByArtifactId[item.artifactId] = nid;
      if (!seenListIds.has(item.artifactId)) {
        seenListIds.add(item.artifactId);
        artifacts.push(item);
      }
    }
    Object.assign(sessionArtifactIdsBySessionId, bucket.sessionArtifactIdsBySessionId);
    Object.assign(erasedArtifactIds, bucket.erasedArtifactIds);
    Object.assign(versionsByArtifactId, bucket.versionsByArtifactId);
    Object.assign(versionDetailByKey, bucket.versionDetailByKey);
    Object.assign(diffByKey, bucket.diffByKey);
    Object.assign(offlineCachedOnlyIds, bucket.offlineCachedOnlyIds);
    Object.assign(writingByArtifactId, bucket.writingByArtifactId);
    Object.assign(holdsByArtifactId, bucket.holdsByArtifactId);
    Object.assign(commentsByTargetKey, bucket.commentsByTargetKey);
    Object.assign(unsentCommentsBySession, bucket.unsentCommentsBySession);
  }

  const focusedId = (preferredNodeId ?? '').trim() || resolveDefaultNodeId();
  const focusedBucket = byNode[focusedId];

  // 类型目录：优先聚焦节点分桶，多机视角下合并去重
  const typesMap = new Map<string, ArtifactTypeDescriptorDto>();
  if (focusedBucket) {
    for (const desc of focusedBucket.typesCatalog) {
      typesMap.set(desc.typeName, desc);
    }
  }
  for (const [, bucket] of nodeEntries) {
    for (const desc of bucket.typesCatalog) {
      if (!typesMap.has(desc.typeName)) {
        typesMap.set(desc.typeName, desc);
      }
    }
  }

  return {
    nodeIdByArtifactId,
    artifacts,
    artifactsById,
    sessionArtifactIdsBySessionId,
    erasedArtifactIds,
    nextCursor: focusedBucket?.nextCursor ?? nodeEntries[0]?.[1].nextCursor ?? '',
    loadingList,
    versionsByArtifactId,
    versionDetailByKey,
    diffByKey,
    offlineCachedOnlyIds,
    writingByArtifactId,
    holdsByArtifactId,
    typesCatalog: Array.from(typesMap.values()),
    typesLoaded: focusedBucket ? focusedBucket.typesLoaded : typesLoadedAny,
    commentsByTargetKey,
    unsentCommentsBySession,
    watching: focusedBucket ? focusedBucket.watching : watchingAny,
    unimplemented: focusedBucket ? focusedBucket.unimplemented : allUnimplemented,
    lastError: focusedBucket ? focusedBucket.lastError : (nodeEntries[0]?.[1].lastError ?? null),
  };
}

function seedBucketFromLegacyTopLevel(
  prev: ArtifactStoreState,
  nodeId: string,
): PerNodeArtifactBucket {
  const existing = prev.byNode[nodeId];
  if (existing) return existing;
  if (
    Object.keys(prev.byNode).length === 0 &&
    (prev.artifacts.length > 0 ||
      Object.keys(prev.artifactsById).length > 0 ||
      Object.keys(prev.commentsByTargetKey).length > 0 ||
      Object.keys(prev.versionsByArtifactId).length > 0 ||
      Object.keys(prev.versionDetailByKey).length > 0 ||
      Object.keys(prev.diffByKey).length > 0)
  ) {
    return {
      artifacts: prev.artifacts,
      artifactsById: prev.artifactsById,
      sessionArtifactIdsBySessionId: prev.sessionArtifactIdsBySessionId,
      erasedArtifactIds: prev.erasedArtifactIds,
      nextCursor: prev.nextCursor,
      loadingList: prev.loadingList,
      versionsByArtifactId: prev.versionsByArtifactId,
      versionDetailByKey: prev.versionDetailByKey,
      diffByKey: prev.diffByKey,
      offlineCachedOnlyIds: prev.offlineCachedOnlyIds,
      writingByArtifactId: prev.writingByArtifactId,
      holdsByArtifactId: prev.holdsByArtifactId,
      typesCatalog: prev.typesCatalog,
      typesLoaded: prev.typesLoaded,
      commentsByTargetKey: prev.commentsByTargetKey,
      unsentCommentsBySession: prev.unsentCommentsBySession,
      watching: prev.watching,
      unimplemented: prev.unimplemented,
      lastError: prev.lastError,
    };
  }
  return createEmptyArtifactBucket();
}

// ==============================
// 导出 Store 状态与动作契约
// ==============================

/** `[Renderer]` 产物（Artifact）版本库、实时落笔/占用锁与统一评论线程 Zustand Store 状态契约。 */
export interface ArtifactStoreState {
  /** 按 `nodeId` 严格隔离的产物、类型、评论与监听分桶表。 */
  byNode: Record<string, PerNodeArtifactBucket>;
  /** `artifactId -> nodeId` 快速归属索引表。 */
  nodeIdByArtifactId: Record<string, string>;
  /** 当前选中产物归属的设备节点 ID。 */
  selectedArtifactNodeId: string | null;

  /** 当前聚合或筛选视图下的产物摘要有序列表。 */
  artifacts: ArtifactSummaryDto[];
  /** 按 `artifactId` 索引的全量产物摘要字典。 */
  artifactsById: Record<string, ArtifactSummaryDto>;
  /** 按 `sessionId` 缓存的会话关联产物 ID 列表。 */
  sessionArtifactIdsBySessionId: Record<string, readonly string[]>;
  /** 已被永久擦除的产物 ID 字典。 */
  erasedArtifactIds: Record<string, true>;
  /** 列表分页游标（为空表示无更多页）。 */
  nextCursor: string;
  /** 是否正在拉取产物列表。 */
  loadingList: boolean;
  /** 当前产物工作台筛选条件。 */
  filters: ArtifactListFilters;
  /** 当前选中的产物 ID；未选中时为 `null`。 */
  selectedArtifactId: string | null;
  /** 当前查看的版本号；为 `null` 时自动跟随该产物的 `headVersion`。 */
  selectedVersion: number | null;
  /** 按 `artifactId` 缓存的版本历史列表（倒序）。 */
  versionsByArtifactId: Record<string, ArtifactVersionSummaryDto[]>;
  /** 按 `${artifactId}@v${version}` 缓存的版本元信息与文件清单。 */
  versionDetailByKey: Record<string, GetArtifactVersionResultDto>;
  /** 按 `${artifactId}@v${from}->v${to}` 缓存的真实内容版本差异。 */
  diffByKey: Record<string, GetArtifactDiffResultDto>;
  /** 渲染层有界内容块缓存（内容寻址 SHA-256，上限 64 条）。 */
  blobCacheBySha: Record<string, Uint8Array>;
  /** 标记当前处于「属主节点离线，正在使用本地缓存回退」的产物 ID 集合。 */
  offlineCachedOnlyIds: Record<string, boolean>;
  /** 正在被智能体流式落笔写入的产物实时状态字典。 */
  writingByArtifactId: Record<string, ArtifactWritingEventDto>;
  /** 当前生效的回合级局部占用锁字典。 */
  holdsByArtifactId: Record<string, ArtifactHoldStateDto>;
  /** 服务端注册的内置与开放插件产物类型目录。 */
  typesCatalog: ArtifactTypeDescriptorDto[];
  /** 是否已完成至少一次产物类型目录拉取。 */
  typesLoaded: boolean;
  /** 按 `${targetKind}:${targetId}` 缓存的统一评论线程列表。 */
  commentsByTargetKey: Record<string, CommentThreadDto[]>;
  /** 按 `creatorSessionId` 严格隔离缓存的未发待发送评论线程列表。 */
  unsentCommentsBySession: Record<string, CommentThreadDto[]>;
  /** 按产物 Origin 哈希记录的最近外联拦截上报摘要。 */
  blockedRequestsByOrigin: Record<string, ArtifactBlockedRequestReport>;
  /** 是否已开启 `WatchArtifactEvents` 实时事件订阅。 */
  watching: boolean;
  /** 连接旧版服务不支持产物能力时的静默降级标记。 */
  unimplemented: boolean;
  /** 最近一次接口错误提示；无错误时为 `null`。 */
  lastError: string | null;

  /** 按全局视角 `'all'` 或具体 `nodeId` 聚合返回附带真实 `nodeId` 的产物摘要列表。 */
  getArtifactsForScope: (scope?: 'all' | string) => ArtifactWithNodeDto[];
  /** 查询指定产物归属的设备节点 ID。 */
  getArtifactNodeId: (artifactId: string) => string | null;
  /** 查询指定节点已加载的产物类型目录。 */
  getTypesForNode: (nodeId?: string) => ArtifactTypeDescriptorDto[];
  /** 为指定节点并行加载产物列表、类型目录并启动实时事件订阅。 */
  loadForNode: (
    nodeId: string,
    override?: ListArtifactsInputDto,
  ) => Promise<ArtifactSummaryDto[]>;

  setFilters: (patch: Partial<ArtifactListFilters>) => void;
  selectArtifact: (
    artifactId: string | null,
    version?: number | null,
    nodeId?: string | null,
  ) => void;
  loadArtifacts: (
    override?: ListArtifactsInputDto,
    options?: { readonly append?: boolean; readonly nodeId?: string },
  ) => Promise<ArtifactSummaryDto[]>;
  loadSessionArtifacts: (
    sessionId: string,
    nodeId?: string,
  ) => Promise<ArtifactSummaryDto[]>;
  refreshArtifact: (
    artifactId: string,
    includeDeleted?: boolean,
    nodeId?: string,
  ) => Promise<GetArtifactResultDto | null>;
  /** 按需拉取并缓存指定节点下的产物详情与最新版本元数据（`design/0093` §6.2 卡片点击补拉入口）。 */
  fetchArtifactDetail: (
    artifactId: string,
    nodeId?: string,
  ) => Promise<GetArtifactResultDto | null>;
  loadArtifactVersions: (
    artifactId: string,
    nodeId?: string,
  ) => Promise<ArtifactVersionSummaryDto[]>;
  loadArtifactVersion: (
    artifactId: string,
    version: number,
    nodeId?: string,
  ) => Promise<GetArtifactVersionResultDto | null>;
  loadArtifactDiff: (
    artifactId: string,
    fromVersion: number,
    toVersion: number,
    nodeId?: string,
  ) => Promise<GetArtifactDiffResultDto | null>;
  uploadBlob: (
    req: UploadArtifactBlobInputDto,
    nodeId?: string,
  ) => Promise<UploadArtifactBlobResultDto | null>;
  pullBlob: (
    blobSha256: string,
    options?: {
      readonly artifactId?: string;
      readonly bypassCache?: boolean;
      readonly nodeId?: string;
    },
  ) => Promise<{ readonly bytes: Uint8Array; readonly fromCache: boolean } | null>;
  buildPreviewUrl: (
    req: BuildArtifactPreviewUrlInputDto,
    nodeId?: string,
  ) => Promise<BuildArtifactPreviewUrlResultDto | null>;

  createArtifact: (
    req: CreateArtifactInputDto,
    nodeId?: string,
  ) => Promise<CreateArtifactResultDto | null>;
  updateArtifact: (
    req: UpdateArtifactInputDto,
    nodeId?: string,
  ) => Promise<UpdateArtifactResultDto | null>;
  restoreArtifactVersion: (
    req: RestoreArtifactVersionInputDto,
    nodeId?: string,
  ) => Promise<RestoreArtifactVersionResultDto | null>;
  renameArtifact: (
    req: RenameArtifactInputDto,
    nodeId?: string,
  ) => Promise<ArtifactSummaryDto | null>;
  deleteArtifact: (
    req: DeleteArtifactInputDto,
    nodeId?: string,
  ) => Promise<ArtifactSummaryDto | null>;
  restoreDeletedArtifact: (
    req: RestoreDeletedArtifactInputDto,
    nodeId?: string,
  ) => Promise<ArtifactSummaryDto | null>;
  eraseArtifact: (
    req: EraseArtifactInputDto,
    nodeId?: string,
  ) => Promise<EraseArtifactResultDto | null>;
  purgeExpiredArtifacts: (
    req?: PurgeExpiredArtifactsInputDto,
    nodeId?: string,
  ) => Promise<PurgeExpiredArtifactsResultDto | null>;
  markArtifactSeen: (
    artifactId: string,
    version: number,
    nodeId?: string,
  ) => Promise<number>;

  loadTypes: (
    workspaceRoot?: string,
    nodeId?: string,
  ) => Promise<ArtifactTypeDescriptorDto[]>;
  loadCommentThreads: (
    req: ListCommentThreadsInputDto,
    nodeId?: string,
  ) => Promise<CommentThreadDto[]>;
  loadUnsentCommentsForSession: (
    sessionId: string,
    nodeId?: string,
  ) => Promise<CommentThreadDto[]>;
  createCommentThread: (
    req: CreateCommentThreadInputDto,
    nodeId?: string,
  ) => Promise<CommentThreadDto | null>;
  replyCommentThread: (
    req: ReplyCommentThreadInputDto,
    nodeId?: string,
  ) => Promise<ReplyCommentThreadResultDto | null>;
  setCommentThreadResolved: (
    req: SetCommentThreadResolvedInputDto,
    nodeId?: string,
  ) => Promise<CommentThreadDto | null>;
  deleteCommentThread: (
    req: DeleteCommentThreadInputDto,
    nodeId?: string,
  ) => Promise<boolean>;
  deleteUnsentComment: (
    req: DeleteUnsentCommentInputDto,
    nodeId?: string,
  ) => Promise<boolean>;
  markCommentsSent: (
    req: MarkCommentsSentInputDto,
    nodeId?: string,
  ) => Promise<MarkCommentsSentResultDto | null>;

  startWatch: (req?: WatchArtifactEventsInputDto, nodeId?: string) => Promise<boolean>;
  stopWatch: (nodeId?: string) => Promise<void>;
  applyArtifactEvent: (frame: ArtifactEventFrameDto) => void;
  handleArtifactChangedNotice: (
    notice: ArtifactChangedNoticeLike,
    nodeId?: string,
  ) => void;
  recordNetworkBlocked: (report: ArtifactBlockedRequestReport) => void;
  clearLocalCache: (nodeId?: string) => Promise<ClearArtifactCacheResultDto | null>;
  /** 单节点断连时精准清理归属该 `nodeId` 的产物分桶与选中状态（保留其他在线节点）。 */
  resetNode: (nodeId: string) => void;
  reset: () => void;
}

// ==============================
// 导出 Zustand Store 实例
// ==============================

/** `[Renderer]` 管理多设备隔离产物库、版本预览与统一评论线程的 Zustand Store（`design/0071`、`design/0085`）。 */
export const useArtifactStore = create<ArtifactStoreState>((set, get) => {
  const commitNodeBucket = (
    nodeId: string,
    updater: (
      bucket: PerNodeArtifactBucket,
      prev: ArtifactStoreState,
    ) => Partial<PerNodeArtifactBucket>,
    extra?: (
      prev: ArtifactStoreState,
      nextBucket: PerNodeArtifactBucket,
    ) => Partial<ArtifactStoreState>,
  ) => {
    const cleanNode = nodeId.trim() || resolveDefaultNodeId();
    set((prev) => {
      const prevBucket = seedBucketFromLegacyTopLevel(prev, cleanNode);
      const patch = updater(prevBucket, prev);
      const nextBucket: PerNodeArtifactBucket = {
        ...prevBucket,
        ...patch,
      };
      const nextByNode: Record<string, PerNodeArtifactBucket> = {
        ...prev.byNode,
        [cleanNode]: nextBucket,
      };
      const projected = projectMergedFromBuckets(nextByNode, resolveDefaultNodeId());
      const extraPatch = extra ? extra(prev, nextBucket) : undefined;
      return {
        byNode: nextByNode,
        ...projected,
        ...(extraPatch ?? {}),
      };
    });
  };

  return {
    byNode: {},
    nodeIdByArtifactId: {},
    selectedArtifactNodeId: null,
    artifacts: [],
    artifactsById: {},
    sessionArtifactIdsBySessionId: {},
    erasedArtifactIds: {},
    nextCursor: '',
    loadingList: false,
    filters: { ...DEFAULT_FILTERS },
    selectedArtifactId: null,
    selectedVersion: null,
    versionsByArtifactId: {},
    versionDetailByKey: {},
    diffByKey: {},
    blobCacheBySha: {},
    offlineCachedOnlyIds: {},
    writingByArtifactId: {},
    holdsByArtifactId: {},
    typesCatalog: [],
    typesLoaded: false,
    commentsByTargetKey: {},
    unsentCommentsBySession: {},
    blockedRequestsByOrigin: {},
    watching: false,
    unimplemented: false,
    lastError: null,

    getArtifactsForScope: (scope = 'all') => {
      const state = get();
      const cleanScope = (scope || 'all').trim() || 'all';
      const bucketKeys = Object.keys(state.byNode);

      if (bucketKeys.length === 0) {
        const fallbackNode = resolveDefaultNodeId();
        return state.artifacts.map((item) => ({
          ...item,
          nodeId: state.nodeIdByArtifactId[item.artifactId] || fallbackNode,
        }));
      }

      if (cleanScope !== 'all') {
        const bucket = state.byNode[cleanScope];
        if (!bucket) return [];
        return bucket.artifacts.map((item) => ({ ...item, nodeId: cleanScope }));
      }

      const out: ArtifactWithNodeDto[] = [];
      const seen = new Set<string>();
      for (const [nid, bucket] of Object.entries(state.byNode)) {
        for (const item of bucket.artifacts) {
          if (seen.has(item.artifactId)) continue;
          seen.add(item.artifactId);
          out.push({ ...item, nodeId: nid });
        }
      }
      out.sort((a, b) => (b.updatedUnixMs || 0) - (a.updatedUnixMs || 0));
      return out;
    },

    getArtifactNodeId: (artifactId) => findNodeIdForArtifact(get(), artifactId),

    getTypesForNode: (nodeId) => {
      const state = get();
      const clean = (nodeId ?? '').trim();
      if (clean && state.byNode[clean]) {
        return state.byNode[clean]!.typesCatalog;
      }
      return state.typesCatalog;
    },

    loadForNode: async (nodeId, override) => {
      const targetNodeId = nodeId.trim() || resolveDefaultNodeId();
      if (!canUseArtifactService(targetNodeId)) {
        return [];
      }
      const bucket = get().byNode[targetNodeId];
      const tasks: Array<Promise<unknown>> = [
        get().loadArtifacts(override, { nodeId: targetNodeId }),
      ];
      if (!bucket?.typesLoaded) {
        tasks.push(get().loadTypes(undefined, targetNodeId));
      }
      if (!bucket?.watching) {
        tasks.push(get().startWatch(undefined, targetNodeId));
      }
      await Promise.allSettled(tasks);
      return get().byNode[targetNodeId]?.artifacts ?? [];
    },

    setFilters: (patch) => {
      set((prev) => ({
        filters: { ...prev.filters, ...patch },
      }));
    },

    selectArtifact: (artifactId, version = null, nodeId = null) => {
      const cleanId = artifactId ? artifactId.trim() : null;
      const resolvedNode = cleanId
        ? ((nodeId ?? '').trim() || findNodeIdForArtifact(get(), cleanId))
        : null;
      set({
        selectedArtifactId: cleanId,
        selectedArtifactNodeId: resolvedNode,
        selectedVersion: typeof version === 'number' && version > 0 ? Math.floor(version) : null,
      });
    },

    loadArtifacts: async (override, options) => {
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: options?.nodeId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) {
        return [];
      }
      const filters = get().filters;
      const prevBucket = get().byNode[targetNodeId];
      const req: ListArtifactsInputDto = override ?? {
        projectId: filters.scope === 'project' ? filters.projectId : '',
        sessionId: filters.scope === 'session' ? filters.sessionId : '',
        typeName: filters.typeName,
        onlyDeleted: filters.scope === 'trash',
        includeDeleted: filters.scope === 'trash',
        query: filters.query,
        cursor: options?.append ? (prevBucket?.nextCursor ?? '') : '',
      };

      const genKey = buildLoadArtifactsGenScopeKey(targetNodeId, req);
      const gen = (loadArtifactsGenByScope.get(genKey) ?? 0) + 1;
      loadArtifactsGenByScope.set(genKey, gen);
      const nodeGenKey = `${targetNodeId}::__list__`;
      const nodeGen = (loadArtifactsGenByScope.get(nodeGenKey) ?? 0) + 1;
      loadArtifactsGenByScope.set(nodeGenKey, nodeGen);
      const cleanReqSessionId = (req.sessionId ?? '').trim();
      const isUnfilteredSessionLoad =
        Boolean(cleanReqSessionId) &&
        !req.onlyDeleted &&
        !req.typeName?.trim() &&
        !req.query?.trim() &&
        !options?.append;

      commitNodeBucket(targetNodeId, () => ({ loadingList: true, lastError: null }));
      try {
        const res = await api.listArtifacts(req);
        if (loadArtifactsGenByScope.get(genKey) !== gen) {
          return get().byNode[targetNodeId]?.artifacts ?? [];
        }
        const canWriteTopList = loadArtifactsGenByScope.get(nodeGenKey) === nodeGen;
        commitNodeBucket(targetNodeId, (bucket) => {
          const nextById = { ...bucket.artifactsById };
          const nextHolds = { ...bucket.holdsByArtifactId };
          const mergedIncoming = res.artifacts.map((raw) => {
            const merged = mergeArtifactSummary(bucket.artifactsById[raw.artifactId], raw);
            nextById[merged.artifactId] = merged;
            if (merged.activeHold) {
              nextHolds[merged.artifactId] = merged.activeHold;
            } else {
              delete nextHolds[merged.artifactId];
            }
            return merged;
          });

          const nextSessionMap = isUnfilteredSessionLoad
            ? {
                ...bucket.sessionArtifactIdsBySessionId,
                [cleanReqSessionId]: mergedIncoming
                  .filter((item) => item.deletedUnixMs <= 0)
                  .map((item) => item.artifactId),
              }
            : bucket.sessionArtifactIdsBySessionId;

          if (!canWriteTopList) {
            return {
              artifactsById: nextById,
              holdsByArtifactId: nextHolds,
              sessionArtifactIdsBySessionId: nextSessionMap,
              unimplemented: false,
            };
          }

          const nextList = options?.append
            ? [
                ...bucket.artifacts,
                ...mergedIncoming.filter(
                  (item) => !bucket.artifacts.some((p) => p.artifactId === item.artifactId),
                ),
              ]
            : mergedIncoming;

          return {
            artifacts: nextList,
            artifactsById: nextById,
            holdsByArtifactId: nextHolds,
            sessionArtifactIdsBySessionId: nextSessionMap,
            nextCursor: res.nextCursor,
            loadingList: false,
            unimplemented: false,
          };
        });
        return get().byNode[targetNodeId]?.artifacts ?? [];
      } catch (err) {
        if (loadArtifactsGenByScope.get(genKey) !== gen) {
          return get().byNode[targetNodeId]?.artifacts ?? [];
        }
        const canWriteTopList = loadArtifactsGenByScope.get(nodeGenKey) === nodeGen;
        if (isUnimplementedArtifactError(err)) {
          commitNodeBucket(targetNodeId, () => ({
            ...(canWriteTopList ? { loadingList: false } : {}),
            unimplemented: true,
          }));
          return [];
        }
        if (canWriteTopList) {
          commitNodeBucket(targetNodeId, () => ({
            loadingList: false,
            lastError: err instanceof Error ? err.message : String(err),
          }));
        }
        return get().byNode[targetNodeId]?.artifacts ?? [];
      }
    },

    loadSessionArtifacts: async (sessionId, nodeId) => {
      const cleanSessionId = sessionId.trim();
      const targetNodeId = resolveTargetNodeId(get(), { explicitNodeId: nodeId });
      const api = getScopedArtifactApi(targetNodeId);
      if (!cleanSessionId || !api || !canUseArtifactService(targetNodeId)) {
        return [];
      }
      try {
        const res = await api.listArtifacts({
          sessionId: cleanSessionId,
          onlyDeleted: false,
          includeDeleted: true,
        });
        const mergedItems: ArtifactSummaryDto[] = [];
        commitNodeBucket(targetNodeId, (bucket) => {
          const nextById = { ...bucket.artifactsById };
          const nextHolds = { ...bucket.holdsByArtifactId };
          const nextErased = { ...bucket.erasedArtifactIds };
          const nextSessionIds: string[] = [];
          for (const raw of res.artifacts) {
            const merged = mergeArtifactSummary(bucket.artifactsById[raw.artifactId], raw);
            nextById[merged.artifactId] = merged;
            delete nextErased[merged.artifactId];
            if (merged.activeHold) {
              nextHolds[merged.artifactId] = merged.activeHold;
            } else {
              delete nextHolds[merged.artifactId];
            }
            if (merged.deletedUnixMs <= 0) {
              nextSessionIds.push(merged.artifactId);
              mergedItems.push(merged);
            }
          }
          return {
            artifactsById: nextById,
            holdsByArtifactId: nextHolds,
            erasedArtifactIds: nextErased,
            sessionArtifactIdsBySessionId: {
              ...bucket.sessionArtifactIdsBySessionId,
              [cleanSessionId]: nextSessionIds,
            },
            unimplemented: false,
          };
        });
        return mergedItems;
      } catch (err) {
        if (isUnimplementedArtifactError(err)) {
          commitNodeBucket(targetNodeId, () => ({ unimplemented: true }));
        }
        return [];
      }
    },

    refreshArtifact: async (artifactId, includeDeleted = false, nodeId) => {
      const cleanId = artifactId.trim();
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        artifactId: cleanId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!cleanId || !api || !canUseArtifactService(targetNodeId)) return null;

      try {
        const res = await api.getArtifact({ artifactId: cleanId, includeDeleted });
        if (res.artifact) {
          const incoming = res.artifact;
          commitNodeBucket(targetNodeId, (bucket, prev) => {
            const merged = mergeArtifactSummary(bucket.artifactsById[cleanId], incoming);
            const nextById = { ...bucket.artifactsById, [cleanId]: merged };
            const nextHolds = { ...bucket.holdsByArtifactId };
            if (merged.activeHold) {
              nextHolds[cleanId] = merged.activeHold;
            } else {
              delete nextHolds[cleanId];
            }
            const nextOffline = { ...bucket.offlineCachedOnlyIds };
            delete nextOffline[cleanId];

            const nextDetails = { ...bucket.versionDetailByKey };
            if (res.headVersionMeta) {
              const detailKey = artifactVersionDetailKey(cleanId, res.headVersionMeta.version);
              nextDetails[detailKey] = {
                versionMeta: res.headVersionMeta,
                files: res.headFiles,
              };
            }

            return {
              artifacts: shouldIncludeInActiveList(merged, prev.filters, bucket.artifacts)
                ? upsertSummaryInList(bucket.artifacts, merged)
                : removeSummaryFromList(bucket.artifacts, cleanId),
              artifactsById: nextById,
              sessionArtifactIdsBySessionId: syncItemIntoSessionIdsMap(
                bucket.sessionArtifactIdsBySessionId,
                merged,
              ),
              holdsByArtifactId: nextHolds,
              offlineCachedOnlyIds: nextOffline,
              versionDetailByKey: nextDetails,
              lastError: null,
            };
          });
        }
        return res;
      } catch (err) {
        if (isUnimplementedArtifactError(err)) {
          commitNodeBucket(targetNodeId, () => ({ unimplemented: true }));
          return null;
        }
        if (isOfflineOrUnavailableError(err)) {
          const existing = get().artifactsById[cleanId];
          if (existing) {
            const headKey = artifactVersionDetailKey(cleanId, existing.headVersion);
            if (get().versionDetailByKey[headKey]) {
              commitNodeBucket(targetNodeId, (bucket) => ({
                offlineCachedOnlyIds: { ...bucket.offlineCachedOnlyIds, [cleanId]: true },
              }));
            }
          }
        }
        commitNodeBucket(targetNodeId, () => ({
          lastError: err instanceof Error ? err.message : String(err),
        }));
        return null;
      }
    },

    fetchArtifactDetail: (artifactId, nodeId) => get().refreshArtifact(artifactId, false, nodeId),

    loadArtifactVersions: async (artifactId, nodeId) => {
      const cleanId = artifactId.trim();
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        artifactId: cleanId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!cleanId || !api || !canUseArtifactService(targetNodeId)) return [];
      try {
        const res = await api.listArtifactVersions({ artifactId: cleanId });
        const versions = [...res.versions];
        commitNodeBucket(targetNodeId, (bucket) => ({
          versionsByArtifactId: { ...bucket.versionsByArtifactId, [cleanId]: versions },
        }));
        return versions;
      } catch (err) {
        if (isUnimplementedArtifactError(err)) {
          commitNodeBucket(targetNodeId, () => ({ unimplemented: true }));
        }
        return get().versionsByArtifactId[cleanId] ?? [];
      }
    },

    loadArtifactVersion: async (artifactId, version, nodeId) => {
      const cleanId = artifactId.trim();
      const detailKey = artifactVersionDetailKey(cleanId, version);
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        artifactId: cleanId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!cleanId || !api || !canUseArtifactService(targetNodeId)) {
        return get().versionDetailByKey[detailKey] ?? null;
      }
      try {
        const res = await api.getArtifactVersion({ artifactId: cleanId, version });
        commitNodeBucket(targetNodeId, (bucket) => {
          const nextOffline = { ...bucket.offlineCachedOnlyIds };
          delete nextOffline[cleanId];
          return {
            versionDetailByKey: { ...bucket.versionDetailByKey, [detailKey]: res },
            offlineCachedOnlyIds: nextOffline,
          };
        });
        return res;
      } catch (err) {
        const cached = get().versionDetailByKey[detailKey] ?? null;
        if (cached && isOfflineOrUnavailableError(err)) {
          commitNodeBucket(targetNodeId, (bucket) => ({
            offlineCachedOnlyIds: { ...bucket.offlineCachedOnlyIds, [cleanId]: true },
          }));
        }
        return cached;
      }
    },

    loadArtifactDiff: async (artifactId, fromVersion, toVersion, nodeId) => {
      const cleanId = artifactId.trim();
      const key = artifactDiffKey(cleanId, fromVersion, toVersion);
      const existing = get().diffByKey[key];
      if (existing) return existing;

      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        artifactId: cleanId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!cleanId || !api || !canUseArtifactService(targetNodeId)) return null;
      try {
        const res = await api.getArtifactDiff({ artifactId: cleanId, fromVersion, toVersion });
        commitNodeBucket(targetNodeId, (bucket) => ({
          diffByKey: { ...bucket.diffByKey, [key]: res },
        }));
        return res;
      } catch (err) {
        commitNodeBucket(targetNodeId, () => ({
          lastError: err instanceof Error ? err.message : String(err),
        }));
        return null;
      }
    },

    uploadBlob: async (req, nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), { explicitNodeId: nodeId });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return null;
      const res = await api.uploadArtifactBlob(req);
      if (res?.blobSha256) {
        set((prev) => ({
          blobCacheBySha: putBoundedBlobCache(prev.blobCacheBySha, res.blobSha256, req.bytes),
        }));
      }
      return res;
    },

    pullBlob: async (blobSha256, options) => {
      const sha = blobSha256.trim().toLowerCase();
      if (!sha) return null;
      if (!options?.bypassCache) {
        const memHit = get().blobCacheBySha[sha];
        if (memHit) {
          return { bytes: memHit, fromCache: true };
        }
      }
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: options?.nodeId,
        artifactId: options?.artifactId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api) return null;
      try {
        const res = await api.pullArtifactBlob({
          blobSha256: sha,
          bypassCache: options?.bypassCache,
        });
        set((prev) => ({
          blobCacheBySha: putBoundedBlobCache(prev.blobCacheBySha, sha, res.bytes),
        }));
        return { bytes: res.bytes, fromCache: res.fromCache };
      } catch (err) {
        const memFallback = get().blobCacheBySha[sha];
        if (memFallback && options?.artifactId && isOfflineOrUnavailableError(err)) {
          commitNodeBucket(targetNodeId, (bucket) => ({
            offlineCachedOnlyIds: {
              ...bucket.offlineCachedOnlyIds,
              [options.artifactId!]: true,
            },
          }));
          return { bytes: memFallback, fromCache: true };
        }
        commitNodeBucket(targetNodeId, () => ({
          lastError: err instanceof Error ? err.message : String(err),
        }));
        return null;
      }
    },

    buildPreviewUrl: async (req, nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId ?? req.nodeId,
        artifactId: req.artifactId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || typeof api.buildPreviewUrl !== 'function') return null;
      const summary = get().artifactsById[req.artifactId.trim()];
      const conn = useConnectionStore.getState();
      const deviceDaemonId = conn.devicesById[targetNodeId]?.handshake?.daemonId;
      const resolvedDaemonId =
        req.daemonId?.trim() || summary?.daemonId?.trim() || deviceDaemonId || targetNodeId;
      return api.buildPreviewUrl({
        nodeId: targetNodeId,
        daemonId: resolvedDaemonId,
        artifactId: req.artifactId,
        version: req.version,
        assetPath: req.assetPath,
      });
    },

    createArtifact: async (req, nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), { explicitNodeId: nodeId });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return null;
      const res = await api.createArtifact(req);
      if (res.artifact) {
        const summary = res.artifact;
        commitNodeBucket(targetNodeId, (bucket, prev) => {
          const merged = mergeArtifactSummary(bucket.artifactsById[summary.artifactId], summary);
          const nextDetails = { ...bucket.versionDetailByKey };
          if (res.versionMeta) {
            nextDetails[artifactVersionDetailKey(summary.artifactId, res.versionMeta.version)] = {
              versionMeta: res.versionMeta,
              files: res.files,
            };
          }
          return {
            artifacts: shouldIncludeInActiveList(merged, prev.filters, bucket.artifacts)
              ? upsertSummaryInList(bucket.artifacts, merged)
              : removeSummaryFromList(bucket.artifacts, summary.artifactId),
            artifactsById: { ...bucket.artifactsById, [summary.artifactId]: merged },
            sessionArtifactIdsBySessionId: syncItemIntoSessionIdsMap(
              bucket.sessionArtifactIdsBySessionId,
              merged,
            ),
            versionDetailByKey: nextDetails,
            lastError: null,
          };
        });
      }
      return res;
    },

    updateArtifact: async (req, nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        artifactId: req.artifactId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return null;
      const res = await api.updateArtifact(req);
      if (res.artifact && !res.conflict) {
        const summary = res.artifact;
        commitNodeBucket(targetNodeId, (bucket, prev) => {
          const merged = mergeArtifactSummary(bucket.artifactsById[summary.artifactId], summary);
          const nextDetails = { ...bucket.versionDetailByKey };
          if (res.versionMeta) {
            nextDetails[artifactVersionDetailKey(summary.artifactId, res.versionMeta.version)] = {
              versionMeta: res.versionMeta,
              files: res.files,
            };
          }
          return {
            artifacts: shouldIncludeInActiveList(merged, prev.filters, bucket.artifacts)
              ? upsertSummaryInList(bucket.artifacts, merged)
              : removeSummaryFromList(bucket.artifacts, summary.artifactId),
            artifactsById: { ...bucket.artifactsById, [summary.artifactId]: merged },
            sessionArtifactIdsBySessionId: syncItemIntoSessionIdsMap(
              bucket.sessionArtifactIdsBySessionId,
              merged,
            ),
            versionDetailByKey: nextDetails,
            lastError: null,
          };
        });
      }
      return res;
    },

    restoreArtifactVersion: async (req, nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        artifactId: req.artifactId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return null;
      const res = await api.restoreArtifactVersion(req);
      if (res.artifact) {
        const summary = res.artifact;
        commitNodeBucket(
          targetNodeId,
          (bucket, prev) => {
            const merged = mergeArtifactSummary(bucket.artifactsById[summary.artifactId], summary);
            const nextDetails = { ...bucket.versionDetailByKey };
            if (res.versionMeta) {
              nextDetails[artifactVersionDetailKey(summary.artifactId, res.versionMeta.version)] = {
                versionMeta: res.versionMeta,
                files: res.files,
              };
            }
            return {
              artifacts: shouldIncludeInActiveList(merged, prev.filters, bucket.artifacts)
                ? upsertSummaryInList(bucket.artifacts, merged)
                : removeSummaryFromList(bucket.artifacts, summary.artifactId),
              artifactsById: { ...bucket.artifactsById, [summary.artifactId]: merged },
              versionDetailByKey: nextDetails,
            };
          },
          () => ({ selectedVersion: null }),
        );
      }
      return res;
    },

    renameArtifact: async (req, nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        artifactId: req.artifactId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return null;
      const summary = await api.renameArtifact(req);
      if (summary) {
        commitNodeBucket(targetNodeId, (bucket, prev) => {
          const merged = mergeArtifactSummary(bucket.artifactsById[summary.artifactId], summary);
          return {
            artifacts: shouldIncludeInActiveList(merged, prev.filters, bucket.artifacts)
              ? upsertSummaryInList(bucket.artifacts, merged)
              : removeSummaryFromList(bucket.artifacts, summary.artifactId),
            artifactsById: { ...bucket.artifactsById, [summary.artifactId]: merged },
          };
        });
      }
      return summary;
    },

    deleteArtifact: async (req, nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        artifactId: req.artifactId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return null;
      const summary = await api.deleteArtifact(req);
      if (summary) {
        commitNodeBucket(targetNodeId, (bucket, prev) => {
          const merged = mergeArtifactSummary(bucket.artifactsById[summary.artifactId], summary);
          return {
            artifacts: shouldIncludeInActiveList(merged, prev.filters, bucket.artifacts)
              ? upsertSummaryInList(bucket.artifacts, merged)
              : removeSummaryFromList(bucket.artifacts, summary.artifactId),
            artifactsById: { ...bucket.artifactsById, [summary.artifactId]: merged },
            sessionArtifactIdsBySessionId: syncItemIntoSessionIdsMap(
              bucket.sessionArtifactIdsBySessionId,
              merged,
            ),
          };
        });
      }
      return summary;
    },

    restoreDeletedArtifact: async (req, nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        artifactId: req.artifactId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return null;
      const summary = await api.restoreDeletedArtifact(req);
      if (summary) {
        commitNodeBucket(targetNodeId, (bucket, prev) => {
          const merged = mergeArtifactSummary(bucket.artifactsById[summary.artifactId], summary);
          return {
            artifacts: shouldIncludeInActiveList(merged, prev.filters, bucket.artifacts)
              ? upsertSummaryInList(bucket.artifacts, merged)
              : removeSummaryFromList(bucket.artifacts, summary.artifactId),
            artifactsById: { ...bucket.artifactsById, [summary.artifactId]: merged },
            sessionArtifactIdsBySessionId: syncItemIntoSessionIdsMap(
              bucket.sessionArtifactIdsBySessionId,
              merged,
            ),
          };
        });
      }
      return summary;
    },

    eraseArtifact: async (req, nodeId) => {
      const cleanId = req.artifactId.trim();
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        artifactId: cleanId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return null;
      const res = await api.eraseArtifact(req);
      if (res.erased) {
        clearWritingExpiryTimer(targetNodeId, cleanId);
        commitNodeBucket(
          targetNodeId,
          (bucket) => {
            const nextById = { ...bucket.artifactsById };
            delete nextById[cleanId];
            const nextVersions = { ...bucket.versionsByArtifactId };
            delete nextVersions[cleanId];
            const nextHolds = { ...bucket.holdsByArtifactId };
            delete nextHolds[cleanId];
            const nextWriting = { ...bucket.writingByArtifactId };
            delete nextWriting[cleanId];
            const nextComments = { ...bucket.commentsByTargetKey };
            delete nextComments[commentTargetKey('ARTIFACT', cleanId)];
            const nextSessionMap: Record<string, readonly string[]> = {};
            for (const [sid, ids] of Object.entries(bucket.sessionArtifactIdsBySessionId)) {
              nextSessionMap[sid] = ids.filter((id) => id !== cleanId);
            }
            return {
              artifacts: removeSummaryFromList(bucket.artifacts, cleanId),
              artifactsById: nextById,
              sessionArtifactIdsBySessionId: nextSessionMap,
              erasedArtifactIds: { ...bucket.erasedArtifactIds, [cleanId]: true },
              versionsByArtifactId: nextVersions,
              holdsByArtifactId: nextHolds,
              writingByArtifactId: nextWriting,
              commentsByTargetKey: nextComments,
            };
          },
          (prev) =>
            prev.selectedArtifactId === cleanId
              ? { selectedArtifactId: null, selectedArtifactNodeId: null, selectedVersion: null }
              : {},
        );
      }
      return res;
    },

    purgeExpiredArtifacts: async (req, nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), { explicitNodeId: nodeId });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return null;
      const res = await api.purgeExpiredArtifacts(req);
      if (res.purgedArtifacts > 0) {
        void get().loadArtifacts(undefined, { nodeId: targetNodeId });
      }
      return res;
    },

    markArtifactSeen: async (artifactId, version, nodeId) => {
      const cleanId = artifactId.trim();
      const targetVer = Math.max(0, Math.floor(version));
      const current = get().artifactsById[cleanId];
      const prevSeen = current?.seenVersion ?? 0;
      if (!cleanId || targetVer <= prevSeen) {
        return prevSeen;
      }

      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        artifactId: cleanId,
      });

      const applySeen = (seenVer: number) => {
        commitNodeBucket(targetNodeId, (bucket, prev) => {
          const cur = bucket.artifactsById[cleanId];
          if (!cur) return {};
          const monotonic = Math.max(cur.seenVersion, seenVer);
          if (monotonic === cur.seenVersion) return {};
          const updated: ArtifactSummaryDto = { ...cur, seenVersion: monotonic };
          return {
            artifacts: shouldIncludeInActiveList(updated, prev.filters, bucket.artifacts)
              ? upsertSummaryInList(bucket.artifacts, updated)
              : removeSummaryFromList(bucket.artifacts, cleanId),
            artifactsById: { ...bucket.artifactsById, [cleanId]: updated },
          };
        });
      };

      applySeen(targetVer);
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return targetVer;

      try {
        const res = await api.markArtifactSeen({ artifactId: cleanId, version: targetVer });
        const effective = Math.max(targetVer, res.seenVersion);
        applySeen(effective);
        return effective;
      } catch {
        return Math.max(prevSeen, targetVer);
      }
    },

    loadTypes: async (workspaceRoot, nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), { explicitNodeId: nodeId });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return [];
      try {
        const res = await api.listArtifactTypes({ workspaceRoot });
        const types = [...res.types];
        commitNodeBucket(targetNodeId, () => ({
          typesCatalog: types,
          typesLoaded: true,
          unimplemented: false,
        }));
        return types;
      } catch (err) {
        if (isUnimplementedArtifactError(err)) {
          commitNodeBucket(targetNodeId, () => ({ unimplemented: true, typesLoaded: true }));
        }
        return get().byNode[targetNodeId]?.typesCatalog ?? get().typesCatalog;
      }
    },

    loadCommentThreads: async (req, nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        artifactId: req.targetKind === 'ARTIFACT' ? req.targetId : undefined,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return [];
      const res = await api.listCommentThreads(req);
      const threads = [...res.threads];
      if (req.targetKind && req.targetId) {
        const key = commentTargetKey(req.targetKind, req.targetId);
        commitNodeBucket(targetNodeId, (bucket) => ({
          commentsByTargetKey: { ...bucket.commentsByTargetKey, [key]: threads },
        }));
      }
      return threads;
    },

    loadUnsentCommentsForSession: async (sessionId, nodeId) => {
      const sid = sessionId.trim();
      const targetNodeId = resolveTargetNodeId(get(), { explicitNodeId: nodeId });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return [];
      try {
        const res = await api.listCommentThreads({
          creatorSessionId: sid,
          onlyUnsent: true,
          includeResolved: false,
        });
        const scoped = res.threads.filter((t) => threadHasUnsentForSession(t, sid));
        commitNodeBucket(targetNodeId, (bucket) => ({
          unsentCommentsBySession: { ...bucket.unsentCommentsBySession, [sid]: scoped },
        }));
        return scoped;
      } catch {
        return get().unsentCommentsBySession[sid] ?? [];
      }
    },

    createCommentThread: async (req, nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        artifactId: req.targetKind === 'ARTIFACT' ? req.targetId : undefined,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return null;
      const thread = await api.createCommentThread(req);
      if (thread) {
        const key = commentTargetKey(thread.targetKind, thread.targetId);
        const sid = resolveUnsentOwnerSessionId(thread, req.creatorSessionId ?? '');
        commitNodeBucket(targetNodeId, (bucket) => ({
          commentsByTargetKey: {
            ...bucket.commentsByTargetKey,
            [key]: upsertThreadInList(bucket.commentsByTargetKey[key], thread),
          },
          ...(hasUnsentUserEntries(thread) && sid
            ? {
                unsentCommentsBySession: {
                  ...bucket.unsentCommentsBySession,
                  [sid]: upsertThreadInList(bucket.unsentCommentsBySession[sid], thread),
                },
              }
            : {}),
        }));
      }
      return thread;
    },

    replyCommentThread: async (req, nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        threadId: req.threadId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return null;
      const res = await api.replyCommentThread(req);
      if (res.thread) {
        const thread = res.thread;
        const key = commentTargetKey(thread.targetKind, thread.targetId);
        const sid = resolveUnsentOwnerSessionId(thread, req.authorSessionId ?? '');
        commitNodeBucket(targetNodeId, (bucket) => {
          const nextUnsent = { ...bucket.unsentCommentsBySession };
          if (hasUnsentUserEntries(thread) && sid) {
            nextUnsent[sid] = upsertThreadInList(nextUnsent[sid], thread);
          } else {
            for (const sessionKey of Object.keys(nextUnsent)) {
              nextUnsent[sessionKey] = (nextUnsent[sessionKey] ?? []).filter(
                (item) => item.threadId !== thread.threadId,
              );
            }
          }
          return {
            commentsByTargetKey: {
              ...bucket.commentsByTargetKey,
              [key]: upsertThreadInList(bucket.commentsByTargetKey[key], thread),
            },
            unsentCommentsBySession: nextUnsent,
          };
        });
      }
      return res;
    },

    setCommentThreadResolved: async (req, nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        threadId: req.threadId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return null;
      const thread = await api.setCommentThreadResolved(req);
      if (thread) {
        const key = commentTargetKey(thread.targetKind, thread.targetId);
        const sid = resolveUnsentOwnerSessionId(thread);
        commitNodeBucket(targetNodeId, (bucket) => {
          const nextUnsent = { ...bucket.unsentCommentsBySession };
          if (hasUnsentUserEntries(thread) && sid) {
            nextUnsent[sid] = upsertThreadInList(nextUnsent[sid], thread);
          } else {
            for (const sessionKey of Object.keys(nextUnsent)) {
              nextUnsent[sessionKey] = (nextUnsent[sessionKey] ?? []).filter(
                (item) => item.threadId !== thread.threadId,
              );
            }
          }
          return {
            commentsByTargetKey: {
              ...bucket.commentsByTargetKey,
              [key]: upsertThreadInList(bucket.commentsByTargetKey[key], thread),
            },
            unsentCommentsBySession: nextUnsent,
          };
        });
      }
      return thread;
    },

    deleteCommentThread: async (req, nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        threadId: req.threadId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return false;
      const res = await api.deleteCommentThread(req);
      if (res.deleted) {
        const tid = req.threadId.trim();
        commitNodeBucket(targetNodeId, (bucket) => {
          const nextByTarget: Record<string, CommentThreadDto[]> = {};
          for (const [k, list] of Object.entries(bucket.commentsByTargetKey)) {
            nextByTarget[k] = list.filter((t) => t.threadId !== tid);
          }
          const nextUnsent: Record<string, CommentThreadDto[]> = {};
          for (const [sid, list] of Object.entries(bucket.unsentCommentsBySession)) {
            nextUnsent[sid] = list.filter((t) => t.threadId !== tid);
          }
          return {
            commentsByTargetKey: nextByTarget,
            unsentCommentsBySession: nextUnsent,
          };
        });
      }
      return res.deleted;
    },

    deleteUnsentComment: async (req, nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        commentId: req.commentId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return false;
      const res = await api.deleteUnsentComment(req);
      if (res.deleted) {
        const cid = req.commentId.trim();
        commitNodeBucket(targetNodeId, (bucket) => {
          const filterThreadList = (list: readonly CommentThreadDto[]): CommentThreadDto[] =>
            list
              .map((t) => ({
                ...t,
                entries: t.entries.filter((e) => e.commentId !== cid),
              }))
              .filter((t) => !(res.threadDeleted && t.entries.length === 0));

          const nextByTarget: Record<string, CommentThreadDto[]> = {};
          for (const [k, list] of Object.entries(bucket.commentsByTargetKey)) {
            nextByTarget[k] = filterThreadList(list);
          }
          const nextUnsent: Record<string, CommentThreadDto[]> = {};
          for (const [sid, list] of Object.entries(bucket.unsentCommentsBySession)) {
            nextUnsent[sid] = filterThreadList(list).filter((t) => hasUnsentUserEntries(t));
          }
          return {
            commentsByTargetKey: nextByTarget,
            unsentCommentsBySession: nextUnsent,
          };
        });
      }
      return res.deleted;
    },

    markCommentsSent: async (req, nodeId) => {
      const firstThreadId = req.threadIds[0];
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId,
        threadId: firstThreadId,
      });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return null;
      const res = await api.markCommentsSent(req);
      const sentIdSet = new Set(req.threadIds.map((id) => id.trim()));
      const sentAt = res.sentUnixMs || Date.now();
      const sid = req.sessionId.trim();

      commitNodeBucket(targetNodeId, (bucket) => {
        const markThread = (t: CommentThreadDto): CommentThreadDto =>
          sentIdSet.has(t.threadId)
            ? {
                ...t,
                sentSessionId: sid,
                sentUnixMs: sentAt,
                entries: t.entries.map((e) =>
                  e.sentUnixMs > 0 ? e : { ...e, sentUnixMs: sentAt },
                ),
              }
            : t;

        const nextByTarget: Record<string, CommentThreadDto[]> = {};
        for (const [k, list] of Object.entries(bucket.commentsByTargetKey)) {
          nextByTarget[k] = list.map(markThread);
        }
        const nextUnsent: Record<string, CommentThreadDto[]> = {};
        for (const [sessionKey, list] of Object.entries(bucket.unsentCommentsBySession)) {
          nextUnsent[sessionKey] = list.filter((t) => !sentIdSet.has(t.threadId));
        }
        return {
          commentsByTargetKey: nextByTarget,
          unsentCommentsBySession: nextUnsent,
        };
      });

      return res;
    },

    startWatch: async (req, nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), { explicitNodeId: nodeId });
      const api = getScopedArtifactApi(targetNodeId);
      if (!api || !canUseArtifactService(targetNodeId)) return false;
      try {
        const res = await api.watchArtifactEvents(req);
        commitNodeBucket(targetNodeId, () => ({
          watching: Boolean(res?.watching),
          unimplemented: false,
        }));
        return Boolean(res?.watching);
      } catch (err) {
        if (isUnimplementedArtifactError(err)) {
          commitNodeBucket(targetNodeId, () => ({ watching: false, unimplemented: true }));
        }
        return false;
      }
    },

    stopWatch: async (nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), { explicitNodeId: nodeId });
      const api = getScopedArtifactApi(targetNodeId);
      commitNodeBucket(targetNodeId, () => ({ watching: false }));
      await api?.unwatchArtifactEvents?.().catch(() => {});
    },

    applyArtifactEvent: (frame) => {
      if (frame.event === 'versionChanged' && frame.versionChanged) {
        const { artifact, action } = frame.versionChanged;
        if (!artifact) return;
        const aid = artifact.artifactId;
        const targetNodeId = resolveTargetNodeId(get(), {
          explicitNodeId: frame.nodeId,
          artifactId: aid,
        });

        if (action === 'erased') {
          clearWritingExpiryTimer(targetNodeId, aid);
          commitNodeBucket(
            targetNodeId,
            (bucket) => {
              const nextById = { ...bucket.artifactsById };
              delete nextById[aid];
              const nextHolds = { ...bucket.holdsByArtifactId };
              delete nextHolds[aid];
              const nextWriting = { ...bucket.writingByArtifactId };
              delete nextWriting[aid];
              const nextComments = { ...bucket.commentsByTargetKey };
              delete nextComments[commentTargetKey('ARTIFACT', aid)];
              const nextSessionMap: Record<string, readonly string[]> = {};
              for (const [sid, ids] of Object.entries(bucket.sessionArtifactIdsBySessionId)) {
                nextSessionMap[sid] = ids.filter((id) => id !== aid);
              }
              return {
                artifacts: removeSummaryFromList(bucket.artifacts, aid),
                artifactsById: nextById,
                sessionArtifactIdsBySessionId: nextSessionMap,
                erasedArtifactIds: { ...bucket.erasedArtifactIds, [aid]: true },
                holdsByArtifactId: nextHolds,
                writingByArtifactId: nextWriting,
                commentsByTargetKey: nextComments,
              };
            },
            (prev) =>
              prev.selectedArtifactId === aid
                ? { selectedArtifactId: null, selectedArtifactNodeId: null, selectedVersion: null }
                : {},
          );
          return;
        }

        commitNodeBucket(targetNodeId, (bucket, prev) => {
          const merged = mergeArtifactSummary(bucket.artifactsById[aid], artifact);
          const nextById = { ...bucket.artifactsById, [aid]: merged };
          const nextHolds = { ...bucket.holdsByArtifactId };
          if (merged.activeHold) {
            nextHolds[aid] = merged.activeHold;
          } else {
            delete nextHolds[aid];
          }
          const nextList = shouldIncludeInActiveList(merged, prev.filters, bucket.artifacts)
            ? upsertSummaryInList(bucket.artifacts, merged)
            : removeSummaryFromList(bucket.artifacts, aid);
          return {
            artifacts: nextList,
            artifactsById: nextById,
            sessionArtifactIdsBySessionId: syncItemIntoSessionIdsMap(
              bucket.sessionArtifactIdsBySessionId,
              merged,
            ),
            holdsByArtifactId: nextHolds,
          };
        });

        if (action !== 'seen') {
          if (get().selectedArtifactId === aid) {
            void get().refreshArtifact(aid, get().filters.scope === 'trash', targetNodeId);
          }
          if (aid in get().versionsByArtifactId) {
            void get().loadArtifactVersions(aid, targetNodeId);
          }
        }
        return;
      }

      if (frame.event === 'writing' && frame.writing) {
        const writing = frame.writing;
        const aid = writing.artifactId;
        if (!aid) return;
        const targetNodeId = resolveTargetNodeId(get(), {
          explicitNodeId: frame.nodeId,
          artifactId: aid,
        });
        clearWritingExpiryTimer(targetNodeId, aid);
        if (!writing.live) {
          commitNodeBucket(targetNodeId, (bucket) => {
            if (!(aid in bucket.writingByArtifactId)) return {};
            const next = { ...bucket.writingByArtifactId };
            delete next[aid];
            return { writingByArtifactId: next };
          });
          return;
        }
        commitNodeBucket(targetNodeId, (bucket) => ({
          writingByArtifactId: { ...bucket.writingByArtifactId, [aid]: writing },
        }));
        const timerKey = writingTimerKey(targetNodeId, aid);
        const timer = setTimeout(() => {
          writingExpiryTimers.delete(timerKey);
          commitNodeBucket(targetNodeId, (bucket) => {
            if (!(aid in bucket.writingByArtifactId)) return {};
            const next = { ...bucket.writingByArtifactId };
            delete next[aid];
            return { writingByArtifactId: next };
          });
        }, WRITING_IDLE_TTL_MS);
        writingExpiryTimers.set(timerKey, timer);
        return;
      }

      if (frame.event === 'holdChanged' && frame.holdChanged) {
        const { artifactId, held, hold } = frame.holdChanged;
        if (!artifactId) return;
        const targetNodeId = resolveTargetNodeId(get(), {
          explicitNodeId: frame.nodeId,
          artifactId,
        });
        commitNodeBucket(targetNodeId, (bucket, prev) => {
          const nextHolds = { ...bucket.holdsByArtifactId };
          if (held && hold) {
            nextHolds[artifactId] = hold;
          } else {
            delete nextHolds[artifactId];
          }
          const existing = bucket.artifactsById[artifactId];
          if (!existing) {
            return { holdsByArtifactId: nextHolds };
          }
          const updated: ArtifactSummaryDto = {
            ...existing,
            activeHold: held ? hold : null,
          };
          return {
            holdsByArtifactId: nextHolds,
            artifactsById: { ...bucket.artifactsById, [artifactId]: updated },
            artifacts: shouldIncludeInActiveList(updated, prev.filters, bucket.artifacts)
              ? upsertSummaryInList(bucket.artifacts, updated)
              : removeSummaryFromList(bucket.artifacts, artifactId),
          };
        });
        return;
      }

      if (frame.event === 'commentChanged' && frame.commentChanged) {
        const { targetKind, targetId, action, thread, deletedThreadId } = frame.commentChanged;
        const targetNodeId = resolveTargetNodeId(get(), {
          explicitNodeId: frame.nodeId,
          artifactId: targetKind === 'ARTIFACT' ? targetId : undefined,
          threadId: deletedThreadId || thread?.threadId,
        });
        const key = commentTargetKey(targetKind, targetId);
        commitNodeBucket(targetNodeId, (bucket) => {
          let nextTargetList = bucket.commentsByTargetKey[key] ?? [];
          const nextUnsent = { ...bucket.unsentCommentsBySession };

          if (action === 'deleted' && deletedThreadId) {
            nextTargetList = nextTargetList.filter((t) => t.threadId !== deletedThreadId);
            for (const sid of Object.keys(nextUnsent)) {
              nextUnsent[sid] = nextUnsent[sid]!.filter((t) => t.threadId !== deletedThreadId);
            }
          } else if (thread) {
            nextTargetList = upsertThreadInList(nextTargetList, thread);
            const sid = resolveUnsentOwnerSessionId(thread);
            if (hasUnsentUserEntries(thread) && sid) {
              nextUnsent[sid] = upsertThreadInList(nextUnsent[sid], thread);
            } else {
              for (const sessionKey of Object.keys(nextUnsent)) {
                nextUnsent[sessionKey] = (nextUnsent[sessionKey] ?? []).filter(
                  (t) => t.threadId !== thread.threadId,
                );
              }
            }
          }

          return {
            commentsByTargetKey: {
              ...bucket.commentsByTargetKey,
              [key]: nextTargetList,
            },
            unsentCommentsBySession: nextUnsent,
          };
        });
      }
    },

    handleArtifactChangedNotice: (notice, nodeId) => {
      const aid = (notice.artifactId ?? '').trim();
      if (!aid) return;
      const action = (notice.action ?? '').trim();
      const targetNodeId = resolveTargetNodeId(get(), {
        explicitNodeId: nodeId ?? notice.nodeId,
        artifactId: aid,
      });

      if (action === 'erased') {
        clearWritingExpiryTimer(targetNodeId, aid);
        commitNodeBucket(
          targetNodeId,
          (bucket) => {
            const nextById = { ...bucket.artifactsById };
            delete nextById[aid];
            const nextSessionMap: Record<string, readonly string[]> = {};
            for (const [sid, ids] of Object.entries(bucket.sessionArtifactIdsBySessionId)) {
              nextSessionMap[sid] = ids.filter((id) => id !== aid);
            }
            return {
              artifacts: removeSummaryFromList(bucket.artifacts, aid),
              artifactsById: nextById,
              sessionArtifactIdsBySessionId: nextSessionMap,
              erasedArtifactIds: { ...bucket.erasedArtifactIds, [aid]: true },
            };
          },
          (prev) =>
            prev.selectedArtifactId === aid
              ? { selectedArtifactId: null, selectedArtifactNodeId: null, selectedVersion: null }
              : {},
        );
        return;
      }

      const headVer = normalizeProtoUint64(notice.headVersion, 0);
      const seenVer = normalizeProtoUint64(notice.seenVersion, 0);
      const existing = get().artifactsById[aid];
      if (existing) {
        const updated: ArtifactSummaryDto = {
          ...existing,
          title: notice.title?.trim() || existing.title,
          typeName: notice.typeName?.trim() || existing.typeName,
          headVersion: Math.max(existing.headVersion, headVer),
          seenVersion: Math.max(existing.seenVersion, seenVer),
        };
        commitNodeBucket(targetNodeId, (bucket, prev) => ({
          artifacts: shouldIncludeInActiveList(updated, prev.filters, bucket.artifacts)
            ? upsertSummaryInList(bucket.artifacts, updated)
            : removeSummaryFromList(bucket.artifacts, aid),
          artifactsById: { ...bucket.artifactsById, [aid]: updated },
        }));
      }

      if (action !== 'seen') {
        void get().refreshArtifact(
          aid,
          action === 'deleted' || get().filters.scope === 'trash',
          targetNodeId,
        );
        if (aid in get().versionsByArtifactId) {
          void get().loadArtifactVersions(aid, targetNodeId);
        }
      }
    },

    recordNetworkBlocked: (report) => {
      if (!report?.originHash) return;
      set((prev) => ({
        blockedRequestsByOrigin: {
          ...prev.blockedRequestsByOrigin,
          [report.originHash]: report,
        },
      }));
    },

    clearLocalCache: async (nodeId) => {
      const targetNodeId = resolveTargetNodeId(get(), { explicitNodeId: nodeId });
      const api = getScopedArtifactApi(targetNodeId);
      set({ blobCacheBySha: {} });
      if (!api) return null;
      try {
        return await api.clearCache();
      } catch {
        return null;
      }
    },

    resetNode: (nodeId) => {
      const cleanId = nodeId.trim();
      if (!cleanId) return;
      clearWritingExpiryTimersForNode(cleanId);
      clearLoadArtifactsGenForNode(cleanId);
      set((prev) => {
        const hadBucket = cleanId in prev.byNode;
        const selectedOwnedByDropped =
          Boolean(prev.selectedArtifactId) &&
          (prev.selectedArtifactNodeId === cleanId ||
            prev.nodeIdByArtifactId[prev.selectedArtifactId!] === cleanId);

        if (!hadBucket && !selectedOwnedByDropped) {
          return prev;
        }
        const nextByNode = { ...prev.byNode };
        delete nextByNode[cleanId];
        const projected = projectMergedFromBuckets(nextByNode, resolveDefaultNodeId());
        return {
          byNode: nextByNode,
          ...projected,
          ...(selectedOwnedByDropped
            ? {
                selectedArtifactId: null,
                selectedArtifactNodeId: null,
                selectedVersion: null,
              }
            : {}),
        };
      });
    },

    reset: () => {
      clearAllWritingExpiryTimers();
      loadArtifactsGenByScope.clear();
      set({
        byNode: {},
        nodeIdByArtifactId: {},
        selectedArtifactNodeId: null,
        artifacts: [],
        artifactsById: {},
        sessionArtifactIdsBySessionId: {},
        erasedArtifactIds: {},
        nextCursor: '',
        loadingList: false,
        filters: { ...DEFAULT_FILTERS },
        selectedArtifactId: null,
        selectedVersion: null,
        versionsByArtifactId: {},
        versionDetailByKey: {},
        diffByKey: {},
        blobCacheBySha: {},
        offlineCachedOnlyIds: {},
        writingByArtifactId: {},
        holdsByArtifactId: {},
        typesCatalog: [],
        typesLoaded: false,
        commentsByTargetKey: {},
        unsentCommentsBySession: {},
        blockedRequestsByOrigin: {},
        watching: false,
        unimplemented: false,
        lastError: null,
      });
    },
  };
});
