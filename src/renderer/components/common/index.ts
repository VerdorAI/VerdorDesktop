/**
 * `[Renderer]` 幽篁桌面端跨业务复用通用组件库统一出口。
 *
 * @remarks
 * 本模块运行于渲染进程（`renderer`），在底层 UI 原语（`@/components/ui`）之上提供
 * 面向桌面开发与 Agent 工作台场景的高阶复合能力（如异步防重入按钮、长代码折叠块、
 * Unified/Split 代码差异对比器、防抖搜索框与可变行高虚拟列表等）。
 * 对应设计与规范见 `spec/0007`、`spec/0008`、`spec/0015`、`spec/0018`、`design/0006`、`design/0007`、
 * `design/0009`、`design/0023`、`design/0045`、`design/0085` 与 `design/0086`。
 *
 * ## 模块分组与依赖边界
 *
 * - **无 Store 纯复用通用组件**（仅依赖 Props、React 上下文与底层 UI 原语，可独立复用及单测）：
 *   {@link AsyncActionButton}、{@link CodeBlock}、{@link DiffViewer}（含 {@link parseUnifiedDiff}）、
 *   {@link EmptyState}、{@link KeyValueTable}、{@link MermaidDiagram}、{@link ScrollEdgeBlurFade}、
 *   {@link SearchFilterInput}、{@link ShortcutBadge}、{@link StatusIndicator}、{@link VirtualList}；
 * - **工作台全局浮层与作用域组件**（直接订阅渲染层 Zustand Store 或路由上下文）：
 *   {@link CommandPalette}（依赖 `useUiStore` / `useSessionStore` / `useConnectionStore` 与 TanStack Router）、
 *   {@link ContextualDeviceScopePill}（跨功能共享的多机作用域切换胶囊，遵守 `spec/0018`）、
 *   {@link QuitGuardHud}（监听主进程 {@link QuitGuardState} 退出保护胶囊提示）、
 *   {@link ToastViewport}（依赖 `useUiStore` 通知队列，含 {@link DEFAULT_TOAST_DURATION_MS} 与 {@link MAX_VISIBLE_TOASTS}）；
 * - **按需子路径组件**（因体积或独立职责经显式子路径按需导入，未从本聚合入口重导出）：
 *   `MediaLightboxModal` / `MediaStackThumbCard` / `QuickLookPreviewBubble` / `mediaAssetLoader` / `mediaLightbox.store`（`design/0086`）、
 *   `ErrorMessage`（`design/0079`）、`MountLabel`、`pluginMentionVisual` 与 `useHighlightedCodeLines`。
 *
 * ## 内部辅助模块边界
 *
 * 同目录下的 `commandPaletteItems` 属于 {@link CommandPalette} 的内部动作清单与排序辅助模块，
 * 未从本入口对外重导出，外部业务模块禁止绕过入口直接引用内部实现细节。
 *
 * @example
 * ```tsx
 * import { AsyncActionButton, EmptyState, StatusIndicator } from '@/components/common';
 *
 * function ConnectionStatus({ busy, onRetry }: { busy: boolean; onRetry: () => Promise<void> }) {
 *   return (
 *     <EmptyState
 *       icon={<StatusIndicator status={busy ? 'connecting' : 'idle'} />}
 *       title="尚未连接守护进程"
 *       action={<AsyncActionButton onClick={onRetry}>重新连接</AsyncActionButton>}
 *     />
 *   );
 * }
 * ```
 *
 * @packageDocumentation
 */

// 通用业务交互与展示组件
export * from './AsyncActionButton';
export * from './CodeBlock';
export * from './DiffViewer';
export * from './EmptyState';
export * from './KeyValueTable';
export * from './MermaidDiagram';
export * from './ScrollEdgeBlurFade';
export * from './SearchFilterInput';
export * from './ShortcutBadge';
export * from './StatusIndicator';
export * from './VirtualList';

// 全局工作台浮层与导航组件
export * from './CommandPalette';
export * from './ContextualDeviceScopePill';
export * from './QuitGuardHud';
export * from './ToastViewport';
