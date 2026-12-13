// Original file: proto/verdor/core/v1/session.proto


export interface ContinuationExclusionSummary {
  'hiddenThinkingCount'?: (number);
  'rolledBackMessageCount'?: (number);
  'omittedAttachmentCount'?: (number);
  'redactedSecretCount'?: (number);
  'strippedSystemCount'?: (number);
}

export interface ContinuationExclusionSummary__Output {
  'hiddenThinkingCount': (number);
  'rolledBackMessageCount': (number);
  'omittedAttachmentCount': (number);
  'redactedSecretCount': (number);
  'strippedSystemCount': (number);
}
