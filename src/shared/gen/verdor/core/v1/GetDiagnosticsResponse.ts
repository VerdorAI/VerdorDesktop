// Original file: proto/verdor/core/v1/config.proto

import type { InstructionSource as _verdor_core_v1_InstructionSource, InstructionSource__Output as _verdor_core_v1_InstructionSource__Output } from '../../../verdor/core/v1/InstructionSource';
import type { DiagnosticCheck as _verdor_core_v1_DiagnosticCheck, DiagnosticCheck__Output as _verdor_core_v1_DiagnosticCheck__Output } from '../../../verdor/core/v1/DiagnosticCheck';

export interface GetDiagnosticsResponse {
  'daemonDir'?: (string);
  'socketPath'?: (string);
  'databasePath'?: (string);
  'databaseOk'?: (boolean);
  'instructionSource'?: (_verdor_core_v1_InstructionSource);
  'instructionPath'?: (string);
  'instructionError'?: (string);
  'checks'?: (_verdor_core_v1_DiagnosticCheck)[];
}

export interface GetDiagnosticsResponse__Output {
  'daemonDir': (string);
  'socketPath': (string);
  'databasePath': (string);
  'databaseOk': (boolean);
  'instructionSource': (_verdor_core_v1_InstructionSource__Output);
  'instructionPath': (string);
  'instructionError': (string);
  'checks': (_verdor_core_v1_DiagnosticCheck__Output)[];
}
