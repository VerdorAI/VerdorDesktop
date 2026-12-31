// Original file: proto/verdor/core/v1/session.proto


export interface ArchiveTempCloneSnapshot {
  'mountId'?: (string);
  'mountAlias'?: (string);
  'remoteUrl'?: (string);
  'cloneRef'?: (string);
  'cloneDepth'?: (number);
  'activeBranch'?: (string);
  'headCommitSha'?: (string);
  'directoryCleaned'?: (boolean);
  'cleanupError'?: (string);
}

export interface ArchiveTempCloneSnapshot__Output {
  'mountId': (string);
  'mountAlias': (string);
  'remoteUrl': (string);
  'cloneRef': (string);
  'cloneDepth': (number);
  'activeBranch': (string);
  'headCommitSha': (string);
  'directoryCleaned': (boolean);
  'cleanupError': (string);
}
