// Original file: proto/verdor/core/v1/session.proto

import type { ContinuationMode as _verdor_core_v1_ContinuationMode, ContinuationMode__Output as _verdor_core_v1_ContinuationMode__Output } from '../../../verdor/core/v1/ContinuationMode';
import type { ContinuationPhase as _verdor_core_v1_ContinuationPhase, ContinuationPhase__Output as _verdor_core_v1_ContinuationPhase__Output } from '../../../verdor/core/v1/ContinuationPhase';
import type { ContinuationErrorCode as _verdor_core_v1_ContinuationErrorCode, ContinuationErrorCode__Output as _verdor_core_v1_ContinuationErrorCode__Output } from '../../../verdor/core/v1/ContinuationErrorCode';
import type { ContinuationMarker as _verdor_core_v1_ContinuationMarker, ContinuationMarker__Output as _verdor_core_v1_ContinuationMarker__Output } from '../../../verdor/core/v1/ContinuationMarker';
import type { Long } from '@grpc/proto-loader';

export interface ContinuationOperation {
  'sessionId'?: (string);
  'operationId'?: (string);
  'sourceSegmentId'?: (number | string | Long);
  'targetSegmentId'?: (number | string | Long);
  'mode'?: (_verdor_core_v1_ContinuationMode);
  'phase'?: (_verdor_core_v1_ContinuationPhase);
  'targetTurnId'?: (string);
  'errorCode'?: (_verdor_core_v1_ContinuationErrorCode);
  'errorMessage'?: (string);
  'marker'?: (_verdor_core_v1_ContinuationMarker | null);
  'updatedUnixMs'?: (number | string | Long);
}

export interface ContinuationOperation__Output {
  'sessionId': (string);
  'operationId': (string);
  'sourceSegmentId': (string);
  'targetSegmentId': (string);
  'mode': (_verdor_core_v1_ContinuationMode__Output);
  'phase': (_verdor_core_v1_ContinuationPhase__Output);
  'targetTurnId': (string);
  'errorCode': (_verdor_core_v1_ContinuationErrorCode__Output);
  'errorMessage': (string);
  'marker': (_verdor_core_v1_ContinuationMarker__Output | null);
  'updatedUnixMs': (string);
}
