// Original file: proto/verdor/core/v1/callback.proto

import type { GitFileChange as _verdor_core_v1_GitFileChange, GitFileChange__Output as _verdor_core_v1_GitFileChange__Output } from '../../../verdor/core/v1/GitFileChange';
import type { GetFileDiffResponse as _verdor_core_v1_GetFileDiffResponse, GetFileDiffResponse__Output as _verdor_core_v1_GetFileDiffResponse__Output } from '../../../verdor/core/v1/GetFileDiffResponse';

export interface WorkspaceDiffFileUpdate {
  'relativePath'?: (string);
  'staged'?: (boolean);
  'removed'?: (boolean);
  'change'?: (_verdor_core_v1_GitFileChange | null);
  'diff'?: (_verdor_core_v1_GetFileDiffResponse | null);
  'diffOmitted'?: (boolean);
}

export interface WorkspaceDiffFileUpdate__Output {
  'relativePath': (string);
  'staged': (boolean);
  'removed': (boolean);
  'change': (_verdor_core_v1_GitFileChange__Output | null);
  'diff': (_verdor_core_v1_GetFileDiffResponse__Output | null);
  'diffOmitted': (boolean);
}
