// Original file: proto/verdor/core/v1/config.proto

import type { ProxyEndpoint as _verdor_core_v1_ProxyEndpoint, ProxyEndpoint__Output as _verdor_core_v1_ProxyEndpoint__Output } from '../../../verdor/core/v1/ProxyEndpoint';
import type { DetectedSystemProxySnapshot as _verdor_core_v1_DetectedSystemProxySnapshot, DetectedSystemProxySnapshot__Output as _verdor_core_v1_DetectedSystemProxySnapshot__Output } from '../../../verdor/core/v1/DetectedSystemProxySnapshot';
import type { Long } from '@grpc/proto-loader';

export interface NetworkProxySettingsSummary {
  'mode'?: (string);
  'usePerProtocol'?: (boolean);
  'unified'?: (_verdor_core_v1_ProxyEndpoint | null);
  'http'?: (_verdor_core_v1_ProxyEndpoint | null);
  'https'?: (_verdor_core_v1_ProxyEndpoint | null);
  'socks5'?: (_verdor_core_v1_ProxyEndpoint | null);
  'authConfigured'?: (boolean);
  'username'?: (string);
  'bypassPrivateRanges'?: (boolean);
  'bypassList'?: (string)[];
  'applyToHarnesses'?: (boolean);
  'applyToTerminal'?: (boolean);
  'localBridgeActive'?: (boolean);
  'generation'?: (number | string | Long);
  'detectedSystem'?: (_verdor_core_v1_DetectedSystemProxySnapshot | null);
  'updatedAtUnixMs'?: (number | string | Long);
}

export interface NetworkProxySettingsSummary__Output {
  'mode': (string);
  'usePerProtocol': (boolean);
  'unified': (_verdor_core_v1_ProxyEndpoint__Output | null);
  'http': (_verdor_core_v1_ProxyEndpoint__Output | null);
  'https': (_verdor_core_v1_ProxyEndpoint__Output | null);
  'socks5': (_verdor_core_v1_ProxyEndpoint__Output | null);
  'authConfigured': (boolean);
  'username': (string);
  'bypassPrivateRanges': (boolean);
  'bypassList': (string)[];
  'applyToHarnesses': (boolean);
  'applyToTerminal': (boolean);
  'localBridgeActive': (boolean);
  'generation': (string);
  'detectedSystem': (_verdor_core_v1_DetectedSystemProxySnapshot__Output | null);
  'updatedAtUnixMs': (string);
}
