// Original file: proto/verdor/core/v1/native_tool.proto

import type { ArtifactToolAction as _verdor_core_v1_ArtifactToolAction, ArtifactToolAction__Output as _verdor_core_v1_ArtifactToolAction__Output } from '../../../verdor/core/v1/ArtifactToolAction';
import type { Long } from '@grpc/proto-loader';

export interface ArtifactToolDetail {
  'action'?: (_verdor_core_v1_ArtifactToolAction);
  'artifactId'?: (string);
  'title'?: (string);
  'typeName'?: (string);
  'version'?: (number | string | Long);
  'baseVersion'?: (number | string | Long);
  'fileCount'?: (number);
  'changedPathsCount'?: (number);
  'conflict'?: (boolean);
  'latestVersion'?: (number | string | Long);
  'note'?: (string);
  'linkedMountId'?: (string);
  'linkedRelativePath'?: (string);
  'restoredFromVersion'?: (number | string | Long);
  'deleted'?: (boolean);
  'isNewArtifact'?: (boolean);
}

export interface ArtifactToolDetail__Output {
  'action': (_verdor_core_v1_ArtifactToolAction__Output);
  'artifactId': (string);
  'title': (string);
  'typeName': (string);
  'version': (string);
  'baseVersion': (string);
  'fileCount': (number);
  'changedPathsCount': (number);
  'conflict': (boolean);
  'latestVersion': (string);
  'note': (string);
  'linkedMountId': (string);
  'linkedRelativePath': (string);
  'restoredFromVersion': (string);
  'deleted': (boolean);
  'isNewArtifact': (boolean);
}
