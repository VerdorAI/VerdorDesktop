// Original file: proto/verdor/core/v1/project.proto

import type { ProjectMountSpec as _verdor_core_v1_ProjectMountSpec, ProjectMountSpec__Output as _verdor_core_v1_ProjectMountSpec__Output } from '../../../verdor/core/v1/ProjectMountSpec';

export interface CreateProjectRequest {
  'displayName'?: (string);
  'initialRepoIds'?: (string)[];
  'initialMounts'?: (_verdor_core_v1_ProjectMountSpec)[];
}

export interface CreateProjectRequest__Output {
  'displayName': (string);
  'initialRepoIds': (string)[];
  'initialMounts': (_verdor_core_v1_ProjectMountSpec__Output)[];
}
