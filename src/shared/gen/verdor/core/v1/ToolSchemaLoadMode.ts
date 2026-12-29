// Original file: proto/verdor/core/v1/session.proto

export const ToolSchemaLoadMode = {
  TOOL_SCHEMA_LOAD_MODE_UNSPECIFIED: 'TOOL_SCHEMA_LOAD_MODE_UNSPECIFIED',
  TOOL_SCHEMA_LOAD_MODE_EAGER: 'TOOL_SCHEMA_LOAD_MODE_EAGER',
  TOOL_SCHEMA_LOAD_MODE_LAZY: 'TOOL_SCHEMA_LOAD_MODE_LAZY',
} as const;

export type ToolSchemaLoadMode =
  | 'TOOL_SCHEMA_LOAD_MODE_UNSPECIFIED'
  | 0
  | 'TOOL_SCHEMA_LOAD_MODE_EAGER'
  | 1
  | 'TOOL_SCHEMA_LOAD_MODE_LAZY'
  | 2

export type ToolSchemaLoadMode__Output = typeof ToolSchemaLoadMode[keyof typeof ToolSchemaLoadMode]
