// Original file: proto/verdor/core/v1/config.proto


export interface UpsertMcpServerRequest {
  'name'?: (string);
  'transport'?: (string);
  'command'?: (string);
  'args'?: (string)[];
  'cwd'?: (string);
  'url'?: (string);
  'headers'?: ({[key: string]: string});
  'env'?: ({[key: string]: string});
  'unsetEnvKeys'?: (string)[];
  'unsetHeaderKeys'?: (string)[];
  'startupTimeoutSec'?: (number);
  'toolTimeoutSec'?: (number);
  'enabled'?: (boolean);
}

export interface UpsertMcpServerRequest__Output {
  'name': (string);
  'transport': (string);
  'command': (string);
  'args': (string)[];
  'cwd': (string);
  'url': (string);
  'headers': ({[key: string]: string});
  'env': ({[key: string]: string});
  'unsetEnvKeys': (string)[];
  'unsetHeaderKeys': (string)[];
  'startupTimeoutSec': (number);
  'toolTimeoutSec': (number);
  'enabled': (boolean);
}
