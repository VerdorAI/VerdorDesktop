/**
 * `[Renderer]` 文件系统行尾 Git 状态语义 Diff Label 胶囊组件。
 *
 * @remarks
 * 承接 `design/0010`（2026-12-05 交互与视觉细化）与 `plan/0023` Wave 0：
 * 统一将 `DirectoryEntry.gitStatus` 及 Git Porcelain v2 状态码归一化为
 * `M` / `A` / `U` / `D` / `R` / `C` 六类紧凑语义胶囊。
 * - 传入 `onClick` 时（文件行）渲染为独立可点击 `<button>`，阻断向树行主体冒泡并一步直达 Diff；
 * - 未传入 `onClick` 时（目录行聚合提示）渲染为只读 `<span>`（`aria-hidden="true"`）。
 */

import * as React from 'react';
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

/** 六类文件系统 Git 状态的语义 Token 视觉配置表（严禁硬编码 Hex）。 */
export const FILE_GIT_STATUS_META: Readonly<Record<FileGitStatusCode, FileGitStatusMeta>> = {
  M: {
    code: 'M',
    label: '已修改',
    badgeClassName: 'bg-amber/12 text-amber border-amber/25',
    interactiveClassName: 'hover:bg-amber/20 hover:border-amber/40',
  },
  A: {
    code: 'A',
    label: '已新增',
    badgeClassName: 'bg-primary/12 text-primary border-primary/25',
    interactiveClassName: 'hover:bg-primary/20 hover:border-primary/40',
  },
  U: {
    code: 'U',
    label: '未跟踪',
    badgeClassName: 'bg-muted/75 text-muted-foreground border-border/80',
    interactiveClassName: 'hover:bg-muted hover:text-foreground hover:border-border',
  },
  D: {
    code: 'D',
    label: '已删除',
    badgeClassName: 'bg-destructive/12 text-destructive border-destructive/25',
    interactiveClassName: 'hover:bg-destructive/20 hover:border-destructive/40',
  },
  R: {
    code: 'R',
    label: '已重命名',
    badgeClassName: 'bg-review/12 text-review border-review/25',
    interactiveClassName: 'hover:bg-review/20 hover:border-review/40',
  },
  C: {
    code: 'C',
    label: '合并冲突',
    badgeClassName: 'bg-amber/18 text-amber border-amber/45 font-semibold',
    interactiveClassName: 'hover:bg-amber/28 hover:border-amber/60',
  },
};

/**
 * 将原始 `gitStatus`（如 `"??"`、`"UU"`、`".M"`、`"M."`、`"A"` 等）归一化为六类标准状态码。
 *
 * @param rawStatus - 来自目录条目或 `GetGitStatus` 的原始状态字符串
 * @returns 归一化后的状态码；无有效变更时返回 `null`
 */
export function normalizeFileGitStatus(rawStatus: string | null | undefined): FileGitStatusCode | null {
  const trimmed = rawStatus?.trim() ?? '';
  if (!trimmed) return null;
  if (trimmed === '??' || trimmed === '?') return 'U';
  if (isGitConflict(trimmed)) return 'C';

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
  'inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-[5px] border px-1.5 font-mono text-[10.5px] font-medium leading-none tabular-nums';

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

  const meta = FILE_GIT_STATUS_META[code];

  if (onClick) {
    const title = `查看变更对比（${meta.label}）`;
    const ariaLabel = filePath
      ? `查看 ${filePath} 变更对比（${meta.label}）`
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
