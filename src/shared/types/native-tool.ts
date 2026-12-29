/**
 * `[Shared]` 幽篁第一方内置工具强类型元数据（`ToolInvocationMeta`）双运行时归一化与类型导出模块（`design/0093`）。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，严禁引入 Node / Electron / DOM / `@grpc/*` 依赖。
 * 统一消解 Electron 主进程（`@grpc/proto-loader --oneofs --longs=String`）与纯静态 Web SPA
 * （Connect-Web ProtoJSON，不输出 `oneof` 名字键 `"detail"` 且省略零值字段）之间的形态差异，
 * 为 `renderer` 与 `main` 提供 100% 一致的 {@link ToolInvocationMeta__Output} 判别对象。
 */

import type {
  ArtifactToolAction,
  ArtifactToolDetail,
  ArtifactToolDetail__Output,
  AutomationToolDetail,
  AutomationToolDetail__Output,
  BrowserToolAction,
  BrowserToolDetail,
  BrowserToolDetail__Output,
  CommentToolAction,
  CommentToolDetail,
  CommentToolDetail__Output,
  ComputerToolAction,
  ComputerToolDetail,
  ComputerToolDetail__Output,
  NativeToolDomain,
  NativeToolPhase,
  NativeToolUpdatedEvent,
  NativeToolUpdatedEvent__Output,
  PluginToolDetail,
  PluginToolDetail__Output,
  SessionMetaToolDetail,
  SessionMetaToolDetail__Output,
  SkillToolDetail,
  SkillToolDetail__Output,
  SubsessionToolDetail,
  SubsessionToolDetail__Output,
  ToolInvocationMeta,
  ToolInvocationMeta__Output,
  ToolOrigin,
  WorkspaceMountToolDetail,
  WorkspaceMountToolDetail__Output,
} from '../proto-loader';
import type { BrowserControlState__Output } from '../gen/verdor/core/v1/BrowserControlState';

// ==============================
// 导出 Proto 强类型重导出
// ==============================

export type {
  ArtifactToolAction,
  ArtifactToolDetail,
  ArtifactToolDetail__Output,
  AutomationToolDetail,
  AutomationToolDetail__Output,
  BrowserToolAction,
  BrowserToolDetail,
  BrowserToolDetail__Output,
  CommentToolAction,
  CommentToolDetail,
  CommentToolDetail__Output,
  ComputerToolAction,
  ComputerToolDetail,
  ComputerToolDetail__Output,
  NativeToolDomain,
  NativeToolPhase,
  NativeToolUpdatedEvent,
  NativeToolUpdatedEvent__Output,
  PluginToolDetail,
  PluginToolDetail__Output,
  SessionMetaToolDetail,
  SessionMetaToolDetail__Output,
  SkillToolDetail,
  SkillToolDetail__Output,
  SubsessionToolDetail,
  SubsessionToolDetail__Output,
  ToolInvocationMeta,
  ToolInvocationMeta__Output,
  ToolOrigin,
  WorkspaceMountToolDetail,
  WorkspaceMountToolDetail__Output,
};

/** `ToolInvocationMeta__Output['detail']` 的所有合法判别字符串键。 */
export type ToolInvocationDetailKind = NonNullable<ToolInvocationMeta__Output['detail']>;

// ==============================
// 导出终态单调守卫与双运行时归一化器
// ==============================

const TERMINAL_NATIVE_PHASES = new Set<string>([
  'NATIVE_TOOL_PHASE_SUCCEEDED',
  'NATIVE_TOOL_PHASE_FAILED',
  'NATIVE_TOOL_PHASE_DENIED',
  'NATIVE_TOOL_PHASE_CANCELLED',
]);

/**
 * 判断内置工具执行阶段是否已达到不可逆终态（用于阻止快照重放或迟到更新帧造成状态倒退）。
 */
export function isTerminalNativeToolPhase(phase?: string | null): boolean {
  return typeof phase === 'string' && TERMINAL_NATIVE_PHASES.has(phase);
}

/**
 * 合并先后到达的两份 {@link ToolInvocationMeta__Output}，严格执行终态单调锁并无损保留非空细节字段。
 */
export function mergeToolInvocationMeta(
  previous: ToolInvocationMeta__Output | null | undefined,
  incoming: ToolInvocationMeta__Output | null | undefined,
): ToolInvocationMeta__Output | undefined {
  if (!incoming) return previous ?? undefined;
  if (!previous) return incoming;
  if (isTerminalNativeToolPhase(previous.phase) && !isTerminalNativeToolPhase(incoming.phase)) {
    return previous;
  }

  const nextDetail = incoming.detail ?? previous.detail;
  const merged: ToolInvocationMeta__Output = {
    origin:
      incoming.origin && incoming.origin !== 'TOOL_ORIGIN_UNSPECIFIED'
        ? incoming.origin
        : previous.origin,
    canonicalName: incoming.canonicalName || previous.canonicalName,
    serverId: incoming.serverId || previous.serverId,
    nativeDomain:
      incoming.nativeDomain && incoming.nativeDomain !== 'NATIVE_TOOL_DOMAIN_UNSPECIFIED'
        ? incoming.nativeDomain
        : previous.nativeDomain,
    nativeAction: incoming.nativeAction || previous.nativeAction,
    nativeExecutionId: incoming.nativeExecutionId || previous.nativeExecutionId,
    phase:
      incoming.phase && incoming.phase !== 'NATIVE_TOOL_PHASE_UNSPECIFIED'
        ? incoming.phase
        : previous.phase,
    synthetic: incoming.synthetic,
    ...(nextDetail ? { detail: nextDetail } : {}),
  };

  if (nextDetail === 'browser') {
    const prevD = previous.browser;
    const incD = incoming.browser;
    if (prevD && incD) {
      merged.browser = {
        ...prevD,
        ...incD,
        action:
          incD.action && incD.action !== 'BROWSER_TOOL_ACTION_UNSPECIFIED'
            ? incD.action
            : prevD.action,
        tabId: incD.tabId || prevD.tabId,
        displayHost: incD.displayHost || prevD.displayHost,
        pageTitle: incD.pageTitle || prevD.pageTitle,
        urlSummary: incD.urlSummary || prevD.urlSummary,
        targetLabel: incD.targetLabel || prevD.targetLabel,
        controlState:
          incD.controlState && incD.controlState !== 'BROWSER_CONTROL_STATE_UNSPECIFIED'
            ? incD.controlState
            : prevD.controlState,
        releaseReason: incD.releaseReason || prevD.releaseReason,
        errorCode: incD.errorCode || prevD.errorCode,
        hasScreenshot: incD.hasScreenshot || prevD.hasScreenshot,
        tabCount: incD.tabCount || prevD.tabCount,
        controlEpoch:
          incD.controlEpoch && incD.controlEpoch !== '0' ? incD.controlEpoch : prevD.controlEpoch,
        subAction: incD.subAction || prevD.subAction,
        previewOnly: incD.previewOnly || prevD.previewOnly,
      };
    } else if (incD ?? prevD) {
      merged.browser = incD ?? prevD;
    }
  } else if (nextDetail === 'artifact') {
    const prevD = previous.artifact;
    const incD = incoming.artifact;
    if (prevD && incD) {
      merged.artifact = {
        ...prevD,
        ...incD,
        action:
          incD.action && incD.action !== 'ARTIFACT_TOOL_ACTION_UNSPECIFIED'
            ? incD.action
            : prevD.action,
        artifactId: incD.artifactId || prevD.artifactId,
        title: incD.title || prevD.title,
        typeName: incD.typeName || prevD.typeName,
        version: incD.version && incD.version !== '0' ? incD.version : prevD.version,
        baseVersion:
          incD.baseVersion && incD.baseVersion !== '0' ? incD.baseVersion : prevD.baseVersion,
        fileCount: incD.fileCount || prevD.fileCount,
        changedPathsCount: incD.changedPathsCount || prevD.changedPathsCount,
        conflict: incD.conflict || prevD.conflict,
        latestVersion:
          incD.latestVersion && incD.latestVersion !== '0'
            ? incD.latestVersion
            : prevD.latestVersion,
        note: incD.note || prevD.note,
        linkedMountId: incD.linkedMountId || prevD.linkedMountId,
        linkedRelativePath: incD.linkedRelativePath || prevD.linkedRelativePath,
        restoredFromVersion:
          incD.restoredFromVersion && incD.restoredFromVersion !== '0'
            ? incD.restoredFromVersion
            : prevD.restoredFromVersion,
        deleted: incD.deleted || prevD.deleted,
        isNewArtifact: incD.isNewArtifact || prevD.isNewArtifact,
      };
    } else if (incD ?? prevD) {
      merged.artifact = incD ?? prevD;
    }
  } else if (nextDetail) {
    const activePayload = incoming[nextDetail] ?? previous[nextDetail];
    if (activePayload) {
      (merged as unknown as Record<string, unknown>)[nextDetail] = activePayload;
    }
  }

  return merged;
}

function asRecord(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

function readStr(obj: Record<string, unknown>, camel: string, snake?: string): string {
  const val = obj[camel] ?? (snake ? obj[snake] : undefined);
  return typeof val === 'string' ? val : '';
}

function readBool(obj: Record<string, unknown>, camel: string, snake?: string): boolean {
  const val = obj[camel] ?? (snake ? obj[snake] : undefined);
  return Boolean(val);
}

function readUint32(obj: Record<string, unknown>, camel: string, snake?: string): number {
  const val = obj[camel] ?? (snake ? obj[snake] : undefined);
  if (typeof val === 'number' && Number.isFinite(val)) return Math.max(0, Math.floor(val));
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return Math.max(0, Math.floor(parsed));
  }
  return 0;
}

function readUint64Str(obj: Record<string, unknown>, camel: string, snake?: string): string {
  const val = obj[camel] ?? (snake ? obj[snake] : undefined);
  if (typeof val === 'string' && val.trim() !== '') return val.trim();
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) return String(Math.floor(val));
  if (typeof val === 'bigint' && val >= 0n) return val.toString();
  return '0';
}

function readStrArray(obj: Record<string, unknown>, camel: string, snake?: string): string[] {
  const val = obj[camel] ?? (snake ? obj[snake] : undefined);
  if (!Array.isArray(val)) return [];
  return val.filter((v): v is string => typeof v === 'string');
}

const ORIGIN_BY_NUM = [
  'TOOL_ORIGIN_UNSPECIFIED',
  'TOOL_ORIGIN_HARNESS_BUILTIN',
  'TOOL_ORIGIN_VERDOR_NATIVE',
  'TOOL_ORIGIN_VERDOR_PLUGIN',
  'TOOL_ORIGIN_EXTERNAL_MCP',
] as const;

const DOMAIN_BY_NUM = [
  'NATIVE_TOOL_DOMAIN_UNSPECIFIED',
  'NATIVE_TOOL_DOMAIN_BROWSER',
  'NATIVE_TOOL_DOMAIN_ARTIFACT',
  'NATIVE_TOOL_DOMAIN_COMMENT',
  'NATIVE_TOOL_DOMAIN_COMPUTER',
  'NATIVE_TOOL_DOMAIN_SUBSESSION',
  'NATIVE_TOOL_DOMAIN_WORKSPACE_MOUNT',
  'NATIVE_TOOL_DOMAIN_AUTOMATION',
  'NATIVE_TOOL_DOMAIN_SKILL',
  'NATIVE_TOOL_DOMAIN_SESSION_META',
] as const;

const PHASE_BY_NUM = [
  'NATIVE_TOOL_PHASE_UNSPECIFIED',
  'NATIVE_TOOL_PHASE_PREPARING',
  'NATIVE_TOOL_PHASE_RUNNING',
  'NATIVE_TOOL_PHASE_WAITING_APPROVAL',
  'NATIVE_TOOL_PHASE_WAITING_HUMAN',
  'NATIVE_TOOL_PHASE_SUCCEEDED',
  'NATIVE_TOOL_PHASE_FAILED',
  'NATIVE_TOOL_PHASE_DENIED',
  'NATIVE_TOOL_PHASE_CANCELLED',
] as const;

function readEnum<T extends string>(
  obj: Record<string, unknown>,
  camel: string,
  snake: string,
  fallback: T,
  byNum?: readonly string[],
): T {
  const val = obj[camel] ?? obj[snake];
  if (typeof val === 'string' && val.trim()) return val.trim() as T;
  if (typeof val === 'number' && byNum && val >= 0 && val < byNum.length) {
    return byNum[val] as T;
  }
  return fallback;
}

const BROWSER_ACTION_BY_NUM = [
  'BROWSER_TOOL_ACTION_UNSPECIFIED',
  'BROWSER_TOOL_ACTION_LIST_TABS',
  'BROWSER_TOOL_ACTION_OPEN',
  'BROWSER_TOOL_ACTION_NAVIGATE',
  'BROWSER_TOOL_ACTION_SNAPSHOT',
  'BROWSER_TOOL_ACTION_CLICK',
  'BROWSER_TOOL_ACTION_HOVER',
  'BROWSER_TOOL_ACTION_DRAG',
  'BROWSER_TOOL_ACTION_FILL',
  'BROWSER_TOOL_ACTION_SELECT',
  'BROWSER_TOOL_ACTION_UPLOAD_FILE',
  'BROWSER_TOOL_ACTION_PRESS',
  'BROWSER_TOOL_ACTION_SCROLL',
  'BROWSER_TOOL_ACTION_HANDLE_DIALOG',
  'BROWSER_TOOL_ACTION_TEMPORARY_RELEASE',
  'BROWSER_TOOL_ACTION_WAIT',
  'BROWSER_TOOL_ACTION_SCREENSHOT',
  'BROWSER_TOOL_ACTION_CONSOLE',
  'BROWSER_TOOL_ACTION_NETWORK',
  'BROWSER_TOOL_ACTION_CLOSE_TAB',
  'BROWSER_TOOL_ACTION_EVALUATE',
  'BROWSER_TOOL_ACTION_CDP_COMMAND',
] as const;

const ARTIFACT_ACTION_BY_NUM = [
  'ARTIFACT_TOOL_ACTION_UNSPECIFIED',
  'ARTIFACT_TOOL_ACTION_CREATE',
  'ARTIFACT_TOOL_ACTION_UPDATE',
  'ARTIFACT_TOOL_ACTION_IMPORT',
  'ARTIFACT_TOOL_ACTION_READ',
  'ARTIFACT_TOOL_ACTION_LIST',
  'ARTIFACT_TOOL_ACTION_DELETE',
  'ARTIFACT_TOOL_ACTION_VERSIONS',
  'ARTIFACT_TOOL_ACTION_RESTORE',
  'ARTIFACT_TOOL_ACTION_LIST_TYPES',
  'ARTIFACT_TOOL_ACTION_READ_TYPE',
] as const;

const COMMENT_ACTION_BY_NUM = [
  'COMMENT_TOOL_ACTION_UNSPECIFIED',
  'COMMENT_TOOL_ACTION_READ',
  'COMMENT_TOOL_ACTION_REPLY',
  'COMMENT_TOOL_ACTION_RESOLVE',
] as const;

const COMPUTER_ACTION_BY_NUM = [
  'COMPUTER_TOOL_ACTION_UNSPECIFIED',
  'COMPUTER_TOOL_ACTION_STATUS',
  'COMPUTER_TOOL_ACTION_LIST_WINDOWS',
  'COMPUTER_TOOL_ACTION_SELECT_WINDOW',
  'COMPUTER_TOOL_ACTION_OPEN_APP',
  'COMPUTER_TOOL_ACTION_OBSERVE',
  'COMPUTER_TOOL_ACTION_ACT',
  'COMPUTER_TOOL_ACTION_RELEASE',
] as const;

function normalizeBrowserDetail(raw: unknown): BrowserToolDetail__Output | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  return {
    action: readEnum<BrowserToolDetail__Output['action']>(
      obj,
      'action',
      'action',
      'BROWSER_TOOL_ACTION_UNSPECIFIED',
      BROWSER_ACTION_BY_NUM,
    ),
    tabId: readStr(obj, 'tabId', 'tab_id'),
    displayHost: readStr(obj, 'displayHost', 'display_host'),
    pageTitle: readStr(obj, 'pageTitle', 'page_title'),
    urlSummary: readStr(obj, 'urlSummary', 'url_summary'),
    targetLabel: readStr(obj, 'targetLabel', 'target_label'),
    controlState: readEnum<BrowserControlState__Output>(
      obj,
      'controlState',
      'control_state',
      'BROWSER_CONTROL_STATE_UNSPECIFIED',
    ),
    releaseReason: readStr(obj, 'releaseReason', 'release_reason'),
    errorCode: readStr(obj, 'errorCode', 'error_code'),
    hasScreenshot: readBool(obj, 'hasScreenshot', 'has_screenshot'),
    tabCount: readUint32(obj, 'tabCount', 'tab_count'),
    controlEpoch: readUint64Str(obj, 'controlEpoch', 'control_epoch'),
    subAction: readStr(obj, 'subAction', 'sub_action'),
    previewOnly: readBool(obj, 'previewOnly', 'preview_only'),
  };
}

function normalizeArtifactDetail(raw: unknown): ArtifactToolDetail__Output | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  return {
    action: readEnum<ArtifactToolDetail__Output['action']>(
      obj,
      'action',
      'action',
      'ARTIFACT_TOOL_ACTION_UNSPECIFIED',
      ARTIFACT_ACTION_BY_NUM,
    ),
    artifactId: readStr(obj, 'artifactId', 'artifact_id'),
    title: readStr(obj, 'title', 'title'),
    typeName: readStr(obj, 'typeName', 'type_name'),
    version: readUint64Str(obj, 'version', 'version'),
    baseVersion: readUint64Str(obj, 'baseVersion', 'base_version'),
    fileCount: readUint32(obj, 'fileCount', 'file_count'),
    changedPathsCount: readUint32(obj, 'changedPathsCount', 'changed_paths_count'),
    conflict: readBool(obj, 'conflict', 'conflict'),
    latestVersion: readUint64Str(obj, 'latestVersion', 'latest_version'),
    note: readStr(obj, 'note', 'note'),
    linkedMountId: readStr(obj, 'linkedMountId', 'linked_mount_id'),
    linkedRelativePath: readStr(obj, 'linkedRelativePath', 'linked_relative_path'),
    restoredFromVersion: readUint64Str(obj, 'restoredFromVersion', 'restored_from_version'),
    deleted: readBool(obj, 'deleted', 'deleted'),
    isNewArtifact: readBool(obj, 'isNewArtifact', 'is_new_artifact'),
  };
}

function normalizeCommentDetail(raw: unknown): CommentToolDetail__Output | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  return {
    action: readEnum<CommentToolDetail__Output['action']>(
      obj,
      'action',
      'action',
      'COMMENT_TOOL_ACTION_UNSPECIFIED',
      COMMENT_ACTION_BY_NUM,
    ),
    artifactId: readStr(obj, 'artifactId', 'artifact_id'),
    filePath: readStr(obj, 'filePath', 'file_path'),
    threadId: readStr(obj, 'threadId', 'thread_id'),
    resolved: readBool(obj, 'resolved', 'resolved'),
    commentCount: readUint32(obj, 'commentCount', 'comment_count'),
    targetKind: readStr(obj, 'targetKind', 'target_kind'),
    targetId: readStr(obj, 'targetId', 'target_id'),
    lineNumber: readUint32(obj, 'lineNumber', 'line_number'),
  };
}

function normalizeComputerDetail(raw: unknown): ComputerToolDetail__Output | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  return {
    action: readEnum<ComputerToolDetail__Output['action']>(
      obj,
      'action',
      'action',
      'COMPUTER_TOOL_ACTION_UNSPECIFIED',
      COMPUTER_ACTION_BY_NUM,
    ),
    actCategory: readStr(obj, 'actCategory', 'act_category'),
    appDisplayName: readStr(obj, 'appDisplayName', 'app_display_name'),
    delivery: readStr(obj, 'delivery', 'delivery'),
    redacted: readBool(obj, 'redacted', 'redacted'),
  };
}

function normalizeSubsessionDetail(raw: unknown): SubsessionToolDetail__Output | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  return {
    action: readStr(obj, 'action', 'action'),
    targetSessionId: readStr(obj, 'targetSessionId', 'target_session_id'),
    title: readStr(obj, 'title', 'title'),
    providerId: readStr(obj, 'providerId', 'provider_id'),
    modelId: readStr(obj, 'modelId', 'model_id'),
    isolatedWorktree: readBool(obj, 'isolatedWorktree', 'isolated_worktree'),
    subsessionState: readStr(obj, 'subsessionState', 'subsession_state'),
    handoverToUser: readBool(obj, 'handoverToUser', 'handover_to_user'),
    itemCount: readUint32(obj, 'itemCount', 'item_count'),
  };
}

function normalizeWorkspaceMountDetail(raw: unknown): WorkspaceMountToolDetail__Output | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  return {
    action: readStr(obj, 'action', 'action'),
    workspaceName: readStr(obj, 'workspaceName', 'workspace_name'),
    repoDisplayNames: readStrArray(obj, 'repoDisplayNames', 'repo_display_names'),
    totalItemCount: readUint32(obj, 'totalItemCount', 'total_item_count'),
    branchSummary: readStr(obj, 'branchSummary', 'branch_summary'),
  };
}

function normalizeAutomationDetail(raw: unknown): AutomationToolDetail__Output | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  return {
    action: readStr(obj, 'action', 'action'),
    scheduleId: readStr(obj, 'scheduleId', 'schedule_id'),
    title: readStr(obj, 'title', 'title'),
    runId: readStr(obj, 'runId', 'run_id'),
    status: readStr(obj, 'status', 'status'),
    triggerKind: readStr(obj, 'triggerKind', 'trigger_kind'),
  };
}

function normalizeSkillDetail(raw: unknown): SkillToolDetail__Output | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  return {
    action: readStr(obj, 'action', 'action'),
    skillName: readStr(obj, 'skillName', 'skill_name'),
    skillCount: readUint32(obj, 'skillCount', 'skill_count'),
    contentBytes: readUint64Str(obj, 'contentBytes', 'content_bytes'),
  };
}

function normalizeSessionMetaDetail(raw: unknown): SessionMetaToolDetail__Output | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  return {
    action: readStr(obj, 'action', 'action'),
    tagNames: readStrArray(obj, 'tagNames', 'tag_names'),
    proposedName: readStr(obj, 'proposedName', 'proposed_name'),
    worktreeAction: readStr(obj, 'worktreeAction', 'worktree_action'),
    subAction: readStr(obj, 'subAction', 'sub_action'),
  };
}

function normalizePluginDetail(raw: unknown): PluginToolDetail__Output | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  return {
    pluginId: readStr(obj, 'pluginId', 'plugin_id'),
    pluginDisplayName: readStr(obj, 'pluginDisplayName', 'plugin_display_name'),
    toolName: readStr(obj, 'toolName', 'tool_name'),
    requiresApproval: readBool(obj, 'requiresApproval', 'requires_approval'),
  };
}

/**
 * 将来自 Electron gRPC 或纯静态 Web SPA Connect-Web ProtoJSON 的原始工具元数据对象
 * 归一化为严格的 {@link ToolInvocationMeta__Output}（自动补齐 `oneof detail` 判别串）。
 */
export function normalizeToolInvocationMeta(raw: unknown): ToolInvocationMeta__Output | undefined {
  const obj = asRecord(raw);
  if (!obj) return undefined;

  const origin = readEnum<ToolInvocationMeta__Output['origin']>(
    obj,
    'origin',
    'origin',
    'TOOL_ORIGIN_UNSPECIFIED',
    ORIGIN_BY_NUM,
  );
  const canonicalName = readStr(obj, 'canonicalName', 'canonical_name');
  const nativeDomain = readEnum<ToolInvocationMeta__Output['nativeDomain']>(
    obj,
    'nativeDomain',
    'native_domain',
    'NATIVE_TOOL_DOMAIN_UNSPECIFIED',
    DOMAIN_BY_NUM,
  );

  // 空元数据直接返回 undefined，避免旧版历史消息产生空对象干扰兜底分支。
  if (
    origin === 'TOOL_ORIGIN_UNSPECIFIED' &&
    !canonicalName &&
    nativeDomain === 'NATIVE_TOOL_DOMAIN_UNSPECIFIED'
  ) {
    return undefined;
  }

  const browser = normalizeBrowserDetail(obj.browser);
  const artifact = normalizeArtifactDetail(obj.artifact);
  const comment = normalizeCommentDetail(obj.comment);
  const computer = normalizeComputerDetail(obj.computer);
  const subsession = normalizeSubsessionDetail(obj.subsession);
  const workspaceMount = normalizeWorkspaceMountDetail(obj.workspaceMount ?? obj.workspace_mount);
  const automation = normalizeAutomationDetail(obj.automation);
  const skill = normalizeSkillDetail(obj.skill);
  const sessionMeta = normalizeSessionMetaDetail(obj.sessionMeta ?? obj.session_meta);
  const plugin = normalizePluginDetail(obj.plugin);

  let detail: ToolInvocationDetailKind | undefined;
  if (browser) detail = 'browser';
  else if (artifact) detail = 'artifact';
  else if (comment) detail = 'comment';
  else if (computer) detail = 'computer';
  else if (subsession) detail = 'subsession';
  else if (workspaceMount) detail = 'workspaceMount';
  else if (automation) detail = 'automation';
  else if (skill) detail = 'skill';
  else if (sessionMeta) detail = 'sessionMeta';
  else if (plugin) detail = 'plugin';

  return {
    origin,
    canonicalName,
    serverId: readStr(obj, 'serverId', 'server_id'),
    nativeDomain,
    nativeAction: readStr(obj, 'nativeAction', 'native_action'),
    nativeExecutionId: readStr(obj, 'nativeExecutionId', 'native_execution_id'),
    phase: readEnum<ToolInvocationMeta__Output['phase']>(
      obj,
      'phase',
      'phase',
      'NATIVE_TOOL_PHASE_UNSPECIFIED',
      PHASE_BY_NUM,
    ),
    synthetic: readBool(obj, 'synthetic', 'synthetic'),
    ...(browser ? { browser } : {}),
    ...(artifact ? { artifact } : {}),
    ...(comment ? { comment } : {}),
    ...(computer ? { computer } : {}),
    ...(subsession ? { subsession } : {}),
    ...(workspaceMount ? { workspaceMount } : {}),
    ...(automation ? { automation } : {}),
    ...(skill ? { skill } : {}),
    ...(sessionMeta ? { sessionMeta } : {}),
    ...(plugin ? { plugin } : {}),
    ...(detail ? { detail } : {}),
  };
}
