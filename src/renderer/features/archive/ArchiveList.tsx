/**
 * `[Renderer]` 侧栏归档箱切换按钮与多设备聚合已归档对话清单（`design/0042` · `design/0085`）。
 *
 * @remarks
 * 每条归档行清晰展示 4 类工作树与快照生命周期状态：
 * - `RECLAIMED`：展示剩余天数倒计时（或长期保留）；
 * - `SNAPSHOT_EXPIRED`：展示「快照已自动释放」；
 * - `REMOVED_WITHOUT_SNAPSHOT`：展示「已强删 · 无快照」；
 * - `UNSPECIFIED`（无受管工作树 / 直挂主仓）：展示「主项目直挂 · 只读」。
 *
 * 多设备混排模式下按 `viewScope` 聚合各设备归档条目，保留每条归档的真实 `nodeId`，
 * 在 `all` 视角且多设备存在时展示轻量语义色点与设备别名，点击直达真实 `/nodes/$sessionNodeId/sessions/$sessionId`。
 */

import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Archive, ArrowLeft } from 'lucide-react';
import type { SessionSummary__Output as Session } from '@shared/types/index';
import { resolveDeviceColorTone } from '@/components/ui/device-color-registry';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { resolveDeviceDisplayName } from '@/features/sidebar/deviceDisplayHelpers';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { useArchiveStore } from '@/stores/archive.store';
import { isDeviceConnected, useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { getLocalSessionAlias, useUiStore } from '@/stores/ui.store';
import { ARCHIVE_DAY_MS, computeSnapshotDaysRemaining } from './archiveHelpers';

// ==============================
// 导出侧栏归档切换按钮
// ==============================

/**
 * `[Renderer]` 侧栏归档箱展开/返回切换按钮，按当前多机视角聚合已归档计数并在不支持时禁用。
 *
 * @param props - 布局控制属性，`integrated` 为 `true` 时适配融合式侧栏边距
 */
export function ArchiveToggle({ integrated = false }: { integrated?: boolean } = {}) {
  const { t } = useAppTranslation('chat');
  const { supported: topSupported, viewing, setViewing, items, byNode, activeNodeId: archiveActiveNodeId, load } =
    useArchiveStore();
  const viewScope = useConnectionStore((s) => s.viewScope);
  const devices = useConnectionStore((s) => s.devices);

  const hasBuckets = Object.keys(byNode).length > 0;
  const effectiveSupported = React.useMemo(() => {
    if (!hasBuckets) return topSupported;
    if (viewScope && viewScope !== 'all') {
      if (byNode[viewScope]) return byNode[viewScope].supported;
      return archiveActiveNodeId === viewScope ? topSupported : false;
    }
    return topSupported || Object.values(byNode).some((bucket) => bucket.supported);
  }, [archiveActiveNodeId, byNode, hasBuckets, topSupported, viewScope]);

  const effectiveCount = React.useMemo(() => {
    if (!hasBuckets) return items.length;
    if (viewScope && viewScope !== 'all') {
      if (byNode[viewScope]) return byNode[viewScope].items.length;
      return archiveActiveNodeId === viewScope ? items.length : 0;
    }
    let total = 0;
    const seen = new Set<string>();
    for (const [nid, bucket] of Object.entries(byNode)) {
      for (const item of bucket.items) {
        const key = `${nid}::${item.sessionId}`;
        if (!seen.has(key)) {
          seen.add(key);
          total += 1;
        }
      }
    }
    return total > 0 ? total : items.length;
  }, [archiveActiveNodeId, byNode, hasBuckets, items.length, viewScope]);

  const Icon = viewing ? ArrowLeft : Archive;
  return (
    <button
      type="button"
      aria-pressed={viewing}
      disabled={!effectiveSupported}
      title={effectiveSupported ? undefined : t('archive.unsupportedTitle')}
      className={`${integrated ? 'ml-1 mr-2' : 'mx-2'} flex shrink-0 cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-xs text-muted-foreground hover:bg-sidebar-accent disabled:opacity-50`}
      onClick={() => {
        const nextViewing = !viewing;
        if (nextViewing && !topSupported && effectiveSupported) {
          useArchiveStore.setState({ viewing: true });
        } else {
          setViewing(nextViewing);
        }
        if (nextViewing) {
          if (devices.length > 0 && viewScope === 'all') {
            const connected = devices.filter((d) => isDeviceConnected(d));
            if (connected.length > 0) {
              void Promise.allSettled(connected.map((dev) => load(dev.deviceId)));
              return;
            }
          }
          const targetNode =
            devices.length > 0 && viewScope && viewScope !== 'all' ? viewScope : undefined;
          void load(targetNode).catch((error) =>
            useUiStore.getState().pushToast(presentError(error).message, 'error'),
          );
        }
      }}
    >
      <Icon className="size-3.5" strokeWidth={1.75} />
      {viewing ? t('archive.backToActive') : t('archive.archived')}
      {effectiveSupported ? (
        <span className="ml-auto font-mono tabular-nums">{effectiveCount}</span>
      ) : null}
    </button>
  );
}

// ==============================
// 私有归档行状态标签推导
// ==============================

function resolveArchiveRowStatusLabel(
  session: Session,
  snapshotRetentionDays: number,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  switch (session.archiveWorktreeState) {
    case 'ARCHIVE_WORKTREE_STATE_SNAPSHOT_EXPIRED':
      return t('archive.box.badgeExpiredShort');
    case 'ARCHIVE_WORKTREE_STATE_REMOVED_WITHOUT_SNAPSHOT':
      return t('archive.box.badgeForcedRemovedShort');
    case 'ARCHIVE_WORKTREE_STATE_RECLAIMED': {
      if (snapshotRetentionDays === 0) {
        return t('archive.box.badgeKeptIndefinitely');
      }
      const archivedMs = Number(session.archivedUnixMs || 0);
      if (archivedMs > 0 && snapshotRetentionDays > 0) {
        const estimatedExpiresMs = archivedMs + snapshotRetentionDays * ARCHIVE_DAY_MS;
        const daysLeft = computeSnapshotDaysRemaining(estimatedExpiresMs);
        if (daysLeft === 0) {
          return t('archive.box.badgeExpiredShort');
        }
        if (daysLeft !== null) {
          return t('archive.box.badgeDaysLeft', { days: daysLeft });
        }
      }
      return t('archive.worktreeReclaimed');
    }
    case 'ARCHIVE_WORKTREE_STATE_PRESENT':
      return session.hasArchiveSnapshot ? t('archive.hasSnapshot') : t('archive.readOnly');
    default:
      return t('archive.box.badgeMainOnly');
  }
}

interface AggregatedArchivedEntry {
  readonly nodeId: string;
  readonly session: Session;
  readonly retentionDays: number;
}

// ==============================
// 导出侧栏归档列表组件
// ==============================

/**
 * `[Renderer]` 多设备聚合已归档对话清单，支持本地搜索过滤、悬浮高亮滑板与 4 类工作树快照状态呈现。
 *
 * @param props - 导航收尾回调与侧栏融合边距控制属性
 */
export function ArchiveList({
  onNavigateDone,
  integrated = false,
}: {
  onNavigateDone?: () => void;
  integrated?: boolean;
}) {
  const { t, locale } = useAppTranslation('chat');
  const { t: tNav } = useAppTranslation('nav');
  const { items, byNode, activeNodeId: archiveActiveNodeId, loading, snapshotRetentionDays } =
    useArchiveStore();
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const activeId = useSessionStore((s) => s.activeSessionId);
  const activeSessionKey = useSessionStore((s) => s.activeSessionKey);
  const aliases = useUiStore((s) => s.localSessionAliases);
  const query = useUiStore((s) => s.sidebarQuery.trim().toLowerCase());
  const navigate = useNavigate();
  const hoverPlate = useHoverPlate();

  const localFallbackTitle = tNav('sidebar.deviceSwitcher.singleLocalTitle');

  const aggregatedEntries = React.useMemo<readonly AggregatedArchivedEntry[]>(() => {
    const bucketEntries = Object.entries(byNode);
    if (bucketEntries.length === 0) {
      return items.map((session) => ({
        nodeId: activeNodeId || '',
        session,
        retentionDays: snapshotRetentionDays,
      }));
    }

    const cleanScope = (viewScope || 'all').trim() || 'all';
    if (cleanScope !== 'all') {
      const bucket = byNode[cleanScope];
      const list = bucket ? bucket.items : archiveActiveNodeId === cleanScope ? items : [];
      const retention = bucket?.snapshotRetentionDays ?? snapshotRetentionDays;
      return list.map((session) => ({
        nodeId: cleanScope,
        session,
        retentionDays: retention,
      }));
    }

    const out: AggregatedArchivedEntry[] = [];
    const seen = new Set<string>();
    for (const [nid, bucket] of bucketEntries) {
      for (const session of bucket.items) {
        const key = `${nid}::${session.sessionId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          nodeId: nid,
          session,
          retentionDays: bucket.snapshotRetentionDays,
        });
      }
    }
    if (out.length === 0 && items.length > 0) {
      for (const session of items) {
        out.push({
          nodeId: activeNodeId || '',
          session,
          retentionDays: snapshotRetentionDays,
        });
      }
    }
    return out.sort(
      (a, b) => Number(b.session.archivedUnixMs || 0) - Number(a.session.archivedUnixMs || 0),
    );
  }, [archiveActiveNodeId, activeNodeId, byNode, items, snapshotRetentionDays, viewScope]);

  const showDeviceBadge = React.useMemo(() => {
    if (viewScope !== 'all') return false;
    const distinctNodes = new Set<string>();
    for (const dev of devices) {
      distinctNodes.add(dev.deviceId);
    }
    for (const entry of aggregatedEntries) {
      if (entry.nodeId) distinctNodes.add(entry.nodeId);
    }
    return distinctNodes.size > 1;
  }, [aggregatedEntries, devices, viewScope]);

  const rows = React.useMemo(
    () =>
      aggregatedEntries.filter(({ nodeId, session }) => {
        if (!query) return true;
        const dev = nodeId ? devicesById[nodeId] : undefined;
        const devName = dev ? resolveDeviceDisplayName(dev, localFallbackTitle) : nodeId;
        return [
          getLocalSessionAlias(aliases, nodeId, session.sessionId),
          session.title,
          session.workspaceRoot,
          session.sessionId,
          devName,
          ...session.tags.map((tag) => tag.name),
        ]
          .join(' ')
          .toLowerCase()
          .includes(query);
      }),
    [aggregatedEntries, aliases, devicesById, localFallbackTitle, query],
  );

  React.useEffect(() => {
    hoverPlate.hide();
  }, [hoverPlate.hide, query, rows.length]);

  const isLoadingAny =
    loading || Object.values(byNode).some((bucket) => bucket.loading);

  return (
    <section
      aria-label={t('archive.boxAria')}
      className={`min-h-0 flex-1 overflow-y-auto no-scrollbar ${integrated ? 'pl-1 pr-2' : 'px-2'}`}
    >
      <h3 className="px-3 py-2 text-xs text-muted-foreground tabular-nums">
        {t('archive.boxHeading', { count: rows.length })}
      </h3>
      {!rows.length ? (
        <p className="p-3 text-xs text-muted-foreground">
          {isLoadingAny
            ? t('archive.loading')
            : query
              ? t('archive.noMatching')
              : t('archive.empty')}
        </p>
      ) : null}
      {rows.length > 0 ? (
        <div
          ref={hoverPlate.containerRef}
          onMouseLeave={hoverPlate.hide}
          className="relative space-y-0.5 pb-2"
        >
          <div
            ref={hoverPlate.plateRef}
            data-slot="archive-hover-plate"
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 rounded-lg bg-sidebar-accent/70 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
          />
          {rows.map(({ nodeId: entryNodeId, session, retentionDays }) => {
            const ownerDevice = entryNodeId ? devicesById[entryNodeId] : undefined;
            const deviceAlias = ownerDevice
              ? resolveDeviceDisplayName(ownerDevice, localFallbackTitle)
              : entryNodeId;
            const deviceTone =
              showDeviceBadge && deviceAlias
                ? resolveDeviceColorTone(ownerDevice?.colorToken)
                : null;
            const isCurrent = activeSessionKey
              ? activeSessionKey.sessionId === session.sessionId &&
                (!entryNodeId || activeSessionKey.nodeId === entryNodeId)
              : activeId === session.sessionId;
            const targetNodeId = entryNodeId || activeNodeId;

            return (
              <button
                type="button"
                key={entryNodeId ? `${entryNodeId}::${session.sessionId}` : session.sessionId}
                data-slot="archive-list-row"
                data-node-id={entryNodeId || undefined}
                data-worktree-state={session.archiveWorktreeState}
                aria-current={isCurrent}
                onMouseEnter={(event) => hoverPlate.moveTo(event.currentTarget)}
                onFocus={(event) => hoverPlate.moveTo(event.currentTarget)}
                className="relative z-[1] block w-full cursor-pointer rounded-lg px-3 py-2 text-left tx-fast aria-current:bg-sidebar-accent"
                onClick={() => {
                  onNavigateDone?.();
                  React.startTransition(() => {
                    if (targetNodeId) {
                      void navigate({
                        to: '/nodes/$nodeId/sessions/$sessionId',
                        params: { nodeId: targetNodeId, sessionId: session.sessionId },
                      });
                    } else {
                      void useSessionStore.getState().selectSession(session.sessionId);
                    }
                  });
                }}
              >
                <span className="block truncate text-sm">
                  {getLocalSessionAlias(aliases, entryNodeId, session.sessionId) ||
                    session.title ||
                    t('archive.untitled')}
                </span>
                <span className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-muted-foreground tabular-nums">
                  {showDeviceBadge && deviceAlias && deviceTone ? (
                    <span
                      data-slot="archive-row-device-badge"
                      className="inline-flex max-w-[80px] shrink-0 items-center gap-1 text-[10.5px] text-muted-foreground"
                    >
                      <span
                        aria-hidden="true"
                        style={{ backgroundColor: deviceTone.dotColor }}
                        className="size-[6px] shrink-0 rounded-full"
                      />
                      <span className="truncate">{deviceAlias}</span>
                    </span>
                  ) : null}
                  <span className="truncate">
                    {new Date(Number(session.archivedUnixMs)).toLocaleDateString(locale)} ·{' '}
                    {resolveArchiveRowStatusLabel(session, retentionDays, t)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
