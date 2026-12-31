/**
 * `[Renderer]` 待审批工具调用的强类型人类可读摘要、挂载/归档载荷解析与高危受限域门禁模块。
 *
 * @remarks
 * 承接 `design/0093 §5.3`（强类型 `ToolInvocationMeta` 摘要投影、Computer Use C5 隐私脱敏与高危域双端禁「始终允许」）、
 * `design/0016`（虚拟项目挂载审批与内部 `p/<hash>` 投影路径脱敏）、`design/0042 §6`（AI 受控归档预检解析）
 * 与 `spec/0007`（自然语言表达）。
 */

import {
  deriveTempCloneAlias,
  isPlainHttpGitUrl,
  type PendingApproval__Output,
  type ProjectMount__Output,
  type RegisteredRepo__Output,
  type ToolInvocationMeta__Output,
  type ToolOrigin,
} from '@shared/types/index';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';

function tPreview(key: string, options?: Record<string, unknown>): string {
  return String(
    rendererI18n.t(`approval.preview.${key}`, {
      ns: 'chat',
      lng: getActiveRendererLocale(),
      ...(options ?? {}),
    }),
  );
}

function tNative(key: string, options?: Record<string, unknown>): string {
  return String(
    rendererI18n.t(`nativeTools.${key}`, {
      ns: 'chat',
      lng: getActiveRendererLocale(),
      ...(options ?? {}),
    }),
  );
}

// ==============================
// 导出类型与参数预览辅助
// ==============================

/**
 * 待审批工具调用的摘要与格式化参数载荷。
 */
export interface ApprovalPreview {
  /** 单行标题摘要，优先提取强类型人类可读摘要、命令、文件路径或 URL，缺失时回退至工具名。 */
  readonly commandOrTarget: string;
  /** 格式化后的参数预览文本（截断上限 600 字符）；当输入为空、短纯文本或 C5 隐私保护域时为 `null`。 */
  readonly prettyInput: string | null;
  /** 可选人类可读来源徽标（如扩展插件名或外部 MCP 服务名）。 */
  readonly sourceLabel?: string;
  /** 可选工具归属来源枚举（来自 `approval.toolMeta.origin`）。 */
  readonly sourceOrigin?: ToolOrigin;
  /** 是否禁止呈现「本会话始终允许」持久化授权选项（高危域强收口）。 */
  readonly disallowAlways?: boolean;
}

/**
 * `request_project_mount` 中 `action === 'attach_temp_clone'` 的脱敏临时克隆明细（`design/0105`）。
 */
export interface ProjectMountTempCloneApprovalMeta {
  /** 脱敏后的远端 Git 仓库 URL（已剥离任何明文凭据段与内部投影路径）。 */
  readonly remoteUrl: string;
  /** 解析出的目标主机名（若含非默认端口则保留 `host:port`）。 */
  readonly host: string;
  /** 目标分支、标签或提交引用；空字符串表示克隆远端默认分支。 */
  readonly cloneRef: string;
  /** 是否执行完整历史克隆。 */
  readonly fullClone: boolean;
  /** 浅克隆深度（仅 `!fullClone` 时生效，默认 `1`）。 */
  readonly depth: number;
  /** 是否通过明文非加密 `http://` 协议拉取（触发琥珀色传输风险警示）。 */
  readonly insecureTransport: boolean;
}

/**
 * `request_project_mount` 审批请求中的单条受影响项目/工作目录明细。
 */
export interface ProjectMountApprovalItem {
  /** 关联的已登记仓库 ID（若有）。 */
  readonly repoId?: string;
  /** 关联的活跃挂载点 ID（卸载场景提供）。 */
  readonly mountId?: string;
  /** 展示名称（仓库名或挂载别名）。 */
  readonly displayName: string;
  /** 脱敏后的原始物理路径（绝不暴露内部 `p/<hash>` 投影路径）。 */
  readonly originRootPath: string;
  /** 新建并行独立工作目录时的目标分支名。 */
  readonly createBranch?: string;
  /** 指定的已有独立工作目录路径（已脱敏）。 */
  readonly targetWorktreePath?: string;
  /** 现有独立工作目录所处分支名。 */
  readonly activeWorktreeBranch?: string;
  /** 是否指向独立工作目录。 */
  readonly isWorktree?: boolean;
  /** 是否基于当前虚拟项目已挂载主项目派生新建隔离工作目录。 */
  readonly parentRepoMounted?: boolean;
  /** 归属主项目挂载点 ID（若有）。 */
  readonly parentMountId?: string;
  /** 归属主项目展示名（若有）。 */
  readonly parentMountAlias?: string;
}

/**
 * `request_project_mount` 审批请求的语义化解析结果。
 */
export interface ProjectMountApprovalMeta {
  /** 挂载操作类型。 */
  readonly action:
    | 'attach'
    | 'attach_temp_clone'
    | 'batch_attach'
    | 'attach_workspace'
    | 'detach'
    | 'batch_detach'
    | 'detach_workspace'
    | 'switch_worktree'
    | 'unknown';
  /** 中文动作标题（严格遵循 `spec/0007` L1 自然语言口径）。 */
  readonly actionTitle: string;
  /** 目标仓库、工作区或批量摘要展示名称。 */
  readonly repoDisplayName: string;
  /** 单项操作时的原始物理路径（绝不暴露内部 `p/<hash>` 投影路径）。 */
  readonly originRootPath: string;
  /** 切换或新建独立工作目录时的目标分支或路径说明。 */
  readonly worktreeDetail: string;
  /** 批量/工作区挂载或卸载场景下的受影响明细列表（所有路径均已脱敏）。 */
  readonly items: readonly ProjectMountApprovalItem[];
  /** 工作区预设名称（若涉及虚拟工作区）。 */
  readonly workspaceName: string;
  /** 是否为清空当前虚拟项目全部挂载。 */
  readonly clearAll: boolean;
  /** 因已挂载而自动幂等跳过的已有仓库数量。 */
  readonly skippedExistingCount: number;
  /** AI 提供的申请理由。 */
  readonly reason: string;
  /** 脱敏后的格式化 JSON 预览（已剥离任何内部 `p/<hash>` 路径）。 */
  readonly sanitizedPrettyInput: string | null;
  /** `attach_temp_clone` 场景下的结构化远端克隆元数据（`design/0105`）。 */
  readonly tempClone?: ProjectMountTempCloneApprovalMeta;
  /** 是否基于当前对话已挂载主项目新建独立工作目录（用于审批卡高亮归属，`design/0105`）。 */
  readonly derivedFromMountedMain?: boolean;
  /** 归属已挂载主项目挂载点 ID（若有）。 */
  readonly parentMountId?: string;
  /** 归属已挂载主项目展示名称（若有）。 */
  readonly parentMountAlias?: string;
}

const VIRTUAL_PROJECTION_PATTERN =
  /(?:[^\s"'`（(「【《,，;；:：]*[\\/])?\.verdor[^\\/\s"'`]*[\\/]daemon[\\/]p[\\/][a-f0-9]+(?:[\\/][^\s"'`）)」】》,，;；。]*)?/gi;

const KNOWN_MOUNT_ACTIONS = new Set<ProjectMountApprovalMeta['action']>([
  'attach',
  'attach_temp_clone',
  'batch_attach',
  'attach_workspace',
  'detach',
  'batch_detach',
  'detach_workspace',
  'switch_worktree',
]);

// 绝不向用户直接暴露内部 `p/<hash>` 投影路径。
function sanitizeProjectionPath(raw: string): string {
  if (!raw) return '';
  return raw.replace(VIRTUAL_PROJECTION_PATTERN, tPreview('virtualProjectSpace'));
}

// 脱敏远端 Git URL：剥离 http(s) userinfo 凭据段与 ssh 明文密码，避免密钥泄露至审批卡。
function sanitizeRemoteGitUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol === 'http:' || protocol === 'https:') {
      parsed.username = '';
      parsed.password = '';
      return sanitizeProjectionPath(parsed.toString());
    }
    if (protocol === 'ssh:') {
      parsed.password = '';
      return sanitizeProjectionPath(parsed.toString());
    }
  } catch {
    // 非标准 URL（如 SCP 风格 git@host:owner/repo.git）走正则防凭据兜底。
  }
  const scrubbedHttp = trimmed.replace(/^(https?:\/\/)[^/@\s]+@/i, '$1');
  const scrubbedSsh = scrubbedHttp.replace(/^(ssh:\/\/[^/:@\s]+):[^/@\s]+@/i, '$1@');
  return sanitizeProjectionPath(scrubbedSsh);
}

// 提取远端 Git 仓库目标主机名（优先使用后端归一化 host，缺失时从 URL 解析）。
function extractRemoteGitHost(rawUrl: string, explicitHost?: string): string {
  const direct = (explicitHost ?? '').trim().replace(/^[^@\s]+@/, '');
  if (direct) return direct;
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.host) return parsed.host;
  } catch {
    // SCP 风格：git@github.com:org/repo.git
  }
  const scpMatch = /^(?:[^@\s/:]+@)?([^:\s/]+):/.exec(trimmed);
  return scpMatch?.[1]?.trim() ?? '';
}

function parseMountApprovalItems(
  rawItems: unknown,
  registeredRepos: readonly RegisteredRepo__Output[],
  mounts: readonly ProjectMount__Output[],
): ProjectMountApprovalItem[] {
  if (!Array.isArray(rawItems)) return [];
  const out: ProjectMountApprovalItem[] = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const repoId = String(rec.repo_id ?? rec.repoId ?? '').trim();
    const mountId = String(rec.mount_id ?? rec.mountId ?? '').trim();
    const matchedMount = mountId ? mounts.find((m) => m.mountId === mountId) : undefined;
    const effectiveRepoId = repoId || matchedMount?.repoId || '';
    const matchedRepo = effectiveRepoId
      ? registeredRepos.find((r) => r.repoId === effectiveRepoId)
      : undefined;

    const displayName =
      String(rec.display_name ?? rec.displayName ?? rec.mount_alias ?? rec.mountAlias ?? '').trim() ||
      matchedRepo?.displayName ||
      matchedMount?.mountAlias ||
      (effectiveRepoId
        ? tPreview('projectShort', { id: effectiveRepoId.slice(0, 8) })
        : mountId || tPreview('targetProject'));
    const mountKind = String(rec.mount_kind ?? rec.mountKind ?? matchedMount?.mountKind ?? '').trim();
    const isTempCloneItem = mountKind === 'temp_clone';
    const remoteUrl = sanitizeRemoteGitUrl(
      String(rec.remote_url ?? rec.remoteUrl ?? matchedMount?.remoteUrl ?? '').trim(),
    );
    const originRootPath = isTempCloneItem
      ? remoteUrl
      : sanitizeProjectionPath(
          String(rec.origin_root_path ?? rec.originRootPath ?? '').trim() ||
            matchedRepo?.originRootPath ||
            matchedMount?.originRootPath ||
            '',
        );
    const createBranch = String(rec.create_branch ?? rec.createBranch ?? '').trim();
    const targetWorktreePath = sanitizeProjectionPath(
      String(rec.target_worktree_path ?? rec.targetWorktreePath ?? '').trim(),
    );
    const activeWorktreeBranch = String(
      rec.active_worktree_branch ?? rec.activeWorktreeBranch ?? matchedMount?.activeWorktreeBranch ?? '',
    ).trim();
    const isWorktree = Boolean(
      rec.is_worktree ?? rec.isWorktree ?? matchedMount?.isWorktree ?? createBranch ?? targetWorktreePath,
    );
    const parentMountId = String(rec.parent_mount_id ?? rec.parentMountId ?? '').trim();
    const parentMountAliasRaw = String(rec.parent_mount_alias ?? rec.parentMountAlias ?? '').trim();
    const parentRepoMounted = Boolean(
      rec.parent_repo_mounted ?? rec.parentRepoMounted ?? (parentMountId || parentMountAliasRaw),
    );
    const matchedParentMount = parentMountId
      ? mounts.find((m) => m.mountId === parentMountId)
      : undefined;
    const parentMountAlias =
      parentMountAliasRaw || matchedParentMount?.mountAlias || (parentRepoMounted ? displayName : '');

    out.push({
      ...(effectiveRepoId ? { repoId: effectiveRepoId } : {}),
      ...(mountId ? { mountId } : {}),
      displayName,
      originRootPath,
      ...(createBranch ? { createBranch } : {}),
      ...(targetWorktreePath ? { targetWorktreePath } : {}),
      ...(activeWorktreeBranch ? { activeWorktreeBranch } : {}),
      ...(isWorktree ? { isWorktree: true } : {}),
      ...(parentRepoMounted ? { parentRepoMounted: true } : {}),
      ...(parentMountId ? { parentMountId } : {}),
      ...(parentMountAlias ? { parentMountAlias } : {}),
    });
  }
  return out;
}

/**
 * 解析 `toolName === 'request_project_mount'` 的语义化审批上下文。
 *
 * @remarks
 * 关联 `registeredRepos` 与当前项目 `mounts` 解析仓库展示名和原始物理路径，
 * 支持单仓、批量挂载/卸载、虚拟工作区一键挂载/移出/清空以及同仓并列新建分支目录审批，
 * 并确保绝不向用户展示内部 `~/.verdor/daemon/p/<hash>` 投影路径。
 */
export function parseProjectMountApproval(
  approval: PendingApproval__Output,
  registeredRepos: readonly RegisteredRepo__Output[] = [],
  mounts: readonly ProjectMount__Output[] = [],
): ProjectMountApprovalMeta | null {
  const isMountViaMeta =
    approval.toolMeta?.nativeDomain === 'NATIVE_TOOL_DOMAIN_WORKSPACE_MOUNT' &&
    (approval.toolMeta.nativeAction === 'request_mount' ||
      approval.toolMeta.canonicalName === 'request_project_mount');
  if (!isMountViaMeta && !isProjectMountApprovalTool(approval.toolName)) {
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

  const rawAction = String(rec.action ?? '').trim().toLowerCase() as ProjectMountApprovalMeta['action'];
  const action: ProjectMountApprovalMeta['action'] = KNOWN_MOUNT_ACTIONS.has(rawAction)
    ? rawAction
    : 'unknown';

  const repoId = String(rec.repo_id ?? rec.repoId ?? '').trim();
  const mountId = String(rec.mount_id ?? rec.mountId ?? '').trim();
  const targetWorktreePath = String(
    rec.target_worktree_path ?? rec.targetWorktreePath ?? '',
  ).trim();
  const createBranch = String(rec.create_branch ?? rec.createBranch ?? '').trim();
  const resetToOrigin = Boolean(rec.reset_to_origin ?? rec.resetToOrigin);
  const workspaceName = String(rec.workspace_name ?? rec.workspaceName ?? '').trim();
  const clearAll = Boolean(rec.clear_all ?? rec.clearAll);
  const rawSkipped = Number(rec.skipped_existing_count ?? rec.skippedExistingCount ?? 0);
  const skippedExistingCount = Number.isFinite(rawSkipped) && rawSkipped > 0 ? Math.floor(rawSkipped) : 0;
  const reason = sanitizeProjectionPath(
    String(rec.reason ?? '').trim() || (approval.reason || '').trim(),
  );

  const items = parseMountApprovalItems(rec.items, registeredRepos, mounts);
  const hasItemCreateBranch = items.some((it) => Boolean(it.createBranch));

  const matchedMount = mountId ? mounts.find((m) => m.mountId === mountId) : undefined;
  const effectiveRepoId = repoId || matchedMount?.repoId || '';
  const matchedRepo = effectiveRepoId
    ? registeredRepos.find((r) => r.repoId === effectiveRepoId)
    : undefined;

  const rawRemoteUrl = String(rec.remote_url ?? rec.remoteUrl ?? matchedMount?.remoteUrl ?? '').trim();
  const sanitizedRemoteUrl = sanitizeRemoteGitUrl(rawRemoteUrl);
  const remoteHost = extractRemoteGitHost(
    sanitizedRemoteUrl || rawRemoteUrl,
    String(rec.remote_host ?? rec.remoteHost ?? ''),
  );
  const cloneRef = sanitizeProjectionPath(String(rec.clone_ref ?? rec.cloneRef ?? '').trim());
  const fullClone = Boolean(rec.full_clone ?? rec.fullClone);
  const rawDepth = Number(rec.depth ?? 0);
  const cloneDepth = fullClone
    ? 0
    : Number.isFinite(rawDepth) && rawDepth > 0
      ? Math.floor(rawDepth)
      : 1;
  const insecureTransport =
    Boolean(rec.insecure_transport ?? rec.insecureTransport) ||
    isPlainHttpGitUrl(rawRemoteUrl) ||
    isPlainHttpGitUrl(sanitizedRemoteUrl);
  const tempClone: ProjectMountTempCloneApprovalMeta | undefined =
    action === 'attach_temp_clone'
      ? {
          remoteUrl: sanitizedRemoteUrl,
          host: remoteHost,
          cloneRef,
          fullClone,
          depth: cloneDepth,
          insecureTransport,
        }
      : undefined;

  const parentMountId = String(rec.parent_mount_id ?? rec.parentMountId ?? '').trim();
  const parentMountAliasRaw = String(rec.parent_mount_alias ?? rec.parentMountAlias ?? '').trim();
  const parentRepoMounted = Boolean(rec.parent_repo_mounted ?? rec.parentRepoMounted);
  const matchedParentMount = parentMountId
    ? mounts.find((m) => m.mountId === parentMountId)
    : undefined;

  const singleDisplayName =
    String(rec.display_name ?? rec.displayName ?? rec.mount_alias ?? rec.mountAlias ?? '').trim() ||
    matchedRepo?.displayName ||
    matchedMount?.mountAlias ||
    (action === 'attach_temp_clone'
      ? deriveTempCloneAlias({ remoteUrl: sanitizedRemoteUrl }) || remoteHost || sanitizedRemoteUrl
      : '') ||
    (effectiveRepoId
      ? tPreview('projectShort', { id: effectiveRepoId.slice(0, 8) })
      : mountId || tPreview('targetProject'));

  const derivedFromMountedMain =
    action === 'attach' &&
    Boolean(createBranch) &&
    (parentRepoMounted || Boolean(parentMountId) || Boolean(parentMountAliasRaw));
  const resolvedParentMountAlias = derivedFromMountedMain
    ? parentMountAliasRaw ||
      matchedParentMount?.mountAlias ||
      matchedRepo?.displayName ||
      singleDisplayName
    : '';

  let repoDisplayName = singleDisplayName;
  if (action === 'attach_workspace') {
    repoDisplayName = workspaceName
      ? items.length > 0
        ? tPreview('workspaceWithCount', { name: workspaceName, count: items.length })
        : workspaceName
      : items.length > 0
        ? tPreview('virtualWorkspaceWithCount', { count: items.length })
        : tPreview('virtualWorkspace');
  } else if (action === 'detach_workspace') {
    if (clearAll) {
      repoDisplayName =
        items.length > 0
          ? tPreview('allLinkedWithCount', { count: items.length })
          : tPreview('allLinked');
    } else {
      repoDisplayName = workspaceName
        ? items.length > 0
          ? tPreview('workspaceWithCount', { name: workspaceName, count: items.length })
          : workspaceName
        : items.length > 0
          ? tPreview('virtualWorkspaceWithCount', { count: items.length })
          : tPreview('virtualWorkspace');
    }
  } else if ((action === 'batch_attach' || action === 'batch_detach') && items.length > 0) {
    repoDisplayName =
      items.length === 1
        ? items[0]!.displayName
        : tPreview('batchItemsSummary', { first: items[0]!.displayName, count: items.length });
  }

  const singleMountKind = String(rec.mount_kind ?? rec.mountKind ?? matchedMount?.mountKind ?? '').trim();
  const originRootPath =
    action === 'attach_temp_clone'
      ? ''
      : items.length > 1
        ? ''
        : singleMountKind === 'temp_clone'
          ? sanitizedRemoteUrl
          : sanitizeProjectionPath(
              String(rec.origin_root_path ?? rec.originRootPath ?? '').trim() ||
                matchedRepo?.originRootPath ||
                matchedMount?.originRootPath ||
                items[0]?.originRootPath ||
                '',
            );

  let actionTitle = tPreview('actionChangeMount');
  if (action === 'attach_temp_clone') {
    actionTitle = tPreview('actionTempClone');
  } else if (action === 'attach') {
    actionTitle = createBranch
      ? tPreview('actionAttachNewBranch')
      : targetWorktreePath
        ? tPreview('actionAttachWorktree')
        : tPreview('actionAttachProject');
  } else if (action === 'batch_attach') {
    actionTitle = hasItemCreateBranch || createBranch
      ? tPreview('actionBatchAttachNewBranch')
      : tPreview('actionBatchAttach');
  } else if (action === 'attach_workspace') {
    actionTitle = createBranch
      ? tPreview('actionAttachWorkspaceNewBranch')
      : tPreview('actionAttachWorkspace');
  } else if (action === 'switch_worktree') {
    actionTitle = tPreview('actionSwitchWorktree');
  } else if (action === 'detach') {
    actionTitle = tPreview('actionDetach');
  } else if (action === 'batch_detach') {
    actionTitle = tPreview('actionBatchDetach');
  } else if (action === 'detach_workspace') {
    actionTitle = clearAll ? tPreview('actionClearAll') : tPreview('actionDetachWorkspace');
  }

  let worktreeDetail = '';
  if (action === 'switch_worktree') {
    if (resetToOrigin) {
      worktreeDetail = tPreview('detailResetToOrigin');
    } else if (createBranch) {
      worktreeDetail = tPreview('detailSwitchNewBranch', { branch: createBranch });
    } else if (targetWorktreePath) {
      worktreeDetail = tPreview('detailSwitchWorktree', {
        path: sanitizeProjectionPath(targetWorktreePath),
      });
    }
  } else if (action === 'attach' || action === 'attach_workspace') {
    if (createBranch) {
      worktreeDetail = tPreview('detailParallelNewBranch', { branch: createBranch });
    } else if (targetWorktreePath) {
      worktreeDetail = tPreview('detailParallelWorktree', {
        path: sanitizeProjectionPath(targetWorktreePath),
      });
    }
  }

  const sanitizedObj: Record<string, unknown> = {
    action: rawAction || 'unknown',
    ...(workspaceName ? { workspace_name: workspaceName } : {}),
    ...(clearAll ? { clear_all: true } : {}),
    ...(repoDisplayName ? { repository: repoDisplayName } : {}),
    ...(originRootPath ? { origin_root_path: originRootPath } : {}),
    ...(tempClone
      ? {
          remote_url: tempClone.remoteUrl,
          ...(tempClone.host ? { remote_host: tempClone.host } : {}),
          ...(tempClone.cloneRef ? { clone_ref: tempClone.cloneRef } : {}),
          full_clone: tempClone.fullClone,
          ...(!tempClone.fullClone ? { depth: tempClone.depth } : {}),
          ...(tempClone.insecureTransport ? { insecure_transport: true } : {}),
        }
      : {}),
    ...(derivedFromMountedMain && resolvedParentMountAlias
      ? { parent_mount_alias: resolvedParentMountAlias }
      : {}),
    ...(createBranch ? { create_branch: createBranch } : {}),
    ...(targetWorktreePath
      ? { target_worktree_path: sanitizeProjectionPath(targetWorktreePath) }
      : {}),
    ...(resetToOrigin ? { reset_to_origin: true } : {}),
    ...(items.length > 0
      ? {
          items: items.map((it) => ({
            repository: it.displayName,
            ...(it.createBranch ? { create_branch: it.createBranch } : {}),
            ...(it.activeWorktreeBranch ? { branch: it.activeWorktreeBranch } : {}),
            ...(it.originRootPath ? { origin_root_path: it.originRootPath } : {}),
          })),
        }
      : {}),
    ...(skippedExistingCount > 0 ? { skipped_existing_count: skippedExistingCount } : {}),
    ...(reason ? { reason } : {}),
  };
  const sanitizedPretty = JSON.stringify(sanitizedObj, null, 2);

  return {
    action,
    actionTitle,
    repoDisplayName,
    originRootPath,
    worktreeDetail,
    items,
    workspaceName,
    clearAll,
    skippedExistingCount,
    reason,
    sanitizedPrettyInput:
      sanitizedPretty.length <= 600 ? sanitizedPretty : `${sanitizedPretty.slice(0, 600)}\n…`,
    ...(tempClone ? { tempClone } : {}),
    ...(derivedFromMountedMain ? { derivedFromMountedMain: true } : {}),
    ...(parentMountId ? { parentMountId } : {}),
    ...(resolvedParentMountAlias ? { parentMountAlias: resolvedParentMountAlias } : {}),
  };
}

const AUTOMATION_APPROVAL_TOOLS = new Set([
  'list_automations',
  'get_automation',
  'create_automation',
  'update_automation',
  'delete_automation',
  'run_automation',
  'list_automation_runs',
]);

function stripApprovalToolNamespace(toolName?: string | null): string {
  const normalized = (toolName || '').trim().toLowerCase();
  if (!normalized) return '';
  return normalized.split(/(?:__|[:./])/).filter(Boolean).at(-1) ?? normalized;
}

function isProjectMountApprovalTool(toolName?: string | null): boolean {
  return stripApprovalToolNamespace(toolName) === 'request_project_mount';
}

function isAutomationApprovalTool(toolName?: string | null): boolean {
  return AUTOMATION_APPROVAL_TOOLS.has(stripApprovalToolNamespace(toolName));
}

function resolveBrowserActionLabelForApproval(action: string | undefined, subAction?: string): string {
  if (action === 'BROWSER_TOOL_ACTION_NAVIGATE') {
    const sub = (subAction || '').trim().toLowerCase();
    if (sub === 'back' || sub === 'forward' || sub === 'reload') {
      return tNative(`browser.subActions.${sub}`);
    }
  }
  const map: Record<string, string> = {
    BROWSER_TOOL_ACTION_LIST_TABS: 'listTabs',
    BROWSER_TOOL_ACTION_OPEN: 'open',
    BROWSER_TOOL_ACTION_NAVIGATE: 'navigate',
    BROWSER_TOOL_ACTION_SNAPSHOT: 'snapshot',
    BROWSER_TOOL_ACTION_CLICK: 'click',
    BROWSER_TOOL_ACTION_HOVER: 'hover',
    BROWSER_TOOL_ACTION_DRAG: 'drag',
    BROWSER_TOOL_ACTION_FILL: 'fill',
    BROWSER_TOOL_ACTION_SELECT: 'select',
    BROWSER_TOOL_ACTION_UPLOAD_FILE: 'uploadFile',
    BROWSER_TOOL_ACTION_PRESS: 'press',
    BROWSER_TOOL_ACTION_SCROLL: 'scroll',
    BROWSER_TOOL_ACTION_HANDLE_DIALOG: 'handleDialog',
    BROWSER_TOOL_ACTION_TEMPORARY_RELEASE: 'temporaryRelease',
    BROWSER_TOOL_ACTION_WAIT: 'wait',
    BROWSER_TOOL_ACTION_SCREENSHOT: 'screenshot',
    BROWSER_TOOL_ACTION_CONSOLE: 'console',
    BROWSER_TOOL_ACTION_NETWORK: 'network',
    BROWSER_TOOL_ACTION_CLOSE_TAB: 'closeTab',
    BROWSER_TOOL_ACTION_EVALUATE: 'evaluate',
    BROWSER_TOOL_ACTION_CDP_COMMAND: 'cdpCommand',
  };
  const key = (action && map[action]) || 'fallback';
  return tNative(`browser.actions.${key}`);
}

function resolveComputerActionLabelForApproval(
  action: string | undefined,
  actCategory?: string,
): string {
  const cat = (actCategory || '').trim().toLowerCase();
  if (
    action === 'COMPUTER_TOOL_ACTION_ACT' &&
    (cat === 'press' ||
      cat === 'set_value' ||
      cat === 'click' ||
      cat === 'type' ||
      cat === 'key' ||
      cat === 'scroll')
  ) {
    return tNative(`computer.actCategories.${cat}`);
  }
  const map: Record<string, string> = {
    COMPUTER_TOOL_ACTION_STATUS: 'status',
    COMPUTER_TOOL_ACTION_LIST_WINDOWS: 'listWindows',
    COMPUTER_TOOL_ACTION_SELECT_WINDOW: 'selectWindow',
    COMPUTER_TOOL_ACTION_OPEN_APP: 'openApp',
    COMPUTER_TOOL_ACTION_OBSERVE: 'observe',
    COMPUTER_TOOL_ACTION_ACT: 'act',
    COMPUTER_TOOL_ACTION_RELEASE: 'release',
  };
  const key = (action && map[action]) || 'fallback';
  return tNative(`computer.actions.${key}`);
}

function resolveApprovalSourceBadge(meta: ToolInvocationMeta__Output): string | undefined {
  if (meta.detail === 'plugin' && meta.plugin) {
    const name = meta.plugin.pluginDisplayName.trim() || meta.plugin.pluginId.trim() || meta.serverId.trim();
    return name ? tNative('plugin.sourceBadge', { name }) : undefined;
  }
  if (meta.origin === 'TOOL_ORIGIN_VERDOR_PLUGIN') {
    const name = meta.serverId.trim();
    return name ? tNative('plugin.sourceBadge', { name }) : undefined;
  }
  if (meta.origin === 'TOOL_ORIGIN_EXTERNAL_MCP') {
    const server = meta.serverId.trim();
    return server ? tNative('externalMcp.sourceBadge', { server }) : undefined;
  }
  return undefined;
}

function buildTypedApprovalSummary(meta: ToolInvocationMeta__Output): string {
  switch (meta.detail) {
    case 'browser': {
      const d = meta.browser;
      if (!d) return '';
      const label = resolveBrowserActionLabelForApproval(d.action, d.subAction);
      const target = d.displayHost || d.urlSummary || d.targetLabel || d.subAction;
      return target ? `${label} · ${target}` : label;
    }
    case 'computer': {
      const d = meta.computer;
      if (!d) return '';
      const label = resolveComputerActionLabelForApproval(d.action, d.actCategory);
      const app = d.appDisplayName.trim();
      return app ? `${label} · ${app}` : label;
    }
    case 'workspaceMount': {
      const d = meta.workspaceMount;
      if (!d) return '';
      const base =
        d.action === 'list_repos'
          ? tNative('workspaceMount.listRepos')
          : tNative('workspaceMount.requestMount');
      const target = d.workspaceName || d.repoDisplayNames.slice(0, 2).join('、');
      return target ? `${base} · ${target}` : base;
    }
    case 'automation': {
      const d = meta.automation;
      if (!d) return '';
      const keyMap: Record<string, string> = {
        list: 'list',
        get: 'get',
        create: 'create',
        update: 'update',
        delete: 'delete',
        run: 'run',
        list_runs: 'listRuns',
      };
      const base = tNative(`automation.${keyMap[d.action] ?? 'run'}`);
      return d.title ? `${base} · ${d.title}` : base;
    }
    case 'sessionMeta': {
      const d = meta.sessionMeta;
      if (!d) return '';
      if (d.action === 'request_archive') return tNative('sessionMeta.requestArchive');
      if (d.action === 'propose_rename') {
        const base = tNative('sessionMeta.proposeRename');
        return d.proposedName ? `${base} · ${d.proposedName}` : base;
      }
      return tNative('sessionMeta.manageTags');
    }
    case 'artifact': {
      const d = meta.artifact;
      if (!d) return '';
      return d.title || tNative('artifact.fallback');
    }
    case 'comment': {
      const d = meta.comment;
      if (!d) return '';
      const key =
        d.action === 'COMMENT_TOOL_ACTION_REPLY'
          ? 'reply'
          : d.action === 'COMMENT_TOOL_ACTION_RESOLVE'
            ? 'resolve'
            : 'read';
      const base = tNative(`comment.${key}`);
      return d.filePath ? `${base} · ${d.filePath}` : base;
    }
    case 'subsession': {
      const d = meta.subsession;
      if (!d) return '';
      const keyMap: Record<string, string> = {
        spawn: 'spawn',
        create_session: 'createSession',
        list: 'list',
        read: 'read',
        wait: 'wait',
        message: 'message',
        cancel: 'cancel',
        list_providers: 'listProviders',
      };
      const base = tNative(`subsession.${keyMap[d.action] ?? 'spawn'}`);
      return d.title ? `${base} · ${d.title}` : base;
    }
    case 'skill': {
      const d = meta.skill;
      if (!d) return '';
      const base = d.action === 'read' ? tNative('skill.read') : tNative('skill.list');
      return d.skillName ? `${base} · ${d.skillName}` : base;
    }
    case 'plugin': {
      const d = meta.plugin;
      if (!d) return '';
      const pluginName = d.pluginDisplayName || d.pluginId;
      const toolLabel = d.toolName || meta.canonicalName || tNative('plugin.fallbackLabel');
      return pluginName ? `${pluginName} · ${toolLabel}` : toolLabel;
    }
    default:
      return '';
  }
}

/**
 * 判断待审批请求是否属于高危受限域（`COMPUTER` / `WORKSPACE_MOUNT` / `AUTOMATION` /
 * `SESSION_META(request_archive)`），命中时前端与服务端双重强制禁止「始终允许」（`design/0093` §5.3）。
 */
export function isStrictDisallowAlwaysApproval(approval: PendingApproval__Output): boolean {
  const meta = approval.toolMeta;
  if (meta) {
    if (
      meta.nativeDomain === 'NATIVE_TOOL_DOMAIN_COMPUTER' ||
      meta.detail === 'computer' ||
      meta.nativeDomain === 'NATIVE_TOOL_DOMAIN_WORKSPACE_MOUNT' ||
      meta.detail === 'workspaceMount' ||
      meta.nativeDomain === 'NATIVE_TOOL_DOMAIN_AUTOMATION' ||
      meta.detail === 'automation'
    ) {
      return true;
    }
    if (
      meta.nativeDomain === 'NATIVE_TOOL_DOMAIN_SESSION_META' &&
      (meta.nativeAction === 'request_archive' ||
        meta.sessionMeta?.action === 'request_archive' ||
        meta.canonicalName === 'request_session_archive')
    ) {
      return true;
    }
    return false;
  }

  return (
    isComputerUseApproval(approval.toolName) ||
    isProjectMountApprovalTool(approval.toolName) ||
    isAutomationApprovalTool(approval.toolName) ||
    isSessionArchiveApprovalTool(approval.toolName)
  );
}

/**
 * 从待审批请求中提取强类型人类可读摘要、来源标签（插件 / 外部 MCP）及折叠参数预览。
 *
 * @remarks
 * - 优先消费 `approval.toolMeta`（按 `nativeDomain` / `nativeAction` / `detail` 强类型投影），
 *   对 `COMPUTER` 域严格执行 C5 隐私脱敏（绝不返回原始 `prettyInput`）；
 * - 缺失 `toolMeta` 时兼容回退至原有 JSON 字段优先级（`command`/`cmd`/`file_path`/`path`/`url`）提取。
 *
 * @param approval - 待审批请求条目快照
 * @returns 包含单行操作目标摘要、来源徽标、高危门禁与可选参数预览的对象
 */
export function extractApprovalPreview(approval: PendingApproval__Output): ApprovalPreview {
  const meta = approval.toolMeta ?? null;
  const disallowAlways = isStrictDisallowAlwaysApproval(approval);
  const sourceLabel = meta ? resolveApprovalSourceBadge(meta) : undefined;
  const sourceOrigin = meta && meta.origin !== 'TOOL_ORIGIN_UNSPECIFIED' ? meta.origin : undefined;

  if (meta) {
    const isComputer =
      meta.nativeDomain === 'NATIVE_TOOL_DOMAIN_COMPUTER' || meta.detail === 'computer';
    const typedSummary = sanitizeProjectionPath(buildTypedApprovalSummary(meta)).trim();
    if (isComputer) {
      return {
        commandOrTarget: typedSummary || tNative('computer.actions.fallback'),
        prettyInput: null,
        ...(sourceLabel ? { sourceLabel } : {}),
        ...(sourceOrigin ? { sourceOrigin } : {}),
        disallowAlways: true,
      };
    }
    if (typedSummary) {
      const raw = (approval.inputJson || '').trim();
      let prettyInput: string | null = null;
      if (raw) {
        try {
          const parsed: unknown = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const pretty = sanitizeProjectionPath(JSON.stringify(parsed, null, 2));
            prettyInput = pretty.length <= 600 ? pretty : `${pretty.slice(0, 600)}\n…`;
          }
        } catch {
          prettyInput = raw.length > 96 ? sanitizeProjectionPath(raw.slice(0, 600)) : null;
        }
      }
      return {
        commandOrTarget: typedSummary,
        prettyInput,
        ...(sourceLabel ? { sourceLabel } : {}),
        ...(sourceOrigin ? { sourceOrigin } : {}),
        ...(disallowAlways ? { disallowAlways: true } : {}),
      };
    }
  }

  const raw = (approval.inputJson || '').trim();
  const fallbackName = meta?.canonicalName || approval.toolName || tPreview('sensitiveAction');
  if (!raw) {
    return {
      commandOrTarget: fallbackName,
      prettyInput: null,
      ...(sourceLabel ? { sourceLabel } : {}),
      ...(sourceOrigin ? { sourceOrigin } : {}),
      ...(disallowAlways ? { disallowAlways: true } : {}),
    };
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
        commandOrTarget: sanitizeProjectionPath(direct.trim()) || fallbackName,
        prettyInput: pretty.length <= 600 ? pretty : `${pretty.slice(0, 600)}\n…`,
        ...(sourceLabel ? { sourceLabel } : {}),
        ...(sourceOrigin ? { sourceOrigin } : {}),
        ...(disallowAlways ? { disallowAlways: true } : {}),
      };
    }
  } catch {
    // 非 JSON 对象载荷：静默回退至单行纯文本展示，不抛出解析异常。
  }
  const singleLine = sanitizeProjectionPath(raw.replace(/\s+/g, ' '));
  return {
    commandOrTarget: singleLine.length > 96 ? `${singleLine.slice(0, 96)}…` : singleLine,
    prettyInput: raw.length > 96 ? sanitizeProjectionPath(raw.slice(0, 600)) : null,
    ...(sourceLabel ? { sourceLabel } : {}),
    ...(sourceOrigin ? { sourceOrigin } : {}),
    ...(disallowAlways ? { disallowAlways: true } : {}),
  };
}

/**
 * 判断指定审批条目或工具名是否属于本地电脑控制（`verdor_computer_*` / `NATIVE_TOOL_DOMAIN_COMPUTER`），
 * 用于彻底屏蔽「本会话始终允许」持久化授权选项。
 */
export function isComputerUseApproval(
  toolNameOrApproval?: string | PendingApproval__Output | null,
): boolean {
  if (!toolNameOrApproval) return false;
  if (typeof toolNameOrApproval === 'object') {
    const meta = toolNameOrApproval.toolMeta;
    if (meta) {
      return meta.nativeDomain === 'NATIVE_TOOL_DOMAIN_COMPUTER' || meta.detail === 'computer';
    }
    return stripApprovalToolNamespace(toolNameOrApproval.toolName).startsWith('verdor_computer_');
  }
  return stripApprovalToolNamespace(toolNameOrApproval).startsWith('verdor_computer_');
}

// ==============================
// 导出 AI 受控归档审批解析契约（design/0042 §6）
// ==============================

/** AI 受控归档审批载荷中的预检风险等级。 */
export type SessionArchiveApprovalRiskLevel = 'safe' | 'notice' | 'warning' | 'danger';

/** AI 受控归档通道允许的工作树处置动作（严禁无快照强制删树）。 */
export type SessionArchiveApprovalWorktreeAction = 'snapshot_and_remove' | 'keep_worktree';

/** AI 受控归档审批载荷中的单条直挂主项目提醒摘要（仅提醒不托管）。 */
export interface SessionArchiveApprovalMainRepo {
  /** 挂载唯一键。 */
  readonly mountKey: string;
  /** 脱敏后的主项目展示名。 */
  readonly mountAlias: string;
  /** 当前所处分支名。 */
  readonly currentBranch: string;
  /** 是否存在未提交改动。 */
  readonly isDirty: boolean;
  /** 已跟踪修改文件数。 */
  readonly changedFileCount: number;
  /** 未跟踪文件数。 */
  readonly untrackedFileCount: number;
  /** Git 状态是否读取失败。 */
  readonly statusUnavailable: boolean;
}

/** AI 受控归档审批载荷中的单条受管工作树预检摘要。 */
export interface SessionArchiveApprovalWorktree {
  /** 挂载唯一键。 */
  readonly mountKey: string;
  /** 脱敏后的项目展示名。 */
  readonly mountAlias: string;
  /** 工作树分支名。 */
  readonly worktreeBranch: string;
  /** 对应主分支名。 */
  readonly mainBranch: string;
  /** 领先主分支的提交数。 */
  readonly aheadCount: number;
  /** 落后主分支的提交数。 */
  readonly behindCount: number;
  /** 是否存在未提交改动。 */
  readonly isDirty: boolean;
  /** 已跟踪修改文件数。 */
  readonly changedFileCount: number;
  /** 未跟踪文件数。 */
  readonly untrackedFileCount: number;
  /** 是否仍被其他活跃对话共享。 */
  readonly isShared: boolean;
  /** 工作树物理目录是否已缺失。 */
  readonly dirMissing: boolean;
  /** 是否满足完整快照拍摄条件。 */
  readonly canSnapshot: boolean;
  /** 该工作树的归档风险等级。 */
  readonly riskLevel: SessionArchiveApprovalRiskLevel;
  /** 无法拍快照或告警原因码（若存在）。 */
  readonly riskReasonCode: string;
  /** 脱敏后的风险补充详情。 */
  readonly riskDetail: string;
  /** 服务端建议处置动作标识。 */
  readonly recommendedAction: string;
}

/**
 * `request_session_archive` 审批请求的语义化解析结果（`design/0042` §6.1）。
 */
export interface SessionArchiveApprovalPreview {
  /** 脱敏后的 AI 归档申请理由（缺失时为空字符串，由视图层回退默认文案）。 */
  readonly reason: string;
  /** AI 建议的受管工作树处置动作（仅限拍快照移树或保留目录）。 */
  readonly worktreeAction: SessionArchiveApprovalWorktreeAction;
  /** 服务端是否成功完成四阶段预检快照采集。 */
  readonly previewAvailable: boolean;
  /** 生效中的已归档代码快照保留天数（`0` 表示长期保留不自动释放）。 */
  readonly snapshotRetentionDays: number;
  /** 本次预检综合最高风险等级。 */
  readonly highestRisk: SessionArchiveApprovalRiskLevel;
  /** 审批发起时刻会话是否处于运行中。 */
  readonly isRunning: boolean;
  /** 仍在运行的活跃子会话数量。 */
  readonly activeSubsessionCount: number;
  /** 待处理的未决审批数量。 */
  readonly pendingApprovalCount: number;
  /** 待发送排队消息数量。 */
  readonly pendingDeliveryCount: number;
  /** 归档将一并终止的会话级后台任务数。 */
  readonly sessionBackgroundTaskCount: number;
  /** 关联子会话总数。 */
  readonly totalSubsessionCount: number;
  /** 是否持有受控内置浏览器会话。 */
  readonly hasBrowserSession: boolean;
  /** 直挂主项目只读提醒清单（所有展示文本已执行投影路径脱敏）。 */
  readonly mainRepos: readonly SessionArchiveApprovalMainRepo[];
  /** 受管独立工作树预检清单（所有展示文本已执行投影路径脱敏）。 */
  readonly worktrees: readonly SessionArchiveApprovalWorktree[];
}

function toNonNegativeInt(raw: unknown, fallback = 0): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function normalizeArchiveApprovalRisk(raw: unknown): SessionArchiveApprovalRiskLevel {
  const value = String(raw ?? '').trim().toLowerCase();
  if (value === 'danger' || value === 'archive_risk_level_danger') return 'danger';
  if (value === 'warning' || value === 'archive_risk_level_warning') return 'warning';
  if (value === 'notice' || value === 'archive_risk_level_notice') return 'notice';
  return 'safe';
}

function normalizeArchiveApprovalAction(raw: unknown): SessionArchiveApprovalWorktreeAction {
  const value = String(raw ?? '').trim().toLowerCase();
  if (value === 'keep_worktree' || value === 'archive_worktree_action_keep_worktree') {
    return 'keep_worktree';
  }
  return 'snapshot_and_remove';
}

/**
 * 判断工具名是否属于 AI 受控归档工具 `request_session_archive`（兼容 MCP / 命名空间前缀，
 * 如 `verdor-core__request_session_archive`、`mcp__verdor-core__request_session_archive`）。
 */
export function isSessionArchiveApprovalTool(toolName?: string | null): boolean {
  const normalized = (toolName || '')
    .trim()
    .toLowerCase()
    .replace(/^(?:(?:default_api|functions):)?mcp_verdor-core(?:-[a-z0-9-]+)?_(?:[0-9a-f]{6,}_)?/i, '');
  if (!normalized) return false;
  if (normalized === 'request_session_archive') return true;
  const tail = normalized.split(/(?:__|[:./])/).filter(Boolean).at(-1) ?? normalized;
  return tail === 'request_session_archive';
}

/**
 * 解析 `request_session_archive` 审批载荷，并对其中任何残留的 `p/<hash>` 投影路径执行前端二次脱敏防御。
 *
 * @remarks
 * 当 `approval.inputJson` 为空、非 JSON 或缺少 `preview` 字段时安全降级为 `previewAvailable: false`，
 * 绝不抛出异常阻断审批卡片渲染；同时强制收窄 `worktreeAction` 为 `snapshot_and_remove` / `keep_worktree`。
 */
export function parseSessionArchiveApproval(
  approval: PendingApproval__Output,
): SessionArchiveApprovalPreview | null {
  const isArchiveViaMeta =
    approval.toolMeta?.nativeDomain === 'NATIVE_TOOL_DOMAIN_SESSION_META' &&
    (approval.toolMeta.nativeAction === 'request_archive' ||
      approval.toolMeta.sessionMeta?.action === 'request_archive' ||
      approval.toolMeta.canonicalName === 'request_session_archive');
  if (!isArchiveViaMeta && !isSessionArchiveApprovalTool(approval.toolName)) {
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
      // 非 JSON 入参按降级空对象兜底。
    }
  }

  const rawPreview = rec.preview;
  const previewRec =
    rawPreview && typeof rawPreview === 'object' && !Array.isArray(rawPreview)
      ? (rawPreview as Record<string, unknown>)
      : null;

  const reason = sanitizeProjectionPath(
    String(rec.reason ?? '').trim() || (approval.reason || '').trim(),
  ).trim();
  const worktreeAction = normalizeArchiveApprovalAction(
    rec.worktree_action ?? rec.worktreeAction,
  );
  const previewAvailable = Boolean(previewRec?.available);
  const snapshotRetentionDays = toNonNegativeInt(
    previewRec?.snapshot_retention_days ?? previewRec?.snapshotRetentionDays,
    30,
  );
  const highestRisk = normalizeArchiveApprovalRisk(
    previewRec?.highest_risk ?? previewRec?.highestRisk,
  );

  const rawMainRepos = previewRec?.main_repos ?? previewRec?.mainRepos;
  const mainRepos: SessionArchiveApprovalMainRepo[] = [];
  if (Array.isArray(rawMainRepos)) {
    for (const entry of rawMainRepos) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const item = entry as Record<string, unknown>;
      const mountKey = String(item.mount_key ?? item.mountKey ?? '').trim();
      const mountAlias = sanitizeProjectionPath(
        String(item.mount_alias ?? item.mountAlias ?? '').trim(),
      ).trim();
      const currentBranch = sanitizeProjectionPath(
        String(item.current_branch ?? item.currentBranch ?? '').trim(),
      ).trim();
      mainRepos.push({
        mountKey,
        mountAlias: mountAlias || mountKey,
        currentBranch,
        isDirty: Boolean(item.is_dirty ?? item.isDirty),
        changedFileCount: toNonNegativeInt(item.changed_file_count ?? item.changedFileCount, 0),
        untrackedFileCount: toNonNegativeInt(
          item.untracked_file_count ?? item.untrackedFileCount,
          0,
        ),
        statusUnavailable: Boolean(item.status_unavailable ?? item.statusUnavailable),
      });
    }
  }

  const rawWorktrees = previewRec?.worktrees;
  const worktrees: SessionArchiveApprovalWorktree[] = [];
  if (Array.isArray(rawWorktrees)) {
    for (const entry of rawWorktrees) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const item = entry as Record<string, unknown>;
      const mountKey = String(item.mount_key ?? item.mountKey ?? '').trim();
      const mountAlias = sanitizeProjectionPath(
        String(item.mount_alias ?? item.mountAlias ?? '').trim(),
      ).trim();
      const worktreeBranch = sanitizeProjectionPath(
        String(item.worktree_branch ?? item.worktreeBranch ?? '').trim(),
      ).trim();
      const mainBranch = sanitizeProjectionPath(
        String(item.main_branch ?? item.mainBranch ?? '').trim(),
      ).trim();
      const riskDetail = sanitizeProjectionPath(
        String(item.risk_detail ?? item.riskDetail ?? '').trim(),
      ).trim();
      worktrees.push({
        mountKey,
        mountAlias: mountAlias || mountKey,
        worktreeBranch,
        mainBranch,
        aheadCount: toNonNegativeInt(item.ahead_count ?? item.aheadCount, 0),
        behindCount: toNonNegativeInt(item.behind_count ?? item.behindCount, 0),
        isDirty: Boolean(item.is_dirty ?? item.isDirty),
        changedFileCount: toNonNegativeInt(item.changed_file_count ?? item.changedFileCount, 0),
        untrackedFileCount: toNonNegativeInt(
          item.untracked_file_count ?? item.untrackedFileCount,
          0,
        ),
        isShared: Boolean(item.is_shared ?? item.isShared),
        dirMissing: Boolean(item.dir_missing ?? item.dirMissing),
        canSnapshot: Boolean(item.can_snapshot ?? item.canSnapshot),
        riskLevel: normalizeArchiveApprovalRisk(item.risk_level ?? item.riskLevel),
        riskReasonCode: String(item.risk_reason_code ?? item.riskReasonCode ?? '').trim(),
        riskDetail,
        recommendedAction: String(item.recommended_action ?? item.recommendedAction ?? '').trim(),
      });
    }
  }

  return {
    reason,
    worktreeAction,
    previewAvailable,
    snapshotRetentionDays,
    highestRisk,
    isRunning: Boolean(previewRec?.is_running ?? previewRec?.isRunning),
    activeSubsessionCount: toNonNegativeInt(
      previewRec?.active_subsession_count ?? previewRec?.activeSubsessionCount,
      0,
    ),
    pendingApprovalCount: toNonNegativeInt(
      previewRec?.pending_approval_count ?? previewRec?.pendingApprovalCount,
      0,
    ),
    pendingDeliveryCount: toNonNegativeInt(
      previewRec?.pending_delivery_count ?? previewRec?.pendingDeliveryCount,
      0,
    ),
    sessionBackgroundTaskCount: toNonNegativeInt(
      previewRec?.session_background_task_count ?? previewRec?.sessionBackgroundTaskCount,
      0,
    ),
    totalSubsessionCount: toNonNegativeInt(
      previewRec?.total_subsession_count ?? previewRec?.totalSubsessionCount,
      0,
    ),
    hasBrowserSession: Boolean(previewRec?.has_browser_session ?? previewRec?.hasBrowserSession),
    mainRepos,
    worktrees,
  };
}
