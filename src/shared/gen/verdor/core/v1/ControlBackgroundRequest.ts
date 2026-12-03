// Original file: proto/verdor/core/v1/background.proto

import type { WritePtyInputAction as _verdor_core_v1_WritePtyInputAction, WritePtyInputAction__Output as _verdor_core_v1_WritePtyInputAction__Output } from '../../../verdor/core/v1/WritePtyInputAction';
import type { ResizePtyAction as _verdor_core_v1_ResizePtyAction, ResizePtyAction__Output as _verdor_core_v1_ResizePtyAction__Output } from '../../../verdor/core/v1/ResizePtyAction';
import type { ClaimViewportAction as _verdor_core_v1_ClaimViewportAction, ClaimViewportAction__Output as _verdor_core_v1_ClaimViewportAction__Output } from '../../../verdor/core/v1/ClaimViewportAction';
import type { KillTaskAction as _verdor_core_v1_KillTaskAction, KillTaskAction__Output as _verdor_core_v1_KillTaskAction__Output } from '../../../verdor/core/v1/KillTaskAction';

export interface ControlBackgroundRequest {
  'taskId'?: (string);
  'writePtyInput'?: (_verdor_core_v1_WritePtyInputAction | null);
  'resizePty'?: (_verdor_core_v1_ResizePtyAction | null);
  'claimViewport'?: (_verdor_core_v1_ClaimViewportAction | null);
  'killTask'?: (_verdor_core_v1_KillTaskAction | null);
  'action'?: "writePtyInput"|"resizePty"|"claimViewport"|"killTask";
}

export interface ControlBackgroundRequest__Output {
  'taskId': (string);
  'writePtyInput'?: (_verdor_core_v1_WritePtyInputAction__Output | null);
  'resizePty'?: (_verdor_core_v1_ResizePtyAction__Output | null);
  'claimViewport'?: (_verdor_core_v1_ClaimViewportAction__Output | null);
  'killTask'?: (_verdor_core_v1_KillTaskAction__Output | null);
  'action'?: "writePtyInput"|"resizePty"|"claimViewport"|"killTask";
}
