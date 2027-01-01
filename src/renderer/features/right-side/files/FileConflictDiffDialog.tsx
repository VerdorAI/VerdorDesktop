/**
 * `[Renderer]` 通用文本文件写盘冲突独立连接带差异对比与原地合并弹窗（`design/0055`、`design/0059`、`design/0103`）。
 *
 * @remarks
 * - 基于 JetBrains 风格双栏连接带 `RibbonDiffEditor` 对比「最新磁盘版本（左 · 只读）↔ 本地草稿（右 · 可直接编辑/按块 `»` 采纳远端）」，
 *   绝不混用或污染 Git `fileDiffCache`，因此即使目标文件无任何 Git 变更仍可清晰核对并手工合并；
 * - 保留 {@link buildUnifiedTextDiff} 命名导出以兼容历史单元测试与降级路径。
 */

import * as React from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import type {
  DiffLayoutMode,
  RibbonDiffEditorHandle,
} from '@/components/code-editor/diff/types';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { ActionTooltip } from '@/components/ui/tooltip';
import { ModalLayerContext, ModalOcclusionTracker } from '@/components/ui/modal-layer-context';

const LazyRibbonDiffEditor = React.lazy(() =>
  import('@/components/code-editor/diff').then((m) => ({ default: m.RibbonDiffEditor })),
);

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
  /** 强制以当前草稿（含用户在弹窗内原地合并或按块采纳后的内容）覆盖磁盘文件的确认回调。 */
  readonly onForceSave: (mergedContent?: string) => void;
  /** 放弃本地草稿并重新载入磁盘最新内容的回调。 */
  readonly onLoadRemote: () => void;
  /** 可选：用户在弹窗右栏实时编辑草稿时的联动回调。 */
  readonly onDraftChange?: (nextDraft: string) => void;
}

/**
 * 为两份文本生成轻量标准 Unified Diff（LCS 行级对齐，供降级视图与单测使用）。
 */
export function buildUnifiedTextDiff(
  filePath: string,
  oldText: string,
  newText: string,
): string {
  const oldLines = oldText.replace(/\r\n/g, '\n').split('\n');
  const newLines = newText.replace(/\r\n/g, '\n').split('\n');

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
// 导出冲突对比与原地合并弹窗组件
// ==============================

/**
 * `[Renderer]` 通用文本文件写盘冲突双栏连接带对比与原地合并弹窗组件。
 *
 * @remarks
 * 左栏只读展示磁盘最新内容，右栏可实时编辑本地草稿或点击连接带 `»` 按块采纳远端改动；
 * 提供「加载最新版本」与「保留我的修改」两条明确决策路径（`design/0055`、`design/0059`、`design/0103`、`spec/0007`）。
 */
export function FileConflictDiffDialog({
  open,
  onOpenChange,
  filePath,
  remoteContent,
  draftContent,
  onForceSave,
  onLoadRemote,
  onDraftChange,
}: FileConflictDiffDialogProps) {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const diffRef = React.useRef<RibbonDiffEditorHandle | null>(null);
  const [mergedDraft, setMergedDraft] = React.useState(draftContent);
  const [layoutMode, setLayoutMode] = React.useState<DiffLayoutMode>('ribbon');

  React.useEffect(() => {
    if (open) {
      setMergedDraft(draftContent);
    }
  }, [draftContent, filePath, open]);

  const handleRightChange = React.useCallback(
    (_side: 'left' | 'right', next: string) => {
      setMergedDraft(next);
      onDraftChange?.(next);
    },
    [onDraftChange],
  );

  const handleConfirmSave = React.useCallback(
    (contentOverride?: string) => {
      onForceSave(contentOverride ?? mergedDraft);
      onOpenChange(false);
    },
    [mergedDraft, onForceSave, onOpenChange],
  );

  const sideTitles = React.useMemo<readonly [string, string]>(
    () => [t('files.conflictDialog.latestDiskLabel'), t('files.conflictDialog.localDraftLabel')],
    [t],
  );

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[var(--z-modal)] bg-background/60 backdrop-blur-[2px]" />
        <Dialog.Popup
          data-slot="file-conflict-diff-dialog"
          className="fixed left-1/2 top-1/2 z-[var(--z-modal)] flex h-[min(82vh,760px)] w-[min(1080px,94vw)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xl outline-none select-none"
        >
          <ModalLayerContext.Provider value={true}>
          <ModalOcclusionTracker />
          <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
            <div className="min-w-0">
              <Dialog.Title className="truncate text-sm font-semibold text-foreground">
                {t('files.conflictDialog.title')}
              </Dialog.Title>
              <Dialog.Description className="truncate font-mono text-[11.5px] text-muted-foreground">
                {filePath}
              </Dialog.Description>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <div
                role="group"
                aria-label={t('common:diff.viewModeGroup')}
                className="inline-flex items-center rounded-md border border-border bg-muted/40 p-0.5 text-[11px]"
              >
                {(
                  [
                    ['ribbon', t('common:diff.ribbonView')],
                    ['aligned', t('common:diff.alignedView')],
                    ['unified', t('common:diff.unifiedView')],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    data-slot={`conflict-layout-${mode}`}
                    onClick={() => setLayoutMode(mode)}
                    className={cn(
                      'rounded px-2 py-0.5 tx-fast cursor-pointer',
                      layoutMode === mode
                        ? 'bg-background font-medium text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <ActionTooltip content={t('common:diff.prevChange')} side="bottom">
                <button
                  type="button"
                  aria-label={t('common:diff.prevChange')}
                  onClick={() => diffRef.current?.navigateHunk('prev')}
                  className="inline-flex size-7 items-center justify-center rounded-md border border-border/70 text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                >
                  <ChevronUp className="size-3.5" />
                </button>
              </ActionTooltip>
              <ActionTooltip content={t('common:diff.nextChange')} side="bottom">
                <button
                  type="button"
                  aria-label={t('common:diff.nextChange')}
                  onClick={() => diffRef.current?.navigateHunk('next')}
                  className="inline-flex size-7 items-center justify-center rounded-md border border-border/70 text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                >
                  <ChevronDown className="size-3.5" />
                </button>
              </ActionTooltip>

              <Dialog.Close
                aria-label={t('files.conflictDialog.closeAria')}
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <X className="size-4" />
              </Dialog.Close>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-hidden">
            {open ? (
              <React.Suspense
                fallback={
                  <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
                    {t('common:diff.preparingView')}
                  </div>
                }
              >
                <LazyRibbonDiffEditor
                  ref={diffRef}
                  filePath={filePath}
                  oldContent={remoteContent}
                  newContent={mergedDraft}
                  sideTitles={sideTitles}
                  layoutMode={layoutMode}
                  editableSide="right"
                  mirrorGutter
                  collapseUnchanged
                  onChange={handleRightChange}
                  onSave={(_side, next) => handleConfirmSave(next)}
                />
              </React.Suspense>
            ) : null}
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
              onClick={() => handleConfirmSave()}
              className="h-8 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
            >
              {t('files.preview.keepMyChanges')}
            </button>
          </div>
          </ModalLayerContext.Provider>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
