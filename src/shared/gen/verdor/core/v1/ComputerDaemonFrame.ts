// Original file: proto/verdor/core/v1/computer.proto

import type { ComputerPrepareTurnResponse as _verdor_core_v1_ComputerPrepareTurnResponse, ComputerPrepareTurnResponse__Output as _verdor_core_v1_ComputerPrepareTurnResponse__Output } from '../../../verdor/core/v1/ComputerPrepareTurnResponse';
import type { ComputerStartTurnResponse as _verdor_core_v1_ComputerStartTurnResponse, ComputerStartTurnResponse__Output as _verdor_core_v1_ComputerStartTurnResponse__Output } from '../../../verdor/core/v1/ComputerStartTurnResponse';
import type { ComputerCommandRequest as _verdor_core_v1_ComputerCommandRequest, ComputerCommandRequest__Output as _verdor_core_v1_ComputerCommandRequest__Output } from '../../../verdor/core/v1/ComputerCommandRequest';
import type { ComputerCancelCommand as _verdor_core_v1_ComputerCancelCommand, ComputerCancelCommand__Output as _verdor_core_v1_ComputerCancelCommand__Output } from '../../../verdor/core/v1/ComputerCancelCommand';
import type { ComputerRevokeLease as _verdor_core_v1_ComputerRevokeLease, ComputerRevokeLease__Output as _verdor_core_v1_ComputerRevokeLease__Output } from '../../../verdor/core/v1/ComputerRevokeLease';

export interface ComputerDaemonFrame {
  'prepareTurnResponse'?: (_verdor_core_v1_ComputerPrepareTurnResponse | null);
  'startTurnResponse'?: (_verdor_core_v1_ComputerStartTurnResponse | null);
  'commandRequest'?: (_verdor_core_v1_ComputerCommandRequest | null);
  'cancelCommand'?: (_verdor_core_v1_ComputerCancelCommand | null);
  'revokeLease'?: (_verdor_core_v1_ComputerRevokeLease | null);
  'payload'?: "prepareTurnResponse"|"startTurnResponse"|"commandRequest"|"cancelCommand"|"revokeLease";
}

export interface ComputerDaemonFrame__Output {
  'prepareTurnResponse'?: (_verdor_core_v1_ComputerPrepareTurnResponse__Output | null);
  'startTurnResponse'?: (_verdor_core_v1_ComputerStartTurnResponse__Output | null);
  'commandRequest'?: (_verdor_core_v1_ComputerCommandRequest__Output | null);
  'cancelCommand'?: (_verdor_core_v1_ComputerCancelCommand__Output | null);
  'revokeLease'?: (_verdor_core_v1_ComputerRevokeLease__Output | null);
  'payload'?: "prepareTurnResponse"|"startTurnResponse"|"commandRequest"|"cancelCommand"|"revokeLease";
}
