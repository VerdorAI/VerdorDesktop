// Original file: proto/verdor/core/v1/config.proto

import type { ModelProviderSummary as _verdor_core_v1_ModelProviderSummary, ModelProviderSummary__Output as _verdor_core_v1_ModelProviderSummary__Output } from '../../../verdor/core/v1/ModelProviderSummary';
import type { HarnessConfigSummary as _verdor_core_v1_HarnessConfigSummary, HarnessConfigSummary__Output as _verdor_core_v1_HarnessConfigSummary__Output } from '../../../verdor/core/v1/HarnessConfigSummary';
import type { InstructionSnapshotMeta as _verdor_core_v1_InstructionSnapshotMeta, InstructionSnapshotMeta__Output as _verdor_core_v1_InstructionSnapshotMeta__Output } from '../../../verdor/core/v1/InstructionSnapshotMeta';
import type { BambooCapabilitiesConfig as _verdor_core_v1_BambooCapabilitiesConfig, BambooCapabilitiesConfig__Output as _verdor_core_v1_BambooCapabilitiesConfig__Output } from '../../../verdor/core/v1/BambooCapabilitiesConfig';
import type { CustomAcpProviderSummary as _verdor_core_v1_CustomAcpProviderSummary, CustomAcpProviderSummary__Output as _verdor_core_v1_CustomAcpProviderSummary__Output } from '../../../verdor/core/v1/CustomAcpProviderSummary';
import type { BrowserAllowedDomains as _verdor_core_v1_BrowserAllowedDomains, BrowserAllowedDomains__Output as _verdor_core_v1_BrowserAllowedDomains__Output } from '../../../verdor/core/v1/BrowserAllowedDomains';
import type { ComputerAllowedApps as _verdor_core_v1_ComputerAllowedApps, ComputerAllowedApps__Output as _verdor_core_v1_ComputerAllowedApps__Output } from '../../../verdor/core/v1/ComputerAllowedApps';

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
  'customAcpProviders'?: (_verdor_core_v1_CustomAcpProviderSummary)[];
  'bambooAssistanceSupported'?: (boolean);
  'autoArchiveIdleDays'?: (number);
  'archivedWorktreeMaxCount'?: (number);
  'archivedWorktreeTtlDays'?: (number);
  'archiveSupported'?: (boolean);
  'mergeSteering'?: (boolean);
  'mergeFollowUp'?: (boolean);
  'browserUseEnabled'?: (boolean);
  'enableFullCdpAccess'?: (boolean);
  'browserUseAllowedDomains'?: (_verdor_core_v1_BrowserAllowedDomains | null);
  'computerUseEnabled'?: (boolean);
  'computerUseImagesEnabled'?: (boolean);
  'computerUseAllowedApps'?: (_verdor_core_v1_ComputerAllowedApps | null);
  'supportedPlatformCapabilities'?: (string)[];
  '_browserUseEnabled'?: "browserUseEnabled";
  '_enableFullCdpAccess'?: "enableFullCdpAccess";
  '_computerUseEnabled'?: "computerUseEnabled";
  '_computerUseImagesEnabled'?: "computerUseImagesEnabled";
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
  'customAcpProviders': (_verdor_core_v1_CustomAcpProviderSummary__Output)[];
  'bambooAssistanceSupported': (boolean);
  'autoArchiveIdleDays': (number);
  'archivedWorktreeMaxCount': (number);
  'archivedWorktreeTtlDays': (number);
  'archiveSupported': (boolean);
  'mergeSteering': (boolean);
  'mergeFollowUp': (boolean);
  'browserUseEnabled'?: (boolean);
  'enableFullCdpAccess'?: (boolean);
  'browserUseAllowedDomains': (_verdor_core_v1_BrowserAllowedDomains__Output | null);
  'computerUseEnabled'?: (boolean);
  'computerUseImagesEnabled'?: (boolean);
  'computerUseAllowedApps': (_verdor_core_v1_ComputerAllowedApps__Output | null);
  'supportedPlatformCapabilities': (string)[];
  '_browserUseEnabled'?: "browserUseEnabled";
  '_enableFullCdpAccess'?: "enableFullCdpAccess";
  '_computerUseEnabled'?: "computerUseEnabled";
  '_computerUseImagesEnabled'?: "computerUseImagesEnabled";
}
