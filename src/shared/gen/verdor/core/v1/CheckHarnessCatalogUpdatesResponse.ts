// Original file: proto/verdor/core/v1/node.proto

import type { HarnessCatalogVersionEntry as _verdor_core_v1_HarnessCatalogVersionEntry, HarnessCatalogVersionEntry__Output as _verdor_core_v1_HarnessCatalogVersionEntry__Output } from '../../../verdor/core/v1/HarnessCatalogVersionEntry';
import type { Long } from '@grpc/proto-loader';

export interface CheckHarnessCatalogUpdatesResponse {
  'updatedUnixMs'?: (number | string | Long);
  'entries'?: (_verdor_core_v1_HarnessCatalogVersionEntry)[];
}

export interface CheckHarnessCatalogUpdatesResponse__Output {
  'updatedUnixMs': (string);
  'entries': (_verdor_core_v1_HarnessCatalogVersionEntry__Output)[];
}
