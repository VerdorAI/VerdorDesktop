// Original file: proto/verdor/core/v1/node.proto


export interface HandshakeResponse {
  'protocolVersion'?: (number);
  'daemonId'?: (string);
  'daemonEpoch'?: (string);
  'hostname'?: (string);
  'capabilities'?: (string)[];
  'ephemeral'?: (boolean);
  'daemonVersion'?: (string);
}

export interface HandshakeResponse__Output {
  'protocolVersion': (number);
  'daemonId': (string);
  'daemonEpoch': (string);
  'hostname': (string);
  'capabilities': (string)[];
  'ephemeral': (boolean);
  'daemonVersion': (string);
}
