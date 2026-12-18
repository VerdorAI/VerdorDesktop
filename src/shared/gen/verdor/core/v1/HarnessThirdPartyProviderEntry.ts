// Original file: proto/verdor/core/v1/config.proto


export interface HarnessThirdPartyProviderEntry {
  'id'?: (string);
  'displayName'?: (string);
  'baseUrl'?: (string);
  'envKey'?: (string);
  'wireApi'?: (string);
  'requiresOpenaiAuth'?: (boolean);
  'hasInlineToken'?: (boolean);
  'inlineTokenHint'?: (string);
  'inlineToken'?: (string);
  'clearInlineToken'?: (boolean);
}

export interface HarnessThirdPartyProviderEntry__Output {
  'id': (string);
  'displayName': (string);
  'baseUrl': (string);
  'envKey': (string);
  'wireApi': (string);
  'requiresOpenaiAuth': (boolean);
  'hasInlineToken': (boolean);
  'inlineTokenHint': (string);
  'inlineToken': (string);
  'clearInlineToken': (boolean);
}
