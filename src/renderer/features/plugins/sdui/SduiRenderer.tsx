import * as React from 'react';
import { ChevronDown, ChevronRight, Copy, Search } from 'lucide-react';
import type {
  PluginSemanticSurface,
  PluginSemanticTone,
  PluginViewDocumentDto,
  PluginViewNodeDto,
} from '@shared/types/index';
import { cn } from '@/lib/utils';
import { evaluateSafeBool, interpolateSafeText } from './safeExpr';

export interface SduiActionContext {
  actionId: string;
  actionKind: string;
  payloadJson: string;
  cursor?: string;
}

export interface SduiRendererProps {
  document: PluginViewDocumentDto;
  state: Record<string, unknown>;
  onStateChange: (stateKey: string, value: unknown) => void;
  onAction: (action: SduiActionContext) => void;
  className?: string;
}

function parseProps(raw: string | undefined): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

const TONE_TEXT_CLASS: Record<PluginSemanticTone, string> = {
  default: 'text-foreground',
  primary: 'text-primary',
  muted: 'text-muted-foreground',
  destructive: 'text-destructive',
  amber: 'text-[var(--verdor-amber)]',
};

const TONE_BADGE_CLASS: Record<PluginSemanticTone, string> = {
  default: 'border-border bg-muted/60 text-foreground',
  primary: 'border-primary/25 bg-primary/12 text-primary',
  muted: 'border-border/70 bg-muted/40 text-muted-foreground',
  destructive: 'border-destructive/30 bg-destructive/12 text-destructive',
  amber: 'border-[var(--verdor-amber)]/30 bg-[var(--verdor-amber)]/12 text-[var(--verdor-amber)]',
};

const SURFACE_CLASS: Record<PluginSemanticSurface, string> = {
  base: 'bg-background',
  card: 'rounded-xl border border-border bg-card p-3',
  elevated: 'rounded-xl border border-border bg-popover p-3 shadow-sm',
};

interface SduiNodeProps {
  node: PluginViewNodeDto;
  state: Record<string, unknown>;
  onStateChange: (stateKey: string, value: unknown) => void;
  onAction: (action: SduiActionContext) => void;
}

const SduiTableNode: React.FC<SduiNodeProps & { props: Record<string, unknown> }> = ({
  node,
  props,
  state,
  onAction,
}) => {
  const [sortCol, setSortCol] = React.useState<string>('');
  const [sortAsc, setSortAsc] = React.useState<boolean>(true);
  const [filterText, setFilterText] = React.useState<string>('');

  const columns = Array.isArray(props.columns)
    ? (props.columns as Array<{ key: string; label?: string }>)
    : [];
  const stateRows = node.stateKey && Array.isArray(state[node.stateKey])
    ? (state[node.stateKey] as Array<Record<string, unknown>>)
    : null;
  const rows = stateRows ?? (Array.isArray(props.rows) ? (props.rows as Array<Record<string, unknown>>) : []);
  const rowKey = typeof props.row_key === 'string' && props.row_key ? props.row_key : 'id';
  const nextCursor =
    (typeof state.__cursor === 'string' && state.__cursor) ||
    (typeof props.cursor === 'string' ? props.cursor : '');
  const hasMore = Boolean(props.has_more || nextCursor);

  const filteredRows = React.useMemo(() => {
    const q = filterText.trim().toLowerCase();
    let list = q
      ? rows.filter((r) =>
          Object.values(r).some((v) => String(v ?? '').toLowerCase().includes(q)),
        )
      : rows;
    if (sortCol) {
      list = [...list].sort((a, b) => {
        const av = String(a[sortCol] ?? '');
        const bv = String(b[sortCol] ?? '');
        return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av);
      });
    }
    return list;
  }, [rows, filterText, sortCol, sortAsc]);

  return (
    <div data-sdui-node={node.id} data-sdui-kind="table" className="space-y-2">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="本地过滤表格…"
            className="h-7 w-full rounded-lg border border-input bg-background pl-7 pr-2 text-[12px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
          />
        </div>
        <span className="font-mono text-[11px] text-muted-foreground">{filteredRows.length} 行</span>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full border-collapse text-left text-[12px]">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              {columns.map((col) => (
                <th key={col.key} className="border-b border-border px-2.5 py-1.5 font-medium">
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
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filteredRows.map((row, idx) => {
              const keyVal = String(row[rowKey] ?? idx);
              return (
                <tr
                  key={keyVal}
                  onClick={() => {
                    if (node.actionId) {
                      onAction({
                        actionId: node.actionId,
                        actionKind: node.actionKind || 'call_plugin_action',
                        payloadJson: JSON.stringify(row),
                      });
                    }
                  }}
                  className={cn(
                    'border-b border-border/60 last:border-b-0',
                    node.actionId && 'cursor-pointer hover:bg-accent/55',
                  )}
                >
                  {columns.map((col) => (
                    <td key={col.key} className="px-2.5 py-1.5 text-foreground/90">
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
          className="inline-flex h-7 items-center rounded-lg border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground cursor-pointer hover:border-primary/50 hover:text-primary"
        >
          加载更多
        </button>
      ) : null}
    </div>
  );
};

const SduiNode: React.FC<SduiNodeProps> = ({ node, state, onStateChange, onAction }) => {
  const [localCollapsed, setLocalCollapsed] = React.useState(false);

  if (!evaluateSafeBool(node.visibleWhen, state, true)) {
    return null;
  }

  const disabled = evaluateSafeBool(node.disabledWhen, state, false);
  const props = parseProps(node.propsJson);
  const tone: PluginSemanticTone = node.tone ?? 'default';
  const surface: PluginSemanticSurface = node.surface ?? 'base';
  const label = interpolateSafeText(node.label, state);
  const text = interpolateSafeText(node.text, state);
  const children = node.children ?? [];

  const renderChildren = () =>
    children.map((child, idx) => (
      <SduiNode
        key={child.id || `${node.id}-ch-${idx}`}
        node={child}
        state={state}
        onStateChange={onStateChange}
        onAction={onAction}
      />
    ));

  const surfaceCls = surface !== 'base' ? SURFACE_CLASS[surface] : '';

  switch (node.kind) {
    case 'stack': {
      const dir = String(props.direction ?? 'col');
      return (
        <div
          data-sdui-node={node.id}
          data-sdui-kind="stack"
          className={cn(
            dir === 'row'
              ? 'flex flex-wrap items-center gap-2'
              : dir === 'grid'
                ? 'grid grid-cols-2 gap-2'
                : 'flex flex-col gap-2',
            surfaceCls,
          )}
        >
          {renderChildren()}
        </div>
      );
    }

    case 'split':
      return (
        <div
          data-sdui-node={node.id}
          data-sdui-kind="split"
          className={cn('grid grid-cols-1 gap-3 md:grid-cols-2', surfaceCls)}
        >
          {renderChildren()}
        </div>
      );

    case 'tabs': {
      const stateKey = node.stateKey || `${node.id}_tab`;
      const activeTab = String(state[stateKey] ?? children[0]?.id ?? '');
      return (
        <div data-sdui-node={node.id} data-sdui-kind="tabs" className={cn('space-y-2', surfaceCls)}>
          <div role="tablist" className="flex flex-wrap gap-1 border-b border-border pb-1.5">
            {children.map((tab) => {
              const selected = tab.id === activeTab;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-sdui-tab={tab.id}
                  onClick={() => onStateChange(stateKey, tab.id)}
                  className={cn(
                    'rounded-lg px-2.5 py-1 text-[12px] cursor-pointer tx-fast',
                    selected
                      ? 'bg-accent font-medium text-foreground'
                      : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                  )}
                >
                  {interpolateSafeText(tab.label || tab.id, state)}
                </button>
              );
            })}
          </div>
          {children
            .filter((tab) => tab.id === activeTab)
            .map((tab) => (
              <div key={tab.id} role="tabpanel">
                {(tab.children ?? []).map((c, i) => (
                  <SduiNode
                    key={c.id || `${tab.id}-${i}`}
                    node={c}
                    state={state}
                    onStateChange={onStateChange}
                    onAction={onAction}
                  />
                ))}
              </div>
            ))}
        </div>
      );
    }

    case 'scroll':
      return (
        <div
          data-sdui-node={node.id}
          data-sdui-kind="scroll"
          className={cn('max-h-72 overflow-y-auto pr-1', surfaceCls)}
        >
          {renderChildren()}
        </div>
      );

    case 'collapsible': {
      const stateKey = node.stateKey;
      const collapsed = stateKey ? Boolean(state[stateKey]) : localCollapsed;
      const toggle = () => {
        if (stateKey) {
          onStateChange(stateKey, !collapsed);
        } else {
          setLocalCollapsed((v) => !v);
        }
      };
      return (
        <div data-sdui-node={node.id} data-sdui-kind="collapsible" className={cn('rounded-xl border border-border bg-card', surfaceCls)}>
          <button
            type="button"
            onClick={toggle}
            className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-[12.5px] font-medium text-foreground cursor-pointer hover:bg-accent/40"
          >
            {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
            <span>{label || '展开/收起'}</span>
          </button>
          {!collapsed ? <div className="space-y-2 border-t border-border p-3">{renderChildren()}</div> : null}
        </div>
      );
    }

    case 'divider':
      return <hr data-sdui-node={node.id} className="border-border" />;

    case 'text':
      return (
        <p data-sdui-node={node.id} data-sdui-tone={tone} className={cn('text-[12.5px] leading-relaxed', TONE_TEXT_CLASS[tone])}>
          {text || label}
        </p>
      );

    case 'markdown':
      return (
        <div
          data-sdui-node={node.id}
          data-sdui-kind="markdown"
          className={cn('whitespace-pre-wrap text-[12.5px] leading-relaxed', TONE_TEXT_CLASS[tone], surfaceCls)}
        >
          {text}
        </div>
      );

    case 'badge':
      return (
        <span
          data-sdui-node={node.id}
          data-sdui-tone={tone}
          className={cn(
            'inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium',
            TONE_BADGE_CLASS[tone],
          )}
        >
          {text || label}
        </span>
      );

    case 'stat':
      return (
        <div data-sdui-node={node.id} className="rounded-xl border border-border bg-card p-3">
          <div className="text-[11px] text-muted-foreground">{label}</div>
          <div className={cn('mt-1 font-mono text-[18px] font-semibold', TONE_TEXT_CLASS[tone])}>
            {text || String(props.value ?? '')}
          </div>
          {typeof props.trend === 'string' && props.trend ? (
            <div className="mt-0.5 text-[11px] text-muted-foreground">{props.trend}</div>
          ) : null}
        </div>
      );

    case 'kv': {
      const entries = Array.isArray(props.items)
        ? (props.items as Array<{ key: string; value: string }>)
        : [{ key: label, value: text }];
      return (
        <dl data-sdui-node={node.id} className={cn('grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]', surfaceCls)}>
          {entries.map((item, idx) => (
            <React.Fragment key={`${item.key}-${idx}`}>
              <dt className="text-muted-foreground">{item.key}</dt>
              <dd className="font-mono text-foreground">{interpolateSafeText(item.value, state)}</dd>
            </React.Fragment>
          ))}
        </dl>
      );
    }

    case 'table':
      return <SduiTableNode node={node} props={props} state={state} onStateChange={onStateChange} onAction={onAction} />;

    case 'list': {
      const stateItems = node.stateKey && Array.isArray(state[node.stateKey])
        ? (state[node.stateKey] as Array<Record<string, unknown>>)
        : null;
      const items = stateItems ?? (Array.isArray(props.items) ? (props.items as Array<Record<string, unknown>>) : []);
      const rowKey = typeof props.row_key === 'string' && props.row_key ? props.row_key : 'id';
      const nextCursor =
        (typeof state.__cursor === 'string' && state.__cursor) ||
        (typeof props.cursor === 'string' ? props.cursor : '');
      return (
        <div data-sdui-node={node.id} data-sdui-kind="list" className="space-y-1.5">
          {items.map((item, idx) => (
            <button
              key={String(item[rowKey] ?? idx)}
              type="button"
              onClick={() => {
                if (node.actionId) {
                  onAction({
                    actionId: node.actionId,
                    actionKind: node.actionKind || 'call_plugin_action',
                    payloadJson: JSON.stringify(item),
                  });
                }
              }}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-left text-[12px] tx-fast cursor-pointer hover:border-primary/45 hover:bg-accent/40"
            >
              <span className="truncate font-medium text-foreground">
                {String(item.title ?? item.label ?? item[rowKey] ?? '')}
              </span>
              {item.subtitle || item.status ? (
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                  {String(item.subtitle ?? item.status)}
                </span>
              ) : null}
            </button>
          ))}
          {nextCursor && node.actionId ? (
            <button
              type="button"
              onClick={() =>
                onAction({
                  actionId: typeof props.load_more_action === 'string' ? props.load_more_action : node.actionId || 'load_more',
                  actionKind: 'call_plugin_action',
                  payloadJson: JSON.stringify({ cursor: nextCursor }),
                  cursor: nextCursor,
                })
              }
              className="inline-flex h-7 items-center rounded-lg border border-border bg-card px-2.5 text-[11.5px] text-foreground cursor-pointer hover:text-primary"
            >
              加载下一页
            </button>
          ) : null}
        </div>
      );
    }

    case 'code':
      return (
        <div data-sdui-node={node.id} className="overflow-hidden rounded-lg border border-border bg-muted/40">
          <div className="flex items-center justify-between border-b border-border px-2.5 py-1 text-[11px] text-muted-foreground">
            <span className="font-mono">{String(props.language ?? label ?? 'code')}</span>
            <button
              type="button"
              onClick={() =>
                onAction({
                  actionId: node.actionId || 'quote_code',
                  actionKind: 'compose_quote',
                  payloadJson: JSON.stringify({ text }),
                })
              }
              className="inline-flex items-center gap-1 cursor-pointer hover:text-foreground"
            >
              <Copy className="size-3" />
              <span>引用</span>
            </button>
          </div>
          <pre className="overflow-x-auto p-2.5 font-mono text-[11.5px] text-foreground">{text}</pre>
        </div>
      );

    case 'progress': {
      const value = Number(props.value ?? (node.stateKey ? state[node.stateKey] : 0) ?? 0);
      const max = Math.max(1, Number(props.max ?? 100));
      const pct = Math.max(0, Math.min(100, Math.round((value / max) * 100)));
      return (
        <div data-sdui-node={node.id} className="space-y-1">
          {label ? (
            <div className="flex justify-between text-[11.5px] text-muted-foreground">
              <span>{label}</span>
              <span className="font-mono">{pct}%</span>
            </div>
          ) : null}
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary tx-fast" style={{ width: `${pct}%` }} />
          </div>
        </div>
      );
    }

    case 'empty':
      return (
        <div data-sdui-node={node.id} className="rounded-xl border border-dashed border-border p-4 text-center text-[12px] text-muted-foreground">
          {text || label || '暂无数据'}
        </div>
      );

    case 'button':
      return (
        <button
          type="button"
          data-sdui-node={node.id}
          disabled={disabled}
          onClick={() =>
            onAction({
              actionId: node.actionId || node.id,
              actionKind: node.actionKind || 'call_plugin_action',
              payloadJson: node.actionPayloadJson || '{}',
            })
          }
          className={cn(
            'inline-flex h-7 items-center justify-center rounded-lg border px-2.5 text-[12px] font-medium tx-fast cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
            tone === 'primary'
              ? 'border-primary bg-primary text-primary-foreground hover:opacity-90'
              : tone === 'destructive'
                ? 'border-destructive/40 bg-destructive/12 text-destructive hover:bg-destructive/20'
                : 'border-border bg-card text-foreground hover:border-primary/50 hover:text-primary',
          )}
        >
          {label || text || '执行'}
        </button>
      );

    case 'input':
    case 'search': {
      const stateKey = node.stateKey || node.id;
      const val = String(state[stateKey] ?? '');
      return (
        <label data-sdui-node={node.id} className="block space-y-1">
          {label ? <span className="text-[11.5px] text-muted-foreground">{label}</span> : null}
          <input
            type={node.kind === 'search' ? 'search' : 'text'}
            disabled={disabled}
            value={val}
            placeholder={typeof props.placeholder === 'string' ? props.placeholder : ''}
            onChange={(e) => onStateChange(stateKey, e.target.value)}
            className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-[12px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
          />
        </label>
      );
    }

    case 'select': {
      const stateKey = node.stateKey || node.id;
      const val = String(state[stateKey] ?? '');
      const options = Array.isArray(props.options)
        ? (props.options as Array<{ value: string; label?: string }>)
        : [];
      return (
        <label data-sdui-node={node.id} className="block space-y-1">
          {label ? <span className="text-[11.5px] text-muted-foreground">{label}</span> : null}
          <select
            disabled={disabled}
            value={val}
            onChange={(e) => onStateChange(stateKey, e.target.value)}
            className="h-8 w-full rounded-lg border border-input bg-background px-2 text-[12px] text-foreground focus:border-primary focus:outline-none"
          >
            {options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label || opt.value}
              </option>
            ))}
          </select>
        </label>
      );
    }

    case 'checkbox':
    case 'switch': {
      const stateKey = node.stateKey || node.id;
      const checked = Boolean(state[stateKey]);
      return (
        <label data-sdui-node={node.id} className="inline-flex items-center gap-2 text-[12px] text-foreground cursor-pointer">
          <input
            type="checkbox"
            disabled={disabled}
            checked={checked}
            onChange={(e) => onStateChange(stateKey, e.target.checked)}
            className="size-3.5 rounded border-input accent-primary"
          />
          <span>{label || text}</span>
        </label>
      );
    }

    case 'action_bar':
      return (
        <div data-sdui-node={node.id} className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {renderChildren()}
        </div>
      );

    default:
      return (
        <div data-sdui-node={node.id} className="text-[12px] text-muted-foreground">
          {text || label}
          {renderChildren()}
        </div>
      );
  }
};

/**
 * Native React renderer for `ui.sdui@v1` ViewDocuments using semantic paper-ink tokens only.
 */
export const SduiRenderer: React.FC<SduiRendererProps> = ({
  document,
  state,
  onStateChange,
  onAction,
  className,
}) => {
  return (
    <div data-slot="sdui-renderer" data-view-id={document.viewId} className={cn('space-y-3', className)}>
      {document.title || document.subtitle ? (
        <div className="space-y-0.5">
          {document.title ? (
            <div className="text-[13px] font-semibold text-foreground">{document.title}</div>
          ) : null}
          {document.subtitle ? (
            <div className="text-[11.5px] text-muted-foreground">{document.subtitle}</div>
          ) : null}
        </div>
      ) : null}

      {document.root ? (
        <SduiNode
          node={document.root}
          state={state}
          onStateChange={onStateChange}
          onAction={onAction}
        />
      ) : null}

      {document.footerActions.length > 0 ? (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-2.5">
          {document.footerActions.map((act, idx) => (
            <SduiNode
              key={act.id || `footer-${idx}`}
              node={act}
              state={state}
              onStateChange={onStateChange}
              onAction={onAction}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
};
