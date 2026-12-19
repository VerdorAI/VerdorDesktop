// Original file: proto/verdor/core/v1/automation.proto

export const AutomationSessionMode = {
  AUTOMATION_SESSION_MODE_UNSPECIFIED: 'AUTOMATION_SESSION_MODE_UNSPECIFIED',
  AUTOMATION_SESSION_MODE_NEW_SESSION: 'AUTOMATION_SESSION_MODE_NEW_SESSION',
  AUTOMATION_SESSION_MODE_EXISTING_SESSION: 'AUTOMATION_SESSION_MODE_EXISTING_SESSION',
} as const;

export type AutomationSessionMode =
  | 'AUTOMATION_SESSION_MODE_UNSPECIFIED'
  | 0
  | 'AUTOMATION_SESSION_MODE_NEW_SESSION'
  | 1
  | 'AUTOMATION_SESSION_MODE_EXISTING_SESSION'
  | 2

export type AutomationSessionMode__Output = typeof AutomationSessionMode[keyof typeof AutomationSessionMode]
