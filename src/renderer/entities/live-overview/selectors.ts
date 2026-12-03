import type {
  BackgroundTaskSummary__Output,
  GetGitStatusResponse__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import type { PluginBoardStatusItemDto } from '@shared/types/plugin';
import type { SessionViewState, ToolCallTimelineItem } from '@/entities/timeline/types';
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
  readonly previewPort?: string;
  readonly previewUrl?: string;
}

export interface LiveSubAgentItem {
  readonly id: string;
  readonly sessionId?: string;
  readonly role: string;
  readonly status: 'running' | 'approval' | 'done' | 'failed';
  readonly hint: string;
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
  const subAgents = new Map<string, LiveSubAgentItem>();
  const watchers = new Map((input.watchers ?? []).map((watcher) => [watcher.id, watcher]));
  const deliverables = new Map<string, LiveDeliverableItem>();

  for (const child of input.sessions ?? []) {
    if (!activeSessionId || child.parentSessionId !== activeSessionId) continue;
    const running = child.turnStatus === 'TURN_STATUS_RUNNING';
    subAgents.set(child.sessionId, {
      id: child.sessionId,
      sessionId: child.sessionId,
      role: child.title || '子会话',
      status: input.pendingApprovalBySession?.[child.sessionId] ? 'approval'
        : running ? 'running' : child.turnStatus === 'TURN_STATUS_FAILED' ? 'failed' : 'done',
      hint: child.modelId,
      elapsedLabel: durationLabel((running ? now : Number(child.updatedUnixMs)) - Number(child.createdUnixMs)),
    });
  }

  for (const item of view.items) {
    if (item.kind !== 'tool_call') continue;
    const name = item.toolName.toLowerCase();
    const hint = item.activity.target;
    if (/(?:^|\.|__)(?:spawn_agent|subagent|sub_agent|sub_session|create_subsession|create_sub_session|agent|task)$/.test(name)) {
      const result = toolArgs(item.output);
      const childId = [result.sessionId, result.session_id, result.agentId, result.agent_id]
        .find((id): id is string => typeof id === 'string' && id.length > 0);
      const key = childId ?? item.id;
      const linked = subAgents.get(key);
      const args = toolArgs(item.inputJson);
      const role = typeof args.role === 'string' ? args.role : args.agent_type;
      if (!linked || approvals.has(item.toolCallId)) subAgents.set(key, {
        id: key,
        sessionId: linked?.sessionId,
        role: linked?.role || (typeof role === 'string' && role ? role : item.toolName),
        status: approvals.has(item.toolCallId) ? 'approval'
          : item.isError ? 'failed'
          : item.status === 'running' || (childId && /(?:^|\.|__)spawn_agent$/.test(name)) ? 'running' : 'done',
        hint,
        elapsedLabel: durationLabel(item.durationMs ?? now - item.timestampUnixMs),
      });
    }
    if (item.status === 'completed' && !item.isError && /(?:^|\.|__)wait_agent$/.test(name)) {
      const { status } = toolArgs(item.output);
      if (status && typeof status === 'object') {
        for (const [childId, result] of Object.entries(status)) {
          const child = subAgents.get(childId);
          if (!child || child.sessionId || !result || typeof result !== 'object') continue;
          if ('completed' in result || 'shutdown' in result) subAgents.set(childId, { ...child, status: 'done' });
          if ('errored' in result || 'failed' in result) subAgents.set(childId, { ...child, status: 'failed' });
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
    if (task.status !== 'TASK_STATUS_RUNNING') return [];
    if (task.scope !== 'TASK_SCOPE_WORKSPACE' && task.scope !== 'TASK_SCOPE_SESSION') return [];
    const user = task.scope === 'TASK_SCOPE_WORKSPACE';
    if (user ? task.workspaceRoot !== (input.taskWorkspaceRoot ?? workspaceRoot) : !activeSessionId || task.sessionId !== activeSessionId) return [];
    const detected = input.detectedLocalUrls?.[task.taskId];
    const previewPort = extractPreviewPortFromCommand(detected || task.command);
    return [{
      taskId: task.taskId,
      scope: user ? 'user' : 'agent',
      title: task.title || task.command || 'Shell',
      command: task.command,
      uptimeLabel: Number(task.createdUnixMs) > 0 ? durationLabel(now - Number(task.createdUnixMs)) : '',
      createdUnixMs: Number(task.createdUnixMs) || undefined,
      running: true,
      previewPort,
      previewUrl: detected || (previewPort ? `http://localhost:${previewPort}` : undefined),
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
      tokensLabel: usage ? `${usage.inputTokens.toLocaleString('zh-CN')} 入 / ${usage.outputTokens.toLocaleString('zh-CN')} 出` : '',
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
