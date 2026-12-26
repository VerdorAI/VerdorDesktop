// Original file: proto/verdor/core/v1/config.proto

import type { McpToolSummary as _verdor_core_v1_McpToolSummary, McpToolSummary__Output as _verdor_core_v1_McpToolSummary__Output } from '../../../verdor/core/v1/McpToolSummary';

export interface McpServerSummary {
  'name'?: (string);
  'transport'?: (string);
  'target'?: (string);
  'connected'?: (boolean);
  'toolCount'?: (number);
  'lastError'?: (string);
  'enabled'?: (boolean);
  'status'?: (string);
  'originKind'?: (string);
  'sourcePluginId'?: (string);
  'tools'?: (_verdor_core_v1_McpToolSummary)[];
  'originEcosystem'?: (string);
  'originScope'?: (string);
  'readonlyExternal'?: (boolean);
  'approvalState'?: (string);
  'originKey'?: (string);
  'sourceSha256'?: (string);
  'shadowedEcosystems'?: (string)[];
}

export interface McpServerSummary__Output {
  'name': (string);
  'transport': (string);
  'target': (string);
  'connected': (boolean);
  'toolCount': (number);
  'lastError': (string);
  'enabled': (boolean);
  'status': (string);
  'originKind': (string);
  'sourcePluginId': (string);
  'tools': (_verdor_core_v1_McpToolSummary__Output)[];
  'originEcosystem': (string);
  'originScope': (string);
  'readonlyExternal': (boolean);
  'approvalState': (string);
  'originKey': (string);
  'sourceSha256': (string);
  'shadowedEcosystems': (string)[];
}
