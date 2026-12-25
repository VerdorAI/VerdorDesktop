// Original file: proto/verdor/core/v1/plugin.proto


export interface QueryPluginDataResponse {
  'notModified'?: (boolean);
  'etag'?: (string);
  'payloadJson'?: (string);
  'staleAfterMs'?: (number);
  'errorReason'?: (string);
  'errorMetadata'?: ({[key: string]: string});
}

export interface QueryPluginDataResponse__Output {
  'notModified': (boolean);
  'etag': (string);
  'payloadJson': (string);
  'staleAfterMs': (number);
  'errorReason': (string);
  'errorMetadata': ({[key: string]: string});
}
