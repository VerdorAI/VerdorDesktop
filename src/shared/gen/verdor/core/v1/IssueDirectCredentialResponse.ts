// Original file: proto/verdor/core/v1/node.proto

import type { DirectEndpointInfo as _verdor_core_v1_DirectEndpointInfo, DirectEndpointInfo__Output as _verdor_core_v1_DirectEndpointInfo__Output } from '../../../verdor/core/v1/DirectEndpointInfo';
import type { Long } from '@grpc/proto-loader';

export interface IssueDirectCredentialResponse {
  'credentialId'?: (string);
  'bearerToken'?: (string);
  'tokenPrefix'?: (string);
  'certSha256'?: (string);
  'certSpkiDer'?: (Buffer | Uint8Array | string);
  'directEndpoints'?: (_verdor_core_v1_DirectEndpointInfo)[];
  'expiresUnixMs'?: (number | string | Long);
}

export interface IssueDirectCredentialResponse__Output {
  'credentialId': (string);
  'bearerToken': (string);
  'tokenPrefix': (string);
  'certSha256': (string);
  'certSpkiDer': (Buffer);
  'directEndpoints': (_verdor_core_v1_DirectEndpointInfo__Output)[];
  'expiresUnixMs': (string);
}
