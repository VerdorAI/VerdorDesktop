import type { LucideIcon } from 'lucide-react';

export interface LucideDynamicIconModule {
  readonly default?: LucideIcon;
}

export type LucideDynamicIconLoader = () => Promise<LucideDynamicIconModule>;
export type LucideDynamicIconImportMap = Readonly<Record<string, LucideDynamicIconLoader>>;

export declare function loadLucideDynamicImportMap(): Promise<LucideDynamicIconImportMap>;
