// Original file: proto/verdor/core/v1/session.proto

import type { ArchiveRiskLevel as _verdor_core_v1_ArchiveRiskLevel, ArchiveRiskLevel__Output as _verdor_core_v1_ArchiveRiskLevel__Output } from '../../../verdor/core/v1/ArchiveRiskLevel';
import type { ArchiveWorktreeAction as _verdor_core_v1_ArchiveWorktreeAction, ArchiveWorktreeAction__Output as _verdor_core_v1_ArchiveWorktreeAction__Output } from '../../../verdor/core/v1/ArchiveWorktreeAction';

export interface ArchiveWorktreePreview {
  'mountKey'?: (string);
  'repoId'?: (string);
  'mountAlias'?: (string);
  'originRootPath'?: (string);
  'worktreePath'?: (string);
  'worktreeBranch'?: (string);
  'mainBranch'?: (string);
  'aheadCount'?: (number);
  'behindCount'?: (number);
  'isDirty'?: (boolean);
  'changedFileCount'?: (number);
  'untrackedFileCount'?: (number);
  'isShared'?: (boolean);
  'dirMissing'?: (boolean);
  'canSnapshot'?: (boolean);
  'canForceRemove'?: (boolean);
  'riskLevel'?: (_verdor_core_v1_ArchiveRiskLevel);
  'riskReasonCode'?: (string);
  'riskDetail'?: (string);
  'skippedEntries'?: (string)[];
  'recommendedAction'?: (_verdor_core_v1_ArchiveWorktreeAction);
}

export interface ArchiveWorktreePreview__Output {
  'mountKey': (string);
  'repoId': (string);
  'mountAlias': (string);
  'originRootPath': (string);
  'worktreePath': (string);
  'worktreeBranch': (string);
  'mainBranch': (string);
  'aheadCount': (number);
  'behindCount': (number);
  'isDirty': (boolean);
  'changedFileCount': (number);
  'untrackedFileCount': (number);
  'isShared': (boolean);
  'dirMissing': (boolean);
  'canSnapshot': (boolean);
  'canForceRemove': (boolean);
  'riskLevel': (_verdor_core_v1_ArchiveRiskLevel__Output);
  'riskReasonCode': (string);
  'riskDetail': (string);
  'skippedEntries': (string)[];
  'recommendedAction': (_verdor_core_v1_ArchiveWorktreeAction__Output);
}
