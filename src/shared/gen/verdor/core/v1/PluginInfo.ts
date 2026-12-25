// Original file: proto/verdor/core/v1/plugin.proto

import type { PluginSourceKind as _verdor_core_v1_PluginSourceKind, PluginSourceKind__Output as _verdor_core_v1_PluginSourceKind__Output } from '../../../verdor/core/v1/PluginSourceKind';
import type { PluginRuntimeKind as _verdor_core_v1_PluginRuntimeKind, PluginRuntimeKind__Output as _verdor_core_v1_PluginRuntimeKind__Output } from '../../../verdor/core/v1/PluginRuntimeKind';
import type { PluginLifecycleState as _verdor_core_v1_PluginLifecycleState, PluginLifecycleState__Output as _verdor_core_v1_PluginLifecycleState__Output } from '../../../verdor/core/v1/PluginLifecycleState';
import type { PluginRightSideInfo as _verdor_core_v1_PluginRightSideInfo, PluginRightSideInfo__Output as _verdor_core_v1_PluginRightSideInfo__Output } from '../../../verdor/core/v1/PluginRightSideInfo';
import type { PluginToolInfo as _verdor_core_v1_PluginToolInfo, PluginToolInfo__Output as _verdor_core_v1_PluginToolInfo__Output } from '../../../verdor/core/v1/PluginToolInfo';
import type { PluginLinkRuleInfo as _verdor_core_v1_PluginLinkRuleInfo, PluginLinkRuleInfo__Output as _verdor_core_v1_PluginLinkRuleInfo__Output } from '../../../verdor/core/v1/PluginLinkRuleInfo';
import type { ImportedPluginOrigin as _verdor_core_v1_ImportedPluginOrigin, ImportedPluginOrigin__Output as _verdor_core_v1_ImportedPluginOrigin__Output } from '../../../verdor/core/v1/ImportedPluginOrigin';
import type { MarketPluginOrigin as _verdor_core_v1_MarketPluginOrigin, MarketPluginOrigin__Output as _verdor_core_v1_MarketPluginOrigin__Output } from '../../../verdor/core/v1/MarketPluginOrigin';
import type { PluginSlashCommandDescriptor as _verdor_core_v1_PluginSlashCommandDescriptor, PluginSlashCommandDescriptor__Output as _verdor_core_v1_PluginSlashCommandDescriptor__Output } from '../../../verdor/core/v1/PluginSlashCommandDescriptor';
import type { PluginBundleComponent as _verdor_core_v1_PluginBundleComponent, PluginBundleComponent__Output as _verdor_core_v1_PluginBundleComponent__Output } from '../../../verdor/core/v1/PluginBundleComponent';
import type { Long } from '@grpc/proto-loader';

export interface PluginInfo {
  'pluginId'?: (string);
  'displayName'?: (string);
  'version'?: (string);
  'description'?: (string);
  'source'?: (_verdor_core_v1_PluginSourceKind);
  'workspaceRoot'?: (string);
  'runtimeKind'?: (_verdor_core_v1_PluginRuntimeKind);
  'state'?: (_verdor_core_v1_PluginLifecycleState);
  'trusted'?: (boolean);
  'enabled'?: (boolean);
  'manifestHash'?: (string);
  'lastError'?: (string);
  'abilitiesProvides'?: (string)[];
  'abilitiesUses'?: (string)[];
  'permissions'?: (string)[];
  'grantedPermissions'?: (string)[];
  'rightSide'?: (_verdor_core_v1_PluginRightSideInfo | null);
  'tools'?: (_verdor_core_v1_PluginToolInfo)[];
  'links'?: (_verdor_core_v1_PluginLinkRuleInfo)[];
  'iconAssetPath'?: (string);
  'origin'?: (_verdor_core_v1_ImportedPluginOrigin | null);
  'marketOrigin'?: (_verdor_core_v1_MarketPluginOrigin | null);
  'grantRevision'?: (number | string | Long);
  'pendingSensitivePermissions'?: (string)[];
  'requiresPermissionReview'?: (boolean);
  'slashCommands'?: (_verdor_core_v1_PluginSlashCommandDescriptor)[];
  'supportsMention'?: (boolean);
  'supportsCommitMessage'?: (boolean);
  'bundleComponents'?: (_verdor_core_v1_PluginBundleComponent)[];
  'readmeRelPath'?: (string);
  'supportsBoardTracking'?: (boolean);
}

export interface PluginInfo__Output {
  'pluginId': (string);
  'displayName': (string);
  'version': (string);
  'description': (string);
  'source': (_verdor_core_v1_PluginSourceKind__Output);
  'workspaceRoot': (string);
  'runtimeKind': (_verdor_core_v1_PluginRuntimeKind__Output);
  'state': (_verdor_core_v1_PluginLifecycleState__Output);
  'trusted': (boolean);
  'enabled': (boolean);
  'manifestHash': (string);
  'lastError': (string);
  'abilitiesProvides': (string)[];
  'abilitiesUses': (string)[];
  'permissions': (string)[];
  'grantedPermissions': (string)[];
  'rightSide': (_verdor_core_v1_PluginRightSideInfo__Output | null);
  'tools': (_verdor_core_v1_PluginToolInfo__Output)[];
  'links': (_verdor_core_v1_PluginLinkRuleInfo__Output)[];
  'iconAssetPath': (string);
  'origin': (_verdor_core_v1_ImportedPluginOrigin__Output | null);
  'marketOrigin': (_verdor_core_v1_MarketPluginOrigin__Output | null);
  'grantRevision': (string);
  'pendingSensitivePermissions': (string)[];
  'requiresPermissionReview': (boolean);
  'slashCommands': (_verdor_core_v1_PluginSlashCommandDescriptor__Output)[];
  'supportsMention': (boolean);
  'supportsCommitMessage': (boolean);
  'bundleComponents': (_verdor_core_v1_PluginBundleComponent__Output)[];
  'readmeRelPath': (string);
  'supportsBoardTracking': (boolean);
}
