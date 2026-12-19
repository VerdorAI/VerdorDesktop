// Original file: proto/verdor/core/v1/automation.proto

import type { Long } from '@grpc/proto-loader';

export interface PreviewAutomationScheduleResponse {
  'valid'?: (boolean);
  'errorMessage'?: (string);
  'upcomingUnixMs'?: (number | string | Long)[];
  'timezoneOffsets'?: (string)[];
}

export interface PreviewAutomationScheduleResponse__Output {
  'valid': (boolean);
  'errorMessage': (string);
  'upcomingUnixMs': (string)[];
  'timezoneOffsets': (string)[];
}
