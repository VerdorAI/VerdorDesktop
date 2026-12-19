// Original file: proto/verdor/core/v1/automation.proto

import type { Long } from '@grpc/proto-loader';

export interface AutomationAttemptRecord {
  'runId'?: (string);
  'attemptNo'?: (number);
  'clientCmdId'?: (string);
  'turnId'?: (string);
  'state'?: (string);
  'reasonCode'?: (string);
  'reasonMessage'?: (string);
  'startedUnixMs'?: (number | string | Long);
  'finishedUnixMs'?: (number | string | Long);
  'durationMs'?: (number | string | Long);
}

export interface AutomationAttemptRecord__Output {
  'runId': (string);
  'attemptNo': (number);
  'clientCmdId': (string);
  'turnId': (string);
  'state': (string);
  'reasonCode': (string);
  'reasonMessage': (string);
  'startedUnixMs': (string);
  'finishedUnixMs': (string);
  'durationMs': (string);
}
