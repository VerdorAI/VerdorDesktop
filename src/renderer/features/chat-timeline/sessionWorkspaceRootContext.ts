/**
 * `[Renderer]` 对话画布级有效工作区根目录只读上下文（BUG 0207 · P0-Perf-1）。
 *
 * @remarks
 * 由 {@link SessionChatPage} 在渲染首帧直接基于当前会话摘要与挂载仓库确定性提供
 * `effectiveWorkspaceRoot`，使时间轴内的 Markdown 正文、媒体堆叠、工具步骤与插件卡片在
 * `workspaceStore.workspaceRoot` 延迟同步前即拿到目标工作区路径，
 * 避免对话入场门禁释放（`T+420ms`）冲刷 `setWorkspaceRoot` 时触发整棵时间轴二次重渲染。
 *
 * 当组件独立挂载于 `SessionChatPage` 之外（如单元测试或离屏子视图）时，Context 值为 `null`，
 * {@link useSessionEffectiveWorkspaceRoot} 自动回退订阅 `useWorkspaceStore((s) => s.workspaceRoot)`，
 * 保持 100% 向后兼容。
 */

import * as React from 'react';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 导出会话级工作区上下文与读取 Hook
// ==============================

/**
 * 当前对话画布的有效工作区根目录上下文。
 *
 * @remarks
 * - 值为 `string`（含空串 `''`，表示 0 挂载纯对话会话）时视为已由页面确定性提供；
 * - 值为 `null` 时表示未包裹 Provider，消费方回退读取全局 `useWorkspaceStore.workspaceRoot`。
 */
export const SessionWorkspaceRootContext = React.createContext<string | null>(null);

/**
 * 读取当前对话时间轴生效的工作区根目录。
 *
 * @remarks
 * 在 {@link SessionWorkspaceRootContext} 已提供确定值时，Zustand 选择器恒定返回空串，
 * 彻底隔离 `useWorkspaceStore.workspaceRoot` 延迟冲刷对时间轴内全部子节点的无效重渲染；
 * 未提供上下文时则无缝回退订阅 `useWorkspaceStore((s) => s.workspaceRoot)`。
 */
export function useSessionEffectiveWorkspaceRoot(): string {
  const contextRoot = React.useContext(SessionWorkspaceRootContext);
  const storeRoot = useWorkspaceStore((s) => (contextRoot === null ? s.workspaceRoot : ''));
  return contextRoot !== null ? contextRoot : storeRoot;
}
