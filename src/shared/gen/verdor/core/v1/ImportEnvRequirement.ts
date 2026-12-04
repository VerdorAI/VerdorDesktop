// Original file: proto/verdor/core/v1/plugin.proto


export interface ImportEnvRequirement {
  'name'?: (string);
  'required'?: (boolean);
  'defaultValue'?: (string);
  'isSet'?: (boolean);
  'referencedBy'?: (string)[];
}

export interface ImportEnvRequirement__Output {
  'name': (string);
  'required': (boolean);
  'defaultValue': (string);
  'isSet': (boolean);
  'referencedBy': (string)[];
}
