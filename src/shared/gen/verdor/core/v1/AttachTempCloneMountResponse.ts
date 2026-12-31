// Original file: proto/verdor/core/v1/project.proto

import type { ProjectSummary as _verdor_core_v1_ProjectSummary, ProjectSummary__Output as _verdor_core_v1_ProjectSummary__Output } from '../../../verdor/core/v1/ProjectSummary';
import type { ProjectMount as _verdor_core_v1_ProjectMount, ProjectMount__Output as _verdor_core_v1_ProjectMount__Output } from '../../../verdor/core/v1/ProjectMount';

export interface AttachTempCloneMountResponse {
  'project'?: (_verdor_core_v1_ProjectSummary | null);
  'mount'?: (_verdor_core_v1_ProjectMount | null);
  'headCommitSha'?: (string);
  'activeBranch'?: (string);
  'insecureTransport'?: (boolean);
}

export interface AttachTempCloneMountResponse__Output {
  'project': (_verdor_core_v1_ProjectSummary__Output | null);
  'mount': (_verdor_core_v1_ProjectMount__Output | null);
  'headCommitSha': (string);
  'activeBranch': (string);
  'insecureTransport': (boolean);
}
