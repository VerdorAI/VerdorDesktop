// Original file: proto/verdor/core/v1/artifact.proto


export interface ArtifactFileInput {
  'path'?: (string);
  'inlineContent'?: (Buffer | Uint8Array | string);
  'blobSha256'?: (string);
  'sourceMountId'?: (string);
  'sourceRelativePath'?: (string);
  'mimeType'?: (string);
}

export interface ArtifactFileInput__Output {
  'path': (string);
  'inlineContent': (Buffer);
  'blobSha256': (string);
  'sourceMountId': (string);
  'sourceRelativePath': (string);
  'mimeType': (string);
}
