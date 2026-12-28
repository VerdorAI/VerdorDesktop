/**
 * `[Renderer]` 侧栏手动录入项目工作区路径的降级模态对话框（纯 Web 或系统选目录不可用时使用）。
 */

import * as React from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAppTranslation } from '@/i18n/useAppTranslation';

// ==============================
// 导出组件 Props 接口（内部子组件）
// ==============================

/**
 * {@link AddWorkspaceDialog} 组件属性。
 *
 * @internal
 */
export interface AddWorkspaceDialogProps {
  /** 受控开关状态。 */
  open: boolean;

  /** 当前输入框中的工作区绝对路径草稿。 */
  manualPath: string;

  /** 弹窗开启或关闭状态变更回调。 */
  onOpenChange: (open: boolean) => void;

  /** 工作区路径输入框文本受控变更回调。 */
  onManualPathChange: (nextPath: string) => void;

  /** 表单提交回调，由父组件执行路径非空校验及跳转新建会话。 */
  onSubmit: (event: React.FormEvent) => void;
}

// ==============================
// 导出组件实现（内部子组件）
// ==============================

/**
 * `[Renderer]` Web 运行态或本地原生选择器降级时用于手动录入项目工作区路径的模态对话框。
 *
 * @internal
 *
 * @remarks
 * 完全受控组件：开关态与输入草稿均由 {@link ./ProjectTree#ProjectTree | ProjectTree} 持有，渲染于 `z-[var(--z-modal)]` 层级并锁定 Hover Peek 浮层防误收起。
 *
 * @param props - 组件属性 {@link AddWorkspaceDialogProps}
 * @returns 对话框节点
 */
export const AddWorkspaceDialog: React.FC<AddWorkspaceDialogProps> = ({
  open,
  manualPath,
  onOpenChange,
  onManualPathChange,
  onSubmit,
}) => {
  const { t } = useAppTranslation('nav');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="z-[var(--z-modal)] max-w-md">
        <DialogHeader>
          <DialogTitle>{t('sidebar.addWorkspace.title')}</DialogTitle>
          <DialogDescription>
            {t('sidebar.addWorkspace.description')}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="verdor-manual-workspace-root"
              className="text-[12.5px] font-medium text-foreground"
            >
              {t('sidebar.addWorkspace.pathLabel')}
            </label>
            <input
              id="verdor-manual-workspace-root"
              type="text"
              value={manualPath}
              onChange={(event) => onManualPathChange(event.target.value)}
              placeholder="/Users/name/Projects/my-repo"
              autoFocus
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus-visible:outline-none"
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              {t('sidebar.addWorkspace.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={!manualPath.trim()}>
              {t('sidebar.addWorkspace.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
AddWorkspaceDialog.displayName = 'AddWorkspaceDialog';
