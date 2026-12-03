// Original file: proto/verdor/core/v1/session.proto


export interface ListSessionsRequest {
  'workspaceRoot'?: (string);
  'limit'?: (number);
  'offset'?: (number);
  'projectId'?: (string);
  'parentSessionId'?: (string);
  'includeSubsessions'?: (boolean);
}

export interface ListSessionsRequest__Output {
  'workspaceRoot': (string);
  'limit': (number);
  'offset': (number);
  'projectId': (string);
  'parentSessionId': (string);
  'includeSubsessions': (boolean);
}
