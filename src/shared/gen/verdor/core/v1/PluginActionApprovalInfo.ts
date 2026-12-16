// Original file: proto/verdor/core/v1/plugin.proto

import type { PluginActionApprovalState as _verdor_core_v1_PluginActionApprovalState, PluginActionApprovalState__Output as _verdor_core_v1_PluginActionApprovalState__Output } from '../../../verdor/core/v1/PluginActionApprovalState';
import type { Long } from '@grpc/proto-loader';

export interface PluginActionApprovalInfo {
  'approvalId'?: (string);
  'pluginId'?: (string);
  'pluginDisplayName'?: (string);
  'actionKind'?: (string);
  'targetSummary'?: (string);
  'previewDiff'?: (string);
  'contentSha256'?: (string);
  'reason'?: (string);
  'projectId'?: (string);
  'sessionId'?: (string);
  'mountId'?: (string);
  'state'?: (_verdor_core_v1_PluginActionApprovalState);
  'createdUnixMs'?: (number | string | Long);
  'expiresUnixMs'?: (number | string | Long);
  'resolvedUnixMs'?: (number | string | Long);
}

export interface PluginActionApprovalInfo__Output {
  'approvalId': (string);
  'pluginId': (string);
  'pluginDisplayName': (string);
  'actionKind': (string);
  'targetSummary': (string);
  'previewDiff': (string);
  'contentSha256': (string);
  'reason': (string);
  'projectId': (string);
  'sessionId': (string);
  'mountId': (string);
  'state': (_verdor_core_v1_PluginActionApprovalState__Output);
  'createdUnixMs': (string);
  'expiresUnixMs': (string);
  'resolvedUnixMs': (string);
}
