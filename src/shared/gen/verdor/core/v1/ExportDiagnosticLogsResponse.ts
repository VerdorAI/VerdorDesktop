// Original file: proto/verdor/core/v1/config.proto

import type { DiagnosticLogFile as _verdor_core_v1_DiagnosticLogFile, DiagnosticLogFile__Output as _verdor_core_v1_DiagnosticLogFile__Output } from '../../../verdor/core/v1/DiagnosticLogFile';
import type { GetDiagnosticsResponse as _verdor_core_v1_GetDiagnosticsResponse, GetDiagnosticsResponse__Output as _verdor_core_v1_GetDiagnosticsResponse__Output } from '../../../verdor/core/v1/GetDiagnosticsResponse';
import type { Long } from '@grpc/proto-loader';

export interface ExportDiagnosticLogsResponse {
  'generatedAtUnixMs'?: (number | string | Long);
  'daemonId'?: (string);
  'daemonVersion'?: (string);
  'daemonEpoch'?: (string);
  'goos'?: (string);
  'goarch'?: (string);
  'files'?: (_verdor_core_v1_DiagnosticLogFile)[];
  'diagnostics'?: (_verdor_core_v1_GetDiagnosticsResponse | null);
  'warnings'?: (string)[];
  'totalRedactionCount'?: (number);
}

export interface ExportDiagnosticLogsResponse__Output {
  'generatedAtUnixMs': (string);
  'daemonId': (string);
  'daemonVersion': (string);
  'daemonEpoch': (string);
  'goos': (string);
  'goarch': (string);
  'files': (_verdor_core_v1_DiagnosticLogFile__Output)[];
  'diagnostics': (_verdor_core_v1_GetDiagnosticsResponse__Output | null);
  'warnings': (string)[];
  'totalRedactionCount': (number);
}
