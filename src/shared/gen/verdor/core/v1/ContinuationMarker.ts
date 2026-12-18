// Original file: proto/verdor/core/v1/session.proto

import type { ContinuationReason as _verdor_core_v1_ContinuationReason, ContinuationReason__Output as _verdor_core_v1_ContinuationReason__Output } from '../../../verdor/core/v1/ContinuationReason';
import type { ContinuationMode as _verdor_core_v1_ContinuationMode, ContinuationMode__Output as _verdor_core_v1_ContinuationMode__Output } from '../../../verdor/core/v1/ContinuationMode';
import type { HarnessKind as _verdor_core_v1_HarnessKind, HarnessKind__Output as _verdor_core_v1_HarnessKind__Output } from '../../../verdor/core/v1/HarnessKind';
import type { Long } from '@grpc/proto-loader';

export interface ContinuationMarker {
  'operationId'?: (string);
  'firstTurnId'?: (string);
  'markerSeq'?: (number | string | Long);
  'sourceSegmentId'?: (number | string | Long);
  'targetSegmentId'?: (number | string | Long);
  'reason'?: (_verdor_core_v1_ContinuationReason);
  'mode'?: (_verdor_core_v1_ContinuationMode);
  'sourceProviderId'?: (string);
  'sourceHarnessKind'?: (_verdor_core_v1_HarnessKind);
  'sourceModelProvider'?: (string);
  'sourceModelId'?: (string);
  'targetProviderId'?: (string);
  'targetHarnessKind'?: (_verdor_core_v1_HarnessKind);
  'targetModelProvider'?: (string);
  'targetModelId'?: (string);
  'targetRecipientLabel'?: (string);
  'includedTurnCount'?: (number);
  'throughTurnId'?: (string);
  'firstSourceMessageId'?: (string);
  'lastSourceMessageId'?: (string);
  'includedAttachmentNames'?: (string)[];
  'omittedAttachmentNames'?: (string)[];
  'confirmedSummaryText'?: (string);
  'createdUnixMs'?: (number | string | Long);
  'sourceAccountId'?: (string);
  'sourceAccountLabel'?: (string);
  'targetAccountId'?: (string);
  'targetAccountLabel'?: (string);
}

export interface ContinuationMarker__Output {
  'operationId': (string);
  'firstTurnId': (string);
  'markerSeq': (string);
  'sourceSegmentId': (string);
  'targetSegmentId': (string);
  'reason': (_verdor_core_v1_ContinuationReason__Output);
  'mode': (_verdor_core_v1_ContinuationMode__Output);
  'sourceProviderId': (string);
  'sourceHarnessKind': (_verdor_core_v1_HarnessKind__Output);
  'sourceModelProvider': (string);
  'sourceModelId': (string);
  'targetProviderId': (string);
  'targetHarnessKind': (_verdor_core_v1_HarnessKind__Output);
  'targetModelProvider': (string);
  'targetModelId': (string);
  'targetRecipientLabel': (string);
  'includedTurnCount': (number);
  'throughTurnId': (string);
  'firstSourceMessageId': (string);
  'lastSourceMessageId': (string);
  'includedAttachmentNames': (string)[];
  'omittedAttachmentNames': (string)[];
  'confirmedSummaryText': (string);
  'createdUnixMs': (string);
  'sourceAccountId': (string);
  'sourceAccountLabel': (string);
  'targetAccountId': (string);
  'targetAccountLabel': (string);
}
