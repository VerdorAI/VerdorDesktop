// Original file: proto/verdor/core/v1/notice.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { NoticeFrame as _verdor_core_v1_NoticeFrame, NoticeFrame__Output as _verdor_core_v1_NoticeFrame__Output } from '../../../verdor/core/v1/NoticeFrame';
import type { WatchNoticesRequest as _verdor_core_v1_WatchNoticesRequest, WatchNoticesRequest__Output as _verdor_core_v1_WatchNoticesRequest__Output } from '../../../verdor/core/v1/WatchNoticesRequest';

export interface NoticeServiceClient extends grpc.Client {
  WatchNotices(argument: _verdor_core_v1_WatchNoticesRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_NoticeFrame__Output>;
  WatchNotices(argument: _verdor_core_v1_WatchNoticesRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_NoticeFrame__Output>;
  watchNotices(argument: _verdor_core_v1_WatchNoticesRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_NoticeFrame__Output>;
  watchNotices(argument: _verdor_core_v1_WatchNoticesRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_verdor_core_v1_NoticeFrame__Output>;
  
}

export interface NoticeServiceHandlers extends grpc.UntypedServiceImplementation {
  WatchNotices: grpc.handleServerStreamingCall<_verdor_core_v1_WatchNoticesRequest__Output, _verdor_core_v1_NoticeFrame>;
  
}

export interface NoticeServiceDefinition extends grpc.ServiceDefinition {
  WatchNotices: MethodDefinition<_verdor_core_v1_WatchNoticesRequest, _verdor_core_v1_NoticeFrame, _verdor_core_v1_WatchNoticesRequest__Output, _verdor_core_v1_NoticeFrame__Output>
}
