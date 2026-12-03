/**
 * `[Renderer]` 幽篁桌面端工具权限审批与跨端仲裁结果收敛模块。
 *
 * @remarks
 * 本模块运行于浏览器/渲染进程，承载会话内敏感工具调用的交互式授权、跨客户端
 * `First-Decision-Wins` 仲裁状态原位收敛动效，以及已裁决结果展示。
 * 状态与网络动作默认依赖 `useSessionStore`（读取 `view.pendingApprovals` / `view.items`
 * 与提交 `resolveApproval`）、`useConnectionStore`（校验本端 `clientId`）及
 * `useUiStore`（读取动效性能档位 `resolvedMotionMode` 与窗口可见性 `isWindowVisible`）。
 *
 * ## 核心导出分组
 *
 * - 审批停靠与调度容器：{@link ApprovalDock}、{@link ApprovalDockProps}
 * - 已裁决单行收敛节点：{@link ApprovalResolvedBanner}、{@link ApprovalResolvedBannerProps}
 * - 参数提取与仲裁标签辅助：{@link extractApprovalPreview}、{@link buildApprovalVerdictLabel}、
 *   {@link formatClientLabel}、{@link isApprovalAllowed}、{@link isApprovalAlwaysAllowed}
 *
 * ## 键盘交互与资源清理契约
 *
 * - 当启用快捷键时，{@link ApprovalDock} 会在 `window` 上注册全局 `keydown` 监听（`Mod+Enter`
 *   允许、`Escape` 拒绝），焦点处于文本框或可编辑元素时自动避让；
 * - 组件内部为 150ms 原位收起动效与延迟交接创建的 `setTimeout` 句柄与键盘监听器均会在组件卸载
 *   时自动注销与清除，避免内存或状态更新泄漏；
 * - 内部子文件（`ApprovalItem`、`approvalPreview`）应通过本入口消费，不建议跨 Feature 直接耦合。
 *
 * @packageDocumentation
 */

export {
  ApprovalDock,
  extractApprovalPreview,
  type ApprovalDockProps,
} from './ApprovalDock';
export {
  ApprovalResolvedBanner,
  buildApprovalVerdictLabel,
  formatClientLabel,
  isApprovalAllowed,
  isApprovalAlwaysAllowed,
  type ApprovalResolvedBannerProps,
} from './ApprovalResolvedBanner';
