// Original file: proto/verdor/core/v1/session.proto

import type { StoredMessage as _verdor_core_v1_StoredMessage, StoredMessage__Output as _verdor_core_v1_StoredMessage__Output } from '../../../verdor/core/v1/StoredMessage';
import type { ContinuationMarker as _verdor_core_v1_ContinuationMarker, ContinuationMarker__Output as _verdor_core_v1_ContinuationMarker__Output } from '../../../verdor/core/v1/ContinuationMarker';
import type { Long } from '@grpc/proto-loader';

export interface ListSessionMessagesResponse {
  'messages'?: (_verdor_core_v1_StoredMessage)[];
  'hasMore'?: (boolean);
  'oldestSeq'?: (number | string | Long);
  'continuationMarkers'?: (_verdor_core_v1_ContinuationMarker)[];
}

export interface ListSessionMessagesResponse__Output {
  'messages': (_verdor_core_v1_StoredMessage__Output)[];
  'hasMore': (boolean);
  'oldestSeq': (string);
  'continuationMarkers': (_verdor_core_v1_ContinuationMarker__Output)[];
}
