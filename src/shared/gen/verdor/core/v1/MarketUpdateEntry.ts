// Original file: proto/verdor/core/v1/plugin.proto


export interface MarketUpdateEntry {
  'pluginId'?: (string);
  'sourceId'?: (string);
  'listingId'?: (string);
  'installedVersion'?: (string);
  'latestVersion'?: (string);
  'updateAvailable'?: (boolean);
  'yanked'?: (boolean);
  'advisorySeverity'?: (string);
  'advisoryReason'?: (string);
}

export interface MarketUpdateEntry__Output {
  'pluginId': (string);
  'sourceId': (string);
  'listingId': (string);
  'installedVersion': (string);
  'latestVersion': (string);
  'updateAvailable': (boolean);
  'yanked': (boolean);
  'advisorySeverity': (string);
  'advisoryReason': (string);
}
