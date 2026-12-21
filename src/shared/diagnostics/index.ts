/**
 * `[Shared]` 诊断日志脱敏、时间过滤与零依赖 PKZIP 打包共享入口。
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
