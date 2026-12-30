// Original file: proto/verdor/core/v1/node.proto

import type { Long } from '@grpc/proto-loader';

export interface HarnessSessionBinding {
  'sessionId'?: (string);
  'title'?: (string);
  'projectLabel'?: (string);
  'modelId'?: (string);
  'turnState'?: (string);
  'isSubSession'?: (boolean);
  'parentSessionId'?: (string);
  'lastActiveUnixMs'?: (number | string | Long);
  'isEphemeralPlatformTask'?: (boolean);
}

export interface HarnessSessionBinding__Output {
  'sessionId': (string);
  'title': (string);
  'projectLabel': (string);
  'modelId': (string);
  'turnState': (string);
  'isSubSession': (boolean);
  'parentSessionId': (string);
  'lastActiveUnixMs': (string);
  'isEphemeralPlatformTask': (boolean);
}
