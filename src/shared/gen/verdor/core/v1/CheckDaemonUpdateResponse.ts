// Original file: proto/verdor/core/v1/node.proto

import type { DaemonInstallKind as _verdor_core_v1_DaemonInstallKind, DaemonInstallKind__Output as _verdor_core_v1_DaemonInstallKind__Output } from '../../../verdor/core/v1/DaemonInstallKind';

export interface CheckDaemonUpdateResponse {
  'currentVersion'?: (string);
  'latestVersion'?: (string);
  'hasUpdate'?: (boolean);
  'mandatory'?: (boolean);
  'updateUrgency'?: (string);
  'releaseNotes'?: (string);
  'htmlUrl'?: (string);
  'publishedAt'?: (string);
  'daemonOs'?: (string);
  'daemonArch'?: (string);
  'channel'?: (string);
  'installKind'?: (_verdor_core_v1_DaemonInstallKind);
  'updatable'?: (boolean);
  'updateBlockedReason'?: (string);
  'remoteUpdateAllowed'?: (boolean);
  'activeTurnCount'?: (number);
  'runningTaskCount'?: (number);
  'minCoreProtocol'?: (number);
}

export interface CheckDaemonUpdateResponse__Output {
  'currentVersion': (string);
  'latestVersion': (string);
  'hasUpdate': (boolean);
  'mandatory': (boolean);
  'updateUrgency': (string);
  'releaseNotes': (string);
  'htmlUrl': (string);
  'publishedAt': (string);
  'daemonOs': (string);
  'daemonArch': (string);
  'channel': (string);
  'installKind': (_verdor_core_v1_DaemonInstallKind__Output);
  'updatable': (boolean);
  'updateBlockedReason': (string);
  'remoteUpdateAllowed': (boolean);
  'activeTurnCount': (number);
  'runningTaskCount': (number);
  'minCoreProtocol': (number);
}
