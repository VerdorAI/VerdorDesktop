/**
 * `[Renderer]` 右侧栏插件统一作用域解析 Hook（`design/0102 §8`）。
 *
 * @remarks
 * 独立于 `sdui/primitives/context.tsx` 拆出，避免市场凭据区等轻量 SDUI 消费方
 * 引入 `project.store` / `session.store` / `workspace.store` 完整依赖链。
 */

import * as React from 'react';
import { sanitizeWorkspaceRpcRoot, useEffectiveMounts } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { buildPluginWorkspaceScope } from '../dataSliceCache';

/**
 * 右侧插件当前生效的作用域快照（`design/0102 §8`）：
 * - 会话态：沿用当前会话的 `sessionId` 与 `workspaceRoot`；
 * - Welcome 态：严格按草稿选中项目推导 `workspaceRoot`、`repoIds` 与 `draft:` 隔离键，
 *   未选项目时强制清空，杜绝残留 `useWorkspaceStore.workspaceRoot` 串台。
 */
export interface EffectivePluginScope {
  readonly sessionId: string;
  readonly workspaceRoot: string;
  readonly repoIds: readonly string[] | undefined;
  readonly repoIdsKey: string;
  readonly workspaceScope: string;
}

/**
 * 解析当前右侧插件面板应使用的统一作用域（会话挂载优先，Welcome 态走草稿项目）。
 */
export function useEffectivePluginScope(): EffectivePluginScope {
  const activeSessionId = useSessionStore((s) => (s.activeSessionId ?? '').trim());
  const isWelcomeMode = useUiStore((s) => s.rightSideContextKind === 'welcome') && !activeSessionId;
  const storeWorkspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const { mounts: effectiveMounts, activeMount } = useEffectiveMounts();

  return React.useMemo(() => {
    if (!isWelcomeMode) {
      const cleanRoot = storeWorkspaceRoot.trim();
      return {
        sessionId: activeSessionId,
        workspaceRoot: cleanRoot,
        repoIds: undefined,
        repoIdsKey: '',
        workspaceScope: buildPluginWorkspaceScope(cleanRoot, activeSessionId),
      };
    }
    const orderedRepoIds: string[] = [];
    for (const mount of effectiveMounts) {
      const id = (mount.repoId || '').trim();
      if (id && !orderedRepoIds.includes(id)) {
        orderedRepoIds.push(id);
      }
    }
    const focusedRoot =
      orderedRepoIds.length > 0
        ? sanitizeWorkspaceRpcRoot(
            activeMount?.activeTargetPath ||
              activeMount?.originRootPath ||
              effectiveMounts[0]?.activeTargetPath ||
              effectiveMounts[0]?.originRootPath ||
              '',
          )
        : '';
    return {
      sessionId: '',
      workspaceRoot: focusedRoot,
      repoIds: orderedRepoIds,
      repoIdsKey: orderedRepoIds.join('\u0000'),
      workspaceScope: buildPluginWorkspaceScope(focusedRoot, '', orderedRepoIds),
    };
  }, [activeMount, activeSessionId, effectiveMounts, isWelcomeMode, storeWorkspaceRoot]);
}
