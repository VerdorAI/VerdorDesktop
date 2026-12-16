// Original file: proto/verdor/core/v1/session.proto

import type { Long } from '@grpc/proto-loader';

export interface ManageDeliveryCommand {
  'acknowledgeDeliveryId'?: (string);
  'withdrawDeliveryId'?: (string);
  'resumeQueue'?: (boolean);
  'promoteDeliveryId'?: (string);
  'dispatchNowDeliveryId'?: (string);
  'pauseQueue'?: (boolean);
  'reorderDeliveryIds'?: (string)[];
  'expectedQueueRevision'?: (number | string | Long);
  'insertNowDeliveryId'?: (string);
  '_expectedQueueRevision'?: "expectedQueueRevision";
}

export interface ManageDeliveryCommand__Output {
  'acknowledgeDeliveryId': (string);
  'withdrawDeliveryId': (string);
  'resumeQueue': (boolean);
  'promoteDeliveryId': (string);
  'dispatchNowDeliveryId': (string);
  'pauseQueue': (boolean);
  'reorderDeliveryIds': (string)[];
  'expectedQueueRevision'?: (string);
  'insertNowDeliveryId': (string);
  '_expectedQueueRevision'?: "expectedQueueRevision";
}
