// Original file: proto/verdor/core/v1/artifact.proto

import type { ArtifactHoldState as _verdor_core_v1_ArtifactHoldState, ArtifactHoldState__Output as _verdor_core_v1_ArtifactHoldState__Output } from '../../../verdor/core/v1/ArtifactHoldState';
import type { Long } from '@grpc/proto-loader';

export interface ArtifactSummary {
  'artifactId'?: (string);
  'daemonId'?: (string);
  'projectId'?: (string);
  'creatorSessionId'?: (string);
  'latestSessionId'?: (string);
  'title'?: (string);
  'typeName'?: (string);
  'providerPluginId'?: (string);
  'headVersion'?: (number | string | Long);
  'seenVersion'?: (number | string | Long);
  'linkedMountId'?: (string);
  'linkedRelativePath'?: (string);
  'createdUnixMs'?: (number | string | Long);
  'updatedUnixMs'?: (number | string | Long);
  'deletedUnixMs'?: (number | string | Long);
  'openCommentCount'?: (number);
  'unsentCommentCount'?: (number);
  'activeHold'?: (_verdor_core_v1_ArtifactHoldState | null);
}

export interface ArtifactSummary__Output {
  'artifactId': (string);
  'daemonId': (string);
  'projectId': (string);
  'creatorSessionId': (string);
  'latestSessionId': (string);
  'title': (string);
  'typeName': (string);
  'providerPluginId': (string);
  'headVersion': (string);
  'seenVersion': (string);
  'linkedMountId': (string);
  'linkedRelativePath': (string);
  'createdUnixMs': (string);
  'updatedUnixMs': (string);
  'deletedUnixMs': (string);
  'openCommentCount': (number);
  'unsentCommentCount': (number);
  'activeHold': (_verdor_core_v1_ArtifactHoldState__Output | null);
}
