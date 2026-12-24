/**
 * `[Renderer]` 全端结构化错误三层解析与脱敏展示边界（`design/0079` · `design/0080`）。
 *
 * @remarks
 * 彻底废止旧版脆弱的 `safeReason` 正则截断，改为标准三层解析链：
 * 1. **Tier 1（本地 `errors` i18n 词典）**：按 `ErrorInfo.reason` 查客户端双语词典并安全插值白名单 `metadata`（热切语言立即重渲染）；
 * 2. **Tier 2（服务端 `LocalizedMessage`）**：词典未收录（如新 Daemon + 老客户端）或泛化原因码时，直接展示 Daemon 按 `x-verdor-locale` 渲染的安全用户语句；
 * 3. **Tier 3（本地化 gRPC 状态码兜底）**：上述均缺失时回退至状态码级通用提示。
 *
 * L3 折叠诊断详情（`detail`）遵循正式态 vs 隔离态分层安全边界：
 * - 正式态（`getRuntimeProfile() === 'production'`）：严格仅输出 `gRPC <STATUS> · <REASON>` 与白名单网络码；
 * - 开发/测试隔离态（`getRuntimeProfile() === 'isolated'`）：可额外附带主进程下发的脱敏 `redactedDetail` 摘要。
 *
 * @packageDocumentation
 */

import {
  extractStructuredErrorInfo,
  redactErrorDetailSummary,
  type StructuredErrorInfo,
} from '@shared/types/index';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { getRuntimeProfile } from '@/platform/runtime';

// ==============================
// 导出结构化错误展示契约
// ==============================

/** {@link presentError} 返回的用户可见错误与 L3 折叠诊断结构。 */
export interface PresentedError {
  /** 面向用户展示的实际可读错误说明（已本地化，严禁裸错误码）。 */
  readonly message: string;
  /** 可选 L3 折叠诊断摘要（正式态仅含白名单状态、reason 码与网络标识；隔离态可附带脱敏 `rd`）。 */
  readonly detail?: string;
  /** 机器可读业务原因码（用于 UI 挂载针对性恢复动作按钮）。 */
  readonly reason?: string;
  /** 字段级校验错误映射（来自 `google.rpc.BadRequest.field_violations`）。 */
  readonly fieldErrors?: Readonly<Record<string, string>>;
}

// ==============================
// 私有状态码表与三层解析辅助
// ==============================

// 数组下标与 gRPC 标准状态码一致。仅在展示边界解释错误，不替换业务层持有的异常。
const statuses = [
  'OK',
  'CANCELLED',
  'UNKNOWN',
  'INVALID_ARGUMENT',
  'DEADLINE_EXCEEDED',
  'NOT_FOUND',
  'ALREADY_EXISTS',
  'PERMISSION_DENIED',
  'RESOURCE_EXHAUSTED',
  'FAILED_PRECONDITION',
  'ABORTED',
  'OUT_OF_RANGE',
  'UNIMPLEMENTED',
  'INTERNAL',
  'UNAVAILABLE',
  'DATA_LOSS',
  'UNAUTHENTICATED',
];

const httpCodes: Record<string, string> = {
  400: 'INVALID_ARGUMENT',
  401: 'UNAUTHENTICATED',
  403: 'PERMISSION_DENIED',
  404: 'NOT_FOUND',
  408: 'DEADLINE_EXCEEDED',
  429: 'RESOURCE_EXHAUSTED',
  502: 'UNAVAILABLE',
  503: 'UNAVAILABLE',
  504: 'DEADLINE_EXCEEDED',
};

/** 泛化状态码原因集合：若同时携带更具体的 Daemon `localizedMessage`，优先采用 Tier 2。 */
const GENERIC_STATUS_REASONS = new Set([
  'INVALID_ARGUMENT',
  'NOT_FOUND',
  'ALREADY_EXISTS',
  'PERMISSION_DENIED',
  'PRECONDITION_FAILED',
  'CANCELED',
  'DEADLINE_EXCEEDED',
  'UNSUPPORTED',
  'INTERNAL',
  'UNKNOWN',
]);

const diagnosticCodes =
  /\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EACCES|ENOENT|EADDRINUSE|ERR_TLS_CERT_ALTNAME_INVALID)\b/;

function statusName(code: unknown): string | undefined {
  const name = String(code ?? '').toUpperCase();
  if (/^\d+$/.test(name)) return statuses[Number(name)];
  return statuses.includes(name) ? name : undefined;
}

function tErr(key: string, params?: Record<string, string>): string {
  const lng = getActiveRendererLocale();
  const res = rendererI18n.t(`errors:${key}`, {
    lng,
    ...(params ?? {}),
  });
  return typeof res === 'string' ? res : String(res);
}

function hasReasonTranslation(reason: string): boolean {
  const lng = getActiveRendererLocale();
  return rendererI18n.exists(`errors:reasons.${reason}`, { lng });
}

function buildReasonInterpolationParams(
  meta?: Readonly<Record<string, string>>,
  reason?: string,
): Record<string, string> {
  const isZh = getActiveRendererLocale() === 'zh-CN';
  const wrapQuote = (val: string) => (isZh ? `「${val}」` : `"${val}"`);
  const wrapParen = (val: string) => (isZh ? `（${val}）` : ` (${val})`);

  const mountRaw = meta?.mount_alias?.trim() ?? '';
  const relRaw = meta?.relative_path?.trim() ?? '';
  const targetRaw = meta?.target_name?.trim() ?? '';
  const runtimeDirRaw = meta?.runtime_dir_name?.trim() ?? '';
  const repoRaw = meta?.repo_name?.trim() ?? '';
  const workspaceRaw = meta?.workspace_name?.trim() ?? '';
  const branchRaw = meta?.branch?.trim() ?? '';
  const pluginRaw = meta?.plugin_name?.trim() ?? '';
  const skippedCountRaw = meta?.skipped_count?.trim() ?? '';
  const limitRaw = meta?.limit?.trim() ?? '';
  const defaultLimit = reason === 'CONFIG_ARCHIVE_RETENTION_OUT_OF_RANGE' ? '365' : '50';

  return {
    ...(meta ?? {}),
    mount: mountRaw ? wrapQuote(mountRaw) : tErr('fallbacks.defaultMount'),
    rel: relRaw ? wrapParen(relRaw) : '',
    target: targetRaw ? wrapQuote(targetRaw) : tErr('fallbacks.defaultTarget'),
    runtime_dir: runtimeDirRaw ? wrapParen(runtimeDirRaw) : '',
    repo: repoRaw ? wrapQuote(repoRaw) : tErr('fallbacks.defaultRepo'),
    workspace_suffix: workspaceRaw ? (isZh ? wrapQuote(workspaceRaw) : ` ${wrapQuote(workspaceRaw)}`) : '',
    branch: branchRaw ? wrapQuote(branchRaw) : tErr('fallbacks.defaultBranch'),
    plugin: pluginRaw ? wrapQuote(pluginRaw) : tErr('fallbacks.defaultPlugin'),
    project_count: meta?.project_count?.trim() || '1',
    skipped_count: skippedCountRaw,
    skipped_count_prefix: skippedCountRaw ? (isZh ? `${skippedCountRaw} 个` : `${skippedCountRaw} `) : '',
    limit: limitRaw || defaultLimit,
  };
}

function buildFieldErrorsMap(
  info?: StructuredErrorInfo,
): Readonly<Record<string, string>> | undefined {
  if (!info?.fieldViolations || info.fieldViolations.length === 0) return undefined;
  const map: Record<string, string> = {};
  for (const item of info.fieldViolations) {
    if (item.field && item.description && !(item.field in map)) {
      map[item.field] = item.description;
    }
  }
  return Object.keys(map).length > 0 ? map : undefined;
}

function applyActionPrefix(prefix: string | undefined, message: string): string {
  if (!prefix) return message;
  if (message.startsWith(prefix)) return message;
  const sep = getActiveRendererLocale() === 'zh-CN' ? '：' : ': ';
  return `${prefix}${sep}${message}`;
}

function buildDetailLine(parts: Array<string | false | undefined>, redactedDetail?: string): string | undefined {
  const items = parts.filter((p): p is string => Boolean(p));
  if (getRuntimeProfile() === 'isolated' && redactedDetail) {
    const safeRd = redactErrorDetailSummary(redactedDetail);
    if (safeRd) items.push(safeRd);
  }
  return items.length > 0 ? items.join(' · ') : undefined;
}

// ==============================
// 导出公共诊断与错误展示边界函数
// ==============================

/** 只收录已知诊断标识，避免将地址、请求参数和凭据送入剪贴板。 */
export function connectionDiagnostic(error: string | null): string {
  return (
    presentError(error).detail ??
    diagnosticCodes.exec(error ?? '')?.[0] ??
    tErr('fallbacks.connectionDiagnosticUnavailable')
  );
}

/**
 * 将任意 RPC / IPC / 网络错误解析为本地化可读主文案、L3 折叠技术详情、原因码与字段标红映射。
 *
 * @remarks
 * 诊断仅输出白名单字段，正式态绝不将服务端未脱敏原文、请求地址或身份凭据送入界面或剪贴板。
 */
export function presentError(
  error: unknown,
  action?: string,
  streamCode?: string,
): PresentedError {
  const fields = error as { message?: unknown; grpcCode?: unknown; code?: unknown } | null;
  const text = String(fields?.message ?? error ?? '').trim();
  const structuredInfo = extractStructuredErrorInfo(error);
  const fieldErrors = buildFieldErrorsMap(structuredInfo);
  const lowerText = text.toLowerCase();

  // 识别外部引擎在提问等待态拒收媒体附件或未决提问拒单的确定性协议错误（BUG 0159 / spec/0007）。
  if (
    lowerText.includes("media attachments can't answer") ||
    (lowerText.includes('pending question') &&
      (lowerText.includes('reply in text') ||
        lowerText.includes('media') ||
        lowerText.includes('attachment') ||
        lowerText.includes('image')))
  ) {
    return {
      message: tErr('fallbacks.pendingQuestionMedia'),
      detail: 'FAILED_PRECONDITION · pending_question_media',
      reason: 'SESSION_PENDING_QUESTION_TEXT_ONLY',
    };
  }
  if (lowerText.includes('the running prompt is waiting for a permission or question answer')) {
    return {
      message: tErr('fallbacks.waitingForAnswer'),
      detail: 'FAILED_PRECONDITION · waiting_for_answer',
      reason: 'SESSION_WAITING_FOR_ANSWER',
    };
  }
  // 将守护进程重启/关闭导致的中断码映射为自然提示，严禁裸工程下划线代号直出 L0–L2（BUG 0181 / spec/0007）。
  if (lowerText.includes('daemon_restarted_interrupted')) {
    return {
      message: tErr('fallbacks.daemonRestarted'),
      detail: 'INTERRUPTED · daemon_restarted_interrupted',
    };
  }
  if (lowerText.includes('daemon_shutdown_interrupted')) {
    return {
      message: tErr('fallbacks.daemonShutdown'),
      detail: 'INTERRUPTED · daemon_shutdown_interrupted',
    };
  }

  const grpc = /\[gRPC\s+([\w-]+)\]|rpc error: code = (\w+)|\b\d{1,2} ([A-Z_]+):/i.exec(text);
  const connect = /(?:Connect RPC|WatchSession|WatchNotices).*?HTTP (\d{3})/i.exec(text);
  const bracket = /\[([a-z_]+)\]/i.exec(text);
  const structured = streamCode ?? fields?.grpcCode ?? fields?.code;
  const http = connect?.[1];
  const code =
    statusName(structured) ??
    statusName(grpc?.[1] ?? grpc?.[3]) ??
    statusName(grpc?.[2]?.replace(/([a-z])([A-Z])/g, '$1_$2')) ??
    statusName(bracket?.[1]) ??
    (http ? statusName(/"code"\s*:\s*"(\w+)"/.exec(text)?.[1]) ?? httpCodes[http] : undefined);
  const network = /^(?:TypeError: )?(?:failed to fetch|network error|load failed|fetch failed)$/i.test(
    text,
  );
  const prefix = action ?? /^([\u4e00-\u9fff ]{1,20}失败)[:：]/.exec(text)?.[1];
  const safeReasonCode =
    structuredInfo?.reason && /^[A-Z0-9_]{2,64}$/.test(structuredInfo.reason)
      ? structuredInfo.reason
      : undefined;

  // Tier 1：本地 errors 命名空间精确命中（非泛化状态码，或无更具体的 Daemon localizedMessage）
  if (
    safeReasonCode &&
    hasReasonTranslation(safeReasonCode) &&
    !(GENERIC_STATUS_REASONS.has(safeReasonCode) && structuredInfo?.localizedMessage)
  ) {
    const mapped = tErr(
      `reasons.${safeReasonCode}`,
      buildReasonInterpolationParams(structuredInfo?.metadata, safeReasonCode),
    );
    const status = code ?? 'FAILED_PRECONDITION';
    const detail = buildDetailLine(
      [`gRPC ${status}`, http && `HTTP ${http}`, safeReasonCode, diagnosticCodes.exec(text)?.[0]],
      structuredInfo?.redactedDetail,
    );
    return {
      message: applyActionPrefix(prefix, mapped),
      detail,
      reason: safeReasonCode,
      ...(fieldErrors ? { fieldErrors } : {}),
    };
  }

  // Tier 2：客户端词典未命中（跨版本新 reason 或泛化 reason）时，展示 Daemon 按 locale 渲染的 LocalizedMessage
  if (structuredInfo?.localizedMessage) {
    const status = code ?? 'FAILED_PRECONDITION';
    const detail = buildDetailLine(
      [`gRPC ${status}`, http && `HTTP ${http}`, safeReasonCode, diagnosticCodes.exec(text)?.[0]],
      structuredInfo.redactedDetail,
    );
    return {
      message: applyActionPrefix(prefix, structuredInfo.localizedMessage),
      detail,
      ...(safeReasonCode ? { reason: safeReasonCode } : {}),
      ...(fieldErrors ? { fieldErrors } : {}),
    };
  }

  // 纯本地客户端校验文案（无 gRPC/Connect/网络/结构化错误上下文时原样透出）
  if (
    !code &&
    !grpc &&
    !connect &&
    !network &&
    !streamCode &&
    fields?.grpcCode == null &&
    !structuredInfo &&
    text
  ) {
    return { message: text, detail: undefined };
  }

  // Tier 3：状态码级本地化通用兜底（彻底废止旧版 safeReason 自由文本正则）
  const status = code ?? (network ? 'UNAVAILABLE' : 'UNKNOWN');
  const statusKey = `statuses.${status}`;
  const hint = rendererI18n.exists(`errors:${statusKey}`, { lng: getActiveRendererLocale() })
    ? tErr(statusKey)
    : tErr('fallbacks.generic');
  const detail = buildDetailLine(
    [`gRPC ${status}`, http && `HTTP ${http}`, safeReasonCode, diagnosticCodes.exec(text)?.[0]],
    structuredInfo?.redactedDetail,
  );
  return {
    message: applyActionPrefix(prefix, hint),
    detail,
    ...(safeReasonCode ? { reason: safeReasonCode } : {}),
    ...(fieldErrors ? { fieldErrors } : {}),
  };
}

/** 结构化流帧或插件响应的本地化错误渲染入参。 */
export interface StructuredErrorPresentInput {
  readonly errorReason?: string | null;
  readonly errorMetadata?: Readonly<Record<string, string>> | null;
  readonly fallbackMessage?: string | null;
  readonly action?: string;
  readonly streamCode?: string;
}

/**
 * 面向流式事件帧（`TurnSettledEvent` / `BootstrapStepEvent` / `CompactionUpdatedEvent`）
 * 与插件响应（`InvokePluginActionResponse` / `PreviewLinkResponse` / `InvokePluginSlashCommandResponse`）
 * 的统一本地化错误呈现入口。
 *
 * @remarks
 * 优先按 `errorReason + errorMetadata` 走本地 `errors` 词典渲染（热切语言立即生效）；
 * 当 `errorReason` 缺失、为泛化状态码或老版本 Daemon 仅返回明文时，回退至 `fallbackMessage`。
 */
export function presentStructuredError(input: StructuredErrorPresentInput): PresentedError {
  const reason = (input.errorReason ?? '').trim();
  const fallback = (input.fallbackMessage ?? '').trim();
  if (reason) {
    const synthetic = {
      message: fallback,
      errorReason: reason,
      ...(input.errorMetadata ? { errorMetadata: input.errorMetadata } : {}),
      ...(fallback ? { localizedMessage: fallback } : {}),
    };
    return presentError(synthetic, input.action, input.streamCode);
  }
  return presentError(fallback, input.action, input.streamCode);
}

/**
 * 按当前客户端语种解析 `SystemNoticeEvent` 展示文案（`code + params` 优先，帧内 `message` 兜底）。
 */
export function resolveSystemNoticeMessage(input: {
  readonly code?: string | null;
  readonly params?: Readonly<Record<string, string>> | null;
  readonly fallbackMessage?: string | null;
}): string {
  const code = (input.code ?? '').trim();
  const fallback = (input.fallbackMessage ?? '').trim();
  const lng = getActiveRendererLocale();

  if (code) {
    if (hasReasonTranslation(code)) {
      return tErr(`reasons.${code}`, buildReasonInterpolationParams(input.params ?? undefined, code));
    }
    const noticeKey = `notifications:notices.${code}`;
    if (rendererI18n.exists(noticeKey, { lng })) {
      const rendered = rendererI18n.t(noticeKey, {
        lng,
        ...buildReasonInterpolationParams(input.params ?? undefined, code),
      });
      if (typeof rendered === 'string' && rendered.trim()) {
        return rendered.trim();
      }
    }
    const archiveNoticeKey = `chat:archive.notices.${code}`;
    if (rendererI18n.exists(archiveNoticeKey, { lng })) {
      const rendered = rendererI18n.t(archiveNoticeKey, {
        lng,
        ...buildReasonInterpolationParams(input.params ?? undefined, code),
      });
      if (typeof rendered === 'string' && rendered.trim()) {
        return rendered.trim();
      }
    }
  }
  return fallback;
}

/**
 * 按当前客户端语种解析 `DaemonStatusNotice` 展示文案（`errorReason + errorMetadata` 优先，`message` 兜底）。
 */
export function formatDaemonStatusNoticeMessage(notice: {
  readonly errorReason?: string | null;
  readonly errorMetadata?: Readonly<Record<string, string>> | null;
  readonly message?: string | null;
}): string {
  const reason = (notice.errorReason ?? '').trim();
  const fallback = (notice.message ?? '').trim();
  const lng = getActiveRendererLocale();

  if (reason) {
    const noticeKey = `notifications:notices.${reason}`;
    if (rendererI18n.exists(noticeKey, { lng })) {
      const rendered = rendererI18n.t(noticeKey, {
        lng,
        ...buildReasonInterpolationParams(notice.errorMetadata ?? undefined),
      });
      if (typeof rendered === 'string' && rendered.trim()) {
        return rendered.trim();
      }
    }
    return presentStructuredError({
      errorReason: reason,
      errorMetadata: notice.errorMetadata,
      fallbackMessage: fallback,
    }).message;
  }

  return fallback;
}
