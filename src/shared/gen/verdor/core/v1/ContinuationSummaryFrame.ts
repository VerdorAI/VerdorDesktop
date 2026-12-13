// Original file: proto/verdor/core/v1/session.proto

import type { ContinuationErrorCode as _verdor_core_v1_ContinuationErrorCode, ContinuationErrorCode__Output as _verdor_core_v1_ContinuationErrorCode__Output } from '../../../verdor/core/v1/ContinuationErrorCode';
import type { Long } from '@grpc/proto-loader';

export interface ContinuationSummaryFrame {
  'summaryRequestId'?: (string);
  'completedChunks'?: (number);
  'totalChunks'?: (number);
  'stageLabel'?: (string);
  'textDelta'?: (string);
  'done'?: (boolean);
  'finalSummaryText'?: (string);
  'estimatedSummaryTokens'?: (number | string | Long);
  'fitsTargetBudget'?: (boolean);
  'errorCode'?: (_verdor_core_v1_ContinuationErrorCode);
  'errorMessage'?: (string);
}

export interface ContinuationSummaryFrame__Output {
  'summaryRequestId': (string);
  'completedChunks': (number);
  'totalChunks': (number);
  'stageLabel': (string);
  'textDelta': (string);
  'done': (boolean);
  'finalSummaryText': (string);
  'estimatedSummaryTokens': (string);
  'fitsTargetBudget': (boolean);
  'errorCode': (_verdor_core_v1_ContinuationErrorCode__Output);
  'errorMessage': (string);
}
