// Original file: proto/verdor/core/v1/common.proto

export const PromptImageCapability = {
  PROMPT_IMAGE_CAPABILITY_UNSPECIFIED: 'PROMPT_IMAGE_CAPABILITY_UNSPECIFIED',
  PROMPT_IMAGE_CAPABILITY_SUPPORTED: 'PROMPT_IMAGE_CAPABILITY_SUPPORTED',
  PROMPT_IMAGE_CAPABILITY_UNSUPPORTED: 'PROMPT_IMAGE_CAPABILITY_UNSUPPORTED',
} as const;

export type PromptImageCapability =
  | 'PROMPT_IMAGE_CAPABILITY_UNSPECIFIED'
  | 0
  | 'PROMPT_IMAGE_CAPABILITY_SUPPORTED'
  | 1
  | 'PROMPT_IMAGE_CAPABILITY_UNSUPPORTED'
  | 2

export type PromptImageCapability__Output = typeof PromptImageCapability[keyof typeof PromptImageCapability]
