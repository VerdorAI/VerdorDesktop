/**
 * `[Renderer]` 通用文本文件写盘冲突独立差异对比弹窗（`design/0055`、`design/0059`）。
 *
 * @remarks
 * 直接在前端基于「最新磁盘内容 ↔ 本地草稿内容」生成标准 Unified Diff 并复用 `<DiffViewer />` 展示，
 * 绝不混用或污染 Git `fileDiffCache`，因此即使目标文件无任何 Git 变更仍可清晰核对冲突差异。
 */

import * as React from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { X } from 'lucide-react';
import { DiffViewer } from '@/components/common/DiffViewer';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';

// ==============================
// 导出 Props 接口与 Diff 生成辅助
// ==============================

/**
 * {@link FileConflictDiffDialog} 组件属性。
 */
export interface FileConflictDiffDialogProps {
  /** 冲突差异对比弹窗是否打开。 */
  readonly open: boolean;
  /** 弹窗开关状态变更回调。 */
  readonly onOpenChange: (open: boolean) => void;
  /** 发生写盘冲突的工作区文件路径。 */
  readonly filePath: string;
  /** 磁盘上最新读取到的远端文件内容。 */
  readonly remoteContent: string;
  /** 用户当前尚未落盘的本地编辑草稿内容。 */
  readonly draftContent: string;
  /** 强制以本地草稿覆盖磁盘文件的确认回调。 */
  readonly onForceSave: () => void;
  /** 放弃本地草稿并重新载入磁盘最新内容的回调。 */
  readonly onLoadRemote: () => void;
}

/**
 * 为两份文本生成轻量标准 Unified Diff（LCS 行级对齐，供 `<DiffViewer />` 渲染对比）。
 */
export function buildUnifiedTextDiff(
  filePath: string,
  oldText: string,
  newText: string,
): string {
  const oldLines = oldText.replace(/\r\n/g, '\n').split('\n');
  const newLines = newText.replace(/\r\n/g, '\n').split('\n');

  // 找到首尾共同前后缀以缩减动态规划规模
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const midOld = oldLines.slice(prefix, oldLines.length - suffix);
  const midNew = newLines.slice(prefix, newLines.length - suffix);

  const ops: Array<{ type: ' ' | '-' | '+'; line: string }> = [];
  const contextBeforeStart = Math.max(0, prefix - 3);
  for (let i = contextBeforeStart; i < prefix; i += 1) {
    ops.push({ type: ' ', line: oldLines[i] ?? '' });
  }

  if (midOld.length * midNew.length <= 200_000) {
    // 常规文档走精确 LCS 回溯
    const m = midOld.length;
    const n = midNew.length;
    const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (midOld[i] === midNew[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        ops.push({ type: ' ', line: midOld[i] ?? '' });
        i += 1;
        j += 1;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        ops.push({ type: '-', line: midOld[i] ?? '' });
        i += 1;
      } else {
        ops.push({ type: '+', line: midNew[j] ?? '' });
        j += 1;
      }
    }
    while (i < m) {
      ops.push({ type: '-', line: midOld[i] ?? '' });
      i += 1;
    }
    while (j < n) {
      ops.push({ type: '+', line: midNew[j] ?? '' });
      j += 1;
    }
  } else {
    // 超大文档退化为整块对比避免 O(MN) 内存峰值
    for (const line of midOld) ops.push({ type: '-', line });
    for (const line of midNew) ops.push({ type: '+', line });
  }

  const contextAfterEnd = Math.min(oldLines.length, oldLines.length - suffix + 3);
  for (let i = oldLines.length - suffix; i < contextAfterEnd; i += 1) {
    ops.push({ type: ' ', line: oldLines[i] ?? '' });
  }

  const oldCount = ops.filter((o) => o.type !== '+').length;
  const newCount = ops.filter((o) => o.type !== '-').length;
  const startLine = contextBeforeStart + 1;

  const lng = getActiveRendererLocale();
  const latestLabel = rendererI18n.t('rightSide:files.conflictDialog.latestDiskLabel', { lng });
  const draftLabel = rendererI18n.t('rightSide:files.conflictDialog.localDraftLabel', { lng });

  return [
    `--- a/${filePath} (${latestLabel})`,
    `+++ b/${filePath} (${draftLabel})`,
    `@@ -${startLine},${oldCount} +${startLine},${newCount} @@`,
    ...ops.map((o) => `${o.type}${o.line}`),
    '',
  ].join('\n');
}

// ==============================
// 导出冲突对比弹窗组件
// ==============================

/**
 * `[Renderer]` 通用文本文件写盘冲突独立差异对比弹窗组件。
 *
 * @remarks
 * 基于 {@link buildUnifiedTextDiff} 将磁盘最新内容与本地草稿即时生成标准 Unified Diff 并在模态弹窗内展示，
 * 提供「加载最新版本」与「保留我的修改」两条明确决策路径（`design/0055`、`design/0059`、`spec/0007`）。
 *
 * @param props - 组件属性 {@link FileConflictDiffDialogProps}
 * @returns 基于 `@base-ui/react/dialog` 的冲突差异弹窗元素
 */
export function FileConflictDiffDialog({
  open,
  onOpenChange,
  filePath,
  remoteContent,
  draftContent,
  onForceSave,
  onLoadRemote,
}: FileConflictDiffDialogProps) {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const unifiedDiff = React.useMemo(
    () => buildUnifiedTextDiff(filePath, remoteContent, draftContent),
    [draftContent, filePath, remoteContent],
  );

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[var(--z-modal)] bg-background/60 backdrop-blur-[2px]" />
        <Dialog.Popup
          data-slot="file-conflict-diff-dialog"
          className="fixed left-1/2 top-1/2 z-[var(--z-modal)] flex max-h-[82vh] w-[min(900px,92vw)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xl outline-none select-none"
        >
          <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
            <div className="min-w-0">
              <Dialog.Title className="truncate text-sm font-semibold text-foreground">
                {t('files.conflictDialog.title')}
              </Dialog.Title>
              <Dialog.Description className="truncate font-mono text-[11.5px] text-muted-foreground">
                {filePath}
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label={t('files.conflictDialog.closeAria')}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <X className="size-4" />
            </Dialog.Close>
          </div>

          <div className="min-h-0 flex-1 overflow-auto select-text">
            <DiffViewer filePath={filePath} diff={unifiedDiff} hideHeader />
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-border bg-muted/20 px-4 py-2.5">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="h-8 rounded-md px-3 text-xs text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              {t('common:actions.close')}
            </button>
            <button
              type="button"
              data-slot="conflict-dialog-load-remote-btn"
              onClick={() => {
                onLoadRemote();
                onOpenChange(false);
              }}
              className="h-8 rounded-md border border-border bg-secondary px-3 text-xs font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
            >
              {t('files.preview.loadLatest')}
            </button>
            <button
              type="button"
              data-slot="conflict-dialog-force-save-btn"
              onClick={() => {
                onForceSave();
                onOpenChange(false);
              }}
              className="h-8 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
            >
              {t('files.preview.keepMyChanges')}
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
