// Original file: proto/verdor/core/v1/notice.proto

import type { DiscoveredWorktreeItem as _verdor_core_v1_DiscoveredWorktreeItem, DiscoveredWorktreeItem__Output as _verdor_core_v1_DiscoveredWorktreeItem__Output } from '../../../verdor/core/v1/DiscoveredWorktreeItem';

export interface WorktreeDiscoveredNotice {
  'projectId'?: (string);
  'sessionIds'?: (string)[];
  'item'?: (_verdor_core_v1_DiscoveredWorktreeItem | null);
  'autoAttached'?: (boolean);
}

export interface WorktreeDiscoveredNotice__Output {
  'projectId': (string);
  'sessionIds': (string)[];
  'item': (_verdor_core_v1_DiscoveredWorktreeItem__Output | null);
  'autoAttached': (boolean);
}
