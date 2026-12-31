/**
 * `[Renderer]` 右侧 Git 变更列表单文件行与各空态提示组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0009`、`spec/0007` 与 `spec/0008`；
 * 变更行使用独立直条伪元素标识冲突/激活状态，避免圆角容器内阴影产生弧形伪影。
 */

import * as React from "react";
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

/**
 * `[Renderer]` 右侧 Git 变更列表的单文件行项（已经 `React.memo` 包装）。
 *
 * @remarks
 * 由父级透传统一 `rowHeight` 以避免大列表场景下每行重复订阅 `useUiStore`；
 * 冲突文件左侧展示琥珀色直条导引，普通选中行展示主色直条导引（`spec/0008`）。
 *
 * @param props - 变更文件条目、选中态、行高、点击回调及可插槽附加操作子节点
 * @returns 单条 Git 变更行元素
 */
export const GitChangeRow = React.memo(function GitChangeRow({
  file,
  active,
  rowHeight: rowHeightProp,
  horizontallyOverflowing = false,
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
  /** 列表当前是否发生水平溢出（为 `true` 时在右侧固定栏左缘施加柔隐遮罩）。 */
  horizontallyOverflowing?: boolean;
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
  return (
    <div
      {...props}
      title={hasRenameOrigin ? `${file.oldPath} → ${file.path}` : file.path}
      data-slot="git-file-row"
      data-active={active ? "true" : undefined}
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
      <button
        type="button"
        data-slot="git-file-select-btn"
        className="flex min-w-max flex-1 cursor-pointer items-center gap-1.5 pl-2 pr-2 text-left whitespace-nowrap"
        aria-pressed={active}
        onClick={onSelect}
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
        {renameHint ? (
          <span
            data-slot="git-file-rename-from"
            className="whitespace-nowrap font-mono text-[10.5px] text-muted-foreground"
          >
            ← {renameHint}
          </span>
        ) : null}
      </button>
      <div
        data-slot="git-file-right-rail"
        data-horizontal-overflow={horizontallyOverflowing ? "true" : undefined}
        className="verdor-git-rail-fade sticky right-0 z-[1] flex h-full shrink-0 items-center gap-1 rounded-r-md pl-1.5 pr-2"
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
