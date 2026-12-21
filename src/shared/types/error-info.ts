/**
 * `[Shared]` 零外部依赖的 `google.rpc.ErrorInfo` 结构化业务错误码解析与提取工具（BUG 0112）。
 *
 * @remarks
 * 运行于 `[Shared]` 层，零 Node/Electron/DOM 依赖，供 Electron 主进程（`grpc-status-details-bin`）
 * 与 Web 渲染层（Connect JSON `details`）共享解析逻辑。
 */

export interface StructuredErrorInfo {
  readonly reason: string;
  readonly domain: string;
  readonly metadata?: Readonly<Record<string, string>>;
}

export interface ErrorWithStructuredInfo extends Error {
  grpcCode?: number;
  errorReason?: string;
  errorDomain?: string;
  errorMetadata?: Readonly<Record<string, string>>;
}

function readVarint(bytes: Uint8Array, start: number): { value: number; next: number } | null {
  let result = 0;
  let shift = 0;
  let offset = start;
  while (offset < bytes.length && shift < 35) {
    const b = bytes[offset++];
    result |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) {
      return { value: result >>> 0, next: offset };
    }
    shift += 7;
  }
  return null;
}

function skipField(bytes: Uint8Array, offset: number, wireType: number): number | null {
  if (wireType === 0) {
    const v = readVarint(bytes, offset);
    return v ? v.next : null;
  }
  if (wireType === 1) return offset + 8 <= bytes.length ? offset + 8 : null;
  if (wireType === 2) {
    const len = readVarint(bytes, offset);
    if (!len) return null;
    return len.next + len.value <= bytes.length ? len.next + len.value : null;
  }
  if (wireType === 5) return offset + 4 <= bytes.length ? offset + 4 : null;
  return null;
}

const utf8Decoder = new TextDecoder();

function decodeErrorInfoMessage(bytes: Uint8Array): StructuredErrorInfo | null {
  let offset = 0;
  let reason = '';
  let domain = '';
  const metadata: Record<string, string> = {};

  while (offset < bytes.length) {
    const tag = readVarint(bytes, offset);
    if (!tag) break;
    offset = tag.next;
    const fieldNumber = tag.value >>> 3;
    const wireType = tag.value & 0x07;
    if (wireType === 2) {
      const len = readVarint(bytes, offset);
      if (!len || len.next + len.value > bytes.length) break;
      const slice = bytes.subarray(len.next, len.next + len.value);
      offset = len.next + len.value;
      if (fieldNumber === 1) {
        reason = utf8Decoder.decode(slice);
      } else if (fieldNumber === 2) {
        domain = utf8Decoder.decode(slice);
      } else if (fieldNumber === 3) {
        // map<string, string> entry: field 1 = key, field 2 = value
        let mOff = 0;
        let k = '';
        let v = '';
        while (mOff < slice.length) {
          const mTag = readVarint(slice, mOff);
          if (!mTag) break;
          mOff = mTag.next;
          const mField = mTag.value >>> 3;
          const mWire = mTag.value & 0x07;
          if (mWire === 2) {
            const mLen = readVarint(slice, mOff);
            if (!mLen || mLen.next + mLen.value > slice.length) break;
            const mSlice = slice.subarray(mLen.next, mLen.next + mLen.value);
            mOff = mLen.next + mLen.value;
            if (mField === 1) k = utf8Decoder.decode(mSlice);
            else if (mField === 2) v = utf8Decoder.decode(mSlice);
          } else {
            const next = skipField(slice, mOff, mWire);
            if (next === null) break;
            mOff = next;
          }
        }
        if (k) metadata[k] = v;
      }
    } else {
      const next = skipField(bytes, offset, wireType);
      if (next === null) break;
      offset = next;
    }
  }

  if (!reason) return null;
  return {
    reason,
    domain,
    ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
  };
}

/**
 * 解析 gRPC `grpc-status-details-bin` 二进制载荷中的首个 `google.rpc.ErrorInfo`。
 */
export function decodeGrpcStatusErrorInfo(statusBytes: Uint8Array): StructuredErrorInfo | null {
  let offset = 0;
  while (offset < statusBytes.length) {
    const tag = readVarint(statusBytes, offset);
    if (!tag) break;
    offset = tag.next;
    const fieldNumber = tag.value >>> 3;
    const wireType = tag.value & 0x07;
    if (fieldNumber === 3 && wireType === 2) {
      // google.protobuf.Any: field 1 = type_url, field 2 = value
      const len = readVarint(statusBytes, offset);
      if (!len || len.next + len.value > statusBytes.length) break;
      const anyBytes = statusBytes.subarray(len.next, len.next + len.value);
      offset = len.next + len.value;

      let aOff = 0;
      let typeUrl = '';
      let valueBytes: Uint8Array | null = null;
      while (aOff < anyBytes.length) {
        const aTag = readVarint(anyBytes, aOff);
        if (!aTag) break;
        aOff = aTag.next;
        const aField = aTag.value >>> 3;
        const aWire = aTag.value & 0x07;
        if (aWire === 2) {
          const aLen = readVarint(anyBytes, aOff);
          if (!aLen || aLen.next + aLen.value > anyBytes.length) break;
          const aSlice = anyBytes.subarray(aLen.next, aLen.next + aLen.value);
          aOff = aLen.next + aLen.value;
          if (aField === 1) typeUrl = utf8Decoder.decode(aSlice);
          else if (aField === 2) valueBytes = aSlice;
        } else {
          const next = skipField(anyBytes, aOff, aWire);
          if (next === null) break;
          aOff = next;
        }
      }
      if (typeUrl.endsWith('google.rpc.ErrorInfo') && valueBytes) {
        const parsed = decodeErrorInfoMessage(valueBytes);
        if (parsed) return parsed;
      }
    } else {
      const next = skipField(statusBytes, offset, wireType);
      if (next === null) break;
      offset = next;
    }
  }
  return null;
}

function decodeBase64ToBytes(b64: string): Uint8Array | null {
  const clean = b64.replace(/-/g, '+').replace(/_/g, '/').trim();
  if (!clean) return null;
  const padded = clean.padEnd(clean.length + ((4 - (clean.length % 4)) % 4), '=');
  try {
    if (typeof atob === 'function') {
      const bin = atob(padded);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * 解析 Connect Protocol v1 JSON 错误响应体中的首个 `google.rpc.ErrorInfo`。
 */
export function parseConnectJsonErrorInfo(rawBody: string): StructuredErrorInfo | null {
  if (!rawBody) return null;
  try {
    const parsed = JSON.parse(rawBody) as {
      details?: Array<{
        type?: string;
        value?: string;
        debug?: { reason?: string; domain?: string; metadata?: Record<string, string> };
      }>;
    };
    if (!Array.isArray(parsed?.details)) return null;
    for (const detail of parsed.details) {
      if (!detail?.type?.endsWith('google.rpc.ErrorInfo')) continue;
      if (detail.debug?.reason) {
        return {
          reason: String(detail.debug.reason),
          domain: String(detail.debug.domain ?? ''),
          ...(detail.debug.metadata ? { metadata: detail.debug.metadata } : {}),
        };
      }
      if (typeof detail.value === 'string') {
        const bytes = decodeBase64ToBytes(detail.value);
        if (bytes) {
          const decoded = decodeErrorInfoMessage(bytes);
          if (decoded) return decoded;
        }
      }
    }
  } catch {
    // 非 JSON 响应忽略
  }
  return null;
}

const IPC_ERROR_INFO_MARKER_START = '[[verdor-err:';
const IPC_ERROR_INFO_MARKER_END = ']]';
const IPC_ERROR_INFO_MARKER_RE = /\s*\[\[verdor-err:([A-Za-z0-9_.!~*'()%-]+)\]\]/;
const SENSITIVE_META_KEY_RE = /(token|password|secret|authorization|cookie|ticket|credential)/i;
const MAX_IPC_ERROR_METADATA_KEYS = 12;
const MAX_IPC_ERROR_METADATA_VAL_LEN = 256;

interface SerializedIpcErrorEnvelope {
  c?: number;
  r?: string;
  d?: string;
  m?: Record<string, string>;
}

function sanitizeErrorMetadata(
  input: unknown,
): Record<string, string> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [rawKey, rawVal] of Object.entries(input as Record<string, unknown>)) {
    if (count >= MAX_IPC_ERROR_METADATA_KEYS) break;
    const key = rawKey.trim();
    if (!key || key.length > 64 || SENSITIVE_META_KEY_RE.test(key)) continue;
    if (typeof rawVal !== 'string') continue;
    out[key] = rawVal.length > MAX_IPC_ERROR_METADATA_VAL_LEN
      ? rawVal.slice(0, MAX_IPC_ERROR_METADATA_VAL_LEN)
      : rawVal;
    count++;
  }
  return count > 0 ? out : undefined;
}

function parseIpcErrorEnvelopeFromMessage(message: string): {
  cleanMessage: string;
  envelope?: SerializedIpcErrorEnvelope;
} {
  const match = IPC_ERROR_INFO_MARKER_RE.exec(message);
  if (!match) return { cleanMessage: message };
  const cleanMessage = message.replace(IPC_ERROR_INFO_MARKER_RE, '').trimEnd();
  try {
    const parsed = JSON.parse(decodeURIComponent(match[1])) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { cleanMessage };
    }
    const obj = parsed as Record<string, unknown>;
    const envelope: SerializedIpcErrorEnvelope = {};
    if (typeof obj.c === 'number' && Number.isInteger(obj.c) && obj.c >= 0 && obj.c <= 32) {
      envelope.c = obj.c;
    }
    if (typeof obj.r === 'string' && obj.r.trim()) {
      envelope.r = obj.r.trim().slice(0, 128);
    }
    if (typeof obj.d === 'string' && obj.d.trim()) {
      envelope.d = obj.d.trim().slice(0, 128);
    }
    const meta = sanitizeErrorMetadata(obj.m);
    if (meta) envelope.m = meta;
    return { cleanMessage, envelope };
  } catch {
    return { cleanMessage };
  }
}

/**
 * 将主进程错误实例上的结构化 gRPC / `ErrorInfo` 属性编码为可穿越 Electron IPC 与 `contextBridge` 的受控标记（BUG 0162）。
 */
export function serializeStructuredIpcError(err: unknown): Error {
  const base = err instanceof Error ? err : new Error(String(err ?? 'Unknown error'));
  const fields = base as ErrorWithStructuredInfo;
  const envelope: SerializedIpcErrorEnvelope = {};
  if (typeof fields.grpcCode === 'number' && Number.isInteger(fields.grpcCode)) {
    envelope.c = fields.grpcCode;
  }
  if (typeof fields.errorReason === 'string' && fields.errorReason.trim()) {
    envelope.r = fields.errorReason.trim().slice(0, 128);
  }
  if (typeof fields.errorDomain === 'string' && fields.errorDomain.trim()) {
    envelope.d = fields.errorDomain.trim().slice(0, 128);
  }
  const meta = sanitizeErrorMetadata(fields.errorMetadata);
  if (meta) envelope.m = meta;
  if (envelope.c === undefined && !envelope.r) {
    return base;
  }
  const { cleanMessage } = parseIpcErrorEnvelopeFromMessage(base.message);
  const token = encodeURIComponent(JSON.stringify(envelope));
  const encoded = new Error(
    `${cleanMessage} ${IPC_ERROR_INFO_MARKER_START}${token}${IPC_ERROR_INFO_MARKER_END}`,
  ) as ErrorWithStructuredInfo;
  encoded.name = base.name;
  if (envelope.c !== undefined) encoded.grpcCode = envelope.c;
  if (envelope.r) encoded.errorReason = envelope.r;
  if (envelope.d) encoded.errorDomain = envelope.d;
  if (meta) encoded.errorMetadata = meta;
  return encoded;
}

/**
 * 在渲染进程还原经 Electron IPC / `contextBridge` 序列化的结构化错误属性，并剥离内部编码标记（BUG 0162）。
 */
export function deserializeStructuredIpcError(err: unknown): Error {
  const base = err instanceof Error ? err : new Error(String(err ?? 'Unknown error'));
  const fields = base as ErrorWithStructuredInfo;
  const { cleanMessage, envelope } = parseIpcErrorEnvelopeFromMessage(base.message);
  if (!envelope) {
    if (cleanMessage !== base.message) {
      base.message = cleanMessage;
    }
    return base;
  }
  const restored = new Error(cleanMessage) as ErrorWithStructuredInfo;
  restored.name = base.name;
  restored.grpcCode = envelope.c ?? fields.grpcCode;
  restored.errorReason = envelope.r ?? fields.errorReason;
  restored.errorDomain = envelope.d ?? fields.errorDomain;
  const meta = envelope.m ?? sanitizeErrorMetadata(fields.errorMetadata);
  if (meta) restored.errorMetadata = meta;
  return restored;
}

/**
 * 从任意错误实例提取 Daemon 权威挂载的完整结构化 `ErrorInfo`（兼容直接属性与 IPC 编码标记）。
 */
export function extractStructuredErrorInfo(err: unknown): StructuredErrorInfo | undefined {
  if (!err) return undefined;
  if (typeof err === 'string') {
    const { envelope } = parseIpcErrorEnvelopeFromMessage(err);
    if (envelope?.r) {
      return {
        reason: envelope.r,
        domain: envelope.d ?? '',
        ...(envelope.m ? { metadata: envelope.m } : {}),
      };
    }
    return undefined;
  }
  if (typeof err !== 'object') return undefined;
  const fields = err as ErrorWithStructuredInfo;
  if (typeof fields.errorReason === 'string' && fields.errorReason.trim()) {
    const metadata = sanitizeErrorMetadata(fields.errorMetadata);
    return {
      reason: fields.errorReason.trim(),
      domain: typeof fields.errorDomain === 'string' ? fields.errorDomain.trim() : '',
      ...(metadata ? { metadata } : {}),
    };
  }
  if (typeof fields.message === 'string') {
    const { envelope } = parseIpcErrorEnvelopeFromMessage(fields.message);
    if (envelope?.r) {
      return {
        reason: envelope.r,
        domain: envelope.d ?? '',
        ...(envelope.m ? { metadata: envelope.m } : {}),
      };
    }
  }
  return undefined;
}

/**
 * 从任意错误实例提取 Daemon 权威挂载的结构化 `ErrorInfo.reason`。
 */
export function extractStructuredErrorReason(err: unknown): string | undefined {
  return extractStructuredErrorInfo(err)?.reason;
}
