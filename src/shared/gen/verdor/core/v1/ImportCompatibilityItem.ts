// Original file: proto/verdor/core/v1/plugin.proto

import type { ImportCompatibilityStatus as _verdor_core_v1_ImportCompatibilityStatus, ImportCompatibilityStatus__Output as _verdor_core_v1_ImportCompatibilityStatus__Output } from '../../../verdor/core/v1/ImportCompatibilityStatus';

export interface ImportCompatibilityItem {
  'assetKind'?: (string);
  'name'?: (string);
  'target'?: (string);
  'status'?: (_verdor_core_v1_ImportCompatibilityStatus);
  'note'?: (string);
}

export interface ImportCompatibilityItem__Output {
  'assetKind': (string);
  'name': (string);
  'target': (string);
  'status': (_verdor_core_v1_ImportCompatibilityStatus__Output);
  'note': (string);
}
