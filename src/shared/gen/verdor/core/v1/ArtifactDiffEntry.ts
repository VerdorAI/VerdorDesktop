// Original file: proto/verdor/core/v1/artifact.proto

import type { ArtifactDiffChangeKind as _verdor_core_v1_ArtifactDiffChangeKind, ArtifactDiffChangeKind__Output as _verdor_core_v1_ArtifactDiffChangeKind__Output } from '../../../verdor/core/v1/ArtifactDiffChangeKind';
import type { Long } from '@grpc/proto-loader';

export interface ArtifactDiffEntry {
  'path'?: (string);
  'changeKind'?: (_verdor_core_v1_ArtifactDiffChangeKind);
  'sectionLabel'?: (string);
  'blockIndex'?: (number);
  'beforeExcerpt'?: (string);
  'afterExcerpt'?: (string);
  'fromSha256'?: (string);
  'toSha256'?: (string);
  'fromBytes'?: (number | string | Long);
  'toBytes'?: (number | string | Long);
}

export interface ArtifactDiffEntry__Output {
  'path': (string);
  'changeKind': (_verdor_core_v1_ArtifactDiffChangeKind__Output);
  'sectionLabel': (string);
  'blockIndex': (number);
  'beforeExcerpt': (string);
  'afterExcerpt': (string);
  'fromSha256': (string);
  'toSha256': (string);
  'fromBytes': (string);
  'toBytes': (string);
}
