/**
 * `[Renderer]` 右侧 Git 变更列表单文件行与各空态提示组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0009`、`spec/0007` 与 `spec/0008`；
 * 变更行使用独立直条伪元素标识冲突/激活状态，避免圆角容器内阴影产生弧形伪影。
 */

import * as React from "react";
import { ChevronDown, Folder, FolderOpen } from "lucide-react";
import { FileTypeColorIcon } from "@/components/icons";
import { useAppTranslation } from "@/i18n/useAppTranslation";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui.store";
import {
  FILE_GIT_STATUS_META,
  normalizeFileGitStatus,
} from "../files/FileGitStatusBadge";
import { gitStatusLetter, isGitConflict } from "./gitChanges";
import { getFileBasename, type EnrichedGitFile } from "../rightPaneUtils";

// ==============================
// 导出 Git 变更行与空态组件
// ==============================

/** 每一级文件树缩进像素宽度（适配 280px 紧凑右侧栏）。 */
export const GIT_TREE_INDENT_STEP_PX = 12;

/**
 * `[Renderer]` 右侧 Git 变更列表的单文件行项（已经 `React.memo` 包装）。
 *
 * @remarks
 * 由父级透传统一 `rowHeight` 以避免大列表场景下每行重复订阅 `useUiStore`；
 * 冲突文件左侧展示琥珀色直条导引，普通选中行展示主色直条导引（`spec/0008`）；
 * 在类 GitHub 文件树模式下按 `depth` 渲染逐级缩进与极淡竖向缩进引导线。
 *
 * @param props - 变更文件条目、选中态、行高、缩进层级、点击回调及可插槽附加操作子节点
 * @returns 单条 Git 变更行元素
 */
export const GitChangeRow = React.memo(function GitChangeRow({
  file,
  active,
  rowHeight: rowHeightProp,
  depth = 0,
  parentDirHint = null,
  horizontallyOverflowing = false,
  hasHoverActions = false,
  onSelect,
  children,
  className,
  style,
  ...props
}: {
  file: EnrichedGitFile;
  active: boolean;
  /** 由父级统一读取传入的行高（px），避免数百行各自订阅 `useUiStore`。 */
  rowHeight?: number;
  /** 文件树模式下的缩进层级（列表模式或根目录文件为 `0`）。 */
  depth?: number;
  /** 列表模式下同名文件的轻量父目录消歧后缀（树模式下传 `null`）。 */
  parentDirHint?: string | null;
  /** 列表当前是否发生水平溢出（为 `true` 时左侧文件名开启水平滚动柔隐裁切）。 */
  horizontallyOverflowing?: boolean;
  /** 右侧固定栏是否包含 Hover 展开的快捷按钮（用于水平溢出时同步预留裁切边界）。 */
  hasHoverActions?: boolean;
  onSelect: (event: React.MouseEvent<HTMLButtonElement>) => void;
} & Omit<React.ComponentPropsWithRef<"div">, "onSelect">) {
  const storeRowHeight = useUiStore((state) =>
    rowHeightProp === undefined ? state.resolvedFonts.fileTreeRowHeightPx : rowHeightProp,
  );
  const rowHeight = rowHeightProp ?? storeRowHeight;
  const conflict = isGitConflict(file.status);
  const statusCode = normalizeFileGitStatus(file.status);
  const statusTone = statusCode
    ? FILE_GIT_STATUS_META[statusCode].badgeClassName
    : "bg-muted/60 text-muted-foreground";
  const hasRenameOrigin = Boolean(file.oldPath && file.oldPath !== file.path);
  const renameHint = React.useMemo(() => {
    if (!hasRenameOrigin || !file.oldPath) return null;
    const oldBase = getFileBasename(file.oldPath);
    const newBase = getFileBasename(file.path);
    if (oldBase !== newBase) return oldBase;
    const slashIdx = file.oldPath.lastIndexOf("/");
    return slashIdx >= 0 ? file.oldPath.slice(0, slashIdx + 1) : file.oldPath;
  }, [file.oldPath, file.path, hasRenameOrigin]);
  const safeDepth = Math.max(0, depth);
  const leftPaddingPx = 8 + safeDepth * GIT_TREE_INDENT_STEP_PX;
  return (
    <div
      {...props}
      title={hasRenameOrigin ? `${file.oldPath} → ${file.path}` : file.path}
      data-slot="git-file-row"
      data-depth={safeDepth > 0 ? String(safeDepth) : undefined}
      data-active={active ? "true" : undefined}
      data-has-hover-actions={hasHoverActions ? "true" : undefined}
      style={{ height: rowHeight, ...style }}
      className={cn(
        "group relative flex w-full items-center rounded-md text-xs select-none",
        active && "bg-accent",
        // 反例已修（spec/0008）：禁止用 inset box-shadow 画导引条（圆角行上会弯成弧），改独立 2px 直条元素
        conflict &&
          "before:absolute before:inset-y-0 before:left-0 before:my-auto before:h-4 before:w-0.5 before:content-[''] before:rounded-[1px] before:bg-[var(--verdor-amber)]",
        !conflict &&
          active &&
          "before:absolute before:inset-y-0 before:left-0 before:my-auto before:h-4 before:w-[2.5px] before:content-[''] before:rounded-full before:bg-primary",
        className,
      )}
    >
      {safeDepth > 0
        ? Array.from({ length: safeDepth }, (_, level) => (
            <span
              key={level}
              aria-hidden="true"
              data-slot="git-tree-indent-guide"
              style={{ left: 13 + level * GIT_TREE_INDENT_STEP_PX }}
              className="pointer-events-none absolute top-0 bottom-0 w-px bg-border/60"
            />
          ))
        : null}
      <button
        type="button"
        data-slot="git-file-select-btn"
        style={{ paddingLeft: leftPaddingPx }}
        className={cn(
          "flex flex-1 cursor-pointer items-center pr-2 text-left whitespace-nowrap",
          horizontallyOverflowing
            ? "verdor-hscroll-left-mask min-w-max"
            : "verdor-rail-left-clip min-w-0 overflow-hidden",
        )}
        aria-pressed={active}
        onClick={onSelect}
      >
        <span
          data-slot="git-file-select-inner"
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap"
        >
          <FileTypeColorIcon
            filePath={file.path}
            size={14}
            className="shrink-0 grayscale"
          />
          <span
            data-slot="git-file-name"
            className="whitespace-nowrap font-mono text-[length:var(--code-font-size)]"
          >
            {getFileBasename(file.path)}
          </span>
          {parentDirHint ? (
            <span
              data-slot="git-file-dir-hint"
              className="whitespace-nowrap font-mono text-[10.5px] text-muted-foreground/70"
            >
              {parentDirHint}
            </span>
          ) : null}
          {renameHint ? (
            <span
              data-slot="git-file-rename-from"
              className="whitespace-nowrap font-mono text-[10.5px] text-muted-foreground"
            >
              ← {renameHint}
            </span>
          ) : null}
        </span>
      </button>
      <div
        data-slot="git-file-right-rail"
        data-horizontal-overflow={horizontallyOverflowing ? "true" : undefined}
        className="verdor-git-rail-fade sticky right-0 z-[1] flex h-full shrink-0 items-center gap-1 rounded-r-md bg-transparent pl-1.5 pr-2"
      >
        {children}
        <span
          data-slot="git-file-status"
          className={cn(
            "inline-flex size-[18px] shrink-0 items-center justify-center rounded-sm p-0 font-mono text-[10.5px] font-medium leading-none tabular-nums",
            statusTone,
          )}
        >
          {gitStatusLetter(file.status)}
        </span>
      </div>
    </div>
  );
});

/**
 * `[Renderer]` 右侧 Git 变更文件树模式下的压缩目录行项（展开态极简，折叠态右侧展示文件数与冲突点）。
 */
export const GitChangeDirRow = React.memo(function GitChangeDirRow({
  path,
  label,
  depth,
  isCollapsed,
  fileCount,
  hasConflict,
  rowHeight: rowHeightProp,
  horizontallyOverflowing = false,
  onToggle,
  className,
  style,
  ...props
}: {
  path: string;
  label: string;
  depth: number;
  isCollapsed: boolean;
  fileCount: number;
  hasConflict: boolean;
  rowHeight?: number;
  horizontallyOverflowing?: boolean;
  onToggle: () => void;
} & Omit<React.ComponentPropsWithRef<"div">, "onToggle">) {
  const { t } = useAppTranslation("rightSide");
  const storeRowHeight = useUiStore((state) =>
    rowHeightProp === undefined ? state.resolvedFonts.fileTreeRowHeightPx : rowHeightProp,
  );
  const rowHeight = rowHeightProp ?? storeRowHeight;
  const safeDepth = Math.max(0, depth);
  const leftPaddingPx = 8 + safeDepth * GIT_TREE_INDENT_STEP_PX;
  const FolderIcon = isCollapsed ? Folder : FolderOpen;
  const segments = label.split("/");
  const hasRightRail = isCollapsed;

  return (
    <div
      {...props}
      title={path}
      data-slot="git-dir-row"
      data-dir-path={path}
      data-depth={String(safeDepth)}
      data-collapsed={isCollapsed ? "true" : "false"}
      style={{ height: rowHeight, ...style }}
      className={cn(
        "group relative flex w-full items-center rounded-md text-xs text-muted-foreground select-none",
        className,
      )}
    >
      {safeDepth > 0
        ? Array.from({ length: safeDepth }, (_, level) => (
            <span
              key={level}
              aria-hidden="true"
              data-slot="git-tree-indent-guide"
              style={{ left: 13 + level * GIT_TREE_INDENT_STEP_PX }}
              className="pointer-events-none absolute top-0 bottom-0 w-px bg-border/60"
            />
          ))
        : null}
      <button
        type="button"
        data-slot="git-dir-select-btn"
        aria-expanded={!isCollapsed}
        aria-label={t("git.pane.toggleDirAria", { path })}
        style={{ paddingLeft: leftPaddingPx }}
        onClick={onToggle}
        className={cn(
          "flex flex-1 cursor-pointer items-center pr-2 text-left whitespace-nowrap hover:text-foreground",
          horizontallyOverflowing
            ? cn("min-w-max", hasRightRail && "verdor-hscroll-left-mask")
            : cn("min-w-0 overflow-hidden", hasRightRail && "verdor-rail-left-clip"),
        )}
      >
        <span
          data-slot="git-dir-select-inner"
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap"
        >
          <ChevronDown
            className={cn(
              "size-3 shrink-0 text-muted-foreground/75 tx-fast",
              isCollapsed && "-rotate-90",
            )}
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <FolderIcon
            className="size-3.5 shrink-0 text-muted-foreground/80"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span
            data-slot="git-dir-label"
            className="whitespace-nowrap font-mono text-[length:var(--code-font-size)]"
          >
            {segments.length > 1 ? (
              <>
                <span className="text-muted-foreground/75">
                  {segments.slice(0, -1).join("/")}/
                </span>
                <span className="text-foreground/85">{segments[segments.length - 1]}</span>
              </>
            ) : (
              <span className="text-foreground/85">{label}</span>
            )}
          </span>
        </span>
      </button>
      {hasRightRail ? (
        <div
          data-slot="git-dir-right-rail"
          data-horizontal-overflow={horizontallyOverflowing ? "true" : undefined}
          className="verdor-git-rail-fade sticky right-0 z-[1] flex h-full shrink-0 items-center gap-1.5 rounded-r-md bg-transparent pl-1.5 pr-2"
        >
          {hasConflict ? (
            <span
              data-slot="git-dir-conflict-dot"
              className="size-1.5 shrink-0 rounded-full bg-[var(--verdor-amber)]"
              aria-hidden="true"
            />
          ) : null}
          <span
            data-slot="git-dir-collapsed-count"
            className="shrink-0 font-mono text-[10.5px] text-muted-foreground/80 tabular-nums"
          >
            {fileCount}
          </span>
        </div>
      ) : null}
    </div>
  );
});

/**
 * `[Renderer]` 右侧 Git 变更列表在无根目录、非仓库、加载中、筛选为空、拉取失败或工作区干净时的空态提示。
 *
 * @param props - 空态场景枚举 `status`
 * @returns 面向用户的本地化提示段落元素
 */
export function GitChangesEmptyState({
  status,
}: {
  status: "no-root" | "non-repo" | "loading" | "filtered" | "failed" | "clean";
}) {
  const { t } = useAppTranslation("rightSide");
  const keyMap = {
    "no-root": "git.empty.noRoot",
    "non-repo": "git.empty.nonRepo",
    loading: "git.empty.loading",
    filtered: "git.empty.filtered",
    failed: "git.empty.failed",
    clean: "git.empty.clean",
  } as const;
  return <p className="p-3 text-xs text-muted-foreground">{t(keyMap[status])}</p>;
}
