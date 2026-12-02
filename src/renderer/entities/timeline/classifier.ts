import {
  ACTIVITY_VERB_LABELS,
  type ActivityStepMeta,
  type ActivityVerbKind,
  type DiffStats,
  type GitCommitMetadata,
  type GitEventMetadata,
  type GitPushCommitEntry,
  type GitPushMetadata,
  type GitSwitchRepoMetadata,
  type RepoContext,
} from './types';

type JsonRecord = Record<string, unknown>;

function safeParseJson(raw: string): JsonRecord | null {
  if (!raw || raw.trim().length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as JsonRecord;
    }
    return null;
  } catch {
    return null;
  }
}

function readStringField(obj: JsonRecord | null, keys: readonly string[]): string {
  if (!obj) return '';
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return '';
}

function readNumberField(obj: JsonRecord | null, keys: readonly string[]): number | undefined {
  if (!obj) return undefined;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
    if (typeof val === 'string' && val.trim().length > 0) {
      const parsed = Number.parseInt(val, 10);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

function extractRepoNameFromPath(pathStr: string): string {
  const normalized = pathStr.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normalized) return '';
  const segments = normalized.split('/').filter(Boolean);
  return segments[segments.length - 1] ?? normalized;
}

function countLines(text: string): number {
  if (!text) return 0;
  const normalized = text.replace(/\r\n/g, '\n');
  const trimmed = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  if (!trimmed) return 0;
  return trimmed.split('\n').length;
}

/**
 * Computes line-level additions and removals between two strings using LCS on lines
 * (falls back to fast multiset diff for very large inputs to stay O(N)).
 */
function computeLineDiffStats(oldText: string, newText: string): DiffStats {
  const oldLines = oldText ? oldText.replace(/\r\n/g, '\n').split('\n') : [];
  const newLines = newText ? newText.replace(/\r\n/g, '\n').split('\n') : [];

  if (oldLines.length === 0 && newLines.length === 0) {
    return { added: 0, removed: 0 };
  }

  // Exact LCS for typical tool edits; fast frequency comparison if huge.
  if (oldLines.length * newLines.length <= 250_000) {
    const m = oldLines.length;
    const n = newLines.length;
    let prev = new Int32Array(n + 1);
    let curr = new Int32Array(n + 1);

    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        if (oldLines[i - 1] === newLines[j - 1]) {
          curr[j] = prev[j - 1] + 1;
        } else {
          curr[j] = prev[j] >= curr[j - 1] ? prev[j] : curr[j - 1];
        }
      }
      const swap = prev;
      prev = curr;
      curr = swap;
      curr.fill(0);
    }

    const lcs = prev[n];
    return {
      added: Math.max(0, n - lcs),
      removed: Math.max(0, m - lcs),
    };
  }

  const freq = new Map<string, number>();
  for (const line of oldLines) {
    freq.set(line, (freq.get(line) ?? 0) + 1);
  }
  let common = 0;
  for (const line of newLines) {
    const count = freq.get(line) ?? 0;
    if (count > 0) {
      common += 1;
      freq.set(line, count - 1);
    }
  }
  return {
    added: Math.max(0, newLines.length - common),
    removed: Math.max(0, oldLines.length - common),
  };
}

function parseUnifiedDiff(diffText: string): DiffStats | null {
  if (!diffText) return null;
  let added = 0;
  let removed = 0;
  let sawDiffMarker = false;

  const lines = diffText.replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    if (line.startsWith('@@ ') || line.startsWith('diff --git ') || line.startsWith('*** Update File:')) {
      sawDiffMarker = true;
      continue;
    }
    if (line.startsWith('+++') || line.startsWith('---')) {
      sawDiffMarker = true;
      continue;
    }
    if (line.startsWith('+')) {
      added += 1;
    } else if (line.startsWith('-')) {
      removed += 1;
    }
  }

  if (sawDiffMarker && (added > 0 || removed > 0)) {
    return { added, removed };
  }
  return null;
}

/**
 * Pure parser for edit/patch/write streaming diff stats (`+N` / `-M`).
 */
export function parseDiffStats(inputJson: string, output: string): DiffStats | undefined {
  const input = safeParseJson(inputJson);

  // 1. Explicit numeric fields on JSON payload
  const explicitAdded = readNumberField(input, ['added', 'addedLines', 'insertions', 'linesAdded']);
  const explicitRemoved = readNumberField(input, ['removed', 'removedLines', 'deletions', 'linesRemoved']);
  if (explicitAdded !== undefined || explicitRemoved !== undefined) {
    return {
      added: Math.max(0, explicitAdded ?? 0),
      removed: Math.max(0, explicitRemoved ?? 0),
    };
  }

  // 2. Unified patch / diff string inside inputJson or output
  const patchField = readStringField(input, ['patch', 'diff', 'unifiedDiff', 'unified_diff']);
  if (patchField) {
    const parsed = parseUnifiedDiff(patchField);
    if (parsed) return parsed;
  }

  // 3. Single or multi-chunk old/new string replacement payloads
  if (input) {
    const oldStr =
      typeof input.old_string === 'string'
        ? input.old_string
        : typeof input.oldText === 'string'
          ? input.oldText
          : typeof input.target === 'string'
            ? input.target
            : typeof input.TargetContent === 'string'
              ? input.TargetContent
              : undefined;
    const newStr =
      typeof input.new_string === 'string'
        ? input.new_string
        : typeof input.newText === 'string'
          ? input.newText
          : typeof input.replacement === 'string'
            ? input.replacement
            : typeof input.ReplacementContent === 'string'
              ? input.ReplacementContent
              : undefined;

    if (oldStr !== undefined || newStr !== undefined) {
      return computeLineDiffStats(oldStr ?? '', newStr ?? '');
    }

    // Multi-edit arrays (`edits` / `ReplacementChunks`)
    const chunks = Array.isArray(input.edits)
      ? input.edits
      : Array.isArray(input.ReplacementChunks)
        ? input.ReplacementChunks
        : null;
    if (chunks && chunks.length > 0) {
      let totalAdded = 0;
      let totalRemoved = 0;
      for (const rawChunk of chunks) {
        if (!rawChunk || typeof rawChunk !== 'object') continue;
        const c = rawChunk as JsonRecord;
        const chunkOld =
          typeof c.old_string === 'string'
            ? c.old_string
            : typeof c.TargetContent === 'string'
              ? c.TargetContent
              : '';
        const chunkNew =
          typeof c.new_string === 'string'
            ? c.new_string
            : typeof c.ReplacementContent === 'string'
              ? c.ReplacementContent
              : '';
        const stats = computeLineDiffStats(chunkOld, chunkNew);
        totalAdded += stats.added;
        totalRemoved += stats.removed;
      }
      return { added: totalAdded, removed: totalRemoved };
    }

    // Full file creation / overwrite (`content` / `CodeContent`)
    const content =
      typeof input.content === 'string'
        ? input.content
        : typeof input.CodeContent === 'string'
          ? input.CodeContent
          : undefined;
    if (content !== undefined) {
      return { added: countLines(content), removed: 0 };
    }
  }

  // 4. Parse unified diff or summary markers from tool output
  if (output) {
    const unifiedFromOutput = parseUnifiedDiff(output);
    if (unifiedFromOutput) return unifiedFromOutput;

    const gitStatMatch = output.match(
      /(\d+)\s+insertions?\(\+\)(?:,\s*(\d+)\s+deletions?\(-\))?|(\d+)\s+deletions?\(-\)/,
    );
    if (gitStatMatch) {
      const added = gitStatMatch[1] ? Number.parseInt(gitStatMatch[1], 10) : 0;
      const removed = gitStatMatch[2]
        ? Number.parseInt(gitStatMatch[2], 10)
        : gitStatMatch[3]
          ? Number.parseInt(gitStatMatch[3], 10)
          : 0;
      return { added, removed };
    }

    const compactMatch = output.match(/\+(\d+)\s+-(\d+)/);
    if (compactMatch) {
      return {
        added: Number.parseInt(compactMatch[1], 10),
        removed: Number.parseInt(compactMatch[2], 10),
      };
    }
  }

  return undefined;
}

function parseGitCommit(
  input: JsonRecord | null,
  command: string,
  output: string,
  prevRepoContext?: RepoContext | null,
): GitCommitMetadata {
  // Standard git commit output: `[main a1b2c3d] feat: add diff counter`
  const headerMatch = output.match(/\[([^\s\]]+?)(?:\s+\(root-commit\))?\s+([0-9a-f]{6,40})\]\s+(.+)/i);
  const statsMatch = output.match(
    /(\d+)\s+files?\s+changed(?:,\s*(\d+)\s+insertions?\(\+\))?(?:,\s*(\d+)\s+deletions?\(-\))?/,
  );

  // Extract -m "..." or -m '...' from command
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
  // Parse `git push [flags] <remote> <branch>`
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

  // Extract branch from git push output `abc1234..def5678  main -> main`
  const refLineMatch = output.match(
    /[0-9a-f]{6,40}\.{2,3}[0-9a-f]{6,40}\s+\S+\s+->\s+(\S+)|\* \[new branch\]\s+\S+\s+->\s+(\S+)/i,
  );
  if (refLineMatch) {
    branch = refLineMatch[1] || refLineMatch[2] || branch;
  }

  const commits: GitPushCommitEntry[] = [];

  // Structured commits in inputJson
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

  // Parse commit list lines from output (e.g. `a1b2c3d feat: foo (3 files)` or `- a1b2c3d feat: foo`)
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

function detectGitEvent(
  normalizedToolName: string,
  input: JsonRecord | null,
  command: string,
  output: string,
  prevRepoContext?: RepoContext | null,
): GitEventMetadata | null {
  // 1. Explicit git tool names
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

  // 2. Shell/exec command detection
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

  // 3. Implicit cross-repo switch via explicit cwd / repo change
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

function classifyBaseVerb(normalizedToolName: string): ActivityVerbKind {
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

/**
 * Pure classifier mapping a tool invocation into unified design/0006 ActivityTimeline metadata:
 * verb pair, target summary, streaming diffStats, and specialized Git events.
 */
export function classifyActivityStep(
  toolName: string,
  inputJson: string,
  output = '',
  prevRepoContext?: RepoContext | null,
): ActivityStepMeta {
  const normalizedName = (toolName || '').trim().toLowerCase();
  const input = safeParseJson(inputJson);
  const command = readStringField(input, ['command', 'cmd', 'CommandLine', 'script']);
  const filePath = readStringField(input, [
    'file_path',
    'filePath',
    'path',
    'TargetFile',
    'AbsolutePath',
    'target_file',
  ]);
  const query = readStringField(input, ['pattern', 'query', 'Query', 'search', 'glob']);

  const gitEvent = detectGitEvent(normalizedName, input, command, output, prevRepoContext);
  if (gitEvent) {
    if (gitEvent.kind === 'git_commit') {
      const { commit } = gitEvent;
      const target = commit.shortHash
        ? `${commit.summary} (${commit.shortHash})`
        : commit.summary;
      const diffStats =
        commit.insertions !== undefined || commit.deletions !== undefined
          ? { added: commit.insertions ?? 0, removed: commit.deletions ?? 0 }
          : undefined;
      return {
        verb: 'git_commit',
        verbLabel: ACTIVITY_VERB_LABELS.git_commit,
        target,
        ...(diffStats ? { diffStats } : {}),
        git: gitEvent,
      };
    }

    if (gitEvent.kind === 'git_push') {
      const { push } = gitEvent;
      return {
        verb: 'git_push',
        verbLabel: ACTIVITY_VERB_LABELS.git_push,
        target: `${push.commitCount} 个提交至 ${push.remote}/${push.branch}`,
        git: gitEvent,
      };
    }

    const { switchRepo } = gitEvent;
    const repoPart = switchRepo.fromRepo && switchRepo.fromRepo !== switchRepo.toRepo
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

  const verb = classifyBaseVerb(normalizedName);
  const diffStats = verb === 'edit' ? parseDiffStats(inputJson, output) : undefined;

  let target = '';
  if (verb === 'read' || verb === 'edit') {
    target = filePath || toolName;
  } else if (verb === 'search') {
    target = query || filePath || toolName;
  } else if (verb === 'exec') {
    target = command || toolName;
  } else {
    target = filePath || query || command || toolName;
  }

  return {
    verb,
    verbLabel: ACTIVITY_VERB_LABELS[verb],
    target,
    ...(filePath ? { filePath } : {}),
    ...(diffStats ? { diffStats } : {}),
  };
}
