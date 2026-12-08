// Original file: proto/verdor/core/v1/config.proto


export interface SetHubRelayConfigRequest {
  'hubEndpoint'?: (string);
  'relayToken'?: (string);
  'clear'?: (boolean);
  'replaceHubEndpoint'?: (string);
}

export interface SetHubRelayConfigRequest__Output {
  'hubEndpoint': (string);
  'relayToken': (string);
  'clear': (boolean);
  'replaceHubEndpoint': (string);
}
