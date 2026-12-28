/**
 * `[Renderer]` `/nodes/$nodeId/settings` 历史深链兼容无闪烁重定向壳组件。
 *
 * @remarks
 * 依据 `design/0045` 与 `design/0089`，全局设置收口为挂载在应用顶层的 `SettingsModal` 全页设置中心
 * （宽屏复用活动栏 + 240px 分类栏，窄屏双步抽屉）。本组件仅负责接住外部或历史深链
 * `/nodes/$nodeId/settings?section=...`：
 * 1. 解析路由 `location.search.section` 或 `initialSection`；
 * 2. 若为 `'extensions'` 则重定向至 `/nodes/$nodeId/market`（`design/0037`）；
 *    若为 `'projects'` 则重定向至 `/nodes/$nodeId/projects`（`design/0076`）；
 *    若为 `'diagnostics'` 则唤起 L3 按需诊断弹窗；其余合法 {@link SettingsSectionId}
 *    （含 `'fonts' -> 'typography'`、`'harnesses' -> 'agents'` 别名，缺省 `'appearance'`）直接打开对应设置分类；
 * 3. 以 `replace: true` 静默回切至 `/nodes/$nodeId`（无活跃节点时跳 `/connect`），避免旧路由残留与视觉闪烁。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import {
  useUiStore,
  type SettingsSectionId,
  type SettingsSectionInput,
} from '@/stores/ui.store';

// ==============================
// 导出标签类型、属性与重定向壳组件
// ==============================

/**
 * 设置深链兼容支持的全量分区标识（涵盖现行 15 大设置分类、历史别名与 `'diagnostics'`）。
 */
export type SettingsTabKey = SettingsSectionInput | 'diagnostics';

/**
 * {@link SettingsPage} 组件的输入属性。
 */
export interface SettingsPageProps {
  /** 初始默认选中的设置分区；当路由查询参数存在 `section` 时以路由参数为准。 */
  initialSection?: SettingsTabKey;
  /** 附加到最外层静默重定向容器的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` `/nodes/$nodeId/settings` 无闪烁深链重定向壳。
 *
 * @remarks
 * 挂载后在 `useEffect` 内同步打开对应的悬浮设置大卡片或 L3 按需诊断弹窗，
 * 随后以 `replace: true` 将浏览器地址替换为当前节点主工作台（或 `/connect`）。
 */
export const SettingsPage: React.FC<SettingsPageProps> = ({ initialSection, className }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);

  React.useEffect(() => {
    const search = (location.search ?? {}) as { section?: unknown };
    const rawSection =
      typeof search.section === 'string' ? search.section : initialSection;

    const ui = useUiStore.getState();
    const connState = useConnectionStore.getState();
    const pathNodeId = extractNodeIdFromPath(location.pathname);
    const targetNodeId =
      (pathNodeId && pathNodeId !== 'all' ? pathNodeId : null) ||
      connState.getPreferredTargetNodeId() ||
      activeNodeId ||
      connState.activeNodeId;

    if (rawSection === 'extensions') {
      if (targetNodeId) {
        void navigate({
          to: '/nodes/$nodeId/market' as never,
          params: { nodeId: targetNodeId } as never,
          search: { view: 'installed', tab: 'plugins' } as never,
          replace: true,
        });
      } else {
        void navigate({ to: '/connect', replace: true });
      }
      return;
    }

    if (rawSection === 'projects') {
      if (targetNodeId) {
        void navigate({
          to: '/nodes/$nodeId/projects' as never,
          params: { nodeId: targetNodeId } as never,
          search: { view: 'library' } as never,
          replace: true,
        });
      } else {
        void navigate({ to: '/connect', replace: true });
      }
      return;
    }

    if (rawSection === 'diagnostics') {
      ui.setDiagnosticsModalOpen(true);
    } else {
      ui.openSettingsModal(resolveSettingsModalSection(rawSection));
    }

    if (targetNodeId) {
      void navigate({
        to: '/nodes/$nodeId',
        params: { nodeId: targetNodeId },
        replace: true,
      });
    } else {
      void navigate({
        to: '/connect',
        replace: true,
      });
    }
  }, [activeNodeId, initialSection, location.pathname, location.search, navigate]);

  return (
    <div
      data-slot="settings-redirect-shell"
      aria-hidden="true"
      className={cn('h-full w-full bg-background', className)}
    />
  );
};
SettingsPage.displayName = 'SettingsPage';

// ==============================
// 私有深链映射与路径解析辅助
// ==============================

const SETTINGS_SECTION_SET: ReadonlySet<string> = new Set<SettingsSectionId>([
  'appearance',
  'typography',
  'shortcuts',
  'notifications',
  'models',
  'agents',
  'advanced',
  'marketplace',
  'instructions',
  'conversations',
  'browser',
  'computer',
  'proxy',
  'devices',
  'about',
]);

// 将历史深链 section 参数映射为现行设置中心的合法一级分类（fonts -> typography、harnesses -> agents、extensions -> instructions，未知值默认 appearance）。
function resolveSettingsModalSection(raw: unknown): SettingsSectionId {
  if (raw === 'fonts') return 'typography';
  if (raw === 'harnesses') return 'agents';
  if (raw === 'extensions') return 'instructions';
  if (typeof raw === 'string' && SETTINGS_SECTION_SET.has(raw)) {
    return raw as SettingsSectionId;
  }
  return 'appearance';
}

// 从 `/nodes/$nodeId/...` 路由路径中提取节点 ID 作为 Store 尚未水合时的回退。
function extractNodeIdFromPath(pathname: string): string | null {
  const match = /^\/nodes\/([^/]+)/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : null;
}
