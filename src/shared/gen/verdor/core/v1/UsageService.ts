// Original file: proto/verdor/core/v1/usage.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { GetProviderUsageDetailRequest as _verdor_core_v1_GetProviderUsageDetailRequest, GetProviderUsageDetailRequest__Output as _verdor_core_v1_GetProviderUsageDetailRequest__Output } from '../../../verdor/core/v1/GetProviderUsageDetailRequest';
import type { GetProviderUsageDetailResponse as _verdor_core_v1_GetProviderUsageDetailResponse, GetProviderUsageDetailResponse__Output as _verdor_core_v1_GetProviderUsageDetailResponse__Output } from '../../../verdor/core/v1/GetProviderUsageDetailResponse';
import type { GetUsageOverviewRequest as _verdor_core_v1_GetUsageOverviewRequest, GetUsageOverviewRequest__Output as _verdor_core_v1_GetUsageOverviewRequest__Output } from '../../../verdor/core/v1/GetUsageOverviewRequest';
import type { GetUsageOverviewResponse as _verdor_core_v1_GetUsageOverviewResponse, GetUsageOverviewResponse__Output as _verdor_core_v1_GetUsageOverviewResponse__Output } from '../../../verdor/core/v1/GetUsageOverviewResponse';
import type { RefreshProviderQuotaRequest as _verdor_core_v1_RefreshProviderQuotaRequest, RefreshProviderQuotaRequest__Output as _verdor_core_v1_RefreshProviderQuotaRequest__Output } from '../../../verdor/core/v1/RefreshProviderQuotaRequest';
import type { RefreshProviderQuotaResponse as _verdor_core_v1_RefreshProviderQuotaResponse, RefreshProviderQuotaResponse__Output as _verdor_core_v1_RefreshProviderQuotaResponse__Output } from '../../../verdor/core/v1/RefreshProviderQuotaResponse';

export interface UsageServiceClient extends grpc.Client {
  GetProviderUsageDetail(argument: _verdor_core_v1_GetProviderUsageDetailRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetProviderUsageDetailResponse__Output>): grpc.ClientUnaryCall;
  GetProviderUsageDetail(argument: _verdor_core_v1_GetProviderUsageDetailRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetProviderUsageDetailResponse__Output>): grpc.ClientUnaryCall;
  GetProviderUsageDetail(argument: _verdor_core_v1_GetProviderUsageDetailRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetProviderUsageDetailResponse__Output>): grpc.ClientUnaryCall;
  GetProviderUsageDetail(argument: _verdor_core_v1_GetProviderUsageDetailRequest, callback: grpc.requestCallback<_verdor_core_v1_GetProviderUsageDetailResponse__Output>): grpc.ClientUnaryCall;
  getProviderUsageDetail(argument: _verdor_core_v1_GetProviderUsageDetailRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetProviderUsageDetailResponse__Output>): grpc.ClientUnaryCall;
  getProviderUsageDetail(argument: _verdor_core_v1_GetProviderUsageDetailRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetProviderUsageDetailResponse__Output>): grpc.ClientUnaryCall;
  getProviderUsageDetail(argument: _verdor_core_v1_GetProviderUsageDetailRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetProviderUsageDetailResponse__Output>): grpc.ClientUnaryCall;
  getProviderUsageDetail(argument: _verdor_core_v1_GetProviderUsageDetailRequest, callback: grpc.requestCallback<_verdor_core_v1_GetProviderUsageDetailResponse__Output>): grpc.ClientUnaryCall;
  
  GetUsageOverview(argument: _verdor_core_v1_GetUsageOverviewRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetUsageOverviewResponse__Output>): grpc.ClientUnaryCall;
  GetUsageOverview(argument: _verdor_core_v1_GetUsageOverviewRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetUsageOverviewResponse__Output>): grpc.ClientUnaryCall;
  GetUsageOverview(argument: _verdor_core_v1_GetUsageOverviewRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetUsageOverviewResponse__Output>): grpc.ClientUnaryCall;
  GetUsageOverview(argument: _verdor_core_v1_GetUsageOverviewRequest, callback: grpc.requestCallback<_verdor_core_v1_GetUsageOverviewResponse__Output>): grpc.ClientUnaryCall;
  getUsageOverview(argument: _verdor_core_v1_GetUsageOverviewRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetUsageOverviewResponse__Output>): grpc.ClientUnaryCall;
  getUsageOverview(argument: _verdor_core_v1_GetUsageOverviewRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetUsageOverviewResponse__Output>): grpc.ClientUnaryCall;
  getUsageOverview(argument: _verdor_core_v1_GetUsageOverviewRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetUsageOverviewResponse__Output>): grpc.ClientUnaryCall;
  getUsageOverview(argument: _verdor_core_v1_GetUsageOverviewRequest, callback: grpc.requestCallback<_verdor_core_v1_GetUsageOverviewResponse__Output>): grpc.ClientUnaryCall;
  
  RefreshProviderQuota(argument: _verdor_core_v1_RefreshProviderQuotaRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RefreshProviderQuotaResponse__Output>): grpc.ClientUnaryCall;
  RefreshProviderQuota(argument: _verdor_core_v1_RefreshProviderQuotaRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RefreshProviderQuotaResponse__Output>): grpc.ClientUnaryCall;
  RefreshProviderQuota(argument: _verdor_core_v1_RefreshProviderQuotaRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RefreshProviderQuotaResponse__Output>): grpc.ClientUnaryCall;
  RefreshProviderQuota(argument: _verdor_core_v1_RefreshProviderQuotaRequest, callback: grpc.requestCallback<_verdor_core_v1_RefreshProviderQuotaResponse__Output>): grpc.ClientUnaryCall;
  refreshProviderQuota(argument: _verdor_core_v1_RefreshProviderQuotaRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RefreshProviderQuotaResponse__Output>): grpc.ClientUnaryCall;
  refreshProviderQuota(argument: _verdor_core_v1_RefreshProviderQuotaRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_RefreshProviderQuotaResponse__Output>): grpc.ClientUnaryCall;
  refreshProviderQuota(argument: _verdor_core_v1_RefreshProviderQuotaRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_RefreshProviderQuotaResponse__Output>): grpc.ClientUnaryCall;
  refreshProviderQuota(argument: _verdor_core_v1_RefreshProviderQuotaRequest, callback: grpc.requestCallback<_verdor_core_v1_RefreshProviderQuotaResponse__Output>): grpc.ClientUnaryCall;
  
}

export interface UsageServiceHandlers extends grpc.UntypedServiceImplementation {
  GetProviderUsageDetail: grpc.handleUnaryCall<_verdor_core_v1_GetProviderUsageDetailRequest__Output, _verdor_core_v1_GetProviderUsageDetailResponse>;
  
  GetUsageOverview: grpc.handleUnaryCall<_verdor_core_v1_GetUsageOverviewRequest__Output, _verdor_core_v1_GetUsageOverviewResponse>;
  
  RefreshProviderQuota: grpc.handleUnaryCall<_verdor_core_v1_RefreshProviderQuotaRequest__Output, _verdor_core_v1_RefreshProviderQuotaResponse>;
  
}

export interface UsageServiceDefinition extends grpc.ServiceDefinition {
  GetProviderUsageDetail: MethodDefinition<_verdor_core_v1_GetProviderUsageDetailRequest, _verdor_core_v1_GetProviderUsageDetailResponse, _verdor_core_v1_GetProviderUsageDetailRequest__Output, _verdor_core_v1_GetProviderUsageDetailResponse__Output>
  GetUsageOverview: MethodDefinition<_verdor_core_v1_GetUsageOverviewRequest, _verdor_core_v1_GetUsageOverviewResponse, _verdor_core_v1_GetUsageOverviewRequest__Output, _verdor_core_v1_GetUsageOverviewResponse__Output>
  RefreshProviderQuota: MethodDefinition<_verdor_core_v1_RefreshProviderQuotaRequest, _verdor_core_v1_RefreshProviderQuotaResponse, _verdor_core_v1_RefreshProviderQuotaRequest__Output, _verdor_core_v1_RefreshProviderQuotaResponse__Output>
}
