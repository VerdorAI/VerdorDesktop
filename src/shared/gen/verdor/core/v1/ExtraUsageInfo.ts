// Original file: proto/verdor/core/v1/usage.proto


export interface ExtraUsageInfo {
  'enabled'?: (boolean);
  'usedAmount'?: (number | string);
  'limitAmount'?: (number | string);
  'currency'?: (string);
  'remainingCredits'?: (number | string);
}

export interface ExtraUsageInfo__Output {
  'enabled': (boolean);
  'usedAmount': (number);
  'limitAmount': (number);
  'currency': (string);
  'remainingCredits': (number);
}
