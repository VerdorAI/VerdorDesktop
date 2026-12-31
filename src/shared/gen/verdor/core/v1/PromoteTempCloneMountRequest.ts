// Original file: proto/verdor/core/v1/project.proto


export interface PromoteTempCloneMountRequest {
  'projectId'?: (string);
  'mountId'?: (string);
  'targetRootPath'?: (string);
  'displayName'?: (string);
  'description'?: (string);
  'tagIds'?: (string)[];
  'force'?: (boolean);
}

export interface PromoteTempCloneMountRequest__Output {
  'projectId': (string);
  'mountId': (string);
  'targetRootPath': (string);
  'displayName': (string);
  'description': (string);
  'tagIds': (string)[];
  'force': (boolean);
}
