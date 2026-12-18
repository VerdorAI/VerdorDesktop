// Original file: proto/verdor/core/v1/node.proto


export interface UninstallHarnessResponse {
  'providerId'?: (string);
  'uninstalled'?: (boolean);
  'fallbackSource'?: (string);
  'message'?: (string);
  'configMigrated'?: (boolean);
  'migratedFields'?: (string)[];
  'requiresReauthHint'?: (boolean);
}

export interface UninstallHarnessResponse__Output {
  'providerId': (string);
  'uninstalled': (boolean);
  'fallbackSource': (string);
  'message': (string);
  'configMigrated': (boolean);
  'migratedFields': (string)[];
  'requiresReauthHint': (boolean);
}
