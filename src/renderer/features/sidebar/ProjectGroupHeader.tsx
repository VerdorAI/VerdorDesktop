/**
 * `[Renderer]` 按项目分组视图下的单项目折叠标题行子组件（兼容保留，供项目分组展示模式复用）。
 */

import * as React from 'react';
import { ChevronRight, Folder, Plus } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 导出组件 Props 接口（内部子组件）
// ==============================

/**
 * {@link ProjectGroupHeader} 组件属性。
 *
 * @internal
 */
export interface ProjectGroupHeaderProps {
  /** 项目展示名称（通常为仓库目录 basename）。 */
  projectName: string;

  /** 项目工作区绝对根路径，用于 `title` 提示与新建对话上下文。 */
  workspaceRoot: string;

  /** 该项目分组当前可见的对话总数。 */
  sessionCount: number;

  /** 分组当前是否处于展开状态。 */
  expanded: boolean;

  /** 该项目下是否存在当前正处于激活态的对话。 */
  hasActiveChild: boolean;

  /** 该项目下是否存在至少一条待决审批的对话（折叠态下高亮琥珀色提示点）。 */
  hasGroupApproval: boolean;

  /** 该项目下是否存在至少一条运行中对话（折叠态且无审批时展示主色脉冲提示点）。 */
  hasGroupRunning: boolean;

  /** 切换当前项目分组展开/折叠状态的回调。 */
  onToggleExpand: () => void;

  /** 点击行尾 `+` 按钮在该项目工作区内新建对话的回调。 */
  onNewSession: () => void;
}

// ==============================
// 导出组件实现（内部子组件）
// ==============================

/**
 * `[Renderer]` 侧边栏项目树中单个项目分组的折叠头部条。
 *
 * @internal
 *
 * @remarks
 * 严格遵循仅限对话置顶的侧栏设计规范，项目头部仅提供展开/折叠切换、`aria-expanded` 无障碍状态、
 * 折叠态聚合状态圆点提示（审批优先于运行中）、对话计数与行内新建对话 `+` 触发器，不挂载任何目录置顶控件。
 *
 * @param props - 组件属性 {@link ProjectGroupHeaderProps}
 * @returns 项目分组标题行元素
 */
export const ProjectGroupHeader: React.FC<ProjectGroupHeaderProps> = ({
  projectName,
  workspaceRoot,
  sessionCount,
  expanded,
  hasActiveChild,
  hasGroupApproval,
  hasGroupRunning,
  onToggleExpand,
  onNewSession,
}) => {
  const { t } = useAppTranslation('nav');
  return (
    <div
      className={cn(
        'group flex h-8 items-center justify-between rounded-md px-2 text-[13px] font-medium tx-fast hover:bg-sidebar-accent/70 hover:text-foreground',
        hasActiveChild ? 'text-foreground' : 'text-sidebar-foreground',
      )}
    >
      <button
        type="button"
        onClick={onToggleExpand}
        aria-expanded={expanded}
        className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
      >
        <ChevronRight
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground tx-fast',
            expanded && 'rotate-90',
          )}
          strokeWidth={1.75}
        />
        <Folder className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        <span className="truncate" title={workspaceRoot || projectName}>
          {projectName}
        </span>
      </button>

      <div className="flex shrink-0 items-center gap-1">
        {!expanded && hasGroupApproval ? (
          <span
            className="size-1.5 rounded-full bg-amber"
            title={t('sidebar.projectGroup.hasApproval')}
            aria-label={t('sidebar.projectGroup.hasApproval')}
          />
        ) : !expanded && hasGroupRunning ? (
          <span
            className="size-1.5 rounded-full bg-primary dot-running"
            title={t('sidebar.projectGroup.hasRunning')}
            aria-label={t('sidebar.projectGroup.hasRunning')}
          />
        ) : null}

        <span
          className="px-1 font-mono text-[11.5px] text-muted-foreground tabular"
          title={t('sidebar.projectGroup.sessionCount', { count: sessionCount })}
        >
          {sessionCount}
        </span>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onNewSession();
          }}
          className="flex size-5 items-center justify-center rounded text-muted-foreground opacity-0 tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
          title={t('sidebar.projectGroup.newSessionInProject', { name: projectName })}
          aria-label={t('sidebar.projectGroup.newSessionInProject', { name: projectName })}
        >
          <Plus className="size-3.5" strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
};
ProjectGroupHeader.displayName = 'ProjectGroupHeader';
