// Original file: proto/verdor/core/v1/session.proto


export interface ManageDeliveryCommand {
  'acknowledgeDeliveryId'?: (string);
  'withdrawDeliveryId'?: (string);
}

export interface ManageDeliveryCommand__Output {
  'acknowledgeDeliveryId': (string);
  'withdrawDeliveryId': (string);
}
