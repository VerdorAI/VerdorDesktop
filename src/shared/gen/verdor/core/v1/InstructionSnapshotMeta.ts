// Original file: proto/verdor/core/v1/common.proto

import type { InstructionSource as _verdor_core_v1_InstructionSource, InstructionSource__Output as _verdor_core_v1_InstructionSource__Output } from '../../../verdor/core/v1/InstructionSource';
import type { Long } from '@grpc/proto-loader';

export interface InstructionSnapshotMeta {
  'source'?: (_verdor_core_v1_InstructionSource);
  'path'?: (string);
  'sha256'?: (string);
  'byteSize'?: (number | string | Long);
}

export interface InstructionSnapshotMeta__Output {
  'source': (_verdor_core_v1_InstructionSource__Output);
  'path': (string);
  'sha256': (string);
  'byteSize': (string);
}
