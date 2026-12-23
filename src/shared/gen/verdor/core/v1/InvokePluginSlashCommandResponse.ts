// Original file: proto/verdor/core/v1/plugin.proto


export interface InvokePluginSlashCommandResponse {
  'ok'?: (boolean);
  'outputMarkdown'?: (string);
  'composeQuote'?: (string);
  'errorMessage'?: (string);
  'errorReason'?: (string);
  'errorMetadata'?: ({[key: string]: string});
}

export interface InvokePluginSlashCommandResponse__Output {
  'ok': (boolean);
  'outputMarkdown': (string);
  'composeQuote': (string);
  'errorMessage': (string);
  'errorReason': (string);
  'errorMetadata': ({[key: string]: string});
}
