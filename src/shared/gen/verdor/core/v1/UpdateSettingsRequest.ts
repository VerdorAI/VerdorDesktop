// Original file: proto/verdor/core/v1/config.proto

import type { BambooCapabilitiesConfig as _verdor_core_v1_BambooCapabilitiesConfig, BambooCapabilitiesConfig__Output as _verdor_core_v1_BambooCapabilitiesConfig__Output } from '../../../verdor/core/v1/BambooCapabilitiesConfig';

export interface UpdateSettingsRequest {
  'defaultProvider'?: (string);
  'defaultModel'?: (string);
  'defaultThinkingLevel'?: (string);
  'directListenAddr'?: (string);
  'directEnabled'?: (boolean);
  'hubEndpoint'?: (string);
  'socketPath'?: (string);
  'bambooCapabilities'?: (_verdor_core_v1_BambooCapabilitiesConfig | null);
  'updateChannel'?: (string);
  'maxRollbackCheckpoints'?: (number);
  'allowBrowserInternalCookies'?: (boolean);
  'browserExecutablePath'?: (string);
  'browserPersistenceMode'?: (string);
  '_defaultProvider'?: "defaultProvider";
  '_defaultModel'?: "defaultModel";
  '_defaultThinkingLevel'?: "defaultThinkingLevel";
  '_directListenAddr'?: "directListenAddr";
  '_directEnabled'?: "directEnabled";
  '_hubEndpoint'?: "hubEndpoint";
  '_socketPath'?: "socketPath";
  '_updateChannel'?: "updateChannel";
  '_maxRollbackCheckpoints'?: "maxRollbackCheckpoints";
  '_allowBrowserInternalCookies'?: "allowBrowserInternalCookies";
  '_browserExecutablePath'?: "browserExecutablePath";
  '_browserPersistenceMode'?: "browserPersistenceMode";
}

export interface UpdateSettingsRequest__Output {
  'defaultProvider'?: (string);
  'defaultModel'?: (string);
  'defaultThinkingLevel'?: (string);
  'directListenAddr'?: (string);
  'directEnabled'?: (boolean);
  'hubEndpoint'?: (string);
  'socketPath'?: (string);
  'bambooCapabilities': (_verdor_core_v1_BambooCapabilitiesConfig__Output | null);
  'updateChannel'?: (string);
  'maxRollbackCheckpoints'?: (number);
  'allowBrowserInternalCookies'?: (boolean);
  'browserExecutablePath'?: (string);
  'browserPersistenceMode'?: (string);
  '_defaultProvider'?: "defaultProvider";
  '_defaultModel'?: "defaultModel";
  '_defaultThinkingLevel'?: "defaultThinkingLevel";
  '_directListenAddr'?: "directListenAddr";
  '_directEnabled'?: "directEnabled";
  '_hubEndpoint'?: "hubEndpoint";
  '_socketPath'?: "socketPath";
  '_updateChannel'?: "updateChannel";
  '_maxRollbackCheckpoints'?: "maxRollbackCheckpoints";
  '_allowBrowserInternalCookies'?: "allowBrowserInternalCookies";
  '_browserExecutablePath'?: "browserExecutablePath";
  '_browserPersistenceMode'?: "browserPersistenceMode";
}
