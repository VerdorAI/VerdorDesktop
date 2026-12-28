/**
 * `[Renderer]` 本地文件片段滑动窗口裁剪、有界 LRU 内存缓存（64 条 / 1 MiB / 15s TTL）与多设备隔离数据源模块。
 *
 * @remarks
 * 承接 `design/0015 §3`（999 行首窗预算与前置 120 行上下文）、`design/0085`（按 `nodeId` 隔离多设备路径缓存）
 * 与 `incidents/0017`（全缓存有界 LRU 防泄漏）。
 */

import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  extractFirstLine,
  resolveLanguageMetadata,
} from '@/components/code-editor/languages/detect';
import { getFilePreviewKind } from '@/features/right-side/files/filePreview';
import { getVerdorClient } from '@/platform/runtime';
import { deriveNodeIdFromConnection, useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { sanitizeWorkspaceRpcRoot } from '@/stores/workspace/helpers';
import {
  getProjectPathContextSnapshot,
  resolveWorkspaceOrExternalTarget,
  tryNormalizeWorkspaceRelativePath,
} from '@/stores/workspace/pathResolver';
import type { FileLinkTarget } from './linkRouter';

// ==============================
// 导出文件预览预算与缓存容量常量
// ==============================

/** 单个文件预览窗口允许渲染的最大行数（`design/0015 §3`；上限 999 行以保持首窗行号 3 位数，避免千位行号槽多占一格）。 */
export const FILE_PREVIEW_MAX_LINES = 999;
/** 单个文件预览窗口允许携带的最大总字符数（含换行符）。 */
export const FILE_PREVIEW_MAX_CHARS = 100_000;
/** 单个代码行展示的最大字符宽度，超出部分以省略号截断。 */
export const FILE_PREVIEW_MAX_LINE_CHARS = 2_000;
/** 当链接定位至目标行号时，在目标行上方保留的前置上下文行数。 */
export const FILE_PREVIEW_CONTEXT_BEFORE_LINES = 120;
/** 本地文件片段内存缓存条目过期时间（毫秒）。 */
export const FILE_PREVIEW_CACHE_TTL_MS = 15_000;
/** 本地文件片段内存 LRU 缓存允许保留的最大条目数。 */
export const FILE_PREVIEW_CACHE_MAX_ENTRIES = 64;
/** 本地文件片段内存 LRU 缓存允许占用的最大估算字节数（1 MiB）。 */
export const FILE_PREVIEW_CACHE_MAX_BYTES = 1024 * 1024;

// ==============================
// 导出切片窗口与数据源类型契约
// ==============================

/**
 * 经过窗口裁剪与单行截断后的单行代码视图数据。
 */
export interface SlicedFileLine {
  /** 原始文件中的 1 基行号。 */
  readonly lineNumber: number;
  /** 裁剪后的当前行文本（可能末尾附带 `…`）。 */
  readonly text: string;
  /** 该行是否因超出 {@link FILE_PREVIEW_MAX_LINE_CHARS} 或总字符预算而被截断。 */
  readonly truncated: boolean;
  /** 该行是否位于链接指定的目标高亮行范围之内。 */
  readonly highlighted: boolean;
}

/**
 * 裁剪完毕的文件预览滑动窗口结构。
 */
export interface FilePreviewWindow {
  /** 窗口包含的有序代码行集合。 */
  readonly lines: readonly SlicedFileLine[];
  /** 窗口首行对应的 1 基行号。 */
  readonly startLine: number;
  /** 窗口末行对应的 1 基行号。 */
  readonly endLine: number;
  /** 源文件总行数（规范化换行后，去除末尾空尾行）。 */
  readonly totalLines: number;
  /** 当前窗口实际输出的总字符数。 */
  readonly totalChars: number;
  /** 是否因总行数超出 {@link FILE_PREVIEW_MAX_LINES} 或存在前置截断而未完整展示全文件。 */
  readonly truncatedByLines: boolean;
  /** 是否因总字符数触及 {@link FILE_PREVIEW_MAX_CHARS} 或内存字节上限而提前截断。 */
  readonly truncatedByChars: boolean;
  /** 规范化并钳制到合法范围后的目标定位起始行号。 */
  readonly targetLine?: number;
  /** 规范化并钳制到合法范围后的高亮结束行号。 */
  readonly highlightEndLine?: number;
}

/**
 * 向文件片段提供器发起读取请求时的参数结构。
 */
export interface FileSnippetReadParams {
  /** 可选目标设备节点标识（用于多设备并发池路由与 LRU 缓存隔离）。 */
  readonly nodeId?: string;
  /** 当前工作区根目录路径。 */
  readonly workspaceRoot: string;
  /** 目标文件的相对或绝对路径。 */
  readonly filePath: string;
  /** 可选当前文档所在目录（用于基于工作区或外部目录消解相对路径）。 */
  readonly baseDir?: string;
  /** 可选目标起始行号（1 基）。 */
  readonly startLine?: number;
  /** 可选目标结束行号（1 基）。 */
  readonly endLine?: number;
  /** 是否允许读取白名单位图图片二进制载荷（缺省按文件扩展名自动判定）。 */
  readonly allowImage?: boolean;
}

/**
 * 构造按节点隔离的文件片段缓存复合键 `${nodeId || 'default'}::${workspaceRoot}\n${filePath}`，
 * 防止两台设备上相同 `(workspaceRoot, filePath)` 路径在共享 LRU 缓存中发生碰撞（`design/0085`）。
 */
export function buildFileSnippetCacheKey(
  nodeId: string | null | undefined,
  workspaceRoot: string,
  filePath: string,
): string {
  const normalizedNode = (nodeId ?? '').trim() || 'default';
  return `${normalizedNode}::${workspaceRoot}\n${filePath}`;
}

/**
 * 解析后的文件片段读取目标（区分工作区内路径与仓库外受控外部路径）。
 */
export type SnippetReadTarget =
  | { readonly kind: 'workspace'; readonly workspaceRoot: string; readonly relativePath: string }
  | { readonly kind: 'external'; readonly externalPath: string };

/**
 * 文件片段读取结果载荷。
 */
export interface FileSnippetResult {
  /** 实际命中的文件路径。 */
  readonly filePath: string;
  /** 读取到的文件文本正文（二进制位图预览时为空串）。 */
  readonly content: string;
  /** 推断或显式声明的编程语言标识（如 `'typescript'`、`'go'`）。 */
  readonly language?: string;
  /** 片段来源渠道标识（工作区 RPC、受控外部只读 RPC、会话工具上下文或自定义测试注入）。 */
  readonly sourceKind: 'workspace_rpc' | 'external_rpc' | 'session_context' | 'custom';
  /** 外部读取时由守护进程展开并解析符号链接后的规范磁盘路径。 */
  readonly resolvedPath?: string;
  /** 图片预览时的白名单位图原始字节载荷（仅 PNG / JPEG / WebP / GIF / ICO）。 */
  readonly imageBytes?: Uint8Array;
  /** 图片预览时的安全 MIME 类型（如 `'image/png'`、`'image/svg+xml'`）。 */
  readonly imageMime?: string;
  /** 可选已就绪的安全图片预览地址（用于静态或单测注入）。 */
  readonly imageDataUrl?: string;
  /** 原始文件总字节数（用于底栏展示紧凑体积）。 */
  readonly totalBytes?: number;
}

/**
 * 文件片段读取失败原因分类（用于区分确定性不可预览态与可重试临时故障）。
 */
export type FileSnippetFailureReason =
  | 'not_found'
  | 'binary'
  | 'is_directory'
  | 'permission_denied'
  | 'too_large'
  | 'unimplemented'
  | 'outside_workspace'
  | 'transient_error';

/**
 * 文件片段不可用结果载荷（不写入正向正文缓存，避免锁死后续重试）。
 */
export interface FileSnippetUnavailable {
  readonly kind: 'unavailable';
  readonly reason: FileSnippetFailureReason;
  readonly retryable: boolean;
}

/**
 * 文件片段读取的结构化结果辨析联合类型。
 */
export type FileSnippetOutcome =
  | { readonly kind: 'ok'; readonly snippet: FileSnippetResult }
  | FileSnippetUnavailable;

/**
 * 抽象文件片段数据源接口。
 *
 * @remarks
 * 默认通过 `WorkspaceService.ReadWorkspaceFile` / `ReadExternalFile` 异步读取文本，
 * 并在旧版服务未实现或临时故障时回退至活动会话工具上下文；可选提供 {@link readFileSnippetOutcome}
 * 以返回结构化失败原因与可重试语义。
 */
export interface FileSnippetSource {
  /** 异步读取指定路径的文件内容快照；未找到或不可读取时返回 `null`。 */
  readFileSnippet(params: FileSnippetReadParams): Promise<FileSnippetResult | null>;
  /** 可选结构化读取入口，区分确定性失败（不存在/二进制/无权限）与可重试临时故障。 */
  readFileSnippetOutcome?(params: FileSnippetReadParams): Promise<FileSnippetOutcome>;
}

// 文件片段 LRU 缓存内部记录项（仅保存正向有效正文，绝不缓存 null 负结果）
interface CachedFileSnippetEntry {
  readonly key: string;                  // 缓存复合键（`${workspaceRoot}\n${filePath}`）
  readonly result: FileSnippetResult;    // 缓存的有效片段正文
  readonly bytes: number;                // 估算占用的 UTF-16 内存字节数
  readonly expiresAt: number;            // 绝对过期时间戳（毫秒）
}

/**
 * 调用 {@link sliceFilePreviewWindow} 时的窗口定位行为选项。
 */
export interface SliceFilePreviewOptions {
  /**
   * 当链接未指定行号，或目标行号位于首个 {@link FILE_PREVIEW_MAX_LINES} 行窗口内时，
   * 强制从第 `1` 行起始截取，以完整保留 Markdown 文档头部 Frontmatter 与章节结构。
   */
  readonly preserveFromStartWithinMaxLines?: boolean;
}

// ==============================
// 导出窗口切片函数与 LRU 缓存类
// ==============================

/**
 * `[Renderer]` 按 `design/0015 §3` 内存与长度上限约束将文件全文裁剪为预览窗口。
 *
 * @remarks
 * 统一 `\r\n` 并移除末尾空尾行后，默认保留目标行前 120 行上下文，最多截取 999 行与 100,000 总字符，
 * 单行超出 2,000 字符时截断并附带 `…`（首行即超限则保留首行截断片段）；
 * 若传入 `preserveFromStartWithinMaxLines: true` 且目标行号在首个 999 行窗口内，则固定从第 1 行起截取。
 *
 * @param content - 原始文件全文字符串
 * @param targetLine - 可选链接定位起始行号（1 基；非正数或 `NaN` 视作无定位）
 * @param endLine - 可选链接定位结束行号（1 基；小于 `targetLine` 时回退等于 `targetLine`）
 * @param options - 可选窗口起始定位行为选项
 * @returns 裁剪后的只读 {@link FilePreviewWindow} 预览窗口
 */
export function sliceFilePreviewWindow(
  content: string,
  targetLine?: number,
  endLine?: number,
  options?: SliceFilePreviewOptions,
): FilePreviewWindow {
  const normalized = content.replace(/\r\n/g, '\n');
  const rawLines = normalized.split('\n');
  if (rawLines.length > 1 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop();
  }
  const totalLines = rawLines.length;

  const validTarget =
    typeof targetLine === 'number' && Number.isFinite(targetLine) && targetLine >= 1
      ? Math.min(Math.floor(targetLine), Math.max(1, totalLines))
      : undefined;
  const validEnd =
    validTarget !== undefined &&
    typeof endLine === 'number' &&
    Number.isFinite(endLine) &&
    endLine >= validTarget
      ? Math.min(Math.floor(endLine), Math.max(1, totalLines))
      : validTarget;

  const keepFromTop =
    Boolean(options?.preserveFromStartWithinMaxLines) &&
    (validTarget === undefined || validTarget <= FILE_PREVIEW_MAX_LINES);
  const startIndex =
    !keepFromTop && validTarget !== undefined
      ? Math.max(0, validTarget - 1 - FILE_PREVIEW_CONTEXT_BEFORE_LINES)
      : 0;
  const maxEndIndex = Math.min(totalLines, startIndex + FILE_PREVIEW_MAX_LINES);
  const truncatedByLines = maxEndIndex < totalLines || startIndex > 0;

  const lines: SlicedFileLine[] = [];
  let totalChars = 0;
  let truncatedByChars = false;

  for (let idx = startIndex; idx < maxEndIndex; idx++) {
    const rawLine = rawLines[idx] ?? '';
    const lineTruncated = rawLine.length > FILE_PREVIEW_MAX_LINE_CHARS;
    const text = lineTruncated
      ? `${rawLine.slice(0, FILE_PREVIEW_MAX_LINE_CHARS - 1)}…`
      : rawLine;

    const lineCost = text.length + (lines.length > 0 ? 1 : 0);
    if (totalChars + lineCost > FILE_PREVIEW_CACHE_MAX_BYTES) {
      truncatedByChars = true;
      break;
    }

    if (totalChars + lineCost > FILE_PREVIEW_MAX_CHARS) {
      const remaining = FILE_PREVIEW_MAX_CHARS - totalChars - (lines.length > 0 ? 1 : 0);
      if (lines.length === 0 && remaining > 1) {
        const clipped = `${text.slice(0, remaining - 1)}…`;
        const lineNumber = idx + 1;
        lines.push({
          lineNumber,
          text: clipped,
          truncated: true,
          highlighted:
            validTarget !== undefined &&
            validEnd !== undefined &&
            lineNumber >= validTarget &&
            lineNumber <= validEnd,
        });
        totalChars += clipped.length;
      }
      truncatedByChars = true;
      break;
    }

    const lineNumber = idx + 1;
    lines.push({
      lineNumber,
      text,
      truncated: lineTruncated,
      highlighted:
        validTarget !== undefined &&
        validEnd !== undefined &&
        lineNumber >= validTarget &&
        lineNumber <= validEnd,
    });
    totalChars += lineCost;
  }

  const firstLineNumber = lines[0]?.lineNumber ?? startIndex + 1;
  const lastLineNumber = lines[lines.length - 1]?.lineNumber ?? firstLineNumber;

  return {
    lines,
    startLine: firstLineNumber,
    endLine: lastLineNumber,
    totalLines,
    totalChars,
    truncatedByLines,
    truncatedByChars,
    ...(validTarget !== undefined ? { targetLine: validTarget } : {}),
    ...(validEnd !== undefined ? { highlightEndLine: validEnd } : {}),
  };
}

function unrefTimerIfSupported(timer: ReturnType<typeof setTimeout>): void {
  if (
    typeof timer === 'object' &&
    timer !== null &&
    'unref' in timer &&
    typeof (timer as { unref?: unknown }).unref === 'function'
  ) {
    (timer as { unref: () => void }).unref();
  }
}

/**
 * `[Renderer]` 将文件片段读取异常归一化为结构化 {@link FileSnippetUnavailable}。
 *
 * @remarks
 * 明确区分确定性错误（不存在、目录、无权限、超限、接口未实现）与可重试瞬时故障（网络抖动、超时、服务繁忙）。
 */
export function classifySnippetReadError(error: unknown): FileSnippetUnavailable {
  if (isReadWorkspaceFileUnimplemented(error)) {
    return { kind: 'unavailable', reason: 'unimplemented', retryable: false };
  }
  const code = (error as { code?: unknown; grpcCode?: unknown } | null)?.code;
  const grpcCode = (error as { grpcCode?: unknown } | null)?.grpcCode;
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (
    code === 5 ||
    grpcCode === 5 ||
    /\bNOT_FOUND\b|\bENOENT\b|no such file|不存在|未找到/i.test(message)
  ) {
    return { kind: 'unavailable', reason: 'not_found', retryable: false };
  }
  if (/is a directory|\bEISDIR\b|目录/i.test(message)) {
    return { kind: 'unavailable', reason: 'is_directory', retryable: false };
  }
  if (
    code === 7 ||
    grpcCode === 7 ||
    code === 'PERMISSION_DENIED' ||
    code === 'EACCES' ||
    code === 'EPERM' ||
    /\bPERMISSION_DENIED\b|\bEACCES\b|\bEPERM\b|permission denied|access denied|operation not permitted|无权限|暂无权限|没有.*权限|权限不足|拒绝访问/i.test(
      message,
    )
  ) {
    return { kind: 'unavailable', reason: 'permission_denied', retryable: false };
  }
  if (/too large|size limit|上限/i.test(message)) {
    return { kind: 'unavailable', reason: 'too_large', retryable: false };
  }
  return { kind: 'unavailable', reason: 'transient_error', retryable: true };
}

/**
 * 通过任意 {@link FileSnippetSource} 读取结构化结果，兼容仅实现 `readFileSnippet` 的自定义数据源。
 */
export async function readSnippetOutcomeFromSource(
  source: FileSnippetSource,
  params: FileSnippetReadParams,
): Promise<FileSnippetOutcome> {
  try {
    if (typeof source.readFileSnippetOutcome === 'function') {
      return await source.readFileSnippetOutcome(params);
    }
    const res = await source.readFileSnippet(params);
    if (res) {
      return { kind: 'ok', snippet: res };
    }
    return { kind: 'unavailable', reason: 'transient_error', retryable: true };
  } catch (error) {
    return classifySnippetReadError(error);
  }
}

/**
 * `[Renderer]` 带主动 TTL 定时卸载、单飞去重、条目数上限与内存字节上限的本地文件片段 LRU 缓存（`design/0015 §3`）。
 *
 * @remarks
 * - 默认 15 秒 TTL、最多 64 条目、最高 1 MiB（按 UTF-16 `content.length * 2` 估算）；
 * - 仅缓存正向有效正文，写入 `null` 仅清理旧键而不建立负缓存，防止瞬时失败锁死后续悬停重试；
 * - 维护单一最早过期定时器（缓存为空时零定时器开销），条目到期后主动卸载释放内存，支持 `pruneExpired` 与 `dispose`。
 */
export class FileSnippetCache {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly autoEvict: boolean;
  private readonly map = new Map<string, CachedFileSnippetEntry>();
  private readonly inFlight = new Map<
    string,
    { readonly source: FileSnippetSource; readonly promise: Promise<FileSnippetOutcome> }
  >();
  private totalBytes = 0;
  private evictionTimer: ReturnType<typeof setTimeout> | null = null;
  private scheduledEvictionAt: number | null = null;

  /**
   * 构造文件片段缓存实例。
   *
   * @param options - 可选覆盖 TTL、条目数上限、字节数上限与是否启用主动定时卸载
   */
  constructor(
    options: {
      ttlMs?: number;
      maxEntries?: number;
      maxBytes?: number;
      autoEvict?: boolean;
    } = {},
  ) {
    this.ttlMs = options.ttlMs ?? FILE_PREVIEW_CACHE_TTL_MS;
    this.maxEntries = options.maxEntries ?? FILE_PREVIEW_CACHE_MAX_ENTRIES;
    this.maxBytes = options.maxBytes ?? FILE_PREVIEW_CACHE_MAX_BYTES;
    this.autoEvict = options.autoEvict ?? true;
  }

  /** 当前缓存已存储的有效条目总数。 */
  public get size(): number {
    return this.map.size;
  }

  /** 当前缓存估算占用的总内存字节数。 */
  public get byteSize(): number {
    return this.totalBytes;
  }

  /** 当前正在进行的单飞异步读取数量。 */
  public get inFlightCount(): number {
    return this.inFlight.size;
  }

  /**
   * 读取缓存片段并刷新 LRU 访问顺序；过期条目会自动清除并返回 `undefined`。
   *
   * @param key - 缓存复合键
   * @param now - 当前时间戳（毫秒），默认取 `Date.now()`
   * @returns 命中的有效片段结果或 `undefined`
   */
  public get(key: string, now = Date.now()): FileSnippetResult | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (now >= entry.expiresAt) {
      this.deleteEntry(key);
      this.rescheduleEvictionTimer(now);
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.result;
  }

  /**
   * 写入有效缓存条目并驱逐过期及超出条目数/字节预算的最旧缓存；传入 `null` 时仅删除旧键而不写入负缓存。
   *
   * @param key - 缓存复合键
   * @param result - 读取到的有效片段结果（`null` 将跳过缓存）
   * @param now - 当前时间戳（毫秒），默认取 `Date.now()`
   */
  public set(key: string, result: FileSnippetResult | null, now = Date.now()): void {
    this.deleteEntry(key);
    if (!result) {
      this.rescheduleEvictionTimer(now);
      return;
    }
    const bytes = (result.imageBytes?.byteLength ?? 0) + result.content.length * 2;
    if (bytes > this.maxBytes) {
      this.rescheduleEvictionTimer(now);
      return;
    }
    const entry: CachedFileSnippetEntry = {
      key,
      result,
      bytes,
      expiresAt: now + this.ttlMs,
    };
    this.map.set(key, entry);
    this.totalBytes += bytes;
    this.evictIfNeeded(now);
    this.rescheduleEvictionTimer(now);
  }

  /**
   * 带单飞去重与正向缓存写入的异步读取入口：
   * - 命中有效缓存时立即返回；
   * - 存在同源同键在途请求时直接复用，避免快速悬停触发重复 RPC；
   * - 仅在读取成功（`kind === 'ok'`）时写入 TTL 缓存，失败或空结果绝不锁死后续重试。
   */
  public load(
    key: string,
    source: FileSnippetSource,
    params: FileSnippetReadParams,
    options?: { readonly now?: number },
  ): Promise<FileSnippetOutcome> {
    const now = options?.now ?? Date.now();
    const cached = this.get(key, now);
    if (cached !== undefined) {
      return Promise.resolve({ kind: 'ok', snippet: cached });
    }

    const existing = this.inFlight.get(key);
    if (existing && existing.source === source) {
      return existing.promise;
    }

    const promise = readSnippetOutcomeFromSource(source, params).then((outcome) => {
      if (outcome.kind === 'ok') {
        this.set(key, outcome.snippet, Date.now());
      }
      return outcome;
    });

    const record = { source, promise };
    this.inFlight.set(key, record);
    void promise.finally(() => {
      if (this.inFlight.get(key) === record) {
        this.inFlight.delete(key);
      }
    });

    return promise;
  }

  /** 主动扫描并卸载全部已到期条目，释放内存并重新对齐下一次到期定时器。 */
  public pruneExpired(now = Date.now()): number {
    let evicted = 0;
    for (const [k, entry] of Array.from(this.map.entries())) {
      if (now >= entry.expiresAt) {
        this.deleteEntry(k);
        evicted += 1;
      }
    }
    this.rescheduleEvictionTimer(now);
    return evicted;
  }

  /** 删除指定缓存键并同步扣减累计内存字节计数。 */
  public delete(key: string): void {
    if (!this.deleteEntry(key)) return;
    this.rescheduleEvictionTimer(Date.now());
  }

  /** 清空全部文件片段缓存、取消在途跟踪与到期定时器并将字节计数器归零。 */
  public clear(): void {
    this.clearEvictionTimer();
    this.map.clear();
    this.inFlight.clear();
    this.totalBytes = 0;
  }

  /** 销毁缓存实例并释放全部定时器与内存引用（适用于测试清理或实例卸载）。 */
  public dispose(): void {
    this.clear();
  }

  private deleteEntry(key: string): boolean {
    const existing = this.map.get(key);
    if (!existing) return false;
    this.map.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - existing.bytes);
    return true;
  }

  private evictIfNeeded(now: number): void {
    for (const [k, entry] of Array.from(this.map.entries())) {
      if (now >= entry.expiresAt) {
        this.deleteEntry(k);
      }
    }
    while (this.map.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      this.deleteEntry(oldestKey);
    }
  }

  private clearEvictionTimer(): void {
    if (this.evictionTimer !== null) {
      clearTimeout(this.evictionTimer);
      this.evictionTimer = null;
      this.scheduledEvictionAt = null;
    }
  }

  private rescheduleEvictionTimer(referenceNow: number): void {
    if (!this.autoEvict || this.map.size === 0 || !Number.isFinite(this.ttlMs) || this.ttlMs <= 0) {
      this.clearEvictionTimer();
      return;
    }

    let earliestExpiresAt = Infinity;
    for (const entry of this.map.values()) {
      if (entry.expiresAt < earliestExpiresAt) {
        earliestExpiresAt = entry.expiresAt;
      }
    }
    if (!Number.isFinite(earliestExpiresAt)) {
      this.clearEvictionTimer();
      return;
    }

    if (this.evictionTimer !== null && this.scheduledEvictionAt === earliestExpiresAt) {
      return;
    }

    this.clearEvictionTimer();
    const delayMs = Math.max(1, earliestExpiresAt - referenceNow);
    this.scheduledEvictionAt = earliestExpiresAt;
    const timer = setTimeout(() => {
      this.evictionTimer = null;
      this.scheduledEvictionAt = null;
      this.pruneExpired(Date.now());
    }, delayMs);
    unrefTimerIfSupported(timer);
    this.evictionTimer = timer;
  }
}

/** 全局默认文件片段缓存单例（15s TTL / 64 条目 / 1 MiB）。 */
export const defaultFileSnippetCache = new FileSnippetCache();

// ==============================
// 私有语言推断、路径归一化与会话读取辅助
// ==============================

function inferLanguageFromPath(filePath: string, content?: string): string | undefined {
  const meta = resolveLanguageMetadata(filePath, extractFirstLine(content));
  return meta.id === 'plaintext' ? undefined : meta.id;
}

function normalizePathForCompare(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

/**
 * 比较候选路径与目标文件路径是否表示同一工作区相对或后缀匹配路径。
 *
 * @internal
 * @param candidatePath - 来自 Git 变更或工具调用记录的候选路径
 * @param targetPath - 待检索的目标文件路径
 * @returns 归一化后完全相等或存在路径后缀边界匹配时返回 `true`
 */
export function pathsMatch(candidatePath: string, targetPath: string): boolean {
  const a = normalizePathForCompare(candidatePath);
  const b = normalizePathForCompare(targetPath);
  if (!a || !b) return false;
  return a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
}

const unsupportedSnippetsByClient = new WeakMap<
  ReturnType<typeof getVerdorClient>, Map<string, Set<string>>
>();
const unsupportedExternalByClient = new WeakMap<
  ReturnType<typeof getVerdorClient>, Set<string>
>();

/**
 * `[Renderer]` 为被预览窗口截断的 Markdown 片段补齐末尾未闭合围栏代码块，防止吞噬后续排版结构。
 *
 * @param markdown - 经 {@link sliceFilePreviewWindow} 截取的 Markdown 文本片段
 * @returns 围栏闭合安全的 Markdown 文本；若原文本围栏均已成对闭合则原样返回
 */
export function closeDanglingMarkdownFences(markdown: string): string {
  if (!markdown) return markdown;
  const lines = markdown.split('\n');
  let openFence: { char: '`' | '~'; length: number } | null = null;

  for (const line of lines) {
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!match) continue;
    const fence = match[1];
    const rest = match[2];
    const fenceChar = fence[0] as '`' | '~';

    if (openFence === null) {
      // CommonMark 约定：反引号围栏的 info string 中不允许再包含反引号
      if (fenceChar === '`' && rest.includes('`')) continue;
      openFence = { char: fenceChar, length: fence.length };
      continue;
    }

    if (fenceChar === openFence.char && fence.length >= openFence.length && rest.trim() === '') {
      openFence = null;
    }
  }

  if (openFence === null) return markdown;
  return `${markdown}\n${openFence.char.repeat(openFence.length)}`;
}

/**
 * `[Renderer]` 将文件预览路径解析为工作区内目标或仓库外外部只读目标。
 *
 * @param workspaceRoot - 当前传入或回退的工作区根路径
 * @param filePath - 目标文件相对、绝对或 `~/` 路径
 * @param baseDir - 可选所在基准目录（支持外部文档内相对路径解析）
 * @returns 解析成功返回 {@link SnippetReadTarget}，无效或不可达路径返回 `null`
 */
export function resolveSnippetReadTarget(
  workspaceRoot: string,
  filePath: string,
  baseDir?: string,
): SnippetReadTarget | null {
  const session = useSessionStore.getState().view.session;
  const cleanRoot = sanitizeWorkspaceRpcRoot(workspaceRoot);
  const projectCtx = getProjectPathContextSnapshot(session, cleanRoot);
  const effectiveRoot = cleanRoot || projectCtx.focusWorkspaceRoot;
  const resolved = resolveWorkspaceOrExternalTarget({
    rawPath: filePath,
    workspaceRoot: effectiveRoot,
    baseDir,
    mounts: projectCtx.mounts,
    activeMount: projectCtx.activeMount,
    projectionDirs: projectCtx.projectionDirs,
    registeredRepos: projectCtx.registeredRepos,
  });
  if (resolved.kind === 'workspace') {
    return {
      kind: 'workspace',
      workspaceRoot: resolved.workspaceRoot,
      relativePath: resolved.relativePath,
    };
  }
  if (resolved.kind === 'external') {
    if (resolved.matchedRegisteredRepoIsRoot) {
      return null;
    }
    return {
      kind: 'external',
      externalPath: resolved.externalPath,
    };
  }
  // 共享解析器已明确拒绝该目标，不再把失效的挂载别名解释成当前根的子目录。
  return null;
}

function isReadWorkspaceFileUnimplemented(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    /\bunimplemented\b|\bHTTP\s+501\b/i.test(error.message) ||
    ('code' in error && error.code === 12) ||
    ('grpcCode' in error && error.grpcCode === 12)
  );
}

function isAbsoluteOrTildeInput(rawPath: string): boolean {
  const trimmed = rawPath.trim();
  return (
    trimmed.startsWith('/') ||
    trimmed.startsWith('~') ||
    /^[a-zA-Z]:[\\/]/.test(trimmed) ||
    /^file:\/\//i.test(trimmed)
  );
}

function readSnippetFromSessionContext(filePath: string): FileSnippetResult | null {
  const { view } = useSessionStore.getState();
  const items = view.items;

  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.kind !== 'tool_call' || item.isError) continue;

    let inputPath = '';
    let inputContent = '';
    if (item.inputJson) {
      try {
        const parsed = JSON.parse(item.inputJson) as Record<string, unknown>;
        const rawPath =
          parsed.file_path ?? parsed.filePath ?? parsed.path ?? parsed.target_file ?? '';
        if (typeof rawPath === 'string') {
          inputPath = rawPath;
        }
        const rawContent = parsed.content ?? parsed.new_string ?? parsed.Replacement ?? '';
        if (typeof rawContent === 'string') {
          inputContent = rawContent;
        }
      } catch {
        // 忽略流式输出中尚未闭合的不完整 JSON 载荷
      }
    }

    const candidatePath = inputPath || item.activity?.target || '';
    if (!candidatePath || !pathsMatch(candidatePath, filePath)) {
      continue;
    }

    const body = item.output?.trim() ? item.output : inputContent;
    if (body) {
      return {
        filePath,
        content: body,
        language: inferLanguageFromPath(filePath, body),
        sourceKind: 'session_context',
      };
    }
  }

  return null;
}

// ==============================
// 导出默认数据源注册与引用格式化
// ==============================

const ALLOWED_HOVER_BITMAP_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]);

function isAllowedHoverBitmapMime(mime: string | undefined): boolean {
  return Boolean(mime && ALLOWED_HOVER_BITMAP_MIMES.has(mime.toLowerCase()));
}

function resolveSnippetResponseOutcome(params: {
  readonly response: {
    readonly isBinary: boolean;
    readonly textContent: string;
    readonly binaryData?: Uint8Array;
    readonly detectedMime?: string;
    readonly truncated?: boolean;
    readonly totalBytes?: number | string;
    readonly resolvedPath?: string;
  };
  readonly displayFilePath: string;
  readonly resolvedPath?: string;
  readonly allowImage: boolean;
  readonly sourceKind: 'workspace_rpc' | 'external_rpc';
}): FileSnippetOutcome {
  const { response, displayFilePath, resolvedPath, allowImage, sourceKind } = params;
  const parsedTotalBytes =
    typeof response.totalBytes === 'number'
      ? response.totalBytes
      : typeof response.totalBytes === 'string'
        ? Number.parseInt(response.totalBytes, 10)
        : undefined;
  const totalBytes =
    typeof parsedTotalBytes === 'number' && Number.isFinite(parsedTotalBytes) && parsedTotalBytes > 0
      ? parsedTotalBytes
      : undefined;

  if (response.isBinary) {
    if (allowImage) {
      const mime = response.detectedMime?.trim().toLowerCase();
      const bytes = response.binaryData;
      if (!response.truncated && bytes && bytes.byteLength > 0 && isAllowedHoverBitmapMime(mime)) {
        return {
          kind: 'ok',
          snippet: {
            filePath: resolvedPath || displayFilePath,
            ...(resolvedPath ? { resolvedPath } : {}),
            content: '',
            imageBytes: bytes,
            imageMime: mime,
            totalBytes: totalBytes ?? bytes.byteLength,
            sourceKind,
          },
        };
      }
      if (response.truncated && isAllowedHoverBitmapMime(mime)) {
        return { kind: 'unavailable', reason: 'too_large', retryable: false };
      }
    }
    return { kind: 'unavailable', reason: 'binary', retryable: false };
  }

  const effectivePath = resolvedPath || displayFilePath;
  const isSvgMime =
    response.detectedMime?.trim().toLowerCase() === 'image/svg+xml' ||
    getFilePreviewKind(effectivePath) === 'svg';

  return {
    kind: 'ok',
    snippet: {
      filePath: effectivePath,
      ...(resolvedPath ? { resolvedPath } : {}),
      content: response.textContent,
      language: inferLanguageFromPath(effectivePath, response.textContent),
      ...(isSvgMime ? { imageMime: 'image/svg+xml' } : {}),
      ...(isSvgMime && totalBytes !== undefined ? { totalBytes } : {}),
      sourceKind,
    },
  };
}

async function readWorkspaceCandidateSnippet(
  client: ReturnType<typeof getVerdorClient>,
  nodeId: string,
  workspaceRoot: string,
  relativePath: string,
  displayFilePath: string,
  allowImage: boolean,
): Promise<FileSnippetOutcome> {
  if (typeof client.readWorkspaceFile !== 'function') {
    return { kind: 'unavailable', reason: 'unimplemented', retryable: false };
  }
  const unsupportedByNode = unsupportedSnippetsByClient.get(client);
  if (unsupportedByNode?.get(nodeId)?.has(workspaceRoot)) {
    return { kind: 'unavailable', reason: 'unimplemented', retryable: false };
  }
  try {
    const response = await client.readWorkspaceFile({
      workspaceRoot,
      relativePath,
      maxBytes: 262144,
      allowBinaryImage: allowImage,
    });
    return resolveSnippetResponseOutcome({
      response,
      displayFilePath,
      allowImage,
      sourceKind: 'workspace_rpc',
    });
  } catch (error) {
    if (isReadWorkspaceFileUnimplemented(error)) {
      const nodes = unsupportedSnippetsByClient.get(client) ?? new Map<string, Set<string>>();
      const roots = nodes.get(nodeId) ?? new Set<string>();
      roots.add(workspaceRoot);
      nodes.set(nodeId, roots);
      unsupportedSnippetsByClient.set(client, nodes);
      return { kind: 'unavailable', reason: 'unimplemented', retryable: false };
    }
    return classifySnippetReadError(error);
  }
}

/**
 * 默认优先直读工作区（含多挂载兄弟仓库回退）或受控外部只读文本与安全图片，按节点记住旧守护进程的 UNIMPLEMENTED。
 *
 * @remarks
 * - 确定性不可预览状态（二进制文件、目录、权限不足、超限）直接返回精准原因，不误回退为无关工具日志；
 * - 旧版未实现或瞬时读取故障时（非位图图片）尝试回退至最近成功会话工具记录，仍无命中则返回结构化失败原因供卡片重试。
 */
export const defaultSessionFileSnippetSource: FileSnippetSource = {
  async readFileSnippetOutcome({
    nodeId: explicitNodeId,
    workspaceRoot,
    filePath,
    baseDir,
    allowImage: allowImageProp,
  }): Promise<FileSnippetOutcome> {
    const resolvedTarget = resolveSnippetReadTarget(workspaceRoot, filePath, baseDir);
    const previewKind = getFilePreviewKind(
      resolvedTarget?.kind === 'external' ? resolvedTarget.externalPath : filePath,
    );
    const allowImage = allowImageProp ?? (previewKind === 'image' || previewKind === 'svg');
    let lastFailure: FileSnippetUnavailable = {
      kind: 'unavailable',
      reason: 'outside_workspace',
      retryable: false,
    };

    if (resolvedTarget) {
      const baseClient = getVerdorClient();
      const { focusedNodeId, activeNodeId, connection } = useConnectionStore.getState();
      const explicitClean = (explicitNodeId ?? '').trim();
      const routeNodeId =
        explicitClean ||
        (focusedNodeId && focusedNodeId !== 'default' && focusedNodeId !== 'default-node'
          ? focusedNodeId
          : '') ||
        (activeNodeId && activeNodeId !== 'default' && activeNodeId !== 'default-node'
          ? activeNodeId
          : '');
      const nodeId = routeNodeId || deriveNodeIdFromConnection(connection);
      const client: VerdorClient =
        routeNodeId && routeNodeId !== 'default' && typeof baseClient.forNode === 'function'
          ? (baseClient.forNode(routeNodeId) as VerdorClient)
          : baseClient;

      if (resolvedTarget.kind === 'workspace') {
        const primary = await readWorkspaceCandidateSnippet(
          client,
          nodeId,
          resolvedTarget.workspaceRoot,
          resolvedTarget.relativePath,
          filePath,
          allowImage,
        );
        if (primary.kind === 'ok') {
          return primary;
        }
        lastFailure = primary;

        // 多挂载虚拟项目中，未带仓库前缀的相对路径在当前聚焦挂载返回 NOT_FOUND 时，
        // 顺次在同项目其余已授权活跃挂载中兜底检索（严守已挂载白名单，绝不越界扫描）
        if (
          primary.reason === 'not_found' &&
          !isAbsoluteOrTildeInput(filePath) &&
          tryNormalizeWorkspaceRelativePath(resolvedTarget.workspaceRoot, filePath, baseDir) ===
            resolvedTarget.relativePath
        ) {
          const session = useSessionStore.getState().view.session;
          const cleanRoot = sanitizeWorkspaceRpcRoot(workspaceRoot);
          const projectCtx = getProjectPathContextSnapshot(session, cleanRoot);
          const triedRoots = new Set<string>([resolvedTarget.workspaceRoot]);

          for (const mount of projectCtx.mounts) {
            if (mount.status === 'detached') continue;
            const mountRoot = sanitizeWorkspaceRpcRoot(mount.activeTargetPath || mount.originRootPath);
            if (!mountRoot || triedRoots.has(mountRoot)) continue;
            triedRoots.add(mountRoot);

            const siblingRel = tryNormalizeWorkspaceRelativePath(mountRoot, filePath, baseDir);
            if (!siblingRel) continue;

            const siblingOutcome = await readWorkspaceCandidateSnippet(
              client,
              nodeId,
              mountRoot,
              siblingRel,
              filePath,
              allowImage,
            );
            if (siblingOutcome.kind === 'ok') {
              return siblingOutcome;
            }
            if (
              siblingOutcome.reason === 'binary' ||
              siblingOutcome.reason === 'is_directory' ||
              siblingOutcome.reason === 'permission_denied' ||
              siblingOutcome.reason === 'too_large'
            ) {
              return siblingOutcome;
            }
            if (siblingOutcome.retryable) {
              lastFailure = siblingOutcome;
            }
          }
        }
      } else if (typeof client.readExternalFile === 'function') {
        const unsupportedNodes = unsupportedExternalByClient.get(client);
        if (unsupportedNodes?.has(nodeId)) {
          lastFailure = { kind: 'unavailable', reason: 'unimplemented', retryable: false };
        } else {
          try {
            const response = await client.readExternalFile({
              path: resolvedTarget.externalPath,
              maxBytes: 262144,
              allowBinaryImage: allowImage,
            });
            const resolvedPath = response.resolvedPath || resolvedTarget.externalPath;
            return resolveSnippetResponseOutcome({
              response,
              displayFilePath: resolvedPath,
              resolvedPath,
              allowImage,
              sourceKind: 'external_rpc',
            });
          } catch (error) {
            if (isReadWorkspaceFileUnimplemented(error)) {
              const nodes = unsupportedExternalByClient.get(client) ?? new Set<string>();
              nodes.add(nodeId);
              unsupportedExternalByClient.set(client, nodes);
              lastFailure = { kind: 'unavailable', reason: 'unimplemented', retryable: false };
            } else {
              lastFailure = classifySnippetReadError(error);
            }
          }
        }
      } else {
        lastFailure = { kind: 'unavailable', reason: 'unimplemented', retryable: false };
      }
    }

    if (
      previewKind === 'image' ||
      lastFailure.reason === 'binary' ||
      lastFailure.reason === 'is_directory' ||
      lastFailure.reason === 'permission_denied' ||
      lastFailure.reason === 'too_large'
    ) {
      return lastFailure;
    }

    const fallback = readSnippetFromSessionContext(
      resolvedTarget?.kind === 'external' ? resolvedTarget.externalPath : filePath,
    );
    if (fallback) {
      return { kind: 'ok', snippet: fallback };
    }
    return lastFailure;
  },

  async readFileSnippet(params) {
    const outcome = await this.readFileSnippetOutcome!(params);
    return outcome.kind === 'ok' ? outcome.snippet : null;
  },
};

let activeFileSnippetSource: FileSnippetSource = defaultSessionFileSnippetSource;

/** 注册并替换全局活跃的文件片段数据源实例。 */
export function setFileSnippetSource(source: FileSnippetSource): void {
  activeFileSnippetSource = source;
}

/** 获取当前全局活跃的文件片段数据源实例。 */
export function getFileSnippetSource(): FileSnippetSource {
  return activeFileSnippetSource;
}

/**
 * 将解析后的 {@link FileLinkTarget} 格式化为标准 `path[:start[-end]]` 引用文本。
 *
 * @param target - 本地文件目标结构
 * @returns 格式化后的短引用字符串（用于复制路径引用及标题展示）
 */
export function formatFileReference(target: FileLinkTarget): string {
  if (target.startLine === undefined) return target.filePath;
  if (target.endLine !== undefined && target.endLine !== target.startLine) {
    return `${target.filePath}:${target.startLine}-${target.endLine}`;
  }
  return `${target.filePath}:${target.startLine}`;
}
