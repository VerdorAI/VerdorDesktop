// Original file: proto/verdor/core/v1/session.proto

import type { Long } from '@grpc/proto-loader';

export interface ToolCallCompletedEvent {
  'toolCallId'?: (string);
  'toolName'?: (string);
  'output'?: (string);
  'isError'?: (boolean);
  'durationMs'?: (number | string | Long);
  'subagentId'?: (string);
  'linkedSubagentId'?: (string);
}

export interface ToolCallCompletedEvent__Output {
  'toolCallId': (string);
  'toolName': (string);
  'output': (string);
  'isError': (boolean);
  'durationMs': (string);
  'subagentId': (string);
  'linkedSubagentId': (string);
}
