/**
 * `[Renderer]` 文件系统行尾 Git 状态语义 Diff Label 胶囊组件。
 *
 * @remarks
 * 承接 `design/0010`（2026-12-05 交互与视觉细化）与 `spec/0008` / `spec/0015`：
 * 统一将 `DirectoryEntry.gitStatus` 及 Git Porcelain v2 状态码归一化为
 * `M` / `A` / `U` / `D` / `R` / `C` 六类紧凑语义胶囊。
 * - 传入 `onClick` 时（文件行）渲染为独立可点击 `<button>`，阻断向树行主体冒泡并一步直达 Diff；
 * - 未传入 `onClick` 时（目录行聚合提示）渲染为只读 `<span>`（`aria-hidden="true"`）。
 */

import * as React from 'react';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { isGitConflict } from '@/stores/workspace/helpers';

// ==============================
// 导出语义状态类型、映射表与归一化工具
// ==============================

/** 归一化后的文件系统 Git 状态标签枚举。 */
export type FileGitStatusCode = 'M' | 'A' | 'U' | 'D' | 'R' | 'C';

/** 单类 Git 状态胶囊的语义标签与双主题 Token 样式配置。 */
export interface FileGitStatusMeta {
  /** 胶囊展示的单字母标识。 */
  readonly code: FileGitStatusCode;
  /** 面向用户展示的自然语言状态名（用于 Tooltip 与无障碍标签）。 */
  readonly label: string;
  /** 静态基础语义底色、文字与边框类。 */
  readonly badgeClassName: string;
  /** 可交互文件行按钮的悬停加深样式类。 */
  readonly interactiveClassName: string;
}

function createFileGitStatusMeta(
  code: FileGitStatusCode,
  badgeClassName: string,
  interactiveClassName: string,
): FileGitStatusMeta {
  return {
    code,
    get label() {
      return rendererI18n.t(`rightSide:files.status.${code}`, {
        lng: getActiveRendererLocale(),
      });
    },
    badgeClassName,
    interactiveClassName,
  };
}

/** 六类文件系统 Git 状态的语义 Token 视觉配置表（严格无外框描边、零硬编码 Hex）。 */
export const FILE_GIT_STATUS_META: Readonly<Record<FileGitStatusCode, FileGitStatusMeta>> = {
  M: createFileGitStatusMeta('M', 'bg-amber/14 text-amber', 'hover:bg-amber/24'),
  A: createFileGitStatusMeta('A', 'bg-emphasis/14 text-emphasis', 'hover:bg-emphasis/24'),
  U: createFileGitStatusMeta('U', 'bg-emphasis/14 text-emphasis', 'hover:bg-emphasis/24'),
  D: createFileGitStatusMeta('D', 'bg-destructive/14 text-destructive', 'hover:bg-destructive/24'),
  R: createFileGitStatusMeta('R', 'bg-review/14 text-review', 'hover:bg-review/24'),
  C: createFileGitStatusMeta('C', 'bg-amber/22 text-amber font-semibold', 'hover:bg-amber/32'),
};

/**
 * 将原始 `gitStatus`（如 `"??"`、`"UU"`、`".M"`、`"M."`、`"A"` 等）归一化为标准状态码。
 *
 * @remarks
 * 工作区新添加的未跟踪文件（`"??"` / `"?"`）与已暂存新增文件统一归一化为 `'A'`，
 * 避免向用户展示晦涩的 `'U'` 标签。
 *
 * @param rawStatus - 来自目录条目或 `GetGitStatus` 的原始状态字符串
 * @returns 归一化后的状态码；无有效变更时返回 `null`
 */
export function normalizeFileGitStatus(rawStatus: string | null | undefined): FileGitStatusCode | null {
  const trimmed = rawStatus?.trim() ?? '';
  if (!trimmed) return null;
  if (trimmed === '??' || trimmed === '?') return 'A';
  if (isGitConflict(trimmed)) return 'C';

  // 兼容远端代码托管平台（如 GitHub PR API）的英文完整状态词，避免 `removed` 误判为 `R`、`changed` 误判为 `C`
  const lower = trimmed.toLowerCase();
  if (lower === 'removed' || lower === 'deleted') return 'D';
  if (lower === 'added') return 'A';
  if (lower === 'modified' || lower === 'changed') return 'M';
  if (lower === 'renamed') return 'R';
  if (lower === 'copied') return 'C';

  const firstChar = trimmed.replace(/^\.+/, '')[0]?.toUpperCase();
  if (
    firstChar === 'M' ||
    firstChar === 'A' ||
    firstChar === 'D' ||
    firstChar === 'R' ||
    firstChar === 'C'
  ) {
    return firstChar;
  }
  // 类型变更（如符号链接切换 `T`）按已修改归类展示。
  if (firstChar === 'T') return 'M';
  return null;
}

// ==============================
// 导出 Diff Label 胶囊组件
// ==============================

/** {@link FileGitStatusBadge} 组件属性。 */
export interface FileGitStatusBadgeProps {
  /** 原始 Git 状态字符串；为空或无法识别时不渲染任何元素。 */
  readonly status: string | null | undefined;
  /** 可选目标文件路径（用于增强按钮的无障碍标签辨识度）。 */
  readonly filePath?: string;
  /**
   * 点击回调。
   * - 传入时渲染为独立可点击 `<button data-slot="file-git-status-diff-btn">`，自动阻断事件冒泡；
   * - 不传时渲染为只读 `<span data-slot="file-git-status-badge">`（适用于目录聚合提示）。
   */
  readonly onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  /** 附加容器类名。 */
  readonly className?: string;
}

const BADGE_BASE_CLASS =
  'inline-flex size-[18px] shrink-0 items-center justify-center rounded-sm p-0 font-mono text-[10.5px] font-medium leading-none tabular-nums';

/**
 * `[Renderer]` 文件系统语义 Diff Label 胶囊（纯展示 / 点击直达 Diff 两用）。
 */
export const FileGitStatusBadge: React.FC<FileGitStatusBadgeProps> = ({
  status,
  filePath,
  onClick,
  className,
}) => {
  const code = normalizeFileGitStatus(status);
  if (!code) return null;

  const locale = getActiveRendererLocale();
  const meta = FILE_GIT_STATUS_META[code];
  const label = rendererI18n.t(`rightSide:files.status.${code}`, { lng: locale });

  if (onClick) {
    const title = rendererI18n.t('rightSide:files.status.viewDiffTitle', { lng: locale, label });
    const ariaLabel = filePath
      ? rendererI18n.t('rightSide:files.status.viewDiffAria', { lng: locale, path: filePath, label })
      : title;
    return (
      <button
        type="button"
        data-slot="file-git-status-diff-btn"
        data-git-status={code}
        title={title}
        aria-label={ariaLabel}
        className={cn(
          BADGE_BASE_CLASS,
          'cursor-pointer tx-fast focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
          meta.badgeClassName,
          meta.interactiveClassName,
          className,
        )}
        onPointerDown={(event) => {
          event.stopPropagation();
        }}
        onMouseDown={(event) => {
          event.stopPropagation();
        }}
        onClick={(event) => {
          event.stopPropagation();
          onClick(event);
        }}
      >
        {code}
      </button>
    );
  }

  return (
    <span
      data-slot="file-git-status-badge"
      data-git-status={code}
      aria-hidden="true"
      className={cn(BADGE_BASE_CLASS, meta.badgeClassName, className)}
    >
      {code}
    </span>
  );
};
FileGitStatusBadge.displayName = 'FileGitStatusBadge';
