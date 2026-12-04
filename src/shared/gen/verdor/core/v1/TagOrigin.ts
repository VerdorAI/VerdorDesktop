// Original file: proto/verdor/core/v1/session.proto

export const TagOrigin = {
  TAG_ORIGIN_UNSPECIFIED: 'TAG_ORIGIN_UNSPECIFIED',
  TAG_ORIGIN_USER: 'TAG_ORIGIN_USER',
  TAG_ORIGIN_AI: 'TAG_ORIGIN_AI',
} as const;

export type TagOrigin =
  | 'TAG_ORIGIN_UNSPECIFIED'
  | 0
  | 'TAG_ORIGIN_USER'
  | 1
  | 'TAG_ORIGIN_AI'
  | 2

export type TagOrigin__Output = typeof TagOrigin[keyof typeof TagOrigin]
