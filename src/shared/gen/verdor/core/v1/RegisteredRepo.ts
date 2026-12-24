// Original file: proto/verdor/core/v1/project.proto

import type { RepoGitMeta as _verdor_core_v1_RepoGitMeta, RepoGitMeta__Output as _verdor_core_v1_RepoGitMeta__Output } from '../../../verdor/core/v1/RepoGitMeta';
import type { RepoTagRef as _verdor_core_v1_RepoTagRef, RepoTagRef__Output as _verdor_core_v1_RepoTagRef__Output } from '../../../verdor/core/v1/RepoTagRef';
import type { Long } from '@grpc/proto-loader';

export interface RegisteredRepo {
  'repoId'?: (string);
  'displayName'?: (string);
  'originRootPath'?: (string);
  'description'?: (string);
  'tags'?: (string)[];
  'createdUnixMs'?: (number | string | Long);
  'updatedUnixMs'?: (number | string | Long);
  'revision'?: (number | string | Long);
  'gitMeta'?: (_verdor_core_v1_RepoGitMeta | null);
  'iconDataUrl'?: (string);
  'iconSource'?: (string);
  'tagRefs'?: (_verdor_core_v1_RepoTagRef)[];
}

export interface RegisteredRepo__Output {
  'repoId': (string);
  'displayName': (string);
  'originRootPath': (string);
  'description': (string);
  'tags': (string)[];
  'createdUnixMs': (string);
  'updatedUnixMs': (string);
  'revision': (string);
  'gitMeta': (_verdor_core_v1_RepoGitMeta__Output | null);
  'iconDataUrl': (string);
  'iconSource': (string);
  'tagRefs': (_verdor_core_v1_RepoTagRef__Output)[];
}
