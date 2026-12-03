/**
 * `[Shared]` 插件领域类型与协议归一化兼容出口。
 *
 * @remarks
 * 原单文件实现已按职责拆分为 `./plugin/manifest`、 `./plugin/view` 与 `./plugin/normalizers`，
 * 本文件保留完整重导出以保障既有的 `@shared/types/plugin` 导入路径 100% 向后兼容。
 *
 * @packageDocumentation
 */

export * from './plugin/index';
