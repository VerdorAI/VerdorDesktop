// Original file: proto/verdor/core/v1/session.proto

import type { TagOrigin as _verdor_core_v1_TagOrigin, TagOrigin__Output as _verdor_core_v1_TagOrigin__Output } from '../../../verdor/core/v1/TagOrigin';
import type { Long } from '@grpc/proto-loader';

export interface SessionTagBinding {
  'tagId'?: (string);
  'name'?: (string);
  'icon'?: (string);
  'colorToken'?: (string);
  'origin'?: (_verdor_core_v1_TagOrigin);
  'taggedByModel'?: (string);
  'reason'?: (string);
  'createdUnixMs'?: (number | string | Long);
}

export interface SessionTagBinding__Output {
  'tagId': (string);
  'name': (string);
  'icon': (string);
  'colorToken': (string);
  'origin': (_verdor_core_v1_TagOrigin__Output);
  'taggedByModel': (string);
  'reason': (string);
  'createdUnixMs': (string);
}
