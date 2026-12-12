// Original file: proto/verdor/core/v1/plugin.proto

import type { MarketArtifactSpec as _verdor_core_v1_MarketArtifactSpec, MarketArtifactSpec__Output as _verdor_core_v1_MarketArtifactSpec__Output } from '../../../verdor/core/v1/MarketArtifactSpec';

export interface MarketVersionSpec {
  'version'?: (string);
  'publishedAt'?: (string);
  'releaseNotes'?: (string);
  'status'?: (string);
  'minDaemonVersion'?: (string);
  'minPluginProtocol'?: (number);
  'artifacts'?: (_verdor_core_v1_MarketArtifactSpec)[];
}

export interface MarketVersionSpec__Output {
  'version': (string);
  'publishedAt': (string);
  'releaseNotes': (string);
  'status': (string);
  'minDaemonVersion': (string);
  'minPluginProtocol': (number);
  'artifacts': (_verdor_core_v1_MarketArtifactSpec__Output)[];
}
