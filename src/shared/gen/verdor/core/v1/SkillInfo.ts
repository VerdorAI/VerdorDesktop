// Original file: proto/verdor/core/v1/workspace.proto


export interface SkillInfo {
  'name'?: (string);
  'description'?: (string);
  'scope'?: (string);
  'path'?: (string);
  'enabled'?: (boolean);
  'hasReferences'?: (boolean);
  'sourcePluginId'?: (string);
  'sourceMarketId'?: (string);
  'originEcosystem'?: (string);
  'readonlyExternal'?: (boolean);
  'originKey'?: (string);
  'discoveryApprovalState'?: (string);
  'shadowedEcosystems'?: (string)[];
  'sourceSha256'?: (string);
  'originScope'?: (string);
}

export interface SkillInfo__Output {
  'name': (string);
  'description': (string);
  'scope': (string);
  'path': (string);
  'enabled': (boolean);
  'hasReferences': (boolean);
  'sourcePluginId': (string);
  'sourceMarketId': (string);
  'originEcosystem': (string);
  'readonlyExternal': (boolean);
  'originKey': (string);
  'discoveryApprovalState': (string);
  'shadowedEcosystems': (string)[];
  'sourceSha256': (string);
  'originScope': (string);
}
