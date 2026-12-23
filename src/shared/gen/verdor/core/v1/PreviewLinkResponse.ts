// Original file: proto/verdor/core/v1/plugin.proto

import type { PreviewLinkSource as _verdor_core_v1_PreviewLinkSource, PreviewLinkSource__Output as _verdor_core_v1_PreviewLinkSource__Output } from '../../../verdor/core/v1/PreviewLinkSource';
import type { LinkCard as _verdor_core_v1_LinkCard, LinkCard__Output as _verdor_core_v1_LinkCard__Output } from '../../../verdor/core/v1/LinkCard';

export interface PreviewLinkResponse {
  'ok'?: (boolean);
  'source'?: (_verdor_core_v1_PreviewLinkSource);
  'pluginId'?: (string);
  'card'?: (_verdor_core_v1_LinkCard | null);
  'failureReason'?: (string);
  'errorReason'?: (string);
  'errorMetadata'?: ({[key: string]: string});
}

export interface PreviewLinkResponse__Output {
  'ok': (boolean);
  'source': (_verdor_core_v1_PreviewLinkSource__Output);
  'pluginId': (string);
  'card': (_verdor_core_v1_LinkCard__Output | null);
  'failureReason': (string);
  'errorReason': (string);
  'errorMetadata': ({[key: string]: string});
}
