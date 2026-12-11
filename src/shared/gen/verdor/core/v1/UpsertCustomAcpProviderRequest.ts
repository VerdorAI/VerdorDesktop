// Original file: proto/verdor/core/v1/config.proto


export interface UpsertCustomAcpProviderRequest {
  'slug'?: (string);
  'displayName'?: (string);
  'command'?: (string);
  'args'?: (string)[];
  'env'?: ({[key: string]: string});
  'unsetEnvKeys'?: (string)[];
  'allowMultiplexing'?: (boolean);
  'enabled'?: (boolean);
}

export interface UpsertCustomAcpProviderRequest__Output {
  'slug': (string);
  'displayName': (string);
  'command': (string);
  'args': (string)[];
  'env': ({[key: string]: string});
  'unsetEnvKeys': (string)[];
  'allowMultiplexing': (boolean);
  'enabled': (boolean);
}
