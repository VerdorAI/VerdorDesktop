// Original file: proto/verdor/core/v1/plugin.proto

import type { BrowserRuntimeInfo as _verdor_core_v1_BrowserRuntimeInfo, BrowserRuntimeInfo__Output as _verdor_core_v1_BrowserRuntimeInfo__Output } from '../../../verdor/core/v1/BrowserRuntimeInfo';
import type { Long } from '@grpc/proto-loader';

export interface InstallManagedBrowserRuntimeResponse {
  'stage'?: (string);
  'percent'?: (number);
  'downloadedBytes'?: (number | string | Long);
  'totalBytes'?: (number | string | Long);
  'message'?: (string);
  'done'?: (boolean);
  'runtime'?: (_verdor_core_v1_BrowserRuntimeInfo | null);
}

export interface InstallManagedBrowserRuntimeResponse__Output {
  'stage': (string);
  'percent': (number);
  'downloadedBytes': (string);
  'totalBytes': (string);
  'message': (string);
  'done': (boolean);
  'runtime': (_verdor_core_v1_BrowserRuntimeInfo__Output | null);
}
