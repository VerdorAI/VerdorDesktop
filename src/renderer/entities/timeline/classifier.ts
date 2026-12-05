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
import {
  ACTIVITY_VERB_LABELS,
  type ActivityStepMeta,
  type ActivityVerbKind,
  type RepoContext,
} from './types';

// ==============================
// 兼容重导出 Diff 解析器
// ==============================

export { parseDiffStats } from './diff-parser';

// ==============================
// 私有基础动词启发式分类
// ==============================

function isQuestionToolName(normalizedToolName: string): boolean {
  if (!normalizedToolName) return false;
  return (
    normalizedToolName === 'ask_question' ||
    normalizedToolName === 'askuserquestion' ||
    normalizedToolName === 'ask_user_question' ||
    normalizedToolName.endsWith(':ask_question') ||
    normalizedToolName.endsWith('.ask_question') ||
    normalizedToolName.endsWith(':askuserquestion') ||
    normalizedToolName.endsWith('.askuserquestion') ||
    normalizedToolName.includes('askuserquestion')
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
      return summary ? `${questions.length} 个问题 · ${summary}` : `${questions.length} 个问题`;
    }
    return summary || '1 个问题';
  }
  if (typeof input.question === 'string' && input.question.trim()) {
    return input.question.trim();
  }
  return '';
}

function classifyBaseVerb(normalizedToolName: string): ActivityVerbKind {
  if (isQuestionToolName(normalizedToolName)) {
    return 'question';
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

  const inlinePatch = readStringField(obj, ['patch', 'diff', 'unified_diff', 'unifiedDiff', 'input']);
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
): ActivityStepMeta {
  const normalizedName = (toolName || '').trim().toLowerCase();
  const input = safeParseJson(inputJson);
  const command = readStringField(input, ['command', 'cmd', 'CommandLine', 'script']);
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

  const verb = classifyBaseVerb(normalizedName);
  const filePath = extractActivityFilePath(toolName, input, output, verb);
  const diffStats = verb === 'edit' ? parseDiffStats(inputJson, output) : undefined;

  let target = '';
  if (verb === 'question') {
    target = extractQuestionTarget(input) || '向您确认问题';
  } else if (verb === 'read' || verb === 'edit') {
    // 前缀动词已明确表达「读取/编辑」动作，禁止回退展示原始工具名（如 `read_file`）。
    target = filePath;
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
