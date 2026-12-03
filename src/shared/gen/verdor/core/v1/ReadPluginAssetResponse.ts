// Original file: proto/verdor/core/v1/plugin.proto


export interface ReadPluginAssetResponse {
  'notModified'?: (boolean);
  'contentType'?: (string);
  'etag'?: (string);
  'content'?: (Buffer | Uint8Array | string);
}

export interface ReadPluginAssetResponse__Output {
  'notModified': (boolean);
  'contentType': (string);
  'etag': (string);
  'content': (Buffer);
}
