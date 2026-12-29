/**
 * `[Renderer]` 开放插件时间线动作卡受治理动作路由与 Fail-Closed 校验模块（`design/0097` §2.3）。
 *
 * @remarks
 * 统一承接时间线插件卡片上 4 类受控动作（`OPEN_VIEW`、`OPEN_WINDOW`、`INVOKE_ACTION`、
 * `NAVIGATE_TARGET`）：
 * - 严格从会话上下文提取 `(nodeId, sessionId, sessionWorkspaceRoot)` 并按对应 `nodeId` 检索插件桶，
 *   防止多机场景跨设备误路由；
 * - 全部 4 类动作均执行同源清单/启用态/能力与权限二次 Fail-Closed 校验；
 * - 停用、未信任或未安装插件的历史落盘卡片拒绝执行动作并供 UI 降级为只读态。
 */

import {
  normalizePluginUiNavigateTarget,
  type PluginInfoDto,
  type PluginRegisteredViewDto,
  type PluginToolAction__Output,
  type PluginUiNavigateTargetDto,
  type PluginWindowBlueprintDto,
} from '@shared/types/index';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import {
  matchPluginRegisteredView,
  toPluginTabId,
  useUiStore,
} from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { sanitizeWorkspaceRpcRoot } from '@/stores/workspace/helpers';

// ==============================
// 导出上下文、校验与执行契约
// ==============================

/** 时间线插件卡片动作路由所需的会话作用域上下文。 */
export interface PluginTimelineActionContext {
  readonly nodeId: string;
  readonly sessionId: string;
  readonly workspaceRoot: string;
}

/** 动作合法性 Fail-Closed 校验结果联合类型。 */
export type PluginToolActionValidation =
  | {
      readonly allowed: true;
      readonly matchedView?: PluginRegisteredViewDto;
      readonly windowBlueprint?: PluginWindowBlueprintDto;
      readonly navigateTarget?: PluginUiNavigateTargetDto;
    }
  | {
      readonly allowed: false;
      readonly reason:
        | 'plugin_unavailable'
        | 'view_not_registered'
        | 'window_not_registered'
        | 'sdui_unavailable'
        | 'missing_target'
        | 'navigate_forbidden'
        | 'unsupported_kind';
    };

/** 动作路由执行结果。 */
export interface PluginToolActionExecutionResult {
  readonly ok: boolean;
  readonly reason?: string;
}

// ==============================
// 私有安全 JSON 解析辅助
// ==============================

function parseJsonObjectSafe(raw: string | undefined): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function readPlainObject(val: unknown): Record<string, unknown> | undefined {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return undefined;
  const rec = val as Record<string, unknown>;
  return Object.keys(rec).length > 0 ? rec : undefined;
}

// ==============================
// 导出上下文解析、槽位自愈与动作路由函数
// ==============================

/**
 * 从显式覆写或当前活跃会话上下文提取 `(nodeId, sessionId, workspaceRoot)`。
 */
export function resolvePluginTimelineActionContext(overrides?: {
  readonly nodeId?: string | null;
  readonly sessionId?: string | null;
  readonly workspaceRoot?: string | null;
}): PluginTimelineActionContext {
  const sessionState = useSessionStore.getState();
  const conn = useConnectionStore.getState();
  const ws = useWorkspaceStore.getState();

  const nodeId =
    (overrides?.nodeId ?? '').trim() ||
    sessionState.activeSessionKey?.nodeId?.trim() ||
    conn.focusedNodeId ||
    conn.activeNodeId ||
    conn.connection.endpointAddress ||
    'default';

  const sessionId =
    (overrides?.sessionId ?? '').trim() ||
    sessionState.view.session?.sessionId?.trim() ||
    sessionState.activeSessionId?.trim() ||
    '';

  const workspaceRoot =
    sanitizeWorkspaceRpcRoot(overrides?.workspaceRoot) ||
    sanitizeWorkspaceRpcRoot(ws.workspaceRoot) ||
    sanitizeWorkspaceRpcRoot(sessionState.view.session?.workspaceRoot) ||
    '';

  return { nodeId, sessionId, workspaceRoot };
}

/**
 * 按指定 `nodeId` 从 `usePluginStore` 的对应节点分桶精确查找插件元信息（防多机跨节点串桶）。
 */
export function findPluginForNodeBucket(
  pluginId: string,
  nodeId?: string | null,
): PluginInfoDto | null {
  const cleanPluginId = pluginId.trim();
  if (!cleanPluginId) return null;
  const state = usePluginStore.getState();
  const cleanNodeId = (nodeId ?? '').trim();

  if (cleanNodeId && cleanNodeId !== 'default') {
    if (state.activeNodeId === cleanNodeId) {
      return state.plugins.find((p) => p.pluginId === cleanPluginId) ?? null;
    }
    const bucket = state.byNode[cleanNodeId];
    if (bucket) {
      return bucket.plugins.find((p) => p.pluginId === cleanPluginId) ?? null;
    }
    if (state.activeNodeId === 'default') {
      return state.plugins.find((p) => p.pluginId === cleanPluginId) ?? null;
    }
    return null;
  }

  return state.plugins.find((p) => p.pluginId === cleanPluginId) ?? null;
}

/**
 * 判断目标插件当前是否处于已安装、已信任且启用的可执行状态。
 */
export function isPluginAvailableForTimelineActions(
  plugin: PluginInfoDto | null | undefined,
): plugin is PluginInfoDto {
  if (!plugin) return false;
  return Boolean(
    plugin.enabled &&
      plugin.trusted &&
      !plugin.requiresPermissionReview &&
      plugin.state !== 'disabled' &&
      plugin.state !== 'untrusted',
  );
}

/**
 * 按需自愈确保目标插件已在 `useUiStore.rightSidePluginSlots` 注册右侧栏槽位。
 */
export function ensurePluginRightSideSlotRegistered(
  pluginId: string,
  pluginInfo: PluginInfoDto | null | undefined,
): boolean {
  const cleanId = pluginId.trim();
  if (!cleanId) return false;
  const ui = useUiStore.getState();
  const tabId = toPluginTabId(cleanId);
  if (ui.rightSidePluginSlots[tabId]?.register) {
    return true;
  }
  if (
    !isPluginAvailableForTimelineActions(pluginInfo) ||
    !pluginInfo.abilitiesProvides.includes('ui.right_side@v1') ||
    !pluginInfo.rightSide?.register
  ) {
    return false;
  }
  ui.registerRightSidePluginSlot({
    pluginId: cleanId,
    register: true,
    title: pluginInfo.rightSide.title || pluginInfo.displayName || cleanId,
    description: pluginInfo.description,
    icon: pluginInfo.rightSide.icon,
    sheet: {
      enabled: pluginInfo.rightSide.sheetEnabled,
      policy: pluginInfo.rightSide.sheetPolicy,
      defaultWidthRatio: pluginInfo.rightSide.defaultWidthRatio,
    },
    chromeMode: pluginInfo.rightSide.chromeMode,
    keepAlive: pluginInfo.rightSide.keepAlive,
    registeredViews: pluginInfo.rightSide.registeredViews,
    supportsBoardTracking: Boolean(
      pluginInfo.supportsBoardTracking ||
        pluginInfo.abilitiesProvides.includes('board.status@v1'),
    ),
  });
  return true;
}

/**
 * 对单条时间线插件动作执行 Fail-Closed 同源能力、蓝图与权限校验。
 */
export function validatePluginToolAction(
  plugin: PluginInfoDto | null | undefined,
  action: PluginToolAction__Output,
): PluginToolActionValidation {
  if (!isPluginAvailableForTimelineActions(plugin)) {
    return { allowed: false, reason: 'plugin_unavailable' };
  }

  switch (action.kind) {
    case 'PLUGIN_TOOL_ACTION_KIND_OPEN_VIEW': {
      if (!plugin.abilitiesProvides.includes('ui.right_side@v1') || !plugin.rightSide?.register) {
        return { allowed: false, reason: 'view_not_registered' };
      }
      const targetViewId = action.targetId.trim() || 'main';
      const match = matchPluginRegisteredView(plugin.rightSide.registeredViews, targetViewId, {
        rightSideRegister: plugin.rightSide.register,
      });
      if (!match.matched) {
        return { allowed: false, reason: 'view_not_registered' };
      }
      return { allowed: true, ...(match.view ? { matchedView: match.view } : {}) };
    }

    case 'PLUGIN_TOOL_ACTION_KIND_OPEN_WINDOW': {
      if (!plugin.abilitiesProvides.includes('ui.window@v1')) {
        return { allowed: false, reason: 'window_not_registered' };
      }
      const windowKey = action.targetId.trim();
      if (!windowKey) {
        return { allowed: false, reason: 'missing_target' };
      }
      // 严禁触发底层 `?? list[0]` 隐式回退，必须严格匹配清单声明的 windowKey
      const blueprint = (plugin.windows ?? []).find((w) => w.windowKey === windowKey);
      if (!blueprint) {
        return { allowed: false, reason: 'window_not_registered' };
      }
      return { allowed: true, windowBlueprint: blueprint };
    }

    case 'PLUGIN_TOOL_ACTION_KIND_INVOKE_ACTION': {
      if (!plugin.abilitiesProvides.includes('ui.sdui@v1')) {
        return { allowed: false, reason: 'sdui_unavailable' };
      }
      if (!action.targetId.trim()) {
        return { allowed: false, reason: 'missing_target' };
      }
      return { allowed: true };
    }

    case 'PLUGIN_TOOL_ACTION_KIND_NAVIGATE_TARGET': {
      if (!plugin.grantedPermissions.includes('ui:navigate')) {
        return { allowed: false, reason: 'navigate_forbidden' };
      }
      const rawPayload = parseJsonObjectSafe(action.payloadJson);
      const navigateTarget = normalizePluginUiNavigateTarget(rawPayload);
      if (!navigateTarget || !navigateTarget.mountId.trim()) {
        return { allowed: false, reason: 'navigate_forbidden' };
      }
      return { allowed: true, navigateTarget };
    }

    default:
      return { allowed: false, reason: 'unsupported_kind' };
  }
}

/**
 * 执行一条经受治理的开放插件时间线卡片动作。
 */
export async function executePluginToolAction(params: {
  readonly pluginId: string;
  readonly action: PluginToolAction__Output;
  readonly nodeId?: string | null;
  readonly sessionId?: string | null;
  readonly workspaceRoot?: string | null;
  readonly paneIdx?: 0 | 1;
}): Promise<PluginToolActionExecutionResult> {
  const cleanPluginId = params.pluginId.trim();
  if (!cleanPluginId) {
    return { ok: false, reason: 'plugin_unavailable' };
  }

  const ctx = resolvePluginTimelineActionContext({
    nodeId: params.nodeId,
    sessionId: params.sessionId,
    workspaceRoot: params.workspaceRoot,
  });
  const plugin = findPluginForNodeBucket(cleanPluginId, ctx.nodeId);
  const validation = validatePluginToolAction(plugin, params.action);
  if (!validation.allowed || !plugin) {
    return { ok: false, reason: validation.allowed ? 'plugin_unavailable' : validation.reason };
  }

  const paneIdx = params.paneIdx ?? 0;

  try {
    switch (params.action.kind) {
      case 'PLUGIN_TOOL_ACTION_KIND_OPEN_VIEW': {
        const payload = parseJsonObjectSafe(params.action.payloadJson);
        const targetViewId = params.action.targetId.trim() || 'main';
        const shouldOpenSheet =
          typeof payload.openSheet === 'boolean'
            ? payload.openSheet
            : typeof payload.open_sheet === 'boolean'
              ? payload.open_sheet
              : validation.matchedView?.slot === 'sheet';
        const targetSlot: 'compact' | 'sheet' = shouldOpenSheet ? 'sheet' : 'compact';

        if (!ensurePluginRightSideSlotRegistered(cleanPluginId, plugin)) {
          return { ok: false, reason: 'view_not_registered' };
        }

        const initialState = readPlainObject(payload.initialState ?? payload.initial_state);
        if (initialState) {
          usePluginStore
            .getState()
            .seedPendingViewState(
              cleanPluginId,
              targetViewId,
              targetSlot,
              initialState,
              ctx.workspaceRoot,
              ctx.nodeId,
            );
        }

        const optimisticTitle =
          typeof payload.optimisticTitle === 'string'
            ? payload.optimisticTitle.trim()
            : typeof payload.optimistic_title === 'string'
              ? payload.optimistic_title.trim()
              : '';
        const optimisticSubtitle =
          typeof payload.optimisticSubtitle === 'string'
            ? payload.optimisticSubtitle.trim()
            : typeof payload.optimistic_subtitle === 'string'
              ? payload.optimistic_subtitle.trim()
              : '';
        const skeletonKind =
          typeof payload.skeletonKind === 'string'
            ? payload.skeletonKind.trim()
            : typeof payload.skeleton_kind === 'string'
              ? payload.skeleton_kind.trim()
              : '';

        const opened = useUiStore.getState().openPluginInPane(paneIdx, cleanPluginId, {
          viewId: targetViewId,
          openSheet: shouldOpenSheet,
          ...(optimisticTitle ? { optimisticTitle } : {}),
          ...(optimisticSubtitle ? { optimisticSubtitle } : {}),
          ...(skeletonKind ? { skeletonKind } : {}),
        });
        return { ok: opened, ...(!opened ? { reason: 'open_view_failed' } : {}) };
      }

      case 'PLUGIN_TOOL_ACTION_KIND_OPEN_WINDOW': {
        const blueprint = validation.windowBlueprint;
        if (!blueprint) {
          return { ok: false, reason: 'window_not_registered' };
        }
        const payload = parseJsonObjectSafe(params.action.payloadJson);
        const initialState = readPlainObject(payload.initialState ?? payload.initial_state);
        const title =
          typeof payload.title === 'string' && payload.title.trim()
            ? payload.title.trim()
            : undefined;
        const viewId =
          typeof payload.viewId === 'string' && payload.viewId.trim()
            ? payload.viewId.trim()
            : typeof payload.view_id === 'string' && payload.view_id.trim()
              ? payload.view_id.trim()
              : undefined;

        const res = await usePluginStore.getState().openPluginWindow({
          nodeId: ctx.nodeId,
          pluginId: cleanPluginId,
          windowKey: blueprint.windowKey,
          blueprintKey: blueprint.windowKey,
          blueprint,
          workspaceRoot: ctx.workspaceRoot,
          sessionId: ctx.sessionId,
          userInitiated: true,
          ...(title ? { title } : {}),
          ...(viewId ? { viewId } : {}),
          ...(initialState ? { initialState } : {}),
        });
        const reason = !res?.ok ? (res?.errorReason?.trim() || 'open_window_failed') : undefined;
        return { ok: Boolean(res?.ok), ...(reason ? { reason } : {}) };
      }

      case 'PLUGIN_TOOL_ACTION_KIND_INVOKE_ACTION': {
        const res = await usePluginStore.getState().invokePluginAction({
          pluginId: cleanPluginId,
          nodeId: ctx.nodeId,
          workspaceRoot: ctx.workspaceRoot,
          sessionId: ctx.sessionId,
          viewId: '',
          slot: 'compact',
          source: 'timeline',
          paneIdx,
          actionId: params.action.targetId.trim(),
          payloadJson: params.action.payloadJson?.trim() || '{}',
        });
        const reason = !res?.ok
          ? res?.errorReason?.trim() || res?.errorMessage?.trim() || 'invoke_action_failed'
          : undefined;
        return { ok: Boolean(res?.ok), ...(reason ? { reason } : {}) };
      }

      case 'PLUGIN_TOOL_ACTION_KIND_NAVIGATE_TARGET': {
        const navTarget = validation.navigateTarget;
        if (!navTarget) {
          return { ok: false, reason: 'navigate_forbidden' };
        }
        const ok = useUiStore.getState().executePluginNavigateTarget(navTarget, paneIdx);
        return { ok, ...(!ok ? { reason: 'navigate_failed' } : {}) };
      }

      default:
        return { ok: false, reason: 'unsupported_kind' };
    }
  } catch (err) {
    const reason =
      err instanceof Error && err.message.trim() ? err.message.trim() : 'action_execution_failed';
    return { ok: false, reason };
  }
}
