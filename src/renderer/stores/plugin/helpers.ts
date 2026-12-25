/**
 * `[Renderer]` 插件右侧栏槽位同步与 Notice 事件分发内部辅助函数。
 */

import type {
  ListPluginBoardStatusInput,
  NoticeFrame__Output,
  PluginActionApprovalDto,
  PluginBoardStatusItemDto,
  PluginInfoDto,
  PluginViewPatchDto,
} from '@shared/types/index';
import {
  normalizePluginActionApproval,
  normalizePluginUiEffectNotice,
  normalizePluginViewPatch,
} from '@shared/types/index';
import {
  applyPluginViewPatches,
  buildPluginViewCacheKey,
  normalizePluginWorkspaceScope,
  sharedPluginDataSliceCache,
  sharedPluginViewCache,
  type CachedPluginViewEntry,
} from '@/features/plugins/sdui/viewCache';
import { useUiStore, type PluginTabId } from '../ui.store';
import type { PluginStoreState } from './types';

// ==============================
// 内部槽位同步与通知分发辅助
// ==============================

/**
 * 将插件清单中的 `ui.right_side@v1` 声明全量同步至 {@link useUiStore} 右侧栏槽位注册表。
 *
 * @internal
 * @remarks
 * - 对已启用且已信任的插件按 manifest 配置注册 Tab 与 Sheet 策略；
 * - 对处于 `untrusted` 状态的工作区随仓插件，仍注册为 `locked-compact` 形态以展示待审批提示卡片
 *   （守护进程侧依然严格拦截未授权插件执行）；
 * - 不再存在于清单中的历史槽位将被自动注销清理。
 *
 * @param plugins - 最新拉取的完整插件元信息数组
 */
export function syncRightSideSlots(plugins: readonly PluginInfoDto[]): void {
  const ui = useUiStore.getState();
  const nextRegistered = new Set<string>();

  for (const p of plugins) {
    const rs = p.rightSide;
    const providesRightSide = p.abilitiesProvides.includes('ui.right_side@v1');
    if (providesRightSide && rs?.register && p.enabled && p.trusted) {
      nextRegistered.add(p.pluginId);
      ui.registerRightSidePluginSlot({
        pluginId: p.pluginId,
        register: true,
        title: rs.title || p.displayName,
        description: p.description,
        icon: rs.icon,
        sheet: {
          enabled: rs.sheetEnabled,
          policy: rs.sheetPolicy,
          defaultWidthRatio: rs.defaultWidthRatio,
        },
        chromeMode: rs.chromeMode === 'edge' ? 'edge' : 'default',
        keepAlive: Boolean(rs.keepAlive),
        registeredViews: rs.registeredViews ?? [],
        supportsBoardTracking: Boolean(
          p.supportsBoardTracking || p.abilitiesProvides.includes('board.status@v1'),
        ),
      });
    } else if (providesRightSide && rs?.register && p.state === 'untrusted') {
      // 将未信任工作区插件以待审批卡片形态暴露在右侧栏，后端仍严格禁止执行直至用户确认。
      nextRegistered.add(p.pluginId);
      ui.registerRightSidePluginSlot({
        pluginId: p.pluginId,
        register: true,
        title: `${rs.title || p.displayName} (待审批)`,
        description: p.lastError || '工作区随仓插件需确认哈希信任后方可加载',
        icon: rs.icon,
        sheet: { enabled: false, policy: 'locked-compact' },
        chromeMode: 'default',
        keepAlive: false,
        registeredViews: [],
        supportsBoardTracking: false,
      });
    }
  }

  for (const existing of Object.values(ui.rightSidePluginSlots)) {
    if (!nextRegistered.has(existing.pluginId)) {
      ui.unregisterRightSidePluginSlot(existing.pluginId);
    }
  }
}

/**
 * 分发处理来自守护进程的插件类通知帧。
 *
 * @internal
 * @param frame - 原始全局通知帧
 * @param deps - 来自插件 Store 的刷新与局部状态更新回调
 */
export function dispatchPluginNoticeFrame(
  frame: NoticeFrame__Output & { readonly nodeId?: string },
  deps: {
    daemonId?: string;
    isFocusedNode?: boolean;
    getActiveSessionId?: () => string;
    refreshPlugins: (workspaceRoot?: string, nodeId?: string) => Promise<void>;
    loadBoardStatus: (
      input?: ListPluginBoardStatusInput,
      nodeId?: string,
    ) => Promise<PluginBoardStatusItemDto[]>;
    updateState: (
      updater: (prev: PluginStoreState) => Partial<PluginStoreState>,
    ) => void;
  },
): void {
  const f = frame as unknown as Record<string, unknown>;
  const payloadKind = f.payload;
  const noticeNodeId = (frame.nodeId ?? '').trim() || undefined;
  const isFocused = deps.isFocusedNode !== false;

  if (payloadKind === 'pluginStateChanged' && f.pluginStateChanged) {
    const notice = f.pluginStateChanged as Record<string, unknown>;
    const wsRoot = typeof notice.workspaceRoot === 'string' ? notice.workspaceRoot : '';
    void deps.refreshPlugins(wsRoot, noticeNodeId);
    if (notice.reason && typeof notice.reason === 'string') {
      useUiStore
        .getState()
        .pushToast(`插件 ${String(notice.pluginId ?? '')}: ${notice.reason}`, 'warning');
    }
    return;
  }

  if (
    (payloadKind === 'pluginActionApproval' || payloadKind === 'plugin_action_approval') &&
    (f.pluginActionApproval || f.plugin_action_approval)
  ) {
    const notice = (f.pluginActionApproval ?? f.plugin_action_approval) as Record<string, unknown>;
    const rawApproval = notice.approval;
    if (!rawApproval || typeof rawApproval !== 'object') return;
    const approval: PluginActionApprovalDto = normalizePluginActionApproval(rawApproval);
    if (!approval.approvalId) return;

    deps.updateState((s) => {
      const existingIdx = s.pendingApprovals.findIndex(
        (item) => item.approvalId === approval.approvalId,
      );
      if (approval.state === 'pending') {
        if (existingIdx >= 0) {
          const next = [...s.pendingApprovals];
          next[existingIdx] = approval;
          return { pendingApprovals: next };
        }
        // 新到达审批追加到队尾，绝不抢占用户正在审阅的队首项。
        return { pendingApprovals: [...s.pendingApprovals, approval] };
      }
      return {
        pendingApprovals: s.pendingApprovals.filter(
          (item) => item.approvalId !== approval.approvalId,
        ),
      };
    });

    if (approval.state === 'pending') {
      useUiStore
        .getState()
        .pushToast(
          `扩展「${approval.pluginDisplayName || approval.pluginId}」请求确认：${approval.targetSummary || '执行写操作'}`,
          'warning',
        );
    }
    return;
  }

  if (
    (payloadKind === 'pluginUiEffect' || payloadKind === 'plugin_ui_effect') &&
    (f.pluginUiEffect || f.plugin_ui_effect)
  ) {
    const effect = normalizePluginUiEffectNotice(f.pluginUiEffect ?? f.plugin_ui_effect);
    const ui = useUiStore.getState();

    if (effect.refreshBoardStatus === true) {
      const targetSessionId = effect.sessionId || deps.getActiveSessionId?.() || '';
      void deps.loadBoardStatus(
        {
          workspaceRoot: effect.workspaceRoot,
          sessionId: targetSessionId,
        },
        noticeNodeId,
      );
    }

    const targetPaneIdx: 0 | 1 = effect.pluginId
      ? (() => {
          const tabId: PluginTabId = `plugin:${effect.pluginId}`;
          if (ui.panes[1]?.activePluginTabId === tabId) return 1;
          if (ui.panes[0]?.activePluginTabId === tabId) return 0;
          if (ui.panes[1]?.openPluginTabs.includes(tabId)) return 1;
          return 0;
        })()
      : 0;

    if (isFocused && effect.navigateTarget) {
      ui.executePluginNavigateTarget(effect.navigateTarget, targetPaneIdx);
    }

    if (effect.pluginId) {
      const pluginId = effect.pluginId;
      const tabId: PluginTabId = `plugin:${pluginId}`;
      if (isFocused) {
        if (effect.openTab) {
          ui.setRightOpen(true);
          ui.openPluginInPane(targetPaneIdx, tabId, {
            ...(effect.viewId || effect.focusItemId
              ? { viewId: effect.viewId || effect.focusItemId }
              : {}),
            ...(effect.openSheet ? { openSheet: true } : {}),
          });
        }
        if (effect.openSheet) {
          ui.setRightOpen(true);
          ui.requestPluginSheetOpen(
            targetPaneIdx,
            tabId,
            effect.focusItemId || effect.viewId || undefined,
          );
        } else if (effect.closeSheet) {
          ui.collapsePaneSheet(targetPaneIdx);
        }
      }
      if (effect.refreshView) {
        sharedPluginDataSliceCache.invalidateByPlugin(pluginId, {
          ...(deps.daemonId ? { nodeKey: deps.daemonId } : {}),
          ...(effect.workspaceRoot ? { workspaceScope: effect.workspaceRoot } : {}),
        });
        deps.updateState((s) => ({
          refreshNonceByPlugin: {
            ...s.refreshNonceByPlugin,
            [pluginId]: (s.refreshNonceByPlugin[pluginId] ?? 0) + 1,
          },
        }));
      }
    }

    if (effect.toastMessage.trim()) {
      ui.pushToast(effect.toastMessage, effect.toastLevel);
    }
    return;
  }

  if (
    (payloadKind === 'pluginViewPatched' || payloadKind === 'plugin_view_patched') &&
    (f.pluginViewPatched || f.plugin_view_patched)
  ) {
    const patched = (f.pluginViewPatched ?? f.plugin_view_patched) as Record<string, unknown>;
    const pluginId =
      typeof (patched.pluginId ?? patched.plugin_id) === 'string'
        ? String(patched.pluginId ?? patched.plugin_id)
        : '';
    const viewId =
      typeof (patched.viewId ?? patched.view_id) === 'string' &&
      String(patched.viewId ?? patched.view_id)
        ? String(patched.viewId ?? patched.view_id)
        : 'main';
    const wsRoot =
      typeof (patched.workspaceRoot ?? patched.workspace_root) === 'string'
        ? String(patched.workspaceRoot ?? patched.workspace_root)
        : '';
    const wsScope = normalizePluginWorkspaceScope(wsRoot);
    const rawPatches = Array.isArray(patched.patches) ? patched.patches : [];
    const patches: PluginViewPatchDto[] = rawPatches.map(normalizePluginViewPatch);
    if (!pluginId || patches.length === 0) return;

    deps.updateState((s) => {
      const nextViews: Record<string, CachedPluginViewEntry> = { ...s.views };
      for (const slot of ['compact', 'sheet'] as const) {
        const scopedKey = buildPluginViewCacheKey(
          pluginId,
          viewId,
          slot,
          deps.daemonId,
          wsScope,
        );
        const compatKey = buildPluginViewCacheKey(pluginId, viewId, slot);
        const legacyKey = `${pluginId}::${viewId || 'main'}::${slot}`;
        const existing =
          nextViews[scopedKey] ??
          (wsScope === '__global__' ? (nextViews[compatKey] ?? nextViews[legacyKey]) : undefined);
        if (existing) {
          const updated = applyPluginViewPatches(existing, patches);
          const withScopedKey: CachedPluginViewEntry = {
            ...updated,
            key: scopedKey,
            daemonId: deps.daemonId || updated.daemonId,
            nodeKey: deps.daemonId || updated.nodeKey || updated.daemonId,
            workspaceScope: wsScope,
          };
          sharedPluginViewCache.set(withScopedKey);
          nextViews[scopedKey] = withScopedKey;
          if (!nextViews[legacyKey]?.workspaceScope || nextViews[legacyKey]?.workspaceScope === wsScope) {
            nextViews[legacyKey] = withScopedKey;
          }
          if (
            compatKey !== scopedKey &&
            (!nextViews[compatKey]?.workspaceScope || nextViews[compatKey]?.workspaceScope === wsScope)
          ) {
            nextViews[compatKey] = withScopedKey;
          }
        }
      }
      return { views: nextViews };
    });
  }
}
