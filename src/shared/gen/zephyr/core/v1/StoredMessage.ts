// Original file: proto/zephyr/core/v1/session.proto

import type { MessageRole as _zephyr_core_v1_MessageRole, MessageRole__Output as _zephyr_core_v1_MessageRole__Output } from '../../../zephyr/core/v1/MessageRole';
import type { ContentBlock as _zephyr_core_v1_ContentBlock, ContentBlock__Output as _zephyr_core_v1_ContentBlock__Output } from '../../../zephyr/core/v1/ContentBlock';
import type { Long } from '@grpc/proto-loader';

export interface StoredMessage {
  'messageId'?: (string);
  'sessionId'?: (string);
  'turnId'?: (string);
  'role'?: (_zephyr_core_v1_MessageRole);
  'blocks'?: (_zephyr_core_v1_ContentBlock)[];
  'seq'?: (number | string | Long);
  'createdUnixMs'?: (number | string | Long);
}

export interface StoredMessage__Output {
  'messageId': (string);
  'sessionId': (string);
  'turnId': (string);
  'role': (_zephyr_core_v1_MessageRole__Output);
  'blocks': (_zephyr_core_v1_ContentBlock__Output)[];
  'seq': (string);
  'createdUnixMs': (string);
}
