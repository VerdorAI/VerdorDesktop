// Original file: proto/verdor/core/v1/notice.proto

import type { DaemonUpdateStage as _verdor_core_v1_DaemonUpdateStage, DaemonUpdateStage__Output as _verdor_core_v1_DaemonUpdateStage__Output } from '../../../verdor/core/v1/DaemonUpdateStage';

export interface DaemonUpdateNotice {
  'daemonEpoch'?: (string);
  'stage'?: (_verdor_core_v1_DaemonUpdateStage);
  'targetVersion'?: (string);
  'triggeredByClientId'?: (string);
  'message'?: (string);
}

export interface DaemonUpdateNotice__Output {
  'daemonEpoch': (string);
  'stage': (_verdor_core_v1_DaemonUpdateStage__Output);
  'targetVersion': (string);
  'triggeredByClientId': (string);
  'message': (string);
}
