// Original file: proto/verdor/core/v1/background.proto

import type { Long } from '@grpc/proto-loader';

export interface GetQuickShellTranscriptResponse {
  'taskId'?: (string);
  'content'?: (string);
  'startLine'?: (number);
  'endLine'?: (number);
  'totalLines'?: (number);
  'totalBytes'?: (number | string | Long);
  'truncated'?: (boolean);
  'rawLogRolled'?: (boolean);
  'binaryOmitted'?: (boolean);
  'transcriptDisplayPath'?: (string);
}

export interface GetQuickShellTranscriptResponse__Output {
  'taskId': (string);
  'content': (string);
  'startLine': (number);
  'endLine': (number);
  'totalLines': (number);
  'totalBytes': (string);
  'truncated': (boolean);
  'rawLogRolled': (boolean);
  'binaryOmitted': (boolean);
  'transcriptDisplayPath': (string);
}
