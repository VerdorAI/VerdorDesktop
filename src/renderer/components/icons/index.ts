/**
 * `[Renderer]` 幽篁桌面端多色自定义 SVG 图标库统一出口。
 *
 * @remarks
 * 本模块仅运行于渲染进程（`renderer`），承载品牌徽标、文件类型徽标、Agent Harness 品牌图标
 * 与幽篁灵六态情绪图标。与 `lucide-react` 单色线性 UI 图标严格分层：本模块内所有图标均基于
 * {@link IconBase} 保留显式多色填充、渐变与 CSS 主题令牌，不得覆写为单一 `currentColor`。
 *
 * ## 核心能力分组
 *
 * - **图标容器基座**：{@link IconBase}、{@link IconBaseProps}；
 * - **幽篁品牌徽标**：{@link VerdorBrandIcon}、{@link VerdorBrandIconProps}；
 * - **文件与目录类型多色图标**：{@link FileTypeColorIcon}、{@link FolderTypeColorIcon}、{@link resolveFileTypeKind}、{@link resolveFileTypeSymbolKey}、{@link resolveFolderSymbolKey} 及常用语言快捷图标；
 * - **Agent Harness 品牌图标**：{@link HarnessBrandIcon}、{@link getHarnessBrandIcon} 与各 Harness 独立徽标；
 * - **幽篁灵（Verdor Pet）状态图标**：{@link PetMoodIcon}、{@link PET_MOOD_LABELS}。
 *
 * ## 可访问性与使用约定
 *
 * - 纯装饰性图标可省略 `label`，底层会自动注入 `aria-hidden="true"`；
 * - 独立传达状态或语义的图标（如状态栏与浮窗）应传入中文 `label`，以启用 `role="img"` 与 `aria-label`；
 * - 多实例同屏渲染的渐变图标均通过 `React.useId()` 隔离 `<linearGradient>` ID，无需手动传参。
 *
 * @example
 * ```tsx
 * import { HarnessBrandIcon, PetMoodIcon, PET_MOOD_LABELS } from '@/components/icons';
 *
 * function HeaderBadges() {
 *   return (
 *     <div className="flex items-center gap-2">
 *       <HarnessBrandIcon kind="bamboo" size={18} />
 *       <PetMoodIcon mood="running" size={20} label={PET_MOOD_LABELS.running} />
 *     </div>
 *   );
 * }
 * ```
 *
 * @packageDocumentation
 */

export * from './IconBase';
export * from './VerdorBrandIcon';
export * from './FileTypeColorIcons';
export * from './fileTypeIconRegistry';
export * from './HarnessBrandIcons';
export * from './PetMoodIcons';
export * from './aiBrandRegistry';
export * from './aiBrandResolver';
export * from './AiBrandIcon';
