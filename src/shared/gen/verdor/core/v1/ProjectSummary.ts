// Original file: proto/verdor/core/v1/project.proto

import type { ProjectMount as _verdor_core_v1_ProjectMount, ProjectMount__Output as _verdor_core_v1_ProjectMount__Output } from '../../../verdor/core/v1/ProjectMount';
import type { Long } from '@grpc/proto-loader';

export interface ProjectSummary {
  'projectId'?: (string);
  'projectHash'?: (string);
  'displayName'?: (string);
  'layoutMode'?: (string);
  'projectionDir'?: (string);
  'mounts'?: (_verdor_core_v1_ProjectMount)[];
  'createdUnixMs'?: (number | string | Long);
  'updatedUnixMs'?: (number | string | Long);
  'archivedUnixMs'?: (number | string | Long);
}

export interface ProjectSummary__Output {
  'projectId': (string);
  'projectHash': (string);
  'displayName': (string);
  'layoutMode': (string);
  'projectionDir': (string);
  'mounts': (_verdor_core_v1_ProjectMount__Output)[];
  'createdUnixMs': (string);
  'updatedUnixMs': (string);
  'archivedUnixMs': (string);
}
