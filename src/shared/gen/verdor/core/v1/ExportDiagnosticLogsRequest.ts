// Original file: proto/verdor/core/v1/config.proto

import type { Long } from '@grpc/proto-loader';

export interface ExportDiagnosticLogsRequest {
  'sinceUnixMs'?: (number | string | Long);
  'maxTotalBytes'?: (number);
  'includePluginLogs'?: (boolean);
  'includeDiagnostics'?: (boolean);
  'maskHomeDir'?: (boolean);
}

export interface ExportDiagnosticLogsRequest__Output {
  'sinceUnixMs': (string);
  'maxTotalBytes': (number);
  'includePluginLogs': (boolean);
  'includeDiagnostics': (boolean);
  'maskHomeDir': (boolean);
}
