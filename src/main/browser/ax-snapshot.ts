/**
 * `[Main]` 基于 CDP Accessibility Tree 的紧凑语义快照编译器（`design/0061`）。
 *
 * @remarks
 * 将 Chromium `Accessibility.getFullAXTree` 节点压缩为带代次句柄（`e1@<epoch>`）的
 * 紧凑结构化文本，同时严格脱敏密码/敏感字段并控制输出长度上限（默认 250 节点 / 12,000 字符）。
 */

// ==============================
// 导出快照类型与纯编译器
// ==============================

/** CDP `Accessibility.getFullAXTree` 返回的单个无障碍节点子集。 */
export interface CdpAXNode {
  readonly nodeId: string;
  readonly ignored?: boolean;
  readonly ignoredReasons?: ReadonlyArray<{ readonly name: string }>;
  readonly role?: { readonly value?: string };
  readonly name?: { readonly value?: string };
  readonly value?: { readonly value?: string };
  readonly description?: { readonly value?: string };
  readonly backendDOMNodeId?: number;
  readonly childIds?: readonly string[];
  readonly properties?: ReadonlyArray<{
    readonly name: string;
    readonly value?: { readonly value?: unknown };
  }>;
}

/** 单个可交互元素代次句柄到后端 DOM 节点的映射条目。 */
export interface AXRefTarget {
  readonly ref: string;
  readonly epoch: number;
  readonly backendDOMNodeId: number;
  readonly role: string;
  readonly name: string;
}

/** 局部可滚动容器的实时滚动偏移元数据（`design/0090`）。 */
export interface AXScrollableNodeMeta {
  readonly scrollTop: number;
  readonly maxScrollTop: number;
  readonly scrollLeft: number;
  readonly maxScrollLeft: number;
}

/** 快照编译参数。 */
export interface AXSnapshotOptions {
  readonly snapshotEpoch: number;
  readonly interactiveOnly?: boolean;
  readonly maxNodes?: number;
  readonly maxChars?: number;
  /** 可选：限定允许纳入快照的 `backendDOMNodeId` 集合（用于 `scope_selector` 或 `viewport_only` 裁剪）。 */
  readonly allowedBackendNodeIds?: ReadonlySet<number>;
  /** 可选：页面内检测到的局部可滚动容器表（以 `backendDOMNodeId` 为键），为其分配 `ref` 并标注 `(scrollable)`。 */
  readonly scrollableNodes?: ReadonlyMap<number, AXScrollableNodeMeta>;
}

/** 快照编译结果。 */
export interface AXSnapshotResult {
  readonly text: string;
  readonly snapshotEpoch: number;
  readonly nodeCount: number;
  readonly truncated: boolean;
  readonly refs: ReadonlyMap<string, AXRefTarget>;
}

const DEFAULT_MAX_NODES = 250;
const DEFAULT_MAX_CHARS = 12_000;

const INTERACTIVE_ROLES = new Set<string>([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'option',
  'checkbox',
  'radio',
  'switch',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'slider',
  'spinbutton',
  'treeitem',
]);

const STRUCTURAL_ROLES = new Set<string>([
  'RootWebArea',
  'WebArea',
  'heading',
  'main',
  'navigation',
  'banner',
  'contentinfo',
  'dialog',
  'alertdialog',
  'alert',
  'status',
  'form',
  'region',
  'article',
  'list',
  'listitem',
  'table',
  'row',
  'cell',
  'columnheader',
  'img',
  'StaticText',
]);

/**
 * 将 CDP `Accessibility.getFullAXTree` 节点列表编译为面向大模型的紧凑语义树。
 */
export function compileAXTreeNodes(
  nodes: readonly CdpAXNode[],
  options: AXSnapshotOptions,
): AXSnapshotResult {
  const interactiveOnly = options.interactiveOnly ?? true;
  const maxNodes = Math.max(10, Math.min(options.maxNodes ?? DEFAULT_MAX_NODES, 500));
  const maxChars = Math.max(1000, Math.min(options.maxChars ?? DEFAULT_MAX_CHARS, 24_000));
  const epoch = options.snapshotEpoch;
  const allowedSet = options.allowedBackendNodeIds;
  const scrollableMap = options.scrollableNodes;

  const byId = new Map<string, CdpAXNode>();
  for (const node of nodes) {
    if (node?.nodeId) byId.set(node.nodeId, node);
  }

  const root = nodes[0];
  if (!root) {
    return {
      text: '(empty accessibility tree)',
      snapshotEpoch: epoch,
      nodeCount: 0,
      truncated: false,
      refs: new Map(),
    };
  }

  // 若启用了 allowedBackendNodeIds（如 scope_selector 子树限定），预计算包含匹配后代的可达分支，避免剪断祖先路径。
  let branchHasAllowed: Set<string> | null = null;
  if (allowedSet) {
    branchHasAllowed = new Set<string>();
    const preVisited = new Set<string>();
    const markAllowed = (nodeId: string): boolean => {
      if (preVisited.has(nodeId)) return branchHasAllowed!.has(nodeId);
      preVisited.add(nodeId);
      const node = byId.get(nodeId);
      if (!node) return false;
      let hit =
        typeof node.backendDOMNodeId === 'number' && allowedSet.has(node.backendDOMNodeId);
      if (Array.isArray(node.childIds)) {
        for (const childId of node.childIds) {
          if (markAllowed(childId)) hit = true;
        }
      }
      if (hit) branchHasAllowed!.add(nodeId);
      return hit;
    };
    markAllowed(root.nodeId);
  }

  const lines: string[] = [];
  const refs = new Map<string, AXRefTarget>();
  let refSeq = 0;
  let totalChars = 0;
  let truncated = false;
  const visited = new Set<string>();

  const appendLine = (line: string): boolean => {
    if (lines.length >= maxNodes || totalChars + line.length + 1 > maxChars) {
      truncated = true;
      return false;
    }
    lines.push(line);
    totalChars += line.length + 1;
    return true;
  };

  const walk = (nodeId: string, depth: number): void => {
    if (truncated || visited.has(nodeId)) return;
    visited.add(nodeId);
    if (branchHasAllowed && !branchHasAllowed.has(nodeId)) return;
    const node = byId.get(nodeId);
    if (!node) return;

    // CDP 不携带 DOM data 属性。光幕宿主声明了 inert = true（对应 inertElement / inertSubtree），
    // 严格仅剪除 inert 忽略子树，避免误杀旧站点 aria-hidden 容器下 Blink 焦点恢复的可交互控件。
    if (
      node.ignored &&
      node.ignoredReasons?.some(({ name }) => name === 'inertElement' || name === 'inertSubtree')
    ) {
      return;
    }

    const backendId = typeof node.backendDOMNodeId === 'number' ? node.backendDOMNodeId : 0;
    const isDirectlyAllowed = !allowedSet || (backendId > 0 && allowedSet.has(backendId));
    const scrollMeta = backendId > 0 ? scrollableMap?.get(backendId) : undefined;
    const isScrollableContainer = Boolean(scrollMeta);

    const rawRole = String(node.role?.value ?? '').trim();
    const role =
      isScrollableContainer && (!rawRole || rawRole === 'generic' || rawRole === 'none')
        ? 'scrollable-region'
        : rawRole;
    const rawName = sanitizeInlineText(String(node.name?.value ?? ''), 140);
    const isInteractive = INTERACTIVE_ROLES.has(rawRole);
    const isHeadingOrLandmark =
      rawRole === 'heading' ||
      rawRole === 'dialog' ||
      rawRole === 'alertdialog' ||
      rawRole === 'alert';
    const includeNode =
      isDirectlyAllowed &&
      (!node.ignored || isScrollableContainer) &&
      role !== '' &&
      role !== 'none' &&
      role !== 'generic' &&
      role !== 'InlineTextBox' &&
      (isInteractive ||
        isScrollableContainer ||
        isHeadingOrLandmark ||
        (!interactiveOnly && (STRUCTURAL_ROLES.has(rawRole) || rawName !== '')));

    let nextDepth = depth;
    if (includeNode) {
      const indent = '  '.repeat(Math.min(depth, 8));
      let refTag = '';
      if ((isInteractive || isScrollableContainer) && backendId > 0) {
        refSeq += 1;
        const ref = `e${refSeq}@${epoch}`;
        refs.set(ref, {
          ref,
          epoch,
          backendDOMNodeId: backendId,
          role,
          name: rawName,
        });
        refTag = ` [${ref}]`;
      }

      const attrs: string[] = [];
      if (rawName) attrs.push(`"${rawName}"`);

      const redactedValue = extractSafeNodeValue(node, rawRole, rawName);
      if (redactedValue !== undefined) {
        attrs.push(`value="${redactedValue}"`);
      }
      const states = extractCompactStates(node);
      if (scrollMeta) {
        const parts: string[] = ['scrollable'];
        if (scrollMeta.maxScrollTop > 0) {
          parts.push(`y=${Math.round(scrollMeta.scrollTop)}/${Math.round(scrollMeta.maxScrollTop)}`);
        }
        if (scrollMeta.maxScrollLeft > 0) {
          parts.push(`x=${Math.round(scrollMeta.scrollLeft)}/${Math.round(scrollMeta.maxScrollLeft)}`);
        }
        states.push(parts.join(' '));
      }
      if (states.length > 0) {
        attrs.push(`(${states.join(', ')})`);
      }

      const rendered = `${indent}- ${role}${refTag}${attrs.length > 0 ? ' ' + attrs.join(' ') : ''}`;
      if (!appendLine(rendered)) return;
      nextDepth = depth + 1;
    }

    if (Array.isArray(node.childIds)) {
      for (const childId of node.childIds) {
        walk(childId, nextDepth);
        if (truncated) return;
      }
    }
  };

  walk(root.nodeId, 0);

  if (truncated) {
    lines.push('... [snapshot truncated; narrow query or scroll viewport]');
  }

  return {
    text: lines.join('\n') || '(no matching accessibility nodes)',
    snapshotEpoch: epoch,
    nodeCount: lines.length,
    truncated,
    refs,
  };
}

/** 校验代次句柄格式并返回解析后的代次号。 */
export function parseRefEpoch(ref: string): number | null {
  const match = /^e\d+@(\d+)$/.exec(ref.trim());
  if (!match) return null;
  const epoch = Number(match[1]);
  return Number.isSafeInteger(epoch) && epoch > 0 ? epoch : null;
}

// ==============================
// 私有脱敏与节点属性提取辅助
// ==============================

function sanitizeInlineText(raw: string, maxLen: number): string {
  const compact = raw.replace(/\s+/g, ' ').trim();
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, maxLen - 1)}…`;
}

function isSensitiveInput(node: CdpAXNode, role: string, name: string): boolean {
  if (role !== 'textbox' && role !== 'searchbox') return false;
  const lowerName = name.toLowerCase();
  if (
    lowerName.includes('password') ||
    lowerName.includes('passwd') ||
    lowerName.includes('passcode') ||
    lowerName.includes('secret') ||
    lowerName.includes('token') ||
    lowerName.includes('密码') ||
    lowerName.includes('口令')
  ) {
    return true;
  }
  if (Array.isArray(node.properties)) {
    for (const prop of node.properties) {
      if (prop.name === 'protected' && prop.value?.value === true) return true;
      if (prop.name === 'autocomplete' && String(prop.value?.value ?? '').includes('password')) {
        return true;
      }
    }
  }
  return false;
}

function extractSafeNodeValue(node: CdpAXNode, role: string, name: string): string | undefined {
  const rawVal = node.value?.value;
  if (rawVal === undefined || rawVal === null) return undefined;
  const text = String(rawVal);
  if (text === '') return undefined;
  if (isSensitiveInput(node, role, name)) return '[REDACTED]';
  return sanitizeInlineText(text, 80);
}

function extractCompactStates(node: CdpAXNode): string[] {
  if (!Array.isArray(node.properties)) return [];
  const states: string[] = [];
  for (const prop of node.properties) {
    const val = prop.value?.value;
    if (prop.name === 'disabled' && val === true) states.push('disabled');
    else if (prop.name === 'checked' && val === 'true') states.push('checked');
    else if (prop.name === 'selected' && val === true) states.push('selected');
    else if (prop.name === 'expanded' && typeof val === 'boolean') {
      states.push(val ? 'expanded' : 'collapsed');
    } else if (prop.name === 'focused' && val === true) states.push('focused');
    else if (prop.name === 'required' && val === true) states.push('required');
  }
  return states;
}
