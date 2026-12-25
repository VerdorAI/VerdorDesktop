/**
 * `[Renderer]` 全仓统一导航至「项目」独立板块（`/nodes/$nodeId/projects`）的路由辅助工具（`design/0076`）。
 *
 * @remarks
 * 统一替代历史散落全仓的 `openSettingsModal('projects', ...)` 调用：
 * - 自动关闭可能打开的设置弹窗并退出归档查看态；
 * - 未连接设备节点时温和回落 `/connect`；
 * - 支持直达「全部项目」（含自动弹出添加弹窗、下钻单项目详情）或虚拟工作区视图。
 */

import * as React from 'react';
import { useRouter } from '@tanstack/react-router';
import type { ProjectsSearch } from '@/app/routes';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出目标选项与 Hook
// ==============================

/** 跳转至「项目」板块时的可选目标参数。 */
export interface OpenProjectsHubTarget {
  /** 目标一级视图：`'library'` 为全部项目库，`'tags'` 为标签管理，`'workspace'` 为虚拟工作区画板。 */
  readonly view?: 'library' | 'tags' | 'workspace';
  /** 是否进入目标视图后自动打开新建弹窗（项目库为「添加项目」，标签管理为「新建标签」）。 */
  readonly add?: boolean;
  /** 是否进入「全部项目」后直接下钻指定项目的详情页。 */
  readonly detailRepo?: string;
  /** 可选在「标签管理」中聚焦的目标标签键（`'__all__'`、`'__untagged__'` 或 `<tagId>`）。 */
  readonly tag?: string;
  /** 可选在「标签管理」中默认激活的右侧分栏（`'sessions'` 或 `'projects'`）。 */
  readonly tagTab?: 'sessions' | 'projects';
  /** 可选在「全部项目」中预置筛选的全局标签 ID。 */
  readonly tagFilter?: string;
  /** 可选指定工作区 ID。 */
  readonly ws?: string;
}

/**
 * `[Renderer]` 返回一个可在任意组件内安全调用的「前往项目板块」导航函数。
 *
 * @remarks
 * 使用 `useRouter({ warn: false })` 以兼容单元测试中未挂载路由器的孤立组件渲染场景。
 */
export function useOpenProjectsHub(): (target?: OpenProjectsHubTarget) => void {
  let router: ReturnType<typeof useRouter> | undefined;
  try {
    router = useRouter({ warn: false });
  } catch {
    router = undefined;
  }

  return React.useCallback(
    (target?: OpenProjectsHubTarget) => {
      const ui = useUiStore.getState();
      if (ui.settingsModalOpen) {
        ui.closeSettingsModal();
      }
      useArchiveStore.getState().setViewing(false);

      const conn = useConnectionStore.getState();
      const nodeId =
        conn.devices.length > 0 && conn.viewScope === 'all'
          ? 'all'
          : (conn.viewScope && conn.viewScope !== 'all' ? conn.viewScope : null) ||
            conn.focusedNodeId ||
            conn.activeNodeId;
      if (!router) return;

      if (!nodeId) {
        void router.navigate({ to: '/connect' as never });
        return;
      }

      const search: ProjectsSearch = {};
      if (target?.view) search.view = target.view;
      if (target?.add) {
        search.view = target.view === 'tags' ? 'tags' : 'library';
        search.add = true;
      }
      if (target?.detailRepo) {
        search.view = 'library';
        search.detailRepo = target.detailRepo;
      }
      if (target?.tag) {
        search.view = 'tags';
        search.tag = target.tag;
      }
      if (target?.tagTab) {
        search.tagTab = target.tagTab;
      }
      if (target?.tagFilter) {
        search.view = 'library';
        search.tagFilter = target.tagFilter;
      }
      if (target?.ws) {
        search.ws = target.ws;
      }

      void router.navigate({
        to: '/nodes/$nodeId/projects' as never,
        params: { nodeId } as never,
        search: search as never,
      });
    },
    [router],
  );
}
