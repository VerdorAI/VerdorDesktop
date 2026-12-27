// Original file: proto/verdor/core/v1/config.proto

import type { NetworkProxySettingsPatch as _verdor_core_v1_NetworkProxySettingsPatch, NetworkProxySettingsPatch__Output as _verdor_core_v1_NetworkProxySettingsPatch__Output } from '../../../verdor/core/v1/NetworkProxySettingsPatch';

export interface TestNetworkProxyRequest {
  'targetUrl'?: (string);
  'draftOverride'?: (_verdor_core_v1_NetworkProxySettingsPatch | null);
  'timeoutMs'?: (number);
}

export interface TestNetworkProxyRequest__Output {
  'targetUrl': (string);
  'draftOverride': (_verdor_core_v1_NetworkProxySettingsPatch__Output | null);
  'timeoutMs': (number);
}
