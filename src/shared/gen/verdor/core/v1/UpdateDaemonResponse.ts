// Original file: proto/verdor/core/v1/node.proto

import type { DaemonUpdateStage as _verdor_core_v1_DaemonUpdateStage, DaemonUpdateStage__Output as _verdor_core_v1_DaemonUpdateStage__Output } from '../../../verdor/core/v1/DaemonUpdateStage';

export interface UpdateDaemonResponse {
  'stage'?: (_verdor_core_v1_DaemonUpdateStage);
  'progressPercent'?: (number);
  'currentVersion'?: (string);
  'targetVersion'?: (string);
  'message'?: (string);
  'activeTurnCount'?: (number);
  'runningTaskCount'?: (number);
  'restartScheduled'?: (boolean);
  'errorCode'?: (string);
}

export interface UpdateDaemonResponse__Output {
  'stage': (_verdor_core_v1_DaemonUpdateStage__Output);
  'progressPercent': (number);
  'currentVersion': (string);
  'targetVersion': (string);
  'message': (string);
  'activeTurnCount': (number);
  'runningTaskCount': (number);
  'restartScheduled': (boolean);
  'errorCode': (string);
}
