// Original file: proto/verdor/core/v1/project.proto

import type { RegisteredRepo as _verdor_core_v1_RegisteredRepo, RegisteredRepo__Output as _verdor_core_v1_RegisteredRepo__Output } from '../../../verdor/core/v1/RegisteredRepo';
import type { RepoContextFile as _verdor_core_v1_RepoContextFile, RepoContextFile__Output as _verdor_core_v1_RepoContextFile__Output } from '../../../verdor/core/v1/RepoContextFile';

export interface InspectRegisteredRepoResponse {
  'repo'?: (_verdor_core_v1_RegisteredRepo | null);
  'pathExists'?: (boolean);
  'ruleFiles'?: (_verdor_core_v1_RepoContextFile)[];
  'projectSkills'?: (string)[];
}

export interface InspectRegisteredRepoResponse__Output {
  'repo': (_verdor_core_v1_RegisteredRepo__Output | null);
  'pathExists': (boolean);
  'ruleFiles': (_verdor_core_v1_RepoContextFile__Output)[];
  'projectSkills': (string)[];
}
