import * as React from 'react';
import { ChevronDown, ChevronRight, Copy } from 'lucide-react';
import type { PluginSemanticSurface, PluginSemanticTone } from '@shared/types/index';
import { VerdorMarkdown } from '@/components/markdown';
import { cn } from '@/lib/utils';
import { evaluateSafeBool, interpolateSafeText } from './safeExpr';
import { SduiTableNode } from './SduiTableNode';
import {
  SURFACE_CLASS,
  TONE_BADGE_CLASS,
  TONE_TEXT_CLASS,
  parseSduiProps,
  type SduiNodeProps,
} from './sduiStyles';

// ==============================
// 内部递归节点渲染组件
// ==============================

/**
 * `[Renderer]` 递归渲染单个 `ui.sdui@v1` 声明式视图节点。
 *
 * @remarks
 * - **安全条件裁剪**：依据 {@link evaluateSafeBool} 评估 `visibleWhen` 与 `disabledWhen`，
 *   动态控制显隐与禁用态；文本插值通过 {@link interpolateSafeText} 在白名单下展开；
 * - **支持节点类别**：容器类（`stack` / `split` / `tabs` / `scroll` / `collapsible` / `action_bar`）、
 *   展示类（`divider` / `text` / `markdown` / `badge` / `stat` / `kv` / `table` / `list` / `code` /
 *   `progress` / `empty`）与表单交互类（`button` / `input` / `search` / `select` / `checkbox` / `switch`）；
 * - **未知节点降级**：遇到未定义 `kind` 时安全回退为文本与子节点容器，避免渲染崩溃。
 *
 * @internal
 * @param nodeProps - 节点渲染属性，详见 {@link SduiNodeProps}
 * @returns 对应语义的原生 React 元素；当 `visibleWhen` 求值为 `false` 时返回 `null`
 */
export const SduiNode: React.FC<SduiNodeProps> = ({ node, state, onStateChange, onAction }) => {
  const [localCollapsed, setLocalCollapsed] = React.useState(false);

  if (!evaluateSafeBool(node.visibleWhen, state, true)) {
    return null;
  }

  const disabled = evaluateSafeBool(node.disabledWhen, state, false);
  const props = parseSduiProps(node.propsJson);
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
                    'rounded-md px-2.5 py-1 text-[12px] cursor-pointer tx-fast',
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
        <div data-sdui-node={node.id} data-sdui-kind="collapsible" className={cn('rounded-lg border border-border bg-card', surfaceCls)}>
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
          className={cn(TONE_TEXT_CLASS[tone], surfaceCls)}
        >
          <VerdorMarkdown profile="plugin-sdui" content={text} />
        </div>
      );

    case 'badge':
      return (
        <span
          data-sdui-node={node.id}
          data-sdui-tone={tone}
          className={cn(
            'inline-flex items-center rounded-sm border px-1.5 py-0.5 text-[11px] font-medium',
            TONE_BADGE_CLASS[tone],
          )}
        >
          {text || label}
        </span>
      );

    case 'stat':
      return (
        <div data-sdui-node={node.id} className="rounded-lg border border-border bg-card p-3">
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
              className="flex w-full items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2 text-left text-[12px] tx-fast cursor-pointer hover:border-primary/45 hover:bg-accent/40"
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
              className="inline-flex h-7 items-center rounded-md border border-border bg-card px-2.5 text-[11.5px] text-foreground cursor-pointer hover:text-primary"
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
        <div data-sdui-node={node.id} className="rounded-lg border border-dashed border-border p-4 text-center text-[12px] text-muted-foreground">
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
            'inline-flex h-7 items-center justify-center rounded-md border px-2.5 text-[12px] font-medium tx-fast cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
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
            className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-[12px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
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
            className="h-8 w-full rounded-md border border-input bg-background px-2 text-[12px] text-foreground focus:border-primary focus:outline-none"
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
