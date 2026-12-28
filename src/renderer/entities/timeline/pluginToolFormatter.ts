/**
 * `[Renderer]` 插件工具调用时间线步骤语义美化器（`verdor-github` 全量 15 工具 + 通用 `plugin__*` 兜底）。
 *
 * @remarks
 * 将 `plugin__verdor-github__*`、`mcp__verdor-core__plugin__verdor-github__*`、
 * `call_mcp_tool(ToolName: "plugin__...")` 等异构工具名收敛为自然双语动词、简洁实体摘要与
 * 中性 Lucide 图标标识，杜绝原始 `plugin__` 工程黑话裸露到聊天时间线（`spec/0007`、`design/0052`）。
 */

import { readStringField, safeParseJson, type JsonRecord } from './diff-parser';
import { tChat, type ActivityStepMeta, type PluginToolIconKind } from './types';

// ==============================
// 导出插件工具步骤识别与格式化入口
// ==============================

interface ParsedPluginToolInvocation {
  readonly pluginId: string;
  readonly toolName: string;
  readonly args: JsonRecord | null;
}

const DIRECT_PLUGIN_TOOL_RE = /^(?:mcp__[^_]+(?:-[^_]+)*__)?plugin__([a-z0-9][a-z0-9._-]*)__([a-z0-9][a-z0-9._-]*)$/i;
const MCP_WRAPPER_TOOLS = new Set(['call_mcp_tool', 'use_mcp_tool', 'mcp_call']);

function extractNestedArgsRecord(input: JsonRecord | null): JsonRecord | null {
  if (!input) return null;
  for (const key of ['Arguments', 'arguments', 'args', 'params', 'input']) {
    const raw = input[key];
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return raw as JsonRecord;
    }
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = safeParseJson(raw);
      if (parsed) return parsed;
    }
  }
  return input;
}

/**
 * 识别工具调用是否归属扩展插件工具，并解包出 `(pluginId, toolName, args)`。
 */
export function parsePluginToolInvocation(
  rawToolName: string,
  input: JsonRecord | null,
): ParsedPluginToolInvocation | null {
  const cleaned = (rawToolName || '').trim();
  if (!cleaned) return null;

  const direct = DIRECT_PLUGIN_TOOL_RE.exec(cleaned);
  if (direct) {
    return {
      pluginId: direct[1]!.toLowerCase(),
      toolName: direct[2]!.toLowerCase(),
      args: input,
    };
  }

  const baseName = cleaned.toLowerCase().replace(/^.*__/, '');
  if (MCP_WRAPPER_TOOLS.has(baseName) && input) {
    const wrappedName = readStringField(input, ['ToolName', 'tool_name', 'toolName', 'name']);
    const wrappedMatch = DIRECT_PLUGIN_TOOL_RE.exec(wrappedName.trim());
    if (wrappedMatch) {
      return {
        pluginId: wrappedMatch[1]!.toLowerCase(),
        toolName: wrappedMatch[2]!.toLowerCase(),
        args: extractNestedArgsRecord(input),
      };
    }
  }

  return null;
}

/**
 * 将插件工具调用归类为带双语动词、简洁目标与中性图标的 {@link ActivityStepMeta}；非插件工具返回 `null`。
 */
export function classifyPluginToolStep(
  rawToolName: string,
  input: JsonRecord | null,
): ActivityStepMeta | null {
  const parsed = parsePluginToolInvocation(rawToolName, input);
  if (!parsed) return null;

  if (parsed.pluginId === 'verdor-github') {
    return formatGitHubPluginTool(parsed.toolName, parsed.args);
  }

  return formatGenericPluginTool(parsed.pluginId, parsed.toolName, parsed.args);
}

// ==============================
// 私有 GitHub 15 工具与通用插件格式化辅助
// ==============================

function buildPluginVerbMeta(
  verbI18nKey: string,
  target: string,
  pluginToolIcon: PluginToolIconKind,
): ActivityStepMeta {
  return {
    verb: 'tool',
    verbI18nKey,
    verbLabel: {
      active: tChat(`${verbI18nKey}.active`),
      done: tChat(`${verbI18nKey}.done`),
    },
    pluginToolIcon,
    target,
  };
}

function readPositiveIntField(input: JsonRecord | null, keys: readonly string[]): number | null {
  if (!input) return null;
  for (const key of keys) {
    const raw = input[key];
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      return Math.floor(raw);
    }
    if (typeof raw === 'string' && raw.trim()) {
      const n = Number.parseInt(raw.trim().replace(/^#/, ''), 10);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  return null;
}

function formatRepoSlug(input: JsonRecord | null): string {
  const owner = readStringField(input, ['owner', 'Owner']);
  const repo = readStringField(input, ['repo', 'Repo', 'repository']);
  if (repo.includes('/')) return repo;
  if (owner && repo) return `${owner}/${repo}`;
  return repo || owner || '';
}

function compactText(raw: string, maxLen = 56): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function joinParts(parts: readonly (string | undefined | null)[]): string {
  return parts.map((p) => (p ?? '').trim()).filter(Boolean).join(' · ');
}

function formatRepoNumberTarget(repo: string, num: number | null, extra?: string): string {
  const base =
    repo && num !== null
      ? `${repo} #${num}`
      : num !== null
        ? `#${num}`
        : repo;
  return joinParts([base, extra]);
}

function extractGhTokens(input: JsonRecord | null): string[] {
  if (!input) return [];
  const rawArgs = input.args;
  if (Array.isArray(rawArgs) && rawArgs.length > 0) {
    const tokens = rawArgs
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean);
    return tokens[0]?.toLowerCase() === 'gh' ? tokens.slice(1) : tokens;
  }
  const cmd = readStringField(input, ['command', 'Command', 'cmd']);
  if (!cmd) return [];
  const tokens = cmd.trim().split(/\s+/).filter(Boolean);
  return tokens[0]?.toLowerCase() === 'gh' ? tokens.slice(1) : tokens;
}

function formatGitHubCliTool(input: JsonRecord | null): ActivityStepMeta {
  const repo = formatRepoSlug(input);
  const tokens = extractGhTokens(input);
  const cmdDisplay = compactText(tokens.join(' '), 64);
  const first = (tokens[0] ?? '').toLowerCase();
  const second = (tokens[1] ?? '').toLowerCase();

  // 提取紧跟子命令后的正整数编号（如 `pr view 251` / `issue view 42`）
  const firstNumToken = tokens.slice(2).find((tok) => /^#?[1-9]\d*$/.test(tok));
  const parsedNum = firstNumToken ? Number.parseInt(firstNumToken.replace(/^#/, ''), 10) : null;

  if (first === 'check' || first === 'checks' || first === 'run' || (first === 'pr' && second === 'checks')) {
    return buildPluginVerbMeta(
      'activity.pluginVerbs.githubChecks',
      formatRepoNumberTarget(repo, parsedNum, parsedNum === null ? cmdDisplay : undefined) || 'GitHub',
      'shield-check',
    );
  }
  if (first === 'pr') {
    if (second === 'list') {
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubPrList',
        joinParts([repo, tokens.slice(2).join(' ') ? compactText(tokens.slice(2).join(' '), 40) : undefined]) || 'GitHub',
        'git-pull-request',
      );
    }
    if (second === 'diff') {
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubPrDiff',
        formatRepoNumberTarget(repo, parsedNum) || cmdDisplay || 'GitHub',
        'git-pull-request',
      );
    }
    if (second === 'create') {
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubCreatePr',
        joinParts([repo, compactText(tokens.slice(2).join(' '), 44)]) || 'GitHub',
        'git-pull-request',
      );
    }
    if (second === 'comment') {
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubComment',
        formatRepoNumberTarget(repo, parsedNum) || cmdDisplay || 'GitHub',
        'message-square',
      );
    }
    return buildPluginVerbMeta(
      'activity.pluginVerbs.githubPrView',
      formatRepoNumberTarget(repo, parsedNum, parsedNum === null ? cmdDisplay : undefined) || 'GitHub',
      'git-pull-request',
    );
  }
  if (first === 'issue') {
    if (second === 'list') {
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubIssueList',
        joinParts([repo, tokens.slice(2).join(' ') ? compactText(tokens.slice(2).join(' '), 40) : undefined]) || 'GitHub',
        'circle-dot',
      );
    }
    if (second === 'create') {
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubCreateIssue',
        joinParts([repo, compactText(tokens.slice(2).join(' '), 44)]) || 'GitHub',
        'circle-dot',
      );
    }
    if (second === 'comment') {
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubComment',
        formatRepoNumberTarget(repo, parsedNum) || cmdDisplay || 'GitHub',
        'message-square',
      );
    }
    return buildPluginVerbMeta(
      'activity.pluginVerbs.githubIssueView',
      formatRepoNumberTarget(repo, parsedNum, parsedNum === null ? cmdDisplay : undefined) || 'GitHub',
      'circle-dot',
    );
  }

  return buildPluginVerbMeta(
    'activity.pluginVerbs.githubCli',
    joinParts([repo, cmdDisplay ? `gh ${cmdDisplay}` : undefined]) || 'GitHub',
    'git-branch',
  );
}

function formatGitHubPluginTool(toolName: string, input: JsonRecord | null): ActivityStepMeta {
  const repo = formatRepoSlug(input);
  const num = readPositiveIntField(input, ['number', 'Number', 'pr', 'issue']);
  const path = readStringField(input, ['path', 'Path', 'filePath', 'file_path']);
  const state = readStringField(input, ['state', 'State']);
  const title = compactText(readStringField(input, ['title', 'Title']), 48);

  switch (toolName) {
    case 'get_pull_request':
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubPrView',
        formatRepoNumberTarget(repo, num) || 'GitHub',
        'git-pull-request',
      );
    case 'list_pull_requests': {
      const head = readStringField(input, ['head', 'branch']);
      const author = readStringField(input, ['author']);
      const filter = joinParts([state, head, author ? `@${author.replace(/^@/, '')}` : '']);
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubPrList',
        joinParts([repo, filter]) || 'GitHub',
        'git-pull-request',
      );
    }
    case 'get_pull_request_files':
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubPrFiles',
        formatRepoNumberTarget(repo, num) || 'GitHub',
        'git-pull-request',
      );
    case 'get_pull_request_diff':
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubPrDiff',
        formatRepoNumberTarget(repo, num, path) || 'GitHub',
        'git-pull-request',
      );
    case 'get_commit_changes': {
      const sha = readStringField(input, ['sha', 'SHA', 'commit', 'ref']);
      const shortSha = sha ? `@${sha.slice(0, 7)}` : '@HEAD';
      const headPart = repo ? `${repo} ${shortSha}` : shortSha;
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubCommitView',
        joinParts([headPart, path]) || 'GitHub',
        'git-commit-horizontal',
      );
    }
    case 'list_repo_commits': {
      const branch = readStringField(input, ['branch', 'ref']);
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubCommitList',
        joinParts([repo, branch]) || 'GitHub',
        'git-commit-horizontal',
      );
    }
    case 'get_issue':
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubIssueView',
        formatRepoNumberTarget(repo, num) || 'GitHub',
        'circle-dot',
      );
    case 'list_issues':
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubIssueList',
        joinParts([repo, state]) || 'GitHub',
        'circle-dot',
      );
    case 'get_pr_checks': {
      const ref = readStringField(input, ['ref', 'branch', 'sha']);
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubChecks',
        formatRepoNumberTarget(repo, num, ref ? ref.slice(0, 24) : undefined) || 'GitHub',
        'shield-check',
      );
    }
    case 'inspect_repo_git': {
      const mountId = readStringField(input, ['mountId', 'mount_id']);
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubInspectRepo',
        joinParts([repo || mountId, path]) || 'GitHub',
        'git-branch',
      );
    }
    case 'comment_issue_or_pr':
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubComment',
        formatRepoNumberTarget(repo, num) || 'GitHub',
        'message-square',
      );
    case 'review_pull_request_line': {
      const line = readPositiveIntField(input, ['line', 'Line']);
      const loc = path && line ? `${path}:L${line}` : path;
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubReviewLine',
        formatRepoNumberTarget(repo, num, loc) || 'GitHub',
        'message-square',
      );
    }
    case 'create_issue':
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubCreateIssue',
        joinParts([repo, title]) || 'GitHub',
        'circle-dot',
      );
    case 'create_pull_request':
      return buildPluginVerbMeta(
        'activity.pluginVerbs.githubCreatePr',
        joinParts([repo, title]) || 'GitHub',
        'git-pull-request',
      );
    case 'gh':
      return formatGitHubCliTool(input);
    default:
      return formatGenericPluginTool('verdor-github', toolName, input);
  }
}

function humanizePluginName(pluginId: string): string {
  const cleaned = pluginId.replace(/^verdor[-_]/i, '').trim() || pluginId;
  return cleaned
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function humanizeToolAction(toolName: string): string {
  return toolName.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function formatGenericPluginTool(
  pluginId: string,
  toolName: string,
  input: JsonRecord | null,
): ActivityStepMeta {
  const displayPlugin = humanizePluginName(pluginId);
  const actionLabel = humanizeToolAction(toolName);
  const hint = compactText(
    readStringField(input, ['title', 'query', 'name', 'id', 'path', 'repo', 'url']),
    40,
  );
  const target = joinParts([displayPlugin, actionLabel, hint]);
  return buildPluginVerbMeta('activity.pluginVerbs.generic', target || displayPlugin, 'puzzle');
}
