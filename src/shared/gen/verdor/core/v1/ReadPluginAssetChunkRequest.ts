// Original file: proto/verdor/core/v1/plugin.proto

import type { Long } from '@grpc/proto-loader';

export interface ReadPluginAssetChunkRequest {
  'pluginId'?: (string);
  'workspaceRoot'?: (string);
  'assetPath'?: (string);
  'offset'?: (number | string | Long);
  'maxBytes'?: (number);
  'ifNoneMatch'?: (string);
}

export interface ReadPluginAssetChunkRequest__Output {
  'pluginId': (string);
  'workspaceRoot': (string);
  'assetPath': (string);
  'offset': (string);
  'maxBytes': (number);
  'ifNoneMatch': (string);
}
