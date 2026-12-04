// Original file: proto/verdor/core/v1/plugin.proto

import type { ExternalPluginCandidate as _verdor_core_v1_ExternalPluginCandidate, ExternalPluginCandidate__Output as _verdor_core_v1_ExternalPluginCandidate__Output } from '../../../verdor/core/v1/ExternalPluginCandidate';

export interface ScanLocalExternalPluginsResponse {
  'candidates'?: (_verdor_core_v1_ExternalPluginCandidate)[];
  'warnings'?: (string)[];
}

export interface ScanLocalExternalPluginsResponse__Output {
  'candidates': (_verdor_core_v1_ExternalPluginCandidate__Output)[];
  'warnings': (string)[];
}
