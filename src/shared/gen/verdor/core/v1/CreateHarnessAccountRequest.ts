// Original file: proto/verdor/core/v1/config.proto

import type { HarnessAccountKind as _verdor_core_v1_HarnessAccountKind, HarnessAccountKind__Output as _verdor_core_v1_HarnessAccountKind__Output } from '../../../verdor/core/v1/HarnessAccountKind';

export interface CreateHarnessAccountRequest {
  'providerId'?: (string);
  'label'?: (string);
  'kind'?: (_verdor_core_v1_HarnessAccountKind);
  'authMode'?: (string);
  'env'?: ({[key: string]: string});
  'copyModelsTemplate'?: (boolean);
  'setAsDefault'?: (boolean);
}

export interface CreateHarnessAccountRequest__Output {
  'providerId': (string);
  'label': (string);
  'kind': (_verdor_core_v1_HarnessAccountKind__Output);
  'authMode': (string);
  'env': ({[key: string]: string});
  'copyModelsTemplate': (boolean);
  'setAsDefault': (boolean);
}
