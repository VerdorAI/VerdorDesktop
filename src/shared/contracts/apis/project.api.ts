/**
 * `[Shared]` `ProjectService`（设置项目库、虚拟项目空间与动态 Worktree 挂载）跨进程桥接接口契约。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，仅包含纯 TypeScript 接口定义，严禁引入 Electron/Node/DOM 运行时。
 * Electron 预加载脚本在 `window.verdor.project` 暴露该接口（纯 Web 由 Connect-Web 实现或按节点能力降级）。
 */

import type { IPC_INVOKE } from '../channels';
import type {
  AttachProjectMountInput,
  AttachProjectMountResult,
  BatchUpdateRepoTagsInput,
  BatchUpdateRepoTagsResult,
  CreateProjectInput,
  DeleteProjectInput,
  DetachProjectMountInput,
  InspectRegisteredRepoInput,
  InspectRegisteredRepoResult,
  ListProjectsInput,
  ListProjectsResult,
  ProjectSummary__Output,
  AddWorkspaceToSessionInput,
  AddWorkspaceToSessionResult,
  DeleteWorkspacePresetInput,
  SaveWorkspacePresetInput,
  WorkspacePreset__Output,
  RegisteredRepo__Output,
  ApplyRepoNameInput,
  RegisterRepoInput,
  RegisterRepoResult,
  RepoDescriptionSuggestion,
  RepoNameSuggestion,
  SwitchMountWorktreeInput,
  SwitchMountWorktreeResult,
  TranslatedPathEntry__Output,
  TranslateProjectPathsInput,
  UpdateRegisteredRepoInput,
} from '../../types/project';

// ==============================
// 虚拟项目与项目库桥接接口契约
// ==============================

/**
 * 冻结的 `ProjectService` 跨进程与双栖客户端桥接接口。
 */
export interface DesktopProjectBridge {
  /**
   * 向「设置 → 项目库」登记本机授权目录白名单条目。
   * 对应通道 {@link IPC_INVOKE.projectRegisterRepo}。
   */
  registerRepo(req: RegisterRepoInput): Promise<RegisterRepoResult>;

  /** 生成候选名称，不写入项目。 */
  suggestRepoName(repoId: string): Promise<RepoNameSuggestion>;

  /** 生成候选简介，不写入项目（`design/0067`）。 */
  suggestRepoDescription?(repoId: string): Promise<RepoDescriptionSuggestion>;

  /** 实时探测单项目的 `.git` 元数据、路径可达性、规则文件与项目级技能（`design/0076`）。 */
  inspectRegisteredRepo?(req: InspectRegisteredRepoInput): Promise<InspectRegisteredRepoResult>;

  /** 按用户确认的版本应用名称。 */
  applyRepoName(req: ApplyRepoNameInput): Promise<RegisteredRepo__Output>;

  /**
   * 按可选关键字过滤列举已登记项目库条目。
   * 对应通道 {@link IPC_INVOKE.projectListRegisteredRepos}。
   */
  listRegisteredRepos(query?: string): Promise<RegisteredRepo__Output[]>;

  /**
   * 更新已登记项目库元信息或重定位物理目录路径。
   * 对应通道 {@link IPC_INVOKE.projectUpdateRegisteredRepo}。
   */
  updateRegisteredRepo(req: UpdateRegisteredRepoInput): Promise<RegisteredRepo__Output>;

  /**
   * 批量为多个已登记项目追加或移除全局标签绑定（`design/0082`）。
   * 对应通道 {@link IPC_INVOKE.projectBatchUpdateRepoTags}；兼容旧版预加载与守护进程缺省场景。
   */
  batchUpdateRepoTags?(req: BatchUpdateRepoTagsInput): Promise<BatchUpdateRepoTagsResult>;

  /**
   * 从项目库移除登记条目（不影响既有虚拟项目与历史路径回放）。
   * 对应通道 {@link IPC_INVOKE.projectUnregisterRepo}。
   */
  unregisterRepo(repoId: string): Promise<boolean>;

  /** 列出当前节点的工作区。 */
  listWorkspacePresets(): Promise<WorkspacePreset__Output[]>;
  /** 新建或按版本更新有序清单。 */
  saveWorkspacePreset(input: SaveWorkspacePresetInput): Promise<WorkspacePreset__Output>;
  /** 按版本删除工作区；已不存在时返回 false。 */
  deleteWorkspacePreset(input: DeleteWorkspacePresetInput): Promise<boolean>;
  /** 一次性将缺失成员加入指定会话。 */
  addWorkspaceToSession(input: AddWorkspaceToSessionInput): Promise<AddWorkspaceToSessionResult>;

  /**
   * 创建虚拟项目空间（`initialRepoIds` 为空时创建 0 挂载纯对话沙盒）。
   * 对应通道 {@link IPC_INVOKE.projectCreate}。
   */
  createProject(req?: CreateProjectInput): Promise<ProjectSummary__Output>;

  /**
   * 分页列举受管虚拟项目摘要列表。
   * 对应通道 {@link IPC_INVOKE.projectList}。
   */
  listProjects(req?: ListProjectsInput): Promise<ListProjectsResult>;

  /**
   * 获取指定虚拟项目的完整元数据与挂载详情。
   * 对应通道 {@link IPC_INVOKE.projectGet}。
   */
  getProject(projectId: string): Promise<ProjectSummary__Output>;

  /** 恢复已归档项目，不自动恢复其下的会话。 */
  unarchiveProject(projectId: string): Promise<ProjectSummary__Output>;

  /**
   * 归档或删除指定虚拟项目（仅摘除投影目录，绝不删除用户原仓库）。
   * 对应通道 {@link IPC_INVOKE.projectDelete}。
   */
  deleteProject(req: DeleteProjectInput): Promise<boolean>;

  /**
   * 向虚拟项目动态挂载已登记项目库仓库。
   * 对应通道 {@link IPC_INVOKE.projectAttachMount}。
   */
  attachProjectMount(req: AttachProjectMountInput): Promise<AttachProjectMountResult>;

  /**
   * 从虚拟项目安全卸载指定挂载点。
   * 对应通道 {@link IPC_INVOKE.projectDetachMount}。
   */
  detachProjectMount(req: DetachProjectMountInput): Promise<ProjectSummary__Output>;

  /**
   * 原子热切已挂载仓库的 Git Worktree 或回切主仓。
   * 对应通道 {@link IPC_INVOKE.projectSwitchWorktree}。
   */
  switchMountWorktree(req: SwitchMountWorktreeInput): Promise<SwitchMountWorktreeResult>;

  /**
   * 批量执行虚拟投影路径与原始物理路径之间的双向转义（支持历史时间窗还原）。
   * 对应通道 {@link IPC_INVOKE.projectTranslatePaths}。
   */
  translateProjectPaths(req: TranslateProjectPathsInput): Promise<TranslatedPathEntry__Output[]>;
}
