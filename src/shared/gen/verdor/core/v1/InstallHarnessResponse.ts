// Original file: proto/verdor/core/v1/node.proto

import type { HarnessInstallStage as _verdor_core_v1_HarnessInstallStage, HarnessInstallStage__Output as _verdor_core_v1_HarnessInstallStage__Output } from '../../../verdor/core/v1/HarnessInstallStage';
import type { Long } from '@grpc/proto-loader';

export interface InstallHarnessResponse {
  'providerId'?: (string);
  'stage'?: (_verdor_core_v1_HarnessInstallStage);
  'progressPercent'?: (number);
  'downloadedBytes'?: (number | string | Long);
  'totalBytes'?: (number | string | Long);
  'targetVersion'?: (string);
  'message'?: (string);
  'errorCode'?: (string);
}

export interface InstallHarnessResponse__Output {
  'providerId': (string);
  'stage': (_verdor_core_v1_HarnessInstallStage__Output);
  'progressPercent': (number);
  'downloadedBytes': (string);
  'totalBytes': (string);
  'targetVersion': (string);
  'message': (string);
  'errorCode': (string);
}
