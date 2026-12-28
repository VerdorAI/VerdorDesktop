/**
 * `[Shared]` 诊断日志脱敏、时间范围过滤与零依赖标准 PKZIP 打包共享入口（`design/0077`、`design/0085`）。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 纯 TypeScript 层（零 Electron / DOM / Node 原生绑定），供主进程与纯 Web SPA
 * 共同复用诊断日志导出管线；多设备场景下支持按设备别名/ID 规范化 ZIP 子目录并做双层强脱敏。
 *
 * ## 核心能力分组
 *
 * - **敏感信息脱敏**：{@link sanitizeDiagnosticText}、{@link sanitizeDiagnosticValue}、
 *   {@link maskAccountIdentifier}、{@link REDACTED_PLACEHOLDER}；
 * - **日志时间窗过滤与尾截断**：{@link filterDiagnosticLogLinesSince}、{@link resolveSinceUnixMs}、
 *   {@link tailTruncateUtf8OnLineBoundary}、{@link buildDiagnosticArchiveFileName}；
 * - **零依赖 PKZIP 打包**：{@link buildZipArchive}、{@link computeCrc32}、{@link normalizeZipEntryName}。
 *
 * @packageDocumentation
 */

export {
  REDACTED_PLACEHOLDER,
  maskAccountIdentifier,
  sanitizeDiagnosticText,
  sanitizeDiagnosticValue,
  type DiagnosticRedactionOptions,
  type DiagnosticRedactionResult,
} from './redact';

export {
  DIAGNOSTIC_LOG_TRUNCATED_BANNER,
  buildDiagnosticArchiveFileName,
  filterDiagnosticLogLinesSince,
  parseDiagnosticLogLineTimestampMs,
  resolveSinceUnixMs,
  tailTruncateUtf8OnLineBoundary,
} from './time-filter';

export {
  buildZipArchive,
  computeCrc32,
  normalizeZipEntryName,
  type BuildZipArchiveOptions,
  type RawDeflateFn,
  type ZipEntryInput,
} from './zip';
