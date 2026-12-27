// Original file: proto/verdor/core/v1/config.proto

import type { ProxyEndpoint as _verdor_core_v1_ProxyEndpoint, ProxyEndpoint__Output as _verdor_core_v1_ProxyEndpoint__Output } from '../../../verdor/core/v1/ProxyEndpoint';
import type { ProxyBypassList as _verdor_core_v1_ProxyBypassList, ProxyBypassList__Output as _verdor_core_v1_ProxyBypassList__Output } from '../../../verdor/core/v1/ProxyBypassList';

export interface NetworkProxySettingsPatch {
  'mode'?: (string);
  'usePerProtocol'?: (boolean);
  'unified'?: (_verdor_core_v1_ProxyEndpoint | null);
  'http'?: (_verdor_core_v1_ProxyEndpoint | null);
  'https'?: (_verdor_core_v1_ProxyEndpoint | null);
  'socks5'?: (_verdor_core_v1_ProxyEndpoint | null);
  'username'?: (string);
  'password'?: (string);
  'clearAuth'?: (boolean);
  'bypassPrivateRanges'?: (boolean);
  'bypassList'?: (_verdor_core_v1_ProxyBypassList | null);
  'applyToHarnesses'?: (boolean);
  'applyToTerminal'?: (boolean);
  '_mode'?: "mode";
  '_usePerProtocol'?: "usePerProtocol";
  '_username'?: "username";
  '_password'?: "password";
  '_clearAuth'?: "clearAuth";
  '_bypassPrivateRanges'?: "bypassPrivateRanges";
  '_applyToHarnesses'?: "applyToHarnesses";
  '_applyToTerminal'?: "applyToTerminal";
}

export interface NetworkProxySettingsPatch__Output {
  'mode'?: (string);
  'usePerProtocol'?: (boolean);
  'unified': (_verdor_core_v1_ProxyEndpoint__Output | null);
  'http': (_verdor_core_v1_ProxyEndpoint__Output | null);
  'https': (_verdor_core_v1_ProxyEndpoint__Output | null);
  'socks5': (_verdor_core_v1_ProxyEndpoint__Output | null);
  'username'?: (string);
  'password'?: (string);
  'clearAuth'?: (boolean);
  'bypassPrivateRanges'?: (boolean);
  'bypassList': (_verdor_core_v1_ProxyBypassList__Output | null);
  'applyToHarnesses'?: (boolean);
  'applyToTerminal'?: (boolean);
  '_mode'?: "mode";
  '_usePerProtocol'?: "usePerProtocol";
  '_username'?: "username";
  '_password'?: "password";
  '_clearAuth'?: "clearAuth";
  '_bypassPrivateRanges'?: "bypassPrivateRanges";
  '_applyToHarnesses'?: "applyToHarnesses";
  '_applyToTerminal'?: "applyToTerminal";
}
