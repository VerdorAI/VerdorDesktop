/**
 * `[Renderer]` 对话时间线插件动作卡专属的受限只读紧凑 SDUI 详情渲染器（`design/0097` §2.4）。
 *
 * @remarks
 * 执行双层纵深防御：
 * 1. 解析 `compactSduiJson` 时逐节点过 {@link normalizePluginViewNode}（兼容 `camelCase` / `snake_case`），
 *    仅放行 10 项只读白名单原语（`stack` / `divider` / `text` / `badge` / `kv`（含别名 `kv_list`）/
 *    `stat` / `progress` / `markdown` / `list` / `table`），限深度 `<= 3`、节点总数 `<= 24`；
 * 2. 强行剥离所有交互与数据拉取字段（`dataKey` / `actionId` / `actionKind` / `actionPayloadJson` /
 *    `stateKey` / `visibleWhen` / `disabledWhen` / `mermaidField`），并以 `pluginId: ''` + `readonlyCompact: true`
 *    的冻结 {@link SduiHostContext} 物理断网，杜绝时间线内隐式发起 `queryPluginData` 或渲染重型交互控件。
 */

import * as React from 'react';
import { normalizePluginViewNode, type PluginViewNodeDto } from '@shared/types/index';
import {
  SduiHostContext,
  SduiNode,
  type SduiHostContextValue,
} from '@/features/plugins/sdui';
import { cn } from '@/lib/utils';

// ==============================
// 导出白名单常量与只读清洗纯函数
// ==============================

/** 时间线折叠详情区允许渲染的 10 项只读 SDUI 原语白名单（对齐 `design/0097` §2.4）。 */
export const COMPACT_SDUI_ALLOWED_KINDS: ReadonlySet<string> = new Set([
  'stack',
  'divider',
  'text',
  'badge',
  'kv',
  'stat',
  'progress',
  'markdown',
  'list',
  'table',
]);

const MAX_COMPACT_SDUI_DEPTH = 3;
const MAX_COMPACT_SDUI_NODES = 24;
const MAX_COMPACT_LIST_ITEMS = 12;
const MAX_COMPACT_TABLE_COLS = 4;
const MAX_COMPACT_TABLE_ROWS = 10;

const EMPTY_SDUI_STATE: Record<string, unknown> = Object.freeze({});
const NOOP_STATE_CHANGE = () => {};
const NOOP_ACTION = () => false;

const COMPACT_READONLY_HOST_CONTEXT: SduiHostContextValue = Object.freeze({
  pluginId: '',
  workspaceRoot: '',
  sessionId: '',
  viewId: '',
  slot: 'compact',
  paneIdx: 0,
  edgeChrome: false,
  isSlotVisible: true,
  isRefreshing: false,
  isInlineEditing: false,
  readonlyCompact: true,
});

// ==============================
// 私有递归清洗辅助
// ==============================

function sanitizeCompactPropsJson(kind: string, rawPropsJson: string | undefined): string {
  if (!rawPropsJson || !rawPropsJson.trim()) return '{}';
  try {
    const parsed = JSON.parse(rawPropsJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return '{}';
    }
    const clean: Record<string, unknown> = { ...(parsed as Record<string, unknown>) };
    delete clean.mermaidField;
    delete clean.dataParams;
    delete clean.load_more_action;
    delete clean.cursor;
    delete clean.has_more;

    if (kind === 'stack') {
      const rawDir = String(clean.direction ?? 'col').trim().toLowerCase();
      clean.direction =
        rawDir === 'row' || rawDir === 'horizontal' ? 'row' : 'col';
    } else if (kind === 'list' && Array.isArray(clean.items)) {
      clean.items = clean.items.slice(0, MAX_COMPACT_LIST_ITEMS);
    } else if (kind === 'table') {
      if (Array.isArray(clean.columns)) {
        clean.columns = clean.columns.slice(0, MAX_COMPACT_TABLE_COLS);
      }
      if (Array.isArray(clean.rows)) {
        clean.rows = clean.rows.slice(0, MAX_COMPACT_TABLE_ROWS);
      }
    }
    return JSON.stringify(clean);
  } catch {
    return '{}';
  }
}

function sanitizeNodeRecursive(
  raw: unknown,
  depth: number,
  budget: { count: number },
): PluginViewNodeDto | null {
  if (depth > MAX_COMPACT_SDUI_DEPTH || budget.count >= MAX_COMPACT_SDUI_NODES) {
    return null;
  }
  const normalized = normalizePluginViewNode(raw);
  if (!normalized) return null;

  const rawKind = normalized.kind.trim().toLowerCase();
  const canonicalKind = rawKind === 'kv_list' ? 'kv' : rawKind;
  if (!COMPACT_SDUI_ALLOWED_KINDS.has(canonicalKind)) {
    return null;
  }

  budget.count += 1;

  let sanitizedChildren: PluginViewNodeDto[] | undefined;
  if (
    (canonicalKind === 'stack' || canonicalKind === 'list') &&
    Array.isArray(normalized.children) &&
    normalized.children.length > 0 &&
    depth < MAX_COMPACT_SDUI_DEPTH
  ) {
    const out: PluginViewNodeDto[] = [];
    const maxChildren = canonicalKind === 'list' ? MAX_COMPACT_LIST_ITEMS : Number.POSITIVE_INFINITY;
    for (const child of normalized.children) {
      if (budget.count >= MAX_COMPACT_SDUI_NODES || out.length >= maxChildren) break;
      const cleanChild = sanitizeNodeRecursive(child, depth + 1, budget);
      if (cleanChild) out.push(cleanChild);
    }
    if (out.length > 0) {
      sanitizedChildren = out;
    }
  }

  return {
    id: normalized.id || `compact-${budget.count}`,
    kind: canonicalKind,
    label: normalized.label,
    text: normalized.text,
    tone: normalized.tone,
    surface: normalized.surface,
    stateKey: '',
    visibleWhen: '',
    disabledWhen: '',
    actionId: '',
    actionKind: '',
    actionPayloadJson: '',
    dataKey: '',
    propsJson: sanitizeCompactPropsJson(canonicalKind, normalized.propsJson),
    ...(sanitizedChildren ? { children: sanitizedChildren } : {}),
  };
}

/**
 * 解析并二次清洗 `PluginToolDetail.compactSduiJson` 为只读紧凑 {@link PluginViewNodeDto} 数组。
 *
 * @param compactSduiJson - Daemon 清洗编码后的紧凑 SDUI JSON 串（支持节点数组或单根节点）
 * @returns 通过白名单与配额清洗的安全节点列表；解析失败或为空时返回空数组
 */
export function sanitizeCompactTimelineSduiNodes(
  compactSduiJson: string | null | undefined,
): PluginViewNodeDto[] {
  const trimmed = (compactSduiJson ?? '').trim();
  if (!trimmed) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }

  const rawList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
      ? [parsed]
      : [];
  if (rawList.length === 0) return [];

  const budget = { count: 0 };
  const result: PluginViewNodeDto[] = [];
  for (const item of rawList) {
    if (budget.count >= MAX_COMPACT_SDUI_NODES) break;
    const clean = sanitizeNodeRecursive(item, 1, budget);
    if (clean) result.push(clean);
  }
  return result;
}

// ==============================
// 导出只读紧凑 SDUI 渲染组件
// ==============================

/** {@link CompactTimelineSdui} 组件输入属性。 */
export interface CompactTimelineSduiProps {
  /** 待渲染的 `compactSduiJson` 载荷字符串（亦可直接传入已清洗节点数组以避免重复解析）。 */
  readonly compactSduiJson?: string;
  /** 可选由父组件预先清洗好的只读节点列表。 */
  readonly nodes?: readonly PluginViewNodeDto[];
  /** 附加到根滚动容器的样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 对话时间线折叠区专用的物理断网、零交互按钮只读紧凑 SDUI 详情渲染组件。
 */
export const CompactTimelineSdui: React.FC<CompactTimelineSduiProps> = React.memo(
  function CompactTimelineSdui({ compactSduiJson, nodes: preSanitizedNodes, className }) {
    const nodes = React.useMemo(
      () => preSanitizedNodes ?? sanitizeCompactTimelineSduiNodes(compactSduiJson),
      [compactSduiJson, preSanitizedNodes],
    );

    if (nodes.length === 0) return null;

    return (
      <div
        data-slot="compact-timeline-sdui"
        className={cn(
          'mt-1.5 max-h-[280px] space-y-1.5 overflow-y-auto rounded-lg border border-border/70 bg-muted/25 px-2.5 py-2 select-text',
          className,
        )}
      >
        <SduiHostContext.Provider value={COMPACT_READONLY_HOST_CONTEXT}>
          {nodes.map((node, idx) => (
            <SduiNode
              key={node.id || `compact-sdui-${idx}`}
              node={node}
              state={EMPTY_SDUI_STATE}
              onStateChange={NOOP_STATE_CHANGE}
              onAction={NOOP_ACTION}
            />
          ))}
        </SduiHostContext.Provider>
      </div>
    );
  },
);
CompactTimelineSdui.displayName = 'CompactTimelineSdui';
