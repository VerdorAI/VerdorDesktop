// 数组下标与 gRPC 标准状态码一致。仅在展示边界解释错误，不替换业务层持有的异常。
const statuses = [
  'OK', 'CANCELLED', 'UNKNOWN', 'INVALID_ARGUMENT', 'DEADLINE_EXCEEDED', 'NOT_FOUND',
  'ALREADY_EXISTS', 'PERMISSION_DENIED', 'RESOURCE_EXHAUSTED', 'FAILED_PRECONDITION',
  'ABORTED', 'OUT_OF_RANGE', 'UNIMPLEMENTED', 'INTERNAL', 'UNAVAILABLE', 'DATA_LOSS',
  'UNAUTHENTICATED',
];

const hints: Record<string, string> = {
  CANCELLED: '操作已取消，如有需要请重试',
  INVALID_ARGUMENT: '请检查填写的内容后重试',
  DEADLINE_EXCEEDED: '等待响应超时，请检查网络后重试',
  NOT_FOUND: '找不到所需内容，请刷新后重试',
  ALREADY_EXISTS: '内容已存在，请检查是否重复添加',
  PERMISSION_DENIED: '没有操作权限，请联系管理员确认授权',
  RESOURCE_EXHAUSTED: '可用资源不足，请检查用量或稍后重试',
  FAILED_PRECONDITION: '当前状态不允许此操作，请刷新后重试',
  ABORTED: '操作已中断，请刷新后重试',
  OUT_OF_RANGE: '输入超出范围，请检查后重试',
  UNIMPLEMENTED: '当前版本不支持此操作，请更新后重试',
  UNAVAILABLE: '暂时无法连接节点，请检查网络或节点状态后重试',
  UNAUTHENTICATED: '请重新登录后重试',
};

const httpCodes: Record<string, string> = {
  400: 'INVALID_ARGUMENT', 401: 'UNAUTHENTICATED', 403: 'PERMISSION_DENIED', 404: 'NOT_FOUND',
  408: 'DEADLINE_EXCEEDED', 429: 'RESOURCE_EXHAUSTED', 502: 'UNAVAILABLE',
  503: 'UNAVAILABLE', 504: 'DEADLINE_EXCEEDED',
};

function statusName(code: unknown): string | undefined {
  const name = String(code ?? '').toUpperCase();
  if (/^\d+$/.test(name)) return statuses[Number(name)];
  return statuses.includes(name) ? name : undefined;
}

const diagnosticCodes = /\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EACCES|ENOENT|EADDRINUSE|ERR_TLS_CERT_ALTNAME_INVALID)\b/;

/** 只收录已知诊断标识，避免将地址、请求参数和凭据送入剪贴板。 */
export function connectionDiagnostic(error: string | null): string {
  return presentError(error).detail ?? diagnosticCodes.exec(error ?? '')?.[0] ?? '未收到可用的连接诊断信息';
}

/** 诊断仅输出白名单字段，不复制服务端自由文本、请求地址或身份凭据。 */
export function presentError(error: unknown, action?: string, streamCode?: string) {
  const fields = error as { message?: unknown; grpcCode?: unknown; code?: unknown } | null;
  const text = String(fields?.message ?? error ?? '').trim();
  const lowerText = text.toLowerCase();
  // 识别外部引擎在提问等待态（ask_question）拒收媒体附件或未决提问拒单的协议错误，统一收敛为友好中文提示（BUG 0159 / spec/0007）。
  if (
    lowerText.includes("media attachments can't answer") ||
    (lowerText.includes('pending question') &&
      (lowerText.includes('reply in text') ||
        lowerText.includes('media') ||
        lowerText.includes('attachment') ||
        lowerText.includes('image')))
  ) {
    return {
      message: '当前提问仅支持纯文本回复，请先回答提问后再发送图片或附件',
      detail: 'FAILED_PRECONDITION · pending_question_media',
    };
  }
  if (lowerText.includes('the running prompt is waiting for a permission or question answer')) {
    return {
      message: '当前仍有待确认的提问或授权，请先完成后再继续发送',
      detail: 'FAILED_PRECONDITION · waiting_for_answer',
    };
  }
  const grpc = /\[gRPC\s+([\w-]+)\]|rpc error: code = (\w+)|\b\d{1,2} ([A-Z_]+):/i.exec(text);
  const connect = /(?:Connect RPC|WatchSession|WatchNotices).*?HTTP (\d{3})/i.exec(text);
  const bracket = /\[([a-z_]+)\]/i.exec(text);
  const structured = streamCode ?? fields?.grpcCode ?? fields?.code;
  const http = connect?.[1];
  const code = statusName(structured)
    ?? statusName(grpc?.[1] ?? grpc?.[3])
    ?? statusName(grpc?.[2]?.replace(/([a-z])([A-Z])/g, '$1_$2'))
    ?? statusName(bracket?.[1])
    ?? (http ? statusName(/"code"\s*:\s*"(\w+)"/.exec(text)?.[1]) ?? httpCodes[http] : undefined);
  const network = /^(?:TypeError: )?(?:failed to fetch|network error|load failed|fetch failed)$/i.test(text);
  if (!code && !grpc && !connect && !network && !streamCode && fields?.grpcCode == null && text) {
    return { message: text, detail: undefined };
  }

  const prefix = action ?? /^([\u4e00-\u9fff ]{1,20}失败)[:：]/.exec(text)?.[1];
  const status = code ?? (network ? 'UNAVAILABLE' : 'UNKNOWN');
  // 仅保留简短、无参数的中文业务原因，不透传混合协议文本或任意字段值。
  const reason = text.slice(grpc ? grpc.index + grpc[0].length : 0).trim();
  const safeReason = /^[\u4e00-\u9fff，。！、]{2,60}$/.test(reason) && !/密码|凭据|令牌|密钥|口令|失败$/.test(reason);
  const hint = safeReason ? reason : hints[status] ?? '暂时无法完成操作，请稍后重试';
  const detail = [`gRPC ${status}`, http && `HTTP ${http}`, diagnosticCodes.exec(text)?.[0]]
    .filter(Boolean).join(' · ');
  return { message: prefix && !hint.startsWith(prefix) ? `${prefix}：${hint}` : hint, detail };
}
