// Original file: proto/zephyr/core/v1/node.proto


export interface HandshakeRequest {
  'clientKind'?: (string);
  'clientId'?: (string);
  'clientVersion'?: (string);
  'protocolVersion'?: (number);
}

export interface HandshakeRequest__Output {
  'clientKind': (string);
  'clientId': (string);
  'clientVersion': (string);
  'protocolVersion': (number);
}
