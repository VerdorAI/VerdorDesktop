// Original file: proto/verdor/core/v1/session.proto

export const AttachmentKind = {
  ATTACHMENT_KIND_UNSPECIFIED: 'ATTACHMENT_KIND_UNSPECIFIED',
  ATTACHMENT_KIND_IMAGE: 'ATTACHMENT_KIND_IMAGE',
  ATTACHMENT_KIND_FILE_LINK: 'ATTACHMENT_KIND_FILE_LINK',
  ATTACHMENT_KIND_INLINE_FILE: 'ATTACHMENT_KIND_INLINE_FILE',
} as const;

export type AttachmentKind =
  | 'ATTACHMENT_KIND_UNSPECIFIED'
  | 0
  | 'ATTACHMENT_KIND_IMAGE'
  | 1
  | 'ATTACHMENT_KIND_FILE_LINK'
  | 2
  | 'ATTACHMENT_KIND_INLINE_FILE'
  | 3

export type AttachmentKind__Output = typeof AttachmentKind[keyof typeof AttachmentKind]
