// Original file: proto/verdor/core/v1/workspace.proto

import type { Long } from '@grpc/proto-loader';

export interface ReadExternalFileResponse {
  'textContent'?: (string);
  'binaryData'?: (Buffer | Uint8Array | string);
  'truncated'?: (boolean);
  'isBinary'?: (boolean);
  'detectedMime'?: (string);
  'totalBytes'?: (number | string | Long);
  'sha256'?: (string);
  'resolvedPath'?: (string);
}

export interface ReadExternalFileResponse__Output {
  'textContent': (string);
  'binaryData': (Buffer);
  'truncated': (boolean);
  'isBinary': (boolean);
  'detectedMime': (string);
  'totalBytes': (string);
  'sha256': (string);
  'resolvedPath': (string);
}
