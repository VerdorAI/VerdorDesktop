// Original file: proto/zephyr/core/v1/plugin.proto

import type { LinkCardTemplate as _zephyr_core_v1_LinkCardTemplate, LinkCardTemplate__Output as _zephyr_core_v1_LinkCardTemplate__Output } from '../../../zephyr/core/v1/LinkCardTemplate';
import type { LinkCardBadge as _zephyr_core_v1_LinkCardBadge, LinkCardBadge__Output as _zephyr_core_v1_LinkCardBadge__Output } from '../../../zephyr/core/v1/LinkCardBadge';
import type { LinkCardField as _zephyr_core_v1_LinkCardField, LinkCardField__Output as _zephyr_core_v1_LinkCardField__Output } from '../../../zephyr/core/v1/LinkCardField';

export interface LinkCard {
  'template'?: (_zephyr_core_v1_LinkCardTemplate);
  'label'?: (string);
  'end'?: (string);
  'title'?: (string);
  'subtitle'?: (string);
  'body'?: (string);
  'badges'?: (_zephyr_core_v1_LinkCardBadge)[];
  'fields'?: (_zephyr_core_v1_LinkCardField)[];
  'mediaDataUrl'?: (string);
  'mediaWidth'?: (number);
  'mediaHeight'?: (number);
  'footerText'?: (string);
  'footerIconDataUrl'?: (string);
  'canonicalUrl'?: (string);
}

export interface LinkCard__Output {
  'template': (_zephyr_core_v1_LinkCardTemplate__Output);
  'label': (string);
  'end': (string);
  'title': (string);
  'subtitle': (string);
  'body': (string);
  'badges': (_zephyr_core_v1_LinkCardBadge__Output)[];
  'fields': (_zephyr_core_v1_LinkCardField__Output)[];
  'mediaDataUrl': (string);
  'mediaWidth': (number);
  'mediaHeight': (number);
  'footerText': (string);
  'footerIconDataUrl': (string);
  'canonicalUrl': (string);
}
