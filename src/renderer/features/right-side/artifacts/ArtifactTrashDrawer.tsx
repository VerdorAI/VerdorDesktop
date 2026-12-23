/**
 * `[Renderer]` 产物 30 天软删除回收站抽屉面板（`design/0071 §2.2` / `plan/0083` Stage 4A）。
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
import { getVerdorClient } from '@/platform/runtime';
import { useArtifactStore } from '@/stores/artifact.store';
import { useUiStore } from '@/stores/ui.store';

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
  onRestored,
  onErased,
  onClose,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  const artifactsById = useArtifactStore((s) => s.artifactsById);
  const restoreDeletedArtifact = useArtifactStore((s) => s.restoreDeletedArtifact);
  const eraseArtifact = useArtifactStore((s) => s.eraseArtifact);
  const purgeExpiredArtifacts = useArtifactStore((s) => s.purgeExpiredArtifacts);
  const pushToast = useUiStore((s) => s.pushToast);

  const [fetchedItems, setFetchedItems] = React.useState<ArtifactSummaryDto[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [confirmEraseItem, setConfirmEraseItem] = React.useState<ArtifactSummaryDto | null>(null);
  const [confirmPurgeOpen, setConfirmPurgeOpen] = React.useState(false);
  const [purging, setPurging] = React.useState(false);

  const loadDeleted = React.useCallback(async () => {
    const api = getVerdorClient().artifact;
    if (!api) return;
    setLoading(true);
    try {
      const res = await api.listArtifacts({
        onlyDeleted: true,
        includeDeleted: true,
      });
      setFetchedItems([...res.artifacts]);
    } catch {
      // 保留本地已有删除条目快照
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (externalItems !== undefined) return;
    void loadDeleted();
  }, [externalItems, loadDeleted]);

  const deletedItems = React.useMemo(() => {
    const map = new Map<string, ArtifactSummaryDto>();
    if (externalItems) {
      for (const item of externalItems) {
        if (item.deletedUnixMs > 0) map.set(item.artifactId, item);
      }
    } else {
      for (const item of fetchedItems) {
        if (item.deletedUnixMs > 0) map.set(item.artifactId, item);
      }
      for (const item of Object.values(artifactsById)) {
        if (item.deletedUnixMs > 0) {
          map.set(item.artifactId, item);
        } else {
          // 已在 Store 中还原的条目即时移出回收站列表
          map.delete(item.artifactId);
        }
      }
    }
    return [...map.values()].sort((a, b) => b.deletedUnixMs - a.deletedUnixMs);
  }, [artifactsById, externalItems, fetchedItems]);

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
    async (item: ArtifactSummaryDto) => {
      if (busyId) return;
      setBusyId(item.artifactId);
      try {
        const restored = await restoreDeletedArtifact({ artifactId: item.artifactId });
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
    try {
      const res = await eraseArtifact({ artifactId: target.artifactId });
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
      const res = await purgeExpiredArtifacts();
      setConfirmPurgeOpen(false);
      if (res) {
        pushToast(t('artifacts.toasts.purgedExpired', { count: res.purgedArtifacts }));
        void loadDeleted();
      }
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
  }, [loadDeleted, purgeExpiredArtifacts, purging, pushToast, t]);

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
          <button
            type="button"
            data-slot="artifact-trash-back-btn"
            onClick={onClose}
            aria-label={t('artifacts.actions.close')}
            title={t('artifacts.actions.close')}
            className="flex size-6.5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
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
          <button
            type="button"
            aria-label={t('artifacts.actions.refresh')}
            title={t('artifacts.actions.refresh')}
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
              return (
                <li
                  key={item.artifactId}
                  data-slot="artifact-trash-item"
                  data-artifact-id={item.artifactId}
                  className="rounded-lg border border-border/75 bg-card p-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12.5px] font-medium text-foreground">
                        {item.title}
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
