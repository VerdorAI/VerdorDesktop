// Original file: proto/verdor/core/v1/project.proto

import type { ProjectSummary as _verdor_core_v1_ProjectSummary, ProjectSummary__Output as _verdor_core_v1_ProjectSummary__Output } from '../../../verdor/core/v1/ProjectSummary';

export interface AddWorkspaceToSessionResponse {
  'project'?: (_verdor_core_v1_ProjectSummary | null);
  'addedRepoIds'?: (string)[];
  'existingRepoIds'?: (string)[];
}

export interface AddWorkspaceToSessionResponse__Output {
  'project': (_verdor_core_v1_ProjectSummary__Output | null);
  'addedRepoIds': (string)[];
  'existingRepoIds': (string)[];
}
