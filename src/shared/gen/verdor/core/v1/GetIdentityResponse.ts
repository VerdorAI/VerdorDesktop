// Original file: proto/verdor/core/v1/config.proto


export interface GetIdentityResponse {
  'daemonId'?: (string);
  'hostHash'?: (string);
  'hostname'?: (string);
  'staticPublicKeyHex'?: (string);
  'staticPublicKeyFingerprint'?: (string);
  'directCertSha256'?: (string);
}

export interface GetIdentityResponse__Output {
  'daemonId': (string);
  'hostHash': (string);
  'hostname': (string);
  'staticPublicKeyHex': (string);
  'staticPublicKeyFingerprint': (string);
  'directCertSha256': (string);
}
