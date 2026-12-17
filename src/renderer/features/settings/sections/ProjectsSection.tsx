/**
 * `[Renderer]` 设置悬浮大卡片「项目库」分组面板。
 *
 * @remarks
 * 收口 {@link ProjectLibrarySettings}，承接项目文件夹白名单管理：
 * - 完整保留桌面原生目录选择与网页端手动输入绝对路径的双栖交互；
 * - 保留移出项目时的明确动词确认弹窗与旧版设备服务 `UNIMPLEMENTED` 友好降级提示；
 * - 挂载 `settings-row-projects-add` 与 `settings-row-projects-library` 两个跨分组搜索定位锚点，
 *   并在切换活跃设备时隔离内部局部表单状态，防止跨节点残留报错。
 */

import * as React from 'react';
import { FolderGit2, FolderPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ProjectLibrarySettings } from '@/features/project-library';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { SettingsGroupCard, SettingsRow, SettingsSectionDivider } from '../components/SettingRow';
import { WorkspacePresetsCard } from '../components/WorkspacePresetsCard';
import { WorktreeRetentionCard } from '../components/WorktreeRetentionCard';

// ==============================
// 导出属性契约与项目库设置分区组件
// ==============================

/** {@link ProjectsSection} 组件输入属性。 */
export interface ProjectsSectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

/**
 * `[Renderer]` 设置大卡片「项目库」分组内容面板。
 */
export const ProjectsSection: React.FC<ProjectsSectionProps> = ({ focusRowId }) => {
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const registeredCount = useProjectStore((s) => s.registeredRepos.length);

  const capabilities = getPlatformCapabilities();
  const nodeKey = activeNodeId || endpointAddress || 'default';

  const handleFocusAddInput = React.useCallback(() => {
    if (typeof document === 'undefined') return;
    const input = document.getElementById('verdor-repo-path-input');
    if (input instanceof HTMLInputElement) {
      input.scrollIntoView({ block: 'center', behavior: 'smooth' });
      input.focus();
    }
  }, []);

  React.useEffect(() => {
    if (focusRowId !== 'settings-row-projects-add') return;
    if (typeof document === 'undefined') return;
    const timer = window.setTimeout(() => {
      const input = document.getElementById('verdor-repo-path-input');
      if (input instanceof HTMLInputElement) {
        input.focus({ preventScroll: true });
      }
    }, 120);
    return () => {
      window.clearTimeout(timer);
    };
  }, [focusRowId]);

  return (
    <div data-slot="settings-section-projects" className="flex flex-col gap-6">
      {/* 授权边界与快捷添加引导锚点 */}
      <SettingsGroupCard
        rowId="settings-row-projects-add"
        focused={focusRowId === 'settings-row-projects-add'}
        dataSlot="settings-projects-add-card"
      >
        <SettingsRow
          title={
            <span className="inline-flex items-center gap-2">
              <FolderPlus className="size-4 text-primary" strokeWidth={1.75} />
              <span>添加项目文件夹</span>
              <span className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[11px] tabular text-muted-foreground">
                {registeredCount} 个已授权
              </span>
            </span>
          }
          description={
            capabilities.canSelectLocalDir
              ? '仅此处添加的文件夹可供对话关联访问；可使用系统目录选择器或直接输入绝对路径。'
              : '仅此处添加的文件夹可供对话关联访问；网页端请直接输入目标设备上的文件夹绝对路径。'
          }
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-slot="settings-projects-focus-add-btn"
            onClick={handleFocusAddInput}
          >
            <FolderGit2 className="size-3.5" strokeWidth={1.75} />
            <span>填写目录路径</span>
          </Button>
        </SettingsRow>
      </SettingsGroupCard>

      <SettingsSectionDivider />

      {/* 项目库主体管理卡片（含双栖表单、已授权清单、编辑重定位与移出确认） */}
      <SettingsGroupCard
        rowId="settings-row-projects-library"
        focused={focusRowId === 'settings-row-projects-library'}
        dataSlot="settings-projects-library-card"
      >
        <ProjectLibrarySettings key={nodeKey} />
      </SettingsGroupCard>

      <SettingsSectionDivider />

      <WorkspacePresetsCard
        key={`workspaces-${nodeKey}`}
        focused={focusRowId === 'settings-row-projects-workspaces'}
        onAddFolder={handleFocusAddInput}
      />

      <SettingsSectionDivider />

      {/* 隔离工作区保留策略卡（按设备服务支持态优雅降级） */}
      <WorktreeRetentionCard
        key={`worktree-${nodeKey}`}
        nodeKey={nodeKey}
        focused={focusRowId === 'settings-row-worktree-retention'}
      />
    </div>
  );
};
ProjectsSection.displayName = 'ProjectsSection';
