// Original file: proto/verdor/core/v1/config.proto

import type { ResolvedModelMetadata as _verdor_core_v1_ResolvedModelMetadata, ResolvedModelMetadata__Output as _verdor_core_v1_ResolvedModelMetadata__Output } from '../../../verdor/core/v1/ResolvedModelMetadata';
import type { Long } from '@grpc/proto-loader';

export interface ResolveModelMetadataResponse {
  'results'?: (_verdor_core_v1_ResolvedModelMetadata)[];
  'catalogUpdatedUnixMs'?: (number | string | Long);
  'catalogModelCount'?: (number);
  'catalogSource'?: (string);
}

export interface ResolveModelMetadataResponse__Output {
  'results': (_verdor_core_v1_ResolvedModelMetadata__Output)[];
  'catalogUpdatedUnixMs': (string);
  'catalogModelCount': (number);
  'catalogSource': (string);
}
