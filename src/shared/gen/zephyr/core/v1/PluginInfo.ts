// Original file: proto/zephyr/core/v1/plugin.proto

import type { PluginSourceKind as _zephyr_core_v1_PluginSourceKind, PluginSourceKind__Output as _zephyr_core_v1_PluginSourceKind__Output } from '../../../zephyr/core/v1/PluginSourceKind';
import type { PluginRuntimeKind as _zephyr_core_v1_PluginRuntimeKind, PluginRuntimeKind__Output as _zephyr_core_v1_PluginRuntimeKind__Output } from '../../../zephyr/core/v1/PluginRuntimeKind';
import type { PluginLifecycleState as _zephyr_core_v1_PluginLifecycleState, PluginLifecycleState__Output as _zephyr_core_v1_PluginLifecycleState__Output } from '../../../zephyr/core/v1/PluginLifecycleState';
import type { PluginRightSideInfo as _zephyr_core_v1_PluginRightSideInfo, PluginRightSideInfo__Output as _zephyr_core_v1_PluginRightSideInfo__Output } from '../../../zephyr/core/v1/PluginRightSideInfo';
import type { PluginToolInfo as _zephyr_core_v1_PluginToolInfo, PluginToolInfo__Output as _zephyr_core_v1_PluginToolInfo__Output } from '../../../zephyr/core/v1/PluginToolInfo';
import type { PluginLinkRuleInfo as _zephyr_core_v1_PluginLinkRuleInfo, PluginLinkRuleInfo__Output as _zephyr_core_v1_PluginLinkRuleInfo__Output } from '../../../zephyr/core/v1/PluginLinkRuleInfo';

export interface PluginInfo {
  'pluginId'?: (string);
  'displayName'?: (string);
  'version'?: (string);
  'description'?: (string);
  'source'?: (_zephyr_core_v1_PluginSourceKind);
  'workspaceRoot'?: (string);
  'runtimeKind'?: (_zephyr_core_v1_PluginRuntimeKind);
  'state'?: (_zephyr_core_v1_PluginLifecycleState);
  'trusted'?: (boolean);
  'enabled'?: (boolean);
  'manifestHash'?: (string);
  'lastError'?: (string);
  'abilitiesProvides'?: (string)[];
  'abilitiesUses'?: (string)[];
  'permissions'?: (string)[];
  'grantedPermissions'?: (string)[];
  'rightSide'?: (_zephyr_core_v1_PluginRightSideInfo | null);
  'tools'?: (_zephyr_core_v1_PluginToolInfo)[];
  'links'?: (_zephyr_core_v1_PluginLinkRuleInfo)[];
}

export interface PluginInfo__Output {
  'pluginId': (string);
  'displayName': (string);
  'version': (string);
  'description': (string);
  'source': (_zephyr_core_v1_PluginSourceKind__Output);
  'workspaceRoot': (string);
  'runtimeKind': (_zephyr_core_v1_PluginRuntimeKind__Output);
  'state': (_zephyr_core_v1_PluginLifecycleState__Output);
  'trusted': (boolean);
  'enabled': (boolean);
  'manifestHash': (string);
  'lastError': (string);
  'abilitiesProvides': (string)[];
  'abilitiesUses': (string)[];
  'permissions': (string)[];
  'grantedPermissions': (string)[];
  'rightSide': (_zephyr_core_v1_PluginRightSideInfo__Output | null);
  'tools': (_zephyr_core_v1_PluginToolInfo__Output)[];
  'links': (_zephyr_core_v1_PluginLinkRuleInfo__Output)[];
}
