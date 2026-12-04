/**
 * `[Renderer]` 设置项目库与虚拟项目挂载管理模块统一导出入口。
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
