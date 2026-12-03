// Original file: proto/verdor/core/v1/common.proto

export const HarnessIsolationMode = {
  HARNESS_ISOLATION_MODE_UNSPECIFIED: 'HARNESS_ISOLATION_MODE_UNSPECIFIED',
  HARNESS_ISOLATION_MODE_VERDOR_MANAGED: 'HARNESS_ISOLATION_MODE_VERDOR_MANAGED',
  HARNESS_ISOLATION_MODE_PASSTHROUGH: 'HARNESS_ISOLATION_MODE_PASSTHROUGH',
} as const;

export type HarnessIsolationMode =
  | 'HARNESS_ISOLATION_MODE_UNSPECIFIED'
  | 0
  | 'HARNESS_ISOLATION_MODE_VERDOR_MANAGED'
  | 1
  | 'HARNESS_ISOLATION_MODE_PASSTHROUGH'
  | 2

export type HarnessIsolationMode__Output = typeof HarnessIsolationMode[keyof typeof HarnessIsolationMode]
