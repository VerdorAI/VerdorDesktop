/**
 * `[Renderer]` 右侧协作面板内置模块与插件槽位线性图标映射组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0008`、`design/0071`、`design/0078` 与 `spec/0008`；
 * 统一使用 `strokeWidth=1.75` 的 Lucide 线性图标，并将插件注册表声明的图标名规范化后安全回退至 `Puzzle`。
 */

import * as React from 'react';
import {
  Activity,
  Box,
  CircleDot,
  Code,
  Cpu,
  Database,
  FileCode,
  FolderTree,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  Globe,
  Kanban,
  Layers,
  Plug,
  Puzzle,
  Shield,
  Sparkles,
  SquareTerminal,
  Wrench,
} from 'lucide-react';
import type { RightSideModuleId } from '@/stores/ui.store';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link RightModuleIcon} 组件属性。
 */
export interface RightModuleIconProps {
  /** 右侧内置协作模块唯一标识（`git` / `files` / `artifacts` / `board` / `terminal` / `browser`）。 */
  moduleId: RightSideModuleId;

  /**
   * 附加到 SVG 图标上的类名。
   *
   * @defaultValue 'size-4'
   */
  className?: string;
}

/**
 * {@link RightPluginIcon} 组件属性。
 */
export interface RightPluginIconProps {
  /** 插件注册元信息中声明的 Lucide 图标名称（支持 PascalCase、kebab-case 或空白分隔写法）。 */
  icon?: string;

  /**
   * 附加到 SVG 图标上的类名。
   *
   * @defaultValue 'size-4'
   */
  className?: string;
}

// ==============================
// 私有图标注册表与辅助函数
// ==============================

type PluginGlyphComponent = React.ComponentType<{
  readonly className?: string;
  readonly strokeWidth?: number;
  readonly 'aria-hidden'?: boolean | 'true' | 'false';
}>;

const GitHubBrandIcon: PluginGlyphComponent = ({ className, 'aria-hidden': ariaHidden = true }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden={ariaHidden} className={className}>
    <path d="M12 2C6.48 2 2 6.58 2 12.26c0 4.54 2.87 8.39 6.84 9.75.5.09.68-.22.68-.49 0-.24-.01-.87-.01-1.71-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.63.07-.63 1 .07 1.53 1.06 1.53 1.06.89 1.56 2.34 1.11 2.91.85.09-.66.35-1.11.63-1.37-2.22-.26-4.56-1.14-4.56-5.08 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.3.1-2.71 0 0 .84-.27 2.75 1.05A9.38 9.38 0 0 1 12 6.84c.85 0 1.71.12 2.51.35 1.91-1.32 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.64 1.03 2.76 0 3.95-2.34 4.82-4.57 5.07.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.59.69.49A10.26 10.26 0 0 0 22 12.26C22 6.58 17.52 2 12 2Z" />
  </svg>
);

// 规范化名称后的插件槽位可用矢量图标白名单映射（含 Lucide 线性图标与官方品牌图标）
const PLUGIN_ICON_REGISTRY: Readonly<Record<string, PluginGlyphComponent>> = {
  github: GitHubBrandIcon,        // GitHub 官方品牌图标
  kanban: Kanban,                 // 看板视图图标
  activity: Activity,             // 实时状态 / 活动流图标
  database: Database,             // 数据库 / 数据索引图标
  plug: Plug,                     // 插件连接器图标
  layers: Layers,                 // 分层结构图标
  box: Box,                       // 沙箱 / 模块容器图标
  sparkles: Sparkles,             // AI / 智能增强图标
  puzzle: Puzzle,                 // 通用扩展兜底图标
  globe: Globe,                             // 网络 / 浏览器预览图标
  gitbranch: GitBranch,                     // Git 分支与变更图标
  gitpullrequest: GitPullRequest,           // PR / 拉取请求图标
  gitmerge: GitMerge,                       // PR 合并图标
  gitcommithorizontal: GitCommitHorizontal, // Git 提交图标
  circledot: CircleDot,                     // Issue / 问题追踪图标
  foldertree: FolderTree,                   // 目录文件树图标
  squareterminal: SquareTerminal, // 终端框图标
  terminal: SquareTerminal,       // 终端别名图标
  code: Code,                     // 代码片段图标
  filecode: FileCode,             // 代码文件图标
  cpu: Cpu,                       // 算力 / 进程监控图标
  shield: Shield,                 // 安全与信任策略图标
  wrench: Wrench,                 // 工具与诊断图标
};

// 将外部输入的图标名称去除连接符并转小写以统一匹配注册表
function normalizeIconKey(iconName: string | undefined): string {
  if (!iconName) return '';
  return iconName.trim().toLowerCase().replace(/[-_\s]+/g, '');
}

// ==============================
// 导出图标组件
// ==============================

/**
 * `[Renderer]` 统一渲染右侧 6 个内置协作模块的 Lucide 线性图标（`strokeWidth=1.75`）。
 *
 * @remarks
 * 图标携带 `aria-hidden="true"`，语义由外层按钮或标签文本承担；
 * 其中 `artifacts`（「产物」）映射为 `Layers`，`board`（「实况看板」）统一映射为 `Activity` 图标。
 *
 * @param props - 组件属性 {@link RightModuleIconProps}
 * @returns 对应模块的 Lucide SVG 图标节点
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
    case 'artifacts':
      return <Layers className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'board':
      return <Activity className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'terminal':
      return <SquareTerminal className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'browser':
      return <Globe className={className} strokeWidth={1.75} aria-hidden="true" />;
  }
};
RightModuleIcon.displayName = 'RightModuleIcon';

/** 判断给定的插件图标标识是否命中内置矢量图标注册表。 */
export function hasRegisteredPluginIcon(iconName: string | undefined): boolean {
  const key = normalizeIconKey(iconName);
  return Boolean(key && PLUGIN_ICON_REGISTRY[key]);
}

/**
 * `[Renderer]` 为已注册的 `ui.right_side@v1` 插件槽位映射矢量图标（`strokeWidth=1.75`）。
 *
 * @remarks
 * 支持 PascalCase、snake_case 与 kebab-case 名称输入；未识别或缺失名称时安全回退至 `Puzzle` 图标。
 *
 * @param props - 组件属性 {@link RightPluginIconProps}
 * @returns 匹配或兜底的 Lucide SVG 图标节点
 */
export const RightPluginIcon: React.FC<RightPluginIconProps> = ({
  icon,
  className = 'size-4',
}) => {
  const IconComponent = PLUGIN_ICON_REGISTRY[normalizeIconKey(icon)] ?? Puzzle;
  return <IconComponent className={className} strokeWidth={1.75} aria-hidden="true" />;
};
RightPluginIcon.displayName = 'RightPluginIcon';
