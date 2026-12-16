// Original file: proto/verdor/core/v1/computer.proto


export interface ComputerCapabilities {
  'platform'?: (string);
  'arch'?: (string);
  'sessionType'?: (string);
  'helperVersion'?: (string);
  'semanticRead'?: (boolean);
  'semanticWrite'?: (boolean);
  'singleWindowImage'?: (boolean);
  'overlayPositioning'?: (boolean);
  'independentStopReady'?: (boolean);
  'humanInputDetection'?: (boolean);
  'missingRequirements'?: (string)[];
  'signingSubject'?: (string);
}

export interface ComputerCapabilities__Output {
  'platform': (string);
  'arch': (string);
  'sessionType': (string);
  'helperVersion': (string);
  'semanticRead': (boolean);
  'semanticWrite': (boolean);
  'singleWindowImage': (boolean);
  'overlayPositioning': (boolean);
  'independentStopReady': (boolean);
  'humanInputDetection': (boolean);
  'missingRequirements': (string)[];
  'signingSubject': (string);
}
