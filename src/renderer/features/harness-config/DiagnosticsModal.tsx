/**
 * `[Renderer]` L3 按需系统诊断与排障详情弹窗（`spec/0007`、`design/0077`）。
 */

import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useSettingsTargetNodeId } from '@/features/settings/settingsTargetNode';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { DiagnosticsView } from './DiagnosticsView';

// ==============================
// 导出属性契约与按需诊断弹窗
// ==============================

/**
 * {@link DiagnosticsModal} 组件的输入属性。
 */
export interface DiagnosticsModalProps {
  /** 可选指定诊断的目标设备 ID（缺省在设置打开时跟随设置对象，否则跟随聚焦设备）。 */
  targetNodeId?: string | null;
  /** 可选附加至对话框主体容器的自定义样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` L3 按需系统诊断与排障详情弹窗（`spec/0007` 条款 2）。
 *
 * @remarks
 * - 由 `useUiStore.diagnosticsModalOpen` 控制开关（不持久化），通过全局命令面板
 *   （`Command + K` / `Ctrl + K`）或异常详情出口按需呼出，不在常规设置页常驻；
 * - 底层复用既有 {@link Dialog} 原语（自动遵循 `--z-modal` 层级）并同步维护
 *   `useUiStore.adjustModalOpenCount` 遮挡计数，保障 Electron 原生 `WebContentsView` 正确冻结；
 * - 内部直接拦截 `Escape` 键并仅关闭当前弹窗，避免穿透误关下层 Sheet 或 Drawer。
 */
export const DiagnosticsModal: React.FC<DiagnosticsModalProps> = ({
  targetNodeId,
  className,
}) => {
  const { t } = useAppTranslation('diagnostics');
  const open = useUiStore((s) => s.diagnosticsModalOpen);
  const setOpen = useUiStore((s) => s.setDiagnosticsModalOpen);
  const settingsModalOpen = useUiStore((s) => s.settingsModalOpen);
  const settingsTargetNodeId = useSettingsTargetNodeId();
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId ?? s.activeNodeId);

  const effectiveTargetNodeId =
    targetNodeId?.trim() || (settingsModalOpen ? settingsTargetNodeId : focusedNodeId) || null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        data-slot="diagnostics-modal"
        aria-label={t('modal.title')}
        onEscapeKeyDown={(event) => {
          // 单层 Escape 关闭：仅收起诊断弹窗，不穿透至外层 WorkbenchShell 关闭下层 Sheet/Drawer。
          event.preventDefault();
          setOpen(false);
        }}
        className={cn(
          'flex max-h-[min(82vh,760px)] max-w-[min(760px,calc(100vw-32px))] flex-col gap-0 overflow-hidden p-0',
          className,
        )}
      >
        <DialogHeader className="shrink-0 border-b border-border px-5 py-4 pr-12">
          <DialogTitle>{t('modal.title')}</DialogTitle>
          <DialogDescription>
            {t('modal.description')}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {open ? <DiagnosticsView targetNodeId={effectiveTargetNodeId} /> : null}
        </div>
      </DialogContent>
    </Dialog>
  );
};
DiagnosticsModal.displayName = 'DiagnosticsModal';
