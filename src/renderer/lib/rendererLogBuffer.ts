/**
 * `[Renderer]` 渲染层有界内存运行日志环（`design/0077`）。
 *
 * @remarks
 * 同时服务于 Electron 桌面渲染进程与纯静态 Web SPA：
 * - 上限 `500` 条记录与 `512 KiB` UTF-8 总字节预算（FIFO 淘汰，避免内存持续增长）；
 * - 在 `Providers` 挂载时非侵入式捕获 `window` `error` / `unhandledrejection`、
 *   `console.warn` / `console.error`（完整保留原控制台输出）及主进程 `streamError` 推送，
 *   并在 `ErrorBoundary.componentDidCatch` 记录脱敏渲染崩溃摘要；
 * - 每条记录在入环前即经 {@link sanitizeDiagnosticText} 基础脱敏，导出时还会按用户选项再过统一脱敏器。
 */

import type {
  RendererLogEntry,
  RendererLogLevel,
} from '@shared/contracts/apis/diagnostics';
import { sanitizeDiagnosticText } from '@shared/diagnostics';

// ==============================
// 导出常量、采集写入与快照读取接口
// ==============================

const MAX_RENDERER_LOG_ENTRIES = 500;
const MAX_RENDERER_LOG_TOTAL_BYTES = 512 * 1024;
const MAX_SINGLE_MESSAGE_CHARS = 4096;

interface BufferedRendererEntry {
  readonly entry: RendererLogEntry;
  readonly byteSize: number;
}

const ring: BufferedRendererEntry[] = [];
let totalBufferedBytes = 0;
let installedRefCount = 0;
let uninstallGlobalHooks: (() => void) | null = null;

/**
 * `[Renderer]` 向渲染层有界内存环追加一条脱敏运行记录。
 */
export function recordRendererLog(
  level: RendererLogLevel,
  scope: string,
  message: string,
  timestampUnixMs: number = Date.now(),
): void {
  const raw = String(message ?? '').trim();
  if (!raw) {
    return;
  }
  const clipped =
    raw.length > MAX_SINGLE_MESSAGE_CHARS
      ? `${raw.slice(0, MAX_SINGLE_MESSAGE_CHARS)}…`
      : raw;
  const cleaned = sanitizeDiagnosticText(clipped).text;
  const safeScope = String(scope || 'renderer')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 64);
  const entry: RendererLogEntry = {
    timestampUnixMs: Number.isFinite(timestampUnixMs) ? timestampUnixMs : Date.now(),
    level,
    scope: safeScope || 'renderer',
    message: cleaned,
  };
  const byteSize = estimateUtf8Bytes(entry.scope) + estimateUtf8Bytes(entry.message) + 48;
  ring.push({ entry, byteSize });
  totalBufferedBytes += byteSize;

  while (
    ring.length > MAX_RENDERER_LOG_ENTRIES ||
    (totalBufferedBytes > MAX_RENDERER_LOG_TOTAL_BYTES && ring.length > 1)
  ) {
    const removed = ring.shift();
    if (removed) {
      totalBufferedBytes = Math.max(0, totalBufferedBytes - removed.byteSize);
    }
  }
}

/**
 * `[Renderer]` 获取渲染层近期日志只读快照（可选按 `sinceUnixMs` 过滤）。
 */
export function getRendererLogSnapshot(options?: {
  readonly sinceUnixMs?: number;
}): RendererLogEntry[] {
  const since = options?.sinceUnixMs ?? 0;
  if (since <= 0) {
    return ring.map((item) => item.entry);
  }
  return ring
    .filter((item) => item.entry.timestampUnixMs >= since)
    .map((item) => item.entry);
}

/**
 * `[Renderer]` 清空渲染层日志环（主要用于单元测试隔离）。
 */
export function clearRendererLogBuffer(): void {
  ring.length = 0;
  totalBufferedBytes = 0;
}

/**
 * `[Renderer]` 安装全局渲染错误与控制台告警/错误非侵入式捕获钩子（引用计数安全兼容 React StrictMode）。
 *
 * @returns 幂等的卸载恢复函数
 */
export function installRendererLogCapture(): () => void {
  installedRefCount += 1;
  if (installedRefCount === 1) {
    uninstallGlobalHooks = mountGlobalCaptureHooks();
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    installedRefCount = Math.max(0, installedRefCount - 1);
    if (installedRefCount === 0 && uninstallGlobalHooks) {
      const cleanup = uninstallGlobalHooks;
      uninstallGlobalHooks = null;
      cleanup();
    }
  };
}

// ==============================
// 私有全局钩子装配与格式化辅助
// ==============================

function mountGlobalCaptureHooks(): () => void {
  const cleanups: Array<() => void> = [];

  if (typeof window !== 'undefined') {
    const onError = (event: ErrorEvent) => {
      const detail = event.error instanceof Error
        ? event.error.stack || event.error.message
        : event.message || 'Unknown window error';
      recordRendererLog('error', 'window.error', detail);
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const detail =
        reason instanceof Error
          ? reason.stack || reason.message
          : formatUnknownArg(reason);
      recordRendererLog('error', 'unhandledrejection', detail);
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    cleanups.push(() => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    });
  }

  if (typeof console !== 'undefined') {
    const origWarn = console.warn;
    const origError = console.error;
    let reentrant = false;

    console.warn = (...args: unknown[]) => {
      if (!reentrant) {
        reentrant = true;
        try {
          recordRendererLog('warn', 'console.warn', formatConsoleArgs(args));
        } finally {
          reentrant = false;
        }
      }
      origWarn.apply(console, args);
    };

    console.error = (...args: unknown[]) => {
      if (!reentrant) {
        reentrant = true;
        try {
          recordRendererLog('error', 'console.error', formatConsoleArgs(args));
        } finally {
          reentrant = false;
        }
      }
      origError.apply(console, args);
    };

    cleanups.push(() => {
      console.warn = origWarn;
      console.error = origError;
    });
  }

  return () => {
    for (const fn of cleanups) {
      try {
        fn();
      } catch {
        // 清理阶段静默忽略异常
      }
    }
  };
}

function formatConsoleArgs(args: readonly unknown[]): string {
  return args.map(formatUnknownArg).filter(Boolean).join(' ');
}

function formatUnknownArg(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Error) {
    return value.stack || `${value.name}: ${value.message}`;
  }
  try {
    return JSON.stringify(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

function estimateUtf8Bytes(str: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).byteLength;
  }
  return str.length * 2;
}
