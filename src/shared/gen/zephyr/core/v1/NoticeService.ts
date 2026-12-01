// Original file: proto/zephyr/core/v1/notice.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { NoticeFrame as _zephyr_core_v1_NoticeFrame, NoticeFrame__Output as _zephyr_core_v1_NoticeFrame__Output } from '../../../zephyr/core/v1/NoticeFrame';
import type { WatchNoticesRequest as _zephyr_core_v1_WatchNoticesRequest, WatchNoticesRequest__Output as _zephyr_core_v1_WatchNoticesRequest__Output } from '../../../zephyr/core/v1/WatchNoticesRequest';

export interface NoticeServiceClient extends grpc.Client {
  WatchNotices(argument: _zephyr_core_v1_WatchNoticesRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_zephyr_core_v1_NoticeFrame__Output>;
  WatchNotices(argument: _zephyr_core_v1_WatchNoticesRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_zephyr_core_v1_NoticeFrame__Output>;
  watchNotices(argument: _zephyr_core_v1_WatchNoticesRequest, metadata: grpc.Metadata, options?: grpc.CallOptions): grpc.ClientReadableStream<_zephyr_core_v1_NoticeFrame__Output>;
  watchNotices(argument: _zephyr_core_v1_WatchNoticesRequest, options?: grpc.CallOptions): grpc.ClientReadableStream<_zephyr_core_v1_NoticeFrame__Output>;
  
}

export interface NoticeServiceHandlers extends grpc.UntypedServiceImplementation {
  WatchNotices: grpc.handleServerStreamingCall<_zephyr_core_v1_WatchNoticesRequest__Output, _zephyr_core_v1_NoticeFrame>;
  
}

export interface NoticeServiceDefinition extends grpc.ServiceDefinition {
  WatchNotices: MethodDefinition<_zephyr_core_v1_WatchNoticesRequest, _zephyr_core_v1_NoticeFrame, _zephyr_core_v1_WatchNoticesRequest__Output, _zephyr_core_v1_NoticeFrame__Output>
}
