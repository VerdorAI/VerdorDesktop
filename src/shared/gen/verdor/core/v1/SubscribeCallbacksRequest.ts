// Original file: proto/verdor/core/v1/callback.proto

import type { CallbackTopic as _verdor_core_v1_CallbackTopic, CallbackTopic__Output as _verdor_core_v1_CallbackTopic__Output } from '../../../verdor/core/v1/CallbackTopic';

export interface SubscribeCallbacksRequest {
  'sessionId'?: (string);
  'topics'?: (_verdor_core_v1_CallbackTopic)[];
  'clientId'?: (string);
  'workspaceRoots'?: (string)[];
  'pluginIds'?: (string)[];
}

export interface SubscribeCallbacksRequest__Output {
  'sessionId': (string);
  'topics': (_verdor_core_v1_CallbackTopic__Output)[];
  'clientId': (string);
  'workspaceRoots': (string)[];
  'pluginIds': (string)[];
}
