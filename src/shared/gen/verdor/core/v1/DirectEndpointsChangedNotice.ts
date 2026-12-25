// Original file: proto/verdor/core/v1/notice.proto

import type { DirectEndpointInfo as _verdor_core_v1_DirectEndpointInfo, DirectEndpointInfo__Output as _verdor_core_v1_DirectEndpointInfo__Output } from '../../../verdor/core/v1/DirectEndpointInfo';
import type { Long } from '@grpc/proto-loader';

export interface DirectEndpointsChangedNotice {
  'directEndpoints'?: (_verdor_core_v1_DirectEndpointInfo)[];
  'certSha256'?: (string);
  'updatedUnixMs'?: (number | string | Long);
}

export interface DirectEndpointsChangedNotice__Output {
  'directEndpoints': (_verdor_core_v1_DirectEndpointInfo__Output)[];
  'certSha256': (string);
  'updatedUnixMs': (string);
}
