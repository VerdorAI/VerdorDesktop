// Original file: proto/verdor/core/v1/artifact.proto

import type { Long } from '@grpc/proto-loader';

export interface CommentAnchor {
  'artifactId'?: (string);
  'version'?: (number | string | Long);
  'path'?: (string);
  'blockIndex'?: (number);
  'blockTextHash'?: (string);
  'quoteText'?: (string);
  'offset'?: (number);
  'elementTag'?: (string);
  'missing'?: (boolean);
  'mountId'?: (string);
  'relativePath'?: (string);
  'contentSha256'?: (string);
  'anchorKind'?: (string);
  'startLine'?: (number);
  'endLine'?: (number);
  'startBlock'?: (number);
  'endBlock'?: (number);
}

export interface CommentAnchor__Output {
  'artifactId': (string);
  'version': (string);
  'path': (string);
  'blockIndex': (number);
  'blockTextHash': (string);
  'quoteText': (string);
  'offset': (number);
  'elementTag': (string);
  'missing': (boolean);
  'mountId': (string);
  'relativePath': (string);
  'contentSha256': (string);
  'anchorKind': (string);
  'startLine': (number);
  'endLine': (number);
  'startBlock': (number);
  'endBlock': (number);
}
