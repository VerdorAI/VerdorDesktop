// Original file: proto/verdor/core/v1/workspace.proto

import type { SkillInfo as _verdor_core_v1_SkillInfo, SkillInfo__Output as _verdor_core_v1_SkillInfo__Output } from '../../../verdor/core/v1/SkillInfo';

export interface ImportSkillResponse {
  'skill'?: (_verdor_core_v1_SkillInfo | null);
  'installedPath'?: (string);
  'overwritten'?: (boolean);
}

export interface ImportSkillResponse__Output {
  'skill': (_verdor_core_v1_SkillInfo__Output | null);
  'installedPath': (string);
  'overwritten': (boolean);
}
