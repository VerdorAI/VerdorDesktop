// Original file: proto/verdor/core/v1/session.proto

import type { Long } from '@grpc/proto-loader';

export interface SessionRecap {
  'throughTurnId'?: (string);
  'throughSeq'?: (number | string | Long);
  'generatedUnixMs'?: (number | string | Long);
  'partial'?: (boolean);
  'done'?: (string)[];
  'next'?: (string)[];
  'blockers'?: (string)[];
}

export interface SessionRecap__Output {
  'throughTurnId': (string);
  'throughSeq': (string);
  'generatedUnixMs': (string);
  'partial': (boolean);
  'done': (string)[];
  'next': (string)[];
  'blockers': (string)[];
}
