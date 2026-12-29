/**
 * `[Renderer]` 幽篁插件声明式界面（`ui.sdui@v1`）安全渲染器、白名单表达式求值器、宿主机活动投影与双层视图缓存模块。
 *
 * @remarks
 * 本模块仅运行于渲染进程（`[Renderer]`），用于在宿主原生 React 树中渲染来自后端守护进程的
 * 声明式 `PluginViewDocumentDto` 视图描述，同时通过白名单解析器、注册式宿主原生原语（`file_tree` /
 * `diff_viewer` / `git_graph` / `file_preview` / `comment_thread` / `entity_sidebar` / `sprite_sheet`）、
 * 显式 Opt-in 条件轮询调度器（`primitives/pollingScheduler.ts`）、零 CSP 放宽安全头像代理
 * （`primitives/SduiUserAvatar.tsx`）与五段式隔离缓存保障安全性与切换流畅度。
 * 对应设计与规范见 `spec/0005`、`spec/0008`、`design/0005`、`design/0078`（v2.1）与 `design/0091`。
 *
 * ## 核心能力分组
 *
 * - **声明式视图渲染**：{@link SduiRenderer}、{@link SduiRendererProps}、{@link SduiActionContext}；
 * - **安全表达式沙箱**：{@link evaluateSafeExpr}、{@link evaluateSafeBool}、{@link interpolateSafeText}、{@link resolveSafeStatePath}；
 * - **宿主脱敏活动态与序列帧原语（`design/0091`）**：{@link useSduiHostActivity}、{@link deriveHostActivitySnapshot}、
 *   {@link mergeSduiHostState}、{@link SduiSpriteSheetNode}、{@link SpriteSheetRuntimeContext}；
 * - **视图缓存与增量补丁**：{@link PluginViewCache}、{@link sharedPluginViewCache}、
 *   {@link CachedPluginViewEntry}、{@link buildPluginViewCacheKey}、{@link parseStateJsonSafe}、
 *   {@link applyPluginViewPatches}。
 *
 * ## 安全红线与状态边界
 *
 * - 表达式引擎严格禁止 `eval` / `new Function` 与原型链键（`__proto__` / `constructor` / `prototype`）访问；
 * - {@link PluginViewCache} 采用内存 `Map` + 异步 IndexedDB（`verdor-plugin-sdui-cache-v2`）双层持久化，
 *   按 `(nodeKey, workspaceScope, pluginId, viewId, slot)` 隔离，在不支持 `indexedDB` 的测试或隐私模式下自动降级为纯内存模式；
 * - 内部子组件（`SduiNode`、`SduiTableNode`、`primitives/*`）与语义样式映射表保留在模块内部，外部调用方统一通过本入口导入。
 *
 * @example
 * ```tsx
 * import { SduiRenderer, type SduiRendererProps } from '@/features/plugins/sdui';
 *
 * function Panel(props: SduiRendererProps) {
 *   return <SduiRenderer {...props} />;
 * }
 * ```
 *
 * @packageDocumentation
 */

export { SduiRenderer, type SduiActionContext, type SduiRendererProps } from './SduiRenderer';
export { SduiNode, type SduiNodeRenderProps } from './SduiNode';
export { SduiHostContext, type SduiHostContextValue } from './primitives/context';
export { TONE_BADGE_CLASS, TONE_TEXT_CLASS } from './sduiStyles';
export {
  evaluateSafeBool,
  evaluateSafeExpr,
  interpolateSafeText,
  resolveSafeStatePath,
} from './safeExpr';
export {
  deriveHostActivitySnapshot,
  mergeSduiHostState,
  useSduiHostActivity,
  type DeriveHostActivityInput,
  type SduiHostActivitySnapshot,
  type SduiHostActivityState,
} from './hostActivity';
export {
  SduiSpriteSheetNode,
  SpriteSheetRuntimeContext,
  computePolarSectorIndex,
  encodeAlphaHitBitmap,
  resolveSpriteSheetTrack,
  type ResolvedSpriteTrackResult,
  type SduiSpriteSheetNodeProps,
  type SpriteSheetDragOverrideTracks,
  type SpriteSheetPointerAngleTrack,
  type SpriteSheetRuntimeContextValue,
  type SpriteSheetTrackBinding,
  type SpriteSheetTrackConfig,
} from './primitives/SduiSpriteSheetNode';
export {
  PluginViewCache,
  applyPluginViewPatches,
  buildPluginViewCacheKey,
  parseStateJsonSafe,
  sharedPluginViewCache,
  type CachedPluginViewEntry,
} from './viewCache';
