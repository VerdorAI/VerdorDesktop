/**
 * `[Renderer]` 会话实时总览快照派生选择器与纯计算辅助。
 *
 * @remarks
 * 对应设计见 `design/0011`、`design/0019`、`design/0022`、`design/0038` 与 `incidents/0011`。
 */

import type {
  BackgroundTaskSummary__Output,
  GetGitStatusResponse__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import type { PluginBoardStatusItemDto } from '@shared/types/plugin';
import type {
  ExternalSubagentActivityStep,
  SessionViewState,
  ToolCallTimelineItem,
} from '@/entities/timeline/types';
import { extractProjectName } from '@/lib/format';

export interface LiveDeliverableItem {
  readonly id: string;
  readonly kind: 'html_prototype' | 'markdown_doc' | 'image' | 'bundle';
  readonly title: string;
  readonly relativePath: string;
  readonly sizeLabel: string;
  readonly createdAtLabel: string;
}

export interface LiveTerminalItem {
  readonly taskId: string;
  readonly scope: 'agent' | 'user';
  readonly title: string;
  readonly command: string;
  readonly uptimeLabel: string;
  readonly createdUnixMs?: number;
  readonly running: boolean;
  readonly projectName?: string;
  readonly outcome?: 'done' | 'failed' | 'cancelled';
  readonly exitCode?: number;
  readonly previewPort?: string;
  readonly previewUrl?: string;
}

export interface LiveSubAgentItem {
  readonly id: string;
  readonly sessionId?: string;
  readonly session?: SessionSummary__Output;
  readonly subagentId?: string;
  readonly kind?: 'subsession' | 'external_subagent' | 'tool_delegate';
  readonly role: string;
  readonly agentType?: string;
  readonly status: 'running' | 'approval' | 'done' | 'cancelled' | 'failed';
  readonly hint: string;
  readonly spawnPurpose?: string;
  readonly isSubSession?: boolean;
  readonly harnessKind?: SessionSummary__Output['harnessKind'];
  readonly providerId?: string;
  readonly modelId?: string;
  readonly controlMode?: SessionSummary__Output['controlMode'];
  readonly canCancel?: boolean;
  readonly activityCount?: number;
  readonly latestActivity?: string;
  readonly activities?: readonly ExternalSubagentActivityStep[];
  readonly latestText?: string;
  readonly elapsedLabel: string;
}

export interface WatchMonitorSummary {
  readonly id: string;
  readonly label: string;
  readonly active: boolean;
}

export interface LiveBoardStatusItem extends PluginBoardStatusItemDto {
  readonly pluginLabel?: string;
  readonly actionUrl?: string;
}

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
  readonly pendingApprovalBySession?: Readonly<Record<string, number>>;
  readonly boardStatusItems?: readonly LiveBoardStatusItem[];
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

function artifactPaths(item: ToolCallTimelineItem, name: string): string[] {
  if (item.status !== 'completed' || item.isError || item.gitEvent || item.activity.git
      || item.activity.verb !== 'edit' || /(?:^|[_\s])(?:diff|git)(?:$|[_\s])/.test(name)) return [];
  if (item.activity.filePath) return [item.activity.filePath];
  if (!/(?:^|__)apply_patch$/.test(name)) return [];

  const input = toolArgs(item.inputJson);
  const patch = [input.patch, input.input, item.inputJson].find((value) =>
    typeof value === 'string' && value.trimStart().startsWith('*** Begin Patch'));
  if (typeof patch !== 'string') return [];
  return [...patch.matchAll(/^\*\*\* (?:Add File|Update File|Move to): (.+)$/gm)].map((match) => match[1]);
}

function dateLabel(timestamp: number): string {
  const date = new Date(timestamp);
  return timestamp > 0 && Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : '';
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
  const approvals = new Set(view.pendingApprovals.map((approval) => approval.toolCallId));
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
  const deliverables = new Map<string, LiveDeliverableItem>();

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
      elapsedLabel: createdMs > 0 ? durationLabel((isLive ? now : updatedMs) - createdMs) : '',
    });
  }

  // 合并后端 ACP L1/L2 宣告的外部只读子代理（design/0038）
  for (const ext of view.externalSubagents ?? []) {
    const subId = (ext.subagentId || '').trim();
    if (!subId) continue;
    if (ext.parentToolCallId) {
      externalByParentToolCallId.set(ext.parentToolCallId, subId);
    }
    const rawState = (ext.state || '').trim().toLowerCase();
    const hasExtApproval =
      approvalSubagentIds.has(subId) ||
      (Boolean(ext.parentToolCallId) && approvals.has(ext.parentToolCallId)) ||
      rawState === 'requires_action';
    let status: LiveSubAgentItem['status'];
    if (hasExtApproval) {
      status = 'approval';
    } else if (rawState === 'running') {
      status = 'running';
    } else if (rawState === 'cancelled') {
      status = 'cancelled';
    } else if (rawState === 'failed' || rawState === 'error') {
      status = 'failed';
    } else {
      status = 'done';
    }
    const isLive = status === 'running' || status === 'approval';
    const latestStep = ext.activities.length > 0 ? ext.activities[ext.activities.length - 1] : undefined;
    const latestActivity = latestStep?.label || '';
    const desc = (ext.description || '').trim();
    const createdMs = ext.createdUnixMs || ext.updatedUnixMs || 0;
    const updatedMs = ext.updatedUnixMs || createdMs;

    subAgents.set(subId, {
      id: subId,
      subagentId: subId,
      kind: 'external_subagent',
      role: ext.title?.trim() || '子代理',
      status,
      hint: latestActivity || desc,
      ...(desc ? { spawnPurpose: desc } : {}),
      isSubSession: false,
      canCancel: Boolean(ext.canCancel),
      activityCount: ext.activities.length,
      ...(latestActivity ? { latestActivity } : {}),
      ...(ext.activities.length > 0 ? { activities: ext.activities } : {}),
      ...(ext.latestText ? { latestText: ext.latestText } : {}),
      elapsedLabel: createdMs > 0 ? durationLabel((isLive ? now : updatedMs) - createdMs) : '',
    });
  }

  const isParentTurnSettled =
    view.turnStatus === 'TURN_STATUS_COMPLETED' ||
    view.turnStatus === 'TURN_STATUS_ABORTED' ||
    view.turnStatus === 'TURN_STATUS_FAILED';

  for (const item of view.items) {
    if (item.kind !== 'tool_call') continue;
    const name = item.toolName.toLowerCase();
    const hint = item.activity.target;
    const isSubSessionTool =
      item.activity.verb === 'subsession' ||
      /(?:^|\.|__|:)(?:spawn_subsession|create_subsession|create_sub_session|sub_session)$/.test(
        name,
      );
    const isSubagentTool =
      isSubSessionTool ||
      item.activity.verb === 'subagent' ||
      Boolean(item.linkedSubagentId) ||
      /(?:^|\.|__|:)(?:invoke_subagent|spawn_agent|codebase_investigator|subagent|sub_agent|agent|task)$/.test(
        name,
      );
    if (isSubagentTool) {
      const result = toolArgs(item.output);
      const nestedSub =
        result.subsession && typeof result.subsession === 'object'
          ? (result.subsession as Record<string, unknown>)
          : result.session && typeof result.session === 'object'
            ? (result.session as Record<string, unknown>)
            : null;
      const rawChildId = [
        item.linkedSubagentId,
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
        externalByParentToolCallId.get(item.toolCallId),
      ].find((id): id is string => typeof id === 'string' && id.trim().length > 0);
      const childId = rawChildId?.trim();
      const key = childId ?? item.id;
      const linked = subAgents.get(key);
      const args = toolArgs(item.inputJson);
      const subMeta = item.activity.subagent;
      const roleCandidate =
        subMeta?.role ||
        (typeof args.Role === 'string' ? args.Role : '') ||
        (typeof args.role === 'string' ? args.role : '') ||
        (typeof args.title === 'string' ? args.title : '') ||
        (typeof args.Title === 'string' ? args.Title : '') ||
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
        subAgents.set(key, {
          ...linked,
          role: mergedRole,
          ...(agentType ? { agentType } : {}),
          ...(mergedPurpose ? { spawnPurpose: mergedPurpose } : {}),
          hint: linked.latestActivity || mergedPurpose || linked.hint,
          status: approvals.has(item.toolCallId) ? 'approval' : linked.status,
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
          const isAsyncSpawnTool =
            /(?:^|\.|__|:)(?:invoke_subagent|spawn_agent|spawn_subsession|create_subsession|create_sub_session)$/.test(
              name,
            );
          const derivedStatus: LiveSubAgentItem['status'] = approvals.has(item.toolCallId)
            ? 'approval'
            : item.isError
              ? 'failed'
              : item.status === 'running'
                ? 'running'
                : childId && isAsyncSpawnTool && !isParentTurnSettled
                  ? 'running'
                  : 'done';
          subAgents.set(key, {
            id: key,
            sessionId: isSubSessionTool ? childId || linked?.sessionId : linked?.sessionId,
            kind: isSubSessionTool ? 'subsession' : 'tool_delegate',
            ...(isSubSessionTool ? { isSubSession: true } : {}),
            role: linked?.role || cleanRole || (isSubSessionTool ? '子会话' : '子代理'),
            ...(agentType ? { agentType } : {}),
            status: derivedStatus,
            hint: promptText || hint,
            ...(promptText ? { spawnPurpose: promptText } : {}),
            elapsedLabel: durationLabel(item.durationMs ?? now - item.timestampUnixMs),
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
    if (item.status === 'completed' && !item.isError && /(?:^|\.|__|:)manage_subagents$/.test(name)) {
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

    for (const path of artifactPaths(item, name)) {
      const kind = artifactKind(path);
      if (!kind) continue;
      const normalizedPath = path.trim().replaceAll('\\', '/').replace(/^\.\//, '');
      const root = effectiveCwd.replaceAll('\\', '/').replace(/\/$/, '');
      const relativePath = root && normalizedPath.startsWith(`${root}/`)
        ? normalizedPath.slice(root.length + 1) : normalizedPath;
      deliverables.delete(relativePath);
      deliverables.set(relativePath, {
        id: relativePath,
        kind,
        title: relativePath.split('/').pop() || relativePath,
        relativePath,
        sizeLabel: '',
        createdAtLabel: dateLabel(item.timestampUnixMs),
      });
    }
  }

  const terminals = (input.tasks ?? []).flatMap((task): LiveTerminalItem[] => {
    const running = task.status === 'TASK_STATUS_RUNNING';
    if (!running && task.status !== 'TASK_STATUS_EXITED' && task.status !== 'TASK_STATUS_KILLED' && task.status !== 'TASK_STATUS_FAILED') return [];
    if (task.scope !== 'TASK_SCOPE_WORKSPACE' && task.scope !== 'TASK_SCOPE_SESSION') return [];
    const user = task.scope === 'TASK_SCOPE_WORKSPACE';
    if (user ? task.workspaceRoot !== (input.taskWorkspaceRoot ?? workspaceRoot) : !activeSessionId || task.sessionId !== activeSessionId) return [];
    const detected = input.detectedLocalUrls?.[task.taskId];
    const previewPort = running ? extractPreviewPortFromCommand(detected || task.command) : undefined;
    const created = Number(task.createdUnixMs);
    const end = running ? now : Number(task.updatedUnixMs);
    return [{
      taskId: task.taskId,
      scope: user ? 'user' : 'agent',
      title: task.title || task.command || 'Shell',
      command: task.command,
      projectName: extractProjectName(task.workspaceRoot || workspaceRoot),
      uptimeLabel: created > 0 ? durationLabel(end - created) : '',
      createdUnixMs: created || undefined,
      running,
      outcome: running ? undefined : task.status === 'TASK_STATUS_KILLED' ? 'cancelled'
        : task.status === 'TASK_STATUS_FAILED' || task.exitCode !== 0 ? 'failed' : 'done',
      exitCode: task.status === 'TASK_STATUS_EXITED' ? task.exitCode : undefined,
      previewPort,
      previewUrl: previewPort ? detected || `http://localhost:${previewPort}` : undefined,
    }];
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
    deliverables: [...deliverables.values()].reverse(),
    pluginStatuses: input.boardStatusItems ?? [],
  };
}
