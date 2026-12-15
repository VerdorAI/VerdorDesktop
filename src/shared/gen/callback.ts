import type * as grpc from '@grpc/grpc-js';
import type { EnumTypeDefinition, MessageTypeDefinition } from '@grpc/proto-loader';

import type { CallbackServiceClient as _verdor_core_v1_CallbackServiceClient, CallbackServiceDefinition as _verdor_core_v1_CallbackServiceDefinition } from './verdor/core/v1/CallbackService';

type SubtypeConstructor<Constructor extends new (...args: any) => any, Subtype> = {
  new(...args: ConstructorParameters<Constructor>): Subtype;
};

export interface ProtoGrpcType {
  verdor: {
    core: {
      v1: {
        CallbackFrame: MessageTypeDefinition
        CallbackHeartbeat: MessageTypeDefinition
        CallbackService: SubtypeConstructor<typeof grpc.Client, _verdor_core_v1_CallbackServiceClient> & { service: _verdor_core_v1_CallbackServiceDefinition }
        CallbackTopic: EnumTypeDefinition
        SubscribeCallbacksRequest: MessageTypeDefinition
        ToolEditProgressCallback: MessageTypeDefinition
      }
    }
  }
}

