/**
 * `[Shared]` 零外部依赖的 `google.rpc.Status` 全量 `details` 解码与跨 IPC/Connect 结构化错误信封工具（`design/0079`）。
 *
 * @remarks
 * 运行于 `[Shared]` 层，零 Node/Electron/DOM 依赖，供 Electron 主进程（`grpc-status-details-bin`）
 * 与 Web 渲染层（Connect JSON Unary & Streaming EndStream `details[]`）共享解析逻辑。
 * 支持完整遍历并聚合以下三种标准 Google RPC 错误详情：
 * - `google.rpc.ErrorInfo`（`reason` / `domain` / `metadata`）；
 * - `google.rpc.LocalizedMessage`（`locale` / `message`）；
 * - `google.rpc.BadRequest`（`field_violations[]`，裁剪上限 `<= 8` 条，单条描述 `<= 200` 字符）。
 *
 * @packageDocumentation
 */

// ==============================
// 导出结构化错误类型定义
// ==============================

/** 单条请求字段校验失败详情（对应 `google.rpc.BadRequest.FieldViolation`）。 */
export interface StructuredFieldViolation {
  readonly field: string;
  readonly description: string;
}

/** 聚合自 gRPC / Connect 标准错误详情的结构化业务错误元数据。 */
export interface StructuredErrorInfo {
  readonly reason: string;
  readonly domain: string;
  readonly metadata?: Readonly<Record<string, string>>;
  readonly localizedMessage?: string;
  readonly localizedLocale?: string;
  readonly fieldViolations?: readonly StructuredFieldViolation[];
  /** 仅开发/测试隔离态由主进程或 Web DEV 模式写入的脱敏工程摘要；正式态严禁下发。 */
  readonly redactedDetail?: string;
}

/** 附加结构化错误属性的扩展 `Error` 接口。 */
export interface ErrorWithStructuredInfo extends Error {
  grpcCode?: number;
  errorReason?: string;
  errorDomain?: string;
  errorMetadata?: Readonly<Record<string, string>>;
  localizedMessage?: string;
  localizedLocale?: string;
  fieldViolations?: readonly StructuredFieldViolation[];
  redactedDetail?: string;
}

/** 跨 Electron IPC 序列化的紧凑信封载荷。 */
export interface SerializedIpcErrorEnvelope {
  c?: number;
  r?: string;
  d?: string;
  m?: Record<string, string>;
  lm?: string;
  lml?: string;
  fv?: Array<{ f: string; d: string }>;
  rd?: string;
}

/** `serializeStructuredIpcError` 可选脱敏摘要控制参数。 */
export interface SerializeIpcErrorOptions {
  /** 仅在 `runtimeProfile === 'isolated'` 时允许传 `true` 写入脱敏 `rd`；正式态必须为 `false` 或省略。 */
  readonly includeRedactedDetail?: boolean;
  /** 显式覆盖写入的脱敏摘要（将再次经过统一脱敏清洗与 300 字符截断）。 */
  readonly redactedDetail?: string;
}

// ==============================
// 私有常量与 Protobuf Wire 解码辅助
// ==============================

const MAX_IPC_ERROR_METADATA_KEYS = 12;
const MAX_IPC_ERROR_METADATA_VAL_LEN = 256;
const MAX_LOCALIZED_MESSAGE_LEN = 300;
const MAX_LOCALIZED_LOCALE_LEN = 32;
const MAX_FIELD_VIOLATIONS = 8;
const MAX_FIELD_NAME_LEN = 96;
const MAX_FIELD_DESCRIPTION_LEN = 200;
const MAX_REDACTED_DETAIL_LEN = 300;

const IPC_ERROR_INFO_MARKER_START = '[[verdor-err:';
const IPC_ERROR_INFO_MARKER_END = ']]';
const IPC_ERROR_INFO_MARKER_RE = /\s*\[\[verdor-err:([A-Za-z0-9_.!~*'()%-]+)\]\]/;
const SENSITIVE_META_KEY_RE = /(token|password|secret|authorization|cookie|ticket|credential)/i;

const utf8Decoder = new TextDecoder();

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

function stripControlChars(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim();
}

function sanitizeBoundedText(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = stripControlChars(raw);
  if (!cleaned) return undefined;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function sanitizeErrorMetadata(input: unknown): Record<string, string> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [rawKey, rawVal] of Object.entries(input as Record<string, unknown>)) {
    if (count >= MAX_IPC_ERROR_METADATA_KEYS) break;
    const key = rawKey.trim();
    if (!key || key.length > 64 || SENSITIVE_META_KEY_RE.test(key)) continue;
    if (typeof rawVal !== 'string') continue;
    const cleaned = stripControlChars(rawVal);
    out[key] =
      cleaned.length > MAX_IPC_ERROR_METADATA_VAL_LEN
        ? cleaned.slice(0, MAX_IPC_ERROR_METADATA_VAL_LEN)
        : cleaned;
    count++;
  }
  return count > 0 ? out : undefined;
}

function sanitizeFieldViolations(
  input: unknown,
): StructuredFieldViolation[] | undefined {
  if (!Array.isArray(input) || input.length === 0) return undefined;
  const out: StructuredFieldViolation[] = [];
  for (const raw of input) {
    if (out.length >= MAX_FIELD_VIOLATIONS) break;
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const field = sanitizeBoundedText(rec.field ?? rec.f, MAX_FIELD_NAME_LEN);
    const description = sanitizeBoundedText(rec.description ?? rec.d, MAX_FIELD_DESCRIPTION_LEN);
    if (!field || !description) continue;
    out.push({ field, description });
  }
  return out.length > 0 ? out : undefined;
}

/**
 * 脱敏清洗用于开发/测试隔离态 L3 诊断展示的工程错误摘要（剥离凭据、Token、URL 账号与宿主机用户路径）。
 */
export function redactErrorDetailSummary(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  let text = stripControlChars(raw.replace(IPC_ERROR_INFO_MARKER_RE, ''));
  if (!text) return undefined;
  // 去除 Electron IPC 包装前缀与常见敏感凭据模式
  text = text
    .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]')
    .replace(/\b(Authorization|Cookie|Set-Cookie)\s*:\s*[^;\r\n,]+/gi, '$1: [REDACTED]')
    .replace(/([?&](?:token|access_token|refresh_token|api_key|apikey|password|secret|key|auth)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/\b(https?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, '$1[REDACTED]@')
    .replace(/\b(gh[pousr]_[A-Za-z0-9_]{12,}|sk-[A-Za-z0-9_-]{12,}|vhub_[A-Za-z0-9_-]{8,})\b/g, '[REDACTED]')
    .replace(/\/(?:Users|home)\/[^/\s"'`]+/g, '~')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"'`]+/g, '~')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return undefined;
  return text.length > MAX_REDACTED_DETAIL_LEN
    ? `${text.slice(0, MAX_REDACTED_DETAIL_LEN - 1)}…`
    : text;
}

function decodeErrorInfoMessage(bytes: Uint8Array): {
  reason: string;
  domain: string;
  metadata?: Record<string, string>;
} | null {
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
  const safeMeta = sanitizeErrorMetadata(metadata);
  return {
    reason: reason.trim().slice(0, 128),
    domain: domain.trim().slice(0, 128),
    ...(safeMeta ? { metadata: safeMeta } : {}),
  };
}

function decodeLocalizedMessage(bytes: Uint8Array): {
  locale?: string;
  message?: string;
} | null {
  let offset = 0;
  let locale = '';
  let message = '';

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
        locale = utf8Decoder.decode(slice);
      } else if (fieldNumber === 2) {
        message = utf8Decoder.decode(slice);
      }
    } else {
      const next = skipField(bytes, offset, wireType);
      if (next === null) break;
      offset = next;
    }
  }

  const safeMsg = sanitizeBoundedText(message, MAX_LOCALIZED_MESSAGE_LEN);
  const safeLocale = sanitizeBoundedText(locale, MAX_LOCALIZED_LOCALE_LEN);
  if (!safeMsg) return null;
  return {
    ...(safeLocale ? { locale: safeLocale } : {}),
    message: safeMsg,
  };
}

function decodeBadRequestFieldViolation(bytes: Uint8Array): StructuredFieldViolation | null {
  let offset = 0;
  let field = '';
  let description = '';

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
      if (fieldNumber === 1) field = utf8Decoder.decode(slice);
      else if (fieldNumber === 2) description = utf8Decoder.decode(slice);
    } else {
      const next = skipField(bytes, offset, wireType);
      if (next === null) break;
      offset = next;
    }
  }

  const safeField = sanitizeBoundedText(field, MAX_FIELD_NAME_LEN);
  const safeDesc = sanitizeBoundedText(description, MAX_FIELD_DESCRIPTION_LEN);
  if (!safeField || !safeDesc) return null;
  return { field: safeField, description: safeDesc };
}

function decodeBadRequestMessage(bytes: Uint8Array): StructuredFieldViolation[] {
  let offset = 0;
  const violations: StructuredFieldViolation[] = [];

  while (offset < bytes.length && violations.length < MAX_FIELD_VIOLATIONS) {
    const tag = readVarint(bytes, offset);
    if (!tag) break;
    offset = tag.next;
    const fieldNumber = tag.value >>> 3;
    const wireType = tag.value & 0x07;
    if (fieldNumber === 1 && wireType === 2) {
      const len = readVarint(bytes, offset);
      if (!len || len.next + len.value > bytes.length) break;
      const slice = bytes.subarray(len.next, len.next + len.value);
      offset = len.next + len.value;
      const violation = decodeBadRequestFieldViolation(slice);
      if (violation) violations.push(violation);
    } else {
      const next = skipField(bytes, offset, wireType);
      if (next === null) break;
      offset = next;
    }
  }

  return violations;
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

// ==============================
// 导出全量 gRPC / Connect 错误详情解码函数
// ==============================

/**
 * 完整遍历 `grpc-status-details-bin` 中的全部 `fieldNumber === 3`（`google.protobuf.Any`）条目，
 * 聚合 `google.rpc.ErrorInfo`、`google.rpc.LocalizedMessage` 与 `google.rpc.BadRequest`。
 */
export function decodeGrpcStatusDetails(statusBytes: Uint8Array): StructuredErrorInfo | null {
  let offset = 0;
  let reason = '';
  let domain = '';
  let metadata: Record<string, string> | undefined;
  let localizedMessage: string | undefined;
  let localizedLocale: string | undefined;
  const fieldViolations: StructuredFieldViolation[] = [];

  while (offset < statusBytes.length) {
    const tag = readVarint(statusBytes, offset);
    if (!tag) break;
    offset = tag.next;
    const fieldNumber = tag.value >>> 3;
    const wireType = tag.value & 0x07;
    if (fieldNumber === 3 && wireType === 2) {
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

      if (!valueBytes) continue;

      if (typeUrl.endsWith('google.rpc.ErrorInfo') && !reason) {
        const parsed = decodeErrorInfoMessage(valueBytes);
        if (parsed) {
          reason = parsed.reason;
          domain = parsed.domain;
          metadata = parsed.metadata;
        }
      } else if (typeUrl.endsWith('google.rpc.LocalizedMessage') && !localizedMessage) {
        const parsed = decodeLocalizedMessage(valueBytes);
        if (parsed?.message) {
          localizedMessage = parsed.message;
          localizedLocale = parsed.locale;
        }
      } else if (
        typeUrl.endsWith('google.rpc.BadRequest') &&
        fieldViolations.length < MAX_FIELD_VIOLATIONS
      ) {
        const parsed = decodeBadRequestMessage(valueBytes);
        for (const item of parsed) {
          if (fieldViolations.length >= MAX_FIELD_VIOLATIONS) break;
          fieldViolations.push(item);
        }
      }
    } else {
      const next = skipField(statusBytes, offset, wireType);
      if (next === null) break;
      offset = next;
    }
  }

  if (!reason && !localizedMessage && fieldViolations.length === 0) {
    return null;
  }

  return {
    reason,
    domain,
    ...(metadata ? { metadata } : {}),
    ...(localizedMessage ? { localizedMessage } : {}),
    ...(localizedLocale ? { localizedLocale } : {}),
    ...(fieldViolations.length > 0 ? { fieldViolations } : {}),
  };
}

/**
 * {@link decodeGrpcStatusDetails} 的向后兼容别名导出。
 */
export const decodeGrpcStatusErrorInfo = decodeGrpcStatusDetails;

interface ConnectJsonDetailItem {
  type?: string;
  value?: string;
  debug?: Record<string, unknown>;
}

/**
 * 完整遍历 Connect Protocol v1 JSON 响应体（同时兼容顶层 `{ details }` 与流结束帧
 * `{ error: { code, message, details } }`），聚合 `ErrorInfo`、`LocalizedMessage` 与 `BadRequest`。
 */
export function parseConnectJsonErrorDetails(rawBody: string): StructuredErrorInfo | null {
  if (!rawBody) return null;
  try {
    const parsed = JSON.parse(rawBody) as {
      details?: ConnectJsonDetailItem[];
      error?: { details?: ConnectJsonDetailItem[] };
    };
    const details = Array.isArray(parsed?.details)
      ? parsed.details
      : Array.isArray(parsed?.error?.details)
        ? parsed.error.details
        : null;
    if (!details || details.length === 0) return null;

    let reason = '';
    let domain = '';
    let metadata: Record<string, string> | undefined;
    let localizedMessage: string | undefined;
    let localizedLocale: string | undefined;
    const fieldViolations: StructuredFieldViolation[] = [];

    for (const detail of details) {
      const typeName = typeof detail?.type === 'string' ? detail.type : '';
      if (!typeName) continue;

      if (typeName.endsWith('google.rpc.ErrorInfo') && !reason) {
        if (detail.debug && typeof detail.debug.reason === 'string' && detail.debug.reason.trim()) {
          reason = detail.debug.reason.trim().slice(0, 128);
          domain =
            typeof detail.debug.domain === 'string' ? detail.debug.domain.trim().slice(0, 128) : '';
          metadata = sanitizeErrorMetadata(detail.debug.metadata);
          continue;
        }
        if (typeof detail.value === 'string') {
          const bytes = decodeBase64ToBytes(detail.value);
          const decoded = bytes ? decodeErrorInfoMessage(bytes) : null;
          if (decoded) {
            reason = decoded.reason;
            domain = decoded.domain;
            metadata = decoded.metadata;
          }
        }
      } else if (typeName.endsWith('google.rpc.LocalizedMessage') && !localizedMessage) {
        if (detail.debug && typeof detail.debug.message === 'string') {
          const safeMsg = sanitizeBoundedText(detail.debug.message, MAX_LOCALIZED_MESSAGE_LEN);
          const safeLocale = sanitizeBoundedText(detail.debug.locale, MAX_LOCALIZED_LOCALE_LEN);
          if (safeMsg) {
            localizedMessage = safeMsg;
            localizedLocale = safeLocale;
            continue;
          }
        }
        if (typeof detail.value === 'string') {
          const bytes = decodeBase64ToBytes(detail.value);
          const decoded = bytes ? decodeLocalizedMessage(bytes) : null;
          if (decoded?.message) {
            localizedMessage = decoded.message;
            localizedLocale = decoded.locale;
          }
        }
      } else if (
        typeName.endsWith('google.rpc.BadRequest') &&
        fieldViolations.length < MAX_FIELD_VIOLATIONS
      ) {
        const rawViolations = detail.debug?.fieldViolations ?? detail.debug?.field_violations;
        const fromDebug = sanitizeFieldViolations(rawViolations);
        if (fromDebug) {
          for (const item of fromDebug) {
            if (fieldViolations.length >= MAX_FIELD_VIOLATIONS) break;
            fieldViolations.push(item);
          }
          continue;
        }
        if (typeof detail.value === 'string') {
          const bytes = decodeBase64ToBytes(detail.value);
          const decoded = bytes ? decodeBadRequestMessage(bytes) : [];
          for (const item of decoded) {
            if (fieldViolations.length >= MAX_FIELD_VIOLATIONS) break;
            fieldViolations.push(item);
          }
        }
      }
    }

    if (!reason && !localizedMessage && fieldViolations.length === 0) {
      return null;
    }

    return {
      reason,
      domain,
      ...(metadata ? { metadata } : {}),
      ...(localizedMessage ? { localizedMessage } : {}),
      ...(localizedLocale ? { localizedLocale } : {}),
      ...(fieldViolations.length > 0 ? { fieldViolations } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * {@link parseConnectJsonErrorDetails} 的向后兼容别名导出。
 */
export const parseConnectJsonErrorInfo = parseConnectJsonErrorDetails;

// ==============================
// 导出跨 IPC 结构化错误信封编解码函数
// ==============================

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
    const lm = sanitizeBoundedText(obj.lm, MAX_LOCALIZED_MESSAGE_LEN);
    if (lm) envelope.lm = lm;
    const lml = sanitizeBoundedText(obj.lml, MAX_LOCALIZED_LOCALE_LEN);
    if (lml) envelope.lml = lml;
    const fv = sanitizeFieldViolations(obj.fv);
    if (fv) {
      envelope.fv = fv.map((item) => ({ f: item.field, d: item.description }));
    }
    const rd = redactErrorDetailSummary(obj.rd);
    if (rd) envelope.rd = rd;
    return { cleanMessage, envelope };
  } catch {
    return { cleanMessage };
  }
}

/**
 * 将主进程错误实例上的结构化 gRPC / `ErrorInfo` / `LocalizedMessage` / `BadRequest` 属性
 * 编码为可穿越 Electron IPC 与 `contextBridge` 的受控标记（`design/0079`）。
 *
 * @remarks
 * 脱敏摘要字段 `rd` **仅在 `options.includeRedactedDetail === true` 时写入**（主进程开发/测试隔离态），
 * 正式态下会自动剥离，绝不下发至渲染层。
 */
export function serializeStructuredIpcError(
  err: unknown,
  options?: SerializeIpcErrorOptions,
): Error {
  const base = err instanceof Error ? err : new Error(String(err ?? 'Unknown error'));
  const fields = base as ErrorWithStructuredInfo;
  const { cleanMessage, envelope: existing } = parseIpcErrorEnvelopeFromMessage(base.message);

  const envelope: SerializedIpcErrorEnvelope = {};
  const grpcCode =
    typeof fields.grpcCode === 'number' && Number.isInteger(fields.grpcCode)
      ? fields.grpcCode
      : existing?.c;
  if (grpcCode !== undefined) envelope.c = grpcCode;

  const reason =
    (typeof fields.errorReason === 'string' && fields.errorReason.trim()
      ? fields.errorReason.trim().slice(0, 128)
      : undefined) ?? existing?.r;
  if (reason) envelope.r = reason;

  const domain =
    (typeof fields.errorDomain === 'string' && fields.errorDomain.trim()
      ? fields.errorDomain.trim().slice(0, 128)
      : undefined) ?? existing?.d;
  if (domain) envelope.d = domain;

  const meta = sanitizeErrorMetadata(fields.errorMetadata) ?? existing?.m;
  if (meta) envelope.m = meta;

  const lm = sanitizeBoundedText(fields.localizedMessage, MAX_LOCALIZED_MESSAGE_LEN) ?? existing?.lm;
  if (lm) envelope.lm = lm;

  const lml =
    sanitizeBoundedText(fields.localizedLocale, MAX_LOCALIZED_LOCALE_LEN) ?? existing?.lml;
  if (lml) envelope.lml = lml;

  const fv =
    sanitizeFieldViolations(fields.fieldViolations) ?? sanitizeFieldViolations(existing?.fv);
  if (fv) {
    envelope.fv = fv.map((item) => ({ f: item.field, d: item.description }));
  }

  // 严格遵守 design/0079 安全红线：仅在显式隔离态开关开启时写入脱敏 rd，正式态绝不写入。
  const rd =
    options?.includeRedactedDetail === true
      ? redactErrorDetailSummary(options.redactedDetail ?? fields.redactedDetail ?? existing?.rd)
      : undefined;
  if (rd) envelope.rd = rd;

  if (
    envelope.c === undefined &&
    !envelope.r &&
    !envelope.lm &&
    !envelope.fv &&
    !envelope.rd
  ) {
    return base;
  }

  const token = encodeURIComponent(JSON.stringify(envelope));
  const encoded = new Error(
    `${cleanMessage} ${IPC_ERROR_INFO_MARKER_START}${token}${IPC_ERROR_INFO_MARKER_END}`,
  ) as ErrorWithStructuredInfo;
  encoded.name = base.name;
  if (envelope.c !== undefined) encoded.grpcCode = envelope.c;
  if (envelope.r) encoded.errorReason = envelope.r;
  if (envelope.d) encoded.errorDomain = envelope.d;
  if (meta) encoded.errorMetadata = meta;
  if (lm) encoded.localizedMessage = lm;
  if (lml) encoded.localizedLocale = lml;
  if (fv) encoded.fieldViolations = fv;
  if (rd) encoded.redactedDetail = rd;
  return encoded;
}

/**
 * 在渲染进程还原经 Electron IPC / `contextBridge` 序列化的结构化错误属性，并剥离内部编码标记。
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
  if (envelope.r ?? fields.errorReason) restored.errorReason = envelope.r ?? fields.errorReason;
  if (envelope.d ?? fields.errorDomain) restored.errorDomain = envelope.d ?? fields.errorDomain;
  const meta = envelope.m ?? sanitizeErrorMetadata(fields.errorMetadata);
  if (meta) restored.errorMetadata = meta;
  const lm = envelope.lm ?? sanitizeBoundedText(fields.localizedMessage, MAX_LOCALIZED_MESSAGE_LEN);
  if (lm) restored.localizedMessage = lm;
  const lml =
    envelope.lml ?? sanitizeBoundedText(fields.localizedLocale, MAX_LOCALIZED_LOCALE_LEN);
  if (lml) restored.localizedLocale = lml;
  const fv =
    sanitizeFieldViolations(envelope.fv) ?? sanitizeFieldViolations(fields.fieldViolations);
  if (fv) restored.fieldViolations = fv;
  const rd = envelope.rd ?? redactErrorDetailSummary(fields.redactedDetail);
  if (rd) restored.redactedDetail = rd;
  return restored;
}

/**
 * 从任意错误实例提取 Daemon 权威挂载的完整结构化错误详情（兼容直接属性与 IPC 编码标记）。
 */
export function extractStructuredErrorInfo(err: unknown): StructuredErrorInfo | undefined {
  if (!err) return undefined;
  if (typeof err === 'string') {
    const { envelope } = parseIpcErrorEnvelopeFromMessage(err);
    if (!envelope) return undefined;
    const fv = sanitizeFieldViolations(envelope.fv);
    if (!envelope.r && !envelope.lm && !fv && !envelope.rd) return undefined;
    return {
      reason: envelope.r ?? '',
      domain: envelope.d ?? '',
      ...(envelope.m ? { metadata: envelope.m } : {}),
      ...(envelope.lm ? { localizedMessage: envelope.lm } : {}),
      ...(envelope.lml ? { localizedLocale: envelope.lml } : {}),
      ...(fv ? { fieldViolations: fv } : {}),
      ...(envelope.rd ? { redactedDetail: envelope.rd } : {}),
    };
  }
  if (typeof err !== 'object') return undefined;
  const fields = err as ErrorWithStructuredInfo;
  const fromMessage =
    typeof fields.message === 'string'
      ? parseIpcErrorEnvelopeFromMessage(fields.message).envelope
      : undefined;

  const reason =
    (typeof fields.errorReason === 'string' && fields.errorReason.trim()
      ? fields.errorReason.trim()
      : undefined) ??
    fromMessage?.r ??
    '';
  const domain =
    (typeof fields.errorDomain === 'string' && fields.errorDomain.trim()
      ? fields.errorDomain.trim()
      : undefined) ??
    fromMessage?.d ??
    '';
  const metadata = sanitizeErrorMetadata(fields.errorMetadata) ?? fromMessage?.m;
  const localizedMessage =
    sanitizeBoundedText(fields.localizedMessage, MAX_LOCALIZED_MESSAGE_LEN) ?? fromMessage?.lm;
  const localizedLocale =
    sanitizeBoundedText(fields.localizedLocale, MAX_LOCALIZED_LOCALE_LEN) ?? fromMessage?.lml;
  const fieldViolations =
    sanitizeFieldViolations(fields.fieldViolations) ?? sanitizeFieldViolations(fromMessage?.fv);
  const redactedDetail = redactErrorDetailSummary(fields.redactedDetail) ?? fromMessage?.rd;

  if (!reason && !localizedMessage && !fieldViolations && !redactedDetail) {
    return undefined;
  }

  return {
    reason,
    domain,
    ...(metadata ? { metadata } : {}),
    ...(localizedMessage ? { localizedMessage } : {}),
    ...(localizedLocale ? { localizedLocale } : {}),
    ...(fieldViolations ? { fieldViolations } : {}),
    ...(redactedDetail ? { redactedDetail } : {}),
  };
}

/**
 * 从任意错误实例提取 Daemon 权威挂载的结构化 `ErrorInfo.reason`。
 */
export function extractStructuredErrorReason(err: unknown): string | undefined {
  const reason = extractStructuredErrorInfo(err)?.reason;
  return reason || undefined;
}
