// Original file: proto/verdor/core/v1/common.proto

import type { Long } from '@grpc/proto-loader';

export interface MarketplaceLiveMetrics {
  'activePlugins'?: (number);
  'activeMcps'?: (number);
  'activeSkills'?: (number);
  'activeMarkets'?: (number);
  'pendingApprovals'?: (number);
  'suppressedDuplicates'?: (number);
  'lastScannedUnixMs'?: (number | string | Long);
}

export interface MarketplaceLiveMetrics__Output {
  'activePlugins': (number);
  'activeMcps': (number);
  'activeSkills': (number);
  'activeMarkets': (number);
  'pendingApprovals': (number);
  'suppressedDuplicates': (number);
  'lastScannedUnixMs': (string);
}
