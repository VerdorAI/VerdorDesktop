// Original file: proto/verdor/core/v1/plugin.proto

export const PluginRuntimeKind = {
  PLUGIN_RUNTIME_KIND_UNSPECIFIED: 'PLUGIN_RUNTIME_KIND_UNSPECIFIED',
  PLUGIN_RUNTIME_KIND_GRPC: 'PLUGIN_RUNTIME_KIND_GRPC',
  PLUGIN_RUNTIME_KIND_WASM: 'PLUGIN_RUNTIME_KIND_WASM',
  PLUGIN_RUNTIME_KIND_MCP: 'PLUGIN_RUNTIME_KIND_MCP',
} as const;

export type PluginRuntimeKind =
  | 'PLUGIN_RUNTIME_KIND_UNSPECIFIED'
  | 0
  | 'PLUGIN_RUNTIME_KIND_GRPC'
  | 1
  | 'PLUGIN_RUNTIME_KIND_WASM'
  | 2
  | 'PLUGIN_RUNTIME_KIND_MCP'
  | 3

export type PluginRuntimeKind__Output = typeof PluginRuntimeKind[keyof typeof PluginRuntimeKind]
