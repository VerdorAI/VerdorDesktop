// Original file: proto/verdor/core/v1/native_tool.proto

import type { Long } from '@grpc/proto-loader';

export interface SkillToolDetail {
  'action'?: (string);
  'skillName'?: (string);
  'skillCount'?: (number);
  'contentBytes'?: (number | string | Long);
}

export interface SkillToolDetail__Output {
  'action': (string);
  'skillName': (string);
  'skillCount': (number);
  'contentBytes': (string);
}
