// Original file: proto/verdor/core/v1/plugin.proto

import type { LinkCardTone as _verdor_core_v1_LinkCardTone, LinkCardTone__Output as _verdor_core_v1_LinkCardTone__Output } from '../../../verdor/core/v1/LinkCardTone';

export interface LinkCardBadge {
  'text'?: (string);
  'tone'?: (_verdor_core_v1_LinkCardTone);
  'icon'?: (string);
}

export interface LinkCardBadge__Output {
  'text': (string);
  'tone': (_verdor_core_v1_LinkCardTone__Output);
  'icon': (string);
}
