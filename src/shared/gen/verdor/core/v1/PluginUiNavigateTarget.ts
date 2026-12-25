// Original file: proto/verdor/core/v1/plugin.proto


export interface PluginUiNavigateTarget {
  'module'?: (string);
  'mountId'?: (string);
  'relativePath'?: (string);
  'line'?: (number);
  'staged'?: (boolean);
}

export interface PluginUiNavigateTarget__Output {
  'module': (string);
  'mountId': (string);
  'relativePath': (string);
  'line': (number);
  'staged': (boolean);
}
