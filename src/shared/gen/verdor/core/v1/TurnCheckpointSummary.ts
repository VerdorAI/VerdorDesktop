// Original file: proto/verdor/core/v1/session.proto

import type { CheckpointFileChange as _verdor_core_v1_CheckpointFileChange, CheckpointFileChange__Output as _verdor_core_v1_CheckpointFileChange__Output } from '../../../verdor/core/v1/CheckpointFileChange';
import type { Long } from '@grpc/proto-loader';

export interface TurnCheckpointSummary {
  'turnId'?: (string);
  'turnSeq'?: (number | string | Long);
  'createdUnixMs'?: (number | string | Long);
  'canRollbackConversation'?: (boolean);
  'canRollbackFiles'?: (boolean);
  'cumulativeFilesChanged'?: (number);
  'cumulativeAdditions'?: (number);
  'cumulativeDeletions'?: (number);
  'files'?: (_verdor_core_v1_CheckpointFileChange)[];
  'skippedLargeFiles'?: (string)[];
  'statsComputed'?: (boolean);
  'turnFilesChanged'?: (number);
  'turnAdditions'?: (number);
  'turnDeletions'?: (number);
}

export interface TurnCheckpointSummary__Output {
  'turnId': (string);
  'turnSeq': (string);
  'createdUnixMs': (string);
  'canRollbackConversation': (boolean);
  'canRollbackFiles': (boolean);
  'cumulativeFilesChanged': (number);
  'cumulativeAdditions': (number);
  'cumulativeDeletions': (number);
  'files': (_verdor_core_v1_CheckpointFileChange__Output)[];
  'skippedLargeFiles': (string)[];
  'statsComputed': (boolean);
  'turnFilesChanged': (number);
  'turnAdditions': (number);
  'turnDeletions': (number);
}
