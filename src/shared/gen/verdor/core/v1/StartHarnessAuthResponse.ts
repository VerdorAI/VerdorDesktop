// Original file: proto/verdor/core/v1/node.proto

import type { HarnessAuthStage as _verdor_core_v1_HarnessAuthStage, HarnessAuthStage__Output as _verdor_core_v1_HarnessAuthStage__Output } from '../../../verdor/core/v1/HarnessAuthStage';

export interface StartHarnessAuthResponse {
  'providerId'?: (string);
  'stage'?: (_verdor_core_v1_HarnessAuthStage);
  'methodType'?: (string);
  'completed'?: (boolean);
  'authUrl'?: (string);
  'ptyTaskId'?: (string);
  'message'?: (string);
  'errorCode'?: (string);
  'accountId'?: (string);
  'maskedIdentity'?: (string);
  'planLabel'?: (string);
  'duplicateOfAccountLabel'?: (string);
}

export interface StartHarnessAuthResponse__Output {
  'providerId': (string);
  'stage': (_verdor_core_v1_HarnessAuthStage__Output);
  'methodType': (string);
  'completed': (boolean);
  'authUrl': (string);
  'ptyTaskId': (string);
  'message': (string);
  'errorCode': (string);
  'accountId': (string);
  'maskedIdentity': (string);
  'planLabel': (string);
  'duplicateOfAccountLabel': (string);
}
