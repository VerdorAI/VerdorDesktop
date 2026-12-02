// Original file: proto/zephyr/core/v1/plugin.proto

import type { Long } from '@grpc/proto-loader';

export interface RenderPluginTuiRequest {
  'pluginId'?: (string);
  'workspaceRoot'?: (string);
  'viewId'?: (string);
  'cols'?: (number);
  'rows'?: (number);
  'keyEvent'?: (string);
  'stateJson'?: (string);
  'lastFrameRev'?: (number | string | Long);
}

export interface RenderPluginTuiRequest__Output {
  'pluginId': (string);
  'workspaceRoot': (string);
  'viewId': (string);
  'cols': (number);
  'rows': (number);
  'keyEvent': (string);
  'stateJson': (string);
  'lastFrameRev': (string);
}
