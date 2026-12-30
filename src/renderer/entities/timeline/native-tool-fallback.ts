/**
 * `[Renderer]` 历史存量会话原生工具只读降级识别辅助（`design/0093` §异常与兼容）。
 *
 * @remarks
 * 本模块**仅在 `item.toolMeta == null`** 时生效，用于兼容 `design/0093` 落地前已落盘的历史消息
 * 或旧版 Daemon 返回的工具条目；一旦存在服务端权威 `toolMeta`，所有上层渲染与选择器均直接走
 * 强类型判别路径，严禁触碰本模块的启发式匹配。
 */

import type { ToolCallTimelineItem } from './types';

// ==============================
// 导出历史只读降级类型与解包辅助
// ==============================

/** 历史存量工具的粗粒度只读降级域标识。 */
export type LegacyNativeToolDomain =
  | 'browser'
  | 'artifact'
  | 'comment'
  | 'computer'
  | 'subsession'
  | 'workspace_mount'
  | 'automation'
  | 'skill'
  | 'session_meta';

/** 历史存量工具解包后的规范工具名与可选参数对象。 */
export interface UnwrappedLegacyToolCall {
  readonly canonicalName: string;
  readonly serverName: string;
  readonly unwrappedInput: Record<string, unknown> | null;
}

/** 历史只读降级识别结果（仅用于 `toolMeta == null` 的存量旧数据）。 */
export interface LegacyNativeToolHint {
  readonly domain: LegacyNativeToolDomain;
  readonly action: string;
  readonly canonicalName: string;
  readonly unwrappedInput: Record<string, unknown> | null;
}

const PROXY_WRAPPER_RE = /^(?:[a-z0-9_-]+:)?(?:call_mcp_tool|use_mcp_tool|mcp_call)$/i;
const VERDOR_PREFIX_RE =
  /^(?:(?:default_api|functions):)?(?:mcp__verdor-core(?:[_-][a-z0-9-]+)?__|mcp_verdor-core(?:-[a-z0-9-]+)?_(?:[0-9a-f]{6,}_)?|verdor-core(?:[_-][a-z0-9-]+)?(?:__|[/:.])|mcp__verdor__|verdor[/:.])/i;
const SUBSESSION_TOOL_NAMES = new Set([
  'spawn_subsession',
  'create_new_session',
  'list_subsessions',
  'read_subsession',
  'wait_subsessions',
  'message_subsession',
  'cancel_subsession',
  'list_available_providers',
]);
const AUTOMATION_TOOL_NAMES = new Set([
  'list_automations',
  'get_automation',
  'create_automation',
  'update_automation',
  'delete_automation',
  'run_automation',
  'list_automation_runs',
]);

// ==============================
// 私有安全 JSON 解析辅助
// ==============================

function parseObjectSafe(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // 忽略流式半截或非 JSON 载荷
  }
  return null;
}

function stripVerdorToolPrefix(rawName: string): string {
  const trimmed = rawName.trim().replace(/^call\s+/i, '');
  return trimmed.replace(VERDOR_PREFIX_RE, '').trim().toLowerCase();
}

// ==============================
// 导出隔离只读降级识别函数
// ==============================

/**
 * 在缺少服务端 `toolMeta` 时，尝试解包外部代理工具外壳（如 `call_mcp_tool`）并剥离 `verdor-core` 前缀。
 */
export function unwrapLegacyToolNameAndInput(
  rawToolName: string,
  rawInputJson?: string,
): UnwrappedLegacyToolCall {
  const trimmedName = (rawToolName || '').trim();
  const parsedInput = parseObjectSafe(rawInputJson);

  if (PROXY_WRAPPER_RE.test(trimmedName) && parsedInput) {
    const innerTool = String(
      parsedInput.ToolName ?? parsedInput.toolName ?? parsedInput.tool_name ?? '',
    ).trim();
    const serverName = String(
      parsedInput.ServerName ?? parsedInput.serverName ?? parsedInput.server_name ?? '',
    ).trim();
    const innerArgs =
      parseObjectSafe(parsedInput.Arguments ?? parsedInput.arguments) ?? parsedInput;
    if (innerTool) {
      return {
        canonicalName: stripVerdorToolPrefix(innerTool),
        serverName,
        unwrappedInput: innerArgs,
      };
    }
  }

  return {
    canonicalName: stripVerdorToolPrefix(trimmedName),
    serverName: '',
    unwrappedInput: parsedInput,
  };
}

/**
 * 仅当 `item.toolMeta == null` 时对历史存量工具条目执行只读降级识别；
 * 若已携带权威 `toolMeta`，一律返回 `null`。
 */
export function deriveLegacyNativeToolHint(
  tool: Pick<ToolCallTimelineItem, 'toolName' | 'inputJson' | 'toolMeta'>,
): LegacyNativeToolHint | null {
  if (tool.toolMeta != null) {
    return null;
  }

  const { canonicalName, unwrappedInput } = unwrapLegacyToolNameAndInput(
    tool.toolName,
    tool.inputJson,
  );
  if (!canonicalName) return null;

  if (canonicalName.startsWith('verdor_browser_')) {
    return {
      domain: 'browser',
      action: canonicalName.slice('verdor_browser_'.length),
      canonicalName,
      unwrappedInput,
    };
  }
  if (canonicalName.startsWith('verdor_artifact_')) {
    return {
      domain: 'artifact',
      action: canonicalName.slice('verdor_artifact_'.length),
      canonicalName,
      unwrappedInput,
    };
  }
  if (canonicalName.startsWith('verdor_comment_')) {
    return {
      domain: 'comment',
      action: canonicalName.slice('verdor_comment_'.length),
      canonicalName,
      unwrappedInput,
    };
  }
  if (canonicalName.startsWith('verdor_computer_')) {
    return {
      domain: 'computer',
      action: canonicalName.slice('verdor_computer_'.length),
      canonicalName,
      unwrappedInput: null, // C5 严格脱敏：降级分支亦不透传任何 Computer 入参
    };
  }
  if (canonicalName === 'verdor_read_skill' || canonicalName === 'verdor_list_skills') {
    return {
      domain: 'skill',
      action: canonicalName === 'verdor_read_skill' ? 'read' : 'list',
      canonicalName,
      unwrappedInput,
    };
  }
  if (SUBSESSION_TOOL_NAMES.has(canonicalName)) {
    return {
      domain: 'subsession',
      action: canonicalName,
      canonicalName,
      unwrappedInput,
    };
  }
  if (canonicalName === 'request_project_mount' || canonicalName === 'verdor_list_registered_repos') {
    return {
      domain: 'workspace_mount',
      action: canonicalName === 'request_project_mount' ? 'request_mount' : 'list_repos',
      canonicalName,
      unwrappedInput,
    };
  }
  if (AUTOMATION_TOOL_NAMES.has(canonicalName)) {
    return {
      domain: 'automation',
      action: canonicalName,
      canonicalName,
      unwrappedInput,
    };
  }
  if (
    canonicalName === 'request_session_archive' ||
    canonicalName === 'verdor_manage_session_tags' ||
    canonicalName === 'verdor_propose_project_rename' ||
    canonicalName === 'propose_project_rename'
  ) {
    return {
      domain: 'session_meta',
      action: canonicalName === 'request_session_archive' ? 'request_archive' : canonicalName,
      canonicalName,
      unwrappedInput,
    };
  }

  return null;
}
