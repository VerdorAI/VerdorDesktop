// Original file: proto/zephyr/core/v1/plugin.proto

import type { Long } from '@grpc/proto-loader';

export interface GetPluginViewRequest {
  'pluginId'?: (string);
  'workspaceRoot'?: (string);
  'sessionId'?: (string);
  'viewId'?: (string);
  'knownLayoutHash'?: (string);
  'knownDataRev'?: (number | string | Long);
  'slot'?: (string);
  'cursor'?: (string);
  'pageSize'?: (number);
}

export interface GetPluginViewRequest__Output {
  'pluginId': (string);
  'workspaceRoot': (string);
  'sessionId': (string);
  'viewId': (string);
  'knownLayoutHash': (string);
  'knownDataRev': (string);
  'slot': (string);
  'cursor': (string);
  'pageSize': (number);
}
