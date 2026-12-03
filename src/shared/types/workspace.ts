/**
 * `[Shared]` 工作区文件补全、Git 状态、Worktree 与斜杠命令共享类型。
 *
 * @remarks
 * 本模块仅从生成的 `verdor.core.v1` 类型定义重导出工作区领域输出模型，
 * 不包含任何运行时依赖，供主进程 `WorkspaceRpcService`、Preload 与渲染层共同引用。
 */

import type { GetGitStatusResponse__Output } from '../gen/verdor/core/v1/GetGitStatusResponse';
import type { MentionCandidate__Output } from '../gen/verdor/core/v1/MentionCandidate';
import type { SkillInfo__Output } from '../gen/verdor/core/v1/SkillInfo';
import type { SlashCommandInfo__Output } from '../gen/verdor/core/v1/SlashCommandInfo';
import type { WorktreeInfo__Output } from '../gen/verdor/core/v1/WorktreeInfo';
import type { WorktreeMode } from '../gen/verdor/core/v1/WorktreeMode';

// ==============================
// Proto 工作区领域类型重导出
// ==============================

export type {
  GetGitStatusResponse__Output,
  MentionCandidate__Output,
  SkillInfo__Output,
  SlashCommandInfo__Output,
  WorktreeInfo__Output,
  WorktreeMode,
};
