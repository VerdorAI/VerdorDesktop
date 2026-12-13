// Original file: proto/verdor/core/v1/session.proto

import type { ContinuationReason as _verdor_core_v1_ContinuationReason, ContinuationReason__Output as _verdor_core_v1_ContinuationReason__Output } from '../../../verdor/core/v1/ContinuationReason';
import type { ContinuationRecipient as _verdor_core_v1_ContinuationRecipient, ContinuationRecipient__Output as _verdor_core_v1_ContinuationRecipient__Output } from '../../../verdor/core/v1/ContinuationRecipient';
import type { ContinuationBudget as _verdor_core_v1_ContinuationBudget, ContinuationBudget__Output as _verdor_core_v1_ContinuationBudget__Output } from '../../../verdor/core/v1/ContinuationBudget';
import type { ContinuationExclusionSummary as _verdor_core_v1_ContinuationExclusionSummary, ContinuationExclusionSummary__Output as _verdor_core_v1_ContinuationExclusionSummary__Output } from '../../../verdor/core/v1/ContinuationExclusionSummary';
import type { ContinuationAttachmentCandidate as _verdor_core_v1_ContinuationAttachmentCandidate, ContinuationAttachmentCandidate__Output as _verdor_core_v1_ContinuationAttachmentCandidate__Output } from '../../../verdor/core/v1/ContinuationAttachmentCandidate';
import type { Long } from '@grpc/proto-loader';

export interface PrepareContinuationResponse {
  'previewId'?: (string);
  'expiresUnixMs'?: (number | string | Long);
  'reason'?: (_verdor_core_v1_ContinuationReason);
  'sourceSegmentId'?: (number | string | Long);
  'historyVersion'?: (string);
  'purifiedContentSha256'?: (string);
  'includedTurnCount'?: (number);
  'cutoffTurnId'?: (string);
  'cutoffSeq'?: (number | string | Long);
  'targetRecipient'?: (_verdor_core_v1_ContinuationRecipient | null);
  'targetBudget'?: (_verdor_core_v1_ContinuationBudget | null);
  'fullTranscriptAvailable'?: (boolean);
  'fullTranscriptBlockedReason'?: (string);
  'summaryAvailable'?: (boolean);
  'summaryBlockedReason'?: (string);
  'summaryRecipient'?: (_verdor_core_v1_ContinuationRecipient | null);
  'summarySameAsTarget'?: (boolean);
  'exclusions'?: (_verdor_core_v1_ContinuationExclusionSummary | null);
  'historyAttachments'?: (_verdor_core_v1_ContinuationAttachmentCandidate)[];
  'emptyDraftSuggestion'?: (string);
}

export interface PrepareContinuationResponse__Output {
  'previewId': (string);
  'expiresUnixMs': (string);
  'reason': (_verdor_core_v1_ContinuationReason__Output);
  'sourceSegmentId': (string);
  'historyVersion': (string);
  'purifiedContentSha256': (string);
  'includedTurnCount': (number);
  'cutoffTurnId': (string);
  'cutoffSeq': (string);
  'targetRecipient': (_verdor_core_v1_ContinuationRecipient__Output | null);
  'targetBudget': (_verdor_core_v1_ContinuationBudget__Output | null);
  'fullTranscriptAvailable': (boolean);
  'fullTranscriptBlockedReason': (string);
  'summaryAvailable': (boolean);
  'summaryBlockedReason': (string);
  'summaryRecipient': (_verdor_core_v1_ContinuationRecipient__Output | null);
  'summarySameAsTarget': (boolean);
  'exclusions': (_verdor_core_v1_ContinuationExclusionSummary__Output | null);
  'historyAttachments': (_verdor_core_v1_ContinuationAttachmentCandidate__Output)[];
  'emptyDraftSuggestion': (string);
}
