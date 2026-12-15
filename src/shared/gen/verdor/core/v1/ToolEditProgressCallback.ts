// Original file: proto/verdor/core/v1/callback.proto

import type { Long } from '@grpc/proto-loader';

export interface ToolEditProgressCallback {
  'toolCallId'?: (string);
  'toolName'?: (string);
  'subagentId'?: (string);
  'targetPath'?: (string);
  'addedLines'?: (number);
  'removedLines'?: (number);
  'streamedBytes'?: (number | string | Long);
  'elapsedMs'?: (number | string | Long);
  'previewSnippet'?: (string);
  'previewTruncated'?: (boolean);
}

export interface ToolEditProgressCallback__Output {
  'toolCallId': (string);
  'toolName': (string);
  'subagentId': (string);
  'targetPath': (string);
  'addedLines': (number);
  'removedLines': (number);
  'streamedBytes': (string);
  'elapsedMs': (string);
  'previewSnippet': (string);
  'previewTruncated': (boolean);
}
