/**
 * `[Renderer]` 产物宿主同源真实内容版本差异视图（`design/0071 §2.2` / `plan/0083` Stage 4A）。
 *
 * @remarks
 * 调用 {@link useArtifactStore}`().loadArtifactDiff(artifactId, fromVersion, toVersion)` 拉取
 * 服务端基于真实文件内容计算的版本差异条目，提供任意两版本快速切换、增/删/改语义色标、
 * 段落定位标签与可自由划选复制（`select-text`）的前后摘录对照。
 */

import * as React from 'react';
import { ArrowLeft, ArrowRight, FileDiff, GitCompareArrows } from 'lucide-react';
import type {
  ArtifactDiffChangeKind,
  ArtifactDiffEntryDto,
  ArtifactVersionSummaryDto,
} from '@shared/types/artifact';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatBytes } from '@/lib/format';
import { cn } from '@/lib/utils';
import { artifactDiffKey, useArtifactStore } from '@/stores/artifact.store';
import { SheetContentLoading } from '../SheetContentLoading';
import { resolveArtifactTargetNodeId } from './artifactDeviceHelpers';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link ArtifactDiffView} 版本差异视图属性契约。
 */
export interface ArtifactDiffViewProps {
  /** 目标产物 ID。 */
  readonly artifactId: string;
  /** 可选产物真实归属的设备节点 ID（用于多设备定向路由）。 */
  readonly artifactNodeId?: string | null;
  /** 基准起始版本号。 */
  readonly fromVersion: number;
  /** 对比目标版本号。 */
  readonly toVersion: number;
  /** 可选版本历史列表，用于在顶部切换任意两版本进行对比。 */
  readonly versions?: readonly ArtifactVersionSummaryDto[];
  /** 用户在顶部切换对比版本对时的回调。 */
  readonly onChangeRange?: (fromVersion: number, toVersion: number) => void;
  /** 关闭差异视图返回预览的回调。 */
  readonly onClose?: () => void;
  /** 可选容器附加类名。 */
  readonly className?: string;
}

// ==============================
// 私有变更语义徽标配置
// ==============================

function getChangeBadgeStyle(kind: ArtifactDiffChangeKind): {
  readonly className: string;
  readonly labelKey: string;
} {
  switch (kind) {
    case 'ADDED':
      return {
        className: 'bg-diff-add-bg text-diff-add-fg',
        labelKey: 'artifacts.diff.added',
      };
    case 'REMOVED':
      return {
        className: 'bg-diff-del-bg text-diff-del-fg',
        labelKey: 'artifacts.diff.removed',
      };
    default:
      return {
        className: 'bg-amber/14 text-amber',
        labelKey: 'artifacts.diff.modified',
      };
  }
}

// ==============================
// 导出版本差异视图组件
// ==============================

/**
 * `[Renderer]` 产物真实内容版本差异对比视图组件。
 */
export const ArtifactDiffView: React.FC<ArtifactDiffViewProps> = ({
  artifactId,
  artifactNodeId,
  fromVersion,
  toVersion,
  versions = [],
  onChangeRange,
  onClose,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  const diffKey = artifactDiffKey(artifactId, fromVersion, toVersion);
  const diff = useArtifactStore((s) => s.diffByKey[diffKey] ?? null);
  const loadArtifactDiff = useArtifactStore((s) => s.loadArtifactDiff);
  const resolvedNodeId = resolveArtifactTargetNodeId({
    explicitNodeId: artifactNodeId,
    artifactId,
  });

  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!artifactId || fromVersion <= 0 || toVersion <= 0) return;
    if (diff) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    void loadArtifactDiff(artifactId, fromVersion, toVersion, resolvedNodeId).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [artifactId, diff, fromVersion, loadArtifactDiff, resolvedNodeId, toVersion]);

  const sortedVersionNums = React.useMemo(() => {
    const set = new Set<number>();
    for (const v of versions) {
      if (v.version > 0) set.add(v.version);
    }
    if (fromVersion > 0) set.add(fromVersion);
    if (toVersion > 0) set.add(toVersion);
    return [...set].sort((a, b) => b - a);
  }, [fromVersion, toVersion, versions]);

  const entries: readonly ArtifactDiffEntryDto[] = diff?.entries ?? [];

  return (
    <div
      data-slot="artifact-diff-view"
      data-artifact-id={artifactId}
      data-from-version={fromVersion}
      data-to-version={toVersion}
      className={cn(
        'flex min-h-0 flex-1 flex-col overflow-hidden bg-background select-none',
        className,
      )}
    >
      {/* 顶栏：对比版本选择与返回 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-muted/25 px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <GitCompareArrows
            className="size-3.5 shrink-0 text-emphasis"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span className="text-[12.5px] font-medium text-foreground">
            {t('artifacts.diff.title')}
          </span>
          {onChangeRange && sortedVersionNums.length >= 2 ? (
            <div className="flex items-center gap-1.5 text-[11.5px]">
              <select
                data-slot="artifact-diff-from-select"
                aria-label={t('artifacts.diff.selectFromVersion')}
                value={fromVersion}
                onChange={(event) => {
                  const nextFrom = Number(event.target.value);
                  if (Number.isFinite(nextFrom) && nextFrom > 0) {
                    onChangeRange(nextFrom, toVersion);
                  }
                }}
                className="h-6 cursor-pointer rounded-md border border-border bg-card px-1.5 font-mono text-[11px] text-foreground focus:border-primary focus:outline-none"
              >
                {sortedVersionNums.map((ver) => (
                  <option key={ver} value={ver}>
                    {t('artifacts.badges.versionTag', { version: ver })}
                  </option>
                ))}
              </select>
              <ArrowRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <select
                data-slot="artifact-diff-to-select"
                aria-label={t('artifacts.diff.selectToVersion')}
                value={toVersion}
                onChange={(event) => {
                  const nextTo = Number(event.target.value);
                  if (Number.isFinite(nextTo) && nextTo > 0) {
                    onChangeRange(fromVersion, nextTo);
                  }
                }}
                className="h-6 cursor-pointer rounded-md border border-border bg-card px-1.5 font-mono text-[11px] text-foreground focus:border-primary focus:outline-none"
              >
                {sortedVersionNums.map((ver) => (
                  <option key={ver} value={ver}>
                    {t('artifacts.badges.versionTag', { version: ver })}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <span
              data-slot="artifact-diff-version-range"
              className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground tabular"
            >
              {t('artifacts.diff.comparingVersions', { from: fromVersion, to: toVersion })}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {diff ? (
            <span className="text-[11px] text-muted-foreground tabular">
              {t('artifacts.diff.changedFilesCount', { count: entries.length })}
            </span>
          ) : null}
          {onClose ? (
            <button
              type="button"
              data-slot="artifact-diff-close-btn"
              onClick={onClose}
              className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
            >
              <ArrowLeft className="size-3" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('artifacts.actions.viewRendered')}</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* 主体：真实内容变更条目列表 */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
        {loading && !diff ? (
          <SheetContentLoading variant="diff" label={t('artifacts.diff.loading')} className="p-2" />
        ) : entries.length === 0 ? (
          <div
            data-slot="artifact-diff-empty"
            className="flex flex-col items-center justify-center gap-2 py-12 text-center text-muted-foreground"
          >
            <FileDiff className="size-6 opacity-55" strokeWidth={1.6} aria-hidden="true" />
            <p className="text-[12.5px]">{t('artifacts.diff.empty')}</p>
          </div>
        ) : (
          <div className="space-y-3">
            {entries.map((entry, idx) => {
              const badge = getChangeBadgeStyle(entry.changeKind);
              const showSizeDelta = entry.fromBytes > 0 || entry.toBytes > 0;
              return (
                <article
                  key={`${entry.path}::${entry.blockIndex}::${idx}`}
                  data-slot="artifact-diff-entry"
                  data-change-kind={entry.changeKind}
                  className="overflow-hidden rounded-lg border border-border/80 bg-card"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/25 px-3 py-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          'inline-flex shrink-0 items-center rounded-sm px-1.5 py-0.5 text-[10.5px] font-medium leading-none',
                          badge.className,
                        )}
                      >
                        {t(badge.labelKey)}
                      </span>
                      <span className="truncate font-mono text-[12px] font-medium text-foreground select-text">
                        {entry.path}
                      </span>
                      {entry.sectionLabel ? (
                        <span
                          data-slot="artifact-diff-section-label"
                          className="rounded-sm bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
                        >
                          {entry.sectionLabel}
                        </span>
                      ) : null}
                    </div>

                    {showSizeDelta ? (
                      <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular">
                        {formatBytes(entry.fromBytes)} → {formatBytes(entry.toBytes)}
                      </span>
                    ) : null}
                  </div>

                  {entry.beforeExcerpt || entry.afterExcerpt ? (
                    <div className="divide-y divide-border/50">
                      {entry.beforeExcerpt ? (
                        <div className="bg-diff-del-bg/45 px-3 py-2">
                          <div className="mb-1 text-[10.5px] font-medium text-diff-del-fg">
                            {t('artifacts.diff.beforeLabel')}
                          </div>
                          <pre
                            data-slot="artifact-diff-before"
                            className="m-0 whitespace-pre-wrap break-words font-mono text-[length:var(--code-font-size)] leading-[1.6] text-foreground select-text"
                          >
                            {entry.beforeExcerpt}
                          </pre>
                        </div>
                      ) : null}

                      {entry.afterExcerpt ? (
                        <div className="bg-diff-add-bg/45 px-3 py-2">
                          <div className="mb-1 text-[10.5px] font-medium text-diff-add-fg">
                            {t('artifacts.diff.afterLabel')}
                          </div>
                          <pre
                            data-slot="artifact-diff-after"
                            className="m-0 whitespace-pre-wrap break-words font-mono text-[length:var(--code-font-size)] leading-[1.6] text-foreground select-text"
                          >
                            {entry.afterExcerpt}
                          </pre>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
ArtifactDiffView.displayName = 'ArtifactDiffView';
