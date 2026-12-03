// Original file: proto/verdor/core/v1/common.proto

import type { SessionConfigChoice as _verdor_core_v1_SessionConfigChoice, SessionConfigChoice__Output as _verdor_core_v1_SessionConfigChoice__Output } from '../../../verdor/core/v1/SessionConfigChoice';

export interface SessionConfigOption {
  'id'?: (string);
  'name'?: (string);
  'description'?: (string);
  'category'?: (string);
  'kind'?: (string);
  'currentValue'?: (string);
  'choices'?: (_verdor_core_v1_SessionConfigChoice)[];
  'currentBool'?: (boolean);
}

export interface SessionConfigOption__Output {
  'id': (string);
  'name': (string);
  'description': (string);
  'category': (string);
  'kind': (string);
  'currentValue': (string);
  'choices': (_verdor_core_v1_SessionConfigChoice__Output)[];
  'currentBool': (boolean);
}
