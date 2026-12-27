/**
 * `[Renderer]` 幽篁插件声明式界面（`ui.sdui@v1`）安全渲染器、白名单表达式求值器与双层视图缓存模块。
 *
 * @remarks
 * 本模块仅运行于渲染进程（`[Renderer]`），用于在宿主原生 React 树中渲染来自后端守护进程的
 * 声明式 `PluginViewDocumentDto` 视图描述，同时通过白名单解析器与双层缓存保障安全性与切换流畅度。
 * 对应设计与规范见 `spec/0005`、`spec/0008` 与 `design/0005`。
 *
 * ## 核心能力分组
 *
 * - **声明式视图渲染**：{@link SduiRenderer}、{@link SduiRendererProps}、{@link SduiActionContext}；
 * - **安全表达式沙箱**：{@link evaluateSafeExpr}、{@link evaluateSafeBool}、{@link interpolateSafeText}；
 * - **视图缓存与增量补丁**：{@link PluginViewCache}、{@link sharedPluginViewCache}、
 *   {@link CachedPluginViewEntry}、{@link buildPluginViewCacheKey}、{@link parseStateJsonSafe}、
 *   {@link applyPluginViewPatches}。
 *
 * ## 安全红线与状态边界
 *
 * - 表达式引擎严格禁止 `eval` / `new Function` 与原型链键（`__proto__` / `constructor` / `prototype`）访问；
 * - {@link PluginViewCache} 采用内存 `Map` + 异步 IndexedDB 双层持久化，在不支持 `indexedDB` 的测试或
 *   隐私模式下自动降级为纯内存模式；
 * - 内部子组件（`SduiNode`、`SduiTableNode`）与语义样式映射表保留在模块内部，外部调用方统一通过本入口导入。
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
