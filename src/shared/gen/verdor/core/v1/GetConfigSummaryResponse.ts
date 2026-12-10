// Original file: proto/verdor/core/v1/config.proto

import type { ModelProviderSummary as _verdor_core_v1_ModelProviderSummary, ModelProviderSummary__Output as _verdor_core_v1_ModelProviderSummary__Output } from '../../../verdor/core/v1/ModelProviderSummary';
import type { HarnessConfigSummary as _verdor_core_v1_HarnessConfigSummary, HarnessConfigSummary__Output as _verdor_core_v1_HarnessConfigSummary__Output } from '../../../verdor/core/v1/HarnessConfigSummary';
import type { InstructionSnapshotMeta as _verdor_core_v1_InstructionSnapshotMeta, InstructionSnapshotMeta__Output as _verdor_core_v1_InstructionSnapshotMeta__Output } from '../../../verdor/core/v1/InstructionSnapshotMeta';
import type { BambooCapabilitiesConfig as _verdor_core_v1_BambooCapabilitiesConfig, BambooCapabilitiesConfig__Output as _verdor_core_v1_BambooCapabilitiesConfig__Output } from '../../../verdor/core/v1/BambooCapabilitiesConfig';
import type { BrowserRuntimeSummary as _verdor_core_v1_BrowserRuntimeSummary, BrowserRuntimeSummary__Output as _verdor_core_v1_BrowserRuntimeSummary__Output } from '../../../verdor/core/v1/BrowserRuntimeSummary';

export interface GetConfigSummaryResponse {
  'defaultProvider'?: (string);
  'defaultModel'?: (string);
  'defaultThinkingLevel'?: (string);
  'directListenAddr'?: (string);
  'directEnabled'?: (boolean);
  'directCertSha256'?: (string);
  'directAuthConfigured'?: (boolean);
  'hubEndpoint'?: (string);
  'hubAuthConfigured'?: (boolean);
  'socketPath'?: (string);
  'providers'?: (_verdor_core_v1_ModelProviderSummary)[];
  'harnesses'?: (_verdor_core_v1_HarnessConfigSummary)[];
  'globalInstruction'?: (_verdor_core_v1_InstructionSnapshotMeta | null);
  'bambooCapabilities'?: (_verdor_core_v1_BambooCapabilitiesConfig | null);
  'updateChannel'?: (string);
  'allowRemoteUpdate'?: (boolean);
  'maxRollbackCheckpoints'?: (number);
  'allowBrowserInternalCookies'?: (boolean);
  'browserPersistenceMode'?: (string);
  'browserExecutablePath'?: (string);
  'browserRuntime'?: (_verdor_core_v1_BrowserRuntimeSummary | null);
}

export interface GetConfigSummaryResponse__Output {
  'defaultProvider': (string);
  'defaultModel': (string);
  'defaultThinkingLevel': (string);
  'directListenAddr': (string);
  'directEnabled': (boolean);
  'directCertSha256': (string);
  'directAuthConfigured': (boolean);
  'hubEndpoint': (string);
  'hubAuthConfigured': (boolean);
  'socketPath': (string);
  'providers': (_verdor_core_v1_ModelProviderSummary__Output)[];
  'harnesses': (_verdor_core_v1_HarnessConfigSummary__Output)[];
  'globalInstruction': (_verdor_core_v1_InstructionSnapshotMeta__Output | null);
  'bambooCapabilities': (_verdor_core_v1_BambooCapabilitiesConfig__Output | null);
  'updateChannel': (string);
  'allowRemoteUpdate': (boolean);
  'maxRollbackCheckpoints': (number);
  'allowBrowserInternalCookies': (boolean);
  'browserPersistenceMode': (string);
  'browserExecutablePath': (string);
  'browserRuntime': (_verdor_core_v1_BrowserRuntimeSummary__Output | null);
}
