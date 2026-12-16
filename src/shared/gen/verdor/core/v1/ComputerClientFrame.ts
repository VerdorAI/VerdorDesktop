// Original file: proto/verdor/core/v1/computer.proto

import type { ComputerClientHello as _verdor_core_v1_ComputerClientHello, ComputerClientHello__Output as _verdor_core_v1_ComputerClientHello__Output } from '../../../verdor/core/v1/ComputerClientHello';
import type { ComputerClientHeartbeat as _verdor_core_v1_ComputerClientHeartbeat, ComputerClientHeartbeat__Output as _verdor_core_v1_ComputerClientHeartbeat__Output } from '../../../verdor/core/v1/ComputerClientHeartbeat';
import type { ComputerPrepareTurnRequest as _verdor_core_v1_ComputerPrepareTurnRequest, ComputerPrepareTurnRequest__Output as _verdor_core_v1_ComputerPrepareTurnRequest__Output } from '../../../verdor/core/v1/ComputerPrepareTurnRequest';
import type { ComputerStartTurnRequest as _verdor_core_v1_ComputerStartTurnRequest, ComputerStartTurnRequest__Output as _verdor_core_v1_ComputerStartTurnRequest__Output } from '../../../verdor/core/v1/ComputerStartTurnRequest';
import type { ComputerLeaseStateUpdate as _verdor_core_v1_ComputerLeaseStateUpdate, ComputerLeaseStateUpdate__Output as _verdor_core_v1_ComputerLeaseStateUpdate__Output } from '../../../verdor/core/v1/ComputerLeaseStateUpdate';
import type { ComputerCommandResponse as _verdor_core_v1_ComputerCommandResponse, ComputerCommandResponse__Output as _verdor_core_v1_ComputerCommandResponse__Output } from '../../../verdor/core/v1/ComputerCommandResponse';

export interface ComputerClientFrame {
  'hello'?: (_verdor_core_v1_ComputerClientHello | null);
  'heartbeat'?: (_verdor_core_v1_ComputerClientHeartbeat | null);
  'prepareTurn'?: (_verdor_core_v1_ComputerPrepareTurnRequest | null);
  'startTurn'?: (_verdor_core_v1_ComputerStartTurnRequest | null);
  'leaseState'?: (_verdor_core_v1_ComputerLeaseStateUpdate | null);
  'commandResponse'?: (_verdor_core_v1_ComputerCommandResponse | null);
  'payload'?: "hello"|"heartbeat"|"prepareTurn"|"startTurn"|"leaseState"|"commandResponse";
}

export interface ComputerClientFrame__Output {
  'hello'?: (_verdor_core_v1_ComputerClientHello__Output | null);
  'heartbeat'?: (_verdor_core_v1_ComputerClientHeartbeat__Output | null);
  'prepareTurn'?: (_verdor_core_v1_ComputerPrepareTurnRequest__Output | null);
  'startTurn'?: (_verdor_core_v1_ComputerStartTurnRequest__Output | null);
  'leaseState'?: (_verdor_core_v1_ComputerLeaseStateUpdate__Output | null);
  'commandResponse'?: (_verdor_core_v1_ComputerCommandResponse__Output | null);
  'payload'?: "hello"|"heartbeat"|"prepareTurn"|"startTurn"|"leaseState"|"commandResponse";
}
