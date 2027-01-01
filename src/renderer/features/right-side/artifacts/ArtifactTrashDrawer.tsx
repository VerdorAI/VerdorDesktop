/**
 * `[Renderer]` 产物 30 天软删除回收站抽屉面板（`design/0071 §2.2`）。
 *
 * @remarks
 * 展示已软删除的产物列表，支持一键「还原」、二次确认「彻底删除」（`eraseArtifact`）以及
 * 清理超过 30 天的过期条目（`purgeExpiredArtifacts`），且不覆盖主列表的当前筛选视图。
 */

import * as React from 'react';
import { ArrowLeft, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import type { ArtifactSummaryDto, ArtifactTypeDescriptorDto } from '@shared/types/artifact';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatRelativeTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ActionTooltip } from '@/components/ui/tooltip';
import { getVerdorClient } from '@/platform/runtime';
import { type ArtifactWithNodeDto, useArtifactStore } from '@/stores/artifact.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import {
  ArtifactDeviceBadge,
  listArtifactCapableConnectedDevices,
  resolveArtifactTargetNodeId,
} from './artifactDeviceHelpers';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link ArtifactTrashDrawer} 回收站视图属性契约。
 */
export interface ArtifactTrashDrawerProps {
  /** 可选初始/受控已删除产物列表（单测或外部传入时优先合并）。 */
  readonly items?: readonly ArtifactSummaryDto[];
  /** 当前已注册产物类型目录（用于展示类型自然中文名）。 */
  readonly typesCatalog?: readonly ArtifactTypeDescriptorDto[];
  /** 可选回收站查询范围（`'all'` 聚合多台已连接设备，或具体 `nodeId` 单机路由）。 */
  readonly scopeNodeId?: string | null;
  /** 对话内右侧面板模式：严格仅查询和过滤归属 `sessionId` 的软删除产物；`sessionId` 为空时直接短路为空列表。 */
  readonly sessionScoped?: boolean;
  /** 对话内回收站绑定的当前对话 ID（配合 `sessionScoped` 使用）。 */
  readonly sessionId?: string | null;
  /** 可选多设备「全部设备」混排模式：展示轻量设备微标。 */
  readonly showDeviceBadges?: boolean;
  /** 还原产物成功后的回调。 */
  readonly onRestored?: (artifactId: string) => void;
  /** 彻底删除产物成功后的回调。 */
  readonly onErased?: (artifactId: string) => void;
  /** 关闭回收站返回产物列表的回调。 */
  readonly onClose: () => void;
  /** 可选附加样式类名。 */
  readonly className?: string;
}

// ==============================
// 导出回收站抽屉组件
// ==============================

/**
 * `[Renderer]` 产物 30 天回收站列表、还原与二次确认彻底清除抽屉组件。
 */
export const ArtifactTrashDrawer: React.FC<ArtifactTrashDrawerProps> = ({
  items: externalItems,
  typesCatalog = [],
  scopeNodeId,
  sessionScoped = false,
  sessionId,
  showDeviceBadges = false,
  onRestored,
  onErased,
  onClose,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  const cleanSessionId = (sessionId ?? '').trim();
  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const byNode = useArtifactStore((s) => s.byNode);
  const topArtifactsById = useArtifactStore((s) => s.artifactsById);
  const nodeIdByArtifactId = useArtifactStore((s) => s.nodeIdByArtifactId);
  const restoreDeletedArtifact = useArtifactStore((s) => s.restoreDeletedArtifact);
  const eraseArtifact = useArtifactStore((s) => s.eraseArtifact);
  const purgeExpiredArtifacts = useArtifactStore((s) => s.purgeExpiredArtifacts);
  const pushToast = useUiStore((s) => s.pushToast);

  const [fetchedItems, setFetchedItems] = React.useState<ArtifactWithNodeDto[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [confirmEraseItem, setConfirmEraseItem] = React.useState<ArtifactWithNodeDto | null>(null);
  const [confirmPurgeOpen, setConfirmPurgeOpen] = React.useState(false);
  const [purging, setPurging] = React.useState(false);

  const capableConnectedDevices = React.useMemo(
    () => listArtifactCapableConnectedDevices(devices),
    [devices],
  );
  const isAllMultiDevice = scopeNodeId === 'all' && capableConnectedDevices.length > 0;

  const loadDeleted = React.useCallback(async () => {
    if (sessionScoped && !cleanSessionId) {
      setFetchedItems([]);
      return;
    }
    const baseClient = getVerdorClient();
    setLoading(true);
    try {
      const listReq = {
        ...(sessionScoped && cleanSessionId ? { sessionId: cleanSessionId } : {}),
        onlyDeleted: true,
        includeDeleted: true,
      };
      if (isAllMultiDevice && !sessionScoped) {
        const batches = await Promise.all(
          capableConnectedDevices.map(async (dev) => {
            const scopedApi =
              typeof baseClient.forNode === 'function'
                ? baseClient.forNode(dev.deviceId).artifact
                : baseClient.artifact;
            if (!scopedApi) return [] as ArtifactWithNodeDto[];
            try {
              const res = await scopedApi.listArtifacts(listReq);
              return res.artifacts.map((item) => ({ ...item, nodeId: dev.deviceId }));
            } catch {
              return [] as ArtifactWithNodeDto[];
            }
          }),
        );
        setFetchedItems(batches.flat());
        return;
      }

      const targetNode =
        scopeNodeId && scopeNodeId !== 'all' ? scopeNodeId : resolveArtifactTargetNodeId({});
      const scopedApi =
        targetNode && targetNode !== 'default' && typeof baseClient.forNode === 'function'
          ? baseClient.forNode(targetNode).artifact
          : baseClient.artifact;
      if (!scopedApi) return;
      const res = await scopedApi.listArtifacts(listReq);
      setFetchedItems(res.artifacts.map((item) => ({ ...item, nodeId: targetNode })));
    } catch {
      // 保留本地已有删除条目快照
    } finally {
      setLoading(false);
    }
  }, [capableConnectedDevices, cleanSessionId, isAllMultiDevice, scopeNodeId, sessionScoped]);

  React.useEffect(() => {
    if (externalItems !== undefined) return;
    void loadDeleted();
  }, [externalItems, loadDeleted]);

  const deletedItems = React.useMemo<ArtifactWithNodeDto[]>(() => {
    if (sessionScoped && !cleanSessionId) return [];
    const matchesSessionScope = (item: ArtifactSummaryDto): boolean => {
      if (!sessionScoped) return true;
      return item.creatorSessionId === cleanSessionId || item.latestSessionId === cleanSessionId;
    };
    const map = new Map<string, ArtifactWithNodeDto>();
    const defaultNode =
      scopeNodeId && scopeNodeId !== 'all' ? scopeNodeId : resolveArtifactTargetNodeId({});
    const sourceArtifactsById =
      scopeNodeId && scopeNodeId !== 'all' && devices.length > 0
        ? (byNode[scopeNodeId]?.artifactsById ?? {})
        : topArtifactsById;
    if (externalItems) {
      for (const item of externalItems) {
        if (item.deletedUnixMs > 0 && matchesSessionScope(item)) {
          const nid =
            (item as ArtifactWithNodeDto).nodeId ||
            nodeIdByArtifactId[item.artifactId] ||
            defaultNode;
          map.set(`${nid}::${item.artifactId}`, { ...item, nodeId: nid });
        }
      }
    } else {
      for (const item of fetchedItems) {
        if (item.deletedUnixMs > 0 && matchesSessionScope(item)) {
          map.set(`${item.nodeId}::${item.artifactId}`, item);
        }
      }
      for (const item of Object.values(sourceArtifactsById)) {
        const nid = nodeIdByArtifactId[item.artifactId] || defaultNode;
        if (scopeNodeId && scopeNodeId !== 'all' && nid !== scopeNodeId) continue;
        const key = `${nid}::${item.artifactId}`;
        if (item.deletedUnixMs > 0 && matchesSessionScope(item)) {
          map.set(key, { ...item, nodeId: nid });
        } else {
          // 已在 Store 中还原或不属于当前会话作用域的条目即时移出回收站列表
          map.delete(key);
        }
      }
    }
    return [...map.values()].sort((a, b) => b.deletedUnixMs - a.deletedUnixMs);
  }, [
    byNode,
    cleanSessionId,
    devices.length,
    externalItems,
    fetchedItems,
    nodeIdByArtifactId,
    scopeNodeId,
    sessionScoped,
    topArtifactsById,
  ]);

  const typeLabelMap = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const desc of typesCatalog) {
      if (desc.typeName && desc.displayName) {
        map.set(desc.typeName, desc.displayName);
      }
    }
    return map;
  }, [typesCatalog]);

  const resolveTypeLabel = React.useCallback(
    (typeName: string): string => {
      if (typeName === 'document') return t('artifacts.types.document');
      if (typeName === 'web') return t('artifacts.types.web');
      return typeLabelMap.get(typeName) || t('artifacts.types.custom');
    },
    [t, typeLabelMap],
  );

  const handleRestore = React.useCallback(
    async (item: ArtifactWithNodeDto) => {
      if (busyId) return;
      setBusyId(item.artifactId);
      const targetNode = resolveArtifactTargetNodeId({
        explicitNodeId: item.nodeId,
        artifact: item,
      });
      try {
        const restored = await restoreDeletedArtifact(
          { artifactId: item.artifactId },
          targetNode,
        );
        if (restored) {
          setFetchedItems((prev) => prev.filter((entry) => entry.artifactId !== item.artifactId));
          pushToast(t('artifacts.toasts.restored'));
          onRestored?.(item.artifactId);
        }
      } catch (err) {
        pushToast(
          t('artifacts.toasts.actionFailed', {
            reason: err instanceof Error ? err.message : String(err),
          }),
          'error',
        );
      } finally {
        setBusyId(null);
      }
    },
    [busyId, onRestored, pushToast, restoreDeletedArtifact, t],
  );

  const handleConfirmErase = React.useCallback(async () => {
    if (!confirmEraseItem || busyId) return;
    const target = confirmEraseItem;
    setBusyId(target.artifactId);
    const targetNode = resolveArtifactTargetNodeId({
      explicitNodeId: target.nodeId,
      artifact: target,
    });
    try {
      const res = await eraseArtifact({ artifactId: target.artifactId }, targetNode);
      if (res?.erased) {
        setFetchedItems((prev) => prev.filter((entry) => entry.artifactId !== target.artifactId));
        setConfirmEraseItem(null);
        pushToast(t('artifacts.toasts.erased'));
        onErased?.(target.artifactId);
      }
    } catch (err) {
      pushToast(
        t('artifacts.toasts.actionFailed', {
          reason: err instanceof Error ? err.message : String(err),
        }),
        'error',
      );
    } finally {
      setBusyId(null);
    }
  }, [busyId, confirmEraseItem, eraseArtifact, onErased, pushToast, t]);

  const handleConfirmPurge = React.useCallback(async () => {
    if (purging) return;
    setPurging(true);
    try {
      let totalPurged = 0;
      if (isAllMultiDevice) {
        const results = await Promise.all(
          capableConnectedDevices.map((dev) =>
            purgeExpiredArtifacts(undefined, dev.deviceId).catch(() => null),
          ),
        );
        for (const res of results) {
          if (res) totalPurged += res.purgedArtifacts;
        }
      } else {
        const targetNode =
          scopeNodeId && scopeNodeId !== 'all' ? scopeNodeId : undefined;
        const res = await purgeExpiredArtifacts(undefined, targetNode);
        if (res) totalPurged += res.purgedArtifacts;
      }
      setConfirmPurgeOpen(false);
      pushToast(t('artifacts.toasts.purgedExpired', { count: totalPurged }));
      void loadDeleted();
    } catch (err) {
      pushToast(
        t('artifacts.toasts.actionFailed', {
          reason: err instanceof Error ? err.message : String(err),
        }),
        'error',
      );
    } finally {
      setPurging(false);
    }
  }, [
    capableConnectedDevices,
    isAllMultiDevice,
    loadDeleted,
    purgeExpiredArtifacts,
    purging,
    pushToast,
    scopeNodeId,
    t,
  ]);

  return (
    <div
      data-slot="artifact-trash-drawer"
      className={cn(
        'flex min-h-0 flex-1 flex-col overflow-hidden bg-background select-none',
        className,
      )}
    >
      {/* 顶栏 */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/70 px-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <ActionTooltip content={t('artifacts.actions.close')} side="bottom">
            <button
              type="button"
              data-slot="artifact-trash-back-btn"
              onClick={onClose}
              aria-label={t('artifacts.actions.close')}
              className="flex size-6.5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </ActionTooltip>
          <Trash2 className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
          <span className="truncate text-[12.5px] font-medium text-foreground">
            {t('artifacts.trash.title')}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {deletedItems.length > 0 ? (
            <button
              type="button"
              data-slot="artifact-trash-purge-btn"
              onClick={() => setConfirmPurgeOpen(true)}
              className="inline-flex h-6.5 cursor-pointer items-center rounded-md px-2 text-[11px] font-medium text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
            >
              {t('artifacts.actions.purgeExpired')}
            </button>
          ) : null}
          <ActionTooltip content={t('artifacts.actions.refresh')} side="bottom">
            <button
              type="button"
              aria-label={t('artifacts.actions.refresh')}
              disabled={loading}
              onClick={() => void loadDeleted()}
              className="flex size-6.5 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <RefreshCw
                className={cn('size-3.5', loading && 'animate-spin')}
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </button>
          </ActionTooltip>
        </div>
      </div>

      {/* 30 天保留策略说明 */}
      <div className="shrink-0 border-b border-border/50 bg-muted/25 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
        {t('artifacts.trash.retentionHint')}
      </div>

      {/* 回收站条目列表 */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
        {deletedItems.length === 0 ? (
          <div
            data-slot="artifact-trash-empty"
            className="flex flex-col items-center justify-center gap-2 py-12 text-center"
          >
            <Trash2 className="size-6 text-muted-foreground/55" strokeWidth={1.6} aria-hidden="true" />
            <div className="text-[12.5px] font-medium text-foreground">
              {t('artifacts.empty.trashTitle')}
            </div>
            <p className="max-w-[220px] text-[11.5px] leading-relaxed text-muted-foreground">
              {t('artifacts.empty.trashDescription')}
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {deletedItems.map((item) => {
              const isBusy = busyId === item.artifactId;
              const itemDevice = item.nodeId ? devicesById[item.nodeId] : undefined;
              return (
                <li
                  key={`${item.nodeId}::${item.artifactId}`}
                  data-slot="artifact-trash-item"
                  data-artifact-id={item.artifactId}
                  data-node-id={item.nodeId || undefined}
                  className="rounded-lg border border-border/75 bg-card p-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-[12.5px] font-medium text-foreground">
                          {item.title}
                        </span>
                        {showDeviceBadges && itemDevice ? (
                          <ArtifactDeviceBadge
                            device={itemDevice}
                            compact
                            dataSlot="artifact-trash-device-badge"
                          />
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span>{resolveTypeLabel(item.typeName)}</span>
                        <span>·</span>
                        <span className="font-mono tabular">
                          {t('artifacts.badges.versionTag', { version: item.headVersion })}
                        </span>
                        <span>·</span>
                        <span>
                          {t('artifacts.trash.deletedAt', {
                            time: formatRelativeTime(item.deletedUnixMs),
                          })}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-2.5 flex items-center justify-end gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-slot="artifact-trash-restore-btn"
                      disabled={isBusy}
                      onClick={() => void handleRestore(item)}
                      className="h-6.5 px-2 text-[11px]"
                    >
                      <RotateCcw className="size-3" strokeWidth={1.75} aria-hidden="true" />
                      <span>{t('artifacts.trash.restore')}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-slot="artifact-trash-erase-btn"
                      disabled={isBusy}
                      onClick={() => setConfirmEraseItem(item)}
                      className="h-6.5 px-2 text-[11px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
                      <span>{t('artifacts.trash.erasePermanently')}</span>
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* 彻底删除二次确认弹窗 */}
      <Dialog
        open={confirmEraseItem !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !busyId) {
            setConfirmEraseItem(null);
          }
        }}
      >
        <DialogContent data-slot="artifact-erase-confirm-dialog" className="max-w-[400px]">
          <DialogHeader>
            <DialogTitle>{t('artifacts.actions.eraseConfirmTitle')}</DialogTitle>
            <DialogDescription>
              {t('artifacts.actions.eraseConfirmDesc', {
                title: confirmEraseItem?.title ?? '',
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={Boolean(busyId)}
              onClick={() => setConfirmEraseItem(null)}
            >
              {t('artifacts.actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              data-slot="artifact-erase-confirm-action"
              disabled={Boolean(busyId)}
              onClick={() => void handleConfirmErase()}
            >
              {t('artifacts.actions.eraseConfirmAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 清理已过期项确认弹窗 */}
      <Dialog
        open={confirmPurgeOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !purging) {
            setConfirmPurgeOpen(false);
          }
        }}
      >
        <DialogContent data-slot="artifact-purge-confirm-dialog" className="max-w-[400px]">
          <DialogHeader>
            <DialogTitle>{t('artifacts.actions.purgeExpired')}</DialogTitle>
            <DialogDescription>{t('artifacts.actions.purgeExpiredConfirm')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={purging}
              onClick={() => setConfirmPurgeOpen(false)}
            >
              {t('artifacts.actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              data-slot="artifact-purge-confirm-action"
              disabled={purging}
              onClick={() => void handleConfirmPurge()}
            >
              {t('artifacts.actions.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
ArtifactTrashDrawer.displayName = 'ArtifactTrashDrawer';
