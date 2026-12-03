// Original file: proto/verdor/core/v1/workspace.proto

import type { Long } from '@grpc/proto-loader';

export interface ReadWorkspaceFileResponse {
  'textContent'?: (string);
  'binaryData'?: (Buffer | Uint8Array | string);
  'truncated'?: (boolean);
  'isBinary'?: (boolean);
  'detectedMime'?: (string);
  'totalBytes'?: (number | string | Long);
  'sha256'?: (string);
}

export interface ReadWorkspaceFileResponse__Output {
  'textContent': (string);
  'binaryData': (Buffer);
  'truncated': (boolean);
  'isBinary': (boolean);
  'detectedMime': (string);
  'totalBytes': (string);
  'sha256': (string);
}
