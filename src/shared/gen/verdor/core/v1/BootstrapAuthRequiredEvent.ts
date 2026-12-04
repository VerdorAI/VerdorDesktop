// Original file: proto/verdor/core/v1/session.proto


export interface BootstrapAuthRequiredEvent {
  'providerId'?: (string);
  'providerName'?: (string);
  'reason'?: (string);
  'authUrl'?: (string);
  'failedPhase'?: (string);
}

export interface BootstrapAuthRequiredEvent__Output {
  'providerId': (string);
  'providerName': (string);
  'reason': (string);
  'authUrl': (string);
  'failedPhase': (string);
}
