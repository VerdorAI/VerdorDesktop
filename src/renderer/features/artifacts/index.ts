/**
 * `[Renderer]` 幽篁桌面端全局「产物」双栏画布与专属左侧导航栏统一导出入口。
 *
 * @remarks
 * 本模块仅运行于渲染进程（`[Renderer]`），挂载于 `/nodes/$nodeId/artifacts`（含 `/nodes/all/artifacts` 多设备混排视角），
 * 遵循 `design/0071`（产物子系统与全局双栏画布）、`design/0085`（多设备聚合视角与目标设备归属）、
 * `spec/0007` 与 `spec/0008`。
 *
 * ## 核心导出
 *
 * - {@link ArtifactsCanvas}：右侧全幅主画布，承接文档直编、交互网页沙箱、插件查看器、版本历史、差异对比与 30 天回收站；
 * - {@link ArtifactsSidebarPanel} / {@link ArtifactsSidebarPanelProps}：左侧 240px 专属产物列表、类型筛选、全文检索与快捷菜单导航栏。
 *
 * @packageDocumentation
 */

export { ArtifactsCanvas } from './ArtifactsCanvas';
export {
  ArtifactsSidebarPanel,
  type ArtifactsSidebarPanelProps,
} from './ArtifactsSidebarPanel';
