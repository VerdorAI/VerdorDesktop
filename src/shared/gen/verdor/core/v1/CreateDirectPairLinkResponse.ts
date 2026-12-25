// Original file: proto/verdor/core/v1/node.proto

import type { DirectEndpointInfo as _verdor_core_v1_DirectEndpointInfo, DirectEndpointInfo__Output as _verdor_core_v1_DirectEndpointInfo__Output } from '../../../verdor/core/v1/DirectEndpointInfo';
import type { Long } from '@grpc/proto-loader';

export interface CreateDirectPairLinkResponse {
  'pairUri'?: (string);
  'expiresUnixMs'?: (number | string | Long);
  'certSha256'?: (string);
  'directEndpoints'?: (_verdor_core_v1_DirectEndpointInfo)[];
}

export interface CreateDirectPairLinkResponse__Output {
  'pairUri': (string);
  'expiresUnixMs': (string);
  'certSha256': (string);
  'directEndpoints': (_verdor_core_v1_DirectEndpointInfo__Output)[];
}
