import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { ProjectServiceClient as _verdor_core_v1_ProjectServiceClient, ProjectServiceDefinition as _verdor_core_v1_ProjectServiceDefinition } from './verdor/core/v1/ProjectService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  verdor: {
    core: {
      v1: {
        ApplyRepoNameRequest: MessageTypeDefinition
        ApplyRepoNameResponse: MessageTypeDefinition
        AttachProjectMountRequest: MessageTypeDefinition
        AttachProjectMountResponse: MessageTypeDefinition
        CreateProjectRequest: MessageTypeDefinition
        CreateProjectResponse: MessageTypeDefinition
        DeleteProjectRequest: MessageTypeDefinition
        DeleteProjectResponse: MessageTypeDefinition
        DetachProjectMountRequest: MessageTypeDefinition
        DetachProjectMountResponse: MessageTypeDefinition
        GetProjectRequest: MessageTypeDefinition
        GetProjectResponse: MessageTypeDefinition
        ListProjectsRequest: MessageTypeDefinition
        ListProjectsResponse: MessageTypeDefinition
        ListRegisteredReposRequest: MessageTypeDefinition
        ListRegisteredReposResponse: MessageTypeDefinition
        PathTranslateDirection: EnumTypeDefinition
        ProjectMount: MessageTypeDefinition
        ProjectService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_ProjectServiceClient> & { service: _verdor_core_v1_ProjectServiceDefinition }
        ProjectSummary: MessageTypeDefinition
        RegisterRepoRequest: MessageTypeDefinition
        RegisterRepoResponse: MessageTypeDefinition
        RegisteredRepo: MessageTypeDefinition
        SuggestRepoNameRequest: MessageTypeDefinition
        SuggestRepoNameResponse: MessageTypeDefinition
        SwitchMountWorktreeRequest: MessageTypeDefinition
        SwitchMountWorktreeResponse: MessageTypeDefinition
        TranslateProjectPathsRequest: MessageTypeDefinition
        TranslateProjectPathsResponse: MessageTypeDefinition
        TranslatedPathEntry: MessageTypeDefinition
        UnregisterRepoRequest: MessageTypeDefinition
        UnregisterRepoResponse: MessageTypeDefinition
        UpdateRegisteredRepoRequest: MessageTypeDefinition
        UpdateRegisteredRepoResponse: MessageTypeDefinition
      }
    }
  }
}

