// Original file: proto/zephyr/core/v1/config.proto


export interface UpdateSettingsRequest {
  'defaultProvider'?: (string);
  'defaultModel'?: (string);
  'defaultThinkingLevel'?: (string);
  'directListenAddr'?: (string);
  'directEnabled'?: (boolean);
  'hubEndpoint'?: (string);
  'socketPath'?: (string);
  '_defaultProvider'?: "defaultProvider";
  '_defaultModel'?: "defaultModel";
  '_defaultThinkingLevel'?: "defaultThinkingLevel";
  '_directListenAddr'?: "directListenAddr";
  '_directEnabled'?: "directEnabled";
  '_hubEndpoint'?: "hubEndpoint";
  '_socketPath'?: "socketPath";
}

export interface UpdateSettingsRequest__Output {
  'defaultProvider'?: (string);
  'defaultModel'?: (string);
  'defaultThinkingLevel'?: (string);
  'directListenAddr'?: (string);
  'directEnabled'?: (boolean);
  'hubEndpoint'?: (string);
  'socketPath'?: (string);
  '_defaultProvider'?: "defaultProvider";
  '_defaultModel'?: "defaultModel";
  '_defaultThinkingLevel'?: "defaultThinkingLevel";
  '_directListenAddr'?: "directListenAddr";
  '_directEnabled'?: "directEnabled";
  '_hubEndpoint'?: "hubEndpoint";
  '_socketPath'?: "socketPath";
}
