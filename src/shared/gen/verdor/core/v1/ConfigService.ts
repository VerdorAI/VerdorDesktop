// Original file: proto/verdor/core/v1/config.proto

import type * as grpc from '@grpc/grpc-js'
import type { MethodDefinition } from '@grpc/proto-loader'
import type { CreateHarnessAccountRequest as _verdor_core_v1_CreateHarnessAccountRequest, CreateHarnessAccountRequest__Output as _verdor_core_v1_CreateHarnessAccountRequest__Output } from '../../../verdor/core/v1/CreateHarnessAccountRequest';
import type { CreateHarnessAccountResponse as _verdor_core_v1_CreateHarnessAccountResponse, CreateHarnessAccountResponse__Output as _verdor_core_v1_CreateHarnessAccountResponse__Output } from '../../../verdor/core/v1/CreateHarnessAccountResponse';
import type { DeleteCustomAcpProviderRequest as _verdor_core_v1_DeleteCustomAcpProviderRequest, DeleteCustomAcpProviderRequest__Output as _verdor_core_v1_DeleteCustomAcpProviderRequest__Output } from '../../../verdor/core/v1/DeleteCustomAcpProviderRequest';
import type { DeleteCustomAcpProviderResponse as _verdor_core_v1_DeleteCustomAcpProviderResponse, DeleteCustomAcpProviderResponse__Output as _verdor_core_v1_DeleteCustomAcpProviderResponse__Output } from '../../../verdor/core/v1/DeleteCustomAcpProviderResponse';
import type { DeleteHarnessAccountRequest as _verdor_core_v1_DeleteHarnessAccountRequest, DeleteHarnessAccountRequest__Output as _verdor_core_v1_DeleteHarnessAccountRequest__Output } from '../../../verdor/core/v1/DeleteHarnessAccountRequest';
import type { DeleteHarnessAccountResponse as _verdor_core_v1_DeleteHarnessAccountResponse, DeleteHarnessAccountResponse__Output as _verdor_core_v1_DeleteHarnessAccountResponse__Output } from '../../../verdor/core/v1/DeleteHarnessAccountResponse';
import type { DeleteMcpServerRequest as _verdor_core_v1_DeleteMcpServerRequest, DeleteMcpServerRequest__Output as _verdor_core_v1_DeleteMcpServerRequest__Output } from '../../../verdor/core/v1/DeleteMcpServerRequest';
import type { DeleteMcpServerResponse as _verdor_core_v1_DeleteMcpServerResponse, DeleteMcpServerResponse__Output as _verdor_core_v1_DeleteMcpServerResponse__Output } from '../../../verdor/core/v1/DeleteMcpServerResponse';
import type { DeleteModelCatalogBindingRequest as _verdor_core_v1_DeleteModelCatalogBindingRequest, DeleteModelCatalogBindingRequest__Output as _verdor_core_v1_DeleteModelCatalogBindingRequest__Output } from '../../../verdor/core/v1/DeleteModelCatalogBindingRequest';
import type { DeleteModelCatalogBindingResponse as _verdor_core_v1_DeleteModelCatalogBindingResponse, DeleteModelCatalogBindingResponse__Output as _verdor_core_v1_DeleteModelCatalogBindingResponse__Output } from '../../../verdor/core/v1/DeleteModelCatalogBindingResponse';
import type { DeleteModelProviderRequest as _verdor_core_v1_DeleteModelProviderRequest, DeleteModelProviderRequest__Output as _verdor_core_v1_DeleteModelProviderRequest__Output } from '../../../verdor/core/v1/DeleteModelProviderRequest';
import type { DeleteModelProviderResponse as _verdor_core_v1_DeleteModelProviderResponse, DeleteModelProviderResponse__Output as _verdor_core_v1_DeleteModelProviderResponse__Output } from '../../../verdor/core/v1/DeleteModelProviderResponse';
import type { DeleteProviderAuthRequest as _verdor_core_v1_DeleteProviderAuthRequest, DeleteProviderAuthRequest__Output as _verdor_core_v1_DeleteProviderAuthRequest__Output } from '../../../verdor/core/v1/DeleteProviderAuthRequest';
import type { DeleteProviderAuthResponse as _verdor_core_v1_DeleteProviderAuthResponse, DeleteProviderAuthResponse__Output as _verdor_core_v1_DeleteProviderAuthResponse__Output } from '../../../verdor/core/v1/DeleteProviderAuthResponse';
import type { DetectSystemProxyRequest as _verdor_core_v1_DetectSystemProxyRequest, DetectSystemProxyRequest__Output as _verdor_core_v1_DetectSystemProxyRequest__Output } from '../../../verdor/core/v1/DetectSystemProxyRequest';
import type { DetectSystemProxyResponse as _verdor_core_v1_DetectSystemProxyResponse, DetectSystemProxyResponse__Output as _verdor_core_v1_DetectSystemProxyResponse__Output } from '../../../verdor/core/v1/DetectSystemProxyResponse';
import type { ExportDiagnosticLogsRequest as _verdor_core_v1_ExportDiagnosticLogsRequest, ExportDiagnosticLogsRequest__Output as _verdor_core_v1_ExportDiagnosticLogsRequest__Output } from '../../../verdor/core/v1/ExportDiagnosticLogsRequest';
import type { ExportDiagnosticLogsResponse as _verdor_core_v1_ExportDiagnosticLogsResponse, ExportDiagnosticLogsResponse__Output as _verdor_core_v1_ExportDiagnosticLogsResponse__Output } from '../../../verdor/core/v1/ExportDiagnosticLogsResponse';
import type { FetchProviderModelsRequest as _verdor_core_v1_FetchProviderModelsRequest, FetchProviderModelsRequest__Output as _verdor_core_v1_FetchProviderModelsRequest__Output } from '../../../verdor/core/v1/FetchProviderModelsRequest';
import type { FetchProviderModelsResponse as _verdor_core_v1_FetchProviderModelsResponse, FetchProviderModelsResponse__Output as _verdor_core_v1_FetchProviderModelsResponse__Output } from '../../../verdor/core/v1/FetchProviderModelsResponse';
import type { GetConfigSummaryRequest as _verdor_core_v1_GetConfigSummaryRequest, GetConfigSummaryRequest__Output as _verdor_core_v1_GetConfigSummaryRequest__Output } from '../../../verdor/core/v1/GetConfigSummaryRequest';
import type { GetConfigSummaryResponse as _verdor_core_v1_GetConfigSummaryResponse, GetConfigSummaryResponse__Output as _verdor_core_v1_GetConfigSummaryResponse__Output } from '../../../verdor/core/v1/GetConfigSummaryResponse';
import type { GetDiagnosticsRequest as _verdor_core_v1_GetDiagnosticsRequest, GetDiagnosticsRequest__Output as _verdor_core_v1_GetDiagnosticsRequest__Output } from '../../../verdor/core/v1/GetDiagnosticsRequest';
import type { GetDiagnosticsResponse as _verdor_core_v1_GetDiagnosticsResponse, GetDiagnosticsResponse__Output as _verdor_core_v1_GetDiagnosticsResponse__Output } from '../../../verdor/core/v1/GetDiagnosticsResponse';
import type { GetHarnessThirdPartyModelsRequest as _verdor_core_v1_GetHarnessThirdPartyModelsRequest, GetHarnessThirdPartyModelsRequest__Output as _verdor_core_v1_GetHarnessThirdPartyModelsRequest__Output } from '../../../verdor/core/v1/GetHarnessThirdPartyModelsRequest';
import type { GetHarnessThirdPartyModelsResponse as _verdor_core_v1_GetHarnessThirdPartyModelsResponse, GetHarnessThirdPartyModelsResponse__Output as _verdor_core_v1_GetHarnessThirdPartyModelsResponse__Output } from '../../../verdor/core/v1/GetHarnessThirdPartyModelsResponse';
import type { GetHubRelayStatusRequest as _verdor_core_v1_GetHubRelayStatusRequest, GetHubRelayStatusRequest__Output as _verdor_core_v1_GetHubRelayStatusRequest__Output } from '../../../verdor/core/v1/GetHubRelayStatusRequest';
import type { GetHubRelayStatusResponse as _verdor_core_v1_GetHubRelayStatusResponse, GetHubRelayStatusResponse__Output as _verdor_core_v1_GetHubRelayStatusResponse__Output } from '../../../verdor/core/v1/GetHubRelayStatusResponse';
import type { GetIdentityRequest as _verdor_core_v1_GetIdentityRequest, GetIdentityRequest__Output as _verdor_core_v1_GetIdentityRequest__Output } from '../../../verdor/core/v1/GetIdentityRequest';
import type { GetIdentityResponse as _verdor_core_v1_GetIdentityResponse, GetIdentityResponse__Output as _verdor_core_v1_GetIdentityResponse__Output } from '../../../verdor/core/v1/GetIdentityResponse';
import type { GetPlatformAICapabilityStatusRequest as _verdor_core_v1_GetPlatformAICapabilityStatusRequest, GetPlatformAICapabilityStatusRequest__Output as _verdor_core_v1_GetPlatformAICapabilityStatusRequest__Output } from '../../../verdor/core/v1/GetPlatformAICapabilityStatusRequest';
import type { GetPlatformAICapabilityStatusResponse as _verdor_core_v1_GetPlatformAICapabilityStatusResponse, GetPlatformAICapabilityStatusResponse__Output as _verdor_core_v1_GetPlatformAICapabilityStatusResponse__Output } from '../../../verdor/core/v1/GetPlatformAICapabilityStatusResponse';
import type { ListHarnessAccountsRequest as _verdor_core_v1_ListHarnessAccountsRequest, ListHarnessAccountsRequest__Output as _verdor_core_v1_ListHarnessAccountsRequest__Output } from '../../../verdor/core/v1/ListHarnessAccountsRequest';
import type { ListHarnessAccountsResponse as _verdor_core_v1_ListHarnessAccountsResponse, ListHarnessAccountsResponse__Output as _verdor_core_v1_ListHarnessAccountsResponse__Output } from '../../../verdor/core/v1/ListHarnessAccountsResponse';
import type { ListMcpServersRequest as _verdor_core_v1_ListMcpServersRequest, ListMcpServersRequest__Output as _verdor_core_v1_ListMcpServersRequest__Output } from '../../../verdor/core/v1/ListMcpServersRequest';
import type { ListMcpServersResponse as _verdor_core_v1_ListMcpServersResponse, ListMcpServersResponse__Output as _verdor_core_v1_ListMcpServersResponse__Output } from '../../../verdor/core/v1/ListMcpServersResponse';
import type { ListModelRegistryOverviewRequest as _verdor_core_v1_ListModelRegistryOverviewRequest, ListModelRegistryOverviewRequest__Output as _verdor_core_v1_ListModelRegistryOverviewRequest__Output } from '../../../verdor/core/v1/ListModelRegistryOverviewRequest';
import type { ListModelRegistryOverviewResponse as _verdor_core_v1_ListModelRegistryOverviewResponse, ListModelRegistryOverviewResponse__Output as _verdor_core_v1_ListModelRegistryOverviewResponse__Output } from '../../../verdor/core/v1/ListModelRegistryOverviewResponse';
import type { ListProviderPresetsRequest as _verdor_core_v1_ListProviderPresetsRequest, ListProviderPresetsRequest__Output as _verdor_core_v1_ListProviderPresetsRequest__Output } from '../../../verdor/core/v1/ListProviderPresetsRequest';
import type { ListProviderPresetsResponse as _verdor_core_v1_ListProviderPresetsResponse, ListProviderPresetsResponse__Output as _verdor_core_v1_ListProviderPresetsResponse__Output } from '../../../verdor/core/v1/ListProviderPresetsResponse';
import type { ReconnectMcpServerRequest as _verdor_core_v1_ReconnectMcpServerRequest, ReconnectMcpServerRequest__Output as _verdor_core_v1_ReconnectMcpServerRequest__Output } from '../../../verdor/core/v1/ReconnectMcpServerRequest';
import type { ReconnectMcpServerResponse as _verdor_core_v1_ReconnectMcpServerResponse, ReconnectMcpServerResponse__Output as _verdor_core_v1_ReconnectMcpServerResponse__Output } from '../../../verdor/core/v1/ReconnectMcpServerResponse';
import type { ResolveModelMetadataRequest as _verdor_core_v1_ResolveModelMetadataRequest, ResolveModelMetadataRequest__Output as _verdor_core_v1_ResolveModelMetadataRequest__Output } from '../../../verdor/core/v1/ResolveModelMetadataRequest';
import type { ResolveModelMetadataResponse as _verdor_core_v1_ResolveModelMetadataResponse, ResolveModelMetadataResponse__Output as _verdor_core_v1_ResolveModelMetadataResponse__Output } from '../../../verdor/core/v1/ResolveModelMetadataResponse';
import type { SaveHarnessThirdPartyModelsRequest as _verdor_core_v1_SaveHarnessThirdPartyModelsRequest, SaveHarnessThirdPartyModelsRequest__Output as _verdor_core_v1_SaveHarnessThirdPartyModelsRequest__Output } from '../../../verdor/core/v1/SaveHarnessThirdPartyModelsRequest';
import type { SaveHarnessThirdPartyModelsResponse as _verdor_core_v1_SaveHarnessThirdPartyModelsResponse, SaveHarnessThirdPartyModelsResponse__Output as _verdor_core_v1_SaveHarnessThirdPartyModelsResponse__Output } from '../../../verdor/core/v1/SaveHarnessThirdPartyModelsResponse';
import type { SearchModelCatalogRequest as _verdor_core_v1_SearchModelCatalogRequest, SearchModelCatalogRequest__Output as _verdor_core_v1_SearchModelCatalogRequest__Output } from '../../../verdor/core/v1/SearchModelCatalogRequest';
import type { SearchModelCatalogResponse as _verdor_core_v1_SearchModelCatalogResponse, SearchModelCatalogResponse__Output as _verdor_core_v1_SearchModelCatalogResponse__Output } from '../../../verdor/core/v1/SearchModelCatalogResponse';
import type { SetDefaultHarnessAccountRequest as _verdor_core_v1_SetDefaultHarnessAccountRequest, SetDefaultHarnessAccountRequest__Output as _verdor_core_v1_SetDefaultHarnessAccountRequest__Output } from '../../../verdor/core/v1/SetDefaultHarnessAccountRequest';
import type { SetDefaultHarnessAccountResponse as _verdor_core_v1_SetDefaultHarnessAccountResponse, SetDefaultHarnessAccountResponse__Output as _verdor_core_v1_SetDefaultHarnessAccountResponse__Output } from '../../../verdor/core/v1/SetDefaultHarnessAccountResponse';
import type { SetHubRelayConfigRequest as _verdor_core_v1_SetHubRelayConfigRequest, SetHubRelayConfigRequest__Output as _verdor_core_v1_SetHubRelayConfigRequest__Output } from '../../../verdor/core/v1/SetHubRelayConfigRequest';
import type { SetHubRelayConfigResponse as _verdor_core_v1_SetHubRelayConfigResponse, SetHubRelayConfigResponse__Output as _verdor_core_v1_SetHubRelayConfigResponse__Output } from '../../../verdor/core/v1/SetHubRelayConfigResponse';
import type { SetMcpServerEnabledRequest as _verdor_core_v1_SetMcpServerEnabledRequest, SetMcpServerEnabledRequest__Output as _verdor_core_v1_SetMcpServerEnabledRequest__Output } from '../../../verdor/core/v1/SetMcpServerEnabledRequest';
import type { SetMcpServerEnabledResponse as _verdor_core_v1_SetMcpServerEnabledResponse, SetMcpServerEnabledResponse__Output as _verdor_core_v1_SetMcpServerEnabledResponse__Output } from '../../../verdor/core/v1/SetMcpServerEnabledResponse';
import type { SetProviderAuthRequest as _verdor_core_v1_SetProviderAuthRequest, SetProviderAuthRequest__Output as _verdor_core_v1_SetProviderAuthRequest__Output } from '../../../verdor/core/v1/SetProviderAuthRequest';
import type { SetProviderAuthResponse as _verdor_core_v1_SetProviderAuthResponse, SetProviderAuthResponse__Output as _verdor_core_v1_SetProviderAuthResponse__Output } from '../../../verdor/core/v1/SetProviderAuthResponse';
import type { TestCapabilityModelRequest as _verdor_core_v1_TestCapabilityModelRequest, TestCapabilityModelRequest__Output as _verdor_core_v1_TestCapabilityModelRequest__Output } from '../../../verdor/core/v1/TestCapabilityModelRequest';
import type { TestCapabilityModelResponse as _verdor_core_v1_TestCapabilityModelResponse, TestCapabilityModelResponse__Output as _verdor_core_v1_TestCapabilityModelResponse__Output } from '../../../verdor/core/v1/TestCapabilityModelResponse';
import type { TestNetworkProxyRequest as _verdor_core_v1_TestNetworkProxyRequest, TestNetworkProxyRequest__Output as _verdor_core_v1_TestNetworkProxyRequest__Output } from '../../../verdor/core/v1/TestNetworkProxyRequest';
import type { TestNetworkProxyResponse as _verdor_core_v1_TestNetworkProxyResponse, TestNetworkProxyResponse__Output as _verdor_core_v1_TestNetworkProxyResponse__Output } from '../../../verdor/core/v1/TestNetworkProxyResponse';
import type { TestProviderConnectionRequest as _verdor_core_v1_TestProviderConnectionRequest, TestProviderConnectionRequest__Output as _verdor_core_v1_TestProviderConnectionRequest__Output } from '../../../verdor/core/v1/TestProviderConnectionRequest';
import type { TestProviderConnectionResponse as _verdor_core_v1_TestProviderConnectionResponse, TestProviderConnectionResponse__Output as _verdor_core_v1_TestProviderConnectionResponse__Output } from '../../../verdor/core/v1/TestProviderConnectionResponse';
import type { UpdateHarnessAccountRequest as _verdor_core_v1_UpdateHarnessAccountRequest, UpdateHarnessAccountRequest__Output as _verdor_core_v1_UpdateHarnessAccountRequest__Output } from '../../../verdor/core/v1/UpdateHarnessAccountRequest';
import type { UpdateHarnessAccountResponse as _verdor_core_v1_UpdateHarnessAccountResponse, UpdateHarnessAccountResponse__Output as _verdor_core_v1_UpdateHarnessAccountResponse__Output } from '../../../verdor/core/v1/UpdateHarnessAccountResponse';
import type { UpdateHarnessConfigRequest as _verdor_core_v1_UpdateHarnessConfigRequest, UpdateHarnessConfigRequest__Output as _verdor_core_v1_UpdateHarnessConfigRequest__Output } from '../../../verdor/core/v1/UpdateHarnessConfigRequest';
import type { UpdateHarnessConfigResponse as _verdor_core_v1_UpdateHarnessConfigResponse, UpdateHarnessConfigResponse__Output as _verdor_core_v1_UpdateHarnessConfigResponse__Output } from '../../../verdor/core/v1/UpdateHarnessConfigResponse';
import type { UpdateSettingsRequest as _verdor_core_v1_UpdateSettingsRequest, UpdateSettingsRequest__Output as _verdor_core_v1_UpdateSettingsRequest__Output } from '../../../verdor/core/v1/UpdateSettingsRequest';
import type { UpdateSettingsResponse as _verdor_core_v1_UpdateSettingsResponse, UpdateSettingsResponse__Output as _verdor_core_v1_UpdateSettingsResponse__Output } from '../../../verdor/core/v1/UpdateSettingsResponse';
import type { UpsertCustomAcpProviderRequest as _verdor_core_v1_UpsertCustomAcpProviderRequest, UpsertCustomAcpProviderRequest__Output as _verdor_core_v1_UpsertCustomAcpProviderRequest__Output } from '../../../verdor/core/v1/UpsertCustomAcpProviderRequest';
import type { UpsertCustomAcpProviderResponse as _verdor_core_v1_UpsertCustomAcpProviderResponse, UpsertCustomAcpProviderResponse__Output as _verdor_core_v1_UpsertCustomAcpProviderResponse__Output } from '../../../verdor/core/v1/UpsertCustomAcpProviderResponse';
import type { UpsertMcpServerRequest as _verdor_core_v1_UpsertMcpServerRequest, UpsertMcpServerRequest__Output as _verdor_core_v1_UpsertMcpServerRequest__Output } from '../../../verdor/core/v1/UpsertMcpServerRequest';
import type { UpsertMcpServerResponse as _verdor_core_v1_UpsertMcpServerResponse, UpsertMcpServerResponse__Output as _verdor_core_v1_UpsertMcpServerResponse__Output } from '../../../verdor/core/v1/UpsertMcpServerResponse';
import type { UpsertModelCatalogBindingRequest as _verdor_core_v1_UpsertModelCatalogBindingRequest, UpsertModelCatalogBindingRequest__Output as _verdor_core_v1_UpsertModelCatalogBindingRequest__Output } from '../../../verdor/core/v1/UpsertModelCatalogBindingRequest';
import type { UpsertModelCatalogBindingResponse as _verdor_core_v1_UpsertModelCatalogBindingResponse, UpsertModelCatalogBindingResponse__Output as _verdor_core_v1_UpsertModelCatalogBindingResponse__Output } from '../../../verdor/core/v1/UpsertModelCatalogBindingResponse';
import type { UpsertModelProviderRequest as _verdor_core_v1_UpsertModelProviderRequest, UpsertModelProviderRequest__Output as _verdor_core_v1_UpsertModelProviderRequest__Output } from '../../../verdor/core/v1/UpsertModelProviderRequest';
import type { UpsertModelProviderResponse as _verdor_core_v1_UpsertModelProviderResponse, UpsertModelProviderResponse__Output as _verdor_core_v1_UpsertModelProviderResponse__Output } from '../../../verdor/core/v1/UpsertModelProviderResponse';

export interface ConfigServiceClient extends grpc.Client {
  CreateHarnessAccount(argument: _verdor_core_v1_CreateHarnessAccountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  CreateHarnessAccount(argument: _verdor_core_v1_CreateHarnessAccountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  CreateHarnessAccount(argument: _verdor_core_v1_CreateHarnessAccountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  CreateHarnessAccount(argument: _verdor_core_v1_CreateHarnessAccountRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  createHarnessAccount(argument: _verdor_core_v1_CreateHarnessAccountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  createHarnessAccount(argument: _verdor_core_v1_CreateHarnessAccountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_CreateHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  createHarnessAccount(argument: _verdor_core_v1_CreateHarnessAccountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_CreateHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  createHarnessAccount(argument: _verdor_core_v1_CreateHarnessAccountRequest, callback: grpc.requestCallback<_verdor_core_v1_CreateHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  
  DeleteCustomAcpProvider(argument: _verdor_core_v1_DeleteCustomAcpProviderRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteCustomAcpProviderResponse__Output>): grpc.ClientUnaryCall;
  DeleteCustomAcpProvider(argument: _verdor_core_v1_DeleteCustomAcpProviderRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteCustomAcpProviderResponse__Output>): grpc.ClientUnaryCall;
  DeleteCustomAcpProvider(argument: _verdor_core_v1_DeleteCustomAcpProviderRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteCustomAcpProviderResponse__Output>): grpc.ClientUnaryCall;
  DeleteCustomAcpProvider(argument: _verdor_core_v1_DeleteCustomAcpProviderRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteCustomAcpProviderResponse__Output>): grpc.ClientUnaryCall;
  deleteCustomAcpProvider(argument: _verdor_core_v1_DeleteCustomAcpProviderRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteCustomAcpProviderResponse__Output>): grpc.ClientUnaryCall;
  deleteCustomAcpProvider(argument: _verdor_core_v1_DeleteCustomAcpProviderRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteCustomAcpProviderResponse__Output>): grpc.ClientUnaryCall;
  deleteCustomAcpProvider(argument: _verdor_core_v1_DeleteCustomAcpProviderRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteCustomAcpProviderResponse__Output>): grpc.ClientUnaryCall;
  deleteCustomAcpProvider(argument: _verdor_core_v1_DeleteCustomAcpProviderRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteCustomAcpProviderResponse__Output>): grpc.ClientUnaryCall;
  
  DeleteHarnessAccount(argument: _verdor_core_v1_DeleteHarnessAccountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  DeleteHarnessAccount(argument: _verdor_core_v1_DeleteHarnessAccountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  DeleteHarnessAccount(argument: _verdor_core_v1_DeleteHarnessAccountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  DeleteHarnessAccount(argument: _verdor_core_v1_DeleteHarnessAccountRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  deleteHarnessAccount(argument: _verdor_core_v1_DeleteHarnessAccountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  deleteHarnessAccount(argument: _verdor_core_v1_DeleteHarnessAccountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  deleteHarnessAccount(argument: _verdor_core_v1_DeleteHarnessAccountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  deleteHarnessAccount(argument: _verdor_core_v1_DeleteHarnessAccountRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  
  DeleteMcpServer(argument: _verdor_core_v1_DeleteMcpServerRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteMcpServerResponse__Output>): grpc.ClientUnaryCall;
  DeleteMcpServer(argument: _verdor_core_v1_DeleteMcpServerRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteMcpServerResponse__Output>): grpc.ClientUnaryCall;
  DeleteMcpServer(argument: _verdor_core_v1_DeleteMcpServerRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteMcpServerResponse__Output>): grpc.ClientUnaryCall;
  DeleteMcpServer(argument: _verdor_core_v1_DeleteMcpServerRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteMcpServerResponse__Output>): grpc.ClientUnaryCall;
  deleteMcpServer(argument: _verdor_core_v1_DeleteMcpServerRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteMcpServerResponse__Output>): grpc.ClientUnaryCall;
  deleteMcpServer(argument: _verdor_core_v1_DeleteMcpServerRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteMcpServerResponse__Output>): grpc.ClientUnaryCall;
  deleteMcpServer(argument: _verdor_core_v1_DeleteMcpServerRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteMcpServerResponse__Output>): grpc.ClientUnaryCall;
  deleteMcpServer(argument: _verdor_core_v1_DeleteMcpServerRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteMcpServerResponse__Output>): grpc.ClientUnaryCall;
  
  DeleteModelCatalogBinding(argument: _verdor_core_v1_DeleteModelCatalogBindingRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteModelCatalogBindingResponse__Output>): grpc.ClientUnaryCall;
  DeleteModelCatalogBinding(argument: _verdor_core_v1_DeleteModelCatalogBindingRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteModelCatalogBindingResponse__Output>): grpc.ClientUnaryCall;
  DeleteModelCatalogBinding(argument: _verdor_core_v1_DeleteModelCatalogBindingRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteModelCatalogBindingResponse__Output>): grpc.ClientUnaryCall;
  DeleteModelCatalogBinding(argument: _verdor_core_v1_DeleteModelCatalogBindingRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteModelCatalogBindingResponse__Output>): grpc.ClientUnaryCall;
  deleteModelCatalogBinding(argument: _verdor_core_v1_DeleteModelCatalogBindingRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteModelCatalogBindingResponse__Output>): grpc.ClientUnaryCall;
  deleteModelCatalogBinding(argument: _verdor_core_v1_DeleteModelCatalogBindingRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteModelCatalogBindingResponse__Output>): grpc.ClientUnaryCall;
  deleteModelCatalogBinding(argument: _verdor_core_v1_DeleteModelCatalogBindingRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteModelCatalogBindingResponse__Output>): grpc.ClientUnaryCall;
  deleteModelCatalogBinding(argument: _verdor_core_v1_DeleteModelCatalogBindingRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteModelCatalogBindingResponse__Output>): grpc.ClientUnaryCall;
  
  DeleteModelProvider(argument: _verdor_core_v1_DeleteModelProviderRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteModelProviderResponse__Output>): grpc.ClientUnaryCall;
  DeleteModelProvider(argument: _verdor_core_v1_DeleteModelProviderRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteModelProviderResponse__Output>): grpc.ClientUnaryCall;
  DeleteModelProvider(argument: _verdor_core_v1_DeleteModelProviderRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteModelProviderResponse__Output>): grpc.ClientUnaryCall;
  DeleteModelProvider(argument: _verdor_core_v1_DeleteModelProviderRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteModelProviderResponse__Output>): grpc.ClientUnaryCall;
  deleteModelProvider(argument: _verdor_core_v1_DeleteModelProviderRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteModelProviderResponse__Output>): grpc.ClientUnaryCall;
  deleteModelProvider(argument: _verdor_core_v1_DeleteModelProviderRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteModelProviderResponse__Output>): grpc.ClientUnaryCall;
  deleteModelProvider(argument: _verdor_core_v1_DeleteModelProviderRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteModelProviderResponse__Output>): grpc.ClientUnaryCall;
  deleteModelProvider(argument: _verdor_core_v1_DeleteModelProviderRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteModelProviderResponse__Output>): grpc.ClientUnaryCall;
  
  DeleteProviderAuth(argument: _verdor_core_v1_DeleteProviderAuthRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  DeleteProviderAuth(argument: _verdor_core_v1_DeleteProviderAuthRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  DeleteProviderAuth(argument: _verdor_core_v1_DeleteProviderAuthRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  DeleteProviderAuth(argument: _verdor_core_v1_DeleteProviderAuthRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  deleteProviderAuth(argument: _verdor_core_v1_DeleteProviderAuthRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  deleteProviderAuth(argument: _verdor_core_v1_DeleteProviderAuthRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DeleteProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  deleteProviderAuth(argument: _verdor_core_v1_DeleteProviderAuthRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DeleteProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  deleteProviderAuth(argument: _verdor_core_v1_DeleteProviderAuthRequest, callback: grpc.requestCallback<_verdor_core_v1_DeleteProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  
  DetectSystemProxy(argument: _verdor_core_v1_DetectSystemProxyRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DetectSystemProxyResponse__Output>): grpc.ClientUnaryCall;
  DetectSystemProxy(argument: _verdor_core_v1_DetectSystemProxyRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DetectSystemProxyResponse__Output>): grpc.ClientUnaryCall;
  DetectSystemProxy(argument: _verdor_core_v1_DetectSystemProxyRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DetectSystemProxyResponse__Output>): grpc.ClientUnaryCall;
  DetectSystemProxy(argument: _verdor_core_v1_DetectSystemProxyRequest, callback: grpc.requestCallback<_verdor_core_v1_DetectSystemProxyResponse__Output>): grpc.ClientUnaryCall;
  detectSystemProxy(argument: _verdor_core_v1_DetectSystemProxyRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DetectSystemProxyResponse__Output>): grpc.ClientUnaryCall;
  detectSystemProxy(argument: _verdor_core_v1_DetectSystemProxyRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_DetectSystemProxyResponse__Output>): grpc.ClientUnaryCall;
  detectSystemProxy(argument: _verdor_core_v1_DetectSystemProxyRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_DetectSystemProxyResponse__Output>): grpc.ClientUnaryCall;
  detectSystemProxy(argument: _verdor_core_v1_DetectSystemProxyRequest, callback: grpc.requestCallback<_verdor_core_v1_DetectSystemProxyResponse__Output>): grpc.ClientUnaryCall;
  
  ExportDiagnosticLogs(argument: _verdor_core_v1_ExportDiagnosticLogsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ExportDiagnosticLogsResponse__Output>): grpc.ClientUnaryCall;
  ExportDiagnosticLogs(argument: _verdor_core_v1_ExportDiagnosticLogsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ExportDiagnosticLogsResponse__Output>): grpc.ClientUnaryCall;
  ExportDiagnosticLogs(argument: _verdor_core_v1_ExportDiagnosticLogsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ExportDiagnosticLogsResponse__Output>): grpc.ClientUnaryCall;
  ExportDiagnosticLogs(argument: _verdor_core_v1_ExportDiagnosticLogsRequest, callback: grpc.requestCallback<_verdor_core_v1_ExportDiagnosticLogsResponse__Output>): grpc.ClientUnaryCall;
  exportDiagnosticLogs(argument: _verdor_core_v1_ExportDiagnosticLogsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ExportDiagnosticLogsResponse__Output>): grpc.ClientUnaryCall;
  exportDiagnosticLogs(argument: _verdor_core_v1_ExportDiagnosticLogsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ExportDiagnosticLogsResponse__Output>): grpc.ClientUnaryCall;
  exportDiagnosticLogs(argument: _verdor_core_v1_ExportDiagnosticLogsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ExportDiagnosticLogsResponse__Output>): grpc.ClientUnaryCall;
  exportDiagnosticLogs(argument: _verdor_core_v1_ExportDiagnosticLogsRequest, callback: grpc.requestCallback<_verdor_core_v1_ExportDiagnosticLogsResponse__Output>): grpc.ClientUnaryCall;
  
  FetchProviderModels(argument: _verdor_core_v1_FetchProviderModelsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_FetchProviderModelsResponse__Output>): grpc.ClientUnaryCall;
  FetchProviderModels(argument: _verdor_core_v1_FetchProviderModelsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_FetchProviderModelsResponse__Output>): grpc.ClientUnaryCall;
  FetchProviderModels(argument: _verdor_core_v1_FetchProviderModelsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_FetchProviderModelsResponse__Output>): grpc.ClientUnaryCall;
  FetchProviderModels(argument: _verdor_core_v1_FetchProviderModelsRequest, callback: grpc.requestCallback<_verdor_core_v1_FetchProviderModelsResponse__Output>): grpc.ClientUnaryCall;
  fetchProviderModels(argument: _verdor_core_v1_FetchProviderModelsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_FetchProviderModelsResponse__Output>): grpc.ClientUnaryCall;
  fetchProviderModels(argument: _verdor_core_v1_FetchProviderModelsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_FetchProviderModelsResponse__Output>): grpc.ClientUnaryCall;
  fetchProviderModels(argument: _verdor_core_v1_FetchProviderModelsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_FetchProviderModelsResponse__Output>): grpc.ClientUnaryCall;
  fetchProviderModels(argument: _verdor_core_v1_FetchProviderModelsRequest, callback: grpc.requestCallback<_verdor_core_v1_FetchProviderModelsResponse__Output>): grpc.ClientUnaryCall;
  
  GetConfigSummary(argument: _verdor_core_v1_GetConfigSummaryRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetConfigSummaryResponse__Output>): grpc.ClientUnaryCall;
  GetConfigSummary(argument: _verdor_core_v1_GetConfigSummaryRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetConfigSummaryResponse__Output>): grpc.ClientUnaryCall;
  GetConfigSummary(argument: _verdor_core_v1_GetConfigSummaryRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetConfigSummaryResponse__Output>): grpc.ClientUnaryCall;
  GetConfigSummary(argument: _verdor_core_v1_GetConfigSummaryRequest, callback: grpc.requestCallback<_verdor_core_v1_GetConfigSummaryResponse__Output>): grpc.ClientUnaryCall;
  getConfigSummary(argument: _verdor_core_v1_GetConfigSummaryRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetConfigSummaryResponse__Output>): grpc.ClientUnaryCall;
  getConfigSummary(argument: _verdor_core_v1_GetConfigSummaryRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetConfigSummaryResponse__Output>): grpc.ClientUnaryCall;
  getConfigSummary(argument: _verdor_core_v1_GetConfigSummaryRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetConfigSummaryResponse__Output>): grpc.ClientUnaryCall;
  getConfigSummary(argument: _verdor_core_v1_GetConfigSummaryRequest, callback: grpc.requestCallback<_verdor_core_v1_GetConfigSummaryResponse__Output>): grpc.ClientUnaryCall;
  
  GetDiagnostics(argument: _verdor_core_v1_GetDiagnosticsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetDiagnosticsResponse__Output>): grpc.ClientUnaryCall;
  GetDiagnostics(argument: _verdor_core_v1_GetDiagnosticsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetDiagnosticsResponse__Output>): grpc.ClientUnaryCall;
  GetDiagnostics(argument: _verdor_core_v1_GetDiagnosticsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetDiagnosticsResponse__Output>): grpc.ClientUnaryCall;
  GetDiagnostics(argument: _verdor_core_v1_GetDiagnosticsRequest, callback: grpc.requestCallback<_verdor_core_v1_GetDiagnosticsResponse__Output>): grpc.ClientUnaryCall;
  getDiagnostics(argument: _verdor_core_v1_GetDiagnosticsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetDiagnosticsResponse__Output>): grpc.ClientUnaryCall;
  getDiagnostics(argument: _verdor_core_v1_GetDiagnosticsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetDiagnosticsResponse__Output>): grpc.ClientUnaryCall;
  getDiagnostics(argument: _verdor_core_v1_GetDiagnosticsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetDiagnosticsResponse__Output>): grpc.ClientUnaryCall;
  getDiagnostics(argument: _verdor_core_v1_GetDiagnosticsRequest, callback: grpc.requestCallback<_verdor_core_v1_GetDiagnosticsResponse__Output>): grpc.ClientUnaryCall;
  
  GetHarnessThirdPartyModels(argument: _verdor_core_v1_GetHarnessThirdPartyModelsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetHarnessThirdPartyModelsResponse__Output>): grpc.ClientUnaryCall;
  GetHarnessThirdPartyModels(argument: _verdor_core_v1_GetHarnessThirdPartyModelsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetHarnessThirdPartyModelsResponse__Output>): grpc.ClientUnaryCall;
  GetHarnessThirdPartyModels(argument: _verdor_core_v1_GetHarnessThirdPartyModelsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetHarnessThirdPartyModelsResponse__Output>): grpc.ClientUnaryCall;
  GetHarnessThirdPartyModels(argument: _verdor_core_v1_GetHarnessThirdPartyModelsRequest, callback: grpc.requestCallback<_verdor_core_v1_GetHarnessThirdPartyModelsResponse__Output>): grpc.ClientUnaryCall;
  getHarnessThirdPartyModels(argument: _verdor_core_v1_GetHarnessThirdPartyModelsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetHarnessThirdPartyModelsResponse__Output>): grpc.ClientUnaryCall;
  getHarnessThirdPartyModels(argument: _verdor_core_v1_GetHarnessThirdPartyModelsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetHarnessThirdPartyModelsResponse__Output>): grpc.ClientUnaryCall;
  getHarnessThirdPartyModels(argument: _verdor_core_v1_GetHarnessThirdPartyModelsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetHarnessThirdPartyModelsResponse__Output>): grpc.ClientUnaryCall;
  getHarnessThirdPartyModels(argument: _verdor_core_v1_GetHarnessThirdPartyModelsRequest, callback: grpc.requestCallback<_verdor_core_v1_GetHarnessThirdPartyModelsResponse__Output>): grpc.ClientUnaryCall;
  
  GetHubRelayStatus(argument: _verdor_core_v1_GetHubRelayStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetHubRelayStatusResponse__Output>): grpc.ClientUnaryCall;
  GetHubRelayStatus(argument: _verdor_core_v1_GetHubRelayStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetHubRelayStatusResponse__Output>): grpc.ClientUnaryCall;
  GetHubRelayStatus(argument: _verdor_core_v1_GetHubRelayStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetHubRelayStatusResponse__Output>): grpc.ClientUnaryCall;
  GetHubRelayStatus(argument: _verdor_core_v1_GetHubRelayStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_GetHubRelayStatusResponse__Output>): grpc.ClientUnaryCall;
  getHubRelayStatus(argument: _verdor_core_v1_GetHubRelayStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetHubRelayStatusResponse__Output>): grpc.ClientUnaryCall;
  getHubRelayStatus(argument: _verdor_core_v1_GetHubRelayStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetHubRelayStatusResponse__Output>): grpc.ClientUnaryCall;
  getHubRelayStatus(argument: _verdor_core_v1_GetHubRelayStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetHubRelayStatusResponse__Output>): grpc.ClientUnaryCall;
  getHubRelayStatus(argument: _verdor_core_v1_GetHubRelayStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_GetHubRelayStatusResponse__Output>): grpc.ClientUnaryCall;
  
  GetIdentity(argument: _verdor_core_v1_GetIdentityRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetIdentityResponse__Output>): grpc.ClientUnaryCall;
  GetIdentity(argument: _verdor_core_v1_GetIdentityRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetIdentityResponse__Output>): grpc.ClientUnaryCall;
  GetIdentity(argument: _verdor_core_v1_GetIdentityRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetIdentityResponse__Output>): grpc.ClientUnaryCall;
  GetIdentity(argument: _verdor_core_v1_GetIdentityRequest, callback: grpc.requestCallback<_verdor_core_v1_GetIdentityResponse__Output>): grpc.ClientUnaryCall;
  getIdentity(argument: _verdor_core_v1_GetIdentityRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetIdentityResponse__Output>): grpc.ClientUnaryCall;
  getIdentity(argument: _verdor_core_v1_GetIdentityRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetIdentityResponse__Output>): grpc.ClientUnaryCall;
  getIdentity(argument: _verdor_core_v1_GetIdentityRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetIdentityResponse__Output>): grpc.ClientUnaryCall;
  getIdentity(argument: _verdor_core_v1_GetIdentityRequest, callback: grpc.requestCallback<_verdor_core_v1_GetIdentityResponse__Output>): grpc.ClientUnaryCall;
  
  GetPlatformAICapabilityStatus(argument: _verdor_core_v1_GetPlatformAICapabilityStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetPlatformAICapabilityStatusResponse__Output>): grpc.ClientUnaryCall;
  GetPlatformAICapabilityStatus(argument: _verdor_core_v1_GetPlatformAICapabilityStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetPlatformAICapabilityStatusResponse__Output>): grpc.ClientUnaryCall;
  GetPlatformAICapabilityStatus(argument: _verdor_core_v1_GetPlatformAICapabilityStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetPlatformAICapabilityStatusResponse__Output>): grpc.ClientUnaryCall;
  GetPlatformAICapabilityStatus(argument: _verdor_core_v1_GetPlatformAICapabilityStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_GetPlatformAICapabilityStatusResponse__Output>): grpc.ClientUnaryCall;
  getPlatformAiCapabilityStatus(argument: _verdor_core_v1_GetPlatformAICapabilityStatusRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetPlatformAICapabilityStatusResponse__Output>): grpc.ClientUnaryCall;
  getPlatformAiCapabilityStatus(argument: _verdor_core_v1_GetPlatformAICapabilityStatusRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_GetPlatformAICapabilityStatusResponse__Output>): grpc.ClientUnaryCall;
  getPlatformAiCapabilityStatus(argument: _verdor_core_v1_GetPlatformAICapabilityStatusRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_GetPlatformAICapabilityStatusResponse__Output>): grpc.ClientUnaryCall;
  getPlatformAiCapabilityStatus(argument: _verdor_core_v1_GetPlatformAICapabilityStatusRequest, callback: grpc.requestCallback<_verdor_core_v1_GetPlatformAICapabilityStatusResponse__Output>): grpc.ClientUnaryCall;
  
  ListHarnessAccounts(argument: _verdor_core_v1_ListHarnessAccountsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessAccountsResponse__Output>): grpc.ClientUnaryCall;
  ListHarnessAccounts(argument: _verdor_core_v1_ListHarnessAccountsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessAccountsResponse__Output>): grpc.ClientUnaryCall;
  ListHarnessAccounts(argument: _verdor_core_v1_ListHarnessAccountsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessAccountsResponse__Output>): grpc.ClientUnaryCall;
  ListHarnessAccounts(argument: _verdor_core_v1_ListHarnessAccountsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessAccountsResponse__Output>): grpc.ClientUnaryCall;
  listHarnessAccounts(argument: _verdor_core_v1_ListHarnessAccountsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessAccountsResponse__Output>): grpc.ClientUnaryCall;
  listHarnessAccounts(argument: _verdor_core_v1_ListHarnessAccountsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessAccountsResponse__Output>): grpc.ClientUnaryCall;
  listHarnessAccounts(argument: _verdor_core_v1_ListHarnessAccountsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessAccountsResponse__Output>): grpc.ClientUnaryCall;
  listHarnessAccounts(argument: _verdor_core_v1_ListHarnessAccountsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListHarnessAccountsResponse__Output>): grpc.ClientUnaryCall;
  
  ListMcpServers(argument: _verdor_core_v1_ListMcpServersRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListMcpServersResponse__Output>): grpc.ClientUnaryCall;
  ListMcpServers(argument: _verdor_core_v1_ListMcpServersRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListMcpServersResponse__Output>): grpc.ClientUnaryCall;
  ListMcpServers(argument: _verdor_core_v1_ListMcpServersRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListMcpServersResponse__Output>): grpc.ClientUnaryCall;
  ListMcpServers(argument: _verdor_core_v1_ListMcpServersRequest, callback: grpc.requestCallback<_verdor_core_v1_ListMcpServersResponse__Output>): grpc.ClientUnaryCall;
  listMcpServers(argument: _verdor_core_v1_ListMcpServersRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListMcpServersResponse__Output>): grpc.ClientUnaryCall;
  listMcpServers(argument: _verdor_core_v1_ListMcpServersRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListMcpServersResponse__Output>): grpc.ClientUnaryCall;
  listMcpServers(argument: _verdor_core_v1_ListMcpServersRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListMcpServersResponse__Output>): grpc.ClientUnaryCall;
  listMcpServers(argument: _verdor_core_v1_ListMcpServersRequest, callback: grpc.requestCallback<_verdor_core_v1_ListMcpServersResponse__Output>): grpc.ClientUnaryCall;
  
  ListModelRegistryOverview(argument: _verdor_core_v1_ListModelRegistryOverviewRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListModelRegistryOverviewResponse__Output>): grpc.ClientUnaryCall;
  ListModelRegistryOverview(argument: _verdor_core_v1_ListModelRegistryOverviewRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListModelRegistryOverviewResponse__Output>): grpc.ClientUnaryCall;
  ListModelRegistryOverview(argument: _verdor_core_v1_ListModelRegistryOverviewRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListModelRegistryOverviewResponse__Output>): grpc.ClientUnaryCall;
  ListModelRegistryOverview(argument: _verdor_core_v1_ListModelRegistryOverviewRequest, callback: grpc.requestCallback<_verdor_core_v1_ListModelRegistryOverviewResponse__Output>): grpc.ClientUnaryCall;
  listModelRegistryOverview(argument: _verdor_core_v1_ListModelRegistryOverviewRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListModelRegistryOverviewResponse__Output>): grpc.ClientUnaryCall;
  listModelRegistryOverview(argument: _verdor_core_v1_ListModelRegistryOverviewRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListModelRegistryOverviewResponse__Output>): grpc.ClientUnaryCall;
  listModelRegistryOverview(argument: _verdor_core_v1_ListModelRegistryOverviewRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListModelRegistryOverviewResponse__Output>): grpc.ClientUnaryCall;
  listModelRegistryOverview(argument: _verdor_core_v1_ListModelRegistryOverviewRequest, callback: grpc.requestCallback<_verdor_core_v1_ListModelRegistryOverviewResponse__Output>): grpc.ClientUnaryCall;
  
  ListProviderPresets(argument: _verdor_core_v1_ListProviderPresetsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListProviderPresetsResponse__Output>): grpc.ClientUnaryCall;
  ListProviderPresets(argument: _verdor_core_v1_ListProviderPresetsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListProviderPresetsResponse__Output>): grpc.ClientUnaryCall;
  ListProviderPresets(argument: _verdor_core_v1_ListProviderPresetsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListProviderPresetsResponse__Output>): grpc.ClientUnaryCall;
  ListProviderPresets(argument: _verdor_core_v1_ListProviderPresetsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListProviderPresetsResponse__Output>): grpc.ClientUnaryCall;
  listProviderPresets(argument: _verdor_core_v1_ListProviderPresetsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListProviderPresetsResponse__Output>): grpc.ClientUnaryCall;
  listProviderPresets(argument: _verdor_core_v1_ListProviderPresetsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ListProviderPresetsResponse__Output>): grpc.ClientUnaryCall;
  listProviderPresets(argument: _verdor_core_v1_ListProviderPresetsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ListProviderPresetsResponse__Output>): grpc.ClientUnaryCall;
  listProviderPresets(argument: _verdor_core_v1_ListProviderPresetsRequest, callback: grpc.requestCallback<_verdor_core_v1_ListProviderPresetsResponse__Output>): grpc.ClientUnaryCall;
  
  ReconnectMcpServer(argument: _verdor_core_v1_ReconnectMcpServerRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReconnectMcpServerResponse__Output>): grpc.ClientUnaryCall;
  ReconnectMcpServer(argument: _verdor_core_v1_ReconnectMcpServerRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReconnectMcpServerResponse__Output>): grpc.ClientUnaryCall;
  ReconnectMcpServer(argument: _verdor_core_v1_ReconnectMcpServerRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReconnectMcpServerResponse__Output>): grpc.ClientUnaryCall;
  ReconnectMcpServer(argument: _verdor_core_v1_ReconnectMcpServerRequest, callback: grpc.requestCallback<_verdor_core_v1_ReconnectMcpServerResponse__Output>): grpc.ClientUnaryCall;
  reconnectMcpServer(argument: _verdor_core_v1_ReconnectMcpServerRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReconnectMcpServerResponse__Output>): grpc.ClientUnaryCall;
  reconnectMcpServer(argument: _verdor_core_v1_ReconnectMcpServerRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ReconnectMcpServerResponse__Output>): grpc.ClientUnaryCall;
  reconnectMcpServer(argument: _verdor_core_v1_ReconnectMcpServerRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ReconnectMcpServerResponse__Output>): grpc.ClientUnaryCall;
  reconnectMcpServer(argument: _verdor_core_v1_ReconnectMcpServerRequest, callback: grpc.requestCallback<_verdor_core_v1_ReconnectMcpServerResponse__Output>): grpc.ClientUnaryCall;
  
  ResolveModelMetadata(argument: _verdor_core_v1_ResolveModelMetadataRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ResolveModelMetadataResponse__Output>): grpc.ClientUnaryCall;
  ResolveModelMetadata(argument: _verdor_core_v1_ResolveModelMetadataRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ResolveModelMetadataResponse__Output>): grpc.ClientUnaryCall;
  ResolveModelMetadata(argument: _verdor_core_v1_ResolveModelMetadataRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ResolveModelMetadataResponse__Output>): grpc.ClientUnaryCall;
  ResolveModelMetadata(argument: _verdor_core_v1_ResolveModelMetadataRequest, callback: grpc.requestCallback<_verdor_core_v1_ResolveModelMetadataResponse__Output>): grpc.ClientUnaryCall;
  resolveModelMetadata(argument: _verdor_core_v1_ResolveModelMetadataRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ResolveModelMetadataResponse__Output>): grpc.ClientUnaryCall;
  resolveModelMetadata(argument: _verdor_core_v1_ResolveModelMetadataRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_ResolveModelMetadataResponse__Output>): grpc.ClientUnaryCall;
  resolveModelMetadata(argument: _verdor_core_v1_ResolveModelMetadataRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_ResolveModelMetadataResponse__Output>): grpc.ClientUnaryCall;
  resolveModelMetadata(argument: _verdor_core_v1_ResolveModelMetadataRequest, callback: grpc.requestCallback<_verdor_core_v1_ResolveModelMetadataResponse__Output>): grpc.ClientUnaryCall;
  
  SaveHarnessThirdPartyModels(argument: _verdor_core_v1_SaveHarnessThirdPartyModelsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SaveHarnessThirdPartyModelsResponse__Output>): grpc.ClientUnaryCall;
  SaveHarnessThirdPartyModels(argument: _verdor_core_v1_SaveHarnessThirdPartyModelsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SaveHarnessThirdPartyModelsResponse__Output>): grpc.ClientUnaryCall;
  SaveHarnessThirdPartyModels(argument: _verdor_core_v1_SaveHarnessThirdPartyModelsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SaveHarnessThirdPartyModelsResponse__Output>): grpc.ClientUnaryCall;
  SaveHarnessThirdPartyModels(argument: _verdor_core_v1_SaveHarnessThirdPartyModelsRequest, callback: grpc.requestCallback<_verdor_core_v1_SaveHarnessThirdPartyModelsResponse__Output>): grpc.ClientUnaryCall;
  saveHarnessThirdPartyModels(argument: _verdor_core_v1_SaveHarnessThirdPartyModelsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SaveHarnessThirdPartyModelsResponse__Output>): grpc.ClientUnaryCall;
  saveHarnessThirdPartyModels(argument: _verdor_core_v1_SaveHarnessThirdPartyModelsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SaveHarnessThirdPartyModelsResponse__Output>): grpc.ClientUnaryCall;
  saveHarnessThirdPartyModels(argument: _verdor_core_v1_SaveHarnessThirdPartyModelsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SaveHarnessThirdPartyModelsResponse__Output>): grpc.ClientUnaryCall;
  saveHarnessThirdPartyModels(argument: _verdor_core_v1_SaveHarnessThirdPartyModelsRequest, callback: grpc.requestCallback<_verdor_core_v1_SaveHarnessThirdPartyModelsResponse__Output>): grpc.ClientUnaryCall;
  
  SearchModelCatalog(argument: _verdor_core_v1_SearchModelCatalogRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SearchModelCatalogResponse__Output>): grpc.ClientUnaryCall;
  SearchModelCatalog(argument: _verdor_core_v1_SearchModelCatalogRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SearchModelCatalogResponse__Output>): grpc.ClientUnaryCall;
  SearchModelCatalog(argument: _verdor_core_v1_SearchModelCatalogRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SearchModelCatalogResponse__Output>): grpc.ClientUnaryCall;
  SearchModelCatalog(argument: _verdor_core_v1_SearchModelCatalogRequest, callback: grpc.requestCallback<_verdor_core_v1_SearchModelCatalogResponse__Output>): grpc.ClientUnaryCall;
  searchModelCatalog(argument: _verdor_core_v1_SearchModelCatalogRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SearchModelCatalogResponse__Output>): grpc.ClientUnaryCall;
  searchModelCatalog(argument: _verdor_core_v1_SearchModelCatalogRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SearchModelCatalogResponse__Output>): grpc.ClientUnaryCall;
  searchModelCatalog(argument: _verdor_core_v1_SearchModelCatalogRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SearchModelCatalogResponse__Output>): grpc.ClientUnaryCall;
  searchModelCatalog(argument: _verdor_core_v1_SearchModelCatalogRequest, callback: grpc.requestCallback<_verdor_core_v1_SearchModelCatalogResponse__Output>): grpc.ClientUnaryCall;
  
  SetDefaultHarnessAccount(argument: _verdor_core_v1_SetDefaultHarnessAccountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetDefaultHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  SetDefaultHarnessAccount(argument: _verdor_core_v1_SetDefaultHarnessAccountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetDefaultHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  SetDefaultHarnessAccount(argument: _verdor_core_v1_SetDefaultHarnessAccountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetDefaultHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  SetDefaultHarnessAccount(argument: _verdor_core_v1_SetDefaultHarnessAccountRequest, callback: grpc.requestCallback<_verdor_core_v1_SetDefaultHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  setDefaultHarnessAccount(argument: _verdor_core_v1_SetDefaultHarnessAccountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetDefaultHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  setDefaultHarnessAccount(argument: _verdor_core_v1_SetDefaultHarnessAccountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetDefaultHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  setDefaultHarnessAccount(argument: _verdor_core_v1_SetDefaultHarnessAccountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetDefaultHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  setDefaultHarnessAccount(argument: _verdor_core_v1_SetDefaultHarnessAccountRequest, callback: grpc.requestCallback<_verdor_core_v1_SetDefaultHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  
  SetHubRelayConfig(argument: _verdor_core_v1_SetHubRelayConfigRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetHubRelayConfigResponse__Output>): grpc.ClientUnaryCall;
  SetHubRelayConfig(argument: _verdor_core_v1_SetHubRelayConfigRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetHubRelayConfigResponse__Output>): grpc.ClientUnaryCall;
  SetHubRelayConfig(argument: _verdor_core_v1_SetHubRelayConfigRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetHubRelayConfigResponse__Output>): grpc.ClientUnaryCall;
  SetHubRelayConfig(argument: _verdor_core_v1_SetHubRelayConfigRequest, callback: grpc.requestCallback<_verdor_core_v1_SetHubRelayConfigResponse__Output>): grpc.ClientUnaryCall;
  setHubRelayConfig(argument: _verdor_core_v1_SetHubRelayConfigRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetHubRelayConfigResponse__Output>): grpc.ClientUnaryCall;
  setHubRelayConfig(argument: _verdor_core_v1_SetHubRelayConfigRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetHubRelayConfigResponse__Output>): grpc.ClientUnaryCall;
  setHubRelayConfig(argument: _verdor_core_v1_SetHubRelayConfigRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetHubRelayConfigResponse__Output>): grpc.ClientUnaryCall;
  setHubRelayConfig(argument: _verdor_core_v1_SetHubRelayConfigRequest, callback: grpc.requestCallback<_verdor_core_v1_SetHubRelayConfigResponse__Output>): grpc.ClientUnaryCall;
  
  SetMcpServerEnabled(argument: _verdor_core_v1_SetMcpServerEnabledRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetMcpServerEnabledResponse__Output>): grpc.ClientUnaryCall;
  SetMcpServerEnabled(argument: _verdor_core_v1_SetMcpServerEnabledRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetMcpServerEnabledResponse__Output>): grpc.ClientUnaryCall;
  SetMcpServerEnabled(argument: _verdor_core_v1_SetMcpServerEnabledRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetMcpServerEnabledResponse__Output>): grpc.ClientUnaryCall;
  SetMcpServerEnabled(argument: _verdor_core_v1_SetMcpServerEnabledRequest, callback: grpc.requestCallback<_verdor_core_v1_SetMcpServerEnabledResponse__Output>): grpc.ClientUnaryCall;
  setMcpServerEnabled(argument: _verdor_core_v1_SetMcpServerEnabledRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetMcpServerEnabledResponse__Output>): grpc.ClientUnaryCall;
  setMcpServerEnabled(argument: _verdor_core_v1_SetMcpServerEnabledRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetMcpServerEnabledResponse__Output>): grpc.ClientUnaryCall;
  setMcpServerEnabled(argument: _verdor_core_v1_SetMcpServerEnabledRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetMcpServerEnabledResponse__Output>): grpc.ClientUnaryCall;
  setMcpServerEnabled(argument: _verdor_core_v1_SetMcpServerEnabledRequest, callback: grpc.requestCallback<_verdor_core_v1_SetMcpServerEnabledResponse__Output>): grpc.ClientUnaryCall;
  
  SetProviderAuth(argument: _verdor_core_v1_SetProviderAuthRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  SetProviderAuth(argument: _verdor_core_v1_SetProviderAuthRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  SetProviderAuth(argument: _verdor_core_v1_SetProviderAuthRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  SetProviderAuth(argument: _verdor_core_v1_SetProviderAuthRequest, callback: grpc.requestCallback<_verdor_core_v1_SetProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  setProviderAuth(argument: _verdor_core_v1_SetProviderAuthRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  setProviderAuth(argument: _verdor_core_v1_SetProviderAuthRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_SetProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  setProviderAuth(argument: _verdor_core_v1_SetProviderAuthRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_SetProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  setProviderAuth(argument: _verdor_core_v1_SetProviderAuthRequest, callback: grpc.requestCallback<_verdor_core_v1_SetProviderAuthResponse__Output>): grpc.ClientUnaryCall;
  
  TestCapabilityModel(argument: _verdor_core_v1_TestCapabilityModelRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TestCapabilityModelResponse__Output>): grpc.ClientUnaryCall;
  TestCapabilityModel(argument: _verdor_core_v1_TestCapabilityModelRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_TestCapabilityModelResponse__Output>): grpc.ClientUnaryCall;
  TestCapabilityModel(argument: _verdor_core_v1_TestCapabilityModelRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TestCapabilityModelResponse__Output>): grpc.ClientUnaryCall;
  TestCapabilityModel(argument: _verdor_core_v1_TestCapabilityModelRequest, callback: grpc.requestCallback<_verdor_core_v1_TestCapabilityModelResponse__Output>): grpc.ClientUnaryCall;
  testCapabilityModel(argument: _verdor_core_v1_TestCapabilityModelRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TestCapabilityModelResponse__Output>): grpc.ClientUnaryCall;
  testCapabilityModel(argument: _verdor_core_v1_TestCapabilityModelRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_TestCapabilityModelResponse__Output>): grpc.ClientUnaryCall;
  testCapabilityModel(argument: _verdor_core_v1_TestCapabilityModelRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TestCapabilityModelResponse__Output>): grpc.ClientUnaryCall;
  testCapabilityModel(argument: _verdor_core_v1_TestCapabilityModelRequest, callback: grpc.requestCallback<_verdor_core_v1_TestCapabilityModelResponse__Output>): grpc.ClientUnaryCall;
  
  TestNetworkProxy(argument: _verdor_core_v1_TestNetworkProxyRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TestNetworkProxyResponse__Output>): grpc.ClientUnaryCall;
  TestNetworkProxy(argument: _verdor_core_v1_TestNetworkProxyRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_TestNetworkProxyResponse__Output>): grpc.ClientUnaryCall;
  TestNetworkProxy(argument: _verdor_core_v1_TestNetworkProxyRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TestNetworkProxyResponse__Output>): grpc.ClientUnaryCall;
  TestNetworkProxy(argument: _verdor_core_v1_TestNetworkProxyRequest, callback: grpc.requestCallback<_verdor_core_v1_TestNetworkProxyResponse__Output>): grpc.ClientUnaryCall;
  testNetworkProxy(argument: _verdor_core_v1_TestNetworkProxyRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TestNetworkProxyResponse__Output>): grpc.ClientUnaryCall;
  testNetworkProxy(argument: _verdor_core_v1_TestNetworkProxyRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_TestNetworkProxyResponse__Output>): grpc.ClientUnaryCall;
  testNetworkProxy(argument: _verdor_core_v1_TestNetworkProxyRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TestNetworkProxyResponse__Output>): grpc.ClientUnaryCall;
  testNetworkProxy(argument: _verdor_core_v1_TestNetworkProxyRequest, callback: grpc.requestCallback<_verdor_core_v1_TestNetworkProxyResponse__Output>): grpc.ClientUnaryCall;
  
  TestProviderConnection(argument: _verdor_core_v1_TestProviderConnectionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TestProviderConnectionResponse__Output>): grpc.ClientUnaryCall;
  TestProviderConnection(argument: _verdor_core_v1_TestProviderConnectionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_TestProviderConnectionResponse__Output>): grpc.ClientUnaryCall;
  TestProviderConnection(argument: _verdor_core_v1_TestProviderConnectionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TestProviderConnectionResponse__Output>): grpc.ClientUnaryCall;
  TestProviderConnection(argument: _verdor_core_v1_TestProviderConnectionRequest, callback: grpc.requestCallback<_verdor_core_v1_TestProviderConnectionResponse__Output>): grpc.ClientUnaryCall;
  testProviderConnection(argument: _verdor_core_v1_TestProviderConnectionRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TestProviderConnectionResponse__Output>): grpc.ClientUnaryCall;
  testProviderConnection(argument: _verdor_core_v1_TestProviderConnectionRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_TestProviderConnectionResponse__Output>): grpc.ClientUnaryCall;
  testProviderConnection(argument: _verdor_core_v1_TestProviderConnectionRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_TestProviderConnectionResponse__Output>): grpc.ClientUnaryCall;
  testProviderConnection(argument: _verdor_core_v1_TestProviderConnectionRequest, callback: grpc.requestCallback<_verdor_core_v1_TestProviderConnectionResponse__Output>): grpc.ClientUnaryCall;
  
  UpdateHarnessAccount(argument: _verdor_core_v1_UpdateHarnessAccountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  UpdateHarnessAccount(argument: _verdor_core_v1_UpdateHarnessAccountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  UpdateHarnessAccount(argument: _verdor_core_v1_UpdateHarnessAccountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  UpdateHarnessAccount(argument: _verdor_core_v1_UpdateHarnessAccountRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  updateHarnessAccount(argument: _verdor_core_v1_UpdateHarnessAccountRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  updateHarnessAccount(argument: _verdor_core_v1_UpdateHarnessAccountRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  updateHarnessAccount(argument: _verdor_core_v1_UpdateHarnessAccountRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  updateHarnessAccount(argument: _verdor_core_v1_UpdateHarnessAccountRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessAccountResponse__Output>): grpc.ClientUnaryCall;
  
  UpdateHarnessConfig(argument: _verdor_core_v1_UpdateHarnessConfigRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessConfigResponse__Output>): grpc.ClientUnaryCall;
  UpdateHarnessConfig(argument: _verdor_core_v1_UpdateHarnessConfigRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessConfigResponse__Output>): grpc.ClientUnaryCall;
  UpdateHarnessConfig(argument: _verdor_core_v1_UpdateHarnessConfigRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessConfigResponse__Output>): grpc.ClientUnaryCall;
  UpdateHarnessConfig(argument: _verdor_core_v1_UpdateHarnessConfigRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessConfigResponse__Output>): grpc.ClientUnaryCall;
  updateHarnessConfig(argument: _verdor_core_v1_UpdateHarnessConfigRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessConfigResponse__Output>): grpc.ClientUnaryCall;
  updateHarnessConfig(argument: _verdor_core_v1_UpdateHarnessConfigRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessConfigResponse__Output>): grpc.ClientUnaryCall;
  updateHarnessConfig(argument: _verdor_core_v1_UpdateHarnessConfigRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessConfigResponse__Output>): grpc.ClientUnaryCall;
  updateHarnessConfig(argument: _verdor_core_v1_UpdateHarnessConfigRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateHarnessConfigResponse__Output>): grpc.ClientUnaryCall;
  
  UpdateSettings(argument: _verdor_core_v1_UpdateSettingsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateSettingsResponse__Output>): grpc.ClientUnaryCall;
  UpdateSettings(argument: _verdor_core_v1_UpdateSettingsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateSettingsResponse__Output>): grpc.ClientUnaryCall;
  UpdateSettings(argument: _verdor_core_v1_UpdateSettingsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateSettingsResponse__Output>): grpc.ClientUnaryCall;
  UpdateSettings(argument: _verdor_core_v1_UpdateSettingsRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateSettingsResponse__Output>): grpc.ClientUnaryCall;
  updateSettings(argument: _verdor_core_v1_UpdateSettingsRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateSettingsResponse__Output>): grpc.ClientUnaryCall;
  updateSettings(argument: _verdor_core_v1_UpdateSettingsRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpdateSettingsResponse__Output>): grpc.ClientUnaryCall;
  updateSettings(argument: _verdor_core_v1_UpdateSettingsRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpdateSettingsResponse__Output>): grpc.ClientUnaryCall;
  updateSettings(argument: _verdor_core_v1_UpdateSettingsRequest, callback: grpc.requestCallback<_verdor_core_v1_UpdateSettingsResponse__Output>): grpc.ClientUnaryCall;
  
  UpsertCustomAcpProvider(argument: _verdor_core_v1_UpsertCustomAcpProviderRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertCustomAcpProviderResponse__Output>): grpc.ClientUnaryCall;
  UpsertCustomAcpProvider(argument: _verdor_core_v1_UpsertCustomAcpProviderRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertCustomAcpProviderResponse__Output>): grpc.ClientUnaryCall;
  UpsertCustomAcpProvider(argument: _verdor_core_v1_UpsertCustomAcpProviderRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertCustomAcpProviderResponse__Output>): grpc.ClientUnaryCall;
  UpsertCustomAcpProvider(argument: _verdor_core_v1_UpsertCustomAcpProviderRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertCustomAcpProviderResponse__Output>): grpc.ClientUnaryCall;
  upsertCustomAcpProvider(argument: _verdor_core_v1_UpsertCustomAcpProviderRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertCustomAcpProviderResponse__Output>): grpc.ClientUnaryCall;
  upsertCustomAcpProvider(argument: _verdor_core_v1_UpsertCustomAcpProviderRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertCustomAcpProviderResponse__Output>): grpc.ClientUnaryCall;
  upsertCustomAcpProvider(argument: _verdor_core_v1_UpsertCustomAcpProviderRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertCustomAcpProviderResponse__Output>): grpc.ClientUnaryCall;
  upsertCustomAcpProvider(argument: _verdor_core_v1_UpsertCustomAcpProviderRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertCustomAcpProviderResponse__Output>): grpc.ClientUnaryCall;
  
  UpsertMcpServer(argument: _verdor_core_v1_UpsertMcpServerRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertMcpServerResponse__Output>): grpc.ClientUnaryCall;
  UpsertMcpServer(argument: _verdor_core_v1_UpsertMcpServerRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertMcpServerResponse__Output>): grpc.ClientUnaryCall;
  UpsertMcpServer(argument: _verdor_core_v1_UpsertMcpServerRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertMcpServerResponse__Output>): grpc.ClientUnaryCall;
  UpsertMcpServer(argument: _verdor_core_v1_UpsertMcpServerRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertMcpServerResponse__Output>): grpc.ClientUnaryCall;
  upsertMcpServer(argument: _verdor_core_v1_UpsertMcpServerRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertMcpServerResponse__Output>): grpc.ClientUnaryCall;
  upsertMcpServer(argument: _verdor_core_v1_UpsertMcpServerRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertMcpServerResponse__Output>): grpc.ClientUnaryCall;
  upsertMcpServer(argument: _verdor_core_v1_UpsertMcpServerRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertMcpServerResponse__Output>): grpc.ClientUnaryCall;
  upsertMcpServer(argument: _verdor_core_v1_UpsertMcpServerRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertMcpServerResponse__Output>): grpc.ClientUnaryCall;
  
  UpsertModelCatalogBinding(argument: _verdor_core_v1_UpsertModelCatalogBindingRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelCatalogBindingResponse__Output>): grpc.ClientUnaryCall;
  UpsertModelCatalogBinding(argument: _verdor_core_v1_UpsertModelCatalogBindingRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelCatalogBindingResponse__Output>): grpc.ClientUnaryCall;
  UpsertModelCatalogBinding(argument: _verdor_core_v1_UpsertModelCatalogBindingRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelCatalogBindingResponse__Output>): grpc.ClientUnaryCall;
  UpsertModelCatalogBinding(argument: _verdor_core_v1_UpsertModelCatalogBindingRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelCatalogBindingResponse__Output>): grpc.ClientUnaryCall;
  upsertModelCatalogBinding(argument: _verdor_core_v1_UpsertModelCatalogBindingRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelCatalogBindingResponse__Output>): grpc.ClientUnaryCall;
  upsertModelCatalogBinding(argument: _verdor_core_v1_UpsertModelCatalogBindingRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelCatalogBindingResponse__Output>): grpc.ClientUnaryCall;
  upsertModelCatalogBinding(argument: _verdor_core_v1_UpsertModelCatalogBindingRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelCatalogBindingResponse__Output>): grpc.ClientUnaryCall;
  upsertModelCatalogBinding(argument: _verdor_core_v1_UpsertModelCatalogBindingRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelCatalogBindingResponse__Output>): grpc.ClientUnaryCall;
  
  UpsertModelProvider(argument: _verdor_core_v1_UpsertModelProviderRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelProviderResponse__Output>): grpc.ClientUnaryCall;
  UpsertModelProvider(argument: _verdor_core_v1_UpsertModelProviderRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelProviderResponse__Output>): grpc.ClientUnaryCall;
  UpsertModelProvider(argument: _verdor_core_v1_UpsertModelProviderRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelProviderResponse__Output>): grpc.ClientUnaryCall;
  UpsertModelProvider(argument: _verdor_core_v1_UpsertModelProviderRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelProviderResponse__Output>): grpc.ClientUnaryCall;
  upsertModelProvider(argument: _verdor_core_v1_UpsertModelProviderRequest, metadata: grpc.Metadata, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelProviderResponse__Output>): grpc.ClientUnaryCall;
  upsertModelProvider(argument: _verdor_core_v1_UpsertModelProviderRequest, metadata: grpc.Metadata, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelProviderResponse__Output>): grpc.ClientUnaryCall;
  upsertModelProvider(argument: _verdor_core_v1_UpsertModelProviderRequest, options: grpc.CallOptions, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelProviderResponse__Output>): grpc.ClientUnaryCall;
  upsertModelProvider(argument: _verdor_core_v1_UpsertModelProviderRequest, callback: grpc.requestCallback<_verdor_core_v1_UpsertModelProviderResponse__Output>): grpc.ClientUnaryCall;
  
}

export interface ConfigServiceHandlers extends grpc.UntypedServiceImplementation {
  CreateHarnessAccount: grpc.handleUnaryCall<_verdor_core_v1_CreateHarnessAccountRequest__Output, _verdor_core_v1_CreateHarnessAccountResponse>;
  
  DeleteCustomAcpProvider: grpc.handleUnaryCall<_verdor_core_v1_DeleteCustomAcpProviderRequest__Output, _verdor_core_v1_DeleteCustomAcpProviderResponse>;
  
  DeleteHarnessAccount: grpc.handleUnaryCall<_verdor_core_v1_DeleteHarnessAccountRequest__Output, _verdor_core_v1_DeleteHarnessAccountResponse>;
  
  DeleteMcpServer: grpc.handleUnaryCall<_verdor_core_v1_DeleteMcpServerRequest__Output, _verdor_core_v1_DeleteMcpServerResponse>;
  
  DeleteModelCatalogBinding: grpc.handleUnaryCall<_verdor_core_v1_DeleteModelCatalogBindingRequest__Output, _verdor_core_v1_DeleteModelCatalogBindingResponse>;
  
  DeleteModelProvider: grpc.handleUnaryCall<_verdor_core_v1_DeleteModelProviderRequest__Output, _verdor_core_v1_DeleteModelProviderResponse>;
  
  DeleteProviderAuth: grpc.handleUnaryCall<_verdor_core_v1_DeleteProviderAuthRequest__Output, _verdor_core_v1_DeleteProviderAuthResponse>;
  
  DetectSystemProxy: grpc.handleUnaryCall<_verdor_core_v1_DetectSystemProxyRequest__Output, _verdor_core_v1_DetectSystemProxyResponse>;
  
  ExportDiagnosticLogs: grpc.handleUnaryCall<_verdor_core_v1_ExportDiagnosticLogsRequest__Output, _verdor_core_v1_ExportDiagnosticLogsResponse>;
  
  FetchProviderModels: grpc.handleUnaryCall<_verdor_core_v1_FetchProviderModelsRequest__Output, _verdor_core_v1_FetchProviderModelsResponse>;
  
  GetConfigSummary: grpc.handleUnaryCall<_verdor_core_v1_GetConfigSummaryRequest__Output, _verdor_core_v1_GetConfigSummaryResponse>;
  
  GetDiagnostics: grpc.handleUnaryCall<_verdor_core_v1_GetDiagnosticsRequest__Output, _verdor_core_v1_GetDiagnosticsResponse>;
  
  GetHarnessThirdPartyModels: grpc.handleUnaryCall<_verdor_core_v1_GetHarnessThirdPartyModelsRequest__Output, _verdor_core_v1_GetHarnessThirdPartyModelsResponse>;
  
  GetHubRelayStatus: grpc.handleUnaryCall<_verdor_core_v1_GetHubRelayStatusRequest__Output, _verdor_core_v1_GetHubRelayStatusResponse>;
  
  GetIdentity: grpc.handleUnaryCall<_verdor_core_v1_GetIdentityRequest__Output, _verdor_core_v1_GetIdentityResponse>;
  
  GetPlatformAICapabilityStatus: grpc.handleUnaryCall<_verdor_core_v1_GetPlatformAICapabilityStatusRequest__Output, _verdor_core_v1_GetPlatformAICapabilityStatusResponse>;
  
  ListHarnessAccounts: grpc.handleUnaryCall<_verdor_core_v1_ListHarnessAccountsRequest__Output, _verdor_core_v1_ListHarnessAccountsResponse>;
  
  ListMcpServers: grpc.handleUnaryCall<_verdor_core_v1_ListMcpServersRequest__Output, _verdor_core_v1_ListMcpServersResponse>;
  
  ListModelRegistryOverview: grpc.handleUnaryCall<_verdor_core_v1_ListModelRegistryOverviewRequest__Output, _verdor_core_v1_ListModelRegistryOverviewResponse>;
  
  ListProviderPresets: grpc.handleUnaryCall<_verdor_core_v1_ListProviderPresetsRequest__Output, _verdor_core_v1_ListProviderPresetsResponse>;
  
  ReconnectMcpServer: grpc.handleUnaryCall<_verdor_core_v1_ReconnectMcpServerRequest__Output, _verdor_core_v1_ReconnectMcpServerResponse>;
  
  ResolveModelMetadata: grpc.handleUnaryCall<_verdor_core_v1_ResolveModelMetadataRequest__Output, _verdor_core_v1_ResolveModelMetadataResponse>;
  
  SaveHarnessThirdPartyModels: grpc.handleUnaryCall<_verdor_core_v1_SaveHarnessThirdPartyModelsRequest__Output, _verdor_core_v1_SaveHarnessThirdPartyModelsResponse>;
  
  SearchModelCatalog: grpc.handleUnaryCall<_verdor_core_v1_SearchModelCatalogRequest__Output, _verdor_core_v1_SearchModelCatalogResponse>;
  
  SetDefaultHarnessAccount: grpc.handleUnaryCall<_verdor_core_v1_SetDefaultHarnessAccountRequest__Output, _verdor_core_v1_SetDefaultHarnessAccountResponse>;
  
  SetHubRelayConfig: grpc.handleUnaryCall<_verdor_core_v1_SetHubRelayConfigRequest__Output, _verdor_core_v1_SetHubRelayConfigResponse>;
  
  SetMcpServerEnabled: grpc.handleUnaryCall<_verdor_core_v1_SetMcpServerEnabledRequest__Output, _verdor_core_v1_SetMcpServerEnabledResponse>;
  
  SetProviderAuth: grpc.handleUnaryCall<_verdor_core_v1_SetProviderAuthRequest__Output, _verdor_core_v1_SetProviderAuthResponse>;
  
  TestCapabilityModel: grpc.handleUnaryCall<_verdor_core_v1_TestCapabilityModelRequest__Output, _verdor_core_v1_TestCapabilityModelResponse>;
  
  TestNetworkProxy: grpc.handleUnaryCall<_verdor_core_v1_TestNetworkProxyRequest__Output, _verdor_core_v1_TestNetworkProxyResponse>;
  
  TestProviderConnection: grpc.handleUnaryCall<_verdor_core_v1_TestProviderConnectionRequest__Output, _verdor_core_v1_TestProviderConnectionResponse>;
  
  UpdateHarnessAccount: grpc.handleUnaryCall<_verdor_core_v1_UpdateHarnessAccountRequest__Output, _verdor_core_v1_UpdateHarnessAccountResponse>;
  
  UpdateHarnessConfig: grpc.handleUnaryCall<_verdor_core_v1_UpdateHarnessConfigRequest__Output, _verdor_core_v1_UpdateHarnessConfigResponse>;
  
  UpdateSettings: grpc.handleUnaryCall<_verdor_core_v1_UpdateSettingsRequest__Output, _verdor_core_v1_UpdateSettingsResponse>;
  
  UpsertCustomAcpProvider: grpc.handleUnaryCall<_verdor_core_v1_UpsertCustomAcpProviderRequest__Output, _verdor_core_v1_UpsertCustomAcpProviderResponse>;
  
  UpsertMcpServer: grpc.handleUnaryCall<_verdor_core_v1_UpsertMcpServerRequest__Output, _verdor_core_v1_UpsertMcpServerResponse>;
  
  UpsertModelCatalogBinding: grpc.handleUnaryCall<_verdor_core_v1_UpsertModelCatalogBindingRequest__Output, _verdor_core_v1_UpsertModelCatalogBindingResponse>;
  
  UpsertModelProvider: grpc.handleUnaryCall<_verdor_core_v1_UpsertModelProviderRequest__Output, _verdor_core_v1_UpsertModelProviderResponse>;
  
}

export interface ConfigServiceDefinition extends grpc.ServiceDefinition {
  CreateHarnessAccount: MethodDefinition<_verdor_core_v1_CreateHarnessAccountRequest, _verdor_core_v1_CreateHarnessAccountResponse, _verdor_core_v1_CreateHarnessAccountRequest__Output, _verdor_core_v1_CreateHarnessAccountResponse__Output>
  DeleteCustomAcpProvider: MethodDefinition<_verdor_core_v1_DeleteCustomAcpProviderRequest, _verdor_core_v1_DeleteCustomAcpProviderResponse, _verdor_core_v1_DeleteCustomAcpProviderRequest__Output, _verdor_core_v1_DeleteCustomAcpProviderResponse__Output>
  DeleteHarnessAccount: MethodDefinition<_verdor_core_v1_DeleteHarnessAccountRequest, _verdor_core_v1_DeleteHarnessAccountResponse, _verdor_core_v1_DeleteHarnessAccountRequest__Output, _verdor_core_v1_DeleteHarnessAccountResponse__Output>
  DeleteMcpServer: MethodDefinition<_verdor_core_v1_DeleteMcpServerRequest, _verdor_core_v1_DeleteMcpServerResponse, _verdor_core_v1_DeleteMcpServerRequest__Output, _verdor_core_v1_DeleteMcpServerResponse__Output>
  DeleteModelCatalogBinding: MethodDefinition<_verdor_core_v1_DeleteModelCatalogBindingRequest, _verdor_core_v1_DeleteModelCatalogBindingResponse, _verdor_core_v1_DeleteModelCatalogBindingRequest__Output, _verdor_core_v1_DeleteModelCatalogBindingResponse__Output>
  DeleteModelProvider: MethodDefinition<_verdor_core_v1_DeleteModelProviderRequest, _verdor_core_v1_DeleteModelProviderResponse, _verdor_core_v1_DeleteModelProviderRequest__Output, _verdor_core_v1_DeleteModelProviderResponse__Output>
  DeleteProviderAuth: MethodDefinition<_verdor_core_v1_DeleteProviderAuthRequest, _verdor_core_v1_DeleteProviderAuthResponse, _verdor_core_v1_DeleteProviderAuthRequest__Output, _verdor_core_v1_DeleteProviderAuthResponse__Output>
  DetectSystemProxy: MethodDefinition<_verdor_core_v1_DetectSystemProxyRequest, _verdor_core_v1_DetectSystemProxyResponse, _verdor_core_v1_DetectSystemProxyRequest__Output, _verdor_core_v1_DetectSystemProxyResponse__Output>
  ExportDiagnosticLogs: MethodDefinition<_verdor_core_v1_ExportDiagnosticLogsRequest, _verdor_core_v1_ExportDiagnosticLogsResponse, _verdor_core_v1_ExportDiagnosticLogsRequest__Output, _verdor_core_v1_ExportDiagnosticLogsResponse__Output>
  FetchProviderModels: MethodDefinition<_verdor_core_v1_FetchProviderModelsRequest, _verdor_core_v1_FetchProviderModelsResponse, _verdor_core_v1_FetchProviderModelsRequest__Output, _verdor_core_v1_FetchProviderModelsResponse__Output>
  GetConfigSummary: MethodDefinition<_verdor_core_v1_GetConfigSummaryRequest, _verdor_core_v1_GetConfigSummaryResponse, _verdor_core_v1_GetConfigSummaryRequest__Output, _verdor_core_v1_GetConfigSummaryResponse__Output>
  GetDiagnostics: MethodDefinition<_verdor_core_v1_GetDiagnosticsRequest, _verdor_core_v1_GetDiagnosticsResponse, _verdor_core_v1_GetDiagnosticsRequest__Output, _verdor_core_v1_GetDiagnosticsResponse__Output>
  GetHarnessThirdPartyModels: MethodDefinition<_verdor_core_v1_GetHarnessThirdPartyModelsRequest, _verdor_core_v1_GetHarnessThirdPartyModelsResponse, _verdor_core_v1_GetHarnessThirdPartyModelsRequest__Output, _verdor_core_v1_GetHarnessThirdPartyModelsResponse__Output>
  GetHubRelayStatus: MethodDefinition<_verdor_core_v1_GetHubRelayStatusRequest, _verdor_core_v1_GetHubRelayStatusResponse, _verdor_core_v1_GetHubRelayStatusRequest__Output, _verdor_core_v1_GetHubRelayStatusResponse__Output>
  GetIdentity: MethodDefinition<_verdor_core_v1_GetIdentityRequest, _verdor_core_v1_GetIdentityResponse, _verdor_core_v1_GetIdentityRequest__Output, _verdor_core_v1_GetIdentityResponse__Output>
  GetPlatformAICapabilityStatus: MethodDefinition<_verdor_core_v1_GetPlatformAICapabilityStatusRequest, _verdor_core_v1_GetPlatformAICapabilityStatusResponse, _verdor_core_v1_GetPlatformAICapabilityStatusRequest__Output, _verdor_core_v1_GetPlatformAICapabilityStatusResponse__Output>
  ListHarnessAccounts: MethodDefinition<_verdor_core_v1_ListHarnessAccountsRequest, _verdor_core_v1_ListHarnessAccountsResponse, _verdor_core_v1_ListHarnessAccountsRequest__Output, _verdor_core_v1_ListHarnessAccountsResponse__Output>
  ListMcpServers: MethodDefinition<_verdor_core_v1_ListMcpServersRequest, _verdor_core_v1_ListMcpServersResponse, _verdor_core_v1_ListMcpServersRequest__Output, _verdor_core_v1_ListMcpServersResponse__Output>
  ListModelRegistryOverview: MethodDefinition<_verdor_core_v1_ListModelRegistryOverviewRequest, _verdor_core_v1_ListModelRegistryOverviewResponse, _verdor_core_v1_ListModelRegistryOverviewRequest__Output, _verdor_core_v1_ListModelRegistryOverviewResponse__Output>
  ListProviderPresets: MethodDefinition<_verdor_core_v1_ListProviderPresetsRequest, _verdor_core_v1_ListProviderPresetsResponse, _verdor_core_v1_ListProviderPresetsRequest__Output, _verdor_core_v1_ListProviderPresetsResponse__Output>
  ReconnectMcpServer: MethodDefinition<_verdor_core_v1_ReconnectMcpServerRequest, _verdor_core_v1_ReconnectMcpServerResponse, _verdor_core_v1_ReconnectMcpServerRequest__Output, _verdor_core_v1_ReconnectMcpServerResponse__Output>
  ResolveModelMetadata: MethodDefinition<_verdor_core_v1_ResolveModelMetadataRequest, _verdor_core_v1_ResolveModelMetadataResponse, _verdor_core_v1_ResolveModelMetadataRequest__Output, _verdor_core_v1_ResolveModelMetadataResponse__Output>
  SaveHarnessThirdPartyModels: MethodDefinition<_verdor_core_v1_SaveHarnessThirdPartyModelsRequest, _verdor_core_v1_SaveHarnessThirdPartyModelsResponse, _verdor_core_v1_SaveHarnessThirdPartyModelsRequest__Output, _verdor_core_v1_SaveHarnessThirdPartyModelsResponse__Output>
  SearchModelCatalog: MethodDefinition<_verdor_core_v1_SearchModelCatalogRequest, _verdor_core_v1_SearchModelCatalogResponse, _verdor_core_v1_SearchModelCatalogRequest__Output, _verdor_core_v1_SearchModelCatalogResponse__Output>
  SetDefaultHarnessAccount: MethodDefinition<_verdor_core_v1_SetDefaultHarnessAccountRequest, _verdor_core_v1_SetDefaultHarnessAccountResponse, _verdor_core_v1_SetDefaultHarnessAccountRequest__Output, _verdor_core_v1_SetDefaultHarnessAccountResponse__Output>
  SetHubRelayConfig: MethodDefinition<_verdor_core_v1_SetHubRelayConfigRequest, _verdor_core_v1_SetHubRelayConfigResponse, _verdor_core_v1_SetHubRelayConfigRequest__Output, _verdor_core_v1_SetHubRelayConfigResponse__Output>
  SetMcpServerEnabled: MethodDefinition<_verdor_core_v1_SetMcpServerEnabledRequest, _verdor_core_v1_SetMcpServerEnabledResponse, _verdor_core_v1_SetMcpServerEnabledRequest__Output, _verdor_core_v1_SetMcpServerEnabledResponse__Output>
  SetProviderAuth: MethodDefinition<_verdor_core_v1_SetProviderAuthRequest, _verdor_core_v1_SetProviderAuthResponse, _verdor_core_v1_SetProviderAuthRequest__Output, _verdor_core_v1_SetProviderAuthResponse__Output>
  TestCapabilityModel: MethodDefinition<_verdor_core_v1_TestCapabilityModelRequest, _verdor_core_v1_TestCapabilityModelResponse, _verdor_core_v1_TestCapabilityModelRequest__Output, _verdor_core_v1_TestCapabilityModelResponse__Output>
  TestNetworkProxy: MethodDefinition<_verdor_core_v1_TestNetworkProxyRequest, _verdor_core_v1_TestNetworkProxyResponse, _verdor_core_v1_TestNetworkProxyRequest__Output, _verdor_core_v1_TestNetworkProxyResponse__Output>
  TestProviderConnection: MethodDefinition<_verdor_core_v1_TestProviderConnectionRequest, _verdor_core_v1_TestProviderConnectionResponse, _verdor_core_v1_TestProviderConnectionRequest__Output, _verdor_core_v1_TestProviderConnectionResponse__Output>
  UpdateHarnessAccount: MethodDefinition<_verdor_core_v1_UpdateHarnessAccountRequest, _verdor_core_v1_UpdateHarnessAccountResponse, _verdor_core_v1_UpdateHarnessAccountRequest__Output, _verdor_core_v1_UpdateHarnessAccountResponse__Output>
  UpdateHarnessConfig: MethodDefinition<_verdor_core_v1_UpdateHarnessConfigRequest, _verdor_core_v1_UpdateHarnessConfigResponse, _verdor_core_v1_UpdateHarnessConfigRequest__Output, _verdor_core_v1_UpdateHarnessConfigResponse__Output>
  UpdateSettings: MethodDefinition<_verdor_core_v1_UpdateSettingsRequest, _verdor_core_v1_UpdateSettingsResponse, _verdor_core_v1_UpdateSettingsRequest__Output, _verdor_core_v1_UpdateSettingsResponse__Output>
  UpsertCustomAcpProvider: MethodDefinition<_verdor_core_v1_UpsertCustomAcpProviderRequest, _verdor_core_v1_UpsertCustomAcpProviderResponse, _verdor_core_v1_UpsertCustomAcpProviderRequest__Output, _verdor_core_v1_UpsertCustomAcpProviderResponse__Output>
  UpsertMcpServer: MethodDefinition<_verdor_core_v1_UpsertMcpServerRequest, _verdor_core_v1_UpsertMcpServerResponse, _verdor_core_v1_UpsertMcpServerRequest__Output, _verdor_core_v1_UpsertMcpServerResponse__Output>
  UpsertModelCatalogBinding: MethodDefinition<_verdor_core_v1_UpsertModelCatalogBindingRequest, _verdor_core_v1_UpsertModelCatalogBindingResponse, _verdor_core_v1_UpsertModelCatalogBindingRequest__Output, _verdor_core_v1_UpsertModelCatalogBindingResponse__Output>
  UpsertModelProvider: MethodDefinition<_verdor_core_v1_UpsertModelProviderRequest, _verdor_core_v1_UpsertModelProviderResponse, _verdor_core_v1_UpsertModelProviderRequest__Output, _verdor_core_v1_UpsertModelProviderResponse__Output>
}
