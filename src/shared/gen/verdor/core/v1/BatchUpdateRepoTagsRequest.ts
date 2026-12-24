// Original file: proto/verdor/core/v1/project.proto


export interface BatchUpdateRepoTagsRequest {
  'repoIds'?: (string)[];
  'addTagIds'?: (string)[];
  'removeTagIds'?: (string)[];
}

export interface BatchUpdateRepoTagsRequest__Output {
  'repoIds': (string)[];
  'addTagIds': (string)[];
  'removeTagIds': (string)[];
}
