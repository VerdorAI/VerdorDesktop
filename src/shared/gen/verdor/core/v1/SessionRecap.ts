// Original file: proto/verdor/core/v1/session.proto

import type { SessionRecapTagChange as _verdor_core_v1_SessionRecapTagChange, SessionRecapTagChange__Output as _verdor_core_v1_SessionRecapTagChange__Output } from '../../../verdor/core/v1/SessionRecapTagChange';
import type { Long } from '@grpc/proto-loader';

export interface SessionRecap {
  'throughTurnId'?: (string);
  'throughSeq'?: (number | string | Long);
  'generatedUnixMs'?: (number | string | Long);
  'partial'?: (boolean);
  'done'?: (string)[];
  'next'?: (string)[];
  'blockers'?: (string)[];
  'nextActions'?: (string)[];
  'appliedTagChanges'?: (_verdor_core_v1_SessionRecapTagChange)[];
}

export interface SessionRecap__Output {
  'throughTurnId': (string);
  'throughSeq': (string);
  'generatedUnixMs': (string);
  'partial': (boolean);
  'done': (string)[];
  'next': (string)[];
  'blockers': (string)[];
  'nextActions': (string)[];
  'appliedTagChanges': (_verdor_core_v1_SessionRecapTagChange__Output)[];
}
