// Original file: proto/verdor/core/v1/config.proto


export interface UpdateHarnessAccountRequest {
  'providerId'?: (string);
  'accountId'?: (string);
  'label'?: (string);
  'enabled'?: (boolean);
  'env'?: ({[key: string]: string});
  'unsetEnvKeys'?: (string)[];
  '_label'?: "label";
  '_enabled'?: "enabled";
}

export interface UpdateHarnessAccountRequest__Output {
  'providerId': (string);
  'accountId': (string);
  'label'?: (string);
  'enabled'?: (boolean);
  'env': ({[key: string]: string});
  'unsetEnvKeys': (string)[];
  '_label'?: "label";
  '_enabled'?: "enabled";
}
