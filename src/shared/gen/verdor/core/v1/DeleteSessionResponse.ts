// Original file: proto/verdor/core/v1/session.proto

import type { ExternalPurgeStatus as _verdor_core_v1_ExternalPurgeStatus, ExternalPurgeStatus__Output as _verdor_core_v1_ExternalPurgeStatus__Output } from '../../../verdor/core/v1/ExternalPurgeStatus';

export interface DeleteSessionResponse {
  'deleted'?: (boolean);
  'worktreeRemoved'?: (boolean);
  'killedTaskCount'?: (number);
  'externalPurgeStatus'?: (_verdor_core_v1_ExternalPurgeStatus);
  'purgedExternalCount'?: (number);
  'queuedExternalCount'?: (number);
}

export interface DeleteSessionResponse__Output {
  'deleted': (boolean);
  'worktreeRemoved': (boolean);
  'killedTaskCount': (number);
  'externalPurgeStatus': (_verdor_core_v1_ExternalPurgeStatus__Output);
  'purgedExternalCount': (number);
  'queuedExternalCount': (number);
}
