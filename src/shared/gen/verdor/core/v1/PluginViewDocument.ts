// Original file: proto/verdor/core/v1/plugin.proto

import type { PluginViewNode as _verdor_core_v1_PluginViewNode, PluginViewNode__Output as _verdor_core_v1_PluginViewNode__Output } from '../../../verdor/core/v1/PluginViewNode';
import type { PluginWindowSummary as _verdor_core_v1_PluginWindowSummary, PluginWindowSummary__Output as _verdor_core_v1_PluginWindowSummary__Output } from '../../../verdor/core/v1/PluginWindowSummary';
import type { Long } from '@grpc/proto-loader';

export interface PluginViewDocument {
  'viewId'?: (string);
  'layoutHash'?: (string);
  'dataRev'?: (number | string | Long);
  'title'?: (string);
  'subtitle'?: (string);
  'stateJson'?: (string);
  'root'?: (_verdor_core_v1_PluginViewNode | null);
  'footerActions'?: (_verdor_core_v1_PluginViewNode)[];
  'chromeMode'?: (string);
  'staleAfterMs'?: (number);
  'revalidatingHint'?: (boolean);
  'windowSummary'?: (_verdor_core_v1_PluginWindowSummary | null);
}

export interface PluginViewDocument__Output {
  'viewId': (string);
  'layoutHash': (string);
  'dataRev': (string);
  'title': (string);
  'subtitle': (string);
  'stateJson': (string);
  'root': (_verdor_core_v1_PluginViewNode__Output | null);
  'footerActions': (_verdor_core_v1_PluginViewNode__Output)[];
  'chromeMode': (string);
  'staleAfterMs': (number);
  'revalidatingHint': (boolean);
  'windowSummary': (_verdor_core_v1_PluginWindowSummary__Output | null);
}
