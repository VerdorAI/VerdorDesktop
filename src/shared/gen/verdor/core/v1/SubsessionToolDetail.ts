// Original file: proto/verdor/core/v1/native_tool.proto


export interface SubsessionToolDetail {
  'action'?: (string);
  'targetSessionId'?: (string);
  'title'?: (string);
  'providerId'?: (string);
  'modelId'?: (string);
  'isolatedWorktree'?: (boolean);
  'subsessionState'?: (string);
  'handoverToUser'?: (boolean);
  'itemCount'?: (number);
}

export interface SubsessionToolDetail__Output {
  'action': (string);
  'targetSessionId': (string);
  'title': (string);
  'providerId': (string);
  'modelId': (string);
  'isolatedWorktree': (boolean);
  'subsessionState': (string);
  'handoverToUser': (boolean);
  'itemCount': (number);
}
