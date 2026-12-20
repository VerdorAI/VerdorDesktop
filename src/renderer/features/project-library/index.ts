/**
 * `[Renderer]` 设置项目库与虚拟项目挂载管理模块统一导出入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，承载项目库登记、虚拟项目多挂载点切换与写入锁提示。
 * 对应设计与故障复盘见 `design/0016`、`design/0017`、`design/0025` 与 `incidents/0004`。
 *
 * @packageDocumentation
 */

export {
  ProjectBranchPopoverCard,
  ProjectCommandPopoverBody,
  formatShortDisplayPath,
  type ProjectBranchPopoverCardProps,
  type ProjectCommandPopoverBodyProps,
  type WorktreeCandidate,
} from './ProjectCommandPopoverBody';
export {
  ProjectLibrarySettings,
  parseRepoTagsInput,
  type ProjectLibrarySettingsProps,
} from './ProjectLibrarySettings';
export {
  ProjectMountCapsule,
  isActiveTurnWriteLockError,
  type ProjectMountCapsuleProps,
} from './ProjectMountCapsule';
export {
  WelcomeProjectCard,
  resolveWelcomeWorkspaceContext,
  toggleWelcomeWorkspaceSelection,
  type WelcomeProjectCardProps,
  type WelcomeWorkspaceContext,
} from './WelcomeProjectCard';
