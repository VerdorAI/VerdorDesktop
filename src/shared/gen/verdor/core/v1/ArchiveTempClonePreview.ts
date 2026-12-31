// Original file: proto/verdor/core/v1/session.proto

import type { ArchiveRiskLevel as _verdor_core_v1_ArchiveRiskLevel, ArchiveRiskLevel__Output as _verdor_core_v1_ArchiveRiskLevel__Output } from '../../../verdor/core/v1/ArchiveRiskLevel';
import type { ArchiveTempCloneAction as _verdor_core_v1_ArchiveTempCloneAction, ArchiveTempCloneAction__Output as _verdor_core_v1_ArchiveTempCloneAction__Output } from '../../../verdor/core/v1/ArchiveTempCloneAction';
import type { Long } from '@grpc/proto-loader';

export interface ArchiveTempClonePreview {
  'mountId'?: (string);
  'mountAlias'?: (string);
  'remoteUrl'?: (string);
  'cloneRef'?: (string);
  'cloneDepth'?: (number);
  'activeBranch'?: (string);
  'headCommitSha'?: (string);
  'dirtyFileCount'?: (number);
  'unpushedCommitCount'?: (number);
  'stashCount'?: (number);
  'inspectFailed'?: (boolean);
  'hasUnsavedChanges'?: (boolean);
  'diskUsageBytes'?: (number | string | Long);
  'riskLevel'?: (_verdor_core_v1_ArchiveRiskLevel);
  'recommendedAction'?: (_verdor_core_v1_ArchiveTempCloneAction);
}

export interface ArchiveTempClonePreview__Output {
  'mountId': (string);
  'mountAlias': (string);
  'remoteUrl': (string);
  'cloneRef': (string);
  'cloneDepth': (number);
  'activeBranch': (string);
  'headCommitSha': (string);
  'dirtyFileCount': (number);
  'unpushedCommitCount': (number);
  'stashCount': (number);
  'inspectFailed': (boolean);
  'hasUnsavedChanges': (boolean);
  'diskUsageBytes': (string);
  'riskLevel': (_verdor_core_v1_ArchiveRiskLevel__Output);
  'recommendedAction': (_verdor_core_v1_ArchiveTempCloneAction__Output);
}
