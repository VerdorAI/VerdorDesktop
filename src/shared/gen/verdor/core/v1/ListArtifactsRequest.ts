// Original file: proto/verdor/core/v1/artifact.proto


export interface ListArtifactsRequest {
  'projectId'?: (string);
  'sessionId'?: (string);
  'typeName'?: (string);
  'includeDeleted'?: (boolean);
  'onlyDeleted'?: (boolean);
  'query'?: (string);
  'pageSize'?: (number);
  'cursor'?: (string);
}

export interface ListArtifactsRequest__Output {
  'projectId': (string);
  'sessionId': (string);
  'typeName': (string);
  'includeDeleted': (boolean);
  'onlyDeleted': (boolean);
  'query': (string);
  'pageSize': (number);
  'cursor': (string);
}
