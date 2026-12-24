/**
 * `[Renderer]` 会话标签图标与纸墨语义色注册表兼容出口（真源已下沉至 `@/components/ui/tag-registry`）。
 *
 * @remarks
 * 依据 `design/0082` 与 `spec/0018` §三，标签注册表原语下沉至 `@/components/ui/tag-registry`，
 * 本文件保留薄再导出以确保既有 `sidebar` 模块零破坏兼容。
 */

export * from '@/components/ui/tag-registry';
