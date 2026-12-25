// Original file: proto/verdor/core/v1/plugin.proto


export interface TrackPluginBoardStatusRequest {
  'pluginId'?: (string);
  'workspaceRoot'?: (string);
  'sessionId'?: (string);
  'targetKey'?: (string);
  'canonicalUrl'?: (string);
  'ruleId'?: (string);
  'params'?: ({[key: string]: string});
  'displayHint'?: (string);
  'source'?: (string);
  'locale'?: (string);
}

export interface TrackPluginBoardStatusRequest__Output {
  'pluginId': (string);
  'workspaceRoot': (string);
  'sessionId': (string);
  'targetKey': (string);
  'canonicalUrl': (string);
  'ruleId': (string);
  'params': ({[key: string]: string});
  'displayHint': (string);
  'source': (string);
  'locale': (string);
}
