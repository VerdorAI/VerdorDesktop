// Original file: proto/verdor/core/v1/computer.proto

import type { ComputerCapabilities as _verdor_core_v1_ComputerCapabilities, ComputerCapabilities__Output as _verdor_core_v1_ComputerCapabilities__Output } from '../../../verdor/core/v1/ComputerCapabilities';
import type { Long } from '@grpc/proto-loader';

export interface ComputerClientHello {
  'protocolVersion'?: (number);
  'clientId'?: (string);
  'connectionGeneration'?: (number | string | Long);
  'capabilities'?: (_verdor_core_v1_ComputerCapabilities | null);
  'desktopExecutablePath'?: (string);
  'desktopVersion'?: (string);
}

export interface ComputerClientHello__Output {
  'protocolVersion': (number);
  'clientId': (string);
  'connectionGeneration': (string);
  'capabilities': (_verdor_core_v1_ComputerCapabilities__Output | null);
  'desktopExecutablePath': (string);
  'desktopVersion': (string);
}
