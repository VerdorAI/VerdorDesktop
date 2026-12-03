import type * as grpc from '@grpc/grpc-js';
import type { MessageTypeDefinition } from '@grpc/proto-loader';

import type { WorkspaceServiceClient as _verdor_core_v1_WorkspaceServiceClient, WorkspaceServiceDefinition as _verdor_core_v1_WorkspaceServiceDefinition } from './verdor/core/v1/WorkspaceService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  verdor: {
    core: {
      v1: {
        CompleteMentionRequest: MessageTypeDefinition
        CompleteMentionResponse: MessageTypeDefinition
        CreateWorktreeRequest: MessageTypeDefinition
        CreateWorktreeResponse: MessageTypeDefinition
        GetGitStatusRequest: MessageTypeDefinition
        GetGitStatusResponse: MessageTypeDefinition
        GitFileChange: MessageTypeDefinition
        ListCommandsRequest: MessageTypeDefinition
        ListCommandsResponse: MessageTypeDefinition
        ListSkillsRequest: MessageTypeDefinition
        ListSkillsResponse: MessageTypeDefinition
        ListWorktreesRequest: MessageTypeDefinition
        ListWorktreesResponse: MessageTypeDefinition
        MentionCandidate: MessageTypeDefinition
        RemoveWorktreeRequest: MessageTypeDefinition
        RemoveWorktreeResponse: MessageTypeDefinition
        SkillInfo: MessageTypeDefinition
        SlashCommandInfo: MessageTypeDefinition
        WorkspaceService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_WorkspaceServiceClient> & { service: _verdor_core_v1_WorkspaceServiceDefinition }
        WorktreeInfo: MessageTypeDefinition
      }
    }
  }
}

