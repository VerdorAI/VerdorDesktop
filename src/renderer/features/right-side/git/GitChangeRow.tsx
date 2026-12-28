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

export const GitChangeRow = React.memo(function GitChangeRow({
  file,
  active,
  rowHeight: rowHeightProp,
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
  return (
    <div
      {...props}
      title={file.path}
      data-slot="git-file-row"
      style={{ height: rowHeight, ...style }}
      className={cn(
        "group relative flex items-center gap-1 rounded-md px-2 text-xs select-none",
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
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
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
          className="truncate font-mono text-[length:var(--code-font-size)]"
        >
          {getFileBasename(file.path)}
        </span>
      </button>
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
  );
});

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
