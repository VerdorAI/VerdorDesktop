// Original file: proto/zephyr/core/v1/notice.proto

import type { NoticeHeartbeat as _zephyr_core_v1_NoticeHeartbeat, NoticeHeartbeat__Output as _zephyr_core_v1_NoticeHeartbeat__Output } from '../../../zephyr/core/v1/NoticeHeartbeat';
import type { SessionChangedNotice as _zephyr_core_v1_SessionChangedNotice, SessionChangedNotice__Output as _zephyr_core_v1_SessionChangedNotice__Output } from '../../../zephyr/core/v1/SessionChangedNotice';
import type { ApprovalPendingNotice as _zephyr_core_v1_ApprovalPendingNotice, ApprovalPendingNotice__Output as _zephyr_core_v1_ApprovalPendingNotice__Output } from '../../../zephyr/core/v1/ApprovalPendingNotice';
import type { ApprovalResolvedNotice as _zephyr_core_v1_ApprovalResolvedNotice, ApprovalResolvedNotice__Output as _zephyr_core_v1_ApprovalResolvedNotice__Output } from '../../../zephyr/core/v1/ApprovalResolvedNotice';
import type { BackgroundTaskNotice as _zephyr_core_v1_BackgroundTaskNotice, BackgroundTaskNotice__Output as _zephyr_core_v1_BackgroundTaskNotice__Output } from '../../../zephyr/core/v1/BackgroundTaskNotice';
import type { DaemonStatusNotice as _zephyr_core_v1_DaemonStatusNotice, DaemonStatusNotice__Output as _zephyr_core_v1_DaemonStatusNotice__Output } from '../../../zephyr/core/v1/DaemonStatusNotice';
import type { PluginStateChangedNotice as _zephyr_core_v1_PluginStateChangedNotice, PluginStateChangedNotice__Output as _zephyr_core_v1_PluginStateChangedNotice__Output } from '../../../zephyr/core/v1/PluginStateChangedNotice';
import type { PluginUiEffectNotice as _zephyr_core_v1_PluginUiEffectNotice, PluginUiEffectNotice__Output as _zephyr_core_v1_PluginUiEffectNotice__Output } from '../../../zephyr/core/v1/PluginUiEffectNotice';
import type { PluginViewPatchedNotice as _zephyr_core_v1_PluginViewPatchedNotice, PluginViewPatchedNotice__Output as _zephyr_core_v1_PluginViewPatchedNotice__Output } from '../../../zephyr/core/v1/PluginViewPatchedNotice';
import type { Long } from '@grpc/proto-loader';

export interface NoticeFrame {
  'noticeId'?: (number | string | Long);
  'timestampUnixMs'?: (number | string | Long);
  'heartbeat'?: (_zephyr_core_v1_NoticeHeartbeat | null);
  'sessionChanged'?: (_zephyr_core_v1_SessionChangedNotice | null);
  'approvalPending'?: (_zephyr_core_v1_ApprovalPendingNotice | null);
  'approvalResolved'?: (_zephyr_core_v1_ApprovalResolvedNotice | null);
  'backgroundTask'?: (_zephyr_core_v1_BackgroundTaskNotice | null);
  'daemonStatus'?: (_zephyr_core_v1_DaemonStatusNotice | null);
  'pluginStateChanged'?: (_zephyr_core_v1_PluginStateChangedNotice | null);
  'pluginUiEffect'?: (_zephyr_core_v1_PluginUiEffectNotice | null);
  'pluginViewPatched'?: (_zephyr_core_v1_PluginViewPatchedNotice | null);
  'payload'?: "heartbeat"|"sessionChanged"|"approvalPending"|"approvalResolved"|"backgroundTask"|"daemonStatus"|"pluginStateChanged"|"pluginUiEffect"|"pluginViewPatched";
}

export interface NoticeFrame__Output {
  'noticeId': (string);
  'timestampUnixMs': (string);
  'heartbeat'?: (_zephyr_core_v1_NoticeHeartbeat__Output | null);
  'sessionChanged'?: (_zephyr_core_v1_SessionChangedNotice__Output | null);
  'approvalPending'?: (_zephyr_core_v1_ApprovalPendingNotice__Output | null);
  'approvalResolved'?: (_zephyr_core_v1_ApprovalResolvedNotice__Output | null);
  'backgroundTask'?: (_zephyr_core_v1_BackgroundTaskNotice__Output | null);
  'daemonStatus'?: (_zephyr_core_v1_DaemonStatusNotice__Output | null);
  'pluginStateChanged'?: (_zephyr_core_v1_PluginStateChangedNotice__Output | null);
  'pluginUiEffect'?: (_zephyr_core_v1_PluginUiEffectNotice__Output | null);
  'pluginViewPatched'?: (_zephyr_core_v1_PluginViewPatchedNotice__Output | null);
  'payload'?: "heartbeat"|"sessionChanged"|"approvalPending"|"approvalResolved"|"backgroundTask"|"daemonStatus"|"pluginStateChanged"|"pluginUiEffect"|"pluginViewPatched";
}
