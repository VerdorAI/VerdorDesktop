/**
 * `[Renderer]` 会话实时总览快照派生选择器与纯计算辅助。
 *
 * @remarks
 * 对应设计见 `design/0011`、`design/0019`、`design/0022`、`design/0038` 与 `incidents/0011`。
 */

import {
  normalizeProtoUint64,
  type ArtifactSummaryDto,
} from '@shared/types/artifact';
import {
  inferTaskCategory,
  inferTaskLogFormat,
  isTaskStatusActive,
  isTaskStatusTerminal,
  resolveTaskCapabilities,
  type BackgroundTaskSummary__Output,
  type GetGitStatusResponse__Output,
  type SessionSummary__Output,
  type TaskCapabilities__Output,
  type TaskCategory__Output,
  type TaskLogFormat__Output,
} from '@shared/types/index';
import type { PluginBoardStatusItemDto } from '@shared/types/plugin';
import {
  isAsyncSubagentSpawnTool,
  isSubSessionCreationToolCall,
  isSubagentToolCall,
} from '@/entities/timeline/classifier';
import {
  canSubagentInheritParentModel,
  extractSessionActiveModelId,
  normalizeSubagentModelId,
  selectAuthoritativeSubagentModel,
} from '@/entities/timeline/subagentModel';
import type {
  ExternalSubagentActivityStep,
  SessionViewState,
  ToolCallTimelineItem,
} from '@/entities/timeline/types';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { extractProjectName } from '@/lib/format';

/** `[Renderer]` 实况看板「交付物」分组单条展示项（`design/0011`、`design/0071`）。 */
export interface LiveDeliverableItem {
  readonly id: string;
  /** 正式产物唯一标识（`design/0071`）；存在时在看板点击直达右侧「产物」工作台详情。 */
  readonly artifactId?: string;
  /** 正式产物类型名（如 `'document'` / `'web'` / 插件扩展类型）。 */
  readonly typeName?: string;
  /** 正式产物当前最新版本号。 */
  readonly version?: number;
  /** 正式产物已读版本号（用于判定未读新版本标记）。 */
  readonly seenVersion?: number;
  readonly kind: 'html_prototype' | 'markdown_doc' | 'image' | 'bundle';
  readonly title: string;
  readonly relativePath: string;
  readonly sizeLabel: string;
  readonly createdAtLabel: string;
}

/** 实况看板「终端」分组单条记录的归一化状态（对齐 `design/0081`）。 */
export type LiveTerminalOutcome =
  | 'running'
  | 'scheduled'
  | 'done'
  | 'cancelled'
  | 'failed'
  | 'unknown';

/** `[Renderer]` 实况看板「终端」分组单条记录视图模型（覆盖用户终端、智能体终端、异步命令与定时调度，`design/0011`、`design/0081`）。 */
export interface LiveTerminalItem {
  readonly taskId: string;
  readonly scope: 'agent' | 'user';
  readonly title: string;
  readonly command: string;
  readonly uptimeLabel: string;
  readonly createdUnixMs?: number;
  readonly running: boolean;
  readonly projectName?: string;
  readonly outcome?: LiveTerminalOutcome;
  readonly exitCode?: number;
  readonly previewPort?: string;
  readonly previewUrl?: string;
  /** 后台任务规范分类（`USER_PTY` / `AGENT_PTY` / `ACP_HOSTED_TERMINAL` / `EXTERNAL_ASYNC_COMMAND` / `SCHEDULE_OR_TIMER`）。 */
  readonly category?: TaskCategory__Output;
  /** 后台任务日志展现格式（字节流或结构化时间线）。 */
  readonly logFormat?: TaskLogFormat__Output;
  /** 经会话可写门控后的有效交互能力矩阵。 */
  readonly capabilities?: TaskCapabilities__Output;
  /** 是否为强只读记录（不可写输入且不可调整视口尺寸）。 */
  readonly readOnly?: boolean;
  /** 当前是否允许直接点击停止按钮终止（`capabilities.canStopDirectly && active`）。 */
  readonly canStopDirectly?: boolean;
  /** 是否处于活动态（`RUNNING` 或 `SCHEDULED`）。 */
  readonly active?: boolean;
  /** 面向用户的自然来源显示名（`USER_PTY` 为空串；严禁裸露协议缩写）。 */
  readonly sourceLabel?: string;
  /** 定时与调度任务的可读规则摘要（来自 `scheduleMeta.expression`）。 */
  readonly scheduleSummary?: string;
  /** 可选状态原因码（如 `daemon_restarted` / `harness_closed` / `paused`）。 */
  readonly statusReason?: string;
  /** 是否具备有效退出码语义（未知态与无退出码定时计划为 `false`）。 */
  readonly hasExitCode?: boolean;
  /** 是否为后台监听类外部异步任务（`kind === 'monitor'`）。 */
  readonly isMonitor?: boolean;
}

/** `[Renderer]` 实况看板「智能体」分组单条子会话或外部子代理展示项（`design/0011`、`design/0038`、`design/0044`）。 */
export interface LiveSubAgentItem {
  readonly id: string;
  readonly sessionId?: string;
  readonly session?: SessionSummary__Output;
  readonly subagentId?: string;
  readonly kind?: 'subsession' | 'external_subagent' | 'tool_delegate';
  readonly role: string;
  readonly agentType?: string;
  readonly status: 'running' | 'approval' | 'done' | 'cancelled' | 'failed' | 'unknown';
  readonly hint: string;
  readonly spawnPurpose?: string;
  readonly isSubSession?: boolean;
  readonly harnessKind?: SessionSummary__Output['harnessKind'];
  readonly providerId?: string;
  readonly modelId?: string;
  readonly modelProvider?: string;
  readonly modelInherited?: boolean;
  readonly controlMode?: SessionSummary__Output['controlMode'];
  readonly canCancel?: boolean;
  readonly activityCount?: number;
  readonly latestActivity?: string;
  readonly activities?: readonly ExternalSubagentActivityStep[];
  readonly latestText?: string;
  readonly createdUnixMs?: number;
  readonly elapsedLabel: string;
}

/** `[Renderer]` 实况看板展示的单条活跃后台监听/守望者摘要项。 */
export interface WatchMonitorSummary {
  readonly id: string;
  readonly label: string;
  readonly active: boolean;
}

/** `[Renderer]` 实况看板「状态」分组单条插件登记状态项（`design/0011`、`design/0078`、`design/0084`）。 */
export interface LiveBoardStatusItem extends PluginBoardStatusItemDto {
  readonly pluginLabel?: string;
  readonly actionUrl?: string;
}

/** `[Renderer]` 实况看板顶层聚合快照模型（项目/Git、智能体与监听、终端、交付物与插件状态）。 */
export interface LiveOverviewSnapshot {
  readonly project: {
    readonly name: string;
    readonly nodeLabel: string;
    readonly workspaceRoleLabel: string;
    readonly effectiveCwd: string;
    readonly branch: string;
    readonly harnessLabel: string;
    readonly modelLabel: string;
    readonly instructionFiles: readonly string[];
    readonly contextPercent: number | null;
    readonly tokensLabel: string;
    readonly costLabel: string;
    readonly pendingApprovalCount: number;
  };
  readonly git: {
    readonly isGitRepo: boolean;
    readonly branch: string;
    readonly workspaceRoleLabel: string;
    readonly dirtyCount: number;
    readonly ahead: number;
    readonly behind: number;
    readonly summary: string;
  };
  readonly agentsAndWatchers: {
    readonly totalCount: number;
    readonly hasLiveOrApproval: boolean;
    readonly subAgents: readonly LiveSubAgentItem[];
    readonly watchers: readonly WatchMonitorSummary[];
  };
  readonly terminals: readonly LiveTerminalItem[];
  readonly deliverables: readonly LiveDeliverableItem[];
  readonly pluginStatuses: readonly LiveBoardStatusItem[];
}

type LinkedSession = SessionSummary__Output & { readonly parentSessionId?: string };

/** `[Renderer]` 派生 {@link LiveOverviewSnapshot} 所需的只读输入上下文聚合。 */
export interface LiveOverviewInput {
  readonly view: SessionViewState;
  readonly workspaceRoot?: string;
  /** Daemon 规范化后的用户终端工作区路径。 */
  readonly taskWorkspaceRoot?: string;
  readonly nodeLabel?: string;
  readonly gitStatus?: GetGitStatusResponse__Output | null;
  readonly sessions?: readonly LinkedSession[];
  /** 当前活跃父会话派生的真实 `SubSession` 列表（优先于平铺 `sessions` 推导）。 */
  readonly subSessions?: readonly SessionSummary__Output[];
  readonly tasks?: readonly BackgroundTaskSummary__Output[];
  /** 当前会话独立分桶的后台任务、外部异步命令与定时/自动化投影列表（按 `taskId` 与 `tasks` 去重合并）。 */
  readonly sessionTasks?: readonly BackgroundTaskSummary__Output[];
  /** 当前会话 ID（当 `view.session` 尚未水合时的回退标识）。 */
  readonly sessionId?: string;
  /** 当前会话是否允许向助手投递停止/取消引导指令（非归档 && 非 `AI_MANAGED` && 非 `reconcile_required`）。 */
  readonly sessionWritable?: boolean;
  /** 当前会话关联助手的可读展示名（供 `sourceEngine === 'acp'` 时自然署名）。 */
  readonly sessionProviderLabel?: string;
  readonly pendingApprovalBySession?: Readonly<Record<string, number>>;
  readonly boardStatusItems?: readonly LiveBoardStatusItem[];
  /** 当前会话关联的正式产物摘要列表（来自 `useArtifactStore` 后端权威台账）。 */
  readonly sessionArtifacts?: readonly ArtifactSummaryDto[];
  /** 当前会话的后端正式产物台账是否已完成水合（用于过滤已被永久擦除的历史工具产物）。 */
  readonly sessionArtifactsHydrated?: boolean;
  /** 当前已知已软删除或已永久擦除的正式产物 ID 集合（防止时间线历史创建记录复活已删产物）。 */
  readonly deletedArtifactIds?: ReadonlySet<string>;
  readonly detectedLocalUrls?: Readonly<Record<string, string>>;
  readonly watchers?: readonly WatchMonitorSummary[];
  readonly contextPercent?: number;
  readonly now: number;
}

const artifactExtensions = [
  ['html_prototype', /\.html?$/i],
  ['markdown_doc', /\.mdx?$/i],
  ['image', /\.(?:png|jpe?g|webp|svg|gif|avif)$/i],
  ['bundle', /\.(?:pdf|zip|tgz|tar(?:\.(?:gz|xz|bz2))?|dmg|exe|msi|deb|rpm|appimage|7z|docx|pptx|xlsx)$/i],
] as const;

function artifactKind(path: string): LiveDeliverableItem['kind'] | undefined {
  return artifactExtensions.find(([, pattern]) => pattern.test(path.trim()))?.[0];
}

/** 判断路径后缀是否属于看板支持的交付产物格式。 */
export function isDeliverableArtifactPath(path: string): boolean {
  return artifactKind(path) !== undefined;
}

/** 从显式端口设置、本地 URL 或有明确默认端口的开发命令推导预览端口。 */
export function extractPreviewPortFromCommand(command: string): string | undefined {
  const explicit = command.match(/(?:^|\s)(?:--port(?:=|\s+)|-p\s+|PORT=)["']?(\d{1,5})(?=["'\s;&|]|$)/i)
    ?? command.match(/(?:https?:\/\/|\b)(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{1,5})(?!\d)/i)
    ?? command.match(/(?:^|\s):([1-9]\d{1,4})(?=\s|$)/);
  const normalizePort = (value: string) => {
    const port = Number(value);
    return port >= 1 && port <= 65535 ? String(port) : undefined;
  };
  if (explicit) return normalizePort(explicit[1]);
  if (/\bvite\s+preview\b/.test(command)) return '4173';
  if (/\bvite\b(?:\s+(?:dev|serve))?(?:\s+--|\s*$)/.test(command)) return '5173';
  if (/\bnext\s+(?:dev|start)\b/.test(command)) return '3000';
  if (/\bpython(?:3)?\s+-m\s+http\.server\b/.test(command)) {
    return normalizePort(command.match(/http\.server\s+(\d+)(?=\s|$)/)?.[1] ?? '8000');
  }
  return undefined;
}

/** 将毫秒时长格式化为看板紧凑耗时标签（如 `42s`、`3m 12s`；非法或负值返回空串）。 */
export function durationLabel(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const seconds = Math.floor(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function toolArgs(inputJson: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(inputJson);
    if (value && typeof value === 'object') return value as Record<string, unknown>;
    return typeof value === 'string' ? { patch: value } : {};
  } catch {
    return {};
  }
}

const ARTIFACT_DELIVERABLE_TOOL_RE =
  /(?:^|__|[:./-])verdor_artifact_(create|update|import)$/i;

function mapArtifactTypeToDeliverableKind(typeName: string): LiveDeliverableItem['kind'] {
  const clean = typeName.trim().toLowerCase();
  if (clean === 'web') return 'html_prototype';
  if (clean === 'document') return 'markdown_doc';
  return 'bundle';
}

function parseArtifactJsonObject(raw: string | undefined): Record<string, unknown> | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.content)) {
      for (const block of obj.content) {
        if (
          block &&
          typeof block === 'object' &&
          (block as { type?: unknown }).type === 'text' &&
          typeof (block as { text?: unknown }).text === 'string'
        ) {
          const inner = parseArtifactJsonObject((block as { text: string }).text);
          if (inner) return inner;
        }
      }
    }
    return obj;
  } catch {
    return null;
  }
}

function readArtifactStringField(
  obj: Record<string, unknown> | null | undefined,
  keys: readonly string[],
): string {
  if (!obj) return '';
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return '';
}

function readArtifactNestedObject(
  obj: Record<string, unknown> | null | undefined,
  keys: readonly string[],
): Record<string, unknown> | null {
  if (!obj) return null;
  for (const key of keys) {
    const val = obj[key];
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      return val as Record<string, unknown>;
    }
  }
  return null;
}

function readArtifactUintField(
  obj: Record<string, unknown> | null | undefined,
  keys: readonly string[],
): number {
  if (!obj) return 0;
  for (const key of keys) {
    if (key in obj && obj[key] !== undefined && obj[key] !== null && obj[key] !== '') {
      const parsed = normalizeProtoUint64(obj[key], 0);
      if (parsed > 0) return parsed;
    }
  }
  return 0;
}

interface ExtractedToolArtifactDeliverable {
  readonly artifactId: string;
  readonly title: string;
  readonly typeName: string;
  readonly version: number;
  readonly relativePath: string;
  readonly linkedMountId?: string;
  readonly timestampUnixMs: number;
}

function isAbsoluteDeliverablePath(path: string): boolean {
  const trimmed = path.trim();
  return (
    trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('\\\\') ||
    /^[a-zA-Z]:[\\/]/.test(trimmed)
  );
}

/**
 * 仅从显式调用正式产物工具（优先强类型 `item.toolMeta.artifact`，仅 `toolMeta == null` 时回退历史字符串解析）
 * 提取交付产物摘要；普通文件编辑工具（`write_file` / `edit_file` / `apply_patch`）绝不登记为产物。
 */
function extractFormalArtifactFromToolCall(
  item: ToolCallTimelineItem,
): ExtractedToolArtifactDeliverable | null {
  if (item.toolMeta != null) {
    if (item.toolMeta.detail !== 'artifact' || !item.toolMeta.artifact) {
      return null;
    }
    const detail = item.toolMeta.artifact;
    if (
      item.isError ||
      detail.conflict ||
      detail.deleted ||
      item.toolMeta.phase === 'NATIVE_TOOL_PHASE_FAILED' ||
      item.toolMeta.phase === 'NATIVE_TOOL_PHASE_DENIED' ||
      item.toolMeta.phase === 'NATIVE_TOOL_PHASE_CANCELLED'
    ) {
      return null;
    }
    const isDeliverableAction =
      detail.action === 'ARTIFACT_TOOL_ACTION_CREATE' ||
      detail.action === 'ARTIFACT_TOOL_ACTION_UPDATE' ||
      detail.action === 'ARTIFACT_TOOL_ACTION_IMPORT' ||
      detail.action === 'ARTIFACT_TOOL_ACTION_RESTORE';
    if (!isDeliverableAction) {
      return null;
    }
    const artifactId = detail.artifactId.trim();
    if (!artifactId) {
      return null;
    }
    const normalizedRel = detail.linkedRelativePath
      .trim()
      .replaceAll('\\', '/')
      .replace(/^\.\//, '');
    const linkedMountId = detail.linkedMountId.trim();
    const version = normalizeProtoUint64(detail.version, 0);
    return {
      artifactId,
      title: detail.title.trim() || normalizedRel.split('/').pop() || '',
      typeName: detail.typeName.trim(),
      version,
      relativePath: isAbsoluteDeliverablePath(normalizedRel) ? '' : normalizedRel,
      ...(linkedMountId ? { linkedMountId } : {}),
      timestampUnixMs: item.timestampUnixMs,
    };
  }

  if (item.status !== 'completed' || item.isError) return null;
  const match = ARTIFACT_DELIVERABLE_TOOL_RE.exec((item.toolName || '').trim());
  if (!match) return null;

  const action = match[1]!.toLowerCase();
  const outObj = parseArtifactJsonObject(item.output);
  if (outObj?.conflict === true) return null;
  const inpObj = parseArtifactJsonObject(item.inputJson);
  const outArtifact = readArtifactNestedObject(outObj, ['artifact']);
  const outVersionMeta = readArtifactNestedObject(outObj, ['versionMeta', 'version_meta']);

  const artifactId =
    readArtifactStringField(outArtifact, ['artifactId', 'artifact_id']) ||
    readArtifactStringField(outObj, ['artifact_id', 'artifactId']) ||
    readArtifactStringField(inpObj, ['artifact_id', 'artifactId']);
  if (!artifactId) return null;

  const sourcePath =
    readArtifactStringField(outArtifact, ['linkedRelativePath', 'linked_relative_path']) ||
    readArtifactStringField(inpObj, ['source_path', 'sourcePath', 'source_relative_path', 'sourceRelativePath']);
  const title =
    readArtifactStringField(outArtifact, ['title']) ||
    readArtifactStringField(outObj, ['title']) ||
    readArtifactStringField(inpObj, ['title']) ||
    sourcePath.split(/[\\/]/).pop() ||
    '';
  const typeName =
    readArtifactStringField(outArtifact, ['typeName', 'type_name']) ||
    readArtifactStringField(outObj, ['type_name', 'typeName']) ||
    readArtifactStringField(inpObj, ['type_name', 'typeName']);

  const directVersion =
    readArtifactUintField(outVersionMeta, ['version']) ||
    readArtifactUintField(outArtifact, ['headVersion', 'head_version']) ||
    readArtifactUintField(outObj, ['version', 'headVersion', 'head_version']);
  const baseVersion = readArtifactUintField(inpObj, ['base_version', 'baseVersion']);
  const version =
    directVersion ||
    (action === 'update' && baseVersion > 0 ? baseVersion + 1 : action === 'create' ? 1 : 0);

  const normalizedRel = sourcePath.replaceAll('\\', '/').replace(/^\.\//, '');
  return {
    artifactId,
    title,
    typeName,
    version,
    relativePath: isAbsoluteDeliverablePath(normalizedRel) ? '' : normalizedRel,
    timestampUnixMs: item.timestampUnixMs,
  };
}

function dateLabel(timestamp: number): string {
  const date = new Date(timestamp);
  return timestamp > 0 && Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : '';
}

function tRightSide(key: string, options?: Record<string, unknown>): string {
  return String(
    rendererI18n.t(key, {
      ns: 'rightSide',
      lng: getActiveRendererLocale(),
      ...(options ?? {}),
    }),
  );
}

const KNOWN_SOURCE_ENGINE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  antigravity: 'Antigravity',
  'claude-code': 'Claude Code',
  claude_code: 'Claude Code',
  claude: 'Claude Code',
  codex: 'Codex',
  pi: 'Pi',
  bamboo: 'Bamboo',
  gemini: 'Gemini',
  'gemini-cli': 'Gemini CLI',
  gemini_cli: 'Gemini CLI',
  cursor: 'Cursor',
  copilot: 'GitHub Copilot',
  kiro: 'Kiro CLI',
  junie: 'JetBrains Junie',
  devin: 'Devin CLI',
});

function isRawAcpEngineTag(value: string): boolean {
  const normalized = value.trim().toLowerCase().replace(/^harness_kind_/, '');
  return (
    normalized === 'acp' ||
    normalized === 'acp_hosted_terminal' ||
    normalized === 'acp-hosted-terminal' ||
    normalized === 'acp_terminal'
  );
}

function sanitizeProviderDisplayLabel(label?: string): string {
  const trimmed = (label ?? '').trim();
  if (!trimmed || isRawAcpEngineTag(trimmed)) return '';
  return trimmed;
}

function formatReadableEngineName(raw: string): string {
  const trimmed = raw.trim().replace(/^custom:/i, '');
  if (!trimmed || isRawAcpEngineTag(trimmed)) return '';
  const lower = trimmed.toLowerCase();
  if (KNOWN_SOURCE_ENGINE_LABELS[lower]) {
    return KNOWN_SOURCE_ENGINE_LABELS[lower];
  }
  return trimmed
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ');
}

function resolveTerminalSourceLabel(
  task: BackgroundTaskSummary__Output,
  category: TaskCategory__Output,
  sessionProviderLabel?: string,
): string {
  if (category === 'TASK_CATEGORY_USER_PTY') {
    return '';
  }
  if (category === 'TASK_CATEGORY_USER_QUICK_SHELL') {
    return tRightSide('sdui.quickShell.sourceBadge');
  }
  const rawEngine = (task.sourceEngine || '').trim();
  const normalizedEngine = rawEngine.toLowerCase();
  const isAutomation =
    normalizedEngine === 'automation' ||
    Boolean(task.scheduleMeta?.automationId?.trim()) ||
    task.kind === 'automation';
  if (isAutomation) {
    return tRightSide('board.terminals.automationLabel');
  }
  if (normalizedEngine && !isRawAcpEngineTag(normalizedEngine)) {
    const known = KNOWN_SOURCE_ENGINE_LABELS[normalizedEngine];
    if (known) return known;
    const formatted = formatReadableEngineName(rawEngine);
    if (formatted) return formatted;
  }
  const safeSessionLabel = sanitizeProviderDisplayLabel(sessionProviderLabel);
  if (safeSessionLabel) {
    return safeSessionLabel;
  }
  return tRightSide('board.terminals.agentFallback');
}

function parseTaskTimestamp(raw: string | number | undefined): bigint {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? BigInt(Math.floor(raw)) : 0n;
  }
  const text = (raw ?? '').trim();
  if (!text) return 0n;
  try {
    return BigInt(text);
  } catch {
    const num = Number(text);
    return Number.isFinite(num) && num > 0 ? BigInt(Math.floor(num)) : 0n;
  }
}

function resolveTerminalOutcome(task: BackgroundTaskSummary__Output): LiveTerminalOutcome {
  switch (task.status) {
    case 'TASK_STATUS_RUNNING':
      return 'running';
    case 'TASK_STATUS_SCHEDULED':
      return 'scheduled';
    case 'TASK_STATUS_EXITED':
      return task.exitCode !== 0 ? 'failed' : 'done';
    case 'TASK_STATUS_KILLED':
    case 'TASK_STATUS_CANCELLED':
      return 'cancelled';
    case 'TASK_STATUS_FAILED':
      return 'failed';
    case 'TASK_STATUS_UNKNOWN':
    default:
      return 'unknown';
  }
}

/** 汇总当前会话与工作区的看板数据。调用方负责提供一致的时钟与 store 快照。 */
export function selectLiveOverviewSnapshot(input: LiveOverviewInput): LiveOverviewSnapshot {
  const { view, gitStatus, now } = input;
  const session = view.session;
  const workspaceRoot = session?.workspaceRoot || input.workspaceRoot || '';
  const effectiveCwd = session?.effectiveCwd || workspaceRoot;
  const branch = gitStatus?.branch || session?.worktreeBranch || view.currentRepoContext?.branch || '';
  const workspaceRoleLabel = session?.worktreePath ? '工作树' : '主工作区';
  const activeSessionId = session?.sessionId;
  const parentHarnessKind =
    session?.harnessKind && session.harnessKind !== 'HARNESS_KIND_UNSPECIFIED'
      ? session.harnessKind
      : undefined;
  const parentProviderId = (session?.providerId || '').trim() || undefined;
  const parentModelId = extractSessionActiveModelId(session, view.configOptions) || undefined;
  const parentModelProvider = (session?.modelProvider || '').trim() || undefined;
  const externalById = new Map<string, (typeof view.externalSubagents)[number]>();
  const externalMergedFromTool = new Set<string>();
  const approvals = new Set(view.pendingApprovals.map((approval) => approval.toolCallId));
  const toolByCallId = new Map<string, ToolCallTimelineItem>();
  for (const item of view.items) {
    if (item.kind === 'tool_call' && item.toolCallId) {
      toolByCallId.set(item.toolCallId, item);
    }
  }
  const isParentTurnSettled =
    view.turnStatus === 'TURN_STATUS_COMPLETED' ||
    view.turnStatus === 'TURN_STATUS_ABORTED' ||
    view.turnStatus === 'TURN_STATUS_FAILED';
  const committedTurnIds = new Set<string>();
  for (const turn of view.committedTurns ?? []) {
    if (turn.status !== 'running' && turn.turnId) {
      committedTurnIds.add(turn.turnId);
    }
  }
  const activeTurnId = (view.activeTurn?.turnId || view.activeTurnId || '').trim();
  const approvalOriginSessionIds = new Set(
    view.pendingApprovals
      .map((approval) => (approval.originSessionId || '').trim())
      .filter(Boolean),
  );
  const approvalSubagentIds = new Set(
    view.pendingApprovals
      .map((approval) => (approval.subagentId || '').trim())
      .filter(Boolean),
  );
  const subAgents = new Map<string, LiveSubAgentItem>();
  const externalByParentToolCallId = new Map<string, string>();
  const watchers = new Map((input.watchers ?? []).map((watcher) => [watcher.id, watcher]));
  const deliverables = new Map<
    string,
    {
      readonly item: LiveDeliverableItem;
      readonly updatedUnixMs: number;
      readonly linkedMountId?: string;
    }
  >();
  const deliverableIdByLinkedPath = new Map<string, string>();
  const makeLinkedPathKey = (mountId?: string, relativePath?: string): string => {
    const cleanMount = (mountId || '').trim();
    const cleanRel = (relativePath || '').trim().replaceAll('\\', '/').replace(/^\.\//, '');
    return cleanMount && cleanRel ? `${cleanMount}::${cleanRel}` : '';
  };
  const deletedArtifactIds = new Set<string>(input.deletedArtifactIds ?? []);
  const hydratedArtifactIds = new Set<string>();
  for (const artifact of input.sessionArtifacts ?? []) {
    if (artifact.artifactId) {
      hydratedArtifactIds.add(artifact.artifactId);
    }
    if (artifact.deletedUnixMs > 0) {
      deletedArtifactIds.add(artifact.artifactId);
    }
  }

  const candidateSubSessions = new Map<string, LinkedSession>();
  for (const child of input.subSessions ?? []) {
    if (!child.sessionId) continue;
    if (activeSessionId && child.parentSessionId && child.parentSessionId !== activeSessionId) {
      continue;
    }
    candidateSubSessions.set(child.sessionId, child);
  }
  for (const child of input.sessions ?? []) {
    if (!activeSessionId || child.parentSessionId !== activeSessionId) continue;
    if (!candidateSubSessions.has(child.sessionId)) {
      candidateSubSessions.set(child.sessionId, child);
    }
  }

  for (const child of candidateSubSessions.values()) {
    const rawSubState = (child.subsessionState || '').trim().toLowerCase();
    const hasPendingApproval =
      Boolean(input.pendingApprovalBySession?.[child.sessionId]) ||
      rawSubState === 'waiting_approval' ||
      approvalOriginSessionIds.has(child.sessionId);

    let status: LiveSubAgentItem['status'];
    if (hasPendingApproval) {
      status = 'approval';
    } else if (rawSubState === 'cancelled' || child.turnStatus === 'TURN_STATUS_ABORTED') {
      status = 'cancelled';
    } else if (rawSubState === 'failed' || child.turnStatus === 'TURN_STATUS_FAILED') {
      status = 'failed';
    } else if (rawSubState === 'completed') {
      status = 'done';
    } else if (rawSubState === 'running' || child.turnStatus === 'TURN_STATUS_RUNNING') {
      status = 'running';
    } else {
      status = 'done';
    }

    const isLive = status === 'running' || status === 'approval';
    const createdMs = Number(child.createdUnixMs) || 0;
    const updatedMs = Number(child.updatedUnixMs) || createdMs;
    const spawnPurpose = (child.spawnPurpose || '').trim();

    subAgents.set(child.sessionId, {
      id: child.sessionId,
      sessionId: child.sessionId,
      session: child,
      kind: 'subsession',
      role: child.title?.trim() || '协作任务',
      status,
      hint: spawnPurpose || child.modelId || '',
      ...(spawnPurpose ? { spawnPurpose } : {}),
      isSubSession: true,
      harnessKind: child.harnessKind,
      providerId: child.providerId,
      modelId: child.modelId,
      controlMode: child.controlMode,
      ...(createdMs > 0 ? { createdUnixMs: createdMs } : {}),
      elapsedLabel:
        createdMs > 0 ? durationLabel(Math.max(0, (isLive ? now : updatedMs) - createdMs)) : '',
    });
  }

  // 合并后端 ACP L1/L2 宣告的外部只读子代理（design/0038）
  const externalUpdatedMsById = new Map<string, number>();
  for (const ext of view.externalSubagents ?? []) {
    const subId = (ext.subagentId || '').trim();
    if (!subId) continue;
    if (ext.parentToolCallId && !externalByParentToolCallId.has(ext.parentToolCallId)) {
      externalByParentToolCallId.set(ext.parentToolCallId, subId);
    }
    const parentTool = ext.parentToolCallId ? toolByCallId.get(ext.parentToolCallId) : undefined;
    const rawState = (ext.state || '').trim().toLowerCase();
    const hasExtApproval =
      approvalSubagentIds.has(subId) ||
      (Boolean(ext.parentToolCallId) && approvals.has(ext.parentToolCallId)) ||
      rawState === 'requires_action';
    let status: LiveSubAgentItem['status'];
    const isEmptyStateStillRunning =
      rawState === '' &&
      !isParentTurnSettled &&
      (parentTool == null ||
        parentTool.status === 'running' ||
        (!parentTool.isError &&
          isAsyncSubagentSpawnTool(parentTool.toolName, parentTool.inputJson)));
    if (hasExtApproval) {
      status = 'approval';
    } else if (
      rawState === 'running' ||
      rawState === 'in_progress' ||
      rawState === 'pending' ||
      rawState === 'active' ||
      rawState === 'starting' ||
      isEmptyStateStillRunning
    ) {
      status = 'running';
    } else if (rawState === 'cancelled' || rawState === 'canceled') {
      status = 'cancelled';
    } else if (
      rawState === 'failed' ||
      rawState === 'error' ||
      (rawState === 'idle' && parentTool?.isError)
    ) {
      status = 'failed';
    } else if (rawState === 'unknown') {
      status = 'unknown';
    } else {
      status = 'done';
    }
    const isLive = status === 'running' || status === 'approval';
    const latestStep = ext.activities.length > 0 ? ext.activities[ext.activities.length - 1] : undefined;
    const latestActivity = latestStep?.label || '';
    const desc = (ext.description || '').trim();
    const createdMs = ext.createdUnixMs || ext.updatedUnixMs || 0;
    const updatedMs = Math.max(ext.updatedUnixMs || 0, createdMs);
    if (updatedMs > 0) {
      externalUpdatedMsById.set(subId, updatedMs);
    }
    externalById.set(subId, ext);
    const extModelId = normalizeSubagentModelId(ext.modelId);
    const extModelProvider = (ext.modelProvider || '').trim();

    subAgents.set(subId, {
      id: subId,
      subagentId: subId,
      kind: 'external_subagent',
      role: ext.title?.trim() || '子代理',
      status,
      hint: latestActivity || desc,
      ...(desc ? { spawnPurpose: desc } : {}),
      isSubSession: false,
      ...(parentHarnessKind ? { harnessKind: parentHarnessKind } : {}),
      ...(parentProviderId ? { providerId: parentProviderId } : {}),
      ...(extModelId ? { modelId: extModelId } : {}),
      ...(extModelProvider ? { modelProvider: extModelProvider } : {}),
      canCancel: Boolean(ext.canCancel),
      activityCount: ext.activities.length,
      ...(latestActivity ? { latestActivity } : {}),
      ...(ext.activities.length > 0 ? { activities: ext.activities } : {}),
      ...(ext.latestText ? { latestText: ext.latestText } : {}),
      ...(createdMs > 0 ? { createdUnixMs: createdMs } : {}),
      elapsedLabel:
        createdMs > 0 ? durationLabel(Math.max(0, (isLive ? now : updatedMs) - createdMs)) : '',
    });
  }

  for (const item of view.items) {
    if (item.kind !== 'tool_call') continue;
    const name = item.toolName.toLowerCase();
    const args = toolArgs(item.inputJson);
    const hint = item.activity.target;
    const isSubSessionTool =
      item.activity.verb === 'subsession' || isSubSessionCreationToolCall(item.toolName);
    const isSubagentTool =
      isSubSessionTool ||
      item.activity.verb === 'subagent' ||
      Boolean(item.linkedSubagentId) ||
      isSubagentToolCall(item.toolName, args, {
        linkedSubagentId: item.linkedSubagentId,
        recognitionTier: item.recognitionTier,
      });
    if (isSubagentTool) {
      const result = toolArgs(item.output);
      const nestedSub =
        result.subsession && typeof result.subsession === 'object'
          ? (result.subsession as Record<string, unknown>)
          : result.session && typeof result.session === 'object'
            ? (result.session as Record<string, unknown>)
            : null;
      const externalByTool = externalByParentToolCallId.get(item.toolCallId);
      const rawChildId = [
        item.linkedSubagentId,
        !isSubSessionTool ? externalByTool : undefined,
        item.activity.subagent?.childId,
        result.conversationId,
        result.conversation_id,
        result.subagentId,
        result.subagent_id,
        result.subSessionId,
        result.subsession_id,
        result.sub_session_id,
        result.sessionId,
        result.session_id,
        result.agentId,
        result.agent_id,
        nestedSub?.conversationId,
        nestedSub?.subSessionId,
        nestedSub?.subsession_id,
        nestedSub?.sessionId,
        nestedSub?.session_id,
        externalByTool,
      ].find((id): id is string => typeof id === 'string' && id.trim().length > 0);
      const childId = rawChildId?.trim();
      const key = childId ?? item.id;
      const linked = subAgents.get(key);
      const subMeta = item.activity.subagent;
      const roleCandidate =
        subMeta?.role ||
        (typeof args.Role === 'string' ? args.Role : '') ||
        (typeof args.role === 'string' ? args.role : '') ||
        (typeof args.TaskName === 'string' ? args.TaskName : '') ||
        (typeof args.task_name === 'string' ? args.task_name : '') ||
        (typeof args.title === 'string' ? args.title : '') ||
        (typeof args.Title === 'string' ? args.Title : '') ||
        (typeof args.name === 'string' ? args.name : '') ||
        (typeof args.Name === 'string' ? args.Name : '') ||
        (typeof result.title === 'string' ? result.title : '') ||
        subMeta?.agentType ||
        (typeof args.TypeName === 'string' ? args.TypeName : '') ||
        (typeof args.agent_type === 'string' ? args.agent_type : '') ||
        (typeof args.subagent_type === 'string' ? args.subagent_type : '');
      const cleanRole = roleCandidate.trim();
      const agentType = isSubSessionTool
        ? subMeta?.isolatedWorktree
          ? '隔离工作树'
          : ''
        : subMeta?.agentType?.trim() || '';
      const promptText = subMeta?.prompt?.trim() || '';

      if (linked?.isSubSession) {
        subAgents.set(key, {
          ...linked,
          ...(agentType && !linked.agentType ? { agentType } : {}),
          ...(promptText && !linked.spawnPurpose ? { spawnPurpose: promptText } : {}),
          status: approvals.has(item.toolCallId) ? 'approval' : linked.status,
        });
      } else if (linked?.kind === 'external_subagent') {
        const mergedRole =
          linked.role && linked.role !== '子代理' ? linked.role : cleanRole || linked.role;
        const mergedPurpose = linked.spawnPurpose || promptText;
        const mergedStatus: LiveSubAgentItem['status'] = approvals.has(item.toolCallId)
          ? 'approval'
          : linked.status === 'done' && item.status === 'running' && !isParentTurnSettled
            ? 'running'
            : linked.status;
        const mergedCreatedMs =
          linked.createdUnixMs && item.timestampUnixMs
            ? Math.min(linked.createdUnixMs, item.timestampUnixMs)
            : linked.createdUnixMs || item.timestampUnixMs || 0;
        const toolSettledMs =
          item.timestampUnixMs > 0 && (item.durationMs ?? 0) > 0
            ? item.timestampUnixMs + (item.durationMs ?? 0)
            : item.timestampUnixMs || 0;
        const updatedMs = Math.max(
          externalUpdatedMsById.get(key) ?? 0,
          toolSettledMs,
          mergedCreatedMs,
        );
        const isMergedLive = mergedStatus === 'running' || mergedStatus === 'approval';
        externalMergedFromTool.add(key);
        const linkedExt = externalById.get(key);
        const explicitToolModel = normalizeSubagentModelId(subMeta?.model);
        const authoritativeModel = selectAuthoritativeSubagentModel(explicitToolModel, linked.modelId);
        const allowInherit = canSubagentInheritParentModel({
          toolName: item.toolName,
          subagentId: key,
          recognitionTier: linkedExt?.recognitionTier,
          explicitInherit: Boolean(subMeta?.inheritModel),
        });
        const resolvedModelId = authoritativeModel || (allowInherit && parentModelId ? parentModelId : '');
        const resolvedModelProvider =
          linked.modelProvider || (!authoritativeModel && resolvedModelId ? parentModelProvider : undefined);
        const resolvedModelInherited =
          Boolean(resolvedModelId) &&
          (!authoritativeModel || (Boolean(subMeta?.inheritModel) && !explicitToolModel));
        subAgents.set(key, {
          ...linked,
          role: mergedRole,
          ...(agentType ? { agentType } : {}),
          ...(mergedPurpose ? { spawnPurpose: mergedPurpose } : {}),
          ...(!linked.harnessKind && parentHarnessKind ? { harnessKind: parentHarnessKind } : {}),
          ...(!linked.providerId && parentProviderId ? { providerId: parentProviderId } : {}),
          ...(resolvedModelId ? { modelId: resolvedModelId } : {}),
          ...(resolvedModelProvider ? { modelProvider: resolvedModelProvider } : {}),
          ...(resolvedModelInherited ? { modelInherited: true } : {}),
          hint: linked.latestActivity || mergedPurpose || linked.hint,
          status: mergedStatus,
          ...(mergedCreatedMs > 0 ? { createdUnixMs: mergedCreatedMs } : {}),
          ...(mergedCreatedMs > 0
            ? {
                elapsedLabel: durationLabel(
                  Math.max(0, isMergedLive ? now - mergedCreatedMs : updatedMs - mergedCreatedMs),
                ),
              }
            : {}),
        });
      } else if (!linked || approvals.has(item.toolCallId)) {
        // 针对进行中尚未返回 subsession_id 的 spawn_subsession 工具，若子会话列表已通过实时通知入驻则避免双影条目。
        const duplicateLiveSubSession =
          isSubSessionTool &&
          !childId &&
          Array.from(subAgents.values()).some(
            (existing) =>
              existing.isSubSession &&
              ((cleanRole && existing.role === cleanRole) ||
                (promptText && existing.spawnPurpose === promptText)),
          );
        if (!duplicateLiveSubSession) {
          const isAsyncSpawnTool = isAsyncSubagentSpawnTool(item.toolName, args);
          const isItemTurnRunning =
            !isParentTurnSettled &&
            (!item.turnId || !committedTurnIds.has(item.turnId)) &&
            (!activeTurnId || !item.turnId || item.turnId === activeTurnId);
          const derivedStatus: LiveSubAgentItem['status'] = approvals.has(item.toolCallId)
            ? 'approval'
            : item.isError
              ? 'failed'
              : item.status === 'running'
                ? 'running'
                : isAsyncSpawnTool && isItemTurnRunning
                  ? 'running'
                  : 'done';
          const delegateProviderId =
            (typeof args.provider_id === 'string' && args.provider_id.trim()) ||
            (typeof args.harness_kind === 'string' && args.harness_kind.trim()) ||
            parentProviderId;
          const delegateHarnessKind =
            typeof args.harness_kind === 'string' && args.harness_kind.trim()
              ? undefined
              : parentHarnessKind;
          const explicitDelegateModel = normalizeSubagentModelId(subMeta?.model);
          const allowDelegateInherit = canSubagentInheritParentModel({
            toolName: item.toolName,
            subagentId: childId,
            explicitInherit: Boolean(subMeta?.inheritModel),
          });
          const delegateModelId =
            explicitDelegateModel || (allowDelegateInherit && parentModelId ? parentModelId : '');
          const delegateModelInherited = Boolean(delegateModelId) && !explicitDelegateModel;
          const isDelegateLive = derivedStatus === 'running' || derivedStatus === 'approval';
          subAgents.set(key, {
            id: key,
            sessionId: isSubSessionTool ? childId || linked?.sessionId : linked?.sessionId,
            kind: isSubSessionTool ? 'subsession' : 'tool_delegate',
            ...(isSubSessionTool ? { isSubSession: true } : {}),
            role: linked?.role || cleanRole || (isSubSessionTool ? '子会话' : '子代理'),
            ...(agentType ? { agentType } : {}),
            ...(linked?.harnessKind || delegateHarnessKind
              ? { harnessKind: linked?.harnessKind ?? delegateHarnessKind }
              : {}),
            ...(linked?.providerId || delegateProviderId
              ? { providerId: linked?.providerId ?? delegateProviderId }
              : {}),
            ...(linked?.modelId || delegateModelId
              ? { modelId: linked?.modelId ?? delegateModelId }
              : {}),
            ...(!linked?.modelId && delegateModelInherited
              ? {
                  modelInherited: true,
                  ...(parentModelProvider ? { modelProvider: parentModelProvider } : {}),
                }
              : {}),
            status: derivedStatus,
            hint: promptText || hint,
            ...(promptText ? { spawnPurpose: promptText } : {}),
            ...(item.timestampUnixMs > 0 ? { createdUnixMs: item.timestampUnixMs } : {}),
            elapsedLabel: durationLabel(
              Math.max(
                0,
                isDelegateLive
                  ? now - item.timestampUnixMs
                  : (item.durationMs ?? now - item.timestampUnixMs),
              ),
            ),
          });
        }
      }
    }
    if (item.status === 'completed' && !item.isError && /(?:^|\.|__|:)wait_agent$/.test(name)) {
      const { status } = toolArgs(item.output);
      if (status && typeof status === 'object') {
        for (const [childId, result] of Object.entries(status)) {
          const child = subAgents.get(childId);
          if (!child || child.sessionId || child.kind === 'external_subagent' || !result || typeof result !== 'object') {
            continue;
          }
          if ('completed' in result || 'shutdown' in result) subAgents.set(childId, { ...child, status: 'done' });
          if ('errored' in result || 'failed' in result) subAgents.set(childId, { ...child, status: 'failed' });
        }
      }
    }
    if (item.status === 'completed' && !item.isError && /(?:^|\.|__|:|\s)manage_subagents$/.test(name)) {
      const args = toolArgs(item.inputJson);
      const action = typeof args.Action === 'string' ? args.Action.toLowerCase() : '';
      if (action === 'kill_all') {
        for (const [id, child] of subAgents.entries()) {
          if (child.kind === 'tool_delegate' && child.status === 'running') {
            subAgents.set(id, { ...child, status: 'cancelled' });
          }
        }
      } else if (action === 'kill' && Array.isArray(args.ConversationIds)) {
        for (const rawId of args.ConversationIds) {
          if (typeof rawId !== 'string') continue;
          const child = subAgents.get(rawId.trim());
          if (child && child.kind === 'tool_delegate' && child.status === 'running') {
            subAgents.set(rawId.trim(), { ...child, status: 'cancelled' });
          }
        }
      }
    }
    if (/(?:^|\.|__)(?:watch|watch_files|watch_workspace|watch_workspace_dirs|fsnotify)$/.test(name)) {
      const result = toolArgs(item.output);
      const watchId = typeof result.watchId === 'string' && result.watchId ? result.watchId : item.id;
      watchers.set(watchId, {
        id: watchId,
        label: hint,
        active: !item.isError && (item.status === 'running' || result.active === true),
      });
    }

    const formalArtifact = extractFormalArtifactFromToolCall(item);
    const isHistoricalErasedArtifact =
      Boolean(formalArtifact && input.sessionArtifactsHydrated) &&
      Boolean(item.turnId && item.turnId !== activeTurnId) &&
      !hydratedArtifactIds.has(formalArtifact!.artifactId);
    if (
      formalArtifact &&
      !deletedArtifactIds.has(formalArtifact.artifactId) &&
      !isHistoricalErasedArtifact
    ) {
      const linkedKey = makeLinkedPathKey(
        formalArtifact.linkedMountId,
        formalArtifact.relativePath,
      );
      if (linkedKey) {
        const previousIdForPath = deliverableIdByLinkedPath.get(linkedKey);
        if (previousIdForPath && previousIdForPath !== formalArtifact.artifactId) {
          deliverables.delete(previousIdForPath);
        }
        deliverableIdByLinkedPath.set(linkedKey, formalArtifact.artifactId);
      }
      const prev = deliverables.get(formalArtifact.artifactId);
      const nextTypeName = formalArtifact.typeName || prev?.item.typeName || '';
      const nextTitle = formalArtifact.title || prev?.item.title || formalArtifact.artifactId;
      const nextVersion = Math.max(formalArtifact.version, prev?.item.version ?? 0);
      const nextTimestamp = Math.max(formalArtifact.timestampUnixMs, prev?.updatedUnixMs ?? 0);
      const nextRelativePath = formalArtifact.relativePath || prev?.item.relativePath || '';
      deliverables.set(formalArtifact.artifactId, {
        updatedUnixMs: nextTimestamp,
        ...(formalArtifact.linkedMountId
          ? { linkedMountId: formalArtifact.linkedMountId }
          : prev?.linkedMountId
            ? { linkedMountId: prev.linkedMountId }
            : {}),
        item: {
          id: formalArtifact.artifactId,
          artifactId: formalArtifact.artifactId,
          typeName: nextTypeName,
          version: nextVersion > 0 ? nextVersion : undefined,
          kind: mapArtifactTypeToDeliverableKind(nextTypeName),
          title: nextTitle,
          relativePath: nextRelativePath,
          sizeLabel: '',
          createdAtLabel: dateLabel(nextTimestamp),
        },
      });
    }
  }

  // 对未在父时间线匹配到委派工具的独立 external_subagent，仅当满足同引擎继承条件时才回落父会话模型。
  if (parentModelId) {
    for (const [subId, entry] of subAgents.entries()) {
      if (entry.kind !== 'external_subagent' || entry.modelId || externalMergedFromTool.has(subId)) {
        continue;
      }
      const ext = externalById.get(subId);
      if (
        canSubagentInheritParentModel({
          subagentId: subId,
          recognitionTier: ext?.recognitionTier,
        })
      ) {
        subAgents.set(subId, {
          ...entry,
          modelId: parentModelId,
          ...(parentModelProvider ? { modelProvider: parentModelProvider } : {}),
          modelInherited: true,
        });
      }
    }
  }

  // 以 Daemon 权威正式产物台账校准/补全当前会话产物（支持重命名、版本刷新、跨历史链接与软删剔除）
  for (const artifact of input.sessionArtifacts ?? []) {
    if (!artifact.artifactId || artifact.deletedUnixMs > 0 || deletedArtifactIds.has(artifact.artifactId)) {
      deliverables.delete(artifact.artifactId);
      continue;
    }
    const prev = deliverables.get(artifact.artifactId);
    const updatedUnixMs = Math.max(
      artifact.updatedUnixMs || artifact.createdUnixMs || 0,
      prev?.updatedUnixMs ?? 0,
    );
    const normalizedLinkedPath = (artifact.linkedRelativePath || '')
      .trim()
      .replaceAll('\\', '/')
      .replace(/^\.\//, '');
    const linkedKey = makeLinkedPathKey(artifact.linkedMountId, normalizedLinkedPath);
    if (linkedKey) {
      const previousIdForPath = deliverableIdByLinkedPath.get(linkedKey);
      if (previousIdForPath && previousIdForPath !== artifact.artifactId) {
        deliverables.delete(previousIdForPath);
      }
      deliverableIdByLinkedPath.set(linkedKey, artifact.artifactId);
    }
    const typeName = (artifact.typeName || prev?.item.typeName || '').trim();
    const version = Math.max(artifact.headVersion || 0, prev?.item.version ?? 0);
    deliverables.set(artifact.artifactId, {
      updatedUnixMs,
      item: {
        id: artifact.artifactId,
        artifactId: artifact.artifactId,
        typeName,
        version: version > 0 ? version : undefined,
        seenVersion: artifact.seenVersion,
        kind: mapArtifactTypeToDeliverableKind(typeName),
        title: artifact.title.trim() || prev?.item.title || artifact.artifactId,
        relativePath: normalizedLinkedPath || prev?.item.relativePath || '',
        sizeLabel: '',
        createdAtLabel: dateLabel(updatedUnixMs),
      },
    });
  }

  const effectiveSessionId = (activeSessionId || input.sessionId || '').trim();
  const targetWorkspaceRoot = input.taskWorkspaceRoot ?? workspaceRoot;
  const sessionWritable = input.sessionWritable ?? true;
  const mergedTasksById = new Map<string, BackgroundTaskSummary__Output>();

  const upsertVisibleTask = (candidate: BackgroundTaskSummary__Output, preferOnTie: boolean) => {
    if (!candidate.taskId) return;
    if (!isTaskStatusActive(candidate.status) && !isTaskStatusTerminal(candidate.status)) return;
    const existing = mergedTasksById.get(candidate.taskId);
    if (!existing) {
      mergedTasksById.set(candidate.taskId, candidate);
      return;
    }
    const prevTs = parseTaskTimestamp(existing.updatedUnixMs);
    const nextTs = parseTaskTimestamp(candidate.updatedUnixMs);
    if (nextTs > prevTs || (preferOnTie && nextTs === prevTs)) {
      mergedTasksById.set(candidate.taskId, candidate);
    }
  };

  for (const task of input.tasks ?? []) {
    if (task.scope !== 'TASK_SCOPE_WORKSPACE' && task.scope !== 'TASK_SCOPE_SESSION') continue;
    if (task.scope === 'TASK_SCOPE_WORKSPACE') {
      if (task.workspaceRoot !== targetWorkspaceRoot) continue;
    } else if (!effectiveSessionId || task.sessionId !== effectiveSessionId) {
      continue;
    }
    upsertVisibleTask(task, false);
  }

  for (const task of input.sessionTasks ?? []) {
    if (task.scope === 'TASK_SCOPE_WORKSPACE') {
      if (task.workspaceRoot !== targetWorkspaceRoot) continue;
    } else if (effectiveSessionId && task.sessionId && task.sessionId !== effectiveSessionId) {
      continue;
    }
    upsertVisibleTask(task, true);
  }

  const terminals = Array.from(mergedTasksById.values()).map((task): LiveTerminalItem => {
    const category = inferTaskCategory(task);
    const user =
      task.scope === 'TASK_SCOPE_WORKSPACE' || category === 'TASK_CATEGORY_USER_QUICK_SHELL';
    const logFormat = inferTaskLogFormat(task);
    const capabilities = resolveTaskCapabilities(task, sessionWritable);
    const active = isTaskStatusActive(task.status);
    const isRunning = task.status === 'TASK_STATUS_RUNNING';
    const isScheduled = task.status === 'TASK_STATUS_SCHEDULED';
    const outcome = resolveTerminalOutcome(task);
    const readOnly = !capabilities.canWriteInput && !capabilities.canResizeViewport;
    const canStopDirectly = Boolean(capabilities.canStopDirectly && active);
    const isMonitor = (task.kind || '').trim().toLowerCase() === 'monitor';
    const statusReason = (task.statusReason || '').trim() || undefined;
    const hasExitCode = Boolean(
      task.hasExitCode ||
        (!statusReason &&
          category !== 'TASK_CATEGORY_SCHEDULE_OR_TIMER' &&
          (task.status === 'TASK_STATUS_EXITED' || task.status === 'TASK_STATUS_FAILED')),
    );
    const detected =
      (task.detectedLocalUrl || '').trim() || input.detectedLocalUrls?.[task.taskId] || '';
    const previewPort = isRunning ? extractPreviewPortFromCommand(detected || task.command) : undefined;
    const previewUrl =
      isRunning && previewPort ? detected || `http://localhost:${previewPort}` : undefined;
    const created = Number(task.createdUnixMs);
    const finished = Number(task.finishedUnixMs);
    const updated = Number(task.updatedUnixMs);
    const end = isRunning ? now : finished > 0 ? finished : updated;
    const scheduleSummary = (task.scheduleMeta?.expression || '').trim() || undefined;
    return {
      taskId: task.taskId,
      scope: user ? 'user' : 'agent',
      title:
        task.title ||
        task.command ||
        task.scheduleMeta?.promptSummary ||
        scheduleSummary ||
        'Shell',
      command: task.command,
      projectName: extractProjectName(task.workspaceRoot || workspaceRoot),
      uptimeLabel: !isScheduled && created > 0 ? durationLabel(Math.max(0, end - created)) : '',
      createdUnixMs: created > 0 ? created : undefined,
      running: active,
      active,
      outcome,
      exitCode: hasExitCode ? task.exitCode : undefined,
      hasExitCode,
      previewPort,
      previewUrl,
      category,
      logFormat,
      capabilities,
      readOnly,
      canStopDirectly,
      sourceLabel: resolveTerminalSourceLabel(task, category, input.sessionProviderLabel),
      scheduleSummary,
      statusReason,
      isMonitor,
    };
  });

  const dirtyCount = new Set(gitStatus?.changes.map((change) => change.path)).size;
  const usage = view.sessionUsage;
  return {
    project: {
      name: workspaceRoot ? extractProjectName(workspaceRoot) : '未绑定工作区',
      nodeLabel: input.nodeLabel || '未连接节点',
      workspaceRoleLabel,
      effectiveCwd,
      branch,
      harnessLabel: session?.harnessKind.replace(/^HARNESS_KIND_/, '') || '',
      modelLabel: [session?.modelProvider, session?.modelId].filter(Boolean).join(' / '),
      instructionFiles: session?.instructionMeta?.path ? [session.instructionMeta.path] : [],
      contextPercent: input.contextPercent !== undefined && Number.isFinite(input.contextPercent)
        ? Math.round(Math.min(100, Math.max(0, input.contextPercent))) : null,
      tokensLabel: usage
        ? [
            `${usage.inputTokens.toLocaleString('zh-CN')} 入`,
            `${usage.outputTokens.toLocaleString('zh-CN')} 出`,
            ...(usage.thoughtTokens && usage.thoughtTokens > 0
              ? [`${usage.thoughtTokens.toLocaleString('zh-CN')} 思`]
              : []),
          ].join(' / ')
        : '',
      costLabel: usage ? `$${usage.costUsd.toFixed(4)}` : '',
      pendingApprovalCount: view.pendingApprovals.length,
    },
    git: {
      isGitRepo: gitStatus?.isGitRepo ?? false,
      branch,
      workspaceRoleLabel,
      dirtyCount,
      ahead: gitStatus?.ahead ?? 0,
      behind: gitStatus?.behind ?? 0,
      summary: gitStatus?.isGitRepo
        ? dirtyCount ? `${dirtyCount} 个变更文件` : gitStatus.dirty ? '有未提交变更' : '工作树干净'
        : '暂无 Git 状态',
    },
    agentsAndWatchers: {
      totalCount: subAgents.size + watchers.size,
      hasLiveOrApproval: [...subAgents.values()].some(({ status }) => status === 'running' || status === 'approval')
        || [...watchers.values()].some(({ active }) => active),
      subAgents: [...subAgents.values()],
      watchers: [...watchers.values()],
    },
    terminals,
    deliverables: [...deliverables.values()]
      .sort((a, b) => b.updatedUnixMs - a.updatedUnixMs)
      .map((entry) => entry.item),
    pluginStatuses: input.boardStatusItems ?? [],
  };
}
