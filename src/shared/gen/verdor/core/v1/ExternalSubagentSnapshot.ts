// Original file: proto/verdor/core/v1/session.proto

import type { Long } from '@grpc/proto-loader';

export interface ExternalSubagentSnapshot {
  'subagentId'?: (string);
  'parentSubagentId'?: (string);
  'parentToolCallId'?: (string);
  'recognitionTier'?: (string);
  'title'?: (string);
  'description'?: (string);
  'state'?: (string);
  'canCancel'?: (boolean);
  'cwd'?: (string);
  'updatedUnixMs'?: (number | string | Long);
  'modelId'?: (string);
  'modelProvider'?: (string);
}

export interface ExternalSubagentSnapshot__Output {
  'subagentId': (string);
  'parentSubagentId': (string);
  'parentToolCallId': (string);
  'recognitionTier': (string);
  'title': (string);
  'description': (string);
  'state': (string);
  'canCancel': (boolean);
  'cwd': (string);
  'updatedUnixMs': (string);
  'modelId': (string);
  'modelProvider': (string);
}
