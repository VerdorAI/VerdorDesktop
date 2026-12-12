// Original file: proto/verdor/core/v1/session.proto

import type { SessionArchiveFilter as _verdor_core_v1_SessionArchiveFilter, SessionArchiveFilter__Output as _verdor_core_v1_SessionArchiveFilter__Output } from '../../../verdor/core/v1/SessionArchiveFilter';

export interface ListSessionsRequest {
  'workspaceRoot'?: (string);
  'limit'?: (number);
  'offset'?: (number);
  'projectId'?: (string);
  'parentSessionId'?: (string);
  'includeSubsessions'?: (boolean);
  'archiveFilter'?: (_verdor_core_v1_SessionArchiveFilter);
  'query'?: (string);
}

export interface ListSessionsRequest__Output {
  'workspaceRoot': (string);
  'limit': (number);
  'offset': (number);
  'projectId': (string);
  'parentSessionId': (string);
  'includeSubsessions': (boolean);
  'archiveFilter': (_verdor_core_v1_SessionArchiveFilter__Output);
  'query': (string);
}
