// Original file: proto/verdor/core/v1/project.proto


export interface DetachProjectMountRequest {
  'projectId'?: (string);
  'mountId'?: (string);
  'force'?: (boolean);
  'confirmDiscardTempClone'?: (boolean);
}

export interface DetachProjectMountRequest__Output {
  'projectId': (string);
  'mountId': (string);
  'force': (boolean);
  'confirmDiscardTempClone': (boolean);
}
