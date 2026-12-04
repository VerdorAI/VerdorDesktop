// Original file: proto/verdor/core/v1/session.proto

import type { BootstrapStepEvent as _verdor_core_v1_BootstrapStepEvent, BootstrapStepEvent__Output as _verdor_core_v1_BootstrapStepEvent__Output } from '../../../verdor/core/v1/BootstrapStepEvent';
import type { BootstrapAuthRequiredEvent as _verdor_core_v1_BootstrapAuthRequiredEvent, BootstrapAuthRequiredEvent__Output as _verdor_core_v1_BootstrapAuthRequiredEvent__Output } from '../../../verdor/core/v1/BootstrapAuthRequiredEvent';
import type { BootstrapReadyEvent as _verdor_core_v1_BootstrapReadyEvent, BootstrapReadyEvent__Output as _verdor_core_v1_BootstrapReadyEvent__Output } from '../../../verdor/core/v1/BootstrapReadyEvent';

export interface CreateSessionStreamFrame {
  'step'?: (_verdor_core_v1_BootstrapStepEvent | null);
  'authRequired'?: (_verdor_core_v1_BootstrapAuthRequiredEvent | null);
  'ready'?: (_verdor_core_v1_BootstrapReadyEvent | null);
  'event'?: "step"|"authRequired"|"ready";
}

export interface CreateSessionStreamFrame__Output {
  'step'?: (_verdor_core_v1_BootstrapStepEvent__Output | null);
  'authRequired'?: (_verdor_core_v1_BootstrapAuthRequiredEvent__Output | null);
  'ready'?: (_verdor_core_v1_BootstrapReadyEvent__Output | null);
  'event'?: "step"|"authRequired"|"ready";
}
