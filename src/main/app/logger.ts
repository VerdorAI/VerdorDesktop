/**
 * `[Main]` 桌面主进程持久化文件日志模块（落盘 `~/.verdor/desktop/logs/desktop.log`）。
 *
 * @remarks
 * 对应安全与可观测性基线（`spec/0004`）：
 * - 目录权限 `0700`、日志文件权限 `0600`（Unix 平台）；
 * - 逐级 `fs.lstatSync` 校验并严格拒绝符号链接，避免本地低权限链接劫持；
 * - 单文件达 `5 MiB` 时自动轮转为 `desktop.log.1`（至多保留 2 份）；
 * - 写入前对常见令牌与密钥模式执行脱敏，且任何磁盘 I/O 异常均静默降级绝不阻断主进程。
 */

import fs from 'node:fs';
import path from 'node:path';

// ==============================
// 导出日志等级与写入接口
// ==============================

/** `[Main]` 主进程日志级别。 */
export type MainLogLevel = 'INFO' | 'WARN' | 'ERROR';

/** `[Main]` 主进程文件日志器构造选项。 */
export interface DesktopMainLoggerOptions {
  /** 日志文件绝对路径（如 `~/.verdor/desktop/logs/desktop.log`）。 */
  readonly logFilePath: string;
  /** 单文件最大字节上限，超过时滚动至 `<logFilePath>.1`（默认 5 MiB）。 */
  readonly maxFileBytes?: number;
}

const DEFAULT_MAX_LOG_BYTES = 5 * 1024 * 1024;
const SENSITIVE_KEY_RE = /(token|password|secret|authorization|cookie|ticket|pairingcode|authcode|codeverifier)/i;
const SENSITIVE_TOKEN_RE =
  /(Bearer\s+[A-Za-z0-9._~+/=-]+|vhub[nap]?_[A-Za-z0-9_.-]+|"?(?:token|password|secret|authorization|ticket|pairingCode|code_verifier)"?\s*[:=]\s*"?[^\s,;}"']+"?)/gi;

/**
 * `[Main]` 桌面主进程安全文件日志写入器。
 */
export class DesktopMainLogger {
  private readonly logFilePath: string;
  private readonly rotatedFilePath: string;
  private readonly maxFileBytes: number;

  constructor(options: DesktopMainLoggerOptions) {
    this.logFilePath = path.resolve(options.logFilePath);
    this.rotatedFilePath = `${this.logFilePath}.1`;
    this.maxFileBytes =
      options.maxFileBytes && options.maxFileBytes > 0
        ? options.maxFileBytes
        : DEFAULT_MAX_LOG_BYTES;
  }

  /** 返回当前绑定的日志文件路径。 */
  public getFilePath(): string {
    return this.logFilePath;
  }

  /** 写入一条结构化日志行（I/O 异常静默降级）。 */
  public write(
    level: MainLogLevel,
    scope: string,
    message: string,
    details?: Record<string, unknown>,
  ): void {
    try {
      this.ensureSafeDir(path.dirname(this.logFilePath));
      this.rotateIfNeeded();
      this.assertSafeRegularOrAbsent(this.logFilePath);

      const ts = new Date().toISOString();
      const safeScope = sanitizeLogText(scope || 'main');
      const safeMsg = sanitizeLogText(message);
      const extra =
        details && Object.keys(details).length > 0
          ? ` ${sanitizeLogText(safeStringify(details))}`
          : '';
      const line = `[${ts}] [${level}] [${safeScope}] ${safeMsg}${extra}\n`;

      const fd = fs.openSync(
        this.logFilePath,
        fs.constants.O_CREAT | fs.constants.O_APPEND | fs.constants.O_WRONLY,
        0o600,
      );
      try {
        fs.writeSync(fd, line, undefined, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      if (process.platform !== 'win32') {
        try {
          fs.chmodSync(this.logFilePath, 0o600);
        } catch {
          // 忽略非致命权限修正失败
        }
      }
    } catch {
      // 日志落盘失败绝不阻断或崩溃主进程业务流
    }
  }

  public info(scope: string, message: string, details?: Record<string, unknown>): void {
    this.write('INFO', scope, message, details);
  }

  public warn(scope: string, message: string, details?: Record<string, unknown>): void {
    this.write('WARN', scope, message, details);
  }

  public error(scope: string, message: string, details?: Record<string, unknown>): void {
    this.write('ERROR', scope, message, details);
  }

  private ensureSafeDir(dirPath: string): void {
    const parent = path.dirname(dirPath);
    if (parent && parent !== dirPath) {
      this.assertNotSymlinkIfExists(parent);
    }
    this.assertNotSymlinkIfExists(dirPath);
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
    const stat = fs.lstatSync(dirPath);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`Refusing non-directory or symlink log dir: ${dirPath}`);
    }
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(dirPath, 0o700);
      } catch {
        // 忽略受限文件系统上的 chmod 失败
      }
    }
  }

  private assertNotSymlinkIfExists(targetPath: string): void {
    try {
      const stat = fs.lstatSync(targetPath);
      if (stat.isSymbolicLink()) {
        throw new Error(`Refusing symlink path for desktop logs: ${targetPath}`);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return;
      }
      throw err;
    }
  }

  private assertSafeRegularOrAbsent(filePath: string): void {
    try {
      const stat = fs.lstatSync(filePath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error(`Refusing non-regular or symlink log file: ${filePath}`);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return;
      }
      throw err;
    }
  }

  private rotateIfNeeded(): void {
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(this.logFilePath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return;
      }
      throw err;
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`Refusing non-regular or symlink log file: ${this.logFilePath}`);
    }
    if (stat.size < this.maxFileBytes) {
      return;
    }
    this.assertSafeRegularOrAbsent(this.rotatedFilePath);
    try {
      fs.unlinkSync(this.rotatedFilePath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }
    fs.renameSync(this.logFilePath, this.rotatedFilePath);
  }
}

// ==============================
// 导出全局主进程日志单例便捷接口
// ==============================

let globalMainLogger: DesktopMainLogger | null = null;

/**
 * `[Main]` 初始化全局桌面主进程文件日志器。
 */
export function initDesktopMainLogger(
  logFilePath: string,
  options?: { readonly maxFileBytes?: number },
): DesktopMainLogger {
  globalMainLogger = new DesktopMainLogger({
    logFilePath,
    maxFileBytes: options?.maxFileBytes,
  });
  return globalMainLogger;
}

/**
 * `[Main]` 获取当前已初始化的全局桌面主进程日志器（未初始化时返回 `null`）。
 */
export function getDesktopMainLogger(): DesktopMainLogger | null {
  return globalMainLogger;
}

/** `[Main]` 向全局主进程文件日志写入 `INFO` 记录（未初始化时静默忽略）。 */
export function logMainInfo(
  scope: string,
  message: string,
  details?: Record<string, unknown>,
): void {
  globalMainLogger?.info(scope, message, details);
}

/** `[Main]` 向全局主进程文件日志写入 `WARN` 记录（未初始化时静默忽略）。 */
export function logMainWarn(
  scope: string,
  message: string,
  details?: Record<string, unknown>,
): void {
  globalMainLogger?.warn(scope, message, details);
}

/** `[Main]` 向全局主进程文件日志写入 `ERROR` 记录（未初始化时静默忽略）。 */
export function logMainError(
  scope: string,
  message: string,
  details?: Record<string, unknown>,
): void {
  globalMainLogger?.error(scope, message, details);
}

/** `[Main]` 格式化并脱敏日志文本，移除换行注入与常见凭据字段。 */
export function sanitizeLogText(input: string): string {
  return input
    .replace(/[\r\n]+/g, ' ')
    .replace(SENSITIVE_TOKEN_RE, '[REDACTED]')
    .trim();
}

function safeStringify(obj: Record<string, unknown>): string {
  try {
    return JSON.stringify(obj, (key, value) => {
      if (key && SENSITIVE_KEY_RE.test(key) && value !== undefined && value !== null) {
        return '[REDACTED]';
      }
      return value;
    });
  } catch {
    return '[unserializable]';
  }
}
