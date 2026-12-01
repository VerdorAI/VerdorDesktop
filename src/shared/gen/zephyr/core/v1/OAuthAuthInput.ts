// Original file: proto/zephyr/core/v1/config.proto

import type { Long } from '@grpc/proto-loader';

export interface OAuthAuthInput {
  'accessToken'?: (string);
  'refreshToken'?: (string);
  'expiresUnixMs'?: (number | string | Long);
  'extra'?: ({[key: string]: string});
}

export interface OAuthAuthInput__Output {
  'accessToken': (string);
  'refreshToken': (string);
  'expiresUnixMs': (string);
  'extra': ({[key: string]: string});
}
