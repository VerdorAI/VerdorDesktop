// Original file: proto/verdor/core/v1/plugin.proto

export const PreviewLinkSource = {
  PREVIEW_LINK_SOURCE_UNSPECIFIED: 'PREVIEW_LINK_SOURCE_UNSPECIFIED',
  PREVIEW_LINK_SOURCE_PLUGIN: 'PREVIEW_LINK_SOURCE_PLUGIN',
  PREVIEW_LINK_SOURCE_BUILTIN: 'PREVIEW_LINK_SOURCE_BUILTIN',
  PREVIEW_LINK_SOURCE_WEB_OG: 'PREVIEW_LINK_SOURCE_WEB_OG',
} as const;

export type PreviewLinkSource =
  | 'PREVIEW_LINK_SOURCE_UNSPECIFIED'
  | 0
  | 'PREVIEW_LINK_SOURCE_PLUGIN'
  | 1
  | 'PREVIEW_LINK_SOURCE_BUILTIN'
  | 2
  | 'PREVIEW_LINK_SOURCE_WEB_OG'
  | 3

export type PreviewLinkSource__Output = typeof PreviewLinkSource[keyof typeof PreviewLinkSource]
