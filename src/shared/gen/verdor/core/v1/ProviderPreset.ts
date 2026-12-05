// Original file: proto/verdor/core/v1/config.proto


export interface ProviderPreset {
  'presetId'?: (string);
  'displayName'?: (string);
  'defaultApi'?: (string);
  'supportedApis'?: (string)[];
  'defaultBaseUrl'?: (string);
  'suggestedEnvVar'?: (string);
  'authOptional'?: (boolean);
  'supportsModelListing'?: (boolean);
}

export interface ProviderPreset__Output {
  'presetId': (string);
  'displayName': (string);
  'defaultApi': (string);
  'supportedApis': (string)[];
  'defaultBaseUrl': (string);
  'suggestedEnvVar': (string);
  'authOptional': (boolean);
  'supportsModelListing': (boolean);
}
