// Original file: proto/verdor/core/v1/plugin.proto

export const PluginEnabledMode = {
  PLUGIN_ENABLED_MODE_UNSPECIFIED: 'PLUGIN_ENABLED_MODE_UNSPECIFIED',
  PLUGIN_ENABLED_MODE_DEFAULT: 'PLUGIN_ENABLED_MODE_DEFAULT',
  PLUGIN_ENABLED_MODE_EXPLICIT: 'PLUGIN_ENABLED_MODE_EXPLICIT',
} as const;

export type PluginEnabledMode =
  | 'PLUGIN_ENABLED_MODE_UNSPECIFIED'
  | 0
  | 'PLUGIN_ENABLED_MODE_DEFAULT'
  | 1
  | 'PLUGIN_ENABLED_MODE_EXPLICIT'
  | 2

export type PluginEnabledMode__Output = typeof PluginEnabledMode[keyof typeof PluginEnabledMode]
