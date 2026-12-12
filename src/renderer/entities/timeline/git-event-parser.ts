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
  type JsonRecord,
} from './diff-parser';
import type {
  GitCommitFileEntry,
  GitCommitMetadata,
  GitEventMetadata,
  GitInlinePushSummary,
  GitProgressStage,
  GitPushCommitEntry,
  GitPushMetadata,
  GitSwitchRepoMetadata,
  RepoContext,
} from './types';

// ==============================
// 内部 Git 专项事件检测入口（@internal）
// ==============================

const GIT_COMMIT_CMD_RE = /\bgit\s+(?:-C\s+(?:"[^"]+"|'[^']+'|\S+)\s+)?commit\b/;
const GIT_PUSH_CMD_RE = /\bgit\s+(?:-C\s+(?:"[^"]+"|'[^']+'|\S+)\s+)?push\b/;
const GIT_SWITCH_CMD_RE =
  /\bgit\s+(?:-C\s+(?:"[^"]+"|'[^']+'|\S+)\s+)?(?:switch|checkout|worktree\s+add)\b/;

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
    if (GIT_COMMIT_CMD_RE.test(command)) {
      return {
        kind: 'git_commit',
        commit: parseGitCommit(input, command, output, prevRepoContext),
      };
    }
    if (GIT_PUSH_CMD_RE.test(command)) {
      return {
        kind: 'git_push',
        push: parseGitPush(input, command, output, prevRepoContext),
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
  const hasPushMeta =
    gitEvent?.kind === 'git_push' ||
    (gitEvent?.kind === 'git_commit' && Boolean(gitEvent.commit.inlinePush));
  const shortHash = gitEvent?.kind === 'git_commit' ? gitEvent.commit.shortHash : '';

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
      if (commitIndex === 1) continue;
    }
    // 未被主卡片展示的后续提交、统计与发布日志仍可从详情中查看。
    if (hasCommitMeta && commitIndex === (hasHeader ? 1 : 0)) {
      if (!statsShown && COMMIT_STATS_RE.test(line)) {
        statsShown = true;
        continue;
      }
      if (/^(?:create|delete)\s+mode\s+\d+\s+.+$/i.test(line)) continue;
      if (/^rename\s+.+?\s*\(\d+%\)$/i.test(line)) continue;
      // 命令末尾附带的 `git rev-parse --short HEAD` 纯哈希回显行。
      if (/^[0-9a-f]{7,40}$/i.test(line) && (!shortHash || line.startsWith(shortHash))) continue;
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

function extractCommandTargetDir(command: string, subCmdPattern: string): string {
  if (!command) return '';

  // 1. 优先匹配 `git -C <dir> <commit|push|...>` 中的 `-C` 目录
  const gitCRe = new RegExp(
    `\\bgit\\s+-C\\s+(?:"([^"]+)"|'([^']+)'|([^\\s;&|]+))\\s+${subCmdPattern}`,
    'g',
  );
  let lastGitCDir = '';
  for (const match of command.matchAll(gitCRe)) {
    const dir = match[1] || match[2] || match[3] || '';
    if (dir && !isVirtualProjectHashOrRoot(dir)) {
      lastGitCDir = dir;
    }
  }
  if (lastGitCDir) return lastGitCDir;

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

const STAGE_LABEL_MAP: Record<GitProgressStage['key'], string> = {
  enumerating: '枚举对象',
  counting: '统计对象',
  compressing: '压缩对象',
  writing: '上传对象',
  resolving: '远端校验',
  receiving: '拉取对象',
  updating: '更新文件',
  finding: '查找来源',
};

function normalizeProgressStageKey(rawName: string): GitProgressStage['key'] | null {
  const lower = rawName.trim().toLowerCase();
  if (lower.startsWith('enumerating')) return 'enumerating';
  if (lower.startsWith('counting')) return 'counting';
  if (lower.startsWith('compressing')) return 'compressing';
  if (lower.startsWith('writing')) return 'writing';
  if (lower.startsWith('resolving')) return 'resolving';
  if (lower.startsWith('receiving')) return 'receiving';
  if (lower.startsWith('updating')) return 'updating';
  if (lower.startsWith('finding')) return 'finding';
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

  // 先扫描仅数量无百分比的枚举阶段（如 `Enumerating objects: 10, done.`）
  const enumRe = /(?:remote:\s*)?(Enumerating objects):\s*(\d+)(?:,\s*(done))?/gi;
  for (const match of flat.matchAll(enumRe)) {
    const total = Number.parseInt(match[2] ?? '0', 10);
    const done = Boolean(match[3]);
    if (!Number.isFinite(total) || total <= 0) continue;
    upsertStage({
      key: 'enumerating',
      label: STAGE_LABEL_MAP.enumerating,
      current: done ? total : 0,
      total,
      percent: done ? 100 : 0,
      done,
    });
  }

  // 再扫描带百分比与分数的进度阶段（同阶段按出现顺序覆盖为最新一帧）
  const fractionRe =
    /(?:remote:\s*)?(Counting objects|Compressing objects|Writing objects|Resolving deltas|Receiving objects|Updating files|Finding sources):\s*(\d{1,3})%\s*\((\d+)\/(\d+)\)(?:,\s*(?!done\b|completed\b)([^,\n]+?)(?=(?:,\s*(?:done|completed)|\s*(?:remote:|Counting objects|Compressing objects|Writing objects|Resolving deltas|Receiving objects|Updating files|Finding sources|Enumerating objects|Total\b|Delta\b|To\s)|\n|$)))?(?:,\s*(done|completed[^.\n]*))?/gi;

  for (const match of flat.matchAll(fractionRe)) {
    const key = normalizeProgressStageKey(match[1] ?? '');
    if (!key) continue;
    const percent = Math.min(100, Math.max(0, Number.parseInt(match[2] ?? '0', 10)));
    const current = Number.parseInt(match[3] ?? '0', 10);
    const total = Number.parseInt(match[4] ?? '0', 10);
    const rawDetail = (match[5] ?? '').trim();
    const done = Boolean(match[6]) || (percent === 100 && current === total && total > 0);
    const cleanDetail =
      rawDetail && !/^(?:done|completed)/i.test(rawDetail)
        ? rawDetail.replace(/\s*\|\s*/g, ' · ')
        : undefined;

    upsertStage({
      key,
      label: STAGE_LABEL_MAP[key],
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

  // 提取传输体积/速率摘要（优先 Writing / Receiving 的速率详情，其次 Total 对象总数）
  let transferSummary =
    stageMap.get('writing')?.detail || stageMap.get('receiving')?.detail || undefined;
  if (!transferSummary) {
    const totalMatch = flat.match(/Total\s+(\d+)\s+\(delta\s+(\d+)\)/i);
    if (totalMatch?.[1]) {
      transferSummary = `${totalMatch[1]} 个对象`;
    }
  }

  // 计算单调综合进度（若已看到 `To ...` 或 `a..b branch -> branch` 视为推送完成 100%）
  const hasPushDoneMarker =
    /^\s*To\s+\S+/m.test(flat) ||
    /[0-9a-f]{6,40}\.{2,3}[0-9a-f]{6,40}\s+\S+\s+->\s+\S+/i.test(flat);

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
  if (/^(?:remote:\s*)?Resolving deltas:/i.test(line)) return true;
  if (/^Delta compression using up to \d+ threads?/i.test(line)) return true;
  if (/^Total\s+\d+\s+\(delta\s+\d+\)/i.test(line)) return true;
  if (/^remote:\s*$/i.test(line)) return true;
  if (/^[0-9a-f]{6,40}\.{2,3}[0-9a-f]{6,40}\s+\S+\s+->\s+\S+$/i.test(line)) return true;
  if (/^\*\s*\[new branch\]\s+\S+\s+->\s+\S+$/i.test(line)) return true;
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
  const positionalTokens = tail
    .split(/\s+/)
    .filter((tok) => tok.length > 0 && !tok.startsWith('-'));
  return {
    ...(positionalTokens[0] ? { remote: positionalTokens[0] } : {}),
    ...(positionalTokens[1] ? { branch: positionalTokens[1] } : {}),
  };
}

function extractPushOutcomeFromOutput(output: string): {
  remoteUrl?: string;
  branch?: string;
  refRange?: string;
} {
  if (!output) return {};
  const remoteMatch = output.match(/^\s*To\s+([^\s]+)\s*$/m);
  const rangeMatch = output.match(
    /([0-9a-f]{6,40}\.{2,3}[0-9a-f]{6,40})\s+\S+\s+->\s+(\S+)/i,
  );
  const newBranchMatch = output.match(/\* \[new branch\]\s+\S+\s+->\s+(\S+)/i);
  return {
    ...(remoteMatch?.[1] ? { remoteUrl: remoteMatch[1].trim() } : {}),
    ...(rangeMatch?.[1] ? { refRange: rangeMatch[1] } : {}),
    ...(rangeMatch?.[2] || newBranchMatch?.[1]
      ? { branch: rangeMatch?.[2] || newBranchMatch?.[1] }
      : {}),
  };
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
  const headerMatch = COMMIT_HEADER_RE.exec(output);
  const section = commitSection(output, headerMatch);
  const statsMatch = section.match(COMMIT_STATS_RE);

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
  const repo = resolveRepoName(input, command, output, 'commit\\b', prevRepoContext);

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
  const progress = parseGitProgressStages(output);
  const pushOutcome = extractPushOutcomeFromOutput(output);
  const pushCmdMeta = extractPushRemoteAndBranchFromCommand(command);

  const hasInlinePush =
    progress.stages.length > 0 ||
    Boolean(pushOutcome.remoteUrl) ||
    Boolean(pushOutcome.refRange) ||
    GIT_PUSH_CMD_RE.test(command);

  const inlinePush: GitInlinePushSummary | undefined = hasInlinePush
    ? {
        remote: pushCmdMeta.remote || (pushOutcome.remoteUrl ? 'origin' : undefined),
        branch: pushOutcome.branch || pushCmdMeta.branch || branch,
        ...(pushOutcome.remoteUrl ? { remoteUrl: pushOutcome.remoteUrl } : {}),
        ...(pushOutcome.refRange ? { refRange: pushOutcome.refRange } : {}),
        progressStages: progress.stages,
        overallPercent: progress.overallPercent,
        ...(progress.transferSummary ? { transferSummary: progress.transferSummary } : {}),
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
  };
}

function parseGitPush(
  input: JsonRecord | null,
  command: string,
  output: string,
  prevRepoContext?: RepoContext | null,
): GitPushMetadata {
  const pushCmdMeta = extractPushRemoteAndBranchFromCommand(command);
  const pushOutcome = extractPushOutcomeFromOutput(output);

  const remote = readStringField(input, ['remote']) || pushCmdMeta.remote || 'origin';
  const branch =
    pushOutcome.branch ||
    readStringField(input, ['branch', 'ref']) ||
    pushCmdMeta.branch ||
    prevRepoContext?.branch ||
    'main';
  const repo = resolveRepoName(input, command, output, 'push\\b', prevRepoContext);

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
  const progress = parseGitProgressStages(output);

  return {
    remote,
    branch,
    commitCount,
    commits,
    ...(repo ? { repo } : {}),
    ...(pushOutcome.remoteUrl ? { remoteUrl: pushOutcome.remoteUrl } : {}),
    ...(pushOutcome.refRange ? { refRange: pushOutcome.refRange } : {}),
    ...(progress.stages.length > 0
      ? {
          progressStages: progress.stages,
          overallPercent: progress.overallPercent,
        }
      : {}),
    ...(progress.transferSummary ? { transferSummary: progress.transferSummary } : {}),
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
