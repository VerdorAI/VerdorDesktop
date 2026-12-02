// Original file: proto/zephyr/core/v1/plugin.proto

import type { PreviewLinkSource as _zephyr_core_v1_PreviewLinkSource, PreviewLinkSource__Output as _zephyr_core_v1_PreviewLinkSource__Output } from '../../../zephyr/core/v1/PreviewLinkSource';
import type { LinkCard as _zephyr_core_v1_LinkCard, LinkCard__Output as _zephyr_core_v1_LinkCard__Output } from '../../../zephyr/core/v1/LinkCard';

export interface PreviewLinkResponse {
  'ok'?: (boolean);
  'source'?: (_zephyr_core_v1_PreviewLinkSource);
  'pluginId'?: (string);
  'card'?: (_zephyr_core_v1_LinkCard | null);
  'failureReason'?: (string);
}

export interface PreviewLinkResponse__Output {
  'ok': (boolean);
  'source': (_zephyr_core_v1_PreviewLinkSource__Output);
  'pluginId': (string);
  'card': (_zephyr_core_v1_LinkCard__Output | null);
  'failureReason': (string);
}
