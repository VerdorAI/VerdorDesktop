// Original file: proto/verdor/core/v1/computer.proto

export const ComputerActionKind = {
  COMPUTER_ACTION_KIND_UNSPECIFIED: 'COMPUTER_ACTION_KIND_UNSPECIFIED',
  COMPUTER_ACTION_KIND_PRESS: 'COMPUTER_ACTION_KIND_PRESS',
  COMPUTER_ACTION_KIND_SET_VALUE: 'COMPUTER_ACTION_KIND_SET_VALUE',
} as const;

export type ComputerActionKind =
  | 'COMPUTER_ACTION_KIND_UNSPECIFIED'
  | 0
  | 'COMPUTER_ACTION_KIND_PRESS'
  | 1
  | 'COMPUTER_ACTION_KIND_SET_VALUE'
  | 2

export type ComputerActionKind__Output = typeof ComputerActionKind[keyof typeof ComputerActionKind]
