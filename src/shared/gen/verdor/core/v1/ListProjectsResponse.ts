// Original file: proto/verdor/core/v1/project.proto

import type { ProjectSummary as _verdor_core_v1_ProjectSummary, ProjectSummary__Output as _verdor_core_v1_ProjectSummary__Output } from '../../../verdor/core/v1/ProjectSummary';

export interface ListProjectsResponse {
  'projects'?: (_verdor_core_v1_ProjectSummary)[];
  'total'?: (number);
}

export interface ListProjectsResponse__Output {
  'projects': (_verdor_core_v1_ProjectSummary__Output)[];
  'total': (number);
}
