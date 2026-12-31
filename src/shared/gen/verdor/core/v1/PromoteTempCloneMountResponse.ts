// Original file: proto/verdor/core/v1/project.proto

import type { RegisteredRepo as _verdor_core_v1_RegisteredRepo, RegisteredRepo__Output as _verdor_core_v1_RegisteredRepo__Output } from '../../../verdor/core/v1/RegisteredRepo';
import type { ProjectSummary as _verdor_core_v1_ProjectSummary, ProjectSummary__Output as _verdor_core_v1_ProjectSummary__Output } from '../../../verdor/core/v1/ProjectSummary';
import type { ProjectMount as _verdor_core_v1_ProjectMount, ProjectMount__Output as _verdor_core_v1_ProjectMount__Output } from '../../../verdor/core/v1/ProjectMount';

export interface PromoteTempCloneMountResponse {
  'repo'?: (_verdor_core_v1_RegisteredRepo | null);
  'project'?: (_verdor_core_v1_ProjectSummary | null);
  'mount'?: (_verdor_core_v1_ProjectMount | null);
}

export interface PromoteTempCloneMountResponse__Output {
  'repo': (_verdor_core_v1_RegisteredRepo__Output | null);
  'project': (_verdor_core_v1_ProjectSummary__Output | null);
  'mount': (_verdor_core_v1_ProjectMount__Output | null);
}
