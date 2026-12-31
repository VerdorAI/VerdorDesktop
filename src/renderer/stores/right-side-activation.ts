/**
 * `[Renderer]` 工作台右侧栏内置模块与开放插件统一激活态求值引擎（`design/0102`）。
 *
 * @remarks
 * 本模块是右侧栏「启动台」「顶栏 `+` 菜单」「原位失活引导门禁 `<RightInactiveSurfaceGate>`」的单一真源：
 * - **内置 6 模块**：依据 `RightSideActivationContext` 执行确定性纯函数判定（无项目态的 `$HOME`
 *   绝不将 `hasWorkspace` 置为 `true`，确保 `git` 与需要项目的插件准确保持置灰禁用）；
 * - **开放插件（三运行时平等）**：
 *   1. 阶段 1（客户端 0ms 纯内存静态求值）：判定 `contexts`、`allowArchivedSession`、顶层前提与 1 层 `anyOf`；
 *      若纯客户端条件即可确定激活或失活，零 RPC、零进程启动直接得出结果；
 *   2. 阶段 2（守护进程统一批量求值）：当分支涉及 `anyWorkspaceFiles` / `allWorkspaceFiles` /
 *      `requiredSettings` / `requiredSecrets` 或 `dynamicCheck === true` 时，经 120ms 防抖批量调用
 *      `PluginService.EvaluatePluginActivations` 并按上下文指纹 + TTL 缓存；老版 Daemon 返回
 *      `UNIMPLEMENTED` 时按节点静默降级为纯客户端静态求值。
 */

import * as React from 'react';
import { create } from 'zustand';
import {
  hasArtifactsV1Capability,
  type PluginActivationClauseDto,
  type PluginActivationResultDto,
  type PluginInactiveActionDto,
  type PluginSurfaceActivationDto,
  type RightSideModuleId,
} from '@shared/types/index';
import { rendererI18n } from '@/i18n';
import { getVerdorClient } from '@/platform/runtime';
import {
  deriveNodeIdFromConnection,
  resolveNodeHomeDir,
  useConnectionStore,
} from './connection.store';
import {
  resolveEffectiveDraftMountSpecs,
  resolveSessionMounts,
  useProjectStore,
} from './project.store';
import { useSessionStore } from './session.store';
import { useUiStore } from './ui.store';
import { useWorkspaceStore } from './workspace.store';
import { registerPluginActivationInvalidator } from './plugin/helpers';
import { isBuiltInRightSideModule, isPluginTabId } from './ui/pane-helpers';
import type { RightSidePluginSlot, RightSideTabId } from './ui/types';

// ==============================
// 导出上下文与激活裁决类型契约
// ==============================

/** 工作台右侧栏统一派生上下文快照（覆盖欢迎态与会话态）。 */
export interface RightSideActivationContext {
  readonly surface: 'right_side';
  readonly contextKind: 'welcome' | 'session';
  readonly nodeId: string;
  readonly sessionId: string | null;
  readonly isArchivedSession: boolean;
  /** 是否显式选择或挂载了至少 1 个项目/工作区（绝不含无项目态 `$HOME` 兜底）。 */
  readonly hasWorkspace: boolean;
  readonly repoIds: readonly string[];
  readonly workspaceRoots: readonly string[];
  readonly hasGitRepo: boolean;
  /** 去重小写后的 Git 托管平台标识集合（如 `github` / `gitlab` / `gitea` / `bitbucket` / `local`）。 */
  readonly gitHostKinds: readonly string[];
  /** 当前连接节点的宿主机主目录（来自 `HandshakeResponse.home_dir` 或终端回填）。 */
  readonly nodeHomeDir: string;
}

/** 单个内置模块或插件在当前上下文下的激活裁决结果。 */
export interface RightSideActivationDecision {
  readonly active: boolean;
  readonly reasonCode: string;
  readonly reasonMessage: string;
  readonly inactiveAction: PluginInactiveActionDto;
  readonly degraded?: boolean;
  readonly evaluating?: boolean;
}

/** 客户端纯静态求值中间结果（含是否需要下沉至守护进程进一步核验的标记）。 */
export interface PluginClientStaticEvaluation {
  readonly decision: RightSideActivationDecision;
  readonly needsDaemonEvaluation: boolean;
}

const DEFAULT_FALLBACK_ACTIVATION: PluginSurfaceActivationDto = Object.freeze({
  contexts: Object.freeze(['session'] as const),
  allowArchivedSession: true,
  requiresWorkspace: false,
  requiresGitRepo: false,
  gitHostKinds: Object.freeze([]),
  anyWorkspaceFiles: Object.freeze([]),
  allWorkspaceFiles: Object.freeze([]),
  requiredSettings: Object.freeze([]),
  requiredSecrets: Object.freeze([]),
  anyOf: Object.freeze([]),
  dynamicCheck: false,
  inactiveHint: '',
  inactiveAction: '',
  requiresDaemonEvaluation: false,
});

const EVALUATION_DEBOUNCE_MS = 120;
const DEFAULT_TTL_MS = 30_000;
const MIN_TTL_MS = 5_000;
const MAX_TTL_MS = 300_000;

// ==============================
// 导出纯函数求值引擎（内置模块 & 插件静态规则）
// ==============================

/**
 * 将原因码翻译为合规的用户友好提示文案（遵守 `spec/0007`）。
 */
export function formatActivationReasonMessage(
  reasonCode: string,
  customHint?: string | null,
): string {
  const hint = (customHint ?? '').trim();
  if (hint) return hint;
  const t = rendererI18n.t.bind(rendererI18n);
  switch (reasonCode) {
    case 'workspace_required':
      return t('rightSide:activation.reasonWorkspaceRequired');
    case 'git_repo_required':
      return t('rightSide:activation.reasonGitRepoRequired');
    case 'git_host_mismatch':
      return t('rightSide:activation.reasonGitHostMismatch');
    case 'workspace_files_missing':
      return t('rightSide:activation.reasonWorkspaceFilesMissing');
    case 'setting_required':
      return t('rightSide:activation.reasonSettingRequired');
    case 'secret_required':
      return t('rightSide:activation.reasonSecretRequired');
    case 'session_required':
      return t('rightSide:activation.reasonSessionRequired');
    case 'archived_session_readonly':
      return t('rightSide:activation.reasonArchivedReadonly');
    default:
      return t('rightSide:activation.reasonGeneric');
  }
}

/**
 * 对内置 6 个右侧协作模块执行确定性纯函数激活评估（`design/0102 §工作方式.1`）。
 */
export function evaluateBuiltInModuleActivation(
  moduleId: RightSideModuleId,
  ctx: RightSideActivationContext,
  options?: { readonly artifactsSupported?: boolean },
): RightSideActivationDecision {
  switch (moduleId) {
    case 'terminal':
    case 'files':
    case 'browser':
      return {
        active: true,
        reasonCode: '',
        reasonMessage: '',
        inactiveAction: '',
      };

    case 'git': {
      if (!ctx.hasWorkspace) {
        return {
          active: false,
          reasonCode: 'workspace_required',
          reasonMessage: formatActivationReasonMessage('workspace_required'),
          inactiveAction: 'select_project',
        };
      }
      if (!ctx.hasGitRepo) {
        return {
          active: false,
          reasonCode: 'git_repo_required',
          reasonMessage: formatActivationReasonMessage('git_repo_required'),
          inactiveAction: 'select_project',
        };
      }
      return {
        active: true,
        reasonCode: '',
        reasonMessage: '',
        inactiveAction: '',
      };
    }

    case 'board': {
      if (ctx.contextKind !== 'session' || !ctx.sessionId) {
        return {
          active: false,
          reasonCode: 'session_required',
          reasonMessage: formatActivationReasonMessage('session_required'),
          inactiveAction: 'start_session',
        };
      }
      return {
        active: true,
        reasonCode: '',
        reasonMessage: '',
        inactiveAction: '',
      };
    }

    case 'artifacts': {
      if (ctx.contextKind !== 'session' || !ctx.sessionId) {
        return {
          active: false,
          reasonCode: 'session_required',
          reasonMessage: formatActivationReasonMessage('session_required'),
          inactiveAction: 'start_session',
        };
      }
      if (options?.artifactsSupported === false) {
        return {
          active: false,
          reasonCode: 'unsupported',
          reasonMessage: formatActivationReasonMessage('unsupported'),
          inactiveAction: '',
        };
      }
      return {
        active: true,
        reasonCode: '',
        reasonMessage: '',
        inactiveAction: '',
      };
    }
  }
}

/**
 * 阶段 1：对单个插件的 `rightSide.activation` 执行客户端 0ms 纯内存静态求值。
 *
 * @remarks
 * - 若 `activation` 为空（老版 Daemon 未下发），默认回退为 `contexts: ['session']`、`allowArchivedSession: true`；
 * - 若纯客户端条件已确定不满足，直接返回 `active: false, needsDaemonEvaluation: false`（零 RPC）；
 * - 若至少一条分支仅靠纯客户端条件即满足且 `dynamicCheck === false`，直接返回 `active: true, needsDaemonEvaluation: false`；
 * - 若需文件/配置/凭据或 `dynamicCheck` 才能决定，则返回 `needsDaemonEvaluation: true` 交由阶段 2 批量评估。
 */
export function evaluatePluginClientStaticActivation(
  rawActivation: PluginSurfaceActivationDto | undefined | null,
  ctx: RightSideActivationContext,
): PluginClientStaticEvaluation {
  const act = rawActivation ?? DEFAULT_FALLBACK_ACTIVATION;
  const contexts = act.contexts.length > 0 ? act.contexts : DEFAULT_FALLBACK_ACTIVATION.contexts;

  if (!contexts.includes(ctx.contextKind)) {
    const isNeedSession = ctx.contextKind === 'welcome' && contexts.includes('session');
    const reasonCode = isNeedSession ? 'session_required' : 'context_unsupported';
    const action: PluginInactiveActionDto = isNeedSession
      ? 'start_session'
      : act.inactiveAction;
    return {
      decision: {
        active: false,
        reasonCode,
        reasonMessage: formatActivationReasonMessage(
          reasonCode,
          isNeedSession ? '' : act.inactiveHint,
        ),
        inactiveAction: action,
      },
      needsDaemonEvaluation: false,
    };
  }

  if (ctx.contextKind === 'session' && ctx.isArchivedSession && !act.allowArchivedSession) {
    return {
      decision: {
        active: false,
        reasonCode: 'archived_session_readonly',
        reasonMessage: formatActivationReasonMessage(
          'archived_session_readonly',
          act.inactiveHint,
        ),
        inactiveAction: act.inactiveAction,
      },
      needsDaemonEvaluation: false,
    };
  }

  // 检查顶层共享前提的纯客户端部分
  const topClientCheck = checkClauseClientPredicates(act, ctx);
  if (!topClientCheck.ok) {
    return {
      decision: {
        active: false,
        reasonCode: topClientCheck.reasonCode,
        reasonMessage: formatActivationReasonMessage(
          topClientCheck.reasonCode,
          act.inactiveHint,
        ),
        inactiveAction: act.inactiveAction || defaultActionForReason(topClientCheck.reasonCode),
      },
      needsDaemonEvaluation: false,
    };
  }

  const topHasDaemonPredicates = clauseHasDaemonPredicates(act);

  if (act.anyOf.length === 0) {
    const needsDaemon = topHasDaemonPredicates || act.dynamicCheck;
    return {
      decision: {
        active: true,
        reasonCode: '',
        reasonMessage: '',
        inactiveAction: '',
        ...(needsDaemon ? { evaluating: true } : {}),
      },
      needsDaemonEvaluation: needsDaemon,
    };
  }

  // 存在 1 层 anyOf：按分支评估纯客户端条件
  let anyBranchPureClientSatisfied = false;
  let anyBranchCouldSatisfyViaDaemon = false;
  let firstFailureReason = '';

  for (const clause of act.anyOf) {
    const clientResult = checkClauseClientPredicates(clause, ctx);
    if (!clientResult.ok) {
      if (!firstFailureReason) firstFailureReason = clientResult.reasonCode;
      continue;
    }
    if (!clauseHasDaemonPredicates(clause)) {
      anyBranchPureClientSatisfied = true;
    } else {
      anyBranchCouldSatisfyViaDaemon = true;
    }
  }

  if (anyBranchPureClientSatisfied) {
    const needsDaemon = topHasDaemonPredicates || act.dynamicCheck;
    return {
      decision: {
        active: true,
        reasonCode: '',
        reasonMessage: '',
        inactiveAction: '',
        ...(needsDaemon ? { evaluating: true } : {}),
      },
      needsDaemonEvaluation: needsDaemon,
    };
  }

  if (anyBranchCouldSatisfyViaDaemon) {
    // 至少一条分支纯客户端条件已满足，但取决于 Daemon 侧文件/配置/凭据核验
    return {
      decision: {
        active: false,
        reasonCode: firstFailureReason || 'workspace_files_missing',
        reasonMessage: formatActivationReasonMessage(
          firstFailureReason || 'workspace_files_missing',
          act.inactiveHint,
        ),
        inactiveAction:
          act.inactiveAction || defaultActionForReason(firstFailureReason || 'setting_required'),
        evaluating: true,
      },
      needsDaemonEvaluation: true,
    };
  }

  const finalReason = firstFailureReason || 'workspace_required';
  return {
    decision: {
      active: false,
      reasonCode: finalReason,
      reasonMessage: formatActivationReasonMessage(finalReason, act.inactiveHint),
      inactiveAction: act.inactiveAction || defaultActionForReason(finalReason),
    },
    needsDaemonEvaluation: false,
  };
}

/** 构造用于缓存与防抖去重的确定性上下文指纹。 */
export function buildActivationContextFingerprint(
  ctx: RightSideActivationContext,
  locale: string,
): string {
  return [
    ctx.nodeId,
    ctx.contextKind,
    ctx.sessionId ?? '',
    ctx.isArchivedSession ? '1' : '0',
    ctx.hasWorkspace ? '1' : '0',
    ctx.hasGitRepo ? '1' : '0',
    ctx.repoIds.join(','),
    ctx.workspaceRoots.join('|'),
    ctx.gitHostKinds.join(','),
    locale,
  ].join('\0');
}

// ==============================
// 导出守护进程批量激活评估状态库（防抖 + 指纹缓存 + 老服务静默降级）
// ==============================

interface CachedDaemonActivationEntry {
  readonly result: PluginActivationResultDto;
  readonly expiresAtMs: number;
}

interface RightSideActivationStoreState {
  /** 按 `${fingerprint}::${pluginId}` 索引的守护进程批量求值结果缓存。 */
  cacheByKey: Record<string, CachedDaemonActivationEntry>;
  /** 正在发起批量评估的 `${fingerprint}::${pluginId}` 集合。 */
  inFlightKeys: Record<string, boolean>;
  /** 已确认返回 `UNIMPLEMENTED` 的旧版节点集合（静默降级为纯客户端静态求值）。 */
  unsupportedByNode: Record<string, boolean>;
  /** 单调失效版本号（由 `PluginUiEffectNotice.refreshActivation`、凭据/配置变更等驱动）。 */
  invalidationEpoch: number;

  /** 调度一次防抖（120ms）的批量守护进程激活求值请求。 */
  scheduleDaemonEvaluation: (
    ctx: RightSideActivationContext,
    pluginIds: readonly string[],
    locale: string,
  ) => void;
  /** 失效指定插件或全量激活评估缓存，驱动下一拍即时重算。 */
  invalidatePlugin: (pluginId?: string) => void;
  /** 重置全部缓存（用于断开连接或测试清理）。 */
  reset: () => void;
}

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let pendingEvalBatch: {
  ctx: RightSideActivationContext;
  pluginIds: Set<string>;
  locale: string;
  fingerprint: string;
} | null = null;

export const useRightSideActivationStore = create<RightSideActivationStoreState>((set, get) => ({
  cacheByKey: {},
  inFlightKeys: {},
  unsupportedByNode: {},
  invalidationEpoch: 0,

  scheduleDaemonEvaluation: (ctx, pluginIds, locale) => {
    const cleanNode = ctx.nodeId.trim();
    if (!cleanNode || get().unsupportedByNode[cleanNode]) return;
    const fingerprint = buildActivationContextFingerprint(ctx, locale);
    const now = Date.now();
    const state = get();
    const needed = pluginIds.filter((rawId) => {
      const pid = rawId.trim();
      if (!pid) return false;
      const cacheKey = `${fingerprint}::${pid}`;
      if (state.inFlightKeys[cacheKey]) return false;
      const hit = state.cacheByKey[cacheKey];
      return !hit || hit.expiresAtMs <= now;
    });
    if (needed.length === 0) return;

    if (pendingEvalBatch && pendingEvalBatch.fingerprint === fingerprint) {
      for (const pid of needed) pendingEvalBatch.pluginIds.add(pid);
    } else {
      pendingEvalBatch = {
        ctx,
        pluginIds: new Set(needed),
        locale,
        fingerprint,
      };
    }

    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      const batch = pendingEvalBatch;
      pendingEvalBatch = null;
      if (!batch || batch.pluginIds.size === 0) return;
      void executeDaemonEvaluationBatch(batch.ctx, [...batch.pluginIds], batch.locale, batch.fingerprint);
    }, EVALUATION_DEBOUNCE_MS);
  },

  invalidatePlugin: (pluginId) => {
    const cleanId = (pluginId ?? '').trim();
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    pendingEvalBatch = null;
    set((prev) => {
      if (!cleanId) {
        return {
          cacheByKey: {},
          inFlightKeys: {},
          invalidationEpoch: prev.invalidationEpoch + 1,
        };
      }
      const suffix = `::${cleanId}`;
      const nextCache: Record<string, CachedDaemonActivationEntry> = {};
      for (const [k, v] of Object.entries(prev.cacheByKey)) {
        if (!k.endsWith(suffix)) {
          nextCache[k] = v;
        }
      }
      const nextInFlight: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(prev.inFlightKeys)) {
        if (!k.endsWith(suffix)) {
          nextInFlight[k] = v;
        }
      }
      return {
        cacheByKey: nextCache,
        inFlightKeys: nextInFlight,
        invalidationEpoch: prev.invalidationEpoch + 1,
      };
    });
  },

  reset: () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    pendingEvalBatch = null;
    set({
      cacheByKey: {},
      inFlightKeys: {},
      unsupportedByNode: {},
      invalidationEpoch: 0,
    });
  },
}));

registerPluginActivationInvalidator((pluginId) => {
  useRightSideActivationStore.getState().invalidatePlugin(pluginId);
});

async function executeDaemonEvaluationBatch(
  ctx: RightSideActivationContext,
  pluginIds: readonly string[],
  locale: string,
  fingerprint: string,
): Promise<void> {
  const store = useRightSideActivationStore.getState();
  const nodeKey = ctx.nodeId.trim();
  if (!nodeKey || store.unsupportedByNode[nodeKey]) return;

  const baseClient = getVerdorClient();
  const client =
    nodeKey && nodeKey !== 'default-node' && typeof baseClient.forNode === 'function'
      ? baseClient.forNode(nodeKey)
      : baseClient;
  if (typeof client.evaluatePluginActivations !== 'function') {
    useRightSideActivationStore.setState((prev) => ({
      unsupportedByNode: { ...prev.unsupportedByNode, [nodeKey]: true },
    }));
    return;
  }

  const startEpoch = store.invalidationEpoch;
  const keys = pluginIds.map((pid) => `${fingerprint}::${pid}`);
  useRightSideActivationStore.setState((prev) => {
    const nextInFlight = { ...prev.inFlightKeys };
    for (const k of keys) nextInFlight[k] = true;
    return { inFlightKeys: nextInFlight };
  });

  try {
    const res = await client.evaluatePluginActivations({
      context: {
        surface: 'right_side',
        contextKind: ctx.contextKind,
        sessionId: ctx.sessionId ?? '',
        workspaceRoot: ctx.workspaceRoots[0] ?? '',
        repoIds: ctx.contextKind === 'welcome' ? [...ctx.repoIds] : [],
        isArchivedSession: ctx.isArchivedSession,
      },
      pluginIds: [...pluginIds],
      locale,
      nodeId: nodeKey,
    });

    if (res.unimplemented) {
      useRightSideActivationStore.setState((prev) => {
        const nextInFlight = { ...prev.inFlightKeys };
        for (const k of keys) delete nextInFlight[k];
        return {
          inFlightKeys: nextInFlight,
          unsupportedByNode: { ...prev.unsupportedByNode, [nodeKey]: true },
        };
      });
      return;
    }

    // 若请求在途期间发生失效信号，丢弃旧结果，待下一次订阅自然重算。
    if (useRightSideActivationStore.getState().invalidationEpoch !== startEpoch) {
      useRightSideActivationStore.setState((prev) => {
        const nextInFlight = { ...prev.inFlightKeys };
        for (const k of keys) delete nextInFlight[k];
        return { inFlightKeys: nextInFlight };
      });
      return;
    }

    const now = Date.now();
    useRightSideActivationStore.setState((prev) => {
      const nextCache = { ...prev.cacheByKey };
      const nextInFlight = { ...prev.inFlightKeys };
      for (const k of keys) delete nextInFlight[k];
      for (const item of res.results) {
        const ttl = clampTtlMs(item.ttlMs);
        nextCache[`${fingerprint}::${item.pluginId}`] = {
          result: item,
          expiresAtMs: now + ttl,
        };
      }
      return {
        cacheByKey: nextCache,
        inFlightKeys: nextInFlight,
      };
    });
  } catch (err) {
    const isUnimpl = /UNIMPLEMENTED|\bHTTP\s+(404|501)\b|not implemented/i.test(
      err instanceof Error ? err.message : String(err ?? ''),
    );
    useRightSideActivationStore.setState((prev) => {
      const nextInFlight = { ...prev.inFlightKeys };
      for (const k of keys) delete nextInFlight[k];
      return {
        inFlightKeys: nextInFlight,
        ...(isUnimpl
          ? { unsupportedByNode: { ...prev.unsupportedByNode, [nodeKey]: true } }
          : {}),
      };
    });
  }
}

// ==============================
// 导出 React Hooks 与合并求值助手
// ==============================

/**
 * 同步快照派生当前工作台右侧栏激活上下文（供非 React 协调器与选择器复用）。
 */
export function getCurrentRightSideActivationContext(): RightSideActivationContext {
  const conn = useConnectionStore.getState();
  const sessionState = useSessionStore.getState();
  const projectState = useProjectStore.getState();

  const activeSessionId = sessionState.activeSessionId?.trim() || null;
  const activeSession = activeSessionId
    ? sessionState.view.session?.sessionId === activeSessionId
      ? sessionState.view.session
      : sessionState.sessions.find((s) => s.sessionId === activeSessionId) ?? null
    : null;
  const nodeId =
    (activeSessionId ? sessionState.nodeIdBySessionId[activeSessionId] : '') ||
    conn.focusedNodeId ||
    conn.activeNodeId ||
    deriveNodeIdFromConnection(conn.connection) ||
    'default-node';
  const nodeHomeDir = resolveNodeHomeDir(conn, nodeId);

  const uiState = useUiStore.getState();
  const wsState = useWorkspaceStore.getState();
  const isWelcomeMode = uiState.rightSideContextKind === 'welcome' && !activeSessionId;

  if (!isWelcomeMode) {
    const mounts = resolveSessionMounts(activeSession, projectState.projectsById);
    const isArchivedSession = Number(activeSession?.archivedUnixMs ?? 0) > 0;
    const repoById = new Map(projectState.registeredRepos.map((r) => [r.repoId, r]));
    const roots: string[] = [];
    const repoIds: string[] = [];
    const gitHostSet = new Set<string>();
    let hasGitRepo = false;

    for (const mount of mounts) {
      if (mount.repoId) repoIds.push(mount.repoId);
      const root = (mount.activeTargetPath || mount.originRootPath || '').trim();
      if (root && !roots.includes(root)) roots.push(root);
      const reg = mount.repoId ? repoById.get(mount.repoId) : undefined;
      if (
        mount.mountKind === 'temp_clone' ||
        mount.isWorktree ||
        Boolean(mount.activeWorktreeBranch) ||
        Boolean(reg?.gitMeta?.isGitRepo)
      ) {
        hasGitRepo = true;
      }
      const hostKind = (reg?.gitMeta?.hostKind ?? '').trim().toLowerCase();
      if (hostKind) gitHostSet.add(hostKind);
    }

    // 兼容存量无 projectId 的单仓旧会话，以及会话摘要尚未水合前的前台 workspaceRoot 回退
    if (mounts.length === 0 && !activeSession?.projectId) {
      const legacyRoot = (
        activeSession?.effectiveCwd ||
        activeSession?.workspaceRoot ||
        (!activeSession ? wsState.workspaceRoot : '') ||
        ''
      ).trim();
      if (legacyRoot) {
        roots.push(legacyRoot);
        const matchedRepo = projectState.registeredRepos.find(
          (r) => r.originRootPath.trim() === legacyRoot,
        );
        if (matchedRepo) {
          repoIds.push(matchedRepo.repoId);
          if (matchedRepo.gitMeta?.isGitRepo) hasGitRepo = true;
          const hostKind = (matchedRepo.gitMeta?.hostKind ?? '').trim().toLowerCase();
          if (hostKind) gitHostSet.add(hostKind);
        } else {
          // 未登记单仓旧会话默认按可能含 Git 仓处理，交由 Git 面板自行展示非 Git 空态
          hasGitRepo = true;
        }
      }
    }

    // 当处于会话语境但会话摘要对象尚未水合（切会话首帧 / 独立组件测试）时，避免在尚未拿到真实挂载前误闪失活门禁。
    const pendingSessionHydration = activeSession === null && roots.length === 0 && mounts.length === 0;
    const effectiveSessionId = activeSessionId || activeSession?.sessionId || '__session_pending__';

    return {
      surface: 'right_side',
      contextKind: 'session',
      nodeId,
      sessionId: effectiveSessionId,
      isArchivedSession,
      hasWorkspace: pendingSessionHydration || roots.length > 0 || mounts.length > 0,
      repoIds,
      workspaceRoots: roots,
      hasGitRepo: pendingSessionHydration || hasGitRepo,
      gitHostKinds: [...gitHostSet],
      nodeHomeDir,
    };
  }

  // 欢迎态：从当前节点结构化 draftMountSpecs（兼容直接写 draftRepoIds）派生工作区，严禁把 $HOME 当作 hasWorkspace
  const repoById = new Map(projectState.registeredRepos.map((r) => [r.repoId, r]));
  const effectiveDraftSpecs = resolveEffectiveDraftMountSpecs(
    projectState.draftMountSpecs,
    projectState.draftRepoIds,
  );
  const repoIds: string[] = [];
  const roots: string[] = [];
  const gitHostSet = new Set<string>();
  let hasGitRepo = false;

  for (const spec of effectiveDraftSpecs) {
    if (spec.tempClone?.remoteUrl?.trim()) {
      // 远端临时克隆草稿在建会前尚无本地磁盘目录，不计入可浏览本地根目录
      continue;
    }
    const rid = (spec.repoId ?? '').trim();
    const repo = rid ? repoById.get(rid) : undefined;
    if (!repo) continue;
    if (!repoIds.includes(repo.repoId)) repoIds.push(repo.repoId);
    const root = (spec.worktreePath || repo.originRootPath).trim();
    if (root && !roots.includes(root)) roots.push(root);
    if (
      Boolean(spec.worktreePath?.trim()) ||
      Boolean(spec.createBranch?.trim()) ||
      repo.gitMeta?.isGitRepo
    ) {
      hasGitRepo = true;
    }
    const hostKind = (repo.gitMeta?.hostKind ?? '').trim().toLowerCase();
    if (hostKind) gitHostSet.add(hostKind);
  }

  return {
    surface: 'right_side',
    contextKind: 'welcome',
    nodeId,
    sessionId: null,
    isArchivedSession: false,
    hasWorkspace: roots.length > 0,
    repoIds,
    workspaceRoots: roots,
    hasGitRepo,
    gitHostKinds: [...gitHostSet],
    nodeHomeDir,
  };
}

/**
 * 订阅并计算当前工作台右侧栏激活上下文（随会话、草稿项目、项目库与节点切换自动更新）。
 */
export function useRightSideActivationContext(): RightSideActivationContext {
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const viewSession = useSessionStore((s) => s.view.session);
  const sessions = useSessionStore((s) => s.sessions);
  const nodeIdBySessionId = useSessionStore((s) => s.nodeIdBySessionId);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const connection = useConnectionStore((s) => s.connection);
  const homeDirByNode = useConnectionStore((s) => s.homeDirByNode);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const projectsById = useProjectStore((s) => s.projectsById);
  const draftRepoIds = useProjectStore((s) => s.draftRepoIds);
  const draftMountSpecs = useProjectStore((s) => s.draftMountSpecs);
  const rightSideContextKind = useUiStore((s) => s.rightSideContextKind);
  const workspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);

  return React.useMemo(
    () => getCurrentRightSideActivationContext(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      activeSessionId,
      viewSession,
      sessions,
      nodeIdBySessionId,
      focusedNodeId,
      activeNodeId,
      connection,
      homeDirByNode,
      devicesById,
      registeredRepos,
      projectsById,
      draftRepoIds,
      draftMountSpecs,
      rightSideContextKind,
      workspaceRoot,
    ],
  );
}

/**
 * 综合阶段 1（客户端 0ms 静态求值）与阶段 2（Daemon 批量求值缓存），返回任意模块/插件页签的激活裁决，
 * 并对需要守护进程核验的插件自动触发 120ms 防抖批量评估。
 */
export function useRightSideActivationMap(): {
  readonly context: RightSideActivationContext;
  readonly getDecision: (tabId: RightSideTabId | null | undefined) => RightSideActivationDecision;
} {
  const ctx = useRightSideActivationContext();
  const locale = useUiStore((s) => s.resolvedLocale);
  const pluginSlots = useUiStore((s) => s.rightSidePluginSlots);
  const capabilities = useConnectionStore((s) => s.connection.handshake?.capabilities);
  const cacheByKey = useRightSideActivationStore((s) => s.cacheByKey);
  const unsupportedByNode = useRightSideActivationStore((s) => s.unsupportedByNode);
  const invalidationEpoch = useRightSideActivationStore((s) => s.invalidationEpoch);

  const fingerprint = React.useMemo(
    () => buildActivationContextFingerprint(ctx, locale),
    [ctx, locale],
  );
  const artifactsSupported = React.useMemo(
    () => hasArtifactsV1Capability(capabilities),
    [capabilities],
  );
  const daemonUnsupported = Boolean(unsupportedByNode[ctx.nodeId]);

  const { pluginDecisions, daemonPluginIds } = React.useMemo(() => {
    const map = new Map<string, RightSideActivationDecision>();
    const toEval: string[] = [];
    for (const slot of Object.values(pluginSlots)) {
      if (!slot.register) continue;
      const staticEval = evaluatePluginClientStaticActivation(slot.activation, ctx);
      if (!staticEval.needsDaemonEvaluation || daemonUnsupported) {
        map.set(slot.tabId, {
          ...staticEval.decision,
          evaluating: false,
        });
        continue;
      }
      const cacheKey = `${fingerprint}::${slot.pluginId}`;
      const cached = cacheByKey[cacheKey];
      if (cached) {
        const r = cached.result;
        map.set(slot.tabId, {
          active: r.active,
          reasonCode: r.reasonCode,
          reasonMessage: r.active
            ? ''
            : formatActivationReasonMessage(
                r.reasonCode,
                r.reasonMessage || slot.activation?.inactiveHint,
              ),
          inactiveAction: r.active
            ? ''
            : r.inactiveAction || slot.activation?.inactiveAction || defaultActionForReason(r.reasonCode),
          degraded: r.degraded,
          evaluating: false,
        });
        if (cached.expiresAtMs <= Date.now()) {
          toEval.push(slot.pluginId);
        }
      } else {
        map.set(slot.tabId, staticEval.decision);
        toEval.push(slot.pluginId);
      }
    }
    return { pluginDecisions: map, daemonPluginIds: toEval };
  }, [pluginSlots, ctx, daemonUnsupported, fingerprint, cacheByKey, invalidationEpoch]);

  const daemonIdsKey = daemonPluginIds.join(',');
  React.useEffect(() => {
    if (daemonPluginIds.length === 0 || daemonUnsupported) return;
    useRightSideActivationStore
      .getState()
      .scheduleDaemonEvaluation(ctx, daemonPluginIds, locale);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fingerprint, daemonIdsKey, daemonUnsupported, invalidationEpoch]);

  const getDecision = React.useCallback(
    (tabId: RightSideTabId | null | undefined): RightSideActivationDecision => {
      if (!tabId) {
        return { active: true, reasonCode: '', reasonMessage: '', inactiveAction: '' };
      }
      if (isBuiltInRightSideModule(tabId)) {
        return evaluateBuiltInModuleActivation(tabId, ctx, { artifactsSupported });
      }
      if (isPluginTabId(tabId)) {
        const hit = pluginDecisions.get(tabId);
        if (hit) return hit;
        const slot: RightSidePluginSlot | undefined = pluginSlots[tabId];
        return evaluatePluginClientStaticActivation(slot?.activation, ctx).decision;
      }
      return { active: true, reasonCode: '', reasonMessage: '', inactiveAction: '' };
    },
    [ctx, artifactsSupported, pluginDecisions, pluginSlots],
  );

  return { context: ctx, getDecision };
}

/** 快捷订阅单个右侧栏页签的激活裁决。 */
export function useRightSideActivationDecision(
  tabId: RightSideTabId | null | undefined,
): RightSideActivationDecision {
  const { getDecision } = useRightSideActivationMap();
  return React.useMemo(() => getDecision(tabId), [getDecision, tabId]);
}

// ==============================
// 私有静态规则谓词辅助函数
// ==============================

function checkClauseClientPredicates(
  clause: PluginActivationClauseDto,
  ctx: RightSideActivationContext,
): { readonly ok: true } | { readonly ok: false; readonly reasonCode: string } {
  const needsGit = clause.requiresGitRepo || clause.gitHostKinds.length > 0;
  const needsWorkspace =
    clause.requiresWorkspace ||
    needsGit ||
    clause.anyWorkspaceFiles.length > 0 ||
    clause.allWorkspaceFiles.length > 0;

  if (needsWorkspace && !ctx.hasWorkspace) {
    return { ok: false, reasonCode: 'workspace_required' };
  }
  if (needsGit && !ctx.hasGitRepo) {
    return { ok: false, reasonCode: 'git_repo_required' };
  }
  if (clause.gitHostKinds.length > 0) {
    const allowed = new Set(clause.gitHostKinds.map((k) => k.trim().toLowerCase()).filter(Boolean));
    const matched = ctx.gitHostKinds.some((k) => allowed.has(k.trim().toLowerCase()));
    if (!matched) {
      return { ok: false, reasonCode: 'git_host_mismatch' };
    }
  }
  return { ok: true };
}

function clauseHasDaemonPredicates(clause: PluginActivationClauseDto): boolean {
  return (
    clause.anyWorkspaceFiles.length > 0 ||
    clause.allWorkspaceFiles.length > 0 ||
    clause.requiredSettings.length > 0 ||
    clause.requiredSecrets.length > 0
  );
}

function defaultActionForReason(reasonCode: string): PluginInactiveActionDto {
  switch (reasonCode) {
    case 'workspace_required':
    case 'git_repo_required':
    case 'git_host_mismatch':
    case 'workspace_files_missing':
      return 'select_project';
    case 'session_required':
      return 'start_session';
    case 'setting_required':
    case 'secret_required':
      return 'open_settings';
    default:
      return '';
  }
}

function clampTtlMs(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_TTL_MS;
  return Math.max(MIN_TTL_MS, Math.min(MAX_TTL_MS, Math.trunc(raw)));
}
