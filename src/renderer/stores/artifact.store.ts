/**
 * `[Renderer]` 产物（Artifact）版本库、本地缓存降级态、实时落笔/占用锁与统一评论状态库（`design/0071`）。
 *
 * @remarks
 * 本 Store 经由 `@/platform/runtime` 的 {@link getVerdorClient}`().artifact` 统一调度 Electron IPC 与
 * 纯 Web Connect-Web 桥接，维护：
 * - 产物列表、分页游标、筛选条件与当前选中产物/查看版本；
 * - 版本历史清单、版本详情、宿主同源真实 Diff 与内容块内存 LRU 缓存；
 * - 属主节点离线时的本地缓存降级标记（`offlineCachedOnlyIds`）；
 * - 流式落笔状态（`writingByArtifactId`）与回合级局部占用锁（`holdsByArtifactId`）；
 * - 单调不倒退的已读版本推进（`seenVersion = max(seenVersion, v)`）；
 * - 统一评论线程缓存与按 `sessionId` 隔离的待发送评论投影；
 * - 响应 `WatchArtifactEvents` 与 `NoticeFrame.artifactChanged` 的局部增量刷新。
 */

import { create } from 'zustand';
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
  type WatchArtifactEventsInputDto,
} from '@shared/types/artifact';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from './connection.store';

// ==============================
// 导出常量与缓存键构造纯函数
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

/** `NoticeFrame.artifactChanged` 的轻量宽松入参形态（兼容字符串化 `uint64`）。 */
export interface ArtifactChangedNoticeLike {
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
 *
 * @remarks
 * 集中守卫软删除状态、`typeName`、`query`、`scope === 'project'` 与 `scope === 'session'`，
 * 杜绝 `refreshArtifact` 或实时事件将已删产物、跨项目或跨会话产物重新插回活跃列表。
 */
export function shouldIncludeInActiveList(
  item: ArtifactSummaryDto,
  filters: ArtifactListFilters,
  prevList: readonly ArtifactSummaryDto[],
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
    if (cleanSession) {
      const alreadyInPrevList = prevList.some((entry) => entry.artifactId === item.artifactId);
      const matchesSession =
        item.creatorSessionId === cleanSession || item.latestSessionId === cleanSession;
      if (!alreadyInPrevList && !matchesSession) {
        return false;
      }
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

function clearWritingExpiryTimer(artifactId: string): void {
  const timer = writingExpiryTimers.get(artifactId);
  if (timer !== undefined) {
    clearTimeout(timer);
    writingExpiryTimers.delete(artifactId);
  }
}

function clearAllWritingExpiryTimers(): void {
  for (const timer of writingExpiryTimers.values()) {
    clearTimeout(timer);
  }
  writingExpiryTimers.clear();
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
  return (
    /UNAVAILABLE|DEADLINE_EXCEEDED|ECONNREFUSED|Failed to fetch|NetworkError|disconnected|尚未连接/i.test(
      msg,
    )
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

function canUseArtifactService(): boolean {
  const conn = useConnectionStore.getState().connection;
  if (conn.status !== 'connected') return false;
  if (!hasArtifactsV1Capability(conn.handshake?.capabilities)) return false;
  return Boolean(getVerdorClient().artifact);
}

// ==============================
// 导出 Store 状态与动作契约
// ==============================

export interface ArtifactStoreState {
  /** 当前筛选视图下的产物摘要有序列表。 */
  artifacts: ArtifactSummaryDto[];
  /** 按 `artifactId` 索引的全量产物摘要字典。 */
  artifactsById: Record<string, ArtifactSummaryDto>;
  /** 按 `sessionId` 缓存的会话关联产物 ID 列表（供实况看板隔离读取，不污染产物工作台筛选与分页）。 */
  sessionArtifactIdsBySessionId: Record<string, readonly string[]>;
  /** 已被永久擦除的产物 ID 字典（防止历史时间线工具记录在实况看板中复活已删产物）。 */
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
  /** 渲染层有界内容块缓存（键为小写 SHA-256，上限 64 条）。 */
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

  setFilters: (patch: Partial<ArtifactListFilters>) => void;
  selectArtifact: (artifactId: string | null, version?: number | null) => void;
  loadArtifacts: (
    override?: ListArtifactsInputDto,
    options?: { readonly append?: boolean },
  ) => Promise<ArtifactSummaryDto[]>;
  /** 按会话 ID 拉取该会话关联的正式产物摘要并写入 `artifactsById` 与会话索引，不覆写产物工作台主列表。 */
  loadSessionArtifacts: (sessionId: string) => Promise<ArtifactSummaryDto[]>;
  refreshArtifact: (
    artifactId: string,
    includeDeleted?: boolean,
  ) => Promise<GetArtifactResultDto | null>;
  loadArtifactVersions: (artifactId: string) => Promise<ArtifactVersionSummaryDto[]>;
  loadArtifactVersion: (
    artifactId: string,
    version: number,
  ) => Promise<GetArtifactVersionResultDto | null>;
  loadArtifactDiff: (
    artifactId: string,
    fromVersion: number,
    toVersion: number,
  ) => Promise<GetArtifactDiffResultDto | null>;
  pullBlob: (
    blobSha256: string,
    options?: { readonly artifactId?: string; readonly bypassCache?: boolean },
  ) => Promise<{ readonly bytes: Uint8Array; readonly fromCache: boolean } | null>;

  createArtifact: (req: CreateArtifactInputDto) => Promise<CreateArtifactResultDto | null>;
  updateArtifact: (req: UpdateArtifactInputDto) => Promise<UpdateArtifactResultDto | null>;
  restoreArtifactVersion: (
    req: RestoreArtifactVersionInputDto,
  ) => Promise<RestoreArtifactVersionResultDto | null>;
  renameArtifact: (req: RenameArtifactInputDto) => Promise<ArtifactSummaryDto | null>;
  deleteArtifact: (req: DeleteArtifactInputDto) => Promise<ArtifactSummaryDto | null>;
  restoreDeletedArtifact: (
    req: RestoreDeletedArtifactInputDto,
  ) => Promise<ArtifactSummaryDto | null>;
  eraseArtifact: (req: EraseArtifactInputDto) => Promise<EraseArtifactResultDto | null>;
  purgeExpiredArtifacts: (
    req?: PurgeExpiredArtifactsInputDto,
  ) => Promise<PurgeExpiredArtifactsResultDto | null>;
  markArtifactSeen: (artifactId: string, version: number) => Promise<number>;

  loadTypes: (workspaceRoot?: string) => Promise<ArtifactTypeDescriptorDto[]>;
  loadCommentThreads: (req: ListCommentThreadsInputDto) => Promise<CommentThreadDto[]>;
  loadUnsentCommentsForSession: (sessionId: string) => Promise<CommentThreadDto[]>;
  createCommentThread: (req: CreateCommentThreadInputDto) => Promise<CommentThreadDto | null>;
  replyCommentThread: (
    req: ReplyCommentThreadInputDto,
  ) => Promise<ReplyCommentThreadResultDto | null>;
  setCommentThreadResolved: (
    req: SetCommentThreadResolvedInputDto,
  ) => Promise<CommentThreadDto | null>;
  deleteCommentThread: (req: DeleteCommentThreadInputDto) => Promise<boolean>;
  deleteUnsentComment: (req: DeleteUnsentCommentInputDto) => Promise<boolean>;
  markCommentsSent: (req: MarkCommentsSentInputDto) => Promise<MarkCommentsSentResultDto | null>;

  startWatch: (req?: WatchArtifactEventsInputDto) => Promise<boolean>;
  stopWatch: () => Promise<void>;
  applyArtifactEvent: (frame: ArtifactEventFrameDto) => void;
  handleArtifactChangedNotice: (notice: ArtifactChangedNoticeLike) => void;
  recordNetworkBlocked: (report: ArtifactBlockedRequestReport) => void;
  clearLocalCache: () => Promise<ClearArtifactCacheResultDto | null>;
  reset: () => void;
}

// ==============================
// 导出 Zustand Store 实例
// ==============================

export const useArtifactStore = create<ArtifactStoreState>((set, get) => ({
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

  setFilters: (patch) => {
    set((prev) => ({
      filters: { ...prev.filters, ...patch },
    }));
  },

  selectArtifact: (artifactId, version = null) => {
    set({
      selectedArtifactId: artifactId ? artifactId.trim() : null,
      selectedVersion: typeof version === 'number' && version > 0 ? Math.floor(version) : null,
    });
  },

  loadArtifacts: async (override, options) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) {
      return [];
    }
    const filters = get().filters;
    const req: ListArtifactsInputDto = override ?? {
      projectId: filters.scope === 'project' ? filters.projectId : '',
      sessionId: filters.scope === 'session' ? filters.sessionId : '',
      typeName: filters.typeName,
      onlyDeleted: filters.scope === 'trash',
      includeDeleted: filters.scope === 'trash',
      query: filters.query,
      cursor: options?.append ? get().nextCursor : '',
    };

    set({ loadingList: true, lastError: null });
    try {
      const res = await api.listArtifacts(req);
      set((prev) => {
        const nextById = { ...prev.artifactsById };
        const nextHolds = { ...prev.holdsByArtifactId };
        const mergedIncoming = res.artifacts.map((raw) => {
          const merged = mergeArtifactSummary(prev.artifactsById[raw.artifactId], raw);
          nextById[merged.artifactId] = merged;
          if (merged.activeHold) {
            nextHolds[merged.artifactId] = merged.activeHold;
          } else {
            delete nextHolds[merged.artifactId];
          }
          return merged;
        });

        const nextList = options?.append
          ? [
              ...prev.artifacts,
              ...mergedIncoming.filter(
                (item) => !prev.artifacts.some((p) => p.artifactId === item.artifactId),
              ),
            ]
          : mergedIncoming;

        return {
          artifacts: nextList,
          artifactsById: nextById,
          holdsByArtifactId: nextHolds,
          nextCursor: res.nextCursor,
          loadingList: false,
          unimplemented: false,
        };
      });
      return get().artifacts;
    } catch (err) {
      if (isUnimplementedArtifactError(err)) {
        set({ loadingList: false, unimplemented: true });
        return [];
      }
      set({
        loadingList: false,
        lastError: err instanceof Error ? err.message : String(err),
      });
      return get().artifacts;
    }
  },

  loadSessionArtifacts: async (sessionId) => {
    const cleanSessionId = sessionId.trim();
    const api = getVerdorClient().artifact;
    if (!cleanSessionId || !api || !canUseArtifactService()) {
      return [];
    }
    try {
      // 同时拉取已软删记录以写入 artifactsById（deletedUnixMs > 0），
      // 供实况看板 deletedArtifactIds 屏蔽时间线历史创建记录复活已删产物；活跃 ID 列表仍仅保留未删项。
      const res = await api.listArtifacts({
        sessionId: cleanSessionId,
        onlyDeleted: false,
        includeDeleted: true,
      });
      const mergedItems: ArtifactSummaryDto[] = [];
      set((prev) => {
        const nextById = { ...prev.artifactsById };
        const nextHolds = { ...prev.holdsByArtifactId };
        const nextErased = { ...prev.erasedArtifactIds };
        const nextSessionIds: string[] = [];
        for (const raw of res.artifacts) {
          const merged = mergeArtifactSummary(prev.artifactsById[raw.artifactId], raw);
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
            ...prev.sessionArtifactIdsBySessionId,
            [cleanSessionId]: nextSessionIds,
          },
          unimplemented: false,
        };
      });
      return mergedItems;
    } catch (err) {
      if (isUnimplementedArtifactError(err)) {
        set({ unimplemented: true });
      }
      return [];
    }
  },

  refreshArtifact: async (artifactId, includeDeleted = false) => {
    const cleanId = artifactId.trim();
    const api = getVerdorClient().artifact;
    if (!cleanId || !api || !canUseArtifactService()) return null;

    try {
      const res = await api.getArtifact({ artifactId: cleanId, includeDeleted });
      if (res.artifact) {
        const incoming = res.artifact;
        set((prev) => {
          const merged = mergeArtifactSummary(prev.artifactsById[cleanId], incoming);
          const nextById = { ...prev.artifactsById, [cleanId]: merged };
          const nextHolds = { ...prev.holdsByArtifactId };
          if (merged.activeHold) {
            nextHolds[cleanId] = merged.activeHold;
          } else {
            delete nextHolds[cleanId];
          }
          const nextOffline = { ...prev.offlineCachedOnlyIds };
          delete nextOffline[cleanId];

          const nextDetails = { ...prev.versionDetailByKey };
          if (res.headVersionMeta) {
            const detailKey = artifactVersionDetailKey(cleanId, res.headVersionMeta.version);
            nextDetails[detailKey] = {
              versionMeta: res.headVersionMeta,
              files: res.headFiles,
            };
          }

          return {
            artifacts: shouldIncludeInActiveList(merged, prev.filters, prev.artifacts)
              ? upsertSummaryInList(prev.artifacts, merged)
              : removeSummaryFromList(prev.artifacts, cleanId),
            artifactsById: nextById,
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
        set({ unimplemented: true });
        return null;
      }
      if (isOfflineOrUnavailableError(err)) {
        // 属主节点离线但本地仍有缓存版本详情时切入柔和离线降级态
        const existing = get().artifactsById[cleanId];
        if (existing) {
          const headKey = artifactVersionDetailKey(cleanId, existing.headVersion);
          if (get().versionDetailByKey[headKey]) {
            set((prev) => ({
              offlineCachedOnlyIds: { ...prev.offlineCachedOnlyIds, [cleanId]: true },
            }));
          }
        }
      }
      set({ lastError: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  loadArtifactVersions: async (artifactId) => {
    const cleanId = artifactId.trim();
    const api = getVerdorClient().artifact;
    if (!cleanId || !api || !canUseArtifactService()) return [];
    try {
      const res = await api.listArtifactVersions({ artifactId: cleanId });
      const versions = [...res.versions];
      set((prev) => ({
        versionsByArtifactId: { ...prev.versionsByArtifactId, [cleanId]: versions },
      }));
      return versions;
    } catch (err) {
      if (isUnimplementedArtifactError(err)) {
        set({ unimplemented: true });
      }
      return get().versionsByArtifactId[cleanId] ?? [];
    }
  },

  loadArtifactVersion: async (artifactId, version) => {
    const cleanId = artifactId.trim();
    const detailKey = artifactVersionDetailKey(cleanId, version);
    const api = getVerdorClient().artifact;
    if (!cleanId || !api || !canUseArtifactService()) {
      return get().versionDetailByKey[detailKey] ?? null;
    }
    try {
      const res = await api.getArtifactVersion({ artifactId: cleanId, version });
      set((prev) => {
        const nextOffline = { ...prev.offlineCachedOnlyIds };
        delete nextOffline[cleanId];
        return {
          versionDetailByKey: { ...prev.versionDetailByKey, [detailKey]: res },
          offlineCachedOnlyIds: nextOffline,
        };
      });
      return res;
    } catch (err) {
      const cached = get().versionDetailByKey[detailKey] ?? null;
      if (cached && isOfflineOrUnavailableError(err)) {
        set((prev) => ({
          offlineCachedOnlyIds: { ...prev.offlineCachedOnlyIds, [cleanId]: true },
        }));
      }
      return cached;
    }
  },

  loadArtifactDiff: async (artifactId, fromVersion, toVersion) => {
    const cleanId = artifactId.trim();
    const key = artifactDiffKey(cleanId, fromVersion, toVersion);
    const existing = get().diffByKey[key];
    if (existing) return existing;

    const api = getVerdorClient().artifact;
    if (!cleanId || !api || !canUseArtifactService()) return null;
    try {
      const res = await api.getArtifactDiff({ artifactId: cleanId, fromVersion, toVersion });
      set((prev) => ({
        diffByKey: { ...prev.diffByKey, [key]: res },
      }));
      return res;
    } catch (err) {
      set({ lastError: err instanceof Error ? err.message : String(err) });
      return null;
    }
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
    const api = getVerdorClient().artifact;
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
        set((prev) => ({
          offlineCachedOnlyIds: {
            ...prev.offlineCachedOnlyIds,
            [options.artifactId!]: true,
          },
        }));
        return { bytes: memFallback, fromCache: true };
      }
      set({ lastError: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  createArtifact: async (req) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return null;
    const res = await api.createArtifact(req);
    if (res.artifact) {
      const summary = res.artifact;
      set((prev) => {
        const merged = mergeArtifactSummary(prev.artifactsById[summary.artifactId], summary);
        const nextDetails = { ...prev.versionDetailByKey };
        if (res.versionMeta) {
          nextDetails[artifactVersionDetailKey(summary.artifactId, res.versionMeta.version)] = {
            versionMeta: res.versionMeta,
            files: res.files,
          };
        }
        return {
          artifacts: shouldIncludeInActiveList(merged, prev.filters, prev.artifacts)
            ? upsertSummaryInList(prev.artifacts, merged)
            : removeSummaryFromList(prev.artifacts, summary.artifactId),
          artifactsById: { ...prev.artifactsById, [summary.artifactId]: merged },
          versionDetailByKey: nextDetails,
          lastError: null,
        };
      });
    }
    return res;
  },

  updateArtifact: async (req) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return null;
    const res = await api.updateArtifact(req);
    if (res.artifact && !res.conflict) {
      const summary = res.artifact;
      set((prev) => {
        const merged = mergeArtifactSummary(prev.artifactsById[summary.artifactId], summary);
        const nextDetails = { ...prev.versionDetailByKey };
        if (res.versionMeta) {
          nextDetails[artifactVersionDetailKey(summary.artifactId, res.versionMeta.version)] = {
            versionMeta: res.versionMeta,
            files: res.files,
          };
        }
        return {
          artifacts: shouldIncludeInActiveList(merged, prev.filters, prev.artifacts)
            ? upsertSummaryInList(prev.artifacts, merged)
            : removeSummaryFromList(prev.artifacts, summary.artifactId),
          artifactsById: { ...prev.artifactsById, [summary.artifactId]: merged },
          versionDetailByKey: nextDetails,
          lastError: null,
        };
      });
    }
    return res;
  },

  restoreArtifactVersion: async (req) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return null;
    const res = await api.restoreArtifactVersion(req);
    if (res.artifact) {
      const summary = res.artifact;
      set((prev) => {
        const merged = mergeArtifactSummary(prev.artifactsById[summary.artifactId], summary);
        const nextDetails = { ...prev.versionDetailByKey };
        if (res.versionMeta) {
          nextDetails[artifactVersionDetailKey(summary.artifactId, res.versionMeta.version)] = {
            versionMeta: res.versionMeta,
            files: res.files,
          };
        }
        return {
          artifacts: shouldIncludeInActiveList(merged, prev.filters, prev.artifacts)
            ? upsertSummaryInList(prev.artifacts, merged)
            : removeSummaryFromList(prev.artifacts, summary.artifactId),
          artifactsById: { ...prev.artifactsById, [summary.artifactId]: merged },
          versionDetailByKey: nextDetails,
          selectedVersion: null,
        };
      });
    }
    return res;
  },

  renameArtifact: async (req) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return null;
    const summary = await api.renameArtifact(req);
    if (summary) {
      set((prev) => {
        const merged = mergeArtifactSummary(prev.artifactsById[summary.artifactId], summary);
        return {
          artifacts: shouldIncludeInActiveList(merged, prev.filters, prev.artifacts)
            ? upsertSummaryInList(prev.artifacts, merged)
            : removeSummaryFromList(prev.artifacts, summary.artifactId),
          artifactsById: { ...prev.artifactsById, [summary.artifactId]: merged },
        };
      });
    }
    return summary;
  },

  deleteArtifact: async (req) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return null;
    const summary = await api.deleteArtifact(req);
    if (summary) {
      set((prev) => {
        const merged = mergeArtifactSummary(prev.artifactsById[summary.artifactId], summary);
        return {
          artifacts: shouldIncludeInActiveList(merged, prev.filters, prev.artifacts)
            ? upsertSummaryInList(prev.artifacts, merged)
            : removeSummaryFromList(prev.artifacts, summary.artifactId),
          artifactsById: { ...prev.artifactsById, [summary.artifactId]: merged },
        };
      });
    }
    return summary;
  },

  restoreDeletedArtifact: async (req) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return null;
    const summary = await api.restoreDeletedArtifact(req);
    if (summary) {
      set((prev) => {
        const merged = mergeArtifactSummary(prev.artifactsById[summary.artifactId], summary);
        return {
          artifacts: shouldIncludeInActiveList(merged, prev.filters, prev.artifacts)
            ? upsertSummaryInList(prev.artifacts, merged)
            : removeSummaryFromList(prev.artifacts, summary.artifactId),
          artifactsById: { ...prev.artifactsById, [summary.artifactId]: merged },
        };
      });
    }
    return summary;
  },

  eraseArtifact: async (req) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return null;
    const res = await api.eraseArtifact(req);
    if (res.erased) {
      const cleanId = req.artifactId.trim();
      clearWritingExpiryTimer(cleanId);
      set((prev) => {
        const nextById = { ...prev.artifactsById };
        delete nextById[cleanId];
        const nextVersions = { ...prev.versionsByArtifactId };
        delete nextVersions[cleanId];
        const nextHolds = { ...prev.holdsByArtifactId };
        delete nextHolds[cleanId];
        const nextWriting = { ...prev.writingByArtifactId };
        delete nextWriting[cleanId];
        const nextComments = { ...prev.commentsByTargetKey };
        delete nextComments[commentTargetKey('ARTIFACT', cleanId)];
        const nextSessionMap: Record<string, readonly string[]> = {};
        for (const [sid, ids] of Object.entries(prev.sessionArtifactIdsBySessionId)) {
          nextSessionMap[sid] = ids.filter((id) => id !== cleanId);
        }
        return {
          artifacts: removeSummaryFromList(prev.artifacts, cleanId),
          artifactsById: nextById,
          sessionArtifactIdsBySessionId: nextSessionMap,
          erasedArtifactIds: { ...prev.erasedArtifactIds, [cleanId]: true },
          versionsByArtifactId: nextVersions,
          holdsByArtifactId: nextHolds,
          writingByArtifactId: nextWriting,
          commentsByTargetKey: nextComments,
          selectedArtifactId:
            prev.selectedArtifactId === cleanId ? null : prev.selectedArtifactId,
          selectedVersion: prev.selectedArtifactId === cleanId ? null : prev.selectedVersion,
        };
      });
    }
    return res;
  },

  purgeExpiredArtifacts: async (req) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return null;
    const res = await api.purgeExpiredArtifacts(req);
    if (res.purgedArtifacts > 0) {
      void get().loadArtifacts();
    }
    return res;
  },

  markArtifactSeen: async (artifactId, version) => {
    const cleanId = artifactId.trim();
    const targetVer = Math.max(0, Math.floor(version));
    const current = get().artifactsById[cleanId];
    const prevSeen = current?.seenVersion ?? 0;
    if (!cleanId || targetVer <= prevSeen) {
      return prevSeen;
    }

    // 乐观单调推进，绝不倒退
    const applySeen = (seenVer: number) => {
      set((prev) => {
        const cur = prev.artifactsById[cleanId];
        if (!cur) return prev;
        const monotonic = Math.max(cur.seenVersion, seenVer);
        if (monotonic === cur.seenVersion) return prev;
        const updated: ArtifactSummaryDto = { ...cur, seenVersion: monotonic };
        return {
          artifacts: shouldIncludeInActiveList(updated, prev.filters, prev.artifacts)
            ? upsertSummaryInList(prev.artifacts, updated)
            : removeSummaryFromList(prev.artifacts, cleanId),
          artifactsById: { ...prev.artifactsById, [cleanId]: updated },
        };
      });
    };

    applySeen(targetVer);
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return targetVer;

    try {
      const res = await api.markArtifactSeen({ artifactId: cleanId, version: targetVer });
      const effective = Math.max(targetVer, res.seenVersion);
      applySeen(effective);
      return effective;
    } catch {
      return Math.max(prevSeen, targetVer);
    }
  },

  loadTypes: async (workspaceRoot) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return [];
    try {
      const res = await api.listArtifactTypes({ workspaceRoot });
      const types = [...res.types];
      set({ typesCatalog: types, typesLoaded: true, unimplemented: false });
      return types;
    } catch (err) {
      if (isUnimplementedArtifactError(err)) {
        set({ unimplemented: true, typesLoaded: true });
      }
      return get().typesCatalog;
    }
  },

  loadCommentThreads: async (req) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return [];
    const res = await api.listCommentThreads(req);
    const threads = [...res.threads];
    if (req.targetKind && req.targetId) {
      const key = commentTargetKey(req.targetKind, req.targetId);
      set((prev) => ({
        commentsByTargetKey: { ...prev.commentsByTargetKey, [key]: threads },
      }));
    }
    return threads;
  },

  loadUnsentCommentsForSession: async (sessionId) => {
    const sid = sessionId.trim();
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return [];
    try {
      const res = await api.listCommentThreads({
        creatorSessionId: sid,
        onlyUnsent: true,
        includeResolved: false,
      });
      const scoped = res.threads.filter((t) => threadHasUnsentForSession(t, sid));
      set((prev) => ({
        unsentCommentsBySession: { ...prev.unsentCommentsBySession, [sid]: scoped },
      }));
      return scoped;
    } catch {
      return get().unsentCommentsBySession[sid] ?? [];
    }
  },

  createCommentThread: async (req) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return null;
    const thread = await api.createCommentThread(req);
    if (thread) {
      const key = commentTargetKey(thread.targetKind, thread.targetId);
      const sid = resolveUnsentOwnerSessionId(thread, req.creatorSessionId ?? '');
      set((prev) => ({
        commentsByTargetKey: {
          ...prev.commentsByTargetKey,
          [key]: upsertThreadInList(prev.commentsByTargetKey[key], thread),
        },
        ...(hasUnsentUserEntries(thread) && sid
          ? {
              unsentCommentsBySession: {
                ...prev.unsentCommentsBySession,
                [sid]: upsertThreadInList(prev.unsentCommentsBySession[sid], thread),
              },
            }
          : {}),
      }));
    }
    return thread;
  },

  replyCommentThread: async (req) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return null;
    const res = await api.replyCommentThread(req);
    if (res.thread) {
      const thread = res.thread;
      const key = commentTargetKey(thread.targetKind, thread.targetId);
      const sid = resolveUnsentOwnerSessionId(thread, req.authorSessionId ?? '');
      set((prev) => {
        const nextUnsent = { ...prev.unsentCommentsBySession };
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
            ...prev.commentsByTargetKey,
            [key]: upsertThreadInList(prev.commentsByTargetKey[key], thread),
          },
          unsentCommentsBySession: nextUnsent,
        };
      });
    }
    return res;
  },

  setCommentThreadResolved: async (req) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return null;
    const thread = await api.setCommentThreadResolved(req);
    if (thread) {
      const key = commentTargetKey(thread.targetKind, thread.targetId);
      const sid = resolveUnsentOwnerSessionId(thread);
      set((prev) => {
        const nextUnsent = { ...prev.unsentCommentsBySession };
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
            ...prev.commentsByTargetKey,
            [key]: upsertThreadInList(prev.commentsByTargetKey[key], thread),
          },
          unsentCommentsBySession: nextUnsent,
        };
      });
    }
    return thread;
  },

  deleteCommentThread: async (req) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return false;
    const res = await api.deleteCommentThread(req);
    if (res.deleted) {
      const tid = req.threadId.trim();
      set((prev) => {
        const nextByTarget: Record<string, CommentThreadDto[]> = {};
        for (const [k, list] of Object.entries(prev.commentsByTargetKey)) {
          nextByTarget[k] = list.filter((t) => t.threadId !== tid);
        }
        const nextUnsent: Record<string, CommentThreadDto[]> = {};
        for (const [sid, list] of Object.entries(prev.unsentCommentsBySession)) {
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

  deleteUnsentComment: async (req) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return false;
    const res = await api.deleteUnsentComment(req);
    if (res.deleted) {
      const cid = req.commentId.trim();
      set((prev) => {
        const filterThreadList = (list: readonly CommentThreadDto[]): CommentThreadDto[] =>
          list
            .map((t) => ({
              ...t,
              entries: t.entries.filter((e) => e.commentId !== cid),
            }))
            .filter((t) => !(res.threadDeleted && t.entries.length === 0));

        const nextByTarget: Record<string, CommentThreadDto[]> = {};
        for (const [k, list] of Object.entries(prev.commentsByTargetKey)) {
          nextByTarget[k] = filterThreadList(list);
        }
        const nextUnsent: Record<string, CommentThreadDto[]> = {};
        for (const [sid, list] of Object.entries(prev.unsentCommentsBySession)) {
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

  markCommentsSent: async (req) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return null;
    const res = await api.markCommentsSent(req);
    const sentIdSet = new Set(req.threadIds.map((id) => id.trim()));
    const sentAt = res.sentUnixMs || Date.now();
    const sid = req.sessionId.trim();

    set((prev) => {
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
      for (const [k, list] of Object.entries(prev.commentsByTargetKey)) {
        nextByTarget[k] = list.map(markThread);
      }
      const nextUnsent: Record<string, CommentThreadDto[]> = {};
      for (const [sessionKey, list] of Object.entries(prev.unsentCommentsBySession)) {
        nextUnsent[sessionKey] = list.filter((t) => !sentIdSet.has(t.threadId));
      }
      return {
        commentsByTargetKey: nextByTarget,
        unsentCommentsBySession: nextUnsent,
      };
    });

    return res;
  },

  startWatch: async (req) => {
    const api = getVerdorClient().artifact;
    if (!api || !canUseArtifactService()) return false;
    try {
      const res = await api.watchArtifactEvents(req);
      set({ watching: Boolean(res?.watching), unimplemented: false });
      return Boolean(res?.watching);
    } catch (err) {
      if (isUnimplementedArtifactError(err)) {
        set({ watching: false, unimplemented: true });
      }
      return false;
    }
  },

  stopWatch: async () => {
    const api = getVerdorClient().artifact;
    set({ watching: false });
    await api?.unwatchArtifactEvents?.().catch(() => {});
  },

  applyArtifactEvent: (frame) => {
    if (frame.event === 'versionChanged' && frame.versionChanged) {
      const { artifact, action } = frame.versionChanged;
      if (!artifact) return;
      const aid = artifact.artifactId;
      if (action === 'erased') {
        clearWritingExpiryTimer(aid);
        set((prev) => {
          const nextById = { ...prev.artifactsById };
          delete nextById[aid];
          const nextHolds = { ...prev.holdsByArtifactId };
          delete nextHolds[aid];
          const nextWriting = { ...prev.writingByArtifactId };
          delete nextWriting[aid];
          const nextComments = { ...prev.commentsByTargetKey };
          delete nextComments[commentTargetKey('ARTIFACT', aid)];
          const nextSessionMap: Record<string, readonly string[]> = {};
          for (const [sid, ids] of Object.entries(prev.sessionArtifactIdsBySessionId)) {
            nextSessionMap[sid] = ids.filter((id) => id !== aid);
          }
          return {
            artifacts: removeSummaryFromList(prev.artifacts, aid),
            artifactsById: nextById,
            sessionArtifactIdsBySessionId: nextSessionMap,
            erasedArtifactIds: { ...prev.erasedArtifactIds, [aid]: true },
            holdsByArtifactId: nextHolds,
            writingByArtifactId: nextWriting,
            commentsByTargetKey: nextComments,
            selectedArtifactId: prev.selectedArtifactId === aid ? null : prev.selectedArtifactId,
          };
        });
        return;
      }

      set((prev) => {
        const merged = mergeArtifactSummary(prev.artifactsById[aid], artifact);
        const nextById = { ...prev.artifactsById, [aid]: merged };
        const nextHolds = { ...prev.holdsByArtifactId };
        if (merged.activeHold) {
          nextHolds[aid] = merged.activeHold;
        } else {
          delete nextHolds[aid];
        }
        const nextList = shouldIncludeInActiveList(merged, prev.filters, prev.artifacts)
          ? upsertSummaryInList(prev.artifacts, merged)
          : removeSummaryFromList(prev.artifacts, aid);
        return {
          artifacts: nextList,
          artifactsById: nextById,
          holdsByArtifactId: nextHolds,
        };
      });

      if (action !== 'seen') {
        if (get().selectedArtifactId === aid) {
          void get().refreshArtifact(aid, get().filters.scope === 'trash');
        }
        if (aid in get().versionsByArtifactId) {
          void get().loadArtifactVersions(aid);
        }
      }
      return;
    }

    if (frame.event === 'writing' && frame.writing) {
      const writing = frame.writing;
      const aid = writing.artifactId;
      if (!aid) return;
      clearWritingExpiryTimer(aid);
      if (!writing.live) {
        set((prev) => {
          if (!(aid in prev.writingByArtifactId)) return prev;
          const next = { ...prev.writingByArtifactId };
          delete next[aid];
          return { writingByArtifactId: next };
        });
        return;
      }
      set((prev) => ({
        writingByArtifactId: { ...prev.writingByArtifactId, [aid]: writing },
      }));
      const timer = setTimeout(() => {
        writingExpiryTimers.delete(aid);
        set((prev) => {
          if (!(aid in prev.writingByArtifactId)) return prev;
          const next = { ...prev.writingByArtifactId };
          delete next[aid];
          return { writingByArtifactId: next };
        });
      }, WRITING_IDLE_TTL_MS);
      writingExpiryTimers.set(aid, timer);
      return;
    }

    if (frame.event === 'holdChanged' && frame.holdChanged) {
      const { artifactId, held, hold } = frame.holdChanged;
      if (!artifactId) return;
      set((prev) => {
        const nextHolds = { ...prev.holdsByArtifactId };
        if (held && hold) {
          nextHolds[artifactId] = hold;
        } else {
          delete nextHolds[artifactId];
        }
        const existing = prev.artifactsById[artifactId];
        if (!existing) {
          return { holdsByArtifactId: nextHolds };
        }
        const updated: ArtifactSummaryDto = {
          ...existing,
          activeHold: held ? hold : null,
        };
        return {
          holdsByArtifactId: nextHolds,
          artifactsById: { ...prev.artifactsById, [artifactId]: updated },
          artifacts: shouldIncludeInActiveList(updated, prev.filters, prev.artifacts)
            ? upsertSummaryInList(prev.artifacts, updated)
            : removeSummaryFromList(prev.artifacts, artifactId),
        };
      });
      return;
    }

    if (frame.event === 'commentChanged' && frame.commentChanged) {
      const { targetKind, targetId, action, thread, deletedThreadId } = frame.commentChanged;
      const key = commentTargetKey(targetKind, targetId);
      set((prev) => {
        let nextTargetList = prev.commentsByTargetKey[key] ?? [];
        const nextUnsent = { ...prev.unsentCommentsBySession };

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
            ...prev.commentsByTargetKey,
            [key]: nextTargetList,
          },
          unsentCommentsBySession: nextUnsent,
        };
      });
    }
  },

  handleArtifactChangedNotice: (notice) => {
    const aid = (notice.artifactId ?? '').trim();
    if (!aid) return;
    const action = (notice.action ?? '').trim();

    if (action === 'erased') {
      clearWritingExpiryTimer(aid);
      set((prev) => {
        const nextById = { ...prev.artifactsById };
        delete nextById[aid];
        const nextSessionMap: Record<string, readonly string[]> = {};
        for (const [sid, ids] of Object.entries(prev.sessionArtifactIdsBySessionId)) {
          nextSessionMap[sid] = ids.filter((id) => id !== aid);
        }
        return {
          artifacts: removeSummaryFromList(prev.artifacts, aid),
          artifactsById: nextById,
          sessionArtifactIdsBySessionId: nextSessionMap,
          erasedArtifactIds: { ...prev.erasedArtifactIds, [aid]: true },
          selectedArtifactId: prev.selectedArtifactId === aid ? null : prev.selectedArtifactId,
        };
      });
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
      set((prev) => ({
        artifacts: shouldIncludeInActiveList(updated, prev.filters, prev.artifacts)
          ? upsertSummaryInList(prev.artifacts, updated)
          : removeSummaryFromList(prev.artifacts, aid),
        artifactsById: { ...prev.artifactsById, [aid]: updated },
      }));
    }

    // 局部精准刷新，仅重拉受影响的产物条目；若已缓存版本历史则同步刷新版本抽屉
    if (action !== 'seen') {
      void get().refreshArtifact(aid, action === 'deleted' || get().filters.scope === 'trash');
      if (aid in get().versionsByArtifactId) {
        void get().loadArtifactVersions(aid);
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

  clearLocalCache: async () => {
    const api = getVerdorClient().artifact;
    set({ blobCacheBySha: {} });
    if (!api) return null;
    try {
      return await api.clearCache();
    } catch {
      return null;
    }
  },

  reset: () => {
    clearAllWritingExpiryTimers();
    set({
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
}));
