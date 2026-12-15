// Original file: proto/verdor/core/v1/config.proto

import type { BambooCapabilitiesConfig as _verdor_core_v1_BambooCapabilitiesConfig, BambooCapabilitiesConfig__Output as _verdor_core_v1_BambooCapabilitiesConfig__Output } from '../../../verdor/core/v1/BambooCapabilitiesConfig';
import type { BrowserAllowedDomains as _verdor_core_v1_BrowserAllowedDomains, BrowserAllowedDomains__Output as _verdor_core_v1_BrowserAllowedDomains__Output } from '../../../verdor/core/v1/BrowserAllowedDomains';

export interface UpdateSettingsRequest {
  'defaultProvider'?: (string);
  'defaultModel'?: (string);
  'defaultThinkingLevel'?: (string);
  'directListenAddr'?: (string);
  'directEnabled'?: (boolean);
  'hubEndpoint'?: (string);
  'socketPath'?: (string);
  'bambooCapabilities'?: (_verdor_core_v1_BambooCapabilitiesConfig | null);
  'updateChannel'?: (string);
  'maxRollbackCheckpoints'?: (number);
  'allowBrowserInternalCookies'?: (boolean);
  'autoArchiveIdleDays'?: (number);
  'archivedWorktreeMaxCount'?: (number);
  'archivedWorktreeTtlDays'?: (number);
  'mergeSteering'?: (boolean);
  'mergeFollowUp'?: (boolean);
  'browserUseEnabled'?: (boolean);
  'enableFullCdpAccess'?: (boolean);
  'browserUseAllowedDomains'?: (_verdor_core_v1_BrowserAllowedDomains | null);
  '_defaultProvider'?: "defaultProvider";
  '_defaultModel'?: "defaultModel";
  '_defaultThinkingLevel'?: "defaultThinkingLevel";
  '_directListenAddr'?: "directListenAddr";
  '_directEnabled'?: "directEnabled";
  '_hubEndpoint'?: "hubEndpoint";
  '_socketPath'?: "socketPath";
  '_updateChannel'?: "updateChannel";
  '_maxRollbackCheckpoints'?: "maxRollbackCheckpoints";
  '_allowBrowserInternalCookies'?: "allowBrowserInternalCookies";
  '_autoArchiveIdleDays'?: "autoArchiveIdleDays";
  '_archivedWorktreeMaxCount'?: "archivedWorktreeMaxCount";
  '_archivedWorktreeTtlDays'?: "archivedWorktreeTtlDays";
  '_mergeSteering'?: "mergeSteering";
  '_mergeFollowUp'?: "mergeFollowUp";
  '_browserUseEnabled'?: "browserUseEnabled";
  '_enableFullCdpAccess'?: "enableFullCdpAccess";
}

export interface UpdateSettingsRequest__Output {
  'defaultProvider'?: (string);
  'defaultModel'?: (string);
  'defaultThinkingLevel'?: (string);
  'directListenAddr'?: (string);
  'directEnabled'?: (boolean);
  'hubEndpoint'?: (string);
  'socketPath'?: (string);
  'bambooCapabilities': (_verdor_core_v1_BambooCapabilitiesConfig__Output | null);
  'updateChannel'?: (string);
  'maxRollbackCheckpoints'?: (number);
  'allowBrowserInternalCookies'?: (boolean);
  'autoArchiveIdleDays'?: (number);
  'archivedWorktreeMaxCount'?: (number);
  'archivedWorktreeTtlDays'?: (number);
  'mergeSteering'?: (boolean);
  'mergeFollowUp'?: (boolean);
  'browserUseEnabled'?: (boolean);
  'enableFullCdpAccess'?: (boolean);
  'browserUseAllowedDomains': (_verdor_core_v1_BrowserAllowedDomains__Output | null);
  '_defaultProvider'?: "defaultProvider";
  '_defaultModel'?: "defaultModel";
  '_defaultThinkingLevel'?: "defaultThinkingLevel";
  '_directListenAddr'?: "directListenAddr";
  '_directEnabled'?: "directEnabled";
  '_hubEndpoint'?: "hubEndpoint";
  '_socketPath'?: "socketPath";
  '_updateChannel'?: "updateChannel";
  '_maxRollbackCheckpoints'?: "maxRollbackCheckpoints";
  '_allowBrowserInternalCookies'?: "allowBrowserInternalCookies";
  '_autoArchiveIdleDays'?: "autoArchiveIdleDays";
  '_archivedWorktreeMaxCount'?: "archivedWorktreeMaxCount";
  '_archivedWorktreeTtlDays'?: "archivedWorktreeTtlDays";
  '_mergeSteering'?: "mergeSteering";
  '_mergeFollowUp'?: "mergeFollowUp";
  '_browserUseEnabled'?: "browserUseEnabled";
  '_enableFullCdpAccess'?: "enableFullCdpAccess";
}
