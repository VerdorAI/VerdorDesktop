// Original file: proto/verdor/core/v1/notice.proto


export interface DaemonStatusNotice {
  'daemonEpoch'?: (string);
  'level'?: (string);
  'message'?: (string);
  'errorReason'?: (string);
  'errorMetadata'?: ({[key: string]: string});
}

export interface DaemonStatusNotice__Output {
  'daemonEpoch': (string);
  'level': (string);
  'message': (string);
  'errorReason': (string);
  'errorMetadata': ({[key: string]: string});
}
