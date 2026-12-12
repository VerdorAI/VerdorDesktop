// Original file: proto/verdor/core/v1/session.proto

import type { SessionArchiveSnapshot as _verdor_core_v1_SessionArchiveSnapshot, SessionArchiveSnapshot__Output as _verdor_core_v1_SessionArchiveSnapshot__Output } from '../../../verdor/core/v1/SessionArchiveSnapshot';

export interface GetSessionArchiveSnapshotResponse {
  'snapshot'?: (_verdor_core_v1_SessionArchiveSnapshot | null);
  'committedPatches'?: ({[key: string]: string});
  'uncommittedPatches'?: ({[key: string]: string});
  'reclaimSupported'?: (boolean);
}

export interface GetSessionArchiveSnapshotResponse__Output {
  'snapshot': (_verdor_core_v1_SessionArchiveSnapshot__Output | null);
  'committedPatches': ({[key: string]: string});
  'uncommittedPatches': ({[key: string]: string});
  'reclaimSupported': (boolean);
}
