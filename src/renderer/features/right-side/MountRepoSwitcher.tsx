/**
 * `[Renderer]` Right Side（Git / 文件系统）顶栏挂载仓切换器与 0 挂载空态引导组件。
 *
 * @remarks
 * 承接 `design/0016` 2026-12-03 已确认决议：
 * - 当当前会话挂载 `>= 2` 个仓库时，顶栏显示轻量「挂载仓切换器」聚焦单一活跃挂载仓；
 * - 当当前会话为 0 挂载态时，展示克制的空态引导并提供一键打开挂载弹窗与前往设置项目库入口。
 */

import * as React from 'react';
import { AlertTriangle, FilePlus2, FolderGit2, FolderPlus, GitBranch, Settings } from 'lucide-react';
import type { ProjectMount__Output } from '@shared/types/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { requestFocusWelcomeProjectPicker } from '@/app/layout/welcomeFocusBridge';
import { useOpenProjectsHub } from '@/features/projects';
import { formatMountDisplayTarget, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出挂载仓切换器 Props 与组件
// ==============================

/**
 * {@link MountRepoSwitcher} 组件属性。
 */
export interface MountRepoSwitcherProps {
  /** 当前会话全部非 `detached` 挂载列表。 */
  readonly mounts: readonly ProjectMount__Output[];
  /** 当前聚焦的活跃挂载点 ID。 */
  readonly activeMountId: string | null;
  /** 切换聚焦挂载点回调。 */
  readonly onSelectMount: (mountId: string) => void;
  /** 可选明确禁用的挂载点 ID 集合（如目录不可用），渲染为置灰不可点击态。 */
  readonly disabledMountIds?: ReadonlySet<string>;
  /** 可选已知非 Git 仓库的挂载点 ID 集合，置灰禁用并提示「非 Git 仓库」。 */
  readonly nonGitMountIds?: ReadonlySet<string>;
  /** 可选附加类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 多挂载会话的 Right Side 顶栏「挂载仓切换器」（`< 2` 仓时自动隐藏）。
 */
export const MountRepoSwitcher: React.FC<MountRepoSwitcherProps> = ({
  mounts,
  activeMountId,
  onSelectMount,
  disabledMountIds,
  nonGitMountIds,
  className,
}) => {
  const { t } = useAppTranslation(['rightSide', 'projects']);
  if (mounts.length < 2) {
    return null;
  }

  return (
    <div
      data-slot="mount-repo-switcher"
      role="tablist"
      aria-label={t('mount.switchRepoAria')}
      className={cn(
        'flex shrink-0 items-center gap-1 overflow-x-auto no-scrollbar border-b border-border/70 px-2 py-1.5',
        className,
      )}
    >
      {mounts.map((mount) => {
        const isActive = mount.mountId === activeMountId;
        const isMissing = mount.status === 'missing';
        const isTempClone = mount.mountKind === 'temp_clone';
        const isNonGit = Boolean(nonGitMountIds?.has(mount.mountId));
        const isExplicitDisabled = Boolean(disabledMountIds?.has(mount.mountId));
        const isDisabled = isMissing || isNonGit || isExplicitDisabled;
        const displayTarget = formatMountDisplayTarget(mount);
        const pillTitle = isNonGit
          ? t('mount.nonGitRepo')
          : isMissing || isExplicitDisabled
            ? t('mount.dirUnavailable')
            : displayTarget;
        return (
          <button
            key={mount.mountId}
            type="button"
            role="tab"
            aria-selected={isActive && !isDisabled}
            aria-disabled={isDisabled || undefined}
            disabled={isDisabled}
            data-mount-id={mount.mountId}
            data-mount-kind={mount.mountKind}
            data-mount-disabled={isDisabled ? 'true' : undefined}
            title={pillTitle}
            onClick={() => {
              if (!isDisabled) {
                onSelectMount(mount.mountId);
              }
            }}
            className={cn(
              'inline-flex max-w-[180px] shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11.5px] tx-fast',
              isDisabled
                ? 'cursor-not-allowed bg-muted/40 text-muted-foreground opacity-55'
                : isActive
                  ? 'cursor-pointer bg-emphasis/14 font-medium text-emphasis'
                  : 'cursor-pointer bg-muted/50 text-muted-foreground hover:bg-accent hover:text-foreground',
              isMissing && !isActive && 'text-amber',
            )}
          >
            {isMissing ? (
              <AlertTriangle className="size-3 shrink-0 text-amber" strokeWidth={1.75} />
            ) : (
              <FolderGit2 className="size-3 shrink-0" strokeWidth={1.75} />
            )}
            <span className="truncate font-mono">{mount.mountAlias}</span>
            {isTempClone ? (
              <span
                data-slot="mount-temp-clone-badge"
                title={t('projects:tempClone.badgeTooltip')}
                className="shrink-0 rounded-sm bg-amber/12 px-1 py-0.2 text-[10px] font-medium text-amber"
              >
                {t('projects:tempClone.badge')}
              </span>
            ) : null}
            {mount.activeWorktreeBranch ? (
              <span className="inline-flex max-w-[68px] items-center gap-0.5 truncate rounded-sm bg-background/70 px-1 py-0.2 font-mono text-[10px] opacity-85">
                <GitBranch className="size-2.5 shrink-0" strokeWidth={1.75} />
                <span className="truncate">{mount.activeWorktreeBranch}</span>
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
};
MountRepoSwitcher.displayName = 'MountRepoSwitcher';

// ==============================
// 导出 0 挂载空态引导组件
// ==============================

/**
 * {@link UnmountedWorkspaceEmptyState} 组件属性。
 */
export interface UnmountedWorkspaceEmptyStateProps {
  /** 面板语义说明（如 `'Git 变更与分支'` 或 `'工作区文件树'`）。 */
  readonly moduleLabel: string;
  /** 可选自定义前往项目库回调（便于在无 Router 上下文的单测中覆盖）。 */
  readonly onOpenProjectLibrary?: () => void;
  /** 可选打开外部本地文件回调（仅桌面应用原生选择器可用时展示）。 */
  readonly onOpenExternalFile?: () => void;
  /** 可选已打开外部临时文件快捷列表插槽。 */
  readonly externalTabsSlot?: React.ReactNode;
  /** 可选附加类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 0 挂载态的 Right Side 空态引导面板。
 */
export const UnmountedWorkspaceEmptyState: React.FC<UnmountedWorkspaceEmptyStateProps> = ({
  moduleLabel,
  onOpenProjectLibrary,
  onOpenExternalFile,
  externalTabsSlot,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  const requestOpenMountPopover = useProjectStore((s) => s.requestOpenMountPopover);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const isWelcomeMode = useUiStore((s) => s.rightSideContextKind === 'welcome') && !activeSessionId;
  const openProjectsHub = useOpenProjectsHub();

  const handleOpenLibrary = () => {
    if (onOpenProjectLibrary) {
      onOpenProjectLibrary();
      return;
    }
    openProjectsHub({ view: 'library' });
  };

  const handlePrimaryProjectAction = () => {
    if (isWelcomeMode) {
      if (requestFocusWelcomeProjectPicker()) return;
    }
    requestOpenMountPopover();
  };

  return (
    <div
      data-slot="unmounted-workspace-empty"
      className={cn(
        'flex flex-1 flex-col items-center justify-center gap-3 px-4 py-8 text-center select-none',
        className,
      )}
    >
      <div className="flex size-10 items-center justify-center rounded-xl bg-emphasis/10 text-emphasis">
        <FolderPlus className="size-4" strokeWidth={1.75} />
      </div>
      <div className="space-y-1">
        <p className="text-[13px] font-medium text-foreground">
          {isWelcomeMode ? t('mount.welcomeEmptyTitle') : t('mount.emptyTitle')}
        </p>
        <p className="text-[12px] leading-relaxed text-muted-foreground">
          {isWelcomeMode
            ? t('mount.welcomeEmptyDescription', { module: moduleLabel })
            : t('mount.emptyDescription', { module: moduleLabel })}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={handlePrimaryProjectAction}
          className="inline-flex h-7 items-center gap-1.5 rounded-md bg-primary px-2.5 text-[12px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
        >
          <FolderPlus className="size-3.5" strokeWidth={1.75} />
          <span>{isWelcomeMode ? t('mount.selectProject') : t('mount.linkProject')}</span>
        </button>
        <button
          type="button"
          onClick={handleOpenLibrary}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          <Settings className="size-3.5" strokeWidth={1.75} />
          <span>{t('mount.goToProjectLibrary')}</span>
        </button>
        {onOpenExternalFile ? (
          <button
            type="button"
            data-slot="unmounted-open-external-file-btn"
            onClick={onOpenExternalFile}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-[12px] text-foreground tx-fast cursor-pointer hover:bg-accent"
          >
            <FilePlus2 className="size-3.5" strokeWidth={1.75} />
            <span>{t('mount.openExternalFile')}</span>
          </button>
        ) : null}
      </div>
      {externalTabsSlot}
    </div>
  );
};
UnmountedWorkspaceEmptyState.displayName = 'UnmountedWorkspaceEmptyState';
