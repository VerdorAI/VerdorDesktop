// Original file: proto/verdor/core/v1/project.proto

export const PathTranslateDirection = {
  PATH_TRANSLATE_DIRECTION_UNSPECIFIED: 'PATH_TRANSLATE_DIRECTION_UNSPECIFIED',
  PATH_TRANSLATE_DIRECTION_VIRTUAL_TO_REAL: 'PATH_TRANSLATE_DIRECTION_VIRTUAL_TO_REAL',
  PATH_TRANSLATE_DIRECTION_REAL_TO_VIRTUAL: 'PATH_TRANSLATE_DIRECTION_REAL_TO_VIRTUAL',
} as const;

export type PathTranslateDirection =
  | 'PATH_TRANSLATE_DIRECTION_UNSPECIFIED'
  | 0
  | 'PATH_TRANSLATE_DIRECTION_VIRTUAL_TO_REAL'
  | 1
  | 'PATH_TRANSLATE_DIRECTION_REAL_TO_VIRTUAL'
  | 2

export type PathTranslateDirection__Output = typeof PathTranslateDirection[keyof typeof PathTranslateDirection]
