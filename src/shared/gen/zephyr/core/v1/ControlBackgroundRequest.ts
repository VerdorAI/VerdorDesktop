// Original file: proto/zephyr/core/v1/background.proto

import type { WritePtyInputAction as _zephyr_core_v1_WritePtyInputAction, WritePtyInputAction__Output as _zephyr_core_v1_WritePtyInputAction__Output } from '../../../zephyr/core/v1/WritePtyInputAction';
import type { ResizePtyAction as _zephyr_core_v1_ResizePtyAction, ResizePtyAction__Output as _zephyr_core_v1_ResizePtyAction__Output } from '../../../zephyr/core/v1/ResizePtyAction';
import type { ClaimViewportAction as _zephyr_core_v1_ClaimViewportAction, ClaimViewportAction__Output as _zephyr_core_v1_ClaimViewportAction__Output } from '../../../zephyr/core/v1/ClaimViewportAction';
import type { KillTaskAction as _zephyr_core_v1_KillTaskAction, KillTaskAction__Output as _zephyr_core_v1_KillTaskAction__Output } from '../../../zephyr/core/v1/KillTaskAction';

export interface ControlBackgroundRequest {
  'taskId'?: (string);
  'writePtyInput'?: (_zephyr_core_v1_WritePtyInputAction | null);
  'resizePty'?: (_zephyr_core_v1_ResizePtyAction | null);
  'claimViewport'?: (_zephyr_core_v1_ClaimViewportAction | null);
  'killTask'?: (_zephyr_core_v1_KillTaskAction | null);
  'action'?: "writePtyInput"|"resizePty"|"claimViewport"|"killTask";
}

export interface ControlBackgroundRequest__Output {
  'taskId': (string);
  'writePtyInput'?: (_zephyr_core_v1_WritePtyInputAction__Output | null);
  'resizePty'?: (_zephyr_core_v1_ResizePtyAction__Output | null);
  'claimViewport'?: (_zephyr_core_v1_ClaimViewportAction__Output | null);
  'killTask'?: (_zephyr_core_v1_KillTaskAction__Output | null);
  'action'?: "writePtyInput"|"resizePty"|"claimViewport"|"killTask";
}
