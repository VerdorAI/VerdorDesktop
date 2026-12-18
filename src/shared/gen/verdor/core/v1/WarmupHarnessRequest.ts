// Original file: proto/verdor/core/v1/node.proto

import type { HarnessKind as _verdor_core_v1_HarnessKind, HarnessKind__Output as _verdor_core_v1_HarnessKind__Output } from '../../../verdor/core/v1/HarnessKind';

export interface WarmupHarnessRequest {
  'harnessKind'?: (_verdor_core_v1_HarnessKind);
  'forceRefresh'?: (boolean);
  'harnessOptions'?: ({[key: string]: string});
  'providerId'?: (string);
  'accountId'?: (string);
}

export interface WarmupHarnessRequest__Output {
  'harnessKind': (_verdor_core_v1_HarnessKind__Output);
  'forceRefresh': (boolean);
  'harnessOptions': ({[key: string]: string});
  'providerId': (string);
  'accountId': (string);
}
