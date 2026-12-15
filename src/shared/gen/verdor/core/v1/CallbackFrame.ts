// Original file: proto/verdor/core/v1/callback.proto

import type { CallbackTopic as _verdor_core_v1_CallbackTopic, CallbackTopic__Output as _verdor_core_v1_CallbackTopic__Output } from '../../../verdor/core/v1/CallbackTopic';
import type { CallbackHeartbeat as _verdor_core_v1_CallbackHeartbeat, CallbackHeartbeat__Output as _verdor_core_v1_CallbackHeartbeat__Output } from '../../../verdor/core/v1/CallbackHeartbeat';
import type { ToolEditProgressCallback as _verdor_core_v1_ToolEditProgressCallback, ToolEditProgressCallback__Output as _verdor_core_v1_ToolEditProgressCallback__Output } from '../../../verdor/core/v1/ToolEditProgressCallback';
import type { WorkspaceDiffChangedCallback as _verdor_core_v1_WorkspaceDiffChangedCallback, WorkspaceDiffChangedCallback__Output as _verdor_core_v1_WorkspaceDiffChangedCallback__Output } from '../../../verdor/core/v1/WorkspaceDiffChangedCallback';
import type { Long } from '@grpc/proto-loader';

export interface CallbackFrame {
  'callbackId'?: (number | string | Long);
  'timestampUnixMs'?: (number | string | Long);
  'sessionId'?: (string);
  'turnId'?: (string);
  'topic'?: (_verdor_core_v1_CallbackTopic);
  'heartbeat'?: (_verdor_core_v1_CallbackHeartbeat | null);
  'toolEditProgress'?: (_verdor_core_v1_ToolEditProgressCallback | null);
  'workspaceDiffChanged'?: (_verdor_core_v1_WorkspaceDiffChangedCallback | null);
  'payload'?: "heartbeat"|"toolEditProgress"|"workspaceDiffChanged";
}

export interface CallbackFrame__Output {
  'callbackId': (string);
  'timestampUnixMs': (string);
  'sessionId': (string);
  'turnId': (string);
  'topic': (_verdor_core_v1_CallbackTopic__Output);
  'heartbeat'?: (_verdor_core_v1_CallbackHeartbeat__Output | null);
  'toolEditProgress'?: (_verdor_core_v1_ToolEditProgressCallback__Output | null);
  'workspaceDiffChanged'?: (_verdor_core_v1_WorkspaceDiffChangedCallback__Output | null);
  'payload'?: "heartbeat"|"toolEditProgress"|"workspaceDiffChanged";
}
