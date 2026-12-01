// Original file: proto/zephyr/core/v1/config.proto

import type { ModelProviderSummary as _zephyr_core_v1_ModelProviderSummary, ModelProviderSummary__Output as _zephyr_core_v1_ModelProviderSummary__Output } from '../../../zephyr/core/v1/ModelProviderSummary';
import type { HarnessConfigSummary as _zephyr_core_v1_HarnessConfigSummary, HarnessConfigSummary__Output as _zephyr_core_v1_HarnessConfigSummary__Output } from '../../../zephyr/core/v1/HarnessConfigSummary';
import type { InstructionSnapshotMeta as _zephyr_core_v1_InstructionSnapshotMeta, InstructionSnapshotMeta__Output as _zephyr_core_v1_InstructionSnapshotMeta__Output } from '../../../zephyr/core/v1/InstructionSnapshotMeta';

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
  'providers'?: (_zephyr_core_v1_ModelProviderSummary)[];
  'harnesses'?: (_zephyr_core_v1_HarnessConfigSummary)[];
  'globalInstruction'?: (_zephyr_core_v1_InstructionSnapshotMeta | null);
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
  'providers': (_zephyr_core_v1_ModelProviderSummary__Output)[];
  'harnesses': (_zephyr_core_v1_HarnessConfigSummary__Output)[];
  'globalInstruction': (_zephyr_core_v1_InstructionSnapshotMeta__Output | null);
}
