/**
 * `[Shared]` 共享领域类型与桌面桥接 API 兼容重导出垫片（Legacy Compatibility Shim）。
 *
 * @remarks
 * 本文件同时重导出 `./types/index` 与 `./contracts/desktop-api`，用于维持既有的
 * `src/shared/types`（文件解析优先级高于 `types/index.ts`）相对路径引用向后兼容。
 *
 * @deprecated 新代码请按职责从 `@shared/types/index`、`@shared/contracts/index` 或 `@shared/index` 导入。
 *
 * @packageDocumentation
 */

export * from './types/index';
export * from './contracts/desktop-api';
