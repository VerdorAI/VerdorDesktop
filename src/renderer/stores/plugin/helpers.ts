/**
 * `[Renderer]` 插件右侧栏槽位同步与 Notice 事件分发内部辅助函数。
 */

import type {
  NoticeFrame__Output,
  PluginActionApprovalDto,
  PluginInfoDto,
  PluginViewPatchDto,
} from '@shared/types/index';
import {
  normalizePluginActionApproval,
  normalizePluginViewPatch,
} from '@shared/types/index';
import {
  applyPluginViewPatches,
  buildPluginViewCacheKey,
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
  frame: NoticeFrame__Output,
  deps: {
    refreshPlugins: (workspaceRoot?: string) => Promise<void>;
    updateState: (
      updater: (prev: PluginStoreState) => Partial<PluginStoreState>,
    ) => void;
  },
): void {
  const f = frame as unknown as Record<string, unknown>;
  const payloadKind = f.payload;

  if (payloadKind === 'pluginStateChanged' && f.pluginStateChanged) {
    const notice = f.pluginStateChanged as Record<string, unknown>;
    const wsRoot = typeof notice.workspaceRoot === 'string' ? notice.workspaceRoot : '';
    void deps.refreshPlugins(wsRoot);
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

  if (payloadKind === 'pluginUiEffect' && f.pluginUiEffect) {
    const effect = f.pluginUiEffect as Record<string, unknown>;
    const pluginId = typeof effect.pluginId === 'string' ? effect.pluginId : '';
    if (!pluginId) return;
    const tabId: PluginTabId = `plugin:${pluginId}`;
    const ui = useUiStore.getState();

    if (effect.openTab) {
      ui.setRightOpen(true);
      ui.openPluginInPane(0, tabId);
    }
    if (effect.openSheet) {
      ui.setRightOpen(true);
      ui.requestPluginSheetOpen(
        0,
        tabId,
        typeof effect.focusItemId === 'string' ? effect.focusItemId : undefined,
      );
    } else if (effect.closeSheet) {
      ui.collapsePaneSheet(0);
    }
    if (effect.refreshView) {
      deps.updateState((s) => ({
        refreshNonceByPlugin: {
          ...s.refreshNonceByPlugin,
          [pluginId]: (s.refreshNonceByPlugin[pluginId] ?? 0) + 1,
        },
      }));
    }
    if (typeof effect.toastMessage === 'string' && effect.toastMessage.trim()) {
      const level =
        effect.toastLevel === 'error' || effect.toastLevel === 'warning'
          ? effect.toastLevel
          : 'info';
      ui.pushToast(effect.toastMessage, level);
    }
    return;
  }

  if (payloadKind === 'pluginViewPatched' && f.pluginViewPatched) {
    const patched = f.pluginViewPatched as Record<string, unknown>;
    const pluginId = typeof patched.pluginId === 'string' ? patched.pluginId : '';
    const viewId =
      typeof patched.viewId === 'string' && patched.viewId ? patched.viewId : 'main';
    const rawPatches = Array.isArray(patched.patches) ? patched.patches : [];
    const patches: PluginViewPatchDto[] = rawPatches.map(normalizePluginViewPatch);
    if (!pluginId || patches.length === 0) return;

    deps.updateState((s) => {
      const nextViews: Record<string, CachedPluginViewEntry> = { ...s.views };
      for (const slot of ['compact', 'sheet'] as const) {
        const key = buildPluginViewCacheKey(pluginId, viewId, slot);
        const existing = nextViews[key];
        if (existing) {
          const updated = applyPluginViewPatches(existing, patches);
          sharedPluginViewCache.set(updated);
          nextViews[key] = updated;
        }
      }
      return { views: nextViews };
    });
  }
}
