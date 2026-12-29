/**
 * `[Renderer]` 独立插件窗口宿主轻壳（`plugin-window.html`）专用零重型依赖 SDUI 渲染器。
 *
 * @remarks
 * 承接 `design/0091` 与 `spec/0005`：
 * - 严格保持轻量化（零 `@codemirror/*`、`echarts`、`@pierre/diffs`、`@xterm/xterm`、`streamdown` 或主工作台 Store 混入），
 *   复用同一套 `safeExpr` 白名单表达式求值器、`sduiStyles` 语义样式令牌与 `SduiSpriteSheetNode` 序列帧原语；
 * - 注入只读脱敏 `$host` 上下文（`$host.activityState` / `$host.pendingApprovalCount` /
 *   `$host.runningSessionCount` / `$host.reducedMotion`），支持 `panel`、`overlay` 与无头 `popover` 轻壳原生渲染。
 */

import * as React from 'react';
import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import type {
  PluginSemanticSurface,
  PluginSemanticTone,
  PluginViewDocumentDto,
  PluginViewNodeDto,
} from '@shared/types/plugin';
import { cn } from '@/lib/utils';
import { evaluateSafeBool, interpolateSafeText } from '@/features/plugins/sdui/safeExpr';
import {
  SURFACE_CLASS,
  TONE_BADGE_CLASS,
  TONE_TEXT_CLASS,
  parseSduiProps,
  type SduiActionContext,
} from '@/features/plugins/sdui/sduiStyles';
import { SduiSpriteSheetNode } from '@/features/plugins/sdui/primitives/SduiSpriteSheetNode';
import type { PluginWindowShellStrings } from './strings';

// ==============================
// 导出轻壳 SDUI 渲染器属性与组件
// ==============================

/** 轻壳 SDUI 渲染器接收的宿主脱敏活动摘要。 */
export interface LightSduiHostActivity {
  readonly activityState: 'waiting' | 'failed' | 'review' | 'running' | 'idle';
  readonly pendingApprovalCount: number;
  readonly runningSessionCount: number;
  readonly reducedMotion: boolean;
}

/** {@link PluginWindowSduiRenderer} 属性契约。 */
export interface PluginWindowSduiRendererProps {
  readonly document: PluginViewDocumentDto;
  readonly state: Record<string, unknown>;
  readonly hostActivity: LightSduiHostActivity;
  readonly strings: PluginWindowShellStrings;
  readonly onStateChange: (stateKey: string, value: unknown) => void;
  readonly onAction: (action: SduiActionContext) => void;
  readonly transparent?: boolean;
  readonly className?: string;
}

/**
 * `[Renderer]` 独立插件窗口宿主轻壳专用 SDUI 声明式渲染器。
 */
export const PluginWindowSduiRenderer: React.FC<PluginWindowSduiRendererProps> = ({
  document,
  state,
  hostActivity,
  strings,
  onStateChange,
  onAction,
  transparent = false,
  className,
}) => {
  const effectiveState = React.useMemo<Record<string, unknown>>(
    () => ({
      ...state,
      $host: hostActivity,
    }),
    [hostActivity, state],
  );
  const isEdge = document.chromeMode === 'edge';

  return (
    <div
      data-slot="sdui-renderer"
      data-view-id={document.viewId}
      className={cn(
        transparent
          ? 'flex min-h-0 flex-1 flex-col bg-transparent'
          : isEdge
            ? 'flex min-h-0 min-w-0 flex-1 flex-col'
            : 'space-y-2.5',
        className,
      )}
    >
      {!transparent && (document.title || document.subtitle) ? (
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
        <LightSduiNode
          node={document.root}
          state={effectiveState}
          strings={strings}
          onStateChange={onStateChange}
          onAction={onAction}
        />
      ) : null}

      {(document.footerActions ?? []).length > 0 ? (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/75 pt-2">
          {(document.footerActions ?? []).map((act, idx) => (
            <LightSduiNode
              key={act.id || `footer-${idx}`}
              node={act}
              state={effectiveState}
              strings={strings}
              onStateChange={onStateChange}
              onAction={onAction}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
};
PluginWindowSduiRenderer.displayName = 'PluginWindowSduiRenderer';

// ==============================
// 私有轻量节点递归实现
// ==============================

interface LightSduiNodeProps {
  readonly node: PluginViewNodeDto;
  readonly state: Record<string, unknown>;
  readonly strings: PluginWindowShellStrings;
  readonly onStateChange: (stateKey: string, value: unknown) => void;
  readonly onAction: (action: SduiActionContext) => void;
}

const LightSduiNode: React.FC<LightSduiNodeProps> = ({
  node,
  state,
  strings,
  onStateChange,
  onAction,
}) => {
  const [collapsed, setCollapsed] = React.useState(false);
  const [selectOpen, setSelectOpen] = React.useState(false);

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
  const surfaceCls = surface === 'base' ? '' : SURFACE_CLASS[surface];

  const renderChildren = () =>
    children.map((child, idx) => (
      <LightSduiNode
        key={child.id || `${node.id}-ch-${idx}`}
        node={child}
        state={state}
        strings={strings}
        onStateChange={onStateChange}
        onAction={onAction}
      />
    ));

  switch (node.kind) {
    case 'sprite_sheet':
      return <SduiSpriteSheetNode node={node} state={state} onAction={onAction} />;

    case 'stack': {
      const direction = props.direction === 'row' ? 'row' : 'column';
      return (
        <div
          data-sdui-node={node.id}
          className={cn(
            'flex min-w-0',
            direction === 'row' ? 'flex-row flex-wrap items-center gap-2' : 'flex-col gap-2',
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
          className={cn('grid min-w-0 grid-cols-1 gap-2.5 sm:grid-cols-2', surfaceCls)}
        >
          {renderChildren()}
        </div>
      );

    case 'toolbar':
      return (
        <div
          data-sdui-node={node.id}
          className="flex flex-wrap items-center justify-between gap-1.5 border-b border-border/70 px-2.5 py-1.5"
        >
          {renderChildren()}
        </div>
      );

    case 'segmented': {
      const stateKey = node.stateKey || node.id;
      const val = String(state[stateKey] ?? '');
      const options = Array.isArray(props.options)
        ? (props.options as Array<{ value: string; label?: string }>)
        : [];
      const isBoxed =
        props.variant === 'boxed' ||
        props.variant === 'contained' ||
        props.tone === 'default' ||
        props.tone === 'bordered';
      const isInline = props.layout === 'inline' || props.fullWidth === false;
      return (
        <div
          data-sdui-node={node.id}
          data-sdui-kind="segmented"
          data-tone={isBoxed ? 'default' : 'flat'}
          data-layout={isInline ? 'inline' : 'adaptive'}
          role="tablist"
          className={cn(
            'min-w-0 flex-wrap items-center gap-0.5 select-none',
            isInline ? 'inline-flex' : 'flex w-full',
            isBoxed ? 'rounded-md border border-border bg-muted/45 p-0.5' : 'bg-transparent p-0',
          )}
        >
          {options.map((opt) => {
            const active = opt.value === val;
            return (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={disabled}
                onClick={() => {
                  onStateChange(stateKey, opt.value);
                  if (!node.clientOnly && node.actionId) {
                    onAction({
                      actionId: node.actionId,
                      actionKind: node.actionKind || 'call_plugin_action',
                      payloadJson: JSON.stringify({ value: opt.value, [stateKey]: opt.value }),
                    });
                  }
                }}
                className={cn(
                  'h-6 rounded-md px-2 text-[11.5px] font-medium whitespace-nowrap tx-fast cursor-pointer',
                  !isInline && 'flex-auto min-w-0',
                  active
                    ? isBoxed
                      ? 'bg-card text-foreground shadow-xs'
                      : 'bg-accent/85 text-foreground dark:bg-accent/90'
                    : 'text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground dark:hover:bg-foreground/[0.08]',
                )}
              >
                {opt.label || opt.value}
              </button>
            );
          })}
        </div>
      );
    }

    case 'tabs': {
      const stateKey = node.stateKey || `${node.id}_tab`;
      const activeId = String(state[stateKey] ?? children[0]?.id ?? '');
      const activeChild = children.find((c) => c.id === activeId) ?? children[0];
      return (
        <div data-sdui-node={node.id} className="space-y-2">
          <div className="flex flex-wrap items-center gap-1 border-b border-border/75 pb-1.5">
            {children.map((ch) => {
              const active = ch.id === activeChild?.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => onStateChange(stateKey, ch.id)}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-[11.5px] font-medium tx-fast cursor-pointer',
                    active
                      ? 'bg-accent text-foreground'
                      : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                  )}
                >
                  {interpolateSafeText(ch.label || ch.id, state)}
                </button>
              );
            })}
          </div>
          {activeChild ? (
            <LightSduiNode
              node={activeChild}
              state={state}
              strings={strings}
              onStateChange={onStateChange}
              onAction={onAction}
            />
          ) : null}
        </div>
      );
    }

    case 'scroll':
      return (
        <div
          data-sdui-node={node.id}
          className={cn('min-h-0 flex-1 overflow-y-auto pr-0.5', surfaceCls)}
        >
          {renderChildren()}
        </div>
      );

    case 'collapsible':
      return (
        <div data-sdui-node={node.id} className={cn('rounded-lg border border-border/80', surfaceCls)}>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="flex w-full items-center gap-1.5 px-2.5 py-2 text-left text-[12px] font-medium text-foreground cursor-pointer hover:bg-accent/40"
          >
            {collapsed ? (
              <ChevronRight className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
            ) : (
              <ChevronDown className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
            )}
            <span className="truncate">{label || text}</span>
          </button>
          {!collapsed ? <div className="space-y-2 border-t border-border/60 p-2.5">{renderChildren()}</div> : null}
        </div>
      );

    case 'divider':
      return <hr data-sdui-node={node.id} className="my-1 border-border/75" />;

    case 'text':
      return (
        <p
          data-sdui-node={node.id}
          className={cn('text-[12px] leading-relaxed select-text', TONE_TEXT_CLASS[tone], surfaceCls)}
        >
          {text || label}
        </p>
      );

    case 'markdown':
      return (
        <div
          data-sdui-node={node.id}
          className={cn(
            'whitespace-pre-wrap break-words text-[12px] leading-relaxed select-text',
            TONE_TEXT_CLASS[tone],
            surfaceCls,
          )}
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
            'inline-flex w-fit shrink-0 items-center rounded-md border px-2 py-0.5 text-[11px] font-medium leading-4',
            TONE_BADGE_CLASS[tone],
          )}
        >
          {text || label}
        </span>
      );

    case 'stat':
      return (
        <div
          data-sdui-node={node.id}
          className="rounded-lg border border-border/80 bg-card px-3 py-2"
        >
          <div className="truncate text-[11px] text-muted-foreground">{label}</div>
          <div className={cn('mt-1 font-mono text-[16px] font-semibold leading-none', TONE_TEXT_CLASS[tone])}>
            {text || String(props.value ?? '')}
          </div>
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
              <dd className="font-mono text-foreground select-text">
                {interpolateSafeText(item.value, state)}
              </dd>
            </React.Fragment>
          ))}
        </dl>
      );
    }

    case 'list': {
      const stateItems =
        node.stateKey && Array.isArray(state[node.stateKey])
          ? (state[node.stateKey] as Array<Record<string, unknown>>)
          : null;
      const items =
        stateItems ??
        (Array.isArray(props.items) ? (props.items as Array<Record<string, unknown>>) : []);
      const rowKey = typeof props.row_key === 'string' && props.row_key ? props.row_key : 'id';
      return (
        <div data-sdui-node={node.id} className="space-y-1.5">
          {label ? <div className="text-[11px] font-medium text-muted-foreground">{label}</div> : null}
          {items.length > 0
            ? items.map((item, idx) => {
                const itemId = String(item[rowKey] ?? idx);
                const itemTitle = String(item.title ?? item.label ?? itemId);
                const itemSubtitle = item.subtitle ? String(item.subtitle) : '';
                return (
                  <button
                    key={itemId}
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
                    className="flex w-full flex-col gap-0.5 rounded-lg border border-border/80 bg-card px-2.5 py-2 text-left tx-fast cursor-pointer hover:border-emphasis/40 hover:bg-accent/40"
                  >
                    <span className="truncate text-[12px] font-medium text-foreground">{itemTitle}</span>
                    {itemSubtitle ? (
                      <span className="truncate text-[11px] text-muted-foreground">{itemSubtitle}</span>
                    ) : null}
                  </button>
                );
              })
            : renderChildren()}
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
              <Copy className="size-3" strokeWidth={1.75} />
              <span>{strings.quoteAction}</span>
            </button>
          </div>
          <pre className="overflow-x-auto p-2.5 font-mono text-[11.5px] text-foreground select-text">
            {text}
          </pre>
        </div>
      );

    case 'progress': {
      const value = Number(props.value ?? (node.stateKey ? state[node.stateKey] : 0) ?? 0);
      const max = Math.max(1, Number(props.max ?? 100));
      const pct = Math.max(0, Math.min(100, Math.round((value / max) * 100)));
      return (
        <div data-sdui-node={node.id} className="space-y-1">
          {label ? (
            <div className="flex justify-between text-[11px] text-muted-foreground">
              <span>{label}</span>
              <span className="font-mono">{pct}%</span>
            </div>
          ) : null}
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary tx-fast" style={{ width: `${pct}%` }} />
          </div>
        </div>
      );
    }

    case 'empty':
      return (
        <div
          data-sdui-node={node.id}
          className="rounded-lg border border-dashed border-border/75 bg-muted/20 px-3 py-4 text-center text-[12px] text-muted-foreground"
        >
          {text || label || strings.emptyView}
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
            'inline-flex h-7 items-center justify-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium tx-fast cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
            tone === 'primary'
              ? 'border-primary bg-primary text-primary-foreground hover:opacity-90'
              : tone === 'destructive'
                ? 'border-destructive/40 bg-destructive/12 text-destructive hover:bg-destructive/20'
                : 'border-border bg-card text-foreground hover:border-emphasis/50 hover:text-emphasis',
          )}
        >
          <span className="truncate">{label || text || strings.executeAction}</span>
        </button>
      );

    case 'search':
    case 'input': {
      const stateKey = node.stateKey || node.id;
      const val = String(state[stateKey] ?? '');
      return (
        <label data-sdui-node={node.id} className="block space-y-1">
          {label ? <span className="text-[11px] text-muted-foreground">{label}</span> : null}
          <input
            type="text"
            disabled={disabled}
            value={val}
            placeholder={typeof props.placeholder === 'string' ? props.placeholder : ''}
            onChange={(e) => {
              const nextVal = e.target.value;
              onStateChange(stateKey, nextVal);
              if (!node.clientOnly && node.actionId) {
                onAction({
                  actionId: node.actionId,
                  actionKind: node.actionKind || 'call_plugin_action',
                  payloadJson: JSON.stringify({ value: nextVal, [stateKey]: nextVal }),
                });
              }
            }}
            className="h-7.5 w-full rounded-md border border-input bg-background px-2.5 text-[12px] text-foreground placeholder:text-muted-foreground focus:border-ring/70 focus:outline-none select-text"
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
      const selected = options.find((o) => o.value === val);
      return (
        <div data-sdui-node={node.id} className="relative space-y-1">
          {label ? <span className="block text-[11px] text-muted-foreground">{label}</span> : null}
          <button
            type="button"
            disabled={disabled}
            onClick={() => setSelectOpen((o) => !o)}
            className="flex h-7.5 w-full items-center justify-between gap-2 rounded-md border border-border bg-card px-2.5 text-[12px] text-foreground cursor-pointer hover:border-emphasis/45"
          >
            <span className="truncate">{selected?.label || selected?.value || strings.selectPlaceholder}</span>
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          </button>
          {selectOpen ? (
            <div className="popover-glass absolute left-0 right-0 top-full z-[var(--z-popover)] mt-1 max-h-48 overflow-y-auto rounded-lg border p-1">
              {options.map((opt) => {
                const active = opt.value === val;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setSelectOpen(false);
                      onStateChange(stateKey, opt.value);
                      if (!node.clientOnly && node.actionId) {
                        onAction({
                          actionId: node.actionId,
                          actionKind: node.actionKind || 'call_plugin_action',
                          payloadJson: JSON.stringify({ value: opt.value, [stateKey]: opt.value }),
                        });
                      }
                    }}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[12px] cursor-pointer',
                      active ? 'bg-accent font-medium text-foreground' : 'text-foreground/90 hover:bg-accent/55',
                    )}
                  >
                    <span className="truncate">{opt.label || opt.value}</span>
                    {active ? <Check className="size-3.5 text-emphasis" strokeWidth={1.75} /> : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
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
        <div data-sdui-node={node.id} className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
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
