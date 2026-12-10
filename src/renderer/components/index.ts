/**
 * `[Renderer]` 幽篁（Verdor）桌面端渲染层基础组件架构总入口。
 *
 * @remarks
 * 本入口统筹暴露渲染进程（`renderer`）的三层组件体系，各层严格遵循单向依赖与职责边界，
 * 避免原子原语、高阶复用组件与多色矢量图形互相污染。
 * 对应设计与规范见 `spec/0008`、`spec/0011`、`spec/0015`、`spec/0018`、`design/0006`、
 * `design/0007`、`design/0009` 与 `design/0023`。
 *
 * ## 三层架构边界与选型原则
 *
 * 1. **基础 UI 原语层（`@/components/ui`）**：
 *    基于 shadcn/ui 风格、`@base-ui/react` 无头交互原语、`motion/react`（`m.*`）、`cmdk`、`react-resizable-panels`
 *    与 Prompt-Kit 封装的原子和复合 UI 原语（如 {@link Button}、{@link Dialog}、{@link Tabs}、
 *    {@link PromptInput}、{@link Tool}）。**严禁引入业务 Store 或 Electron IPC**，并保留
 *    标准 `data-slot`、CSS 变量令牌及 `ref` 透传签名。
 * 2. **通用业务复用层（`@/components/common`）**：
 *    组合 `ui/` 原语实现高频通用工程交互（如 {@link AsyncActionButton}、{@link CodeBlock}、
 *    {@link DiffViewer}、{@link VirtualList}、{@link SearchFilterInput}）及全局工作台级浮层
 *    （{@link CommandPalette}、{@link ToastViewport}）。
 * 3. **多色矢量图标层（`@/components/icons`）**：
 *    基于 {@link IconBase} 封装品牌徽标（{@link VerdorBrandIcon}）、语言文件图标（{@link FileTypeColorIcon}）、
 *    Harness 品牌图标（{@link HarnessBrandIcon}）。
 *    **保留内部固定多色与渐变定义，禁止应用单色 `currentColor` 覆盖**；单色 UI 线性图标继续使用 `lucide-react`。
 *
 * ## 可访问性、Provider 与导入约定
 *
 * - **Provider 前置**：任何直接使用 {@link Tooltip} 的组件必须位于 {@link TooltipProvider} 子树内（主应用已全局挂载）；
 * - **原生进程边界**：本层全部符号均属于 `[Renderer]` 浏览器沙盒层，禁止直接导入 Node 原生模块或 Electron `BrowserWindow`；
 * - **推荐按需子路径导入**：日常业务开发优先使用 `@/components/ui/button`、`@/components/common` 或
 *   `@/components/icons` 等显式子入口路径，以保持最优 Tree-shaking 与层级边界清晰。
 *
 * @packageDocumentation
 */

// 原子与复合 UI 基元（@base-ui/react · motion/react · cmdk · Prompt-Kit）
export * from './ui';

// 通用高阶复用组件与全局工作台浮层
export * from './common';

// 跨端多色品牌、文件类型与状态 SVG 图标
export * from './icons';
