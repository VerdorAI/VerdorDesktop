/**
 * `[Renderer]` 工作区与外部文件行内芯片构造及光标处直接插入助手（`design/0019`、`BUG 0174`）。
 *
 * @remarks
 * 所有「引用文件到对话」入口（右侧文件树、搜索结果、右键菜单、文件预览顶栏、实况看板产物卡）
 * 统一经本模块把文件作为三段式原子行内芯片直接插入输入舱当前光标之后，严禁再把整文件引用挂入
 * 输入框顶部的历史遗留托盘。
 *
 * @packageDocumentation
 */

import {
  insertInlineChipIntoDraft,
  sessionDraftKey,
  welcomeDraftKey,
  type InlineChipInsertRequest,
} from './composerDraft';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';

// ==============================
// 导出文件行内芯片构造与直插函数
// ==============================

const INLINE_IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i;

/**
 * 构造行内文件/目录/图片芯片的入参。
 */
export interface ComposerFileChipInput {
  /** 文件或目录路径（工作区内为相对路径，外部文件为本机绝对路径）。 */
  readonly filePath: string;
  /** 可选多挂载仓库别名（非外部文件且尚未带该前缀时自动拼接为 `<mountAlias>/<filePath>`）。 */
  readonly mountAlias?: string;
  /** 可选展示标签（默认取路径末段文件名）。 */
  readonly displayName?: string;
  /** 是否为目录引用。 */
  readonly isDir?: boolean;
  /** 是否为工作区外本机绝对路径文件（保留前导 `/` 且不拼接挂载别名）。 */
  readonly isExternal?: boolean;
}

/**
 * 将文件路径规范化为 {@link InlineChipInsertRequest}（与 `@` 补全菜单及物理 Label 拖拽保持完全一致）。
 */
export function buildFileInlineChipPayload(
  input: ComposerFileChipInput,
): InlineChipInsertRequest | null {
  const raw = input.filePath.trim();
  if (!raw) return null;

  const normalized = raw.replace(/\\/g, '/');
  const isExternal = Boolean(input.isExternal);
  const cleanPath = isExternal
    ? normalized
    : normalized.replace(/^\.\//, '').replace(/^\/+/, '');
  if (!cleanPath) return null;

  const isDir = Boolean(input.isDir) || /\/$/.test(cleanPath);
  const mountAlias = !isExternal ? input.mountAlias?.trim() : '';
  const qualifiedPath =
    mountAlias && !cleanPath.startsWith(`${mountAlias}/`)
      ? `${mountAlias}/${cleanPath}`
      : cleanPath;

  const isImage = !isDir && INLINE_IMAGE_EXT_RE.test(cleanPath);
  const targetKey = isDir
    ? `folder:${qualifiedPath}`
    : isImage
      ? `img:${qualifiedPath}`
      : `file:${qualifiedPath}`;

  const displayName =
    input.displayName?.trim() || extractShortPathBasename(cleanPath) || cleanPath;

  return {
    targetKey,
    displayName,
  };
}

/**
 * 将指定文件作为行内原子芯片直接插入当前活跃会话（或欢迎态）输入舱光标之后。
 *
 * @returns 已成功插入当前编辑器或草稿时返回 `true`；输入路径为空或当前编辑器处于锁定/断连态时返回 `false`
 */
export function insertFileReferenceIntoActiveComposer(
  input: ComposerFileChipInput,
): boolean {
  const payload = buildFileInlineChipPayload(input);
  if (!payload) return false;

  const conn = useConnectionStore.getState();
  const nodeKey = conn.activeNodeId || conn.connection.endpointAddress || 'default';
  const activeSessionId = (useSessionStore.getState().activeSessionId ?? '').trim();
  const draftKey = activeSessionId
    ? sessionDraftKey(nodeKey, activeSessionId)
    : welcomeDraftKey(nodeKey);

  return insertInlineChipIntoDraft(draftKey, payload);
}

// ==============================
// 私有路径解析辅助
// ==============================

function extractShortPathBasename(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  const idx = trimmed.lastIndexOf('/');
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}
