/**
 * `[Renderer]` 幽篁桌面端基础 UI 原语与 Prompt-Kit 包装组件入口。
 *
 * @remarks
 * 本模块仅运行于渲染进程（`renderer`），整合 shadcn/ui（`new-york` 风格 / `stone` 基色）、
 * Radix UI 原语、`cmdk`、`react-resizable-panels` 以及 Prompt-Kit 风格输入/推理/工具步进包装组件。
 *
 * ## 与业务层的隔离与升级边界
 *
 * - **禁止耦合业务 Store**：本目录所有组件仅接受 Props 与回调驱动，不得引入 `@/stores/*` 或 IPC 调用；
 * - **保留 shadcn/ui CLI 升级能力**：保持各文件的标准 `data-slot` 标记、`forwardRef` / `ref` 签名与
 *   CSS 变量令牌类名（`bg-card`、`border-border`、`verdor-*` 动效类等），以便后续与 `components.json` 同步演化。
 *
 * ## 核心能力分组
 *
 * - **基础展示与表单触发**：{@link Badge}、{@link Button}、{@link Card}（含头部/标题/操作/页脚）、{@link Separator}；
 * - **弹层与交互导航**：{@link Dialog}、{@link Drawer}、{@link Popover}、{@link Command} / {@link CommandDialog}、
 *   {@link Tabs}、{@link Collapsible}、{@link Tooltip} / {@link TooltipProvider}；
 * - **布局与滚动容器**：{@link ResizablePanelGroup}（含 Panel 与 Handle）、{@link ScrollArea} / {@link ScrollBar}；
 * - **AI 对话 Prompt-Kit 复合原语**：{@link PromptInput} 组、{@link Reasoning} 组、{@link Tool} 组。
 *
 * ## 可访问性与 Provider 约定
 *
 * - 使用 {@link Tooltip} 时必须在祖先树中存在 {@link TooltipProvider}（应用根组件已全局挂载）；
 * - {@link DialogContent} 与 {@link DrawerContent} 内部均须包含对应的 `Title` 组件满足屏幕阅读器要求；
 * - {@link Button} 与 {@link TooltipTrigger} 启用 `asChild` 时，仅允许传入单个可接收 `ref` 的 React 元素。
 *
 * @packageDocumentation
 */

// 基础展示与表单触发
export * from './badge';
export * from './button';
export * from './card';
export * from './separator';

// 弹层与交互导航
export * from './collapsible';
export * from './command';
export * from './dialog';
export * from './drawer';
export * from './popover';
export * from './tabs';
export * from './tooltip';

// 布局与滚动容器
export * from './resizable';
export * from './scroll-area';

// AI 对话 Prompt-Kit 复合原语
export * from './prompt-input';
export * from './reasoning';
export * from './tool';
