// Original file: proto/verdor/core/v1/plugin.proto


export interface MarketListingSummary {
  'sourceId'?: (string);
  'listingId'?: (string);
  'section'?: (string);
  'kind'?: (string);
  'displayName'?: (string);
  'summary'?: (string);
  'author'?: (string);
  'categories'?: (string)[];
  'tags'?: (string)[];
  'trustTier'?: (string);
  'verificationBadge'?: (string);
  'latestVersion'?: (string);
  'iconUrl'?: (string);
  'installed'?: (boolean);
  'installedPluginId'?: (string);
  'installedVersion'?: (string);
  'updateAvailable'?: (boolean);
  'yanked'?: (boolean);
  'compatOk'?: (boolean);
  'compatNote'?: (string);
  'updatedAt'?: (string);
  'quickInstallable'?: (boolean);
  'providesSummary'?: (string);
  'ecosystem'?: (string);
  'marketplaceName'?: (string);
  'skillCount'?: (number);
  'mcpCount'?: (number);
  'commandCount'?: (number);
  'agentCount'?: (number);
  'hookCount'?: (number);
}

export interface MarketListingSummary__Output {
  'sourceId': (string);
  'listingId': (string);
  'section': (string);
  'kind': (string);
  'displayName': (string);
  'summary': (string);
  'author': (string);
  'categories': (string)[];
  'tags': (string)[];
  'trustTier': (string);
  'verificationBadge': (string);
  'latestVersion': (string);
  'iconUrl': (string);
  'installed': (boolean);
  'installedPluginId': (string);
  'installedVersion': (string);
  'updateAvailable': (boolean);
  'yanked': (boolean);
  'compatOk': (boolean);
  'compatNote': (string);
  'updatedAt': (string);
  'quickInstallable': (boolean);
  'providesSummary': (string);
  'ecosystem': (string);
  'marketplaceName': (string);
  'skillCount': (number);
  'mcpCount': (number);
  'commandCount': (number);
  'agentCount': (number);
  'hookCount': (number);
}
