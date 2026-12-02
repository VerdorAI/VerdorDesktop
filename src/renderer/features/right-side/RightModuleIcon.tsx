import * as React from 'react';
import {
  Activity,
  Box,
  Code,
  Cpu,
  Database,
  FileCode,
  FolderTree,
  GitBranch,
  Globe,
  Kanban,
  Layers,
  Plug,
  Puzzle,
  Shield,
  Sparkles,
  SquareTerminal,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { RightSideModuleId } from '@/stores/ui.store';

export interface RightModuleIconProps {
  moduleId: RightSideModuleId;
  className?: string;
}

/**
 * Unified Lucide icon mapper (strokeWidth=1.75) for all 5 Right Side collaboration modules.
 * Syncs `board` («实况看板») to `Activity` per design/0008 & design/0011.
 */
export const RightModuleIcon: React.FC<RightModuleIconProps> = ({
  moduleId,
  className = 'size-4',
}) => {
  switch (moduleId) {
    case 'git':
      return <GitBranch className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'files':
      return <FolderTree className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'board':
      return <Activity className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'terminal':
      return <SquareTerminal className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'browser':
      return <Globe className={className} strokeWidth={1.75} aria-hidden="true" />;
  }
};
RightModuleIcon.displayName = 'RightModuleIcon';

const PLUGIN_ICON_REGISTRY: Readonly<Record<string, LucideIcon>> = {
  kanban: Kanban,
  activity: Activity,
  database: Database,
  plug: Plug,
  layers: Layers,
  box: Box,
  sparkles: Sparkles,
  puzzle: Puzzle,
  globe: Globe,
  gitbranch: GitBranch,
  foldertree: FolderTree,
  squareterminal: SquareTerminal,
  terminal: SquareTerminal,
  code: Code,
  filecode: FileCode,
  cpu: Cpu,
  shield: Shield,
  wrench: Wrench,
};

function normalizeIconKey(iconName: string | undefined): string {
  if (!iconName) return '';
  return iconName.trim().toLowerCase().replace(/[-_\s]+/g, '');
}

export interface RightPluginIconProps {
  icon?: string;
  className?: string;
}

/**
 * Lucide icon mapper (strokeWidth=1.75) for registered `ui.right_side@v1` plugin slots.
 * Supports PascalCase and kebab-case names, falling back cleanly to `Puzzle`.
 */
export const RightPluginIcon: React.FC<RightPluginIconProps> = ({
  icon,
  className = 'size-4',
}) => {
  const IconComponent = PLUGIN_ICON_REGISTRY[normalizeIconKey(icon)] ?? Puzzle;
  return <IconComponent className={className} strokeWidth={1.75} aria-hidden="true" />;
};
RightPluginIcon.displayName = 'RightPluginIcon';
