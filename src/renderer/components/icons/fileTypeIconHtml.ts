/**
 * `[Renderer]` 基于 `@react-symbols/icons` 网关的无 `react-dom/server` SVG 字符串序列化工具。
 *
 * @remarks
 * 面向 `contentEditable` 原生 DOM 节点（如输入舱行内原子芯片 `composer-chip`），
 * 复用 {@link fileTypeIconRegistry} 与 {@link fileTypeIconResolver} 唯一真源同步生成
 * 与 {@link FileTypeColorIcon} / {@link FolderTypeColorIcon} 完全一致的多色文件/目录 SVG 图标，
 * 并在命中 Tier 2 长尾图标时支持异步就地热更新，彻底消除输入舱与消息正文图标不一致的问题。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  getFallbackFileSymbol,
  getFallbackFolderSymbol,
  getSyncFileSymbol,
  getSyncFolderSymbol,
  isTier2FileSymbolKey,
  isTier2FolderSymbolKey,
  loadTier2FileSymbol,
  loadTier2FolderSymbol,
  type ResolvedSymbolIconEntry,
  type SymbolSvgComponent,
} from './fileTypeIconRegistry';
import {
  resolveFileTypeSymbolKey,
  resolveFolderSymbolKey,
  type SymbolFileIconKey,
  type SymbolFolderIconKey,
} from './fileTypeIconResolver';

// ==============================
// 导出符号路径提取与 SVG 渲染结果契约
// ==============================

/** 同步文件/目录符号图标 HTML 渲染结果。 */
export interface RenderedSymbolSvgHtml {
  /** 可直接写入芯片前导容器的纯净 `<svg ...>` HTML 字符串。 */
  readonly html: string;
  /** 解析后的规范符号键名（如 `'markdown'`、`'ts'`、`'folder-src'`）。 */
  readonly symbolKey: string;
  /** 是否属于尚未加载的 Tier 2 长尾图标（需在真实 DOM 中异步补齐）。 */
  readonly isPendingTier2: boolean;
}

const LIGHT_CONTRAST_SVG_CLASS =
  'drop-shadow-[0_0_0.5px_rgba(0,0,0,0.24)] dark:drop-shadow-none';

const SVG_ATTR_NAME_MAP: Readonly<Record<string, string>> = Object.freeze({
  className: 'class',
  strokeWidth: 'stroke-width',
  strokeLinecap: 'stroke-linecap',
  strokeLinejoin: 'stroke-linejoin',
  strokeMiterlimit: 'stroke-miterlimit',
  strokeDasharray: 'stroke-dasharray',
  strokeDashoffset: 'stroke-dashoffset',
  strokeOpacity: 'stroke-opacity',
  fillRule: 'fill-rule',
  clipRule: 'clip-rule',
  clipPath: 'clip-path',
  fillOpacity: 'fill-opacity',
  stopColor: 'stop-color',
  stopOpacity: 'stop-opacity',
  gradientUnits: 'gradient-units',
  gradientTransform: 'gradient-transform',
  xlinkHref: 'xlink:href',
  xmlnsXlink: 'xmlns:xlink',
  colorInterpolationFilters: 'color-interpolation-filters',
  floodOpacity: 'flood-opacity',
  floodColor: 'flood-color',
});

// ==============================
// 私有 React SVG 节点序列化辅助
// ==============================

function escapeAttrValue(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function toSvgAttributeName(propName: string): string | null {
  if (
    propName === 'children' ||
    propName === 'key' ||
    propName === 'ref' ||
    propName === 'dangerouslySetInnerHTML'
  ) {
    return null;
  }
  if (propName.startsWith('on') && propName.length > 2 && propName[2] === propName[2]?.toUpperCase()) {
    return null;
  }
  const mapped = SVG_ATTR_NAME_MAP[propName];
  if (mapped) return mapped;
  if (propName.startsWith('data-') || propName.startsWith('aria-') || propName === 'viewBox') {
    return propName;
  }
  // 保留标准驼峰 SVG 属性（如 preserveAspectRatio / spreadMethod / maskUnits）
  if (
    propName === 'preserveAspectRatio' ||
    propName === 'spreadMethod' ||
    propName === 'maskUnits' ||
    propName === 'patternUnits' ||
    propName === 'filterUnits' ||
    propName === 'stdDeviation'
  ) {
    return propName;
  }
  return propName.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
}

function serializeReactSvgNode(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') {
    return '';
  }
  if (typeof node === 'string' || typeof node === 'number') {
    return escapeAttrValue(String(node));
  }
  if (Array.isArray(node)) {
    return node.map(serializeReactSvgNode).join('');
  }
  if (!React.isValidElement<Record<string, unknown>>(node)) {
    return '';
  }

  const elementType = node.type;
  if (elementType === React.Fragment) {
    return serializeReactSvgNode(node.props.children as React.ReactNode);
  }
  if (typeof elementType === 'function') {
    const rendered = (elementType as (props: Record<string, unknown>) => React.ReactNode)(node.props);
    return serializeReactSvgNode(rendered);
  }
  if (typeof elementType !== 'string') {
    return '';
  }

  const attrs: string[] = [];
  for (const [propKey, propVal] of Object.entries(node.props)) {
    if (propVal === undefined || propVal === null || propVal === false) continue;
    const attrName = toSvgAttributeName(propKey);
    if (!attrName) continue;
    if (propVal === true) {
      attrs.push(`${attrName}="true"`);
    } else if (typeof propVal === 'string' || typeof propVal === 'number') {
      attrs.push(`${attrName}="${escapeAttrValue(String(propVal))}"`);
    }
  }

  const attrStr = attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
  const childrenHtml = serializeReactSvgNode(node.props.children as React.ReactNode);
  if (!childrenHtml) {
    return `<${elementType}${attrStr}/>`;
  }
  return `<${elementType}${attrStr}>${childrenHtml}</${elementType}>`;
}

function renderSymbolComponentToHtml(
  Glyph: SymbolSvgComponent,
  options: {
    readonly slot: 'file-type-icon' | 'folder-type-icon';
    readonly symbolKey: string;
    readonly tier: 'tier1' | 'tier2' | 'fallback';
    readonly size: number;
    readonly needsLightContrast: boolean;
  },
): string {
  const className = [
    'block shrink-0 select-none',
    options.needsLightContrast ? LIGHT_CONTRAST_SVG_CLASS : '',
  ]
    .filter(Boolean)
    .join(' ');

  const element = React.createElement(Glyph, {
    width: options.size,
    height: options.size,
    'aria-hidden': true,
    'data-slot': options.slot,
    'data-icon-key': options.symbolKey,
    'data-icon-tier': options.tier,
    className,
  } as React.SVGProps<SVGSVGElement>);

  return serializeReactSvgNode(element);
}

// ==============================
// 导出符号路径归一化与 HTML 图标渲染接口
// ==============================

/**
 * 从引用目标键或展示名中提取干净的文件/目录路径，用于精准匹配 `@react-symbols/icons` 符号图标。
 *
 * @remarks
 * - 统一剥离 `file:///`、`file://`、`file:`、`img:`、`image:`、`diff:`、`folder:`、`dir:` 前缀；
 * - 剥离 `#L10-L20` / `#anchor` 片段与 `:L10-L20` / `:10:4` / `:10-20` 行列号后缀；
 * - 对含 `%20` 等 URI 编码片段执行安全解码。
 */
export function extractSymbolLookupPath(targetKey?: string, displayName?: string): string {
  const raw = (targetKey || displayName || '').trim();
  if (!raw) return '';

  let cleaned = raw
    .replace(/^file:\/\/localhost/i, '')
    .replace(/^file:\/\//i, '')
    .replace(/^(?:file|img|image|diff|folder|dir):/i, '');

  // 兼容 Windows 盘符 URI（如 `/C:/repo/a.ts`）
  if (/^\/[A-Za-z]:\//.test(cleaned)) {
    cleaned = cleaned.slice(1);
  }

  // 去除 query 与 #anchor / #L10-L20
  cleaned = cleaned.split('#')[0] ?? cleaned;
  cleaned = cleaned.split('?')[0] ?? cleaned;

  // 去除 :L10-L20 / :L10 / :10-20 / :10:4 等行号后缀
  cleaned = cleaned.replace(/:(?:L?\d+(?:-(?:L?\d+))?|(?:\d+:\d+))$/i, '');

  if (cleaned.includes('%')) {
    try {
      cleaned = decodeURIComponent(cleaned);
    } catch {
      // 保留原路径避免畸形百分号编码抛错
    }
  }

  return cleaned.trim() || (displayName?.trim() ?? '');
}

/**
 * 同步生成与 {@link FileTypeColorIcon} 视觉完全一致的文件类型多色 SVG HTML。
 */
export function renderFileTypeSymbolSvgHtml(
  filePath: string,
  size = 13,
): RenderedSymbolSvgHtml {
  const symbolKey: SymbolFileIconKey = resolveFileTypeSymbolKey(filePath);
  const syncEntry: ResolvedSymbolIconEntry | null =
    symbolKey === 'generic' ? null : getSyncFileSymbol(symbolKey);
  const Glyph = syncEntry?.Component ?? getFallbackFileSymbol();
  const tier = syncEntry ? syncEntry.tier : 'fallback';

  return {
    html: renderSymbolComponentToHtml(Glyph, {
      slot: 'file-type-icon',
      symbolKey,
      tier,
      size,
      needsLightContrast: Boolean(syncEntry?.needsLightContrast),
    }),
    symbolKey,
    isPendingTier2: !syncEntry && symbolKey !== 'generic' && isTier2FileSymbolKey(symbolKey),
  };
}

/**
 * 同步生成与 {@link FolderTypeColorIcon} 视觉完全一致的语义目录多色 SVG HTML。
 */
export function renderFolderTypeSymbolSvgHtml(
  folderPath: string,
  open = false,
  size = 13,
): RenderedSymbolSvgHtml {
  const symbolKey: SymbolFolderIconKey = resolveFolderSymbolKey(folderPath, open);
  const syncEntry: ResolvedSymbolIconEntry | null = getSyncFolderSymbol(symbolKey);
  const Glyph = syncEntry?.Component ?? getFallbackFolderSymbol(open);
  const tier = syncEntry ? syncEntry.tier : 'fallback';

  return {
    html: renderSymbolComponentToHtml(Glyph, {
      slot: 'folder-type-icon',
      symbolKey,
      tier,
      size,
      needsLightContrast: Boolean(syncEntry?.needsLightContrast),
    }),
    symbolKey,
    isPendingTier2: !syncEntry && isTier2FolderSymbolKey(symbolKey),
  };
}

/**
 * 当原子芯片命中 Tier 2 长尾文件/目录图标时，异步加载并安全就地刷新其前导图标 DOM。
 */
export function hydrateChipLeadingIconElement(
  leadEl: HTMLElement,
  kind: 'file' | 'folder',
  lookupPath: string,
  size = 13,
): void {
  if (typeof window === 'undefined') return;
  if (kind === 'folder') {
    const symbolKey = resolveFolderSymbolKey(lookupPath, false);
    if (getSyncFolderSymbol(symbolKey) || !isTier2FolderSymbolKey(symbolKey)) return;
    void loadTier2FolderSymbol(symbolKey).then((loaded) => {
      if (!loaded || !leadEl.isConnected) return;
      leadEl.innerHTML = renderSymbolComponentToHtml(loaded.Component, {
        slot: 'folder-type-icon',
        symbolKey,
        tier: loaded.tier,
        size,
        needsLightContrast: loaded.needsLightContrast,
      });
    });
    return;
  }

  const symbolKey = resolveFileTypeSymbolKey(lookupPath);
  if (symbolKey === 'generic' || getSyncFileSymbol(symbolKey) || !isTier2FileSymbolKey(symbolKey)) {
    return;
  }
  void loadTier2FileSymbol(symbolKey).then((loaded) => {
    if (!loaded || !leadEl.isConnected) return;
    leadEl.innerHTML = renderSymbolComponentToHtml(loaded.Component, {
      slot: 'file-type-icon',
      symbolKey,
      tier: loaded.tier,
      size,
      needsLightContrast: loaded.needsLightContrast,
    });
  });
}
