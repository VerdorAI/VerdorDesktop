/**
 * `[Shared]` gRPC 协议常量与线缆类型兼容重导出垫片（Legacy Compatibility Shim）。
 *
 * @remarks
 * 本文件保留既有的 `src/shared/proto-types` 导入路径兼容性，完整转出 `./proto-loader`
 * 中的 `ZEPHYR_PROTOCOL_VERSION`、客户端接口及 Proto 线缆类型。
 *
 * @deprecated 新代码请直接从 `@shared/proto-loader` 或 `@shared/index` 导入所需协议常量与类型。
 *
 * @packageDocumentation
 */

export * from './proto-loader';
