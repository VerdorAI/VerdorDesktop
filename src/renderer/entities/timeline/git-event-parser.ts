/**
 * `[Renderer]` 时间线 Git 专项事件（Commit / Push / 仓库与 Worktree 切换）解析模块。
 *
 * @remarks
 * 本模块属于时间线分类子系统内部模块，从专用 Git 工具或 Shell 命令执行结果中识别并提取
 * 结构化的 {@link GitEventMetadata} 元数据供 `classifier` 与时间线渲染组件使用。
 */

import {
  extractRepoNameFromPath,
  readNumberField,
  readStringField,
  safeParseJson,
  type JsonRecord,
} from './diff-parser';
import {
  tChat,
  type GitCommitBatchEntry,
  GitCommitFileEntry,
  GitCommitMetadata,
  GitEventMetadata,
  GitInlinePushSummary,
  GitProgressStage,
  GitPushCommitEntry,
  GitPushMetadata,
  GitPushRefKind,
  GitPushTargetEntry,
  GitSwitchRepoMetadata,
  RepoContext,
  ToolCallTimelineItem,
} from './types';

// ==============================
// 内部 Git 专项事件检测入口（@internal）
// ==============================

const GIT_COMMIT_CMD_RE = /\bgit\s+(?:-C\s+(?:"[^"]+"|'[^']+'|\S+)\s+)?commit\b/;
const GIT_PUSH_CMD_RE = /\bgit\s+(?:-C\s+(?:"[^"]+"|'[^']+'|\S+)\s+)?push\b/;
const GIT_SWITCH_CMD_RE =
  /\bgit\s+(?:-C\s+(?:"[^"]+"|'[^']+'|\S+)\s+)?(?:switch|checkout|worktree\s+add)\b/;

const GIT_EXECUTABLE_RE = /(?:^|[\\/])git(?:\.exe)?$/i;
const SHELL_EXECUTABLE_RE = /(?:^|[\\/])(?:sh|bash|zsh|dash|ksh)(?:\.exe)?$/i;
const SHELL_ENV_ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
const SHELL_REDIRECT_PREFIX_RE = /^(?:\d+)?(?:>>?|<<?|<&|>&|&>)/;
const SHELL_CONTROL_WORDS = new Set(['if', 'then', 'elif', 'else', 'do', 'while', 'until', '!']);

/**
 * 判断工具名称是否属于专用 Git 工具（如 `git_status`、`git.diff`、`mcp__git__log`），
 * 严格排除 `github_*` 等仅含前缀子串的非 Git 工具。
 */
export function isGitToolName(toolName: string): boolean {
  const normalized = (toolName || '').trim().toLowerCase();
  if (!normalized) return false;
  if (normalized.startsWith('mcp__git__')) return true;
  if (normalized.endsWith('_git_commit') || normalized.endsWith('_git_push')) return true;

  const afterMcp = normalized.includes('__')
    ? normalized.slice(normalized.lastIndexOf('__') + 2)
    : normalized;
  if (/^git(?:$|[_.:-][a-z0-9])/.test(afterMcp)) return true;

  const slashIdx = afterMcp.lastIndexOf('/');
  if (slashIdx >= 0) {
    const tail = afterMcp.slice(slashIdx + 1);
    if (/^git(?:$|[_.:-][a-z0-9])/.test(tail)) return true;
  }
  return false;
}

/**
 * 将 Shell 命令行按真实语法边界切分为简单命令片段（跳过引号内容与 `#` 注释）。
 */
function splitShellSimpleCommands(command: string): string[] {
  const segments: string[] = [];
  let buf = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!;
    if (quote === "'") {
      buf += ch;
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      buf += ch;
      if (ch === '\\' && i + 1 < command.length) {
        i += 1;
        buf += command[i]!;
        continue;
      }
      if (ch === '"') quote = null;
      continue;
    }
    if (ch === '\\' && i + 1 < command.length) {
      buf += ch + command[i + 1]!;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === '#' && (buf.length === 0 || /\s$/.test(buf))) {
      while (i < command.length && command[i] !== '\n') {
        i += 1;
      }
      if (buf.trim()) segments.push(buf);
      buf = '';
      continue;
    }
    if (
      ch === '\n' ||
      ch === ';' ||
      ch === '|' ||
      ch === '&' ||
      ch === '(' ||
      ch === ')' ||
      ch === '{' ||
      ch === '}'
    ) {
      if (buf.trim()) segments.push(buf);
      buf = '';
      if ((ch === '&' && command[i + 1] === '&') || (ch === '|' && command[i + 1] === '|')) {
        i += 1;
      }
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) segments.push(buf);
  return segments;
}

/**
 * 将单条简单命令切分为词元并剥离外层成对引号。
 */
function tokenizeSimpleShellSegment(segment: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let hasToken = false;
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i]!;
    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }
    if (quote === '"') {
      if (ch === '\\' && i + 1 < segment.length) {
        i += 1;
        current += segment[i]!;
      } else if (ch === '"') {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }
    if (ch === '\\' && i + 1 < segment.length) {
      i += 1;
      current += segment[i]!;
      hasToken = true;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }
  if (hasToken) tokens.push(current);
  return tokens;
}

/**
 * 判断一条 Shell 命令是否在真实命令执行位置调用了 `git` 可执行程序（`BUG 0146`）。
 *
 * @remarks
 * - 支持 `git status`、`git diff`、`git log`、`git -C <dir> ...`、`cd repo && git ...`、
 *   环境变量前缀（`GIT_PAGER=cat git ...`）、`env` / `command` / `sudo` / `timeout` / `time` 包装，
 *   以及 `sh -c "git ..."` / `zsh -lc "git ..."` 壳层调用；
 * - 严格排除仅在参数、引号文本、路径或注释中提及 `git` 的非 Git 命令（如 `echo "git status"`、
 *   `grep git`、`cat .gitignore`、`gh pr list`、`command -v git`、`pnpm test git.test.ts`）。
 */
export function isGitShellCommand(command: string, depth = 0): boolean {
  if (!command || depth > 2) return false;
  const segments = splitShellSimpleCommands(command);

  for (const segment of segments) {
    const tokens = tokenizeSimpleShellSegment(segment);
    let idx = 0;

    while (idx < tokens.length) {
      const tok = tokens[idx]!;
      if (!tok) {
        idx += 1;
        continue;
      }
      if (SHELL_CONTROL_WORDS.has(tok) || SHELL_ENV_ASSIGN_RE.test(tok)) {
        idx += 1;
        continue;
      }
      if (SHELL_REDIRECT_PREFIX_RE.test(tok)) {
        const stripped = tok.replace(SHELL_REDIRECT_PREFIX_RE, '');
        idx += stripped.length > 0 ? 1 : 2;
        continue;
      }

      if (tok === 'nohup') {
        idx += 1;
        continue;
      }
      if (tok === 'time') {
        idx += 1;
        if (tokens[idx] === '-p') idx += 1;
        continue;
      }
      if (tok === 'exec') {
        idx += 1;
        while (idx < tokens.length && tokens[idx]!.startsWith('-')) {
          const flag = tokens[idx]!;
          idx += flag === '-a' ? 2 : 1;
        }
        continue;
      }
      if (tok === 'command') {
        idx += 1;
        let isLookupOnly = false;
        while (idx < tokens.length && tokens[idx]!.startsWith('-')) {
          const flag = tokens[idx]!;
          if (flag === '--') {
            idx += 1;
            break;
          }
          if (flag.includes('v') || flag.includes('V')) {
            isLookupOnly = true;
            break;
          }
          idx += 1;
        }
        if (isLookupOnly) {
          idx = tokens.length;
          break;
        }
        continue;
      }
      if (tok === 'env') {
        idx += 1;
        while (idx < tokens.length) {
          const arg = tokens[idx]!;
          if (arg === '--') {
            idx += 1;
            break;
          }
          if (arg === '-u' || arg === '-C' || arg === '--unset' || arg === '--chdir') {
            idx += 2;
            continue;
          }
          if (arg.startsWith('-') || SHELL_ENV_ASSIGN_RE.test(arg)) {
            idx += 1;
            continue;
          }
          break;
        }
        continue;
      }
      if (tok === 'sudo') {
        idx += 1;
        while (idx < tokens.length && tokens[idx]!.startsWith('-')) {
          const flag = tokens[idx]!;
          if (flag === '--') {
            idx += 1;
            break;
          }
          idx += flag === '-u' || flag === '-g' || flag === '-C' || flag === '-h' || flag === '-p' ? 2 : 1;
        }
        continue;
      }
      if (tok === 'nice') {
        idx += 1;
        if (tokens[idx] === '-n') {
          idx += 2;
        } else if (tokens[idx] && /^-\d+$/.test(tokens[idx]!)) {
          idx += 1;
        }
        continue;
      }
      if (tok === 'timeout') {
        idx += 1;
        while (idx < tokens.length && tokens[idx]!.startsWith('-')) {
          const flag = tokens[idx]!;
          if (flag === '--') {
            idx += 1;
            break;
          }
          idx += flag === '-k' || flag === '-s' ? 2 : 1;
        }
        // 跳过时长参数（如 `30`、`30s`）
        if (idx < tokens.length) idx += 1;
        continue;
      }

      if (GIT_EXECUTABLE_RE.test(tok)) {
        return true;
      }

      if (SHELL_EXECUTABLE_RE.test(tok)) {
        for (let j = idx + 1; j < tokens.length; j += 1) {
          const flag = tokens[j]!;
          if (flag === '--') break;
          if (/^-[a-zA-Z]*c$/.test(flag) && j + 1 < tokens.length) {
            if (isGitShellCommand(tokens[j + 1]!, depth + 1)) {
              return true;
            }
            break;
          }
          if (!flag.startsWith('-')) break;
        }
      }
      break;
    }
  }

  return false;
}

/**
 * 判断时间线工具调用条目是否属于 Git 操作（含 commit/push/switch 里程碑与常规 `git status`/`git diff` 等）。
 */
export function isGitToolCall(node: ToolCallTimelineItem): boolean {
  if (
    node.gitEvent ||
    node.activity.verb === 'git_commit' ||
    node.activity.verb === 'git_push' ||
    node.activity.verb === 'git_switch_repo'
  ) {
    return true;
  }
  if (isGitToolName(node.toolName)) {
    return true;
  }
  if (node.activity.verb !== 'exec') {
    return false;
  }
  const targetCmd = (node.activity.target || '').trim();
  if (
    targetCmd &&
    targetCmd.toLowerCase() !== (node.toolName || '').trim().toLowerCase() &&
    isGitShellCommand(targetCmd)
  ) {
    return true;
  }
  const parsed = safeParseJson(node.inputJson);
  const inputCmd = readStringField(parsed, ['command', 'cmd', 'CommandLine', 'script']);
  return Boolean(inputCmd && isGitShellCommand(inputCmd));
}

/**
 * 检测一次工具调用是否属于 `git_commit`、`git_push` 或 `git_switch_repo` 专项事件。
 *
 * @internal
 * @param normalizedToolName - 小写且去除首尾空白后的工具名
 * @param input - 解析后的工具入参 JSON 对象
 * @param command - 从入参提取的待执行命令行文本
 * @param output - 工具累计标准输出文本
 * @param prevRepoContext - 上一步骤继承的仓库上下文，用于补齐缺失的源仓库/分支信息
 * @returns 识别到的 {@link GitEventMetadata}；非 Git 专项操作时返回 `null`
 */
export function detectGitEvent(
  normalizedToolName: string,
  input: JsonRecord | null,
  command: string,
  output: string,
  prevRepoContext?: RepoContext | null,
  options?: { readonly isError?: boolean },
): GitEventMetadata | null {
  // 1. 显式声明的 Git 专用工具名称
  if (
    normalizedToolName === 'git_commit' ||
    normalizedToolName === 'git.commit' ||
    normalizedToolName.endsWith('_git_commit')
  ) {
    return {
      kind: 'git_commit',
      commit: parseGitCommit(input, command, output, prevRepoContext, options?.isError),
    };
  }

  if (
    normalizedToolName === 'git_push' ||
    normalizedToolName === 'git.push' ||
    normalizedToolName.endsWith('_git_push')
  ) {
    return {
      kind: 'git_push',
      push: parseGitPush(input, command, output, prevRepoContext, options?.isError),
    };
  }

  if (
    normalizedToolName === 'git_switch_repo' ||
    normalizedToolName === 'switch_repo' ||
    normalizedToolName === 'switch_workspace' ||
    normalizedToolName === 'git_switch' ||
    normalizedToolName === 'git_checkout' ||
    normalizedToolName === 'switch_worktree'
  ) {
    return {
      kind: 'git_switch_repo',
      switchRepo: parseGitSwitchRepo(input, command, output, prevRepoContext),
    };
  }

  // 2. Shell / Exec 命令文本中的 Git 子命令识别
  if (command) {
    if (GIT_COMMIT_CMD_RE.test(command)) {
      return {
        kind: 'git_commit',
        commit: parseGitCommit(input, command, output, prevRepoContext, options?.isError),
      };
    }
    if (GIT_PUSH_CMD_RE.test(command)) {
      return {
        kind: 'git_push',
        push: parseGitPush(input, command, output, prevRepoContext, options?.isError),
      };
    }
    if (GIT_SWITCH_CMD_RE.test(command)) {
      return {
        kind: 'git_switch_repo',
        switchRepo: parseGitSwitchRepo(input, command, output, prevRepoContext),
      };
    }
  }

  // 3. 通过显式 cwd / repo 变更检测到的隐式跨仓库切换
  const explicitRepo = readStringField(input, ['repo', 'repository', 'workspaceRoot', 'cwd']);
  if (explicitRepo && prevRepoContext?.repo) {
    const nextRepoName = extractRealRepoNameFromPath(explicitRepo);
    if (
      nextRepoName &&
      nextRepoName !== prevRepoContext.repo &&
      (normalizedToolName.includes('switch') ||
        normalizedToolName.includes('cd') ||
        /\bcd\s+/.test(command))
    ) {
      return {
        kind: 'git_switch_repo',
        switchRepo: parseGitSwitchRepo(input, command, output, prevRepoContext),
      };
    }
  }

  return null;
}

/**
 * 清洗 Git 命令原始输出，剥离工具包装壳（`Command exited with code ...` / `Command output:`）、
 * 回车刷新中间帧以及已被结构化展示的常规 Git 提交/进度/推送行，仅保留报错或额外附加输出。
 *
 * @internal
 */
export function sanitizeGitCommandOutput(
  output: string,
  gitEvent?: GitEventMetadata | null,
  options?: { readonly isError?: boolean },
): string {
  if (!output || !output.trim()) return '';

  const normalized = output.replace(/\r\n/g, '\n');
  const rawLines = normalized.split('\n');
  const hasCommitMeta = gitEvent?.kind === 'git_commit';
  const hasBatchCommits = Boolean(
    gitEvent?.kind === 'git_commit' && gitEvent.commit.entries && gitEvent.commit.entries.length > 1,
  );
  const hasPushMeta =
    gitEvent?.kind === 'git_push' ||
    (gitEvent?.kind === 'git_commit' &&
      (Boolean(gitEvent.commit.inlinePush) ||
        Boolean(gitEvent.commit.entries?.some((entry) => Boolean(entry.inlinePush)))));
  const shortHash = gitEvent?.kind === 'git_commit' ? gitEvent.commit.shortHash : '';
  const batchShortHashes =
    gitEvent?.kind === 'git_commit' && gitEvent.commit.entries
      ? gitEvent.commit.entries.map((entry) => entry.shortHash).filter(Boolean)
      : [];

  const kept: string[] = [];
  let commitIndex = 0;
  let statsShown = false;
  const hasHeader = hasCommitMeta && COMMIT_HEADER_RE.test(normalized);
  for (const rawLine of rawLines) {
    // 若行内含回车覆盖进度帧（\r），仅保留最后一帧非空片段。
    const segments = rawLine.split('\r');
    let line = '';
    for (let i = segments.length - 1; i >= 0; i -= 1) {
      const candidate = segments[i]?.trim() ?? '';
      if (candidate) {
        line = candidate;
        break;
      }
    }
    if (!line) continue;

    // 剥离命令行执行器自带的外壳提示。
    if (/^Command exited with code \d+\.?$/i.test(line)) continue;
    if (/^Command output:\s*$/i.test(line)) continue;

    if (hasCommitMeta && COMMIT_HEADER_RE.test(line)) {
      commitIndex++;
      statsShown = false;
      if (commitIndex === 1 || hasBatchCommits) continue;
    }
    // 单仓单提交清洗首块；单次命令内多次提交（同仓或多仓批量）均已结构化平铺展示，清洗全部提交块样板并保留外围附加日志。
    if (hasCommitMeta && (hasBatchCommits ? commitIndex >= 1 : commitIndex === (hasHeader ? 1 : 0))) {
      if (!statsShown && COMMIT_STATS_RE.test(line)) {
        statsShown = true;
        continue;
      }
      if (/^(?:create|delete)\s+mode\s+\d+\s+.+$/i.test(line)) continue;
      if (/^rename\s+.+?\s*\(\d+%\)$/i.test(line)) continue;
      // 命令末尾附带的 `git rev-parse --short HEAD` 纯哈希回显行。
      if (
        /^[0-9a-f]{7,40}$/i.test(line) &&
        (!shortHash ||
          line.startsWith(shortHash) ||
          batchShortHashes.some((h) => line.startsWith(h)))
      ) {
        continue;
      }
    }

    if (hasPushMeta || hasCommitMeta) {
      if (isGitProgressOrPushBoilerplateLine(line)) continue;
    }

    if (!options?.isError && hasPushMeta && /^To\s+\S+$/i.test(line)) continue;
    kept.push(line);
  }

  return kept.join('\n').trim();
}

// ==============================
// 私有仓库名称、进度流与变更文件解析辅助
// ==============================

const VIRTUAL_PROJECT_ROOT_RE = /(?:^|\/)(?:\.verdor\/daemon\/)?p\/[0-9a-f]{12,64}$/i;
const VIRTUAL_PROJECT_HASH_RE = /^[0-9a-f]{16,64}$/i;

function isVirtualProjectHashOrRoot(rawPathOrName: string): boolean {
  const normalized = rawPathOrName.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normalized) return true;
  if (VIRTUAL_PROJECT_ROOT_RE.test(normalized)) return true;
  const base = extractRepoNameFromPath(normalized);
  return VIRTUAL_PROJECT_HASH_RE.test(base);
}

function extractRealRepoNameFromPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed || isVirtualProjectHashOrRoot(trimmed)) return '';
  return extractRepoNameFromPath(trimmed);
}

function extractRepoNameFromRemoteUrl(remoteUrl: string): string {
  const cleaned = remoteUrl
    .trim()
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  if (!cleaned) return '';
  // 兼容 `github.com:org/repo` 与 `https://github.com/org/repo` 与 `/abs/path/repo`
  const parts = cleaned.split(/[/:]/).filter(Boolean);
  const candidate = parts[parts.length - 1] ?? '';
  if (!candidate || VIRTUAL_PROJECT_HASH_RE.test(candidate)) return '';
  return candidate;
}

interface CommandGitStep {
  readonly kind: 'commit' | 'push';
  readonly repo?: string;
  readonly remote?: string;
  readonly branch?: string;
  readonly message?: string;
}

function extractPushPositionalTokens(tail: string): string[] {
  const rawTokens = tokenizeSimpleShellSegment(tail);
  const positional: string[] = [];
  for (let i = 0; i < rawTokens.length; i += 1) {
    const tok = rawTokens[i]!;
    if (!tok) continue;
    if (SHELL_REDIRECT_PREFIX_RE.test(tok)) {
      const stripped = tok.replace(SHELL_REDIRECT_PREFIX_RE, '');
      if (stripped.length === 0) i += 1;
      continue;
    }
    if (tok.startsWith('-')) {
      if (tok === '--repo' || tok === '--receive-pack' || tok === '--exec' || tok === '-o' || tok === '--push-option') {
        i += 1;
      }
      continue;
    }
    positional.push(tok);
  }
  return positional;
}

function normalizePushBranchRefspec(rawBranch: string | undefined): string | undefined {
  const trimmed = (rawBranch ?? '').trim();
  if (!trimmed) return undefined;
  const colonIdx = trimmed.lastIndexOf(':');
  const candidate = colonIdx >= 0 ? trimmed.slice(colonIdx + 1) : trimmed;
  return candidate.replace(/^\+/, '').replace(/^refs\/(?:heads|tags)\//, '').trim() || undefined;
}

/** 按复合命令分隔符拆解每条 `git commit` / `git push` 子命令并精准绑定各自的 `-C` 或前序 `cd` 仓库。 */
function extractCommandGitSteps(command: string): CommandGitStep[] {
  if (!command) return [];
  const steps: CommandGitStep[] = [];
  let currentCdRepo = '';
  // 按 && / || / | / ; / 换行分段，保留引号内的内容不拆分
  const segments = splitShellCommandSegments(command);
  for (const rawSeg of segments) {
    const seg = rawSeg.trim().replace(/^[({\s]+/, '').replace(/[)}\s]+$/, '').trim();
    if (!seg) continue;

    const cdMatch = seg.match(/^(?:cd|pushd)\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/);
    if (cdMatch) {
      const dir = cdMatch[1] || cdMatch[2] || cdMatch[3] || '';
      if (dir && !dir.startsWith('-') && !isVirtualProjectHashOrRoot(dir)) {
        const repoName = extractRealRepoNameFromPath(dir);
        if (repoName) currentCdRepo = repoName;
      }
      continue;
    }

    const gitMatch = seg.match(
      /\bgit\s+(?:-C\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))\s+)?(commit|push)\b([\s\S]*)/,
    );
    if (!gitMatch) continue;
    const explicitDir = gitMatch[1] || gitMatch[2] || gitMatch[3] || '';
    const stepRepo = explicitDir
      ? extractRealRepoNameFromPath(explicitDir) || currentCdRepo
      : currentCdRepo;
    const kind = gitMatch[4] as 'commit' | 'push';
    const tail = (gitMatch[5] ?? '').trim();

    if (kind === 'commit') {
      const msgMatch = tail.match(/-m\s+(?:"([^"]+)"|'([^']+)'|(\S+))/);
      const message = msgMatch?.[1] || msgMatch?.[2] || msgMatch?.[3];
      steps.push({
        kind: 'commit',
        ...(stepRepo ? { repo: stepRepo } : {}),
        ...(message ? { message } : {}),
      });
    } else {
      const positionalTokens = extractPushPositionalTokens(tail);
      const branch = normalizePushBranchRefspec(positionalTokens[1]);
      steps.push({
        kind: 'push',
        ...(stepRepo ? { repo: stepRepo } : {}),
        ...(positionalTokens[0] ? { remote: positionalTokens[0] } : {}),
        ...(branch ? { branch } : {}),
      });
    }
  }
  return steps;
}

function splitShellCommandSegments(command: string): string[] {
  const parts: string[] = [];
  let buf = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!;
    if (quote) {
      buf += ch;
      if (ch === quote && command[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === '\n' || ch === ';') {
      parts.push(buf);
      buf = '';
      continue;
    }
    if (ch === '|') {
      parts.push(buf);
      buf = '';
      if (command[i + 1] === '|') i += 1;
      continue;
    }
    if (ch === '&' && command[i + 1] === '&') {
      parts.push(buf);
      buf = '';
      i += 1;
      continue;
    }
    buf += ch;
  }
  if (buf) parts.push(buf);
  return parts;
}

function extractCommandTargetDir(command: string, subCmdPattern: string): string {
  if (!command) return '';

  // 1. 优先匹配首个命中目标子命令的 `git -C <dir>`（避免多仓命令用末仓覆盖首仓）
  const gitCRe = new RegExp(
    `\\bgit\\s+-C\\s+(?:"([^"]+)"|'([^']+)'|([^\\s;&|]+))\\s+${subCmdPattern}`,
    'g',
  );
  for (const match of command.matchAll(gitCRe)) {
    const dir = match[1] || match[2] || match[3] || '';
    if (dir && !isVirtualProjectHashOrRoot(dir)) {
      return dir;
    }
  }

  // 2. 回退匹配命中子命令之前的最近一次 `cd <dir>` 或 `pushd <dir>`
  const subCmdRe = new RegExp(`\\bgit\\s+(?:-C\\s+(?:"[^"]+"|'[^']+'|\\S+)\\s+)?${subCmdPattern}`);
  const subCmdMatch = command.match(subCmdRe);
  const searchPrefix = subCmdMatch?.index !== undefined ? command.slice(0, subCmdMatch.index) : command;
  const cdRe = /(?:^|[;&|]\s*|\s)(?:cd|pushd)\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g;
  let lastCdDir = '';
  for (const match of searchPrefix.matchAll(cdRe)) {
    const dir = match[1] || match[2] || match[3] || '';
    if (dir && !dir.startsWith('-') && !isVirtualProjectHashOrRoot(dir)) {
      lastCdDir = dir;
    }
  }
  return lastCdDir;
}

function resolveRepoName(
  input: JsonRecord | null,
  command: string,
  output: string,
  subCmdPattern: string,
  prevRepoContext?: RepoContext | null,
): string | undefined {
  // 1. 命令内显式 `git -C <dir>` 或 `cd <dir>`
  const cmdDir = extractCommandTargetDir(command, subCmdPattern);
  if (cmdDir) {
    const fromCmd = extractRealRepoNameFromPath(cmdDir);
    if (fromCmd) return fromCmd;
  }

  // 2. 工具入参中的显式仓库名字段（剔除虚拟项目哈希）
  const explicitRepo = readStringField(input, ['repo', 'repository']);
  if (explicitRepo) {
    const cleanExplicit = extractRealRepoNameFromPath(explicitRepo);
    if (cleanExplicit) return cleanExplicit;
  }

  // 3. 输出中的远端仓库 URL（如 `To github.com:VerdorAI/VerdorDocument.git`）
  const remoteMatch = output.match(/^\s*To\s+([^\s]+)\s*$/m);
  if (remoteMatch?.[1]) {
    const fromRemote = extractRepoNameFromRemoteUrl(remoteMatch[1]);
    if (fromRemote) return fromRemote;
  }

  // 4. 工具入参中的目录路径字段（跳过虚拟项目投影根 `p/<hash>`）
  const inputPath = readStringField(input, ['cwd', 'workspaceRoot', 'path', 'directory']);
  if (inputPath) {
    const fromInputPath = extractRealRepoNameFromPath(inputPath);
    if (fromInputPath) return fromInputPath;
  }

  // 5. 上一步骤继承的合法仓库上下文
  if (prevRepoContext?.repo && !VIRTUAL_PROJECT_HASH_RE.test(prevRepoContext.repo)) {
    return prevRepoContext.repo;
  }

  return undefined;
}

function getStageLabel(key: GitProgressStage['key']): string {
  return tChat(`git.stages.${key}`);
}

function normalizeProgressStageKey(rawName: string): GitProgressStage['key'] | null {
  const lower = rawName.trim().toLowerCase();
  if (/^(?:enumerating|.*枚举对象)/.test(lower)) return 'enumerating';
  if (/^(?:counting|.*对象计数)/.test(lower)) return 'counting';
  if (/^(?:compressing|.*压缩对象)/.test(lower)) return 'compressing';
  if (/^(?:writing|.*写入对象)/.test(lower)) return 'writing';
  if (/^(?:resolving|.*处理\s*delta)/.test(lower)) return 'resolving';
  if (/^(?:receiving|.*接收对象)/.test(lower)) return 'receiving';
  if (/^(?:updating|.*更新文件)/.test(lower)) return 'updating';
  if (/^(?:finding|.*查找来源)/.test(lower)) return 'finding';
  return null;
}

function parseGitProgressStages(output: string): {
  stages: GitProgressStage[];
  overallPercent: number;
  transferSummary?: string;
} {
  if (!output) {
    return { stages: [], overallPercent: 0 };
  }

  const flat = output.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const stageOrder: GitProgressStage['key'][] = [];
  const stageMap = new Map<GitProgressStage['key'], GitProgressStage>();

  const upsertStage = (stage: GitProgressStage) => {
    if (!stageMap.has(stage.key)) {
      stageOrder.push(stage.key);
    }
    stageMap.set(stage.key, stage);
  };

  // 先扫描仅数量无百分比的枚举阶段（兼容英文 `Enumerating objects: 10, done.` 与简体中文 `枚举对象中: 1, 完成.`）
  const enumRe = /(?:remote:\s*)?(Enumerating objects|枚举对象中)\s*[:：]\s*(\d+)(?:[,，]\s*(done|完成\.?))?/gi;
  for (const match of flat.matchAll(enumRe)) {
    const total = Number.parseInt(match[2] ?? '0', 10);
    const done = Boolean(match[3]);
    if (!Number.isFinite(total) || total <= 0) continue;
    upsertStage({
      key: 'enumerating',
      label: getStageLabel('enumerating'),
      current: done ? total : 0,
      total,
      percent: done ? 100 : 0,
      done,
    });
  }

  // 再扫描带百分比与分数的进度阶段（同时兼容英文与简体中文 Git 输出）
  const fractionRe =
    /(?:remote:\s*)?(Counting objects|Compressing objects|Writing objects|Resolving deltas|Receiving objects|Updating files|Finding sources|对象计数中|压缩对象中|写入对象中|处理\s*delta\s*中|接收对象中|正在更新文件|更新文件中|查找来源中)\s*[:：]\s*(\d{1,3})%\s*\((\d+)\/(\d+)\)(?:[,，]\s*(?!done\b|completed\b|完成)([^,，\n]+?)(?=(?:[,，]\s*(?:done|completed|完成)|\s*(?:remote:|Counting objects|Compressing objects|Writing objects|Resolving deltas|Receiving objects|Updating files|Finding sources|Enumerating objects|对象计数中|压缩对象中|写入对象中|处理\s*delta\s*中|接收对象中|枚举对象中|Total\b|Delta\b|总共\s*\d+|To\s)|\n|$)))?(?:[,，]\s*(done|completed[^.\n]*|完成\.?))?/gi;

  for (const match of flat.matchAll(fractionRe)) {
    const key = normalizeProgressStageKey(match[1] ?? '');
    if (!key) continue;
    const percent = Math.min(100, Math.max(0, Number.parseInt(match[2] ?? '0', 10)));
    const current = Number.parseInt(match[3] ?? '0', 10);
    const total = Number.parseInt(match[4] ?? '0', 10);
    const rawDetail = (match[5] ?? '').trim();
    const done = Boolean(match[6]) || (percent === 100 && current === total && total > 0);
    const cleanDetail =
      rawDetail && !/^(?:done|completed|完成)/i.test(rawDetail)
        ? rawDetail.replace(/\s*\|\s*/g, ' · ')
        : undefined;

    upsertStage({
      key,
      label: getStageLabel(key),
      current: Number.isFinite(current) ? current : 0,
      total: Number.isFinite(total) ? total : 0,
      percent: Number.isFinite(percent) ? percent : 0,
      done,
      ...(cleanDetail ? { detail: cleanDetail } : {}),
    });
  }

  const stages = stageOrder
    .map((k) => stageMap.get(k))
    .filter((s): s is GitProgressStage => Boolean(s));

  if (stages.length === 0) {
    return { stages: [], overallPercent: 0 };
  }

  // 提取传输体积/速率摘要（优先 Writing / Receiving 的速率详情，其次中英文 Total 对象总数）
  let transferSummary =
    stageMap.get('writing')?.detail || stageMap.get('receiving')?.detail || undefined;
  if (!transferSummary) {
    const totalMatch =
      flat.match(/Total\s+(\d+)\s+\(delta\s+(\d+)\)/i) ??
      flat.match(/总共\s*(\d+)\s*[（(]差异\s*(\d+)[）)]/);
    if (totalMatch?.[1]) {
      transferSummary = tChat('git.objectsCount', { count: totalMatch[1] });
    }
  }

  // 计算单调综合进度（识别 To / range / [new tag] / [new branch] / [deleted] / 中文等价与 up-to-date 视为 100%）
  const hasPushDoneMarker =
    /^\s*To\s+\S+/m.test(flat) ||
    /[0-9a-f]{6,40}\.{2,3}[0-9a-f]{6,40}\s+\S+\s+->\s+\S+/i.test(flat) ||
    /^\s*\*\s*\[(?:new\s+(?:tag|branch)|新标签|新分支)\]\s+\S+\s+->\s+\S+/im.test(flat) ||
    /^\s*-\s*\[(?:deleted|已删除)\]\s+\S+/im.test(flat) ||
    /^\s*(?:Everything up-to-date|一切都是最新的)\s*$/im.test(flat);

  let overallPercent = 0;
  if (hasPushDoneMarker) {
    overallPercent = 100;
  } else {
    const weightedStages: readonly { key: GitProgressStage['key']; weight: number }[] = [
      { key: 'counting', weight: 20 },
      { key: 'compressing', weight: 25 },
      { key: 'writing', weight: 35 },
      { key: 'resolving', weight: 20 },
    ];
    const hasPushWeights = weightedStages.some((w) => stageMap.has(w.key));
    if (hasPushWeights) {
      let sum = 0;
      for (const w of weightedStages) {
        const s = stageMap.get(w.key);
        if (s) {
          sum += (s.percent / 100) * w.weight;
        }
      }
      overallPercent = Math.round(sum);
    } else {
      const avg = stages.reduce((acc, s) => acc + s.percent, 0) / stages.length;
      overallPercent = Math.round(avg);
    }
  }

  return {
    stages,
    overallPercent: Math.min(100, Math.max(0, overallPercent)),
    ...(transferSummary ? { transferSummary } : {}),
  };
}

function isGitProgressOrPushBoilerplateLine(line: string): boolean {
  if (/^(?:remote:\s*)?(?:Enumerating|Counting|Compressing|Writing|Receiving|Updating|Finding)\s+(?:objects|files|sources):/i.test(line)) {
    return true;
  }
  if (/^(?:remote:\s*)?(?:枚举对象中|对象计数中|压缩对象中|写入对象中|接收对象中|正在更新文件|更新文件中|查找来源中|处理\s*delta\s*中)\s*[:：]/i.test(line)) {
    return true;
  }
  if (/^(?:remote:\s*)?Resolving deltas:/i.test(line)) return true;
  if (/^Delta compression using up to \d+ threads?/i.test(line)) return true;
  if (/^使用\s*\d+\s*个线程进行压缩/.test(line)) return true;
  if (/^Total\s+\d+\s+\(delta\s+\d+\)/i.test(line)) return true;
  if (/^总共\s*\d+\s*[（(]差异\s*\d+[）)]/.test(line)) return true;
  if (/^remote:\s*$/i.test(line)) return true;
  if (
    /^(?:\+\s*)?[0-9a-f]{6,40}\.{2,3}[0-9a-f]{6,40}\s+\S+\s+->\s+\S+(?:\s+(?:\(forced update\)|[（(]强制更新[）)]))?$/i.test(
      line,
    )
  ) {
    return true;
  }
  if (/^\*\s*\[(?:new\s+(?:branch|tag)|新分支|新标签)\]\s+\S+\s+->\s+\S+$/i.test(line)) return true;
  if (/^-\s*\[(?:deleted|已删除)\]\s+\S+$/i.test(line)) return true;
  if (/^(?:Everything up-to-date|一切都是最新的)$/i.test(line)) return true;
  if (/^To\s+\S+$/i.test(line)) return true;
  return false;
}

const COMMIT_HEADER_RE = /^[ \t]*\[([^\s\]]+?)(?:[ \t]+\(root-commit\))?[ \t]+([0-9a-f]{6,40})\][ \t]+(.+)$/im;
const COMMIT_STATS_RE = /^[ \t]*(\d+)\s+files?\s+changed(?:,\s*(\d+)\s+insertions?\(\+\))?(?:,\s*(\d+)\s+deletions?\(-\))?/im;

// 命令串可同时包含多次提交、git diff --stat 和发布日志。只把首个提交块归给主卡片。
function commitSection(output: string, header: RegExpExecArray | null): string {
  if (!header) return output;
  const start = header.index + header[0].length;
  const tail = output.slice(start);
  const next = tail.search(COMMIT_HEADER_RE);
  return next === -1 ? tail : tail.slice(0, next);
}

function parseChangedFilesFromCommitOutput(output: string): GitCommitFileEntry[] {
  if (!output) return [];
  const files: GitCommitFileEntry[] = [];
  const seen = new Set<string>();
  const lines = output.replace(/\r\n/g, '\n').split('\n');

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const modeMatch = line.match(/^(create|delete)\s+mode\s+\d+\s+(.+)$/i);
    if (modeMatch) {
      const status = modeMatch[1].toLowerCase() === 'create' ? 'added' : 'deleted';
      const filePath = modeMatch[2].trim();
      if (filePath && !seen.has(filePath)) {
        seen.add(filePath);
        files.push({ status, path: filePath });
      }
      continue;
    }

    const renameMatch = line.match(/^rename\s+(.+?)\s*\(\d+%\)$/i);
    if (renameMatch) {
      const filePath = renameMatch[1].trim();
      if (filePath && !seen.has(filePath)) {
        seen.add(filePath);
        files.push({ status: 'renamed', path: filePath });
      }
    }
  }
  return files;
}

function extractPushRemoteAndBranchFromCommand(command: string): {
  remote?: string;
  branch?: string;
} {
  if (!command) return {};
  const pushMatch = command.match(/\bgit\s+(?:-C\s+(?:"[^"]+"|'[^']+'|\S+)\s+)?push\b([^;&|\n]*)/);
  if (!pushMatch) return {};
  const tail = (pushMatch[1] ?? '').trim();
  const positionalTokens = extractPushPositionalTokens(tail);
  const branch = normalizePushBranchRefspec(positionalTokens[1]);
  return {
    ...(positionalTokens[0] ? { remote: positionalTokens[0] } : {}),
    ...(branch ? { branch } : {}),
  };
}

interface ParsedPushRefUpdate {
  readonly refKind: GitPushRefKind;
  readonly branch: string;
  readonly refRange?: string;
}

interface ParsedPushOutputBlock {
  readonly raw: string;
  readonly remoteUrl?: string;
  readonly repoFromRemote?: string;
  readonly refs: readonly ParsedPushRefUpdate[];
  readonly progress: ReturnType<typeof parseGitProgressStages>;
}

function parsePushRefUpdatesFromBlock(blockText: string): ParsedPushRefUpdate[] {
  const updates: ParsedPushRefUpdate[] = [];
  const lines = blockText.replace(/\r\n/g, '\n').split('\n');
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const newTag = line.match(/^\*\s*\[(?:new tag|新标签)\]\s+\S+\s+->\s+(\S+)$/i);
    if (newTag?.[1]) {
      updates.push({ refKind: 'tag', branch: newTag[1] });
      continue;
    }
    const newBranch = line.match(/^\*\s*\[(?:new branch|新分支)\]\s+\S+\s+->\s+(\S+)$/i);
    if (newBranch?.[1]) {
      updates.push({ refKind: 'new_branch', branch: newBranch[1] });
      continue;
    }
    const deleted = line.match(/^-\s*\[(?:deleted|已删除)\]\s+(\S+)$/i);
    if (deleted?.[1]) {
      updates.push({ refKind: 'deleted', branch: deleted[1] });
      continue;
    }
    const forceRange = line.match(/^\+\s*([0-9a-f]{6,40}\.{3}[0-9a-f]{6,40})\s+\S+\s+->\s+(\S+)/i);
    if (forceRange?.[1] && forceRange?.[2]) {
      updates.push({ refKind: 'force_update', branch: forceRange[2], refRange: forceRange[1] });
      continue;
    }
    const normalRange = line.match(
      /^([0-9a-f]{6,40}\.{2,3}[0-9a-f]{6,40})\s+\S+\s+->\s+(\S+)(?:\s+(?:\(forced update\)|[（(]强制更新[）)]))?$/i,
    );
    if (normalRange?.[1] && normalRange?.[2]) {
      updates.push({
        refKind: normalRange[1].includes('...') ? 'force_update' : 'commit',
        branch: normalRange[2],
        refRange: normalRange[1],
      });
      continue;
    }
    if (/^(?:Everything up-to-date|一切都是最新的)$/i.test(line)) {
      updates.push({ refKind: 'up_to_date', branch: '' });
    }
  }
  return updates;
}

/** 将包含多段推送进度/结果的原始输出按每次推送切分为独立分段，隔离各段进度与目标引用。 */
function splitPushOutputBlocks(output: string): ParsedPushOutputBlock[] {
  if (!output.trim()) return [];
  const lines = output.replace(/\r\n/g, '\n').split('\n');
  const rawBlocks: string[][] = [];
  let current: string[] = [];
  let currentHasRefOrDone = false;

  const isStartOfNewPush = (trimmed: string): boolean =>
    /^(?:remote:\s*)?(?:Enumerating objects|枚举对象中)\s*[:：]/i.test(trimmed);

  const isRefResultLine = (trimmed: string): boolean =>
    /^\*\s*\[(?:new\s+(?:tag|branch)|新标签|新分支)\]\s+/i.test(trimmed) ||
    /^-\s*\[(?:deleted|已删除)\]\s+/i.test(trimmed) ||
    /^(?:\+\s*)?[0-9a-f]{6,40}\.{2,3}[0-9a-f]{6,40}\s+\S+\s+->\s+\S+/i.test(trimmed) ||
    /^(?:Everything up-to-date|一切都是最新的)$/i.test(trimmed);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (current.length > 0) current.push(rawLine);
      continue;
    }
    if (
      currentHasRefOrDone &&
      (isStartOfNewPush(trimmed) || (/^To\s+\S+$/i.test(trimmed) && current.some((l) => /^\s*To\s+\S+/i.test(l))))
    ) {
      rawBlocks.push(current);
      current = [rawLine];
      currentHasRefOrDone = false;
      continue;
    }
    current.push(rawLine);
    if (isRefResultLine(trimmed)) {
      currentHasRefOrDone = true;
    }
  }
  if (current.length > 0) rawBlocks.push(current);

  const parsed: ParsedPushOutputBlock[] = [];
  for (const blockLines of rawBlocks) {
    const raw = blockLines.join('\n');
    const remoteMatch = raw.match(/^\s*To\s+([^\s]+)\s*$/m);
    const remoteUrl = remoteMatch?.[1]?.trim();
    const repoFromRemote = remoteUrl ? extractRepoNameFromRemoteUrl(remoteUrl) : '';
    const refs = parsePushRefUpdatesFromBlock(raw);
    const progress = parseGitProgressStages(raw);
    if (remoteUrl || refs.length > 0 || progress.stages.length > 0) {
      parsed.push({
        raw,
        ...(remoteUrl ? { remoteUrl } : {}),
        ...(repoFromRemote ? { repoFromRemote } : {}),
        refs,
        progress,
      });
    }
  }
  return parsed;
}

function extractPushOutcomeFromOutput(output: string): {
  remoteUrl?: string;
  branch?: string;
  refRange?: string;
  refKind?: GitPushRefKind;
} {
  if (!output) return {};
  const blocks = splitPushOutputBlocks(output);
  const first = blocks[0];
  if (!first) return {};
  const firstRef = first.refs[0];
  return {
    ...(first.remoteUrl ? { remoteUrl: first.remoteUrl } : {}),
    ...(firstRef?.refRange ? { refRange: firstRef.refRange } : {}),
    ...(firstRef?.branch ? { branch: firstRef.branch } : {}),
    ...(firstRef?.refKind ? { refKind: firstRef.refKind } : {}),
  };
}

function buildMultiPushEntries(
  pushSteps: readonly CommandGitStep[],
  blocks: readonly ParsedPushOutputBlock[],
  fallbackRepo: string | undefined,
  fallbackRemote: string,
  fallbackBranch: string,
  commitCountHint: number | undefined,
  isError = false,
): GitPushTargetEntry[] {
  const entries: GitPushTargetEntry[] = [];
  // 命令失败时仅依据真实产出的推送块构造条目，不为未执行或失败中断的后续 pushSteps 伪造成功提交。
  const count = isError ? blocks.length : Math.max(blocks.length, pushSteps.length);
  for (let i = 0; i < count; i += 1) {
    const step = pushSteps[i];
    const block = blocks[i];
    const repo = block?.repoFromRemote || step?.repo || (count === 1 ? fallbackRepo : undefined);
    const remote = step?.remote || fallbackRemote;
    const refs = block?.refs ?? [];
    const progress = block?.progress;

    if (refs.length > 0) {
      for (const ref of refs) {
        const branch = ref.branch || step?.branch || fallbackBranch;
        const entryCommitCount =
          ref.refKind === 'tag' || ref.refKind === 'deleted' || ref.refKind === 'up_to_date'
            ? 0
            : commitCountHint ?? 1;
        entries.push({
          ...(repo ? { repo } : {}),
          remote,
          branch,
          refKind: ref.refKind,
          ...(ref.refRange ? { refRange: ref.refRange } : {}),
          ...(block?.remoteUrl ? { remoteUrl: block.remoteUrl } : {}),
          commitCount: entryCommitCount,
          ...(progress && progress.stages.length > 0
            ? {
                progressStages: progress.stages,
                overallPercent: progress.overallPercent,
              }
            : {}),
          ...(progress?.transferSummary ? { transferSummary: progress.transferSummary } : {}),
        });
      }
    } else if (step || block) {
      entries.push({
        ...(repo ? { repo } : {}),
        remote,
        branch: step?.branch || fallbackBranch,
        refKind: 'commit',
        ...(block?.remoteUrl ? { remoteUrl: block.remoteUrl } : {}),
        commitCount: commitCountHint ?? 1,
        ...(progress && progress.stages.length > 0
          ? {
              progressStages: progress.stages,
              overallPercent: progress.overallPercent,
            }
          : {}),
        ...(progress?.transferSummary ? { transferSummary: progress.transferSummary } : {}),
      });
    }
  }
  return entries;
}

// ==============================
// 私有 Commit / Push / SwitchRepo 解析器
// ==============================

function parseGitCommit(
  input: JsonRecord | null,
  command: string,
  output: string,
  prevRepoContext?: RepoContext | null,
  isError = false,
): GitCommitMetadata {
  const allSteps = extractCommandGitSteps(command);
  const commitSteps = allSteps.filter((s) => s.kind === 'commit');
  const pushSteps = allSteps.filter((s) => s.kind === 'push');

  // 扫描全部标准 git commit 输出头：`[main a1b2c3d] feat: ...`
  const globalCommitRe = new RegExp(COMMIT_HEADER_RE.source, 'gim');
  const headerMatches = [...output.matchAll(globalCommitRe)];
  const headerMatch = (headerMatches[0] as RegExpExecArray | undefined) ?? COMMIT_HEADER_RE.exec(output);
  const section = commitSection(output, headerMatch);
  const statsMatch = section.match(COMMIT_STATS_RE);

  // 从命令行提取 `-m "..."` 或 `-m '...'` 提交信息
  const cmdMessageMatch = command.match(/-m\s+(?:"([^"]+)"|'([^']+)'|(\S+))/);
  const inputMessage = readStringField(input, ['message', 'summary', 'title']);
  const rawSummary =
    headerMatch?.[3]?.trim() ||
    inputMessage ||
    commitSteps[0]?.message ||
    cmdMessageMatch?.[1] ||
    cmdMessageMatch?.[2] ||
    cmdMessageMatch?.[3] ||
    tChat('git.defaultCommitSummary');

  const hash = headerMatch?.[2] || readStringField(input, ['hash', 'commitHash', 'sha']) || '';
  const shortHash = hash ? hash.slice(0, 7) : readStringField(input, ['shortHash']) || '';
  const branch =
    headerMatch?.[1] ||
    readStringField(input, ['branch']) ||
    prevRepoContext?.branch;
  const repo =
    commitSteps[0]?.repo || resolveRepoName(input, command, output, 'commit\\b', prevRepoContext);

  const filesChanged =
    (statsMatch?.[1] ? Number.parseInt(statsMatch[1], 10) : undefined) ??
    readNumberField(input, ['filesChanged', 'files_changed']);
  const insertions =
    (statsMatch?.[2] ? Number.parseInt(statsMatch[2], 10) : undefined) ??
    readNumberField(input, ['insertions', 'added']);
  const deletions =
    (statsMatch?.[3] ? Number.parseInt(statsMatch[3], 10) : undefined) ??
    readNumberField(input, ['deletions', 'removed']);

  const changedFiles = parseChangedFilesFromCommitOutput(section);
  const pushBlocks = splitPushOutputBlocks(output);
  const progress = parseGitProgressStages(output);
  const pushOutcome = extractPushOutcomeFromOutput(output);
  const pushCmdMeta = extractPushRemoteAndBranchFromCommand(command);

  const distinctCommitRepos = new Set(commitSteps.map((s) => s.repo).filter(Boolean));
  const distinctPushRepos = new Set(pushBlocks.map((b) => b.repoFromRemote).filter(Boolean));
  const isMultiRepoBatch = distinctCommitRepos.size > 1 || distinctPushRepos.size > 1;

  // 单次命令内产出多个 commit 头（无论跨多仓库还是同仓库连续多次提交）统一提取结构化 entries。
  let batchEntries: GitCommitBatchEntry[] | undefined;
  if (headerMatches.length > 1) {
    const rawChunks = headerMatches.map((hm, idx) => {
      const start = (hm.index ?? 0) + hm[0].length;
      const nextStart = headerMatches[idx + 1]?.index ?? output.length;
      const chunk = output.slice(start, nextStart);
      return { hm, chunk, entryPushBlocks: splitPushOutputBlocks(chunk) };
    });
    const chunksWithPushCount = rawChunks.filter((c) => c.entryPushBlocks.length > 0).length;
    const lastChunkIdx = rawChunks.length - 1;
    // 先连续提交多次、最后在末尾统一推送（含同仓单/多引用或先全仓提交再统一多仓推送）时，
    // 归口到顶层 inlinePush 统一平铺呈现，避免把整批推送错贴在最后一条 commit 下或漏掉后续推送。
    const isTrailingUnifiedPushOnly =
      chunksWithPushCount === 1 &&
      rawChunks[lastChunkIdx]!.entryPushBlocks.length > 0 &&
      (!isMultiRepoBatch || rawChunks[lastChunkIdx]!.entryPushBlocks.length > 1);
    const hasMultiBlockOrMultiRefChunk = rawChunks.some(
      (c) =>
        c.entryPushBlocks.length > 1 ||
        c.entryPushBlocks.some((block) => block.refs.length > 1),
    );
    const hasCrossRepoChunkPush = rawChunks.some((c, idx) => {
      const commitRepo = commitSteps[idx]?.repo;
      if (!commitRepo || c.entryPushBlocks.length === 0) return false;
      return c.entryPushBlocks.some(
        (block) => block.repoFromRemote && block.repoFromRemote !== commitRepo,
      );
    });
    const attachPerEntryPush =
      chunksWithPushCount > 0 &&
      !isTrailingUnifiedPushOnly &&
      !hasMultiBlockOrMultiRefChunk &&
      !hasCrossRepoChunkPush;
    let pushStepCursor = 0;

    batchEntries = rawChunks.map(({ hm, chunk, entryPushBlocks }, idx) => {
      const st = chunk.match(COMMIT_STATS_RE);
      const entryHash = hm[2] ?? '';
      const entryBranch = hm[1] || branch;
      const entryPushBlock = attachPerEntryPush ? entryPushBlocks[0] : undefined;
      const entryPushStep =
        attachPerEntryPush && entryPushBlock
          ? pushSteps[pushStepCursor++] ?? pushSteps[idx]
          : undefined;
      const entryRepo =
        commitSteps[idx]?.repo ||
        entryPushBlock?.repoFromRemote ||
        entryPushStep?.repo ||
        (!isMultiRepoBatch ? repo : undefined);
      const entryChangedFiles = parseChangedFilesFromCommitOutput(chunk);
      const entryRef = entryPushBlock?.refs[0];
      const entryInlinePush: GitInlinePushSummary | undefined = entryPushBlock
        ? {
            remote: entryPushStep?.remote || 'origin',
            branch: entryRef?.branch || entryPushStep?.branch || entryBranch,
            ...(entryRef?.refKind ? { refKind: entryRef.refKind } : {}),
            ...(entryPushBlock.remoteUrl ? { remoteUrl: entryPushBlock.remoteUrl } : {}),
            ...(entryRef?.refRange ? { refRange: entryRef.refRange } : {}),
            progressStages: entryPushBlock.progress.stages,
            overallPercent: entryPushBlock.progress.overallPercent,
            ...(entryPushBlock.progress.transferSummary
              ? { transferSummary: entryPushBlock.progress.transferSummary }
              : {}),
          }
        : undefined;
      return {
        hash: entryHash,
        shortHash: entryHash.slice(0, 7),
        summary: hm[3]?.trim() || commitSteps[idx]?.message || tChat('git.defaultCommitSummary'),
        ...(entryRepo ? { repo: entryRepo } : {}),
        ...(entryBranch ? { branch: entryBranch } : {}),
        ...(st?.[1] ? { filesChanged: Number.parseInt(st[1], 10) } : {}),
        ...(st?.[2] ? { insertions: Number.parseInt(st[2], 10) } : {}),
        ...(st?.[3] ? { deletions: Number.parseInt(st[3], 10) } : {}),
        ...(entryChangedFiles.length > 0 ? { changedFiles: entryChangedFiles } : {}),
        ...(entryInlinePush ? { inlinePush: entryInlinePush } : {}),
      };
    });
  }

  const hasInlinePush =
    progress.stages.length > 0 ||
    Boolean(pushOutcome.remoteUrl) ||
    Boolean(pushOutcome.refRange) ||
    Boolean(pushOutcome.refKind) ||
    GIT_PUSH_CMD_RE.test(command);

  const totalPushRefs = pushBlocks.reduce((acc, block) => acc + block.refs.length, 0);
  const inlinePushEntries =
    hasInlinePush && (pushBlocks.length > 1 || pushSteps.length > 1 || totalPushRefs > 1)
      ? buildMultiPushEntries(
          pushSteps,
          pushBlocks,
          repo,
          pushCmdMeta.remote || 'origin',
          pushOutcome.branch || pushCmdMeta.branch || branch || 'main',
          1,
          isError,
        )
      : undefined;

  const inlinePush: GitInlinePushSummary | undefined = hasInlinePush
    ? {
        remote: pushCmdMeta.remote || (pushOutcome.remoteUrl ? 'origin' : undefined),
        branch: pushOutcome.branch || pushCmdMeta.branch || branch,
        ...(pushOutcome.refKind ? { refKind: pushOutcome.refKind } : {}),
        ...(pushOutcome.remoteUrl ? { remoteUrl: pushOutcome.remoteUrl } : {}),
        ...(pushOutcome.refRange ? { refRange: pushOutcome.refRange } : {}),
        progressStages: progress.stages,
        overallPercent: progress.overallPercent,
        ...(progress.transferSummary ? { transferSummary: progress.transferSummary } : {}),
        ...(inlinePushEntries && inlinePushEntries.length > 1
          ? { entries: inlinePushEntries }
          : {}),
      }
    : undefined;

  return {
    hash,
    shortHash,
    summary: rawSummary,
    ...(repo ? { repo } : {}),
    ...(branch ? { branch } : {}),
    ...(filesChanged !== undefined ? { filesChanged } : {}),
    ...(insertions !== undefined ? { insertions } : {}),
    ...(deletions !== undefined ? { deletions } : {}),
    ...(changedFiles.length > 0 ? { changedFiles } : {}),
    ...(inlinePush ? { inlinePush } : {}),
    ...(batchEntries && batchEntries.length > 1 ? { entries: batchEntries } : {}),
  };
}

function parseGitPush(
  input: JsonRecord | null,
  command: string,
  output: string,
  prevRepoContext?: RepoContext | null,
  isError = false,
): GitPushMetadata {
  const pushSteps = extractCommandGitSteps(command).filter((s) => s.kind === 'push');
  const pushBlocks = splitPushOutputBlocks(output);
  const pushCmdMeta = extractPushRemoteAndBranchFromCommand(command);
  const pushOutcome = extractPushOutcomeFromOutput(output);

  const remote = readStringField(input, ['remote']) || pushSteps[0]?.remote || pushCmdMeta.remote || 'origin';
  const branch =
    pushOutcome.branch ||
    readStringField(input, ['branch', 'ref']) ||
    pushSteps[0]?.branch ||
    pushCmdMeta.branch ||
    prevRepoContext?.branch ||
    'main';
  const repo =
    pushBlocks[0]?.repoFromRemote ||
    pushSteps[0]?.repo ||
    resolveRepoName(input, command, output, 'push\\b', prevRepoContext);

  const commits: GitPushCommitEntry[] = [];

  // 解析入参中的结构化 commits 数组
  if (input && Array.isArray(input.commits)) {
    for (const rawEntry of input.commits) {
      if (!rawEntry || typeof rawEntry !== 'object') continue;
      const e = rawEntry as JsonRecord;
      const shortHash = readStringField(e, ['shortHash', 'hash', 'sha']).slice(0, 7);
      const summary = readStringField(e, ['summary', 'message', 'title']);
      const filesChanged = readNumberField(e, ['filesChanged', 'files_changed']);
      if (shortHash || summary) {
        commits.push({
          shortHash: shortHash || '-------',
          summary: summary || shortHash,
          ...(filesChanged !== undefined ? { filesChanged } : {}),
        });
      }
    }
  }

  // 解析输出文本中的提交列表行（如 `a1b2c3d feat: foo (3 files)` 或 `- a1b2c3d feat: foo`）
  if (commits.length === 0 && output) {
    const lines = output.replace(/\r\n/g, '\n').split('\n');
    for (const line of lines) {
      const trimmed = line.trim().replace(/^[-*•]\s*/, '');
      const m = trimmed.match(/^([0-9a-f]{7,40})\s+(.+?)(?:\s+\((\d+)\s+files?\))?$/i);
      if (m && !trimmed.includes('..') && !trimmed.startsWith('To ')) {
        const filesChanged = m[3] ? Number.parseInt(m[3], 10) : undefined;
        commits.push({
          shortHash: m[1].slice(0, 7),
          summary: m[2].trim(),
          ...(filesChanged !== undefined ? { filesChanged } : {}),
        });
      }
    }
  }

  const explicitCount = readNumberField(input, ['commitCount', 'commit_count', 'count']);
  const countFromText = output.match(/(\d+)\s+commits?\s+pushed|已推送\s*(\d+)\s*个提交/i);
  const parsedCount = countFromText
    ? Number.parseInt(countFromText[1] || countFromText[2], 10)
    : undefined;

  const refKind: GitPushRefKind = pushOutcome.refKind ?? 'commit';
  const defaultCommitCount =
    refKind === 'tag' || refKind === 'deleted' || refKind === 'up_to_date'
      ? 0
      : commits.length > 0
        ? commits.length
        : 1;
  const commitCount = explicitCount ?? parsedCount ?? defaultCommitCount;

  const entries = buildMultiPushEntries(
    pushSteps,
    pushBlocks,
    repo,
    remote,
    branch,
    explicitCount ?? parsedCount ?? (commits.length > 0 ? commits.length : undefined),
    isError,
  );
  const isMultiPush = entries.length > 1;
  const activeProgress = pushBlocks.at(-1)?.progress ?? parseGitProgressStages(output);

  return {
    remote,
    branch,
    commitCount,
    commits,
    refKind,
    ...(repo ? { repo } : {}),
    ...(pushOutcome.remoteUrl ? { remoteUrl: pushOutcome.remoteUrl } : {}),
    ...(pushOutcome.refRange ? { refRange: pushOutcome.refRange } : {}),
    ...(activeProgress.stages.length > 0
      ? {
          progressStages: activeProgress.stages,
          overallPercent: activeProgress.overallPercent,
        }
      : {}),
    ...(activeProgress.transferSummary ? { transferSummary: activeProgress.transferSummary } : {}),
    ...(isMultiPush ? { entries } : {}),
  };
}

function parseGitSwitchRepo(
  input: JsonRecord | null,
  command: string,
  output: string,
  prevRepoContext?: RepoContext | null,
): GitSwitchRepoMetadata {
  const rawFromRepo =
    readStringField(input, ['fromRepo', 'from_repo', 'previousRepo']) ||
    prevRepoContext?.repo;
  const fromRepo =
    rawFromRepo && !VIRTUAL_PROJECT_HASH_RE.test(rawFromRepo) ? rawFromRepo : undefined;
  const fromBranch =
    readStringField(input, ['fromBranch', 'from_branch', 'previousBranch']) ||
    prevRepoContext?.branch;

  const rawToRepo = readStringField(input, ['toRepo', 'to_repo', 'repo', 'repository']);
  let toRepo = rawToRepo ? extractRealRepoNameFromPath(rawToRepo) : '';
  let toBranch = readStringField(input, ['toBranch', 'to_branch', 'branch']);
  const worktreePath = readStringField(input, ['worktreePath', 'worktree_path', 'worktree']);

  if (!toRepo) {
    const targetDir = readStringField(input, ['cwd', 'workspaceRoot', 'path', 'directory']);
    if (targetDir) {
      toRepo = extractRealRepoNameFromPath(targetDir);
    }
  }

  if (!toRepo && command) {
    const cmdDir = extractCommandTargetDir(command, '(?:switch|checkout|worktree\\s+add)\\b');
    if (cmdDir) {
      toRepo = extractRealRepoNameFromPath(cmdDir);
    }
  }

  if (!toBranch && command) {
    const branchMatch = command.match(
      /\bgit\s+(?:switch|checkout)\s+(?:-[bcC]\s+)?([^\s;&|]+)/,
    );
    if (branchMatch?.[1] && !branchMatch[1].startsWith('-')) {
      toBranch = branchMatch[1];
    }
  }

  if (!toBranch && output) {
    const switchedMatch = output.match(/Switched to(?: a new)? branch ['"]([^'"]+)['"]/i);
    if (switchedMatch?.[1]) {
      toBranch = switchedMatch[1];
    }
  }

  if (!toRepo && worktreePath) {
    toRepo = extractRealRepoNameFromPath(worktreePath);
  }

  return {
    ...(fromRepo ? { fromRepo } : {}),
    toRepo: toRepo || fromRepo || 'workspace',
    ...(fromBranch ? { fromBranch } : {}),
    ...(toBranch ? { toBranch } : {}),
    ...(worktreePath ? { worktreePath } : {}),
  };
}
