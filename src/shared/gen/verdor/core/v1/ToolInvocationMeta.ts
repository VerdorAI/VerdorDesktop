// Original file: proto/verdor/core/v1/native_tool.proto

import type { ToolOrigin as _verdor_core_v1_ToolOrigin, ToolOrigin__Output as _verdor_core_v1_ToolOrigin__Output } from '../../../verdor/core/v1/ToolOrigin';
import type { NativeToolDomain as _verdor_core_v1_NativeToolDomain, NativeToolDomain__Output as _verdor_core_v1_NativeToolDomain__Output } from '../../../verdor/core/v1/NativeToolDomain';
import type { NativeToolPhase as _verdor_core_v1_NativeToolPhase, NativeToolPhase__Output as _verdor_core_v1_NativeToolPhase__Output } from '../../../verdor/core/v1/NativeToolPhase';
import type { BrowserToolDetail as _verdor_core_v1_BrowserToolDetail, BrowserToolDetail__Output as _verdor_core_v1_BrowserToolDetail__Output } from '../../../verdor/core/v1/BrowserToolDetail';
import type { ArtifactToolDetail as _verdor_core_v1_ArtifactToolDetail, ArtifactToolDetail__Output as _verdor_core_v1_ArtifactToolDetail__Output } from '../../../verdor/core/v1/ArtifactToolDetail';
import type { CommentToolDetail as _verdor_core_v1_CommentToolDetail, CommentToolDetail__Output as _verdor_core_v1_CommentToolDetail__Output } from '../../../verdor/core/v1/CommentToolDetail';
import type { ComputerToolDetail as _verdor_core_v1_ComputerToolDetail, ComputerToolDetail__Output as _verdor_core_v1_ComputerToolDetail__Output } from '../../../verdor/core/v1/ComputerToolDetail';
import type { SubsessionToolDetail as _verdor_core_v1_SubsessionToolDetail, SubsessionToolDetail__Output as _verdor_core_v1_SubsessionToolDetail__Output } from '../../../verdor/core/v1/SubsessionToolDetail';
import type { WorkspaceMountToolDetail as _verdor_core_v1_WorkspaceMountToolDetail, WorkspaceMountToolDetail__Output as _verdor_core_v1_WorkspaceMountToolDetail__Output } from '../../../verdor/core/v1/WorkspaceMountToolDetail';
import type { AutomationToolDetail as _verdor_core_v1_AutomationToolDetail, AutomationToolDetail__Output as _verdor_core_v1_AutomationToolDetail__Output } from '../../../verdor/core/v1/AutomationToolDetail';
import type { SkillToolDetail as _verdor_core_v1_SkillToolDetail, SkillToolDetail__Output as _verdor_core_v1_SkillToolDetail__Output } from '../../../verdor/core/v1/SkillToolDetail';
import type { SessionMetaToolDetail as _verdor_core_v1_SessionMetaToolDetail, SessionMetaToolDetail__Output as _verdor_core_v1_SessionMetaToolDetail__Output } from '../../../verdor/core/v1/SessionMetaToolDetail';
import type { PluginToolDetail as _verdor_core_v1_PluginToolDetail, PluginToolDetail__Output as _verdor_core_v1_PluginToolDetail__Output } from '../../../verdor/core/v1/PluginToolDetail';
import type { QuickShellReadToolDetail as _verdor_core_v1_QuickShellReadToolDetail, QuickShellReadToolDetail__Output as _verdor_core_v1_QuickShellReadToolDetail__Output } from '../../../verdor/core/v1/QuickShellReadToolDetail';

export interface ToolInvocationMeta {
  'origin'?: (_verdor_core_v1_ToolOrigin);
  'canonicalName'?: (string);
  'serverId'?: (string);
  'nativeDomain'?: (_verdor_core_v1_NativeToolDomain);
  'nativeAction'?: (string);
  'nativeExecutionId'?: (string);
  'phase'?: (_verdor_core_v1_NativeToolPhase);
  'synthetic'?: (boolean);
  'browser'?: (_verdor_core_v1_BrowserToolDetail | null);
  'artifact'?: (_verdor_core_v1_ArtifactToolDetail | null);
  'comment'?: (_verdor_core_v1_CommentToolDetail | null);
  'computer'?: (_verdor_core_v1_ComputerToolDetail | null);
  'subsession'?: (_verdor_core_v1_SubsessionToolDetail | null);
  'workspaceMount'?: (_verdor_core_v1_WorkspaceMountToolDetail | null);
  'automation'?: (_verdor_core_v1_AutomationToolDetail | null);
  'skill'?: (_verdor_core_v1_SkillToolDetail | null);
  'sessionMeta'?: (_verdor_core_v1_SessionMetaToolDetail | null);
  'plugin'?: (_verdor_core_v1_PluginToolDetail | null);
  'quickShellRead'?: (_verdor_core_v1_QuickShellReadToolDetail | null);
  'detail'?: "browser"|"artifact"|"comment"|"computer"|"subsession"|"workspaceMount"|"automation"|"skill"|"sessionMeta"|"plugin"|"quickShellRead";
}

export interface ToolInvocationMeta__Output {
  'origin': (_verdor_core_v1_ToolOrigin__Output);
  'canonicalName': (string);
  'serverId': (string);
  'nativeDomain': (_verdor_core_v1_NativeToolDomain__Output);
  'nativeAction': (string);
  'nativeExecutionId': (string);
  'phase': (_verdor_core_v1_NativeToolPhase__Output);
  'synthetic': (boolean);
  'browser'?: (_verdor_core_v1_BrowserToolDetail__Output | null);
  'artifact'?: (_verdor_core_v1_ArtifactToolDetail__Output | null);
  'comment'?: (_verdor_core_v1_CommentToolDetail__Output | null);
  'computer'?: (_verdor_core_v1_ComputerToolDetail__Output | null);
  'subsession'?: (_verdor_core_v1_SubsessionToolDetail__Output | null);
  'workspaceMount'?: (_verdor_core_v1_WorkspaceMountToolDetail__Output | null);
  'automation'?: (_verdor_core_v1_AutomationToolDetail__Output | null);
  'skill'?: (_verdor_core_v1_SkillToolDetail__Output | null);
  'sessionMeta'?: (_verdor_core_v1_SessionMetaToolDetail__Output | null);
  'plugin'?: (_verdor_core_v1_PluginToolDetail__Output | null);
  'quickShellRead'?: (_verdor_core_v1_QuickShellReadToolDetail__Output | null);
  'detail'?: "browser"|"artifact"|"comment"|"computer"|"subsession"|"workspaceMount"|"automation"|"skill"|"sessionMeta"|"plugin"|"quickShellRead";
}
