// Original file: proto/verdor/core/v1/session.proto

import type { SessionSummary as _verdor_core_v1_SessionSummary, SessionSummary__Output as _verdor_core_v1_SessionSummary__Output } from '../../../verdor/core/v1/SessionSummary';

export interface ForkSessionResponse {
  'session'?: (_verdor_core_v1_SessionSummary | null);
  'forkedPromptText'?: (string);
}

export interface ForkSessionResponse__Output {
  'session': (_verdor_core_v1_SessionSummary__Output | null);
  'forkedPromptText': (string);
}
