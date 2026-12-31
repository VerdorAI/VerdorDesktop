// Original file: proto/verdor/core/v1/node.proto

import type { DaemonInstallKind as _verdor_core_v1_DaemonInstallKind, DaemonInstallKind__Output as _verdor_core_v1_DaemonInstallKind__Output } from '../../../verdor/core/v1/DaemonInstallKind';

export interface HandshakeResponse {
  'protocolVersion'?: (number);
  'daemonId'?: (string);
  'daemonEpoch'?: (string);
  'hostname'?: (string);
  'capabilities'?: (string)[];
  'ephemeral'?: (boolean);
  'daemonVersion'?: (string);
  'daemonOs'?: (string);
  'daemonArch'?: (string);
  'releaseChannel'?: (string);
  'installKind'?: (_verdor_core_v1_DaemonInstallKind);
  'updatable'?: (boolean);
  'updateBlockedReason'?: (string);
  'remoteUpdateAllowed'?: (boolean);
  'activeTurnCount'?: (number);
  'runningTaskCount'?: (number);
  'homeDir'?: (string);
}

export interface HandshakeResponse__Output {
  'protocolVersion': (number);
  'daemonId': (string);
  'daemonEpoch': (string);
  'hostname': (string);
  'capabilities': (string)[];
  'ephemeral': (boolean);
  'daemonVersion': (string);
  'daemonOs': (string);
  'daemonArch': (string);
  'releaseChannel': (string);
  'installKind': (_verdor_core_v1_DaemonInstallKind__Output);
  'updatable': (boolean);
  'updateBlockedReason': (string);
  'remoteUpdateAllowed': (boolean);
  'activeTurnCount': (number);
  'runningTaskCount': (number);
  'homeDir': (string);
}
