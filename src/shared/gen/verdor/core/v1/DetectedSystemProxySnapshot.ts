// Original file: proto/verdor/core/v1/config.proto

import type { ProxyEndpoint as _verdor_core_v1_ProxyEndpoint, ProxyEndpoint__Output as _verdor_core_v1_ProxyEndpoint__Output } from '../../../verdor/core/v1/ProxyEndpoint';
import type { Long } from '@grpc/proto-loader';

export interface DetectedSystemProxySnapshot {
  'source'?: (string);
  'active'?: (boolean);
  'http'?: (_verdor_core_v1_ProxyEndpoint | null);
  'https'?: (_verdor_core_v1_ProxyEndpoint | null);
  'socks5'?: (_verdor_core_v1_ProxyEndpoint | null);
  'bypassEntries'?: (string)[];
  'pacDetected'?: (boolean);
  'pacUrlRedacted'?: (string);
  'detectedAtUnixMs'?: (number | string | Long);
}

export interface DetectedSystemProxySnapshot__Output {
  'source': (string);
  'active': (boolean);
  'http': (_verdor_core_v1_ProxyEndpoint__Output | null);
  'https': (_verdor_core_v1_ProxyEndpoint__Output | null);
  'socks5': (_verdor_core_v1_ProxyEndpoint__Output | null);
  'bypassEntries': (string)[];
  'pacDetected': (boolean);
  'pacUrlRedacted': (string);
  'detectedAtUnixMs': (string);
}
