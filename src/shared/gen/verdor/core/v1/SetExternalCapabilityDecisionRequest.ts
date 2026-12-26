// Original file: proto/verdor/core/v1/plugin.proto


export interface SetExternalCapabilityDecisionRequest {
  'originKey'?: (string);
  'workspaceRoot'?: (string);
  'capabilityKind'?: (string);
  'originEcosystem'?: (string);
  'expectedSourceSha256'?: (string);
  'approved'?: (boolean);
  'enabled'?: (boolean);
  '_approved'?: "approved";
  '_enabled'?: "enabled";
}

export interface SetExternalCapabilityDecisionRequest__Output {
  'originKey': (string);
  'workspaceRoot': (string);
  'capabilityKind': (string);
  'originEcosystem': (string);
  'expectedSourceSha256': (string);
  'approved'?: (boolean);
  'enabled'?: (boolean);
  '_approved'?: "approved";
  '_enabled'?: "enabled";
}
