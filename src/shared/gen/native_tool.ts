import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { BrowserServiceClient as _verdor_core_v1_BrowserServiceClient, BrowserServiceDefinition as _verdor_core_v1_BrowserServiceDefinition } from './verdor/core/v1/BrowserService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  verdor: {
    core: {
      v1: {
        ArtifactToolAction: EnumTypeDefinition
        ArtifactToolDetail: MessageTypeDefinition
        AutomationToolDetail: MessageTypeDefinition
        BrowserClientFrame: MessageTypeDefinition
        BrowserClientHeartbeat: MessageTypeDefinition
        BrowserClientHello: MessageTypeDefinition
        BrowserCommandRequest: MessageTypeDefinition
        BrowserCommandResponse: MessageTypeDefinition
        BrowserControlState: EnumTypeDefinition
        BrowserDaemonFrame: MessageTypeDefinition
        BrowserService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_BrowserServiceClient> & { service: _verdor_core_v1_BrowserServiceDefinition }
        BrowserTabBinding: MessageTypeDefinition
        BrowserToolAction: EnumTypeDefinition
        BrowserToolDetail: MessageTypeDefinition
        CancelBrowserCommand: MessageTypeDefinition
        CommentToolAction: EnumTypeDefinition
        CommentToolDetail: MessageTypeDefinition
        ComputerToolAction: EnumTypeDefinition
        ComputerToolDetail: MessageTypeDefinition
        GetBrowserControlStatusRequest: MessageTypeDefinition
        GetBrowserControlStatusResponse: MessageTypeDefinition
        NativeToolDomain: EnumTypeDefinition
        NativeToolPhase: EnumTypeDefinition
        NativeToolUpdatedEvent: MessageTypeDefinition
        PluginToolAction: MessageTypeDefinition
        PluginToolActionKind: EnumTypeDefinition
        PluginToolBadge: MessageTypeDefinition
        PluginToolDetail: MessageTypeDefinition
        PluginToolField: MessageTypeDefinition
        QuickShellReadToolDetail: MessageTypeDefinition
        SessionMetaToolDetail: MessageTypeDefinition
        SkillToolDetail: MessageTypeDefinition
        SubsessionToolDetail: MessageTypeDefinition
        ToolInvocationMeta: MessageTypeDefinition
        ToolOrigin: EnumTypeDefinition
        UpdateBrowserTabControlRequest: MessageTypeDefinition
        UpdateBrowserTabControlResponse: MessageTypeDefinition
        WorkspaceMountToolDetail: MessageTypeDefinition
      }
    }
  }
}

