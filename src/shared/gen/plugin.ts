import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { PluginServiceClient as _zephyr_core_v1_PluginServiceClient, PluginServiceDefinition as _zephyr_core_v1_PluginServiceDefinition } from './zephyr/core/v1/PluginService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  zephyr: {
    core: {
      v1: {
        LinkCard: MessageTypeDefinition
        LinkCardBadge: MessageTypeDefinition
        LinkCardField: MessageTypeDefinition
        LinkCardTemplate: EnumTypeDefinition
        LinkCardTone: EnumTypeDefinition
        PluginService: SubtypeConstructor<typeof grpc.Client, _zephyr_core_v1_PluginServiceClient> & { service: _zephyr_core_v1_PluginServiceDefinition }
        PreviewLinkRequest: MessageTypeDefinition
        PreviewLinkResponse: MessageTypeDefinition
        PreviewLinkSource: EnumTypeDefinition
      }
    }
  }
}

