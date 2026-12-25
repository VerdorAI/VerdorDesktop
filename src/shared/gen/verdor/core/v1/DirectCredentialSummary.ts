// Original file: proto/verdor/core/v1/node.proto

import type { Long } from '@grpc/proto-loader';

export interface DirectCredentialSummary {
  'credentialId'?: (string);
  'clientId'?: (string);
  'deviceName'?: (string);
  'clientKind'?: (string);
  'tokenPrefix'?: (string);
  'createdUnixMs'?: (number | string | Long);
  'lastUsedUnixMs'?: (number | string | Long);
  'expiresUnixMs'?: (number | string | Long);
}

export interface DirectCredentialSummary__Output {
  'credentialId': (string);
  'clientId': (string);
  'deviceName': (string);
  'clientKind': (string);
  'tokenPrefix': (string);
  'createdUnixMs': (string);
  'lastUsedUnixMs': (string);
  'expiresUnixMs': (string);
}
