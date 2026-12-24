/**
 * `[Renderer]` 内嵌浏览器垂直标签栏拖拽排序与外部链接拖入建页纯工具函数。
 *
 * @remarks
 * 本模块仅包含零副作用纯函数，供 `RightSideBrowserTab`（展开态列表与 50px 紧凑图标轨）
 * 及单元测试共同使用，支持：
 * - 同分栏垂直标签拖拽排序（`application/x-verdor-browser-tab`）；
 * - 从网页、聊天、终端端口或外部浏览器拖入 HTTP(S) 链接在指定位置插入新建标签页；
 * - 精准计算垂直插入索引与原地无操作判定，避免无效插入线闪烁。
 */

import type { BrowserPaneKey } from '@shared/types/browser';
import { normalizeAllowedBrowserUrl } from '@/stores/browser.store';

// ==============================
// 导出拖拽 MIME 常量与解析/几何纯函数
// ==============================

/** 浏览器标签页拖拽排序专用自定义 MIME 类型。 */
export const BROWSER_TAB_DRAG_MIME = 'application/x-verdor-browser-tab';

/** 拖拽浏览器标签页时序列化的坐标载荷。 */
export interface BrowserTabDragPayload {
  readonly paneKey: BrowserPaneKey;
  readonly tabId: string;
}

const EXPLICIT_PLAIN_URL_RE =
  /^(?:https?:\/\/\S+|(?:localhost|127(?:\.\d+){3}):\d+(?:[/?#]\S*)?)$/i;

function typesListToArray(types: readonly string[] | DOMStringList | null | undefined): string[] {
  if (!types) return [];
  return Array.from(types);
}

/** 判断拖拽载荷类型列表中是否包含内置浏览器标签页排序标识。 */
export function hasBrowserTabDragType(
  types: readonly string[] | DOMStringList | null | undefined,
): boolean {
  return typesListToArray(types).includes(BROWSER_TAB_DRAG_MIME);
}

/** 判断拖拽载荷类型列表中是否可能携带可创建标签页的外部链接（`text/uri-list` 或 `text/plain`）。 */
export function hasBrowserLinkDragTypes(
  types: readonly string[] | DOMStringList | null | undefined,
): boolean {
  const list = typesListToArray(types);
  return list.includes('text/uri-list') || list.includes('text/plain');
}

/** 安全反序列化内部标签拖拽载荷；非法或字段缺失时返回 `null`。 */
export function parseBrowserTabDragPayload(raw: string): BrowserTabDragPayload | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const paneKey = parsed.paneKey === 'pane-1' ? 'pane-1' : parsed.paneKey === 'pane-0' ? 'pane-0' : null;
    const tabId = typeof parsed.tabId === 'string' ? parsed.tabId.trim() : '';
    if (!paneKey || !tabId) return null;
    return { paneKey, tabId };
  } catch {
    return null;
  }
}

/**
 * 从 HTML5 `DataTransfer` 提取第一条合法的 HTTP(S) 链接。
 *
 * @remarks
 * - 优先解析 `text/uri-list`（自动跳过空行与 `#` 注释行）；
 * - 回退解析 `text/plain` 时仅接受显式 `http://`、`https://` 或 `localhost:<port>` / `127.x:<port>` 形态，
 *   避免将普通文本或代码片段误判为网址。
 */
export function extractDroppedBrowserUrl(
  dataTransfer: Pick<DataTransfer, 'getData'> | null | undefined,
): string | null {
  if (!dataTransfer || typeof dataTransfer.getData !== 'function') return null;

  const uriList = dataTransfer.getData('text/uri-list');
  if (uriList) {
    for (const rawLine of uriList.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const normalized = normalizeAllowedBrowserUrl(line);
      if (normalized) return normalized;
    }
  }

  const plain = dataTransfer.getData('text/plain')?.trim() ?? '';
  if (!plain) return null;
  const firstToken = plain.split(/\s+/)[0] ?? '';
  if (!EXPLICIT_PLAIN_URL_RE.test(firstToken)) {
    return null;
  }
  return normalizeAllowedBrowserUrl(firstToken);
}

/**
 * 按指针纵坐标 `pointerY` 与有序标签项的垂直矩形列表，计算精准插入下标（`0..itemRects.length`）。
 */
export function computeVerticalInsertIndex(
  pointerY: number,
  itemRects: readonly { readonly top: number; readonly height: number }[],
): number {
  for (let i = 0; i < itemRects.length; i += 1) {
    const rect = itemRects[i];
    if (pointerY < rect.top + rect.height / 2) {
      return i;
    }
  }
  return itemRects.length;
}

/** 判断内部标签拖拽目标下标是否与原位置等价（原地无变化，无需渲染插入指示线）。 */
export function isNoopTabReorder(fromIndex: number, insertIndex: number): boolean {
  return fromIndex >= 0 && (insertIndex === fromIndex || insertIndex === fromIndex + 1);
}
