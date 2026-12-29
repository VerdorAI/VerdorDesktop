/**
 * `[Renderer]` 幽篁桌面端基础 UI 原语与 Prompt-Kit 包装组件入口。
 *
 * @remarks
 * 本模块仅运行于渲染进程（`renderer`），整合 `@base-ui/react` 无头交互原语、`motion/react`（`m.*`）动效契约、
 * `cmdk`、`react-resizable-panels` 以及 Prompt-Kit 风格输入/推理/工具步进包装组件。
 * 对应规范与设计见 `spec/0008`、`spec/0011`、`spec/0015`、`spec/0018`、`spec/0020`、`design/0007`、
 * `design/0045`、`design/0052`、`design/0057` 与 `design/0082`。
 *
 * ## 与业务层的隔离与升级边界
 *
 * - **禁止耦合业务领域 Store**：本目录所有组件仅接受 Props 与回调驱动，不得引入业务领域 Store 或 IPC 调用
 *   （仅模态遮挡追踪与全局动效档位例外，通过 `modal-layer-context` 与 `useUiStore` 的动效/遮挡切片解耦同步）；
 * - **统一组件契约**：保持各文件的标准 `data-slot` 标记、`forwardRef` / `ref` 签名、Base UI `render` prop
 *   （兼容存量 `asChild`）与 CSS 语义变量令牌类名（`bg-card`、`border-border` 等）。
 *
 * ## 核心能力分组
 *
 * - **基础展示与表单触发**：{@link Badge}、{@link Button}、{@link Card}（含头部/标题/操作/页脚）、
 *   {@link DiffFlipCounter}、{@link DockedRim}、{@link FloatingPanel}、{@link Separator}、{@link StatusBadge}、{@link TimelineRail}；
 * - **弹层与交互导航**：{@link Dialog}、{@link Drawer}、{@link Popover}、{@link Command} / {@link CommandDialog}、
 *   {@link Tabs}、{@link Collapsible}、{@link Tooltip} / {@link TooltipProvider}；
 * - **布局与滚动容器**：{@link ResizablePanelGroup}（含 Panel 与 Handle）、{@link ScrollArea} / {@link ScrollBar}；
 * - **AI 对话 Prompt-Kit 复合原语**：{@link PromptInput} 组、{@link Reasoning} 组、{@link Tool} 组。
 *
 * ## 可访问性与 Provider 约定
 *
 * - 使用 {@link Tooltip} 时建议在祖先树中挂载 {@link TooltipProvider}（应用根组件已全局挂载）；
 * - {@link DialogContent} 与 {@link DrawerContent} 内部均须包含对应的 `Title` 组件满足屏幕阅读器要求；
 * - {@link Button} 与各 Trigger 组件优先使用 Base UI `render` prop 组合元素，同时保留 `asChild` 向后兼容。
 *
 * @packageDocumentation
 */

// 基础展示与表单触发
export * from './badge';
export * from './blur-swap-text';
export * from './button';
export * from './card';
export * from './diff-flip-counter';
export * from './docked-rim';
export * from './floating-panel';
export * from './inline-title-editor';
export * from './magic-send-genie';
export * from './separator';
export * from './semantic-timeline-rail';
export * from './status-badge';
export * from './tag-pill';
export * from './tag-registry';
export * from './lucide-icon-picker';
export * from './unified-tag-picker';
export * from './timeline-rail';
export * from './velvet-collapse';

// 弹层与交互导航
export * from './collapsible';
export * from './command';
export * from './custom-hover-context';
export * from './dialog';
export * from './drawer';
export * from './popover';
export * from './segmented-control';
export * from './tabs';
export * from './tooltip';

// 布局与滚动容器
export * from './resizable';
export * from './resize-handle';
export * from './scroll-area';

// AI 对话 Prompt-Kit 复合原语
export * from './prompt-input';
export * from './reasoning';
export * from './tool';
