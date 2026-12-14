/**
 * `[Renderer]` 向后兼容导出模块：已泛化升级为 {@link FileConflictDiffDialog}（`design/0059`）。
 */

export {
  buildUnifiedTextDiff,
  FileConflictDiffDialog as MarkdownConflictDiffDialog,
  type FileConflictDiffDialogProps as MarkdownConflictDiffDialogProps,
} from './FileConflictDiffDialog';
