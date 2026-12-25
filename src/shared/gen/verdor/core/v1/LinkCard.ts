// Original file: proto/verdor/core/v1/plugin.proto

import type { LinkCardTemplate as _verdor_core_v1_LinkCardTemplate, LinkCardTemplate__Output as _verdor_core_v1_LinkCardTemplate__Output } from '../../../verdor/core/v1/LinkCardTemplate';
import type { LinkCardBadge as _verdor_core_v1_LinkCardBadge, LinkCardBadge__Output as _verdor_core_v1_LinkCardBadge__Output } from '../../../verdor/core/v1/LinkCardBadge';
import type { LinkCardField as _verdor_core_v1_LinkCardField, LinkCardField__Output as _verdor_core_v1_LinkCardField__Output } from '../../../verdor/core/v1/LinkCardField';
import type { LinkCardAuthor as _verdor_core_v1_LinkCardAuthor, LinkCardAuthor__Output as _verdor_core_v1_LinkCardAuthor__Output } from '../../../verdor/core/v1/LinkCardAuthor';
import type { LinkCardDiffStats as _verdor_core_v1_LinkCardDiffStats, LinkCardDiffStats__Output as _verdor_core_v1_LinkCardDiffStats__Output } from '../../../verdor/core/v1/LinkCardDiffStats';
import type { LinkCardCanvasSlot as _verdor_core_v1_LinkCardCanvasSlot, LinkCardCanvasSlot__Output as _verdor_core_v1_LinkCardCanvasSlot__Output } from '../../../verdor/core/v1/LinkCardCanvasSlot';

export interface LinkCard {
  'template'?: (_verdor_core_v1_LinkCardTemplate);
  'label'?: (string);
  'end'?: (string);
  'title'?: (string);
  'subtitle'?: (string);
  'body'?: (string);
  'badges'?: (_verdor_core_v1_LinkCardBadge)[];
  'fields'?: (_verdor_core_v1_LinkCardField)[];
  'mediaDataUrl'?: (string);
  'mediaWidth'?: (number);
  'mediaHeight'?: (number);
  'footerText'?: (string);
  'footerIconDataUrl'?: (string);
  'canonicalUrl'?: (string);
  'author'?: (_verdor_core_v1_LinkCardAuthor | null);
  'diffStats'?: (_verdor_core_v1_LinkCardDiffStats | null);
  'canvasSlot'?: (_verdor_core_v1_LinkCardCanvasSlot | null);
  'openViewId'?: (string);
  'openSheet'?: (boolean);
}

export interface LinkCard__Output {
  'template': (_verdor_core_v1_LinkCardTemplate__Output);
  'label': (string);
  'end': (string);
  'title': (string);
  'subtitle': (string);
  'body': (string);
  'badges': (_verdor_core_v1_LinkCardBadge__Output)[];
  'fields': (_verdor_core_v1_LinkCardField__Output)[];
  'mediaDataUrl': (string);
  'mediaWidth': (number);
  'mediaHeight': (number);
  'footerText': (string);
  'footerIconDataUrl': (string);
  'canonicalUrl': (string);
  'author': (_verdor_core_v1_LinkCardAuthor__Output | null);
  'diffStats': (_verdor_core_v1_LinkCardDiffStats__Output | null);
  'canvasSlot': (_verdor_core_v1_LinkCardCanvasSlot__Output | null);
  'openViewId': (string);
  'openSheet': (boolean);
}
