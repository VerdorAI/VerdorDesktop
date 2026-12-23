// Original file: proto/verdor/core/v1/common.proto

import type { SessionConfigChoice as _verdor_core_v1_SessionConfigChoice, SessionConfigChoice__Output as _verdor_core_v1_SessionConfigChoice__Output } from '../../../verdor/core/v1/SessionConfigChoice';

export interface SessionConfigChoice {
  'value'?: (string);
  'label'?: (string);
  'description'?: (string);
  'group'?: (string);
  'effortChoices'?: (_verdor_core_v1_SessionConfigChoice)[];
  'defaultEffort'?: (string);
  'effortProbed'?: (boolean);
}

export interface SessionConfigChoice__Output {
  'value': (string);
  'label': (string);
  'description': (string);
  'group': (string);
  'effortChoices': (_verdor_core_v1_SessionConfigChoice__Output)[];
  'defaultEffort': (string);
  'effortProbed': (boolean);
}
