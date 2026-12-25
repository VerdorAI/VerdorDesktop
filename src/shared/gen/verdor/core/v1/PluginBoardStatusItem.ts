// Original file: proto/verdor/core/v1/plugin.proto

import type { Long } from '@grpc/proto-loader';

export interface PluginBoardStatusItem {
  'pluginId'?: (string);
  'id'?: (string);
  'label'?: (string);
  'value'?: (string);
  'tone'?: (string);
  'detail'?: (string);
  'actionId'?: (string);
  'pluginDisplayName'?: (string);
  'lifecycle'?: (string);
  'trackSource'?: (string);
  'canonicalUrl'?: (string);
  'openViewId'?: (string);
  'openSheet'?: (boolean);
  'removable'?: (boolean);
  'icon'?: (string);
  'updatedUnixMs'?: (number | string | Long);
}

export interface PluginBoardStatusItem__Output {
  'pluginId': (string);
  'id': (string);
  'label': (string);
  'value': (string);
  'tone': (string);
  'detail': (string);
  'actionId': (string);
  'pluginDisplayName': (string);
  'lifecycle': (string);
  'trackSource': (string);
  'canonicalUrl': (string);
  'openViewId': (string);
  'openSheet': (boolean);
  'removable': (boolean);
  'icon': (string);
  'updatedUnixMs': (string);
}
