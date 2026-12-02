// Original file: proto/zephyr/core/v1/plugin.proto

export const PluginSourceKind = {
  PLUGIN_SOURCE_KIND_UNSPECIFIED: 'PLUGIN_SOURCE_KIND_UNSPECIFIED',
  PLUGIN_SOURCE_KIND_GLOBAL: 'PLUGIN_SOURCE_KIND_GLOBAL',
  PLUGIN_SOURCE_KIND_WORKSPACE: 'PLUGIN_SOURCE_KIND_WORKSPACE',
  PLUGIN_SOURCE_KIND_BUILTIN: 'PLUGIN_SOURCE_KIND_BUILTIN',
} as const;

export type PluginSourceKind =
  | 'PLUGIN_SOURCE_KIND_UNSPECIFIED'
  | 0
  | 'PLUGIN_SOURCE_KIND_GLOBAL'
  | 1
  | 'PLUGIN_SOURCE_KIND_WORKSPACE'
  | 2
  | 'PLUGIN_SOURCE_KIND_BUILTIN'
  | 3

export type PluginSourceKind__Output = typeof PluginSourceKind[keyof typeof PluginSourceKind]
