/**
 * `[Renderer]` 项目管理画板「变更」视图组件（跨项目或单项目未提交改动清单与行内只读差异展开）。
 */

import * as React from 'react';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import type { RegisteredRepo__Output } from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { presentError } from '@/lib/presentError';
import { getVerdorClient } from '@/platform/runtime';
import type { WorkspaceAggregatedDiffItem } from './workspaceCanvasHelpers';

// ==============================
// 导出属性契约
// ==============================

/** {@link WorkspaceChangesView} 组件属性。 */
export interface WorkspaceChangesViewProps {
  readonly selectedRepo: RegisteredRepo__Output | null;
  readonly diffItems: readonly WorkspaceAggregatedDiffItem[];
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  /** 该工作区所属的设备节点 ID（定向路由 `getFileDiff`）。 */
  readonly nodeId?: string;
}

// ==============================
// 私有差异状态辅助
// ==============================

interface InlineDiffState {
  readonly loading: boolean;
  readonly content: string | null;
  readonly error: string | null;
  readonly truncated?: boolean;
  readonly isBinary?: boolean;
}

function normalizeStatusBadge(raw: string): { readonly code: string; readonly toneClass: string } {
  const upper = (raw || 'M').trim().toUpperCase();
  const code = upper[0] || 'M';
  if (code === 'A' || code === '?') {
    return { code: code === '?' ? 'A' : code, toneClass: 'text-diff-add-fg' };
  }
  if (code === 'D') {
    return { code, toneClass: 'text-diff-del-fg' };
  }
  return { code, toneClass: 'text-amber' };
}

// ==============================
// 导出变更视图组件
// ==============================

/**
 * `[Renderer]` 单项目或跨项目未提交改动清单；点击单行原地展开只读差异，严禁拉起右侧面板。
 */
export const WorkspaceChangesView: React.FC<WorkspaceChangesViewProps> = ({
  selectedRepo,
  diffItems,
  refreshing,
  onRefresh,
  nodeId,
}) => {
  const { t } = useAppTranslation('projects');
  const [expandedKeys, setExpandedKeys] = React.useState<Set<string>>(() => new Set());
  const [diffCache, setDiffCache] = React.useState<Record<string, InlineDiffState>>({});

  // 切换聚焦项目时收起旧展开项
  React.useEffect(() => {
    setExpandedKeys(new Set());
  }, [selectedRepo?.repoId]);

  const handleToggleRow = React.useCallback(
    async (item: WorkspaceAggregatedDiffItem, rowKey: string) => {
      const willExpand = !expandedKeys.has(rowKey);
      setExpandedKeys((prev) => {
        const next = new Set(prev);
        if (willExpand) next.add(rowKey);
        else next.delete(rowKey);
        return next;
      });
      if (!willExpand || diffCache[rowKey]?.content !== undefined) return;

      setDiffCache((prev) => ({
        ...prev,
        [rowKey]: { loading: true, content: null, error: null },
      }));
      try {
        const baseClient = getVerdorClient();
        const cleanNode = (nodeId ?? '').trim();
        const scopedClient =
          cleanNode && cleanNode !== 'default' && typeof baseClient.forNode === 'function'
            ? baseClient.forNode(cleanNode)
            : baseClient;
        if (typeof scopedClient.getFileDiff !== 'function') {
          throw new Error('当前连接暂不支持读取文件差异');
        }
        const resp = await scopedClient.getFileDiff({
          workspaceRoot: item.workdirPath,
          relativePath: item.change.path,
          staged: Boolean(item.change.staged),
          contextLines: 3,
          maxBytes: 65_536,
        });
        setDiffCache((prev) => ({
          ...prev,
          [rowKey]: {
            loading: false,
            content: resp.unifiedDiff || '',
            error: null,
            truncated: resp.truncated,
            isBinary: resp.isBinary,
          },
        }));
      } catch (err) {
        setDiffCache((prev) => ({
          ...prev,
          [rowKey]: {
            loading: false,
            content: null,
            error: presentError(err).message || t('changes.loadDiffFailed'),
          },
        }));
      }
    },
    [diffCache, expandedKeys, nodeId, t],
  );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 pb-10">
      <div className="mx-auto flex w-full max-w-[920px] flex-col gap-3">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <h3 className="truncate text-[13.5px] font-medium text-foreground">
              {selectedRepo ? t('changes.singleRepoTitle') : t('changes.multiRepoTitle')}
            </h3>
            <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground">
              {t('changes.fileCount', { count: diffItems.length })}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={refreshing}
            onClick={onRefresh}
            className="h-7 shrink-0 px-2 text-[12px] text-muted-foreground"
          >
            <RefreshCw
              className={cn('size-3.5', refreshing && 'animate-spin')}
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span>{refreshing ? t('common.refreshing') : t('common.refresh')}</span>
          </Button>
        </div>

        <div
          data-slot="workspace-changes-list"
          className="overflow-hidden rounded-xl border border-border/75 bg-card shadow-2xs divide-y divide-border/50"
        >
          {diffItems.length === 0 ? (
            <div className="px-5 py-10 text-center text-[13px] text-muted-foreground">
              {t('changes.empty')}
            </div>
          ) : (
            diffItems.map((item) => {
              const rowKey = `${item.workdirPath}::${item.change.path}::${item.change.staged ? 's' : 'u'}`;
              const expanded = expandedKeys.has(rowKey);
              const badge = normalizeStatusBadge(item.change.status);
              const plus = (item.change.additions || 0) + (item.change.stagedAdditions || 0);
              const minus = (item.change.deletions || 0) + (item.change.stagedDeletions || 0);
              const diffState = diffCache[rowKey];

              return (
                <div key={rowKey} className="flex flex-col">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => void handleToggleRow(item, rowKey)}
                    className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-left tx-fast hover:bg-accent/40"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {expanded ? (
                        <ChevronDown
                          className="size-3.5 shrink-0 text-muted-foreground"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      ) : (
                        <ChevronRight
                          className="size-3.5 shrink-0 text-muted-foreground"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      )}
                      <span
                        className={cn(
                          'w-3.5 shrink-0 text-center font-mono text-[11.5px] font-semibold',
                          badge.toneClass,
                        )}
                      >
                        {badge.code}
                      </span>
                      {!selectedRepo ? (
                        <span className="shrink-0 text-[11.5px] text-muted-foreground">
                          {item.repoName}
                        </span>
                      ) : null}
                      <span className="truncate select-text font-mono text-[12px] text-foreground">
                        {item.change.path}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-2 font-mono text-[11.5px]">
                      {plus > 0 ? <span className="text-diff-add-fg">+{plus}</span> : null}
                      {minus > 0 ? <span className="text-diff-del-fg">-{minus}</span> : null}
                    </div>
                  </button>

                  {expanded ? (
                    <div className="border-t border-border/50 bg-background/60 px-4 py-3">
                      {diffState?.loading ? (
                        <div className="text-[12px] text-muted-foreground">{t('changes.loadingDiff')}</div>
                      ) : diffState?.error ? (
                        <div className="text-[12px] text-destructive">{diffState.error}</div>
                      ) : diffState?.isBinary ? (
                        <div className="text-[12px] text-muted-foreground">
                          {t('changes.binaryFile')}
                        </div>
                      ) : diffState?.content ? (
                        <pre className="max-h-[320px] select-text overflow-auto rounded-lg border border-border/60 bg-card p-3 font-mono text-[11.5px] leading-relaxed text-foreground">
                          {diffState.content}
                        </pre>
                      ) : (
                        <div className="text-[12px] text-muted-foreground">{t('changes.emptyDiff')}</div>
                      )}
                      {diffState?.truncated ? (
                        <p className="mt-1.5 text-[11px] text-muted-foreground">
                          {t('changes.truncatedNotice')}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
WorkspaceChangesView.displayName = 'WorkspaceChangesView';
