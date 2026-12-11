// Original file: proto/verdor/core/v1/common.proto

export const HarnessCatalogTier = {
  HARNESS_CATALOG_TIER_UNSPECIFIED: 'HARNESS_CATALOG_TIER_UNSPECIFIED',
  HARNESS_CATALOG_TIER_FEATURED: 'HARNESS_CATALOG_TIER_FEATURED',
  HARNESS_CATALOG_TIER_CURATED: 'HARNESS_CATALOG_TIER_CURATED',
} as const;

export type HarnessCatalogTier =
  | 'HARNESS_CATALOG_TIER_UNSPECIFIED'
  | 0
  | 'HARNESS_CATALOG_TIER_FEATURED'
  | 1
  | 'HARNESS_CATALOG_TIER_CURATED'
  | 2

export type HarnessCatalogTier__Output = typeof HarnessCatalogTier[keyof typeof HarnessCatalogTier]
