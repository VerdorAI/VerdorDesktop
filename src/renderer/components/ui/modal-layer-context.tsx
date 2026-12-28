/**
 * `[Renderer]` 模态层嵌套上下文与原生 `WebContentsView` 遮挡计数追踪原语（`spec/0008`、`design/0013`）。
 */

import * as React from 'react';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 模态层级上下文与原生遮挡计数辅助
// ==============================

/**
 * 标记当前 React 子树是否位于全屏模态容器（{@link Dialog} / {@link Drawer}）内部。
 *
 * @remarks
 * 当 `Popover` 或 `Tooltip` 在 `Dialog` / `Drawer` 内部打开时，其 Base UI Portal 默认挂载于
 * `document.body`；若仍使用 `--z-popover (30)`，会被 `--z-modal (40)` 遮罩覆盖。
 * 借助本上下文，模态内浮层自动抬升至 `calc(var(--z-modal) + 1)`，既避免被模态 `overflow-hidden`
 * 裁剪，又严格低于 `--z-toast (50)`。
 *
 * @internal
 */
export const ModalLayerContext = React.createContext<boolean>(false);

/**
 * `[Renderer]` 查询当前组件是否渲染在全屏模态层（`Dialog` / `Drawer`）内部。
 *
 * @internal
 */
export function useIsInsideModal(): boolean {
  return React.useContext(ModalLayerContext);
}

/**
 * `[Renderer]` 在全屏模态实际挂载期间向 `useUiStore` 登记/释放 `modalOpenCount` 遮挡计数。
 *
 * @remarks
 * 统一驱动两项跨层协调：
 * 1. 通知 Electron 主进程冻结右侧原生 `WebContentsView`（`useBrowserOcclusion`），防止原生视图穿透模态遮罩；
 * 2. 通知后台全局快捷键（如 `ApprovalDock`）暂停响应 `Escape` / `Mod+Enter`，防止关闭弹窗时误触发后台审批。
 *
 * @internal
 */
export const ModalOcclusionTracker: React.FC = () => {
  React.useEffect(() => {
    useUiStore.getState().adjustModalOpenCount(1);
    return () => {
      useUiStore.getState().adjustModalOpenCount(-1);
    };
  }, []);

  return null;
};
ModalOcclusionTracker.displayName = 'ModalOcclusionTracker';
