// Original file: proto/zephyr/core/v1/plugin.proto

import type { LinkCardTone as _zephyr_core_v1_LinkCardTone, LinkCardTone__Output as _zephyr_core_v1_LinkCardTone__Output } from '../../../zephyr/core/v1/LinkCardTone';

export interface LinkCardBadge {
  'text'?: (string);
  'tone'?: (_zephyr_core_v1_LinkCardTone);
  'icon'?: (string);
}

export interface LinkCardBadge__Output {
  'text': (string);
  'tone': (_zephyr_core_v1_LinkCardTone__Output);
  'icon': (string);
}
