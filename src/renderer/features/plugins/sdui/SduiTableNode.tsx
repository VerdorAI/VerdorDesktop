/**
 * `[Renderer]` SDUI `table` 声明式表格节点渲染器内部模块（本地过滤、列排序与游标分页，对应 `spec/0005`）。
 */

import * as React from 'react';
import { Search } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useSduiHostContext } from './primitives/context';
import { useSduiBlurTransition } from './primitives/SduiBlurTransition';
import type { SduiNodeProps } from './sduiStyles';

// ==============================
// 内部表格节点属性定义
// ==============================

/**
 * {@link SduiTableNode} 表格节点的渲染属性。
 *
 * @internal
 */
export interface SduiTableNodeProps extends SduiNodeProps {
  /** 由节点 `propsJson` 解析出的结构化配置对象（含列定义、初始行、游标等）。 */
  props: Record<string, unknown>;
}

// ==============================
// 内部表格节点渲染组件
// ==============================

/**
 * `[Renderer]` 渲染 SDUI `table` 节点，提供本地实时过滤、列排序、行点击派发与游标分页。
 *
 * @internal
 * @param tableProps - 表格节点渲染属性，详见 {@link SduiTableNodeProps}
 * @returns 包含搜索条、排序表头与行数据集的响应式表格组件
 */
export const SduiTableNode: React.FC<SduiTableNodeProps> = ({
  node,
  props,
  state,
  onAction,
}) => {
  const { t } = useAppTranslation('market');
  const { readonlyCompact = false } = useSduiHostContext();
  const [sortCol, setSortCol] = React.useState<string>('');
  const [sortAsc, setSortAsc] = React.useState<boolean>(true);
  const [filterText, setFilterText] = React.useState<string>('');

  const columns = Array.isArray(props.columns)
    ? (props.columns as Array<{ key: string; label?: string }>)
    : [];
  const stateRows = !readonlyCompact && node.stateKey && Array.isArray(state[node.stateKey])
    ? (state[node.stateKey] as Array<Record<string, unknown>>)
    : null;
  const rows = stateRows ?? (Array.isArray(props.rows) ? (props.rows as Array<Record<string, unknown>>) : []);
  const rowKey = typeof props.row_key === 'string' && props.row_key ? props.row_key : 'id';
  const nextCursor = readonlyCompact
    ? ''
    : (typeof state.__cursor === 'string' && state.__cursor) ||
      (typeof props.cursor === 'string' ? props.cursor : '');
  const hasMore = !readonlyCompact && Boolean(props.has_more || nextCursor);

  const effectiveColumns = readonlyCompact ? columns.slice(0, 4) : columns;
  const effectiveRows = readonlyCompact ? rows.slice(0, 10) : rows;

  const filteredRows = React.useMemo(() => {
    if (readonlyCompact) return effectiveRows;
    const q = filterText.trim().toLowerCase();
    let list = q
      ? effectiveRows.filter((r) =>
          Object.values(r).some((v) => String(v ?? '').toLowerCase().includes(q)),
        )
      : effectiveRows;
    if (sortCol) {
      list = [...list].sort((a, b) => {
        const av = String(a[sortCol] ?? '');
        const bv = String(b[sortCol] ?? '');
        return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av);
      });
    }
    return list;
  }, [effectiveRows, filterText, readonlyCompact, sortCol, sortAsc]);

  const tableSortBlurRef = useSduiBlurTransition<HTMLDivElement>(
    `${sortCol}:${sortAsc ? 'asc' : 'desc'}`,
    {
      enabled: !readonlyCompact,
      radiusPx: 2.2,
      yPx: 0,
      fromOpacity: 0.42,
      durationMs: 175,
    },
  );

  return (
    <div data-sdui-node={node.id} data-sdui-kind="table" className={readonlyCompact ? 'space-y-1' : 'space-y-2'}>
      {!readonlyCompact ? (
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder={t('plugins.sdui.tableFilterPlaceholder')}
              className="h-7 w-full rounded-md border border-input bg-background pl-7 pr-2 text-[12px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
          </div>
          <span className="font-mono text-[11px] text-muted-foreground">
            {t('plugins.sdui.tableRowsCount', { count: filteredRows.length })}
          </span>
        </div>
      ) : null}
      <div ref={tableSortBlurRef} className="overflow-x-auto rounded-lg border border-border">
        <table className={cn('w-full border-collapse text-left', readonlyCompact ? 'text-[11.5px]' : 'text-[12px]')}>
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              {effectiveColumns.map((col) => (
                <th
                  key={col.key}
                  className={cn(
                    'border-b border-border font-medium',
                    readonlyCompact ? 'px-2 py-1' : 'px-2.5 py-1.5',
                  )}
                >
                  {readonlyCompact ? (
                    <span>{col.label || col.key}</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (sortCol === col.key) {
                          setSortAsc((v) => !v);
                        } else {
                          setSortCol(col.key);
                          setSortAsc(true);
                        }
                      }}
                      className="inline-flex items-center gap-1 cursor-pointer hover:text-foreground"
                    >
                      <span>{col.label || col.key}</span>
                      {sortCol === col.key ? <span>{sortAsc ? '↑' : '↓'}</span> : null}
                    </button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filteredRows.map((row, idx) => {
              const keyVal = String(row[rowKey] ?? idx);
              const clickable = !readonlyCompact && Boolean(node.actionId);
              return (
                <tr
                  key={keyVal}
                  onClick={
                    clickable
                      ? () => {
                          onAction({
                            actionId: node.actionId!,
                            actionKind: node.actionKind || 'call_plugin_action',
                            payloadJson: JSON.stringify(row),
                          });
                        }
                      : undefined
                  }
                  className={cn(
                    'border-b border-border/60 last:border-b-0',
                    clickable && 'cursor-pointer hover:bg-accent/55',
                  )}
                >
                  {effectiveColumns.map((col) => (
                    <td
                      key={col.key}
                      className={cn(
                        'text-foreground/90',
                        readonlyCompact ? 'px-2 py-1 select-text' : 'px-2.5 py-1.5',
                      )}
                    >
                      {String(row[col.key] ?? '')}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {hasMore && node.actionId ? (
        <button
          type="button"
          data-sdui-load-more={node.id}
          onClick={() =>
            onAction({
              actionId: typeof props.load_more_action === 'string' ? props.load_more_action : node.actionId || 'load_more',
              actionKind: 'call_plugin_action',
              payloadJson: JSON.stringify({ cursor: nextCursor }),
              cursor: nextCursor,
            })
          }
          className="inline-flex h-7 items-center rounded-md border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground cursor-pointer hover:border-emphasis/50 hover:text-emphasis"
        >
          {t('plugins.sdui.loadMore')}
        </button>
      ) : null}
    </div>
  );
};
