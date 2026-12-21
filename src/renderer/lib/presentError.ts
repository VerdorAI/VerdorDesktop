import { extractStructuredErrorInfo } from '@shared/types/index';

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

function formatStructuredReasonHint(
  reason: string,
  meta?: Readonly<Record<string, string>>,
): string | undefined {
  const mount = meta?.mount_alias?.trim() ? `「${meta.mount_alias.trim()}」` : '关联仓库';
  const rel = meta?.relative_path?.trim() ? `（${meta.relative_path.trim()}）` : '';
  switch (reason) {
    case 'SESSION_HAS_PENDING_DELIVERIES':
      return '当前对话或子对话仍有待发送内容，或正在唤醒中，请处理完后再归档';
    case 'SESSION_BUSY_CONFIRM_REQUIRED':
      return '当前对话或子对话仍在运行或等待确认，请确认中止后再归档';
    case 'SESSION_NEEDS_ATTENTION':
      return '当前对话仍有未读更新或进行中的任务，暂不自动归档';
    case 'SESSION_ARCHIVED_READ_ONLY':
      return '当前对话已归档，恢复后方可继续操作';
    case 'ARCHIVE_PARENT_REQUIRED':
      return '子对话不支持单独操作，请归档或恢复对应的主对话';
    case 'ARCHIVE_TURN_STOP_TIMEOUT':
      return '未能及时停止当前运行中的任务，已保留为活跃对话，请稍后重试';
    case 'ARCHIVE_DIR_UNAVAILABLE':
      return '节点归档存储目录不可用，请检查磁盘空间与目录权限后重试';
    case 'ARCHIVE_SNAPSHOT_NESTED_REPO':
      return `保存工作区快照失败：${mount}中存在无法备份的嵌套 Git 仓库${rel}，请移出或忽略后重试`;
    case 'ARCHIVE_SNAPSHOT_UNSUPPORTED_FILE':
      return `保存工作区快照失败：${mount}中存在不支持备份的文件${rel}，请检查后重试`;
    case 'ARCHIVE_SNAPSHOT_PATCH_TOO_LARGE':
      return `保存工作区快照失败：${mount}的未提交改动超出 16 MiB 上限，请先提交或清理部分改动后重试`;
    case 'ARCHIVE_SNAPSHOT_TIMEOUT':
      return `保存工作区快照超时：${mount}响应过慢，请稍后重试或减少大改动`;
    case 'ARCHIVE_BATCH_TIMEOUT':
      return '归档耗时过长已超时，请稍后重试';
    case 'ARCHIVE_SNAPSHOT_MISSING_DIR':
      return `保存工作区快照失败：找不到${mount}的本地目录，请确认目录仍存在后重试`;
    case 'ARCHIVE_SNAPSHOT_FAILED':
      return `保存工作区快照失败：${mount}状态异常，请检查仓库状态后重试`;
    case 'ARCHIVE_SKIPPED_FILES_BLOCK_RECLAIM':
      return `工作区${mount}包含未封存的大文件、嵌套仓库或软链，已保留工作树以免丢失数据`;
    case 'ARCHIVE_WORKTREE_DIRTY':
      return '自动释放仅适用于干净的工作树，当前工作树已保留';
    case 'ARCHIVE_WORKTREE_SHARED':
      return '该工作树仍被其他会话使用或归属已变更，已保留工作树';
    case 'ARCHIVE_WORKTREE_CONTAINS_REPO':
      return '该工作树内包含已登记的仓库，无法自动移除';
    case 'ARCHIVE_WORKTREE_UNMANAGED':
      return '当前目录不是可释放的托管工作树';
    case 'ARCHIVE_VERIFY_FAILED':
      return '工作区或归档快照已发生变化，已取消释放以免丢失改动';
    case 'ARCHIVE_RECLAIM_NOT_ELIGIBLE':
      return '当前归档不符合释放工作树的条件，请刷新后重试';
    case 'ARCHIVE_RECLAIM_UNAVAILABLE':
      return '当前节点暂不支持释放工作树空间';
    case 'ARCHIVE_MOUNT_CHANGED':
      return '工作区挂载归属已变化，已取消释放';
    case 'ARCHIVE_PATCH_UNAVAILABLE':
      return '读取归档差异内容失败，请检查快照是否完整';
    case 'ARCHIVE_PATCH_TOO_LARGE':
      return '归档差异内容过大，请按单个工作区查看';
    case 'ARCHIVE_PATCH_INVALID_UTF8':
      return '归档差异包含非文本编码内容，无法直接预览';
    case 'ARCHIVE_MOUNT_NOT_FOUND':
      return '找不到对应的归档工作区快照';
    case 'HARNESS_ISOLATION_PROFILE_CONFLICT':
      return '引擎隔离目录存在冲突文件，请检查本机配置目录或重启服务后重试';
    default:
      return undefined;
  }
}

/** 只收录已知诊断标识，避免将地址、请求参数和凭据送入剪贴板。 */
export function connectionDiagnostic(error: string | null): string {
  return presentError(error).detail ?? diagnosticCodes.exec(error ?? '')?.[0] ?? '未收到可用的连接诊断信息';
}

/** 诊断仅输出白名单字段，不复制服务端自由文本、请求地址或身份凭据。 */
export function presentError(error: unknown, action?: string, streamCode?: string) {
  const fields = error as { message?: unknown; grpcCode?: unknown; code?: unknown } | null;
  const text = String(fields?.message ?? error ?? '').trim();
  const structuredInfo = extractStructuredErrorInfo(error);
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
  // 将守护进程重启/关闭导致的中断码映射为自然中文提示，严禁裸工程下划线代号直出 L0–L2（BUG 0181 / spec/0007）。
  if (lowerText.includes('daemon_restarted_interrupted')) {
    return {
      message: '上次回复因服务重启而中断，请重新发送或继续对话',
      detail: 'INTERRUPTED · daemon_restarted_interrupted',
    };
  }
  if (lowerText.includes('daemon_shutdown_interrupted')) {
    return {
      message: '上次回复因服务关闭而中断，请重新发送或继续对话',
      detail: 'INTERRUPTED · daemon_shutdown_interrupted',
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
  if (structuredInfo) {
    const mapped = formatStructuredReasonHint(structuredInfo.reason, structuredInfo.metadata);
    const safeReasonCode = /^[A-Z0-9_]{2,64}$/.test(structuredInfo.reason) ? structuredInfo.reason : undefined;
    if (mapped) {
      const prefix = action ?? /^([\u4e00-\u9fff ]{1,20}失败)[:：]/.exec(text)?.[1];
      const status = code ?? 'FAILED_PRECONDITION';
      const detail = [`gRPC ${status}`, safeReasonCode].filter(Boolean).join(' · ');
      return {
        message: prefix && !mapped.startsWith(prefix) ? `${prefix}：${mapped}` : mapped,
        detail,
      };
    }
  }
  if (!code && !grpc && !connect && !network && !streamCode && fields?.grpcCode == null && text) {
    return { message: text, detail: undefined };
  }

  const prefix = action ?? /^([\u4e00-\u9fff ]{1,20}失败)[:：]/.exec(text)?.[1];
  const status = code ?? (network ? 'UNAVAILABLE' : 'UNKNOWN');
  // 仅保留简短、无参数的中文业务原因，不透传混合协议文本或任意字段值。
  const reason = text.slice(grpc ? grpc.index + grpc[0].length : 0).trim();
  const safeReason = /^[\u4e00-\u9fff，。！、]{2,60}$/.test(reason) && !/密码|凭据|令牌|密钥|口令|失败$/.test(reason);
  const hint = safeReason ? reason : hints[status] ?? '暂时无法完成操作，请稍后重试';
  const safeReasonCode = structuredInfo?.reason && /^[A-Z0-9_]{2,64}$/.test(structuredInfo.reason)
    ? structuredInfo.reason
    : undefined;
  const detail = [`gRPC ${status}`, http && `HTTP ${http}`, safeReasonCode, diagnosticCodes.exec(text)?.[0]]
    .filter(Boolean).join(' · ');
  return { message: prefix && !hint.startsWith(prefix) ? `${prefix}：${hint}` : hint, detail };
}
