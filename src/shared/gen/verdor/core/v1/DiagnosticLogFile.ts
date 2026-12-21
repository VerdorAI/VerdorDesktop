// Original file: proto/verdor/core/v1/config.proto

import type { Long } from '@grpc/proto-loader';

export interface DiagnosticLogFile {
  'name'?: (string);
  'content'?: (string);
  'originalBytes'?: (number | string | Long);
  'truncated'?: (boolean);
  'redactionCount'?: (number);
  'modifiedUnixMs'?: (number | string | Long);
}

export interface DiagnosticLogFile__Output {
  'name': (string);
  'content': (string);
  'originalBytes': (string);
  'truncated': (boolean);
  'redactionCount': (number);
  'modifiedUnixMs': (string);
}
