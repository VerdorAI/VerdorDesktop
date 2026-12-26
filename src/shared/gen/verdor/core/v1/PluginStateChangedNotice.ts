// Original file: proto/verdor/core/v1/notice.proto

import type { PluginLifecycleState as _verdor_core_v1_PluginLifecycleState, PluginLifecycleState__Output as _verdor_core_v1_PluginLifecycleState__Output } from '../../../verdor/core/v1/PluginLifecycleState';
import type { Long } from '@grpc/proto-loader';

export interface PluginStateChangedNotice {
  'pluginId'?: (string);
  'workspaceRoot'?: (string);
  'state'?: (_verdor_core_v1_PluginLifecycleState);
  'trusted'?: (boolean);
  'enabled'?: (boolean);
  'reason'?: (string);
  'manifestHash'?: (string);
  'grantRevision'?: (number | string | Long);
  'severity'?: (string);
  'errorReason'?: (string);
  'errorMetadata'?: ({[key: string]: string});
}

export interface PluginStateChangedNotice__Output {
  'pluginId': (string);
  'workspaceRoot': (string);
  'state': (_verdor_core_v1_PluginLifecycleState__Output);
  'trusted': (boolean);
  'enabled': (boolean);
  'reason': (string);
  'manifestHash': (string);
  'grantRevision': (string);
  'severity': (string);
  'errorReason': (string);
  'errorMetadata': ({[key: string]: string});
}
