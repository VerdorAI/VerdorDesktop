/**
 * `[Main]` 本机 Computer Use 原生辅助进程管理、NDJSON-RPC 2.0 通信客户端与提交摘要哈希工具（`design/0062`）。
 *
 * @remarks
 * 本模块仅运行于 Electron `main` 主进程，负责：
 * 1. 按打包态（`Contents/Helpers` 或 `resources/computer-helper` + SHA-256 清单校验，拒绝符号链接）与
 *    开发态定位随包或测试注入的平台原生辅助执行器；
 * 2. 维护 stdin/stdout NDJSON-RPC 2.0 子进程信道，支持超时保护、崩溃感知与 `stdin` EOF 优雅收尾；
 * 3. 提供与 Daemon `internal/computer/digest.go` 字节级一致的 `computeSubmitTurnDigestSha256`。
 */

import { app } from 'electron';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AttachmentKind } from '../../shared/gen/verdor/core/v1/AttachmentKind';
import type { SubmitTurnCommand } from '../../shared/gen/verdor/core/v1/SubmitTurnCommand';
import type {
  ComputerCapabilitiesSnapshot,
  ComputerPermissionStatus,
  ComputerWindowBoundsDip,
} from '../../shared/types/computer';
import { isRegularExecutableFile } from '../daemon/locator';

// ==============================
// 导出常量、协议类型与结构化错误
// ==============================

const SUBMIT_TURN_DIGEST_PREFIX = Buffer.from('verdor.computer.submit_turn.v1\0', 'utf8');
const DEFAULT_RPC_TIMEOUT_MS = 10_000;
const MAX_STDERR_TAIL_BYTES = 2048;

/** `[Main]` 原生 Computer Use 辅助进程 `handshake` RPC 返回的协议与能力快照。 */
export interface HelperHandshakeResult {
  readonly protocolVersion: number;
  readonly platform: string;
  readonly arch: string;
  readonly sessionType: string;
  readonly helperVersion: string;
  readonly signingSubject: string;
  readonly capabilities: ComputerCapabilitiesSnapshot;
}

/** `[Main]` 原生辅助进程枚举出的单个桌面可见窗口元数据条目。 */
export interface HelperWindowEntry {
  readonly fingerprint: string;
  readonly alias: string;
  readonly appId?: string;
  readonly appName: string;
  readonly pid?: number;
  readonly launchId?: string;
  readonly windowId?: string;
  readonly windowTitle: string;
  readonly disambiguator: string;
  readonly boundsDip: ComputerWindowBoundsDip | null;
  readonly focused: boolean;
  readonly occluded: boolean;
  readonly isMinimized?: boolean;
}

/** `[Main]` 向原生辅助进程绑定目标桌面窗口租约的请求参数。 */
export interface HelperBindWindowParams {
  readonly fingerprint: string;
  readonly leaseId: string;
  readonly localLockPath?: string;
}

/** `[Main]` 绑定目标桌面窗口租约成功后的返回结果与初始几何信息。 */
export interface HelperBindWindowResult {
  readonly bound: boolean;
  readonly targetAlias: string;
  readonly boundsDip: ComputerWindowBoundsDip | null;
  readonly appName: string;
  readonly windowTitle: string;
}

/** `[Main]` 向原生辅助进程请求观测目标窗口无障碍树与可选截图的参数。 */
export interface HelperObserveParams {
  readonly leaseId: string;
  readonly includeImage: boolean;
  readonly maxImageBytes?: number;
  readonly boundsOnly?: boolean;
}

/** `[Main]` 辅助进程采集的单个 UI 语义无障碍节点摘要。 */
export interface HelperObserveNode {
  readonly ref: string;
  readonly role: string;
  readonly label: string;
  readonly value?: string;
  readonly actions: readonly string[];
  readonly boundsDip?: ComputerWindowBoundsDip | null;
}

/** `[Main]` 辅助进程返回的窗口语义快照、存活状态与可选脱敏截图载荷。 */
export interface HelperObserveResult {
  readonly snapshotId: string;
  readonly targetAlive: boolean;
  readonly frontmost: boolean;
  readonly boundsDip: ComputerWindowBoundsDip | null;
  readonly nodes: readonly HelperObserveNode[];
  readonly truncated: boolean;
  readonly imagePngBase64?: string;
  readonly imageMimeType?: string;
  readonly imageOmittedReason?: string;
}

/** `[Main]` 向目标窗口执行单次键鼠或无障碍语义动作的请求参数。 */
export interface HelperActParams {
  readonly leaseId: string;
  readonly requestId: string;
  readonly snapshotId: string;
  readonly ref: string;
  readonly action: 'press' | 'set_value' | 'click' | 'type' | 'key' | 'scroll';
  readonly value?: string;
  readonly expectedValue?: string;
  readonly ratioX?: number;
  readonly ratioY?: number;
  readonly button?: 'left' | 'right';
  readonly clicks?: number;
  readonly key?: string;
  readonly deltaX?: number;
  readonly deltaY?: number;
  readonly prepareOnly?: boolean;
}

/** `[Main]` 辅助进程动作投递确定性结果枚举（未派发 / 已派发 / 状态未知）。 */
export type HelperDeliveryOutcome = 'not_dispatched' | 'dispatched' | 'unknown';

/** `[Main]` 执行窗口动作后的投递回执、落点坐标与可选结构化错误信息。 */
export interface HelperActResult {
  readonly ok: boolean;
  readonly delivery: HelperDeliveryOutcome;
  readonly boundsDip?: ComputerWindowBoundsDip | null;
  readonly actionPointDip?: { readonly x: number; readonly y: number } | null;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

/** `[Main]` 取消在途辅助进程动作请求的入参。 */
export interface HelperCancelParams {
  readonly requestId: string;
  readonly leaseId: string;
  readonly reason?: string;
}

/** `[Main]` 取消在途动作请求的回执结果。 */
export interface HelperCancelResult {
  readonly requestId: string;
  readonly cancelled: boolean;
  readonly delivery: HelperDeliveryOutcome;
}

/** `[Main]` 轮询目标窗口存活态、遮挡态、锁屏与人工介入信号的响应结果。 */
export interface HelperPollWindowStateResult {
  readonly alive: boolean;
  readonly frontmost: boolean;
  readonly boundsDip: ComputerWindowBoundsDip | null;
  readonly screenLocked: boolean;
  readonly uacActive?: boolean;
  readonly userIntervened: boolean;
  readonly interventionReason: string;
  readonly isMinimized?: boolean;
  readonly occluded?: boolean;
  readonly humanClickHintSeq?: number;
  readonly humanClickPointDip?: { readonly x: number; readonly y: number } | null;
}

/** `ComputerController` 消费的辅助执行器传输抽象，便于生产原生进程与单测/端到端替身共享逻辑。 */
export interface ComputerHelperTransport {
  handshake(): Promise<HelperHandshakeResult>;
  listWindows(): Promise<HelperWindowEntry[]>;
  hasElevatedApp?(name: string): boolean;
  bindWindow(params: HelperBindWindowParams): Promise<HelperBindWindowResult>;
  observe(params: HelperObserveParams): Promise<HelperObserveResult>;
  act(params: HelperActParams): Promise<HelperActResult>;
  cancel(params: HelperCancelParams): Promise<HelperCancelResult>;
  pollWindowState(params: { readonly leaseId: string }): Promise<HelperPollWindowStateResult>;
  release(params: { readonly leaseId: string; readonly reason?: string }): Promise<void>;
  shutdown(reason?: string): Promise<void>;
  onUnexpectedExit?(listener: (info: { code: number | null; signal: string | null }) => void): () => void;
  /** 返回当前存活辅助子进程的操作系统 PID；未运行或已退出时返回 `null`（只读，`design/0101`）。 */
  getHelperPid?(): number | null;
}

/**
 * `[Main]` 表示原生 Computer Use 辅助进程 NDJSON-RPC 2.0 调用失败的结构化错误。
 *
 * @remarks
 * 携带底层 JSON-RPC 错误码（`rpcCode`）与业务稳定错误码（`errorCode`），
 * 供 {@link ComputerController} 判定权限缺失、窗口失效或人工介入中断原因。
 */
export class ComputerHelperRpcError extends Error {
  /** 原始 JSON-RPC 错误码。 */
  public readonly rpcCode: number | string;
  /** 归一化后的稳定业务错误码。 */
  public readonly errorCode: string;

  public constructor(rpcCode: number | string, message: string, errorCode = '') {
    super(message);
    this.name = 'ComputerHelperRpcError';
    this.rpcCode = rpcCode;
    this.errorCode = errorCode || String(rpcCode);
  }
}

/** `[Main]` 已通过定位与打包 SHA-256 校验的辅助执行器启动规格。 */
export interface ResolvedHelperExecutable {
  readonly command: string;
  readonly args: string[];
  readonly env?: Record<string, string>;
  readonly binaryPath: string;
  readonly targetKey: string;
  readonly verifiedSha256?: string;
}

/** `[Main]` 解析本机原生 Computer Use 辅助执行器路径的可选覆盖参数（主要用于测试注入）。 */
export interface ResolveHelperExecutableOptions {
  readonly isPackaged?: boolean;
  readonly resourcesPath?: string;
  readonly appPath?: string;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly env?: NodeJS.ProcessEnv;
}

// ==============================
// 导出 SubmitTurn 确定性 SHA-256 摘要计算（对齐 Daemon digest.go）
// ==============================

function writeLengthPrefixedString(hash: ReturnType<typeof createHash>, value: string): void {
  const bytes = Buffer.from(value, 'utf8');
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32BE(bytes.byteLength, 0);
  hash.update(lenBuf);
  if (bytes.byteLength > 0) {
    hash.update(bytes);
  }
}

function writeUInt32BE(hash: ReturnType<typeof createHash>, value: number): void {
  const buf = Buffer.allocUnsafe(4);
  buf.writeUInt32BE(value >>> 0, 0);
  hash.update(buf);
}

function writeUInt64BE(hash: ReturnType<typeof createHash>, value: bigint): void {
  const buf = Buffer.allocUnsafe(8);
  buf.writeBigUInt64BE(value < 0n ? 0n : value, 0);
  hash.update(buf);
}

function resolveAttachmentKindInt(kind: AttachmentKind | undefined): number {
  if (typeof kind === 'number' && Number.isFinite(kind)) {
    return kind;
  }
  switch (kind) {
    case 'ATTACHMENT_KIND_IMAGE':
      return 1;
    case 'ATTACHMENT_KIND_FILE_LINK':
      return 2;
    case 'ATTACHMENT_KIND_INLINE_FILE':
      return 3;
    default:
      return 0;
  }
}

function resolveAttachmentSizeBigInt(raw: number | string | { toString(): string } | undefined): bigint {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return BigInt(Math.trunc(raw));
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    return BigInt(raw.trim());
  }
  if (raw && typeof raw === 'object' && typeof raw.toString === 'function') {
    const str = raw.toString().trim();
    if (/^\d+$/.test(str)) {
      return BigInt(str);
    }
  }
  return 0n;
}

function toAttachmentBuffer(raw: Buffer | Uint8Array | string | undefined): Buffer {
  if (!raw) return Buffer.alloc(0);
  if (Buffer.isBuffer(raw)) return raw;
  if (raw instanceof Uint8Array) return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  if (typeof raw === 'string') {
    return Buffer.from(raw, 'base64');
  }
  return Buffer.alloc(0);
}

/**
 * 计算与 Daemon `computer.ComputeSubmitTurnDigest` 完全一致的 SHA-256 十六进制摘要。
 */
export function computeSubmitTurnDigestSha256(cmd: SubmitTurnCommand | null | undefined): string {
  const hash = createHash('sha256');
  hash.update(SUBMIT_TURN_DIGEST_PREFIX);
  if (!cmd) {
    return hash.digest('hex');
  }

  writeLengthPrefixedString(hash, cmd.prompt ?? '');
  const mentions = Array.isArray(cmd.mentions) ? cmd.mentions : [];
  writeUInt32BE(hash, mentions.length);
  for (const mention of mentions) {
    writeLengthPrefixedString(hash, mention ?? '');
  }
  writeLengthPrefixedString(hash, cmd.modelProvider ?? '');
  writeLengthPrefixedString(hash, cmd.modelId ?? '');
  hash.update(Buffer.from([cmd.isDecisionReply ? 1 : 0]));

  const attachments = Array.isArray(cmd.attachments) ? cmd.attachments : [];
  writeUInt32BE(hash, attachments.length);
  for (const att of attachments) {
    if (!att) {
      hash.update(Buffer.from([0]));
      continue;
    }
    hash.update(Buffer.from([1]));
    writeUInt32BE(hash, resolveAttachmentKindInt(att.kind));
    writeLengthPrefixedString(hash, att.name ?? '');
    writeLengthPrefixedString(hash, att.mimeType ?? '');
    writeLengthPrefixedString(hash, att.localPath ?? '');
    writeUInt64BE(hash, resolveAttachmentSizeBigInt(att.sizeBytes));
    const dataSum = createHash('sha256').update(toAttachmentBuffer(att.data)).digest();
    hash.update(dataSum);
  }

  return hash.digest('hex');
}

// ==============================
// 导出辅助程序二进制探测与清单摘要核验
// ==============================

function normalizeHelperPlatform(platform: NodeJS.Platform): 'mac' | 'win' | 'linux' {
  if (platform === 'darwin') return 'mac';
  if (platform === 'win32') return 'win';
  if (platform === 'linux') return 'linux';
  throw new Error(`当前操作系统不支持电脑控制辅助程序：${platform}`);
}

function normalizeHelperArch(arch: string): 'arm64' | 'x64' {
  if (arch === 'arm64' || arch === 'aarch64') return 'arm64';
  if (arch === 'x64' || arch === 'amd64' || arch === 'x86_64') return 'x64';
  throw new Error(`当前架构暂不支持电脑控制辅助程序：${arch}`);
}

function computeFileSha256(filePath: string): string {
  const bytes = fs.readFileSync(filePath);
  return createHash('sha256').update(bytes).digest('hex');
}

function verifyAgainstManifest(
  binaryPath: string,
  manifestPath: string,
  targetKey: string,
): string {
  let manifestStat: fs.Stats;
  try {
    manifestStat = fs.lstatSync(manifestPath);
  } catch {
    throw new Error('缺少电脑控制辅助程序校验清单');
  }
  if (manifestStat.isSymbolicLink() || !manifestStat.isFile()) {
    throw new Error('拒绝加载非常规或符号链接辅助程序清单');
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    targets?: Record<string, { sha256?: string }>;
  };
  const expectedSha = manifest.targets?.[targetKey]?.sha256?.trim().toLowerCase();
  if (!expectedSha) {
    throw new Error(`辅助程序清单缺少目标平台记录：${targetKey}`);
  }
  const actualSha = computeFileSha256(binaryPath).toLowerCase();
  if (actualSha !== expectedSha) {
    throw new Error('电脑控制辅助程序完整性校验未通过');
  }
  return actualSha;
}

function safeIsPackaged(explicit?: boolean): boolean {
  if (typeof explicit === 'boolean') return explicit;
  try {
    return Boolean(app?.isPackaged);
  } catch {
    return false;
  }
}

function findDevComputerHelperDir(): string | null {
  const candidates: string[] = [];
  try {
    if (typeof app?.getAppPath === 'function') {
      candidates.push(app.getAppPath());
    }
  } catch {
    // 忽略测试环境无 app 实例场景
  }
  candidates.push(process.cwd());
  for (const base of candidates) {
    let dir = path.resolve(base);
    for (let i = 0; i < 6; i += 1) {
      const probe = path.join(dir, 'resources', 'computer-helper');
      if (fs.existsSync(probe)) {
        return probe;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return null;
}

/**
 * 解析本机电脑控制原生辅助程序的启动命令并校验非符号链接与摘要一致性。
 */
export function resolveHelperExecutable(
  options: ResolveHelperExecutableOptions = {},
): ResolvedHelperExecutable {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const arch = normalizeHelperArch(options.arch ?? process.arch);
  const helperPlatform = normalizeHelperPlatform(platform);
  const targetKey = `${helperPlatform}-${arch}`;
  const binName = helperPlatform === 'win' ? 'verdor-computer-helper.exe' : 'verdor-computer-helper';
  const packaged = safeIsPackaged(options.isPackaged);

  if (packaged) {
    const resPath =
      options.resourcesPath ??
      (process as unknown as { resourcesPath?: string }).resourcesPath ??
      '';
    if (!resPath) {
      throw new Error('打包运行态缺少资源目录，无法启动电脑控制辅助程序');
    }
    const helperPath =
      helperPlatform === 'mac'
        ? path.join(path.dirname(resPath), 'Helpers', binName)
        : path.join(resPath, 'computer-helper', binName);
    if (!isRegularExecutableFile(helperPath)) {
      throw new Error('随包电脑控制辅助程序不存在或非可执行常规文件');
    }
    const manifestPath = path.join(resPath, 'computer-helper', 'computer-helper-manifest.json');
    const verifiedSha256 = verifyAgainstManifest(helperPath, manifestPath, targetKey);
    return {
      command: helperPath,
      args: [],
      binaryPath: helperPath,
      targetKey,
      verifiedSha256,
    };
  }

  const envOverride = (env.VERDOR_COMPUTER_HELPER_PATH || '').trim();
  if (envOverride) {
    const resolvedOverride = path.resolve(envOverride);
    let st: fs.Stats;
    try {
      st = fs.lstatSync(resolvedOverride);
    } catch {
      throw new Error(`指定的电脑控制辅助程序不存在：${resolvedOverride}`);
    }
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error('拒绝将符号链接或非常规文件作为电脑控制辅助程序');
    }
    const ext = path.extname(resolvedOverride).toLowerCase();
    if (ext === '.mjs' || ext === '.js' || ext === '.cjs') {
      return {
        command: process.execPath,
        args: [resolvedOverride],
        env: { ELECTRON_RUN_AS_NODE: '1' },
        binaryPath: resolvedOverride,
        targetKey,
      };
    }
    if (!isRegularExecutableFile(resolvedOverride)) {
      throw new Error('指定的电脑控制辅助程序不可执行');
    }
    return {
      command: resolvedOverride,
      args: [],
      binaryPath: resolvedOverride,
      targetKey,
    };
  }

  const devBaseDir = options.appPath
    ? path.join(path.resolve(options.appPath), 'resources', 'computer-helper')
    : findDevComputerHelperDir();
  if (!devBaseDir) {
    throw new Error('未找到本地电脑控制辅助程序目录');
  }
  const devBinPath = path.join(devBaseDir, targetKey, binName);
  if (!isRegularExecutableFile(devBinPath)) {
    throw new Error(`未找到适用于 ${targetKey} 的本地电脑控制辅助程序`);
  }
  const manifestPath = path.join(devBaseDir, 'computer-helper-manifest.json');
  let verifiedSha256: string | undefined;
  if (fs.existsSync(manifestPath)) {
    verifiedSha256 = verifyAgainstManifest(devBinPath, manifestPath, targetKey);
  }
  return {
    command: devBinPath,
    args: [],
    binaryPath: devBinPath,
    targetKey,
    verifiedSha256,
  };
}

// ==============================
// 导出 NDJSON-RPC 2.0 辅助进程客户端实现
// ==============================

interface PendingRpcCall {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * `[Main]` 管理单个电脑控制辅助子进程及 stdin/stdout NDJSON-RPC 2.0 长连接。
 */
export class ComputerHelperClient implements ComputerHelperTransport {
  private child: ChildProcessWithoutNullStreams | null = null;
  private stdoutBuffer = '';
  private stderrTail = '';
  private nextId = 1;
  private closing = false;
  private readonly pending = new Map<string, PendingRpcCall>();
  private readonly exitListeners = new Set<
    (info: { code: number | null; signal: string | null }) => void
  >();

  public constructor(private readonly resolveOpts: ResolveHelperExecutableOptions = {}) {}

  /** 返回当前存活的 `verdor-computer-helper` 子进程 PID；未运行或已退出时返回 `null`（只读，`design/0101`）。 */
  public getHelperPid(): number | null {
    const child = this.child;
    if (!child || child.killed || child.exitCode !== null) {
      return null;
    }
    return typeof child.pid === 'number' && child.pid > 0 ? child.pid : null;
  }

  public onUnexpectedExit(
    listener: (info: { code: number | null; signal: string | null }) => void,
  ): () => void {
    this.exitListeners.add(listener);
    return () => {
      this.exitListeners.delete(listener);
    };
  }

  public async handshake(): Promise<HelperHandshakeResult> {
    const raw = (await this.callRpc('handshake', {})) as Record<string, unknown>;
    return parseHandshakeResult(raw);
  }

  private elevatedApps = new Set<string>();

  public hasElevatedApp(name: string): boolean {
    const normalized = normalizeElevatedExeName(name);
    return normalized.length > 0 && this.elevatedApps.has(normalized);
  }

  public async listWindows(): Promise<HelperWindowEntry[]> {
    const raw = (await this.callRpc('list_windows', {})) as { windows?: unknown[]; elevated_apps?: unknown[] };
    this.elevatedApps = new Set(
      (Array.isArray(raw.elevated_apps) ? raw.elevated_apps : [])
        .filter((id): id is string => typeof id === 'string')
        .map(normalizeElevatedExeName)
        .filter(Boolean),
    );
    const list = Array.isArray(raw?.windows) ? raw.windows : [];
    return list.map(parseWindowEntry).filter((item): item is HelperWindowEntry => item !== null);
  }

  public async bindWindow(params: HelperBindWindowParams): Promise<HelperBindWindowResult> {
    const raw = (await this.callRpc('bind_window', {
      fingerprint: params.fingerprint,
      lease_id: params.leaseId,
      ...(params.localLockPath ? { local_lock_path: params.localLockPath } : {}),
    })) as Record<string, unknown>;
    return {
      bound: Boolean(raw.bound),
      targetAlias: typeof raw.target_alias === 'string' ? raw.target_alias : '',
      boundsDip: parseBoundsDip(raw.bounds_dip),
      appName: typeof raw.app_name === 'string' ? raw.app_name : '',
      windowTitle: typeof raw.window_title === 'string' ? raw.window_title : '',
    };
  }

  public async observe(params: HelperObserveParams): Promise<HelperObserveResult> {
    const raw = (await this.callRpc('observe', {
      lease_id: params.leaseId,
      include_image: params.includeImage,
      ...(typeof params.maxImageBytes === 'number'
        ? { max_image_bytes: params.maxImageBytes }
        : {}),
      ...(typeof params.boundsOnly === 'boolean' ? { bounds_only: params.boundsOnly } : {}),
    })) as Record<string, unknown>;
    const rawNodes = Array.isArray(raw.nodes) ? raw.nodes : [];
    const nodes: HelperObserveNode[] = rawNodes
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        ref: String(item.ref ?? ''),
        role: String(item.role ?? ''),
        label: String(item.label ?? ''),
        ...(typeof item.value === 'string' ? { value: item.value } : {}),
        actions: Array.isArray(item.actions) ? item.actions.map((a) => String(a)) : [],
        boundsDip: parseBoundsDip(item.bounds_dip),
      }));

    return {
      snapshotId: String(raw.snapshot_id ?? ''),
      targetAlive: Boolean(raw.target_alive),
      frontmost: Boolean(raw.frontmost),
      boundsDip: parseBoundsDip(raw.bounds_dip),
      nodes,
      truncated: Boolean(raw.truncated),
      ...(typeof raw.image_png_base64 === 'string'
        ? { imagePngBase64: raw.image_png_base64 }
        : {}),
      ...(typeof raw.image_mime_type === 'string' ? { imageMimeType: raw.image_mime_type } : {}),
      ...(typeof raw.image_omitted_reason === 'string'
        ? { imageOmittedReason: raw.image_omitted_reason }
        : {}),
    };
  }

  public async act(params: HelperActParams): Promise<HelperActResult> {
    const raw = (await this.callRpc(
      'act',
      {
        lease_id: params.leaseId,
        request_id: params.requestId,
        snapshot_id: params.snapshotId,
        ref: params.ref,
        action: params.action,
        ...(params.value !== undefined ? { value: params.value } : {}),
        ...(params.expectedValue !== undefined ? { expected_value: params.expectedValue } : {}),
        ...(typeof params.ratioX === 'number' ? { ratio_x: params.ratioX } : {}),
        ...(typeof params.ratioY === 'number' ? { ratio_y: params.ratioY } : {}),
        ...(params.button ? { button: params.button } : {}),
        ...(typeof params.clicks === 'number' ? { clicks: params.clicks } : {}),
        ...(params.key ? { key: params.key } : {}),
        ...(typeof params.deltaX === 'number' ? { delta_x: params.deltaX } : {}),
        ...(typeof params.deltaY === 'number' ? { delta_y: params.deltaY } : {}),
        ...(params.prepareOnly ? { prepare_only: true } : {}),
      },
      15_000,
    )) as Record<string, unknown>;

    const pt = raw.action_point_dip as Record<string, unknown> | null | undefined;
    return {
      ok: Boolean(raw.ok),
      delivery: normalizeDelivery(raw.delivery),
      boundsDip: parseBoundsDip(raw.bounds_dip),
      actionPointDip:
        pt && typeof pt.x === 'number' && typeof pt.y === 'number'
          ? { x: pt.x, y: pt.y }
          : null,
      ...(typeof raw.error_code === 'string' ? { errorCode: raw.error_code } : {}),
      ...(typeof raw.error_message === 'string' ? { errorMessage: raw.error_message } : {}),
    };
  }

  public async cancel(params: HelperCancelParams): Promise<HelperCancelResult> {
    const raw = (await this.callRpc('cancel', {
      request_id: params.requestId,
      lease_id: params.leaseId,
      ...(params.reason ? { reason: params.reason } : {}),
    })) as Record<string, unknown>;
    return {
      requestId: String(raw.request_id ?? params.requestId),
      cancelled: Boolean(raw.cancelled),
      delivery: normalizeDelivery(raw.delivery),
    };
  }

  public async pollWindowState(params: {
    readonly leaseId: string;
  }): Promise<HelperPollWindowStateResult> {
    const raw = (await this.callRpc('poll_window_state', {
      lease_id: params.leaseId,
    })) as Record<string, unknown>;
    const hintPt = raw.human_click_point_dip as Record<string, unknown> | null | undefined;
    return {
      alive: Boolean(raw.alive),
      frontmost: Boolean(raw.frontmost),
      boundsDip: parseBoundsDip(raw.bounds_dip),
      screenLocked: Boolean(raw.screen_locked),
      uacActive: raw.uac_active === true || raw.intervention_reason === 'uac_elevation_prompt',
      userIntervened: Boolean(raw.user_intervened),
      interventionReason:
        typeof raw.intervention_reason === 'string' ? raw.intervention_reason : '',
      ...(typeof raw.is_minimized === 'boolean' ? { isMinimized: raw.is_minimized } : {}),
      ...(typeof raw.occluded === 'boolean' ? { occluded: raw.occluded } : {}),
      ...(typeof raw.human_click_hint_seq === 'number'
        ? { humanClickHintSeq: raw.human_click_hint_seq }
        : {}),
      ...(hintPt && typeof hintPt.x === 'number' && typeof hintPt.y === 'number'
        ? { humanClickPointDip: { x: hintPt.x, y: hintPt.y } }
        : {}),
    };
  }

  public async release(params: {
    readonly leaseId: string;
    readonly reason?: string;
  }): Promise<void> {
    if (!this.child || this.child.killed) return;
    await this.callRpc('release', {
      lease_id: params.leaseId,
      ...(params.reason ? { reason: params.reason } : {}),
    });
  }

  public async shutdown(reason = 'desktop_closing'): Promise<void> {
    const active = this.child;
    if (!active) return;
    this.closing = true;
    try {
      await Promise.race([
        this.callRpc('shutdown', { reason }, 1200).catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, 1200)),
      ]);
    } finally {
      this.cleanupProcessHandle(active);
    }
  }

  private ensureStarted(): ChildProcessWithoutNullStreams {
    if (this.child && !this.child.killed && this.child.exitCode === null) {
      return this.child;
    }
    this.closing = false;
    this.stdoutBuffer = '';
    this.stderrTail = '';

    const resolved = resolveHelperExecutable(this.resolveOpts);
    const childEnv: NodeJS.ProcessEnv = {
      ...(this.resolveOpts.env ?? process.env),
      ...(resolved.env ?? {}),
    };
    const child = spawn(resolved.command, resolved.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: childEnv,
    });
    this.child = child;

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (this.child !== child) return;
      this.handleStdoutChunk(chunk);
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-MAX_STDERR_TAIL_BYTES);
    });

    child.on('error', (err) => {
      if (this.child !== child) return;
      this.rejectAllPending(
        new ComputerHelperRpcError('spawn_failed', err.message, 'helper_unavailable'),
      );
      this.cleanupProcessHandle(child);
      if (!this.closing) {
        this.notifyUnexpectedExit(null, null);
      }
    });

    child.on('exit', (code, signal) => {
      if (this.child !== child) return;
      const wasClosing = this.closing;
      this.child = null;
      this.rejectAllPending(
        new ComputerHelperRpcError(
          'helper_exited',
          this.stderrTail.trim() || `辅助程序已退出 (code=${String(code)})`,
          'helper_exited',
        ),
      );
      if (!wasClosing) {
        this.notifyUnexpectedExit(code, signal);
      }
    });

    return child;
  }

  private callRpc(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = DEFAULT_RPC_TIMEOUT_MS,
  ): Promise<unknown> {
    const child = this.ensureStarted();
    const id = `req-${this.nextId++}`;
    const payload = `${JSON.stringify({
      id,
      method,
      remaining_ms: Math.max(100, Math.trunc(timeoutMs)),
      params,
    })}\n`;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new ComputerHelperRpcError('timeout', `辅助程序请求超时：${method}`, 'rpc_timeout'),
        );
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      try {
        child.stdin.write(payload, 'utf8', (err) => {
          if (err && this.pending.has(id)) {
            const entry = this.pending.get(id)!;
            this.pending.delete(id);
            clearTimeout(entry.timer);
            entry.reject(
              new ComputerHelperRpcError('write_failed', err.message, 'helper_write_failed'),
            );
          }
        });
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(
          new ComputerHelperRpcError(
            'write_failed',
            err instanceof Error ? err.message : String(err),
            'helper_write_failed',
          ),
        );
      }
    });
  }

  private handleStdoutChunk(chunk: string): void {
    this.stdoutBuffer += chunk;
    for (;;) {
      const nl = this.stdoutBuffer.indexOf('\n');
      if (nl < 0) break;
      const line = this.stdoutBuffer.slice(0, nl).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(nl + 1);
      if (!line) continue;

      let msg: {
        id?: unknown;
        ok?: unknown;
        result?: unknown;
        error?: { code?: string | number; message?: string; data?: { code?: string } };
      };
      try {
        msg = JSON.parse(line) as typeof msg;
      } catch {
        continue;
      }
      const msgId =
        typeof msg.id === 'string'
          ? msg.id
          : typeof msg.id === 'number'
            ? String(msg.id)
            : '';
      if (!msgId) continue;
      const call = this.pending.get(msgId);
      if (!call) continue;
      this.pending.delete(msgId);
      clearTimeout(call.timer);

      if (msg.ok === false || Boolean(msg.error)) {
        const rawCode =
          typeof msg.error?.data?.code === 'string' && msg.error.data.code
            ? msg.error.data.code
            : typeof msg.error?.code === 'string' && msg.error.code
              ? msg.error.code
              : inferErrorCode(msg.error?.message || '');
        const errCode = rawCode || 'rpc_error';
        call.reject(
          new ComputerHelperRpcError(
            msg.error?.code ?? 'rpc_error',
            msg.error?.message || '辅助程序返回错误',
            errCode,
          ),
        );
      } else {
        call.resolve(msg.result);
      }
    }
  }

  private rejectAllPending(err: Error): void {
    for (const [id, entry] of this.pending.entries()) {
      this.pending.delete(id);
      clearTimeout(entry.timer);
      entry.reject(err);
    }
  }

  private cleanupProcessHandle(target: ChildProcessWithoutNullStreams): void {
    if (this.child === target) {
      this.child = null;
    }
    this.rejectAllPending(
      new ComputerHelperRpcError('closed', '辅助程序已关闭', 'helper_closed'),
    );
    try {
      if (!target.stdin.destroyed) {
        target.stdin.end();
      }
    } catch {
      // 忽略 stdin 关闭异常
    }
    try {
      if (target.exitCode === null && !target.killed) {
        target.kill();
      }
    } catch {
      // 忽略强杀异常
    }
  }

  private notifyUnexpectedExit(code: number | null, signal: string | null): void {
    for (const listener of this.exitListeners) {
      try {
        listener({ code, signal });
      } catch {
        // 忽略单个监听器异常
      }
    }
  }
}

// ==============================
// 私有协议解析辅助函数
// ==============================

function parsePermissionStatus(raw: unknown): ComputerPermissionStatus {
  if (raw === 'granted' || raw === 'missing' || raw === 'unsupported') {
    return raw;
  }
  return 'unknown';
}

function parseHandshakeResult(raw: Record<string, unknown>): HelperHandshakeResult {
  const caps = (raw.capabilities ?? {}) as Record<string, unknown>;
  const missing = Array.isArray(caps.missing_requirements)
    ? caps.missing_requirements.map((item) => String(item))
    : [];
  const platform = typeof raw.platform === 'string' ? raw.platform : '';
  const missingLower = missing.map((item) => item.trim().toLowerCase());
  const missingScreenRecording = missingLower.some(
    (item) => item === 'screen_recording_permission' || item === 'screen_recording',
  );
  const missingAccessibility = missingLower.some(
    (item) =>
      item === 'accessibility_permission' ||
      item === 'accessibility' ||
      item === 'atspi_unavailable' ||
      item === 'atspi_disabled',
  );
  const inferredAccessibility: ComputerPermissionStatus = caps.semantic_read
    ? 'granted'
    : missingAccessibility || platform === 'darwin'
      ? 'missing'
      : 'unknown';
  const inferredScreenRecording: ComputerPermissionStatus = caps.single_window_image
    ? 'granted'
    : missingScreenRecording
      ? 'missing'
      : platform && platform !== 'darwin'
        ? 'unsupported'
        : 'missing';
  const capabilities: ComputerCapabilitiesSnapshot = {
    semanticRead: Boolean(caps.semantic_read),
    semanticWrite: Boolean(caps.semantic_write),
    singleWindowImage: Boolean(caps.single_window_image),
    overlayPositioning: caps.overlay_positioning !== false,
    independentStopReady: caps.independent_stop_ready !== false,
    humanInputDetection: Boolean(caps.human_input_detection),
    accessibilityPermission: parsePermissionStatus(
      caps.accessibility_permission ?? inferredAccessibility,
    ),
    screenRecordingPermission: parsePermissionStatus(
      caps.screen_recording_permission ?? inferredScreenRecording,
    ),
    missingRequirements: missing,
    platform: platform || undefined,
    sessionType: typeof raw.session_type === 'string' ? raw.session_type : undefined,
  };
  return {
    protocolVersion: Number(raw.protocol_version ?? 1),
    platform: String(raw.platform ?? ''),
    arch: String(raw.arch ?? ''),
    sessionType: String(raw.session_type ?? ''),
    helperVersion: String(raw.helper_version ?? ''),
    signingSubject: String(raw.signing_subject ?? ''),
    capabilities,
  };
}

function parseBoundsDip(raw: unknown): ComputerWindowBoundsDip | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.x !== 'number' ||
    typeof obj.y !== 'number' ||
    typeof obj.width !== 'number' ||
    typeof obj.height !== 'number' ||
    !Number.isFinite(obj.x) ||
    !Number.isFinite(obj.y) ||
    !Number.isFinite(obj.width) ||
    !Number.isFinite(obj.height)
  ) {
    return null;
  }
  return {
    x: obj.x,
    y: obj.y,
    width: obj.width,
    height: obj.height,
    ...(typeof obj.corner_radius === 'number' && Number.isFinite(obj.corner_radius)
      ? { cornerRadius: obj.corner_radius }
      : {}),
  };
}

function parseWindowEntry(raw: unknown): HelperWindowEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const fingerprint = typeof obj.fingerprint === 'string' ? obj.fingerprint : '';
  if (!fingerprint) return null;
  return {
    fingerprint,
    alias: typeof obj.alias === 'string' ? obj.alias : '',
    appId: typeof obj.app_id === 'string' ? obj.app_id : undefined,
    appName: typeof obj.app_name === 'string' ? obj.app_name : '',
    pid: typeof obj.pid === 'number' ? obj.pid : undefined,
    launchId: typeof obj.launch_id === 'string' ? obj.launch_id : undefined,
    windowId: typeof obj.window_id === 'string' ? obj.window_id : undefined,
    windowTitle: typeof obj.window_title === 'string' ? obj.window_title : '',
    disambiguator: typeof obj.disambiguator === 'string' ? obj.disambiguator : '',
    boundsDip: parseBoundsDip(obj.bounds_dip),
    focused: Boolean(obj.focused),
    occluded: Boolean(obj.occluded),
    ...(typeof obj.is_minimized === 'boolean' ? { isMinimized: obj.is_minimized } : {}),
  };
}

function normalizeDelivery(raw: unknown): HelperDeliveryOutcome {
  if (raw === 'dispatched' || raw === 'unknown' || raw === 'not_dispatched') {
    return raw;
  }
  return 'not_dispatched';
}

/** @internal 归一化 Windows 可执行文件名或 StartApps 路径式 AppID（`{GUID}\vendor\app.exe` -> `app`）。 */
export function normalizeElevatedExeName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const base = /[\\/]/.test(trimmed)
    ? path.win32.basename(trimmed.replace(/\//g, '\\'))
    : trimmed;
  return base.toLowerCase().replace(/\.exe$/i, '');
}

function inferErrorCode(message: string): string {
  const tokens = [
    'awaiting_elevation',
    'screen_locked',
    'session_unavailable',
    'denied_target',
    'elevated_target',
    'lock_busy',
    'target_lost',
    'window_not_frontmost',
    'stale_snapshot',
    'control_rebuilt',
    'value_changed_before_dispatch',
    'duplicate_request',
    'cancelled',
    'password_field_forbidden',
  ];
  for (const token of tokens) {
    if (message.includes(token)) return token;
  }
  return '';
}
