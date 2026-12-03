/**
 * `[Renderer]` 幽篁灵（Zephyr Pet）零功耗事件驱动伴随组件与独立浮窗 Feature 入口。
 *
 * @remarks
 * 本模块仅运行于渲染进程（`[Renderer]`），负责在主工作台侧栏/底栏静默停靠展示幽篁灵状态，
 * 并在支持原生桌面透明浮窗的 Electron 环境中承载独立路由页 `#/overlay/pet`。全程采用 0fps
 * 纯 Store 事件订阅机制，严禁引入轮询定时器或动画帧循环。
 *
 * ## 核心能力分组
 *
 * - **状态订阅与情绪控制**：{@link usePetMood}、{@link PET_MOOD_ORDER}、{@link UsePetMoodResult}；
 * - **工作台静伴挂件**：{@link PetWidget}、{@link PetWidgetProps}（支持 `sidebar` 与 `compact` 变体）；
 * - **独立悬浮窗路由页**：{@link PetOverlayPage}、{@link PetOverlayPageProps}。
 *
 * ## 平台降级与生命周期
 *
 * - 当 `PlatformCapabilities.canFloatPetWindow` 为 `false`（如 Web 降级模式或关闭浮窗预览）时，
 *   {@link PetOverlayPage} 自动降级为说明提示页并提供返回工作台按钮，不会抛错或挂起；
 * - 全部状态订阅均基于 Zustand 选择器，组件卸载时自动解除订阅，无额外定时器或原生句柄残留。
 *
 * @example
 * ```tsx
 * import { PetWidget } from '@/features/pet';
 *
 * function SidebarFooter() {
 *   return <PetWidget variant="sidebar" />;
 * }
 * ```
 *
 * @packageDocumentation
 */

export { usePetMood, PET_MOOD_ORDER, type UsePetMoodResult } from './usePetMood';
export { PetWidget, type PetWidgetProps } from './PetWidget';
export { PetOverlayPage, type PetOverlayPageProps } from './PetOverlayPage';
