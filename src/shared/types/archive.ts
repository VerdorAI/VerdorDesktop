/** 归档通道共用生成协议；请求必须明确指定会话，响应保留完整快照和冲突信息。 */
import type { ArchiveSessionRequest } from '../gen/verdor/core/v1/ArchiveSessionRequest';
import type { ArchiveSessionResponse__Output } from '../gen/verdor/core/v1/ArchiveSessionResponse';
import type { UnarchiveSessionRequest } from '../gen/verdor/core/v1/UnarchiveSessionRequest';
import type { UnarchiveSessionResponse__Output } from '../gen/verdor/core/v1/UnarchiveSessionResponse';
import type { GetSessionArchiveSnapshotRequest } from '../gen/verdor/core/v1/GetSessionArchiveSnapshotRequest';
import type { GetSessionArchiveSnapshotResponse__Output } from '../gen/verdor/core/v1/GetSessionArchiveSnapshotResponse';
import type { ReclaimArchivedWorktreeRequest } from '../gen/verdor/core/v1/ReclaimArchivedWorktreeRequest';
import type { ReclaimArchivedWorktreeResponse__Output } from '../gen/verdor/core/v1/ReclaimArchivedWorktreeResponse';
import type { ListSessionsResponse__Output } from '../gen/verdor/core/v1/ListSessionsResponse';

export type {
  ArchiveSessionResponse__Output,
  UnarchiveSessionResponse__Output,
  GetSessionArchiveSnapshotResponse__Output,
  ReclaimArchivedWorktreeResponse__Output,
  ListSessionsResponse__Output,
};
export type { SessionArchiveSnapshot__Output } from '../gen/verdor/core/v1/SessionArchiveSnapshot';
export type { ArchiveGitMountSnapshot__Output } from '../gen/verdor/core/v1/ArchiveGitMountSnapshot';
export type { ArchiveGitFileStat__Output } from '../gen/verdor/core/v1/ArchiveGitFileStat';
export { ArchiveRecoveryMode } from '../gen/verdor/core/v1/ArchiveRecoveryMode';
export { SessionArchiveFilter } from '../gen/verdor/core/v1/SessionArchiveFilter';
export { ArchiveWorktreeState } from '../gen/verdor/core/v1/ArchiveWorktreeState';

export interface ArchiveRequest {
  archive: ArchiveSessionRequest & { sessionId: string };
  unarchive: UnarchiveSessionRequest & { sessionId: string };
  snapshot: GetSessionArchiveSnapshotRequest & { sessionId: string };
  reclaim: ReclaimArchivedWorktreeRequest & { sessionId: string };
}

export interface ArchiveResponse {
  list: ListSessionsResponse__Output;
  archive: ArchiveSessionResponse__Output;
  unarchive: UnarchiveSessionResponse__Output;
  snapshot: GetSessionArchiveSnapshotResponse__Output;
  reclaim: ReclaimArchivedWorktreeResponse__Output;
}
