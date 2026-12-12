// Original file: proto/verdor/core/v1/plugin.proto


export interface InstallMarketItemRequest {
  'sourceId'?: (string);
  'listingId'?: (string);
  'version'?: (string);
  'pluginId'?: (string);
  'expectedSha256'?: (string);
  'approvedPermissions'?: (string)[];
  'approveExecution'?: (boolean);
  'envValues'?: ({[key: string]: string});
  'overwriteExisting'?: (boolean);
}

export interface InstallMarketItemRequest__Output {
  'sourceId': (string);
  'listingId': (string);
  'version': (string);
  'pluginId': (string);
  'expectedSha256': (string);
  'approvedPermissions': (string)[];
  'approveExecution': (boolean);
  'envValues': ({[key: string]: string});
  'overwriteExisting': (boolean);
}
