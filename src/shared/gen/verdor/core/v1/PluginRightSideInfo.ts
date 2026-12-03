// Original file: proto/verdor/core/v1/plugin.proto


export interface PluginRightSideInfo {
  'register'?: (boolean);
  'title'?: (string);
  'icon'?: (string);
  'uiMode'?: (string);
  'entry'?: (string);
  'sheetEnabled'?: (boolean);
  'sheetPolicy'?: (string);
  'defaultWidthRatio'?: (number | string);
  'mobileFallback'?: (string);
  'tuiFallback'?: (string);
}

export interface PluginRightSideInfo__Output {
  'register': (boolean);
  'title': (string);
  'icon': (string);
  'uiMode': (string);
  'entry': (string);
  'sheetEnabled': (boolean);
  'sheetPolicy': (string);
  'defaultWidthRatio': (number);
  'mobileFallback': (string);
  'tuiFallback': (string);
}
