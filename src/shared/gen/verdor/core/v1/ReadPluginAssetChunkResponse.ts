// Original file: proto/verdor/core/v1/plugin.proto

import type { Long } from '@grpc/proto-loader';

export interface ReadPluginAssetChunkResponse {
  'notModified'?: (boolean);
  'contentType'?: (string);
  'etag'?: (string);
  'fileSha256'?: (string);
  'totalBytes'?: (number | string | Long);
  'chunk'?: (Buffer | Uint8Array | string);
  'eof'?: (boolean);
}

export interface ReadPluginAssetChunkResponse__Output {
  'notModified': (boolean);
  'contentType': (string);
  'etag': (string);
  'fileSha256': (string);
  'totalBytes': (string);
  'chunk': (Buffer);
  'eof': (boolean);
}
