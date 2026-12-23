// Original file: proto/verdor/core/v1/background.proto

import type { BackgroundTaskSummary as _verdor_core_v1_BackgroundTaskSummary, BackgroundTaskSummary__Output as _verdor_core_v1_BackgroundTaskSummary__Output } from '../../../verdor/core/v1/BackgroundTaskSummary';
import type { TaskTimelineEvent as _verdor_core_v1_TaskTimelineEvent, TaskTimelineEvent__Output as _verdor_core_v1_TaskTimelineEvent__Output } from '../../../verdor/core/v1/TaskTimelineEvent';
import type { Long } from '@grpc/proto-loader';

export interface GetBackgroundTaskHistoryResponse {
  'task'?: (_verdor_core_v1_BackgroundTaskSummary | null);
  'logChunk'?: (Buffer | Uint8Array | string);
  'startOffset'?: (number | string | Long);
  'endOffset'?: (number | string | Long);
  'earliestAvailableOffset'?: (number | string | Long);
  'hasMoreBefore'?: (boolean);
  'events'?: (_verdor_core_v1_TaskTimelineEvent)[];
}

export interface GetBackgroundTaskHistoryResponse__Output {
  'task': (_verdor_core_v1_BackgroundTaskSummary__Output | null);
  'logChunk': (Buffer);
  'startOffset': (string);
  'endOffset': (string);
  'earliestAvailableOffset': (string);
  'hasMoreBefore': (boolean);
  'events': (_verdor_core_v1_TaskTimelineEvent__Output)[];
}
