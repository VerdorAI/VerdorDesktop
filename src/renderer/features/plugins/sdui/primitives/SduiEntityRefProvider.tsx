/**
 * `[Renderer]` SDUI 讨论正文 `@username` 与 `#xxx` 实体引用悬停浮卡数据适配与缓存 Provider。
 *
 * @remarks
 * - 零插件硬编码：通过声明式 `userHovercardDataKey` / `entityHovercardDataKey` 调用 `QueryPluginData`；
 * - 0ms 种子命中：优先将当前讨论切片里已有的作者、审阅者与负责人头像和状态写入即时读取表，
 *   再按需懒拉取完整简介/状态，配合有界 LRU 与单飞去重杜绝重复网络请求；
 * - 账号切换或断连复位时由 `plugin.store` 同步调用 {@link clearSduiEntityRefCaches} 清空隔离缓存。
 */

import * as React from 'react';
import {
  MarkdownEntityRefContext,
  type MarkdownEntityRefContextValue,
  type ResolvedEntityRefHoverInfo,
  type ResolvedEntityUserHoverInfo,
} from '@/components/markdown';
import {
  doPluginEntityIdentitiesMatch,
  extractPluginEntityIdentity,
  isBoardCiRatioText,
  normalizeLiveEntityState,
  subscribeLivePluginEntitySnapshots,
} from '@/features/link-preview/pluginEntitySync';
import { usePluginStore } from '@/stores/plugin.store';
import { buildPluginWorkspaceScope } from '../dataSliceCache';
import { useActivePluginDaemonKey, useSduiHostContext, type SduiActionHandler } from './context';
import { isSafeSduiAvatarDataUrl } from './SduiUserAvatar';

// ==============================
// 私有有界 LRU 缓存与单飞去重
// ==============================

const MAX_HOVERCARD_ENTRIES = 128;
const USER_TTL_MS = 10 * 60 * 1000;
const ENTITY_TTL_MS = 5 * 60 * 1000;
const NEGATIVE_TTL_MS = 2 * 60 * 1000;

interface CacheBox<T> {
  readonly value: T | null;
  readonly expiresAt: number;
}

const userHoverCache = new Map<string, CacheBox<ResolvedEntityUserHoverInfo>>();
const entityHoverCache = new Map<string, CacheBox<ResolvedEntityRefHoverInfo>>();
const inFlightUserHover = new Map<string, Promise<ResolvedEntityUserHoverInfo | null>>();
const inFlightEntityHover = new Map<string, Promise<ResolvedEntityRefHoverInfo | null>>();

let entityHoverCacheVersion = 0;
const entityHoverCacheListeners = new Set<() => void>();

function notifyEntityHoverCacheListeners(): void {
  entityHoverCacheVersion += 1;
  for (const listener of Array.from(entityHoverCacheListeners)) {
    try {
      listener();
    } catch {
      // 隔离单个监听者异常，确保其余讨论正文实体芯片正常刷新
    }
  }
}

/** 订阅 SDUI 实体引用悬停缓存版本变更（供 `MarkdownEntityLabelChip` 细粒度响应式刷新）。 */
export function subscribeSduiEntityRefCache(listener: () => void): () => void {
  entityHoverCacheListeners.add(listener);
  return () => {
    entityHoverCacheListeners.delete(listener);
  };
}

/** 读取当前 SDUI 实体引用悬停缓存版本号。 */
export function getSduiEntityRefCacheVersion(): number {
  return entityHoverCacheVersion;
}

subscribeLivePluginEntitySnapshots(({ snapshots }) => {
  if (entityHoverCache.size === 0 || snapshots.length === 0) return;

  const indexed = snapshots
    .map((snapshot) => ({
      snapshot,
      normalized: normalizeLiveEntityState(snapshot),
      identity: extractPluginEntityIdentity({
        canonicalUrl: snapshot.canonicalUrl,
        openViewId: snapshot.openViewId,
      }),
    }))
    .filter((item) => item.normalized && (item.normalized.kind === 'pr' || item.normalized.kind === 'issue'));

  if (indexed.length === 0) return;

  let anyPatched = false;
  for (const [cacheKey, box] of Array.from(entityHoverCache.entries())) {
    const info = box.value;
    if (!info) continue;

    const infoIdentity = extractPluginEntityIdentity({
      canonicalUrl: info.webUrl,
      openViewId:
        info.openViewId ||
        `${info.entityKind === 'pr' ? 'pr' : 'issue'}-${info.repo}#${info.number}`,
    });

    for (const candidate of indexed) {
      if (!doPluginEntityIdentitiesMatch(infoIdentity, candidate.identity)) {
        continue;
      }
      const norm = candidate.normalized!;
      const nextKind: 'pr' | 'issue' = norm.kind === 'pr' ? 'pr' : 'issue';
      const nextState: ResolvedEntityRefHoverInfo['state'] =
        norm.state === 'merged' || norm.state === 'closed' || norm.state === 'draft'
          ? norm.state
          : 'open';
      const nextReason = norm.stateReason ?? (nextState === 'open' ? undefined : info.stateReason);
      const rawLabel = (candidate.snapshot.stateLabel ?? '').trim();
      const nextStateLabel =
        rawLabel && !isBoardCiRatioText(rawLabel)
          ? rawLabel
          : nextState !== info.state || nextReason !== info.stateReason
            ? /[\u4e00-\u9fff]/.test(info.stateLabel ?? '')
              ? norm.defaultTextZh
              : norm.defaultTextEn
            : info.stateLabel;
      const nextTitle = (candidate.snapshot.title ?? '').trim() || info.title;
      const nextWebUrl =
        candidate.snapshot.canonicalUrl && /^https?:\/\//i.test(candidate.snapshot.canonicalUrl)
          ? candidate.snapshot.canonicalUrl
          : info.webUrl;
      const nextOpenViewId = (candidate.snapshot.openViewId ?? '').trim() || info.openViewId;

      if (
        info.entityKind !== nextKind ||
        info.state !== nextState ||
        info.stateReason !== nextReason ||
        info.stateLabel !== nextStateLabel ||
        info.title !== nextTitle ||
        info.webUrl !== nextWebUrl ||
        info.openViewId !== nextOpenViewId
      ) {
        entityHoverCache.set(cacheKey, {
          value: {
            ...info,
            entityKind: nextKind,
            state: nextState,
            ...(nextReason ? { stateReason: nextReason } : { stateReason: undefined }),
            ...(nextStateLabel ? { stateLabel: nextStateLabel } : {}),
            title: nextTitle,
            ...(nextWebUrl ? { webUrl: nextWebUrl } : {}),
            ...(nextOpenViewId ? { openViewId: nextOpenViewId } : {}),
          },
          expiresAt: Math.max(box.expiresAt, Date.now() + ENTITY_TTL_MS),
        });
        anyPatched = true;
      }
      break;
    }
  }

  if (anyPatched) {
    notifyEntityHoverCacheListeners();
  }
});

function getLru<T>(map: Map<string, CacheBox<T>>, key: string): { hit: boolean; value: T | null } {
  const ent = map.get(key);
  if (!ent) return { hit: false, value: null };
  if (Date.now() > ent.expiresAt) {
    map.delete(key);
    return { hit: false, value: null };
  }
  map.delete(key);
  map.set(key, ent);
  return { hit: true, value: ent.value };
}

function putLru<T>(map: Map<string, CacheBox<T>>, key: string, value: T | null, ttlMs: number): void {
  map.delete(key);
  map.set(key, { value, expiresAt: Date.now() + ttlMs });
  while (map.size > MAX_HOVERCARD_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/** 清理 SDUI `@user` 与 `#xxx` 悬停浮卡缓存（切换账号/刷新失败重试/状态变更/断连时调用）。 */
export function clearSduiEntityRefCaches(opts?: {
  readonly failuresOnly?: boolean;
  readonly entityOnly?: boolean;
}): void {
  if (opts?.entityOnly) {
    if (entityHoverCache.size > 0 || inFlightEntityHover.size > 0) {
      entityHoverCache.clear();
      inFlightEntityHover.clear();
    }
    notifyEntityHoverCacheListeners();
    return;
  }
  if (opts?.failuresOnly) {
    for (const [k, v] of Array.from(userHoverCache.entries())) {
      if (!v.value) userHoverCache.delete(k);
    }
    for (const [k, v] of Array.from(entityHoverCache.entries())) {
      if (!v.value) entityHoverCache.delete(k);
    }
    notifyEntityHoverCacheListeners();
    return;
  }
  userHoverCache.clear();
  entityHoverCache.clear();
  inFlightUserHover.clear();
  inFlightEntityHover.clear();
  notifyEntityHoverCacheListeners();
}

/** 仅供单元测试清空浮卡解析缓存。 */
export function resetSduiEntityRefCachesForTests(): void {
  clearSduiEntityRefCaches();
}

function parseUserHoverPayload(
  raw: unknown,
  inlineAvatarMap?: Readonly<Record<string, string>>,
): ResolvedEntityUserHoverInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const login = String(rec.login ?? '').trim();
  if (!login) return null;
  const avatarUrl = String(rec.avatarUrl ?? '').trim() || undefined;
  const rawDataUrl = String(rec.avatarDataUrl ?? '').trim();
  const mappedAvatar = avatarUrl ? inlineAvatarMap?.[avatarUrl] : undefined;
  const avatarDataUrl = isSafeSduiAvatarDataUrl(rawDataUrl)
    ? rawDataUrl
    : isSafeSduiAvatarDataUrl(mappedAvatar)
      ? mappedAvatar.trim()
      : undefined;
  return {
    login,
    ...(typeof rec.name === 'string' && rec.name.trim() ? { name: rec.name.trim() } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(avatarDataUrl ? { avatarDataUrl } : {}),
    ...(typeof rec.bio === 'string' && rec.bio.trim() ? { bio: rec.bio.trim() } : {}),
    ...(typeof rec.company === 'string' && rec.company.trim()
      ? { company: rec.company.trim() }
      : {}),
    ...(typeof rec.location === 'string' && rec.location.trim()
      ? { location: rec.location.trim() }
      : {}),
    ...(rec.statusBusy === true ? { statusBusy: true } : {}),
    ...(typeof rec.statusEmoji === 'string' && rec.statusEmoji.trim()
      ? { statusEmoji: rec.statusEmoji.trim() }
      : {}),
    ...(typeof rec.statusMessage === 'string' && rec.statusMessage.trim()
      ? { statusMessage: rec.statusMessage.trim() }
      : {}),
    ...(typeof rec.publicRepos === 'number' && Number.isFinite(rec.publicRepos)
      ? { publicRepos: Math.max(0, Math.trunc(rec.publicRepos)) }
      : {}),
    ...(typeof rec.followers === 'number' && Number.isFinite(rec.followers)
      ? { followers: Math.max(0, Math.trunc(rec.followers)) }
      : {}),
    ...(typeof rec.webUrl === 'string' && /^https?:\/\//i.test(rec.webUrl.trim())
      ? { webUrl: rec.webUrl.trim() }
      : {}),
    hydrated: true,
  };
}

function parseEntityHoverPayload(
  raw: unknown,
  inlineAvatarMap?: Readonly<Record<string, string>>,
): ResolvedEntityRefHoverInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const repo = String(rec.repo ?? '').trim();
  const number = Math.trunc(Number(rec.number ?? 0) || 0);
  const title = String(rec.title ?? '').trim();
  if (!repo || number <= 0 || !title) return null;
  const rawKind = String(rec.entityKind ?? '').trim().toLowerCase();
  const entityKind: 'pr' | 'issue' = rawKind === 'pr' || rawKind === 'pull_request' ? 'pr' : 'issue';
  const rawState = String(rec.state ?? 'open').trim().toLowerCase();
  const state: ResolvedEntityRefHoverInfo['state'] =
    rawState === 'merged' || rawState === 'closed' || rawState === 'draft' ? rawState : 'open';
  const authorAvatar = String(rec.authorAvatar ?? '').trim() || undefined;
  const rawDataUrl = String(rec.avatarDataUrl ?? '').trim();
  const mappedAvatar = authorAvatar ? inlineAvatarMap?.[authorAvatar] : undefined;
  const avatarDataUrl = isSafeSduiAvatarDataUrl(rawDataUrl)
    ? rawDataUrl
    : isSafeSduiAvatarDataUrl(mappedAvatar)
      ? mappedAvatar.trim()
      : undefined;
  const labels = Array.isArray(rec.labels)
    ? rec.labels
        .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
        .map((it) => ({
          name: String(it.name ?? '').trim(),
          ...(typeof it.color === 'string' && it.color.trim()
            ? { color: it.color.trim().replace(/^#/, '') }
            : {}),
        }))
        .filter((it) => Boolean(it.name))
    : undefined;
  return {
    entityKind,
    repo,
    number,
    title,
    state,
    ...(typeof rec.stateLabel === 'string' && rec.stateLabel.trim()
      ? { stateLabel: rec.stateLabel.trim() }
      : {}),
    ...(typeof rec.stateReason === 'string' && rec.stateReason.trim()
      ? { stateReason: rec.stateReason.trim() }
      : {}),
    ...(typeof rec.author === 'string' && rec.author.trim() ? { author: rec.author.trim() } : {}),
    ...(authorAvatar ? { authorAvatar } : {}),
    ...(avatarDataUrl ? { avatarDataUrl } : {}),
    ...(typeof rec.createdAt === 'string' && rec.createdAt.trim()
      ? { createdAt: rec.createdAt.trim() }
      : {}),
    ...(typeof rec.bodyExcerpt === 'string' && rec.bodyExcerpt.trim()
      ? { bodyExcerpt: rec.bodyExcerpt.trim() }
      : {}),
    ...(typeof rec.additions === 'number' && Number.isFinite(rec.additions)
      ? { additions: Math.max(0, Math.trunc(rec.additions)) }
      : {}),
    ...(typeof rec.deletions === 'number' && Number.isFinite(rec.deletions)
      ? { deletions: Math.max(0, Math.trunc(rec.deletions)) }
      : {}),
    ...(labels && labels.length > 0 ? { labels } : {}),
    ...(typeof rec.webUrl === 'string' && /^https?:\/\//i.test(rec.webUrl.trim())
      ? { webUrl: rec.webUrl.trim() }
      : {}),
    ...(typeof rec.openViewId === 'string' && rec.openViewId.trim()
      ? { openViewId: rec.openViewId.trim() }
      : {}),
  };
}

// ==============================
// 导出 SDUI 实体引用 Provider
// ==============================

export interface SduiEntityRefProviderProps {
  readonly viewerLogin?: string;
  readonly defaultRepo?: string;
  readonly userHovercardDataKey?: string;
  readonly entityHovercardDataKey?: string;
  readonly inlineAvatarMap?: Readonly<Record<string, string>>;
  readonly seededUsers?: readonly ResolvedEntityUserHoverInfo[];
  readonly openItemActionId?: string;
  readonly onAction?: SduiActionHandler;
  readonly children: React.ReactNode;
}

/**
 * `[Renderer]` 为 SDUI 讨论流子树注入 `@username` 提及与 `#xxx` 引用悬停预览及点击直达能力。
 */
export const SduiEntityRefProvider: React.FC<SduiEntityRefProviderProps> = ({
  viewerLogin,
  defaultRepo,
  userHovercardDataKey,
  entityHovercardDataKey,
  inlineAvatarMap,
  seededUsers,
  openItemActionId,
  onAction,
  children,
}) => {
  const { pluginId, workspaceRoot, sessionId, repoIds } = useSduiHostContext();
  const daemonKey = useActivePluginDaemonKey();
  const wsScope = React.useMemo(
    () => buildPluginWorkspaceScope(workspaceRoot, sessionId, repoIds),
    [repoIds, sessionId, workspaceRoot],
  );
  const scopePrefix = `${daemonKey || 'local'}::${wsScope}::${pluginId || 'none'}`;

  const seededUserMap = React.useMemo(() => {
    const map = new Map<string, ResolvedEntityUserHoverInfo>();
    for (const u of seededUsers ?? []) {
      const k = u.login.trim().toLowerCase();
      if (!k) continue;
      const prev = map.get(k);
      const avatarFromInline = u.avatarUrl ? inlineAvatarMap?.[u.avatarUrl] : undefined;
      const mergedDataUrl =
        u.avatarDataUrl ||
        (isSafeSduiAvatarDataUrl(avatarFromInline) ? avatarFromInline.trim() : undefined) ||
        prev?.avatarDataUrl;
      map.set(k, {
        ...prev,
        ...u,
        ...(mergedDataUrl ? { avatarDataUrl: mergedDataUrl } : {}),
        hydrated: false,
      });
    }
    return map;
  }, [inlineAvatarMap, seededUsers]);

  const cleanUserKey = (userHovercardDataKey ?? '').trim();
  const cleanEntityKey = (entityHovercardDataKey ?? '').trim();

  const contextValue = React.useMemo<MarkdownEntityRefContextValue>(
    () => ({
      pluginId: pluginId?.trim() || undefined,
      viewerLogin: viewerLogin?.trim() || undefined,
      defaultRepo: defaultRepo?.trim() || undefined,
      peekUser: (login: string) => {
        const lower = login.replace(/^@/, '').trim().toLowerCase();
        if (!lower) return null;
        const cacheKey = `${scopePrefix}::user::${lower}`;
        const cached = getLru(userHoverCache, cacheKey);
        if (cached.hit && cached.value) return cached.value;
        return seededUserMap.get(lower) ?? null;
      },
      resolveUser:
        pluginId && cleanUserKey
          ? async (login: string) => {
              const clean = login.replace(/^@/, '').trim();
              if (!clean) return null;
              const cacheKey = `${scopePrefix}::user::${clean.toLowerCase()}`;
              const cached = getLru(userHoverCache, cacheKey);
              if (cached.hit) return cached.value;
              const existing = inFlightUserHover.get(cacheKey);
              if (existing) return existing;

              const task = (async (): Promise<ResolvedEntityUserHoverInfo | null> => {
                try {
                  const res = await usePluginStore.getState().queryPluginData({
                    pluginId,
                    workspaceRoot,
                    sessionId,
                    ...(repoIds && repoIds.length > 0 ? { repoIds } : {}),
                    dataKey: cleanUserKey,
                    paramsJson: JSON.stringify({ login: clean }),
                  });
                  if (!res.payloadJson) {
                    putLru(userHoverCache, cacheKey, null, NEGATIVE_TTL_MS);
                    return null;
                  }
                  const parsed = JSON.parse(res.payloadJson) as { found?: unknown; user?: unknown };
                  const info =
                    parsed.found === true ? parseUserHoverPayload(parsed.user, inlineAvatarMap) : null;
                  putLru(userHoverCache, cacheKey, info, info ? USER_TTL_MS : NEGATIVE_TTL_MS);
                  return info;
                } catch {
                  putLru(userHoverCache, cacheKey, null, NEGATIVE_TTL_MS);
                  return null;
                } finally {
                  inFlightUserHover.delete(cacheKey);
                }
              })();
              inFlightUserHover.set(cacheKey, task);
              return task;
            }
          : undefined,
      peekEntity: (repo: string, number: number) => {
        const cleanRepo = repo.trim().toLowerCase();
        if (!cleanRepo || number <= 0) return null;
        const cacheKey = `${scopePrefix}::entity::${cleanRepo}#${number}`;
        const cached = getLru(entityHoverCache, cacheKey);
        return cached.hit ? cached.value : null;
      },
      subscribeEntityCache: subscribeSduiEntityRefCache,
      getEntityCacheVersion: getSduiEntityRefCacheVersion,
      resolveEntity:
        pluginId && cleanEntityKey
          ? async (repo: string, number: number) => {
              const cleanRepo = repo.trim();
              if (!cleanRepo || number <= 0) return null;
              const cacheKey = `${scopePrefix}::entity::${cleanRepo.toLowerCase()}#${number}`;
              const cached = getLru(entityHoverCache, cacheKey);
              if (cached.hit) return cached.value;
              const existing = inFlightEntityHover.get(cacheKey);
              if (existing) return existing;

              const task = (async (): Promise<ResolvedEntityRefHoverInfo | null> => {
                try {
                  const res = await usePluginStore.getState().queryPluginData({
                    pluginId,
                    workspaceRoot,
                    sessionId,
                    ...(repoIds && repoIds.length > 0 ? { repoIds } : {}),
                    dataKey: cleanEntityKey,
                    paramsJson: JSON.stringify({ repo: cleanRepo, number }),
                  });
                  if (!res.payloadJson) {
                    putLru(entityHoverCache, cacheKey, null, NEGATIVE_TTL_MS);
                    return null;
                  }
                  const parsed = JSON.parse(res.payloadJson) as { found?: unknown; entity?: unknown };
                  const info =
                    parsed.found === true
                      ? parseEntityHoverPayload(parsed.entity, inlineAvatarMap)
                      : null;
                  putLru(entityHoverCache, cacheKey, info, info ? ENTITY_TTL_MS : NEGATIVE_TTL_MS);
                  return info;
                } catch {
                  putLru(entityHoverCache, cacheKey, null, NEGATIVE_TTL_MS);
                  return null;
                } finally {
                  inFlightEntityHover.delete(cacheKey);
                }
              })();
              inFlightEntityHover.set(cacheKey, task);
              return task;
            }
          : undefined,
      onOpenEntity:
        onAction && openItemActionId
          ? (info) => {
              const kind = info.entityKind ?? 'issue';
              const targetViewId =
                info.openViewId || `${kind === 'pr' ? 'pr' : 'issue'}-${info.repo}#${info.number}`;
              void onAction({
                actionId: openItemActionId,
                actionKind: 'open_sheet',
                payloadJson: JSON.stringify({
                  viewId: targetViewId,
                  id: targetViewId,
                  kind,
                  repo: info.repo,
                  number: info.number,
                  optimisticTitle: info.title ? `#${info.number} ${info.title}` : `#${info.number}`,
                  optimisticSubtitle: `${info.repo} · ${kind === 'pr' ? 'PR' : 'Issue'}`,
                  skeletonKind: kind === 'pr' ? 'code_review' : 'document',
                }),
              });
            }
          : undefined,
      onOpenExternalUrl: onAction
        ? (url: string) => {
            void onAction({
              actionId: 'open_hovercard_web',
              actionKind: 'open_link',
              payloadJson: JSON.stringify({ url }),
            });
          }
        : undefined,
    }),
    [
      cleanEntityKey,
      cleanUserKey,
      defaultRepo,
      inlineAvatarMap,
      onAction,
      openItemActionId,
      pluginId,
      repoIds,
      scopePrefix,
      seededUserMap,
      sessionId,
      viewerLogin,
      workspaceRoot,
    ],
  );

  return (
    <MarkdownEntityRefContext.Provider value={contextValue}>
      {children}
    </MarkdownEntityRefContext.Provider>
  );
};
