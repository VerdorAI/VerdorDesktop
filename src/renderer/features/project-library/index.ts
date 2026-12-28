/**
 * `[Renderer]` 首页欢迎舞台工作区/项目选择卡、项目挂载胶囊与分支切换命令面板模块统一导出入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，承载首页快速工作区与项目选择卡（`design/0074`）、
 * 会话虚拟项目多挂载点切换、Worktree 选择与活跃轮次写入锁提示。
 * 对应设计与故障复盘见 `design/0016`、`design/0017`、`design/0045`、`design/0051`、`design/0074`、
 * `design/0076`、`design/0082` 与 `incidents/0004`。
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
