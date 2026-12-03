// Original file: proto/verdor/core/v1/project.proto

import type { PathTranslateDirection as _verdor_core_v1_PathTranslateDirection, PathTranslateDirection__Output as _verdor_core_v1_PathTranslateDirection__Output } from '../../../verdor/core/v1/PathTranslateDirection';
import type { Long } from '@grpc/proto-loader';

export interface TranslateProjectPathsRequest {
  'projectId'?: (string);
  'direction'?: (_verdor_core_v1_PathTranslateDirection);
  'paths'?: (string)[];
  'atUnixMs'?: (number | string | Long);
}

export interface TranslateProjectPathsRequest__Output {
  'projectId': (string);
  'direction': (_verdor_core_v1_PathTranslateDirection__Output);
  'paths': (string)[];
  'atUnixMs': (string);
}
