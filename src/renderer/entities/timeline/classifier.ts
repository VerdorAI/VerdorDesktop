/**
 * `[Renderer]` 工具调用活动动词分类器模块。
 *
 * @remarks
 * 将不同 Agent Harness 产出的异构工具名称与入参 JSON 统一归类为 `design/0006` 定义的
 * 标准化动词双态标签（{@link ACTIVITY_VERB_LABELS}）、目标摘要、流式 `diffStats` 与
 * Git 专项事件元数据，并向后兼容重导出 {@link parseDiffStats}。
 */

import { type JsonRecord, parseDiffStats, readStringField, safeParseJson } from './diff-parser';
import { detectGitEvent } from './git-event-parser';
import { classifyPluginToolStep } from './pluginToolFormatter';
import { isExplicitInheritModelValue, normalizeSubagentModelId } from './subagentModel';
import {
  ACTIVITY_VERB_LABELS,
  tChat,
  type ActivityStepMeta,
  type ActivityVerbKind,
  type RepoContext,
  type SubagentStepMetadata,
} from './types';

// ==============================
// 兼容重导出 Diff 解析器
// ==============================

export { parseDiffStats } from './diff-parser';

// ==============================
// 私有基础动词启发式分类
// ==============================

const VERDOR_CORE_TRANSPORT_PREFIX_RE =
  /^(?:(?:default_api|functions):)?(?:mcp__verdor-core(?:[_-][a-z0-9-]+)?__|mcp_verdor-core(?:-[a-z0-9-]+)?_(?:[0-9a-f]{6,}_)?|verdor-core(?:[_-][a-z0-9-]+)?(?:__|[/:.]))/i;

function stripVerdorCoreTransportPrefix(rawToolName: string): string {
  const trimmed = rawToolName.trim();
  const stripped = trimmed.replace(VERDOR_CORE_TRANSPORT_PREFIX_RE, '').trim();
  return stripped || trimmed;
}

function extractToolBaseName(normalizedToolName: string): string {
  let candidate = stripVerdorCoreTransportPrefix(normalizedToolName);
  if (!candidate) return '';
  const doubleUnderscoreIdx = candidate.lastIndexOf('__');
  if (doubleUnderscoreIdx >= 0 && doubleUnderscoreIdx + 2 < candidate.length) {
    candidate = candidate.slice(doubleUnderscoreIdx + 2);
  }
  const sepIdx = Math.max(
    candidate.lastIndexOf('.'),
    candidate.lastIndexOf(':'),
    candidate.lastIndexOf('/'),
  );
  if (sepIdx >= 0 && sepIdx + 1 < candidate.length) {
    candidate = candidate.slice(sepIdx + 1);
  }
  return candidate.trim();
}

const DIRECT_SUBSESSION_TOOL_NAMES = new Set([
  'spawn_subsession',
  'create_subsession',
  'create_sub_session',
  'sub_session',
]);

const DIRECT_SUBAGENT_TOOL_NAMES = new Set([
  'invoke_subagent',
  'browser_subagent',
  'spawn_agent',
  'codebase_investigator',
  'subagent',
  'sub_agent',
  'task',
]);

const ASYNC_SPAWN_SUBAGENT_TOOL_NAMES = new Set([
  'invoke_subagent',
  'spawn_agent',
  'spawn_subsession',
  'create_subsession',
  'create_sub_session',
]);

const PLAN_CREATE_TOOL_NAMES = new Set([
  'taskcreate',
  'task_create',
]);

const PLAN_UPDATE_STEP_TOOL_NAMES = new Set([
  'taskupdate',
  'task_update',
]);

const PLAN_LIST_TOOL_NAMES = new Set([
  'tasklist',
  'task_list',
  'taskget',
  'task_get',
]);

const PLAN_REPLACE_TOOL_NAMES = new Set([
  'update_steps',
  'set_steps',
  'update_plan',
  'plan_update',
  'todo_write',
  'write_todos',
  'todowrite',
  'set_plan',
  'todo',
  'todos',
]);

const PLAN_TRACKING_TOOL_NAMES = new Set([
  ...PLAN_REPLACE_TOOL_NAMES,
  ...PLAN_CREATE_TOOL_NAMES,
  ...PLAN_UPDATE_STEP_TOOL_NAMES,
  ...PLAN_LIST_TOOL_NAMES,
]);

function extractToolCandidateBases(rawToolName: string): readonly string[] {
  const normalized = (rawToolName || '').trim().toLowerCase();
  if (!normalized) return [];
  const candidates: string[] = [];
  const pushUnique = (value: string) => {
    if (value && !candidates.includes(value)) {
      candidates.push(value);
    }
  };
  pushUnique(extractToolBaseName(normalized));
  const words = normalized
    .split(/\s+/)
    .map((word) => word.replace(/[:;,]+$/, ''))
    .filter(Boolean);
  const firstBase = extractToolBaseName(words[0] ?? '');
  pushUnique(firstBase);
  // 兼容 ACP Title 携带前导执行动词的形式（如 "Run invoke_subagent" / "Call spawn_agent"）
  if (
    words.length >= 2 &&
    (firstBase === 'run' || firstBase === 'call' || firstBase === 'execute' || firstBase === 'invoke')
  ) {
    pushUnique(extractToolBaseName(words[1] ?? ''));
  }
  return candidates;
}

function isSwarmAddInput(input: JsonRecord | null): boolean {
  if (!input) return false;
  return readStringField(input, ['action', 'Action']).toLowerCase() === 'add';
}

/**
 * 判断工具调用是否属于幽篁内置 SubSession 子会话创建操作（如 `spawn_subsession`、`create_subsession`）。
 */
export function isSubSessionCreationToolCall(toolName: string): boolean {
  return extractToolCandidateBases(toolName).some((base) => DIRECT_SUBSESSION_TOOL_NAMES.has(base));
}

/**
 * 判断工具调用是否属于异步后台派发类子代理工具（如 Antigravity `invoke_subagent`、`swarm(add)`、
 * Codex `spawn_agent` 或内置 `spawn_subsession`）：该类工具完成返回仅代表子代理已启动，
 * 真正的运行生命周期可持续至取消或父回合结束。
 */
export function isAsyncSubagentSpawnTool(
  toolName: string,
  inputOrJson?: JsonRecord | string | null,
): boolean {
  const bases = extractToolCandidateBases(toolName);
  if (bases.some((base) => ASYNC_SPAWN_SUBAGENT_TOOL_NAMES.has(base))) {
    return true;
  }
  if (bases.includes('swarm')) {
    const parsed =
      typeof inputOrJson === 'string' ? safeParseJson(inputOrJson) : (inputOrJson ?? null);
    return isSwarmAddInput(parsed);
  }
  return false;
}

function hasSubagentInputHint(input: JsonRecord | null): boolean {
  if (!input) return false;
  return Boolean(
    readStringField(input, [
      'subagent_type',
      'TypeName',
      'type_name',
      'agent_type',
      'Role',
      'role',
      'Prompt',
      'prompt',
      'description',
      'Description',
      'task',
      'Task',
      'spawn_purpose',
      'spawnPurpose',
    ]),
  );
}

/**
 * 判断工具调用是否属于子代理委派类操作（覆盖 ACP L1/L2/L3 与主流外部代理工具签名）。
 */
export function isSubagentToolCall(
  toolName: string,
  input: JsonRecord | null,
  hints?: { readonly linkedSubagentId?: string; readonly recognitionTier?: string },
): boolean {
  if (hints?.linkedSubagentId?.trim() || hints?.recognitionTier?.trim()) {
    return true;
  }
  const bases = extractToolCandidateBases(toolName);
  if (bases.length === 0) return false;
  if (bases.some((base) => DIRECT_SUBAGENT_TOOL_NAMES.has(base))) {
    return true;
  }
  if (bases.includes('swarm') && isSwarmAddInput(input)) {
    return true;
  }
  if (bases.includes('agent') && (hasSubagentInputHint(input) || (toolName || '').trim() === 'Agent')) {
    return true;
  }
  return false;
}

function compactSingleLine(raw: string, maxLen = 96): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function extractChildIdFromOutput(output: string): string {
  const trimmed = (output || '').trim();
  if (!trimmed) return '';
  const parsed = safeParseJson(trimmed);
  if (parsed) {
    const nestedSub =
      parsed.subsession && typeof parsed.subsession === 'object' && !Array.isArray(parsed.subsession)
        ? (parsed.subsession as JsonRecord)
        : parsed.session && typeof parsed.session === 'object' && !Array.isArray(parsed.session)
          ? (parsed.session as JsonRecord)
          : null;
    const direct = readStringField(parsed, [
      'conversationId',
      'conversation_id',
      'subagentId',
      'subagent_id',
      'subSessionId',
      'subsession_id',
      'sub_session_id',
      'sessionId',
      'session_id',
      'agentId',
      'agent_id',
    ]);
    if (direct) return direct;
    if (nestedSub) {
      const nested = readStringField(nestedSub, [
        'conversationId',
        'conversation_id',
        'subagentId',
        'subagent_id',
        'subSessionId',
        'subsession_id',
        'sessionId',
        'session_id',
        'agentId',
        'agent_id',
      ]);
      if (nested) return nested;
    }
  }
  const textMatch =
    /(?:conversationId|conversation_id|subagent_id|subagentId|agent_id|agentId|session_id|sessionId)\s*[:=]\s*["'`]?([A-Za-z0-9._:/-]+)["'`]?/i.exec(
      trimmed,
    );
  return textMatch?.[1]?.trim() ?? '';
}

function extractSubagentMetadata(
  input: JsonRecord | null,
  output: string,
  linkedSubagentId?: string,
): SubagentStepMetadata {
  const role = readStringField(input, [
    'Role',
    'role',
    'TaskName',
    'task_name',
    'taskName',
    'title',
    'Title',
    'name',
    'Name',
    'description',
    'Description',
  ]);
  const agentType = readStringField(input, [
    'TypeName',
    'type_name',
    'subagent_type',
    'subagentType',
    'agent_type',
    'agentType',
  ]);
  const prompt = readStringField(input, [
    'Prompt',
    'prompt',
    'brief',
    'Brief',
    'task',
    'Task',
    'spawn_purpose',
    'spawnPurpose',
    'purpose',
    'instructions',
    'instruction',
    'message',
  ]);
  const rawModel = readStringField(input, ['Model', 'model', 'model_id', 'modelId']);
  const model = normalizeSubagentModelId(rawModel);
  const inheritModel = isExplicitInheritModelValue(rawModel);
  const childId = linkedSubagentId?.trim() || extractChildIdFromOutput(output);
  const parsedOutput = safeParseJson(output);
  const outputTitle = readStringField(parsedOutput, ['title', 'Title']);
  const mountedRepos = Array.isArray(parsedOutput?.mounted_repos)
    ? (parsedOutput.mounted_repos as unknown[])
    : [];
  const hasOutputWorktree = mountedRepos.some(
    (entry) =>
      Boolean(entry && typeof entry === 'object' && (entry as JsonRecord).is_worktree === true),
  );
  const isolatedWorktree =
    input?.isolated_worktree === true || input?.isolatedWorktree === true || hasOutputWorktree;

  const resolvedRole = role || outputTitle;
  const effectiveRole = resolvedRole && resolvedRole.length <= 64 ? resolvedRole : '';
  const effectivePrompt = prompt || (resolvedRole && resolvedRole.length > 64 ? resolvedRole : '');

  return {
    ...(effectiveRole ? { role: effectiveRole } : {}),
    ...(agentType ? { agentType } : {}),
    ...(effectivePrompt ? { prompt: effectivePrompt } : {}),
    ...(model ? { model } : {}),
    ...(inheritModel ? { inheritModel: true } : {}),
    ...(childId ? { childId } : {}),
    ...(isolatedWorktree ? { isolatedWorktree: true } : {}),
  };
}

function isQuestionToolName(normalizedToolName: string): boolean {
  if (!normalizedToolName) return false;
  if (
    normalizedToolName.includes('askuserquestion') ||
    normalizedToolName.includes('ask_user_question')
  ) {
    return true;
  }
  const tail = extractToolBaseName(normalizedToolName);
  return (
    tail === 'ask_question' ||
    tail === 'askuserquestion' ||
    tail === 'ask_user_question' ||
    tail === 'ask-user-question' ||
    tail === 'request_user_input' ||
    tail === 'requestuserinput'
  );
}

function extractQuestionTarget(input: Record<string, unknown> | null): string {
  if (!input) return '';
  const questions = Array.isArray(input.questions) ? input.questions : null;
  if (questions && questions.length > 0) {
    const first = questions[0];
    const firstRecord =
      first && typeof first === 'object' && !Array.isArray(first)
        ? (first as Record<string, unknown>)
        : null;
    const header = firstRecord && typeof firstRecord.header === 'string' ? firstRecord.header.trim() : '';
    const prompt = firstRecord && typeof firstRecord.question === 'string' ? firstRecord.question.trim() : '';
    const summary = header || prompt;
    if (questions.length > 1) {
      return summary
        ? tChat('activity.targets.questionMultiWithSummary', { count: questions.length, summary })
        : tChat('activity.targets.questionMulti', { count: questions.length });
    }
    return summary || tChat('activity.targets.questionSingleDefault');
  }
  if (typeof input.question === 'string' && input.question.trim()) {
    return input.question.trim();
  }
  return '';
}

/**
 * 判断工具调用是否属于多引擎任务与步骤进度追踪工具（`design/0075`）。
 *
 * @remarks
 * 在剥离 `mcp__<server>__`、`.`、`:`、`/` 命名空间以及 ACP 前导执行动词（如 `Run update_steps`）后，
 * 按小写精确匹配计划与任务步骤工具白名单，避免误伤 `plan_mode`、`EnterPlanMode` 或子代理 `Task` 等工具。
 *
 * @param toolName - 原始工具名称
 * @returns 命中任务/步骤进度追踪工具返回 `true`，否则返回 `false`
 */
export function isPlanTrackingToolCall(toolName: string): boolean {
  return extractToolCandidateBases(toolName).some((base) => PLAN_TRACKING_TOOL_NAMES.has(base));
}

function resolvePlanStepStatusLabel(rawStatus: string): string {
  const normalized = rawStatus.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!normalized) return '';
  switch (normalized) {
    case 'pending':
    case 'todo':
    case 'open':
    case 'not_started':
    case 'notstarted':
      return tChat('plan.pending');
    case 'in_progress':
    case 'inprogress':
    case 'running':
    case 'active':
    case 'working':
    case 'doing':
      return tChat('plan.inProgress');
    case 'completed':
    case 'done':
    case 'finished':
    case 'success':
      return tChat('plan.completed');
    case 'skipped':
    case 'skip':
    case 'cancelled':
    case 'canceled':
    case 'deleted':
    case 'removed':
      return tChat('plan.skipped');
    case 'failed':
    case 'error':
    case 'errored':
      return tChat('plan.failed');
    default:
      return '';
  }
}

function extractPlanListFromInput(input: JsonRecord | null): unknown[] | null {
  if (!input) return null;
  for (const key of ['steps', 'entries', 'plan', 'todos', 'items', 'tasks']) {
    const value = input[key];
    if (Array.isArray(value)) {
      return value;
    }
  }
  return null;
}

function formatPlanListCountTarget(list: readonly unknown[]): string {
  if (list.length === 0) {
    return tChat('activity.targets.planClear');
  }
  let done = 0;
  let skipped = 0;
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as JsonRecord;
    const rawStatus = readStringField(record, ['status', 'state']).toLowerCase();
    if (
      rawStatus === 'done' ||
      rawStatus === 'completed' ||
      rawStatus === 'finished' ||
      rawStatus === 'success' ||
      (!rawStatus && (record.done === true || record.completed === true))
    ) {
      done += 1;
    } else if (
      rawStatus === 'skipped' ||
      rawStatus === 'skip' ||
      rawStatus === 'cancelled' ||
      rawStatus === 'canceled'
    ) {
      skipped += 1;
    }
  }
  const effectiveTotal = list.length - skipped;
  return tChat('activity.targets.planUpdateWithCount', {
    done,
    total: effectiveTotal > 0 ? effectiveTotal : list.length,
  });
}

function extractPlanTarget(toolName: string, input: JsonRecord | null): string {
  const bases = extractToolCandidateBases(toolName);

  if (bases.some((base) => PLAN_CREATE_TOOL_NAMES.has(base))) {
    const subject = compactSingleLine(
      readStringField(input, ['subject', 'Subject', 'title', 'Title', 'content', 'Content']),
      64,
    );
    return subject
      ? tChat('activity.targets.planCreate', { subject })
      : tChat('activity.targets.planCreateFallback');
  }

  if (bases.some((base) => PLAN_UPDATE_STEP_TOOL_NAMES.has(base))) {
    const subject = compactSingleLine(
      readStringField(input, ['subject', 'Subject', 'title', 'Title', 'activeForm', 'active_form']),
      56,
    );
    const statusLabel = resolvePlanStepStatusLabel(
      readStringField(input, ['status', 'Status', 'state', 'State']),
    );
    if (subject) {
      return tChat('activity.targets.planUpdateStepWithSubject', {
        subject: statusLabel ? `${subject} · ${statusLabel}` : subject,
      });
    }
    if (statusLabel) {
      return tChat('activity.targets.planUpdateStep', { status: statusLabel });
    }
    return tChat('activity.targets.planUpdate');
  }

  if (bases.some((base) => PLAN_LIST_TOOL_NAMES.has(base))) {
    return tChat('activity.targets.planList');
  }

  const list = extractPlanListFromInput(input);
  if (list) {
    return formatPlanListCountTarget(list);
  }

  // 兼容 Pi `todo` 等以 action 字段区分操作的扩展工具
  const action = readStringField(input, ['action', 'Action']).toLowerCase();
  if (action === 'clear' || action === 'reset') {
    return tChat('activity.targets.planClear');
  }
  if (action === 'list' || action === 'get' || action === 'show') {
    return tChat('activity.targets.planList');
  }
  if (action === 'add' || action === 'create') {
    const subject = compactSingleLine(
      readStringField(input, ['subject', 'title', 'text', 'content']),
      64,
    );
    return subject
      ? tChat('activity.targets.planCreate', { subject })
      : tChat('activity.targets.planCreateFallback');
  }
  if (action === 'toggle' || action === 'complete' || action === 'update') {
    const statusLabel = resolvePlanStepStatusLabel(
      readStringField(input, ['status', 'state']) || (action === 'complete' ? 'completed' : ''),
    );
    if (statusLabel) {
      return tChat('activity.targets.planUpdateStep', { status: statusLabel });
    }
  }

  return tChat('activity.targets.planUpdate');
}

function classifyBaseVerb(normalizedToolName: string): ActivityVerbKind {
  if (isQuestionToolName(normalizedToolName)) {
    return 'question';
  }
  if (isPlanTrackingToolCall(normalizedToolName)) {
    return 'plan';
  }
  if (
    normalizedToolName.includes('think') ||
    normalizedToolName.includes('reason')
  ) {
    return 'thinking';
  }
  if (
    normalizedToolName === 'read' ||
    normalizedToolName === 'read_file' ||
    normalizedToolName === 'view_file' ||
    normalizedToolName === 'view' ||
    normalizedToolName === 'cat' ||
    normalizedToolName.includes('read_file') ||
    normalizedToolName.includes('view_file') ||
    normalizedToolName.includes('get_file')
  ) {
    return 'read';
  }
  if (
    normalizedToolName.includes('grep') ||
    normalizedToolName.includes('glob') ||
    normalizedToolName.includes('search') ||
    normalizedToolName.includes('find') ||
    normalizedToolName === 'rg' ||
    normalizedToolName === 'list_dir' ||
    normalizedToolName === 'ls'
  ) {
    return 'search';
  }
  if (
    normalizedToolName === 'edit' ||
    normalizedToolName === 'write' ||
    normalizedToolName === 'patch' ||
    normalizedToolName.includes('edit') ||
    normalizedToolName.includes('write') ||
    normalizedToolName.includes('patch') ||
    normalizedToolName.includes('replace') ||
    normalizedToolName.includes('create_file')
  ) {
    return 'edit';
  }
  if (
    normalizedToolName === 'bash' ||
    normalizedToolName === 'sh' ||
    normalizedToolName === 'zsh' ||
    normalizedToolName === 'shell' ||
    normalizedToolName === 'exec' ||
    normalizedToolName === 'terminal' ||
    normalizedToolName.includes('command') ||
    normalizedToolName.includes('run_')
  ) {
    return 'exec';
  }
  return 'tool';
}

const FILE_PATH_FIELD_KEYS = [
  'file_path',
  'filePath',
  'FilePath',
  'filepath',
  'path',
  'Path',
  'TargetFile',
  'target_file',
  'targetFile',
  'AbsolutePath',
  'absolute_path',
  'absolutePath',
  'target_path',
  'targetPath',
  'TargetPath',
  'filename',
  'fileName',
  'file',
  'File',
  'uri',
  'URI',
] as const;

function normalizeExtractedFilePath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^file:\/\//i.test(trimmed)) {
    const withoutScheme = trimmed.replace(/^file:\/\//i, '');
    try {
      return decodeURIComponent(withoutScheme);
    } catch {
      return withoutScheme;
    }
  }
  return trimmed;
}

function extractFilePathFromPatchText(rawText: string): string {
  if (!rawText) return '';
  const applyPatchMatch = /^\*\*\*\s+(?:Update|Add|Delete)\s+File:\s+(.+?)\s*$/m.exec(rawText);
  if (applyPatchMatch?.[1]) {
    return normalizeExtractedFilePath(applyPatchMatch[1]);
  }
  const diffGitMatch = /^diff --git\s+a\/(.+?)\s+b\/(.+?)\s*$/m.exec(rawText);
  if (diffGitMatch?.[2]) {
    return normalizeExtractedFilePath(diffGitMatch[2]);
  }
  const plusMatch = /^\+\+\+\s+(?:b\/)?(.+?)(?:\t.*)?$/m.exec(rawText);
  if (plusMatch?.[1] && plusMatch[1] !== '/dev/null') {
    return normalizeExtractedFilePath(plusMatch[1]);
  }
  return '';
}

function extractFilePathFromRecord(obj: JsonRecord | null, allowNested: boolean): string {
  if (!obj) return '';
  const direct = readStringField(obj, FILE_PATH_FIELD_KEYS);
  if (direct) return normalizeExtractedFilePath(direct);

  const locations = Array.isArray(obj.locations)
    ? obj.locations
    : Array.isArray(obj.Locations)
      ? obj.Locations
      : null;
  if (locations) {
    for (const entry of locations) {
      if (typeof entry === 'string' && entry.trim()) {
        return normalizeExtractedFilePath(entry);
      }
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const locPath = readStringField(entry as JsonRecord, FILE_PATH_FIELD_KEYS);
        if (locPath) return normalizeExtractedFilePath(locPath);
      }
    }
  }

  const inlinePatch = readStringField(obj, ['patch', 'patchText', 'patch_text', 'diff', 'unified_diff', 'unifiedDiff', 'input']);
  if (inlinePatch) {
    const fromPatch = extractFilePathFromPatchText(inlinePatch);
    if (fromPatch) return fromPatch;
  }

  if (allowNested) {
    for (const wrapperKey of ['arguments', 'params', 'input', 'args']) {
      const nestedRaw = obj[wrapperKey];
      const nestedRecord =
        typeof nestedRaw === 'string'
          ? safeParseJson(nestedRaw)
          : nestedRaw && typeof nestedRaw === 'object' && !Array.isArray(nestedRaw)
            ? (nestedRaw as JsonRecord)
            : null;
      if (nestedRecord) {
        const nestedPath = extractFilePathFromRecord(nestedRecord, false);
        if (nestedPath) return nestedPath;
      }
    }
  }

  return '';
}

// 流式参数尚未闭合时只读开头已经完整的路径字段或补丁文件头，不把正文里的示例路径当成目标。
function extractStreamingEditPath(raw: string): string {
  const prefix = raw.slice(0, 8192);
  const first = /^\s*\{\s*"\w+"\s*:\s*"(?:[^"\\]|\\.)*"/.exec(prefix);
  if (first) return extractFilePathFromRecord(safeParseJson(`${first[0]}}`), false);
  const patch = /^\s*\{\s*"(?:patch|patchText|patch_text|input)"\s*:\s*"(\*\*\* Begin Patch\\n\*\*\* (?:Update|Add|Delete) File: [^"\\]+)\\n/.exec(prefix);
  return patch ? extractFilePathFromPatchText(patch[1].replace('\\n', '\n')) : '';
}

function extractFilePathFromToolTitle(toolName: string): string {
  const trimmed = (toolName || '').trim();
  if (!trimmed) return '';
  const match = /^(?:read|view|open|edit|write|update|patch|create|modify)\s+(.+)$/i.exec(trimmed);
  if (!match?.[1]) return '';
  const candidate = match[1].trim().replace(/^['"`]|['"`]$/g, '');
  if (!candidate || /\s/.test(candidate)) return '';
  if (candidate.includes('/') || candidate.includes('\\') || /\.[a-z0-9]{1,12}$/i.test(candidate)) {
    return normalizeExtractedFilePath(candidate);
  }
  return '';
}

function extractActivityFilePath(
  toolName: string,
  input: JsonRecord | null,
  output: string,
  verb: ActivityVerbKind,
): string {
  const fromInput = extractFilePathFromRecord(input, true);
  if (fromInput) return fromInput;
  if (verb === 'edit' && output) {
    const fromOutputPatch = extractFilePathFromPatchText(output);
    if (fromOutputPatch) return fromOutputPatch;
  }
  if (verb === 'read' || verb === 'edit') {
    const fromTitle = extractFilePathFromToolTitle(toolName);
    if (fromTitle) return fromTitle;
  }
  return '';
}

// ==============================
// 公开活动步骤分类主入口
// ==============================

/** {@link classifyActivityStep} 的可选上下文与状态参数。 */
export interface ClassifyActivityOptions {
  /** 同一调用上一帧的目标，参数增量未携带路径时沿用。 */
  readonly previousFilePath?: string;
  /** 父工具调用通过 L1 SessionReference 或 L2 `_meta` 关联的外部子代理 ID（可选）。 */
  readonly linkedSubagentId?: string;
  /** 后端识别来源层级（`'acp_native' | 'meta_transcript' | 'heuristic'`，可选）。 */
  readonly recognitionTier?: string;
  /** 本次工具调用是否以错误终态结束（用于避免对失败中断的多段推送伪造成功条目）。 */
  readonly isError?: boolean;
}

/**
 * 将单次工具调用的实时输入输出归类为统一的 `design/0006` 活动时间线元数据。
 *
 * @remarks
 * - 优先识别 `git_commit`、`git_push` 与 `git_switch_repo` 三类 Git 专项事件并填充结构化元数据；
 * - 命中常规编辑类动词（`'edit'`）时同步调用 {@link parseDiffStats} 计算增量行统计；
 * - 全流程均为无副作用纯函数，可同时用于流式增量归约与历史快照水合。
 *
 * @param toolName - 原始工具名称（如 `'read_file'`、`'edit_file'`、`'bash'`）
 * @param inputJson - 工具入参 JSON 字符串
 * @param output - 工具累计输出文本
 * @defaultValue `output` 默认为空串 `''`
 * @param prevRepoContext - 可选的上一阶段仓库上下文，用于补全 Git 事件中的仓库与分支信息
 * @param options - 可选分类上下文（前帧路径、关联子代理 ID、识别层级与错误终态标记）
 * @returns 归一化后的 {@link ActivityStepMeta} 元数据对象
 *
 * @example
 * ```ts
 * const meta = classifyActivityStep(
 *   'read_file',
 *   JSON.stringify({ file_path: 'src/renderer/main.tsx' }),
 * );
 * // => { verb: 'read', verbLabel: { active: '读取中', done: '已读取' }, target: 'src/renderer/main.tsx', filePath: 'src/renderer/main.tsx' }
 * ```
 */
export function classifyActivityStep(
  toolName: string,
  inputJson: string,
  output = '',
  prevRepoContext?: RepoContext | null,
  options?: ClassifyActivityOptions,
): ActivityStepMeta {
  const normalizedName = (toolName || '').trim().toLowerCase();
  const input = safeParseJson(inputJson);
  const command = readStringField(input, ['command', 'cmd', 'CommandLine', 'script']);
  const query = readStringField(input, ['pattern', 'query', 'Query', 'search', 'glob']);

  const workingDirectory = readStringField(input, [
    'cwd', 'workdir', 'workingDirectory', 'working_directory', 'workspaceRoot', 'repo', 'repository',
  ]);
  const location = workingDirectory ? { workingDirectory } : {};
  const gitEvent = detectGitEvent(normalizedName, input, command, output, prevRepoContext, {
    isError: options?.isError,
  });
  if (gitEvent) {
    if (gitEvent.kind === 'git_commit') {
      const { commit } = gitEvent;
      const batchEntries = commit.entries ?? [];
      const batchCount = batchEntries.length;
      const distinctCommitRepos =
        batchCount > 1
          ? new Set(batchEntries.map((entry) => entry.repo).filter(Boolean))
          : null;
      const target =
        batchCount > 1
          ? distinctCommitRepos && distinctCommitRepos.size > 1
            ? distinctCommitRepos.size === batchCount
              ? tChat('activity.targets.multiProjectCommit', { count: batchCount })
              : tChat('activity.targets.multiProjectMultiCommit', {
                  repoCount: distinctCommitRepos.size,
                  count: batchCount,
                })
            : tChat('activity.targets.multiCommit', { count: batchCount })
          : commit.shortHash
            ? `${commit.summary} (${commit.shortHash})`
            : commit.summary;
      const batchAdded =
        batchCount > 1
          ? batchEntries.reduce((acc, entry) => acc + (entry.insertions ?? 0), 0)
          : undefined;
      const batchRemoved =
        batchCount > 1
          ? batchEntries.reduce((acc, entry) => acc + (entry.deletions ?? 0), 0)
          : undefined;
      const hasBatchDiff =
        batchCount > 1 &&
        batchEntries.some(
          (entry) => entry.insertions !== undefined || entry.deletions !== undefined,
        );
      const diffStats = hasBatchDiff
        ? { added: batchAdded ?? 0, removed: batchRemoved ?? 0 }
        : commit.insertions !== undefined || commit.deletions !== undefined
          ? { added: commit.insertions ?? 0, removed: commit.deletions ?? 0 }
          : undefined;
      return {
        verb: 'git_commit',
        ...location,
        verbLabel: ACTIVITY_VERB_LABELS.git_commit,
        target,
        ...(diffStats ? { diffStats } : {}),
        git: gitEvent,
      };
    }

    if (gitEvent.kind === 'git_push') {
      const { push } = gitEvent;
      const entries = push.entries ?? [];
      let target: string;
      if (entries.length > 1) {
        const distinctRepos = new Set(entries.map((e) => e.repo).filter(Boolean));
        const allTags = entries.every((e) => e.refKind === 'tag');
        target = allTags
          ? distinctRepos.size > 1
            ? tChat('activity.targets.pushTagsMultiRepo', {
                count: entries.length,
                repoCount: distinctRepos.size,
              })
            : tChat('activity.targets.pushTags', { count: entries.length })
          : distinctRepos.size > 1
            ? tChat('activity.targets.pushMultiRepoUpdates', {
                repoCount: distinctRepos.size,
                count: entries.length,
              })
            : tChat('activity.targets.pushRefsToRemote', {
                count: entries.length,
                remote: push.remote,
              });
      } else if (push.refKind === 'tag') {
        target = tChat('activity.targets.pushTagToRemote', {
          branch: push.branch,
          remote: push.remote,
        });
      } else if (push.refKind === 'new_branch') {
        target = tChat('activity.targets.pushNewBranch', {
          remote: push.remote,
          branch: push.branch,
        });
      } else if (push.refKind === 'deleted') {
        target = tChat('activity.targets.pushDeleteRef', {
          remote: push.remote,
          branch: push.branch,
        });
      } else if (push.refKind === 'up_to_date') {
        target = tChat('activity.targets.pushUpToDate', {
          remote: push.remote,
          branch: push.branch,
        });
      } else {
        target = tChat('activity.targets.pushCommitsToRemote', {
          count: push.commitCount,
          remote: push.remote,
          branch: push.branch,
        });
      }
      return {
        verb: 'git_push',
        ...location,
        verbLabel: ACTIVITY_VERB_LABELS.git_push,
        target,
        git: gitEvent,
      };
    }

    const { switchRepo } = gitEvent;
    const repoPart =
      switchRepo.fromRepo && switchRepo.fromRepo !== switchRepo.toRepo
        ? `${switchRepo.fromRepo} → ${switchRepo.toRepo}`
        : switchRepo.toRepo;
    const branchPart = switchRepo.toBranch ? ` (${switchRepo.toBranch})` : '';
    return {
      verb: 'git_switch_repo',
      verbLabel: ACTIVITY_VERB_LABELS.git_switch_repo,
      target: `${repoPart}${branchPart}`,
      git: gitEvent,
    };
  }

  if (isSubSessionCreationToolCall(toolName)) {
    const subsession = extractSubagentMetadata(input, output, options?.linkedSubagentId);
    const titlePart = subsession.role || '';
    const promptSummary = subsession.prompt ? compactSingleLine(subsession.prompt, 72) : '';
    const target =
      titlePart && promptSummary && !promptSummary.startsWith(titlePart)
        ? `${titlePart} · ${promptSummary}`
        : titlePart || promptSummary || tChat('activity.targets.subsessionFallback');
    return {
      verb: 'subsession',
      verbLabel: ACTIVITY_VERB_LABELS.subsession,
      target,
      subagent: subsession,
    };
  }

  if (isSubagentToolCall(toolName, input, options)) {
    const subagent = extractSubagentMetadata(input, output, options?.linkedSubagentId);
    const titlePart = subagent.role || subagent.agentType || '';
    const promptSummary = subagent.prompt ? compactSingleLine(subagent.prompt, 72) : '';
    const target =
      titlePart && promptSummary && !promptSummary.startsWith(titlePart)
        ? `${titlePart} · ${promptSummary}`
        : titlePart || promptSummary || tChat('activity.targets.subagentFallback');
    return {
      verb: 'subagent',
      verbLabel: ACTIVITY_VERB_LABELS.subagent,
      target,
      subagent,
    };
  }

  const pluginStep = classifyPluginToolStep(toolName, input);
  if (pluginStep) {
    return pluginStep;
  }

  const verb = classifyBaseVerb(normalizedName);
  const filePath =
    verb === 'plan'
      ? ''
      : extractActivityFilePath(toolName, input, output, verb) ||
        (verb === 'edit' && !input ? extractStreamingEditPath(inputJson) : '') ||
        (verb === 'search' ? readStringField(input, ['directory', 'dir', 'root']) : '') ||
        (verb === 'read' || verb === 'edit' ? options?.previousFilePath || '' : '');
  const diffStats = verb === 'edit' ? parseDiffStats(inputJson, output) : undefined;

  let target = '';
  if (verb === 'question') {
    target = extractQuestionTarget(input) || tChat('activity.targets.questionFallback');
  } else if (verb === 'plan') {
    target = extractPlanTarget(toolName, input);
  } else if (verb === 'read' || verb === 'edit') {
    // 前缀动词已明确表达「读取/编辑」动作，禁止回退展示原始工具名（如 `read_file`）。
    target = filePath;
  } else if (verb === 'search') {
    target = query || filePath || toolName;
  } else if (verb === 'exec') {
    target = command || toolName;
  } else {
    const baseName = extractToolBaseName(normalizedName);
    if (baseName === 'message_subsession') {
      const msg = compactSingleLine(readStringField(input, ['message', 'prompt', 'text']), 64);
      target = msg
        ? tChat('activity.targets.subsessionSendWithMsg', { message: msg })
        : tChat('activity.targets.subsessionSend');
    } else if (baseName === 'cancel_subsession') {
      target = tChat('activity.targets.subsessionCancel');
    } else if (baseName === 'list_subsessions') {
      target = tChat('activity.targets.subsessionList');
    } else if (
      baseName === 'call_mcp_tool' ||
      baseName === 'use_mcp_tool' ||
      baseName === 'mcp_call'
    ) {
      const mcpTool = readStringField(input, ['ToolName', 'tool_name', 'toolName', 'name']);
      const mcpServer = readStringField(input, ['ServerName', 'server_name', 'serverName', 'server']);
      if (mcpTool) {
        const cleanTool = mcpTool.replace(
          /^(?:mcp__[^_]+(?:-[^_]+)*__|mcp_verdor-core(?:-[a-z0-9-]+)?_(?:[0-9a-f]{6,}_)?)/i,
          '',
        );
        target = mcpServer && mcpServer !== 'verdor-core' ? `${mcpServer} / ${cleanTool}` : cleanTool;
      } else {
        target = filePath || query || command || toolName;
      }
    } else {
      target = filePath || query || command || stripVerdorCoreTransportPrefix(toolName);
    }
  }

  return {
    verb,
    verbLabel: ACTIVITY_VERB_LABELS[verb],
    target,
    ...(verb === 'exec' || verb === 'search' || verb === 'tool' ? location : {}),
    ...(filePath ? { filePath } : {}),
    ...(diffStats ? { diffStats } : {}),
  };
}
