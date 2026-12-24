// Original file: proto/verdor/core/v1/session.proto


export interface ArchiveMainRepoNotice {
  'mountKey'?: (string);
  'repoId'?: (string);
  'mountAlias'?: (string);
  'originRootPath'?: (string);
  'currentBranch'?: (string);
  'isDirty'?: (boolean);
  'changedFileCount'?: (number);
  'untrackedFileCount'?: (number);
  'statusUnavailable'?: (boolean);
}

export interface ArchiveMainRepoNotice__Output {
  'mountKey': (string);
  'repoId': (string);
  'mountAlias': (string);
  'originRootPath': (string);
  'currentBranch': (string);
  'isDirty': (boolean);
  'changedFileCount': (number);
  'untrackedFileCount': (number);
  'statusUnavailable': (boolean);
}
