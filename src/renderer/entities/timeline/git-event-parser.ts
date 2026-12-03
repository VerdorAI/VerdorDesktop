/**
 * `[Renderer]` 时间线 Git 专项事件（Commit / Push / 仓库与 Worktree 切换）解析模块。
 *
 * @remarks
 * 本模块属于时间线分类子系统内部模块，从专用 Git 工具或 Shell 命令执行结果中识别并提取
 * 结构化的 {@link GitEventMetadata} 元数据供 `classifier` 模块使用。
 */

import {
  extractRepoNameFromPath,
  readNumberField,
  readStringField,
  type JsonRecord,
} from './diff-parser';
import type {
  GitCommitMetadata,
  GitEventMetadata,
  GitPushCommitEntry,
  GitPushMetadata,
  GitSwitchRepoMetadata,
  RepoContext,
} from './types';

// ==============================
// 内部 Git 专项事件检测入口（@internal）
// ==============================

/**
 * 检测一次工具调用是否属于 `git_commit`、`git_push` 或 `git_switch_repo` 专项事件。
 *
 * @remarks
 * 按以下三阶段顺序匹配：
 * 1. 显式专有工具名称（如 `git_commit`、`git_push`、`git_switch_repo`、`switch_worktree`）；
 * 2. Shell / Exec 命令字符串中的 `git commit`、`git push`、`git switch`/`checkout`/`worktree add` 子命令；
 * 3. `switch`/`cd` 类工具调用显式更改了当前工作区仓库名时的隐式跨仓切换检测。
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
): GitEventMetadata | null {
  // 1. 显式声明的 Git 专用工具名称
  if (
    normalizedToolName === 'git_commit' ||
    normalizedToolName === 'git.commit' ||
    normalizedToolName.endsWith('_git_commit')
  ) {
    return {
      kind: 'git_commit',
      commit: parseGitCommit(input, command, output, prevRepoContext),
    };
  }

  if (
    normalizedToolName === 'git_push' ||
    normalizedToolName === 'git.push' ||
    normalizedToolName.endsWith('_git_push')
  ) {
    return {
      kind: 'git_push',
      push: parseGitPush(input, command, output, prevRepoContext),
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
    if (/\bgit\s+(?:-C\s+\S+\s+)?commit\b/.test(command)) {
      return {
        kind: 'git_commit',
        commit: parseGitCommit(input, command, output, prevRepoContext),
      };
    }
    if (/\bgit\s+(?:-C\s+\S+\s+)?push\b/.test(command)) {
      return {
        kind: 'git_push',
        push: parseGitPush(input, command, output, prevRepoContext),
      };
    }
    if (/\bgit\s+(?:-C\s+\S+\s+)?(?:switch|checkout|worktree\s+add)\b/.test(command)) {
      return {
        kind: 'git_switch_repo',
        switchRepo: parseGitSwitchRepo(input, command, output, prevRepoContext),
      };
    }
  }

  // 3. 通过显式 cwd / repo 变更检测到的隐式跨仓库切换
  const explicitRepo = readStringField(input, ['repo', 'repository', 'workspaceRoot', 'cwd']);
  if (explicitRepo && prevRepoContext?.repo) {
    const nextRepoName = extractRepoNameFromPath(explicitRepo);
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

// ==============================
// 私有 Commit / Push / SwitchRepo 解析器
// ==============================

function parseGitCommit(
  input: JsonRecord | null,
  command: string,
  output: string,
  prevRepoContext?: RepoContext | null,
): GitCommitMetadata {
  // 匹配标准 git commit 输出行：`[main a1b2c3d] feat: add diff counter`
  const headerMatch = output.match(
    /\[([^\s\]]+?)(?:\s+\(root-commit\))?\s+([0-9a-f]{6,40})\]\s+(.+)/i,
  );
  const statsMatch = output.match(
    /(\d+)\s+files?\s+changed(?:,\s*(\d+)\s+insertions?\(\+\))?(?:,\s*(\d+)\s+deletions?\(-\))?/,
  );

  // 从命令行提取 `-m "..."` 或 `-m '...'` 提交信息
  const cmdMessageMatch = command.match(/-m\s+(?:"([^"]+)"|'([^']+)'|(\S+))/);
  const inputMessage = readStringField(input, ['message', 'summary', 'title']);
  const rawSummary =
    headerMatch?.[3]?.trim() ||
    inputMessage ||
    cmdMessageMatch?.[1] ||
    cmdMessageMatch?.[2] ||
    cmdMessageMatch?.[3] ||
    '提交变更';

  const hash = headerMatch?.[2] || readStringField(input, ['hash', 'commitHash', 'sha']) || '';
  const shortHash = hash ? hash.slice(0, 7) : readStringField(input, ['shortHash']) || '';
  const branch =
    headerMatch?.[1] ||
    readStringField(input, ['branch']) ||
    prevRepoContext?.branch;
  const repoPath = readStringField(input, ['repo', 'repository', 'cwd', 'workspaceRoot']);
  const repo = repoPath ? extractRepoNameFromPath(repoPath) : prevRepoContext?.repo;

  const filesChanged =
    (statsMatch?.[1] ? Number.parseInt(statsMatch[1], 10) : undefined) ??
    readNumberField(input, ['filesChanged', 'files_changed']);
  const insertions =
    (statsMatch?.[2] ? Number.parseInt(statsMatch[2], 10) : undefined) ??
    readNumberField(input, ['insertions', 'added']);
  const deletions =
    (statsMatch?.[3] ? Number.parseInt(statsMatch[3], 10) : undefined) ??
    readNumberField(input, ['deletions', 'removed']);

  return {
    hash,
    shortHash,
    summary: rawSummary,
    ...(repo ? { repo } : {}),
    ...(branch ? { branch } : {}),
    ...(filesChanged !== undefined ? { filesChanged } : {}),
    ...(insertions !== undefined ? { insertions } : {}),
    ...(deletions !== undefined ? { deletions } : {}),
  };
}

function parseGitPush(
  input: JsonRecord | null,
  command: string,
  output: string,
  prevRepoContext?: RepoContext | null,
): GitPushMetadata {
  // 解析 `git push [flags] <remote> <branch>` 中的位置参数
  const cleanedCmd = command.replace(/^.*?\bgit\s+push\b/, '').trim();
  const positionalTokens = cleanedCmd
    .split(/\s+/)
    .filter((tok) => tok.length > 0 && !tok.startsWith('-'));

  const remote =
    readStringField(input, ['remote']) || positionalTokens[0] || 'origin';
  let branch =
    readStringField(input, ['branch', 'ref']) ||
    positionalTokens[1] ||
    prevRepoContext?.branch ||
    'main';

  // 从 git push 输出（如 `abc1234..def5678  main -> main`）中提取实际目标分支
  const refLineMatch = output.match(
    /[0-9a-f]{6,40}\.{2,3}[0-9a-f]{6,40}\s+\S+\s+->\s+(\S+)|\* \[new branch\]\s+\S+\s+->\s+(\S+)/i,
  );
  if (refLineMatch) {
    branch = refLineMatch[1] || refLineMatch[2] || branch;
  }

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

  const commitCount = explicitCount ?? parsedCount ?? (commits.length > 0 ? commits.length : 1);

  return {
    remote,
    branch,
    commitCount,
    commits,
  };
}

function parseGitSwitchRepo(
  input: JsonRecord | null,
  command: string,
  output: string,
  prevRepoContext?: RepoContext | null,
): GitSwitchRepoMetadata {
  const fromRepo =
    readStringField(input, ['fromRepo', 'from_repo', 'previousRepo']) ||
    prevRepoContext?.repo;
  const fromBranch =
    readStringField(input, ['fromBranch', 'from_branch', 'previousBranch']) ||
    prevRepoContext?.branch;

  let toRepo = readStringField(input, ['toRepo', 'to_repo', 'repo', 'repository']);
  let toBranch = readStringField(input, ['toBranch', 'to_branch', 'branch']);
  const worktreePath = readStringField(input, ['worktreePath', 'worktree_path', 'worktree']);

  if (!toRepo) {
    const targetDir = readStringField(input, ['cwd', 'workspaceRoot', 'path', 'directory']);
    if (targetDir) {
      toRepo = extractRepoNameFromPath(targetDir);
    }
  }

  if (!toRepo && command) {
    const cdMatch = command.match(/\bcd\s+(?:"([^"]+)"|'([^']+)'|([^;&|\s]+))/);
    const cdTarget = cdMatch?.[1] || cdMatch?.[2] || cdMatch?.[3];
    if (cdTarget) {
      toRepo = extractRepoNameFromPath(cdTarget);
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
    toRepo = extractRepoNameFromPath(worktreePath);
  }

  return {
    ...(fromRepo ? { fromRepo } : {}),
    toRepo: toRepo || fromRepo || 'workspace',
    ...(fromBranch ? { fromBranch } : {}),
    ...(toBranch ? { toBranch } : {}),
    ...(worktreePath ? { worktreePath } : {}),
  };
}
