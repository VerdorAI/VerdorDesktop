// Original file: proto/verdor/core/v1/config.proto

import type { HubRelayEndpointStatus as _verdor_core_v1_HubRelayEndpointStatus, HubRelayEndpointStatus__Output as _verdor_core_v1_HubRelayEndpointStatus__Output } from '../../../verdor/core/v1/HubRelayEndpointStatus';

export interface GetHubRelayStatusResponse {
  'configured'?: (boolean);
  'hubEndpoint'?: (string);
  'state'?: (string);
  'lastReason'?: (string);
  'tokenPrefix'?: (string);
  'hubs'?: (_verdor_core_v1_HubRelayEndpointStatus)[];
}

export interface GetHubRelayStatusResponse__Output {
  'configured': (boolean);
  'hubEndpoint': (string);
  'state': (string);
  'lastReason': (string);
  'tokenPrefix': (string);
  'hubs': (_verdor_core_v1_HubRelayEndpointStatus__Output)[];
}
