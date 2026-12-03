/**
 * `[Shared]` IPC 通道常量兼容重导出垫片（Legacy Compatibility Shim）。
 *
 * @remarks
 * 本文件仅用于保持历史导入路径 `src/shared/ipc-channels` 的向后兼容；
 * 实际常量定义维护于 `./contracts/channels` 并经由 `./contracts/index` 统一暴露。
 *
 * @deprecated 请改用 `@shared/contracts/index`（或 `@shared/index`）导入 {@link IPC_INVOKE} 与 {@link IPC_EVENTS}。
 *
 * @packageDocumentation
 */

export { IPC_EVENTS, IPC_INVOKE } from './contracts/channels';
