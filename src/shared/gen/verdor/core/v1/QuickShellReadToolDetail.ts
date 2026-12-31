// Original file: proto/verdor/core/v1/native_tool.proto


export interface QuickShellReadToolDetail {
  'taskId'?: (string);
  'commandSummary'?: (string);
  'startLine'?: (number);
  'endLine'?: (number);
  'totalLines'?: (number);
  'grepQuery'?: (string);
  'returnedBytes'?: (number);
  'truncated'?: (boolean);
}

export interface QuickShellReadToolDetail__Output {
  'taskId': (string);
  'commandSummary': (string);
  'startLine': (number);
  'endLine': (number);
  'totalLines': (number);
  'grepQuery': (string);
  'returnedBytes': (number);
  'truncated': (boolean);
}
