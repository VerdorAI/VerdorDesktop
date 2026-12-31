// Original file: proto/verdor/core/v1/project.proto

import type { TempCloneSpec as _verdor_core_v1_TempCloneSpec, TempCloneSpec__Output as _verdor_core_v1_TempCloneSpec__Output } from '../../../verdor/core/v1/TempCloneSpec';

export interface AttachTempCloneMountRequest {
  'projectId'?: (string);
  'spec'?: (_verdor_core_v1_TempCloneSpec | null);
  'clientOperationId'?: (string);
}

export interface AttachTempCloneMountRequest__Output {
  'projectId': (string);
  'spec': (_verdor_core_v1_TempCloneSpec__Output | null);
  'clientOperationId': (string);
}
