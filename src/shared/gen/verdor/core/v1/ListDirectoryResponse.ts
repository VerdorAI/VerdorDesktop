// Original file: proto/verdor/core/v1/workspace.proto

import type { DirectoryEntry as _verdor_core_v1_DirectoryEntry, DirectoryEntry__Output as _verdor_core_v1_DirectoryEntry__Output } from '../../../verdor/core/v1/DirectoryEntry';

export interface ListDirectoryResponse {
  'entries'?: (_verdor_core_v1_DirectoryEntry)[];
  'truncated'?: (boolean);
}

export interface ListDirectoryResponse__Output {
  'entries': (_verdor_core_v1_DirectoryEntry__Output)[];
  'truncated': (boolean);
}
