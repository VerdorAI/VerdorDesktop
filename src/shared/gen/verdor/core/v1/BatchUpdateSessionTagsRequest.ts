// Original file: proto/verdor/core/v1/session.proto


export interface BatchUpdateSessionTagsRequest {
  'sessionIds'?: (string)[];
  'addTagIds'?: (string)[];
  'removeTagIds'?: (string)[];
}

export interface BatchUpdateSessionTagsRequest__Output {
  'sessionIds': (string)[];
  'addTagIds': (string)[];
  'removeTagIds': (string)[];
}
