import type {
  PendingApproval__Output,
  ProjectMount__Output,
  RegisteredRepo__Output,
} from '@shared/types/index';

// ==============================
// 导出类型与参数预览辅助
// ==============================

/**
 * 待审批工具调用的摘要与格式化参数载荷。
 */
export interface ApprovalPreview {
  /** 单行标题摘要，优先提取命令、文件路径或 URL，缺失时回退至工具名。 */
  readonly commandOrTarget: string;
  /** 格式化后的参数预览文本（截断上限 600 字符）；当输入为空或短纯文本时为 `null`。 */
  readonly prettyInput: string | null;
}

/**
 * `request_project_mount` 审批请求的语义化解析结果。
 */
export interface ProjectMountApprovalMeta {
  /** 挂载操作类型：`attach` / `detach` / `switch_worktree`。 */
  readonly action: 'attach' | 'detach' | 'switch_worktree' | 'unknown';
  /** 中文动作标题（如「AI 申请挂载项目」「AI 申请切换 Worktree」「AI 申请移出挂载」）。 */
  readonly actionTitle: string;
  /** 目标仓库显示名称或挂载别名。 */
  readonly repoDisplayName: string;
  /** 目标仓库的原始物理路径（绝不暴露内部 `p/<hash>` 投影路径）。 */
  readonly originRootPath: string;
  /** 切换或新建 Worktree 时的目标分支或路径说明。 */
  readonly worktreeDetail: string;
  /** AI 提供的申请理由。 */
  readonly reason: string;
  /** 脱敏后的格式化 JSON 预览（已剥离任何内部 `p/<hash>` 路径）。 */
  readonly sanitizedPrettyInput: string | null;
}

const VIRTUAL_PROJECTION_PATTERN = /[^\s"'`]*[\\/]\.verdor[\\/]daemon[\\/]p[\\/][a-f0-9]+(?:[\\/][^\s"'`]*)?/gi;

// 绝不向用户直接暴露内部 `p/<hash>` 投影路径。
function sanitizeProjectionPath(raw: string): string {
  if (!raw) return '';
  return raw.replace(VIRTUAL_PROJECTION_PATTERN, '[虚拟项目空间]');
}

/**
 * 解析 `toolName === 'request_project_mount'` 的语义化审批上下文。
 *
 * @remarks
 * 关联 `registeredRepos` 与当前项目 `mounts` 解析仓库展示名和原始物理路径，
 * 确保绝不向用户展示内部 `~/.verdor/daemon/p/<hash>` 投影路径。
 */
export function parseProjectMountApproval(
  approval: PendingApproval__Output,
  registeredRepos: readonly RegisteredRepo__Output[] = [],
  mounts: readonly ProjectMount__Output[] = [],
): ProjectMountApprovalMeta | null {
  if (approval.toolName !== 'request_project_mount') {
    return null;
  }

  let rec: Record<string, unknown> = {};
  const raw = (approval.inputJson || '').trim();
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        rec = parsed as Record<string, unknown>;
      }
    } catch {
      // 非 JSON 入参按空对象兜底。
    }
  }

  const rawAction = String(rec.action ?? '').trim().toLowerCase();
  const action: ProjectMountApprovalMeta['action'] =
    rawAction === 'attach' || rawAction === 'detach' || rawAction === 'switch_worktree'
      ? rawAction
      : 'unknown';

  const repoId = String(rec.repo_id ?? rec.repoId ?? '').trim();
  const mountId = String(rec.mount_id ?? rec.mountId ?? '').trim();
  const targetWorktreePath = String(
    rec.target_worktree_path ?? rec.targetWorktreePath ?? '',
  ).trim();
  const createBranch = String(rec.create_branch ?? rec.createBranch ?? '').trim();
  const resetToOrigin = Boolean(rec.reset_to_origin ?? rec.resetToOrigin);
  const reason = sanitizeProjectionPath(
    String(rec.reason ?? '').trim() || (approval.reason || '').trim(),
  );

  const matchedMount = mountId ? mounts.find((m) => m.mountId === mountId) : undefined;
  const effectiveRepoId = repoId || matchedMount?.repoId || '';
  const matchedRepo = effectiveRepoId
    ? registeredRepos.find((r) => r.repoId === effectiveRepoId)
    : undefined;

  const repoDisplayName =
    matchedRepo?.displayName ||
    matchedMount?.mountAlias ||
    (effectiveRepoId ? `项目 ${effectiveRepoId.slice(0, 8)}` : mountId || '目标项目');

  const originRootPath = sanitizeProjectionPath(
    matchedRepo?.originRootPath || matchedMount?.originRootPath || '',
  );

  let actionTitle = 'AI 申请变更项目挂载';
  if (action === 'attach') {
    actionTitle = 'AI 申请挂载项目';
  } else if (action === 'switch_worktree') {
    actionTitle = 'AI 申请切换独立工作目录';
  } else if (action === 'detach') {
    actionTitle = 'AI 申请移出挂载';
  }

  let worktreeDetail = '';
  if (action === 'switch_worktree') {
    if (resetToOrigin) {
      worktreeDetail = '回切至主仓目录';
    } else if (createBranch) {
      worktreeDetail = `新建分支独立工作目录：${createBranch}`;
    } else if (targetWorktreePath) {
      worktreeDetail = `切换至独立工作目录：${sanitizeProjectionPath(targetWorktreePath)}`;
    }
  }

  const sanitizedObj: Record<string, unknown> = {
    action: rawAction || 'unknown',
    ...(repoDisplayName ? { repository: repoDisplayName } : {}),
    ...(originRootPath ? { origin_root_path: originRootPath } : {}),
    ...(createBranch ? { create_branch: createBranch } : {}),
    ...(targetWorktreePath
      ? { target_worktree_path: sanitizeProjectionPath(targetWorktreePath) }
      : {}),
    ...(resetToOrigin ? { reset_to_origin: true } : {}),
    ...(reason ? { reason } : {}),
  };
  const sanitizedPretty = JSON.stringify(sanitizedObj, null, 2);

  return {
    action,
    actionTitle,
    repoDisplayName,
    originRootPath,
    worktreeDetail,
    reason,
    sanitizedPrettyInput:
      sanitizedPretty.length <= 600 ? sanitizedPretty : `${sanitizedPretty.slice(0, 600)}\n…`,
  };
}

/**
 * 从待审批请求的原始 JSON 参数中提取单行命令/路径摘要及折叠预览文本。
 *
 * @remarks
 * 解析 `approval.inputJson` 时按常见字段优先级（`command` / `cmd` / `CommandLine` /
 * `file_path` / `filePath` / `path` / `url`）提取可读摘要；若载荷非合法 JSON 对象，
 * 则降级为压缩空白后的单行原始文本，并将长于 96 字符的原始片段保留于 `prettyInput`。
 * 格式化结果与原始截断文本均限制在 600 字符以内，防止超大参数阻塞面板排版。
 *
 * @param approval - 待审批请求条目快照
 * @returns 包含单行操作目标摘要与可选展开参数文本的预览对象
 */
export function extractApprovalPreview(approval: PendingApproval__Output): ApprovalPreview {
  const raw = (approval.inputJson || '').trim();
  if (!raw) {
    return { commandOrTarget: approval.toolName || '敏感操作', prettyInput: null };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const rec = parsed as Record<string, unknown>;
      const direct =
        (typeof rec.command === 'string' && rec.command) ||
        (typeof rec.cmd === 'string' && rec.cmd) ||
        (typeof rec.CommandLine === 'string' && rec.CommandLine) ||
        (typeof rec.file_path === 'string' && rec.file_path) ||
        (typeof rec.filePath === 'string' && rec.filePath) ||
        (typeof rec.path === 'string' && rec.path) ||
        (typeof rec.url === 'string' && rec.url) ||
        '';
      const pretty = sanitizeProjectionPath(JSON.stringify(rec, null, 2));
      return {
        commandOrTarget: sanitizeProjectionPath(direct.trim()) || approval.toolName || '敏感操作',
        prettyInput: pretty.length <= 600 ? pretty : `${pretty.slice(0, 600)}\n…`,
      };
    }
  } catch {
    // 非 JSON 对象载荷：静默回退至单行纯文本展示，不抛出解析异常。
  }
  const singleLine = sanitizeProjectionPath(raw.replace(/\s+/g, ' '));
  return {
    commandOrTarget: singleLine.length > 96 ? `${singleLine.slice(0, 96)}…` : singleLine,
    prettyInput: raw.length > 96 ? sanitizeProjectionPath(raw.slice(0, 600)) : null,
  };
}

/**
 * 判断指定工具名是否属于本地电脑控制（`verdor_computer_*`）动作，
 * 用于彻底屏蔽「本会话始终允许」持久化授权选项。
 */
export function isComputerUseApproval(toolName?: string | null): boolean {
  return typeof toolName === 'string' && toolName.trim().toLowerCase().startsWith('verdor_computer_');
}
