/**
 * `[Renderer]` 全软件统一标签（Tag）图标动态注册表与 6 档幽篁纸墨语义色原语（`design/0027`、`design/0082`）。
 *
 * @remarks
 * 严格遵循 `spec/0008` 与 `spec/0018`：
 * - 无任何业务领域 Store 耦合，可供侧栏、项目板块、标签管理与单项目详情跨模块复用；
 * - 图标采用双层策略：Tier 1 同步内置 36 枚高频 Lucide 线性图标（零闪烁），
 *   Tier 2 基于已登记的 `lucide-react/dynamicIconImports` 按需懒加载并缓存全套 `2,465` 枚 Lucide 图标，
 *   非法或加载中的图标名优雅兜底为 `Tag`；
 * - 配色 100% 绑定幽篁纸墨 6 档语义 CSS Token，零硬编码 Hex。
 */

import * as React from 'react';
import {
  AlertTriangle,
  Archive,
  Bell,
  BookOpen,
  Bookmark,
  Bot,
  Box,
  Brain,
  Briefcase,
  Bug,
  Calendar,
  CheckCircle2,
  Clock,
  Cloud,
  Code2,
  Compass,
  Cpu,
  Database,
  FileCode2,
  FileText,
  Flame,
  FlaskConical,
  Folder,
  GitBranch,
  Globe,
  Heart,
  KeyRound,
  Layers,
  Lightbulb,
  Lock,
  Package,
  Palette,
  Rocket,
  Server,
  Shield,
  Sparkles,
  Star,
  Tag,
  Terminal,
  Wrench,
  Zap,
  type LucideIcon,
  type LucideProps,
} from 'lucide-react';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import {
  loadLucideDynamicImportMap,
  type LucideDynamicIconImportMap,
} from './lucide-dynamic-imports.mjs';

function translateNav(key: string): string {
  const result = rendererI18n.t(key, { ns: 'nav', lng: getActiveRendererLocale() });
  return typeof result === 'string' ? result : String(result);
}

// ==============================
// 导出标签图标校验、Tier 1 同步表与 Tier 2 全套 Lucide 懒加载
// ==============================

/** 默认兜底图标短名。 */
export const DEFAULT_TAG_ICON = 'tag';

/** 与 `VerdorDaemon/internal/contracts/tags.go` 对齐的安全 Lucide kebab-case 校验正则。 */
const SAFE_TAG_ICON_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 单个高频精选图标元数据。 */
export interface TagIconOption {
  readonly id: TagIconId;
  readonly label: string;
  readonly icon: LucideIcon;
}

/** 保持兼容的 12 枚经典图标联合类型（完整图标名接受任意合法 Lucide kebab-case 字符串）。 */
export type TagIconId =
  | 'bug'
  | 'wrench'
  | 'layers'
  | 'file-text'
  | 'zap'
  | 'compass'
  | 'shield'
  | 'flame'
  | 'bookmark'
  | 'rocket'
  | 'cpu'
  | 'tag';

/** 经典 12 枚精选 Lucide 线性图标（顺序对齐 `design/0027`）。 */
export const TAG_ICON_OPTIONS: readonly TagIconOption[] = (
  [
    { id: 'bug', icon: Bug },
    { id: 'wrench', icon: Wrench },
    { id: 'layers', icon: Layers },
    { id: 'file-text', icon: FileText },
    { id: 'zap', icon: Zap },
    { id: 'compass', icon: Compass },
    { id: 'shield', icon: Shield },
    { id: 'flame', icon: Flame },
    { id: 'bookmark', icon: Bookmark },
    { id: 'rocket', icon: Rocket },
    { id: 'cpu', icon: Cpu },
    { id: 'tag', icon: Tag },
  ] as const
).map((entry) => ({
  id: entry.id,
  icon: entry.icon,
  get label() {
    return translateNav(`sidebar.tags.icons.${entry.id}`);
  },
}));

/** Tier 1 同步高频图标映射（覆盖日常绝大多数标签，首屏零闪烁、零额外异步等待）。 */
export const TIER1_TAG_ICONS: Readonly<Record<string, LucideIcon>> = {
  tag: Tag,
  bug: Bug,
  wrench: Wrench,
  layers: Layers,
  'file-text': FileText,
  zap: Zap,
  compass: Compass,
  shield: Shield,
  flame: Flame,
  bookmark: Bookmark,
  rocket: Rocket,
  cpu: Cpu,
  sparkles: Sparkles,
  'code-2': Code2,
  code: Code2,
  'git-branch': GitBranch,
  database: Database,
  globe: Globe,
  terminal: Terminal,
  folder: Folder,
  package: Package,
  server: Server,
  palette: Palette,
  lock: Lock,
  'key-round': KeyRound,
  bot: Bot,
  brain: Brain,
  bell: Bell,
  star: Star,
  heart: Heart,
  clock: Clock,
  calendar: Calendar,
  'book-open': BookOpen,
  'check-circle-2': CheckCircle2,
  'alert-triangle': AlertTriangle,
  lightbulb: Lightbulb,
  'flask-conical': FlaskConical,
  cloud: Cloud,
  box: Box,
  briefcase: Briefcase,
  'file-code-2': FileCode2,
  archive: Archive,
};

/** 供选择器优先推荐展示的高频精选图标顺序列表。 */
export const POPULAR_LUCIDE_ICON_IDS: readonly string[] = [
  'tag',
  'bug',
  'wrench',
  'layers',
  'file-text',
  'zap',
  'compass',
  'shield',
  'flame',
  'bookmark',
  'rocket',
  'cpu',
  'sparkles',
  'code-2',
  'git-branch',
  'database',
  'globe',
  'terminal',
  'folder',
  'package',
  'server',
  'palette',
  'lock',
  'key-round',
  'bot',
  'brain',
  'bell',
  'star',
  'heart',
  'clock',
  'calendar',
  'book-open',
  'check-circle-2',
  'alert-triangle',
  'lightbulb',
  'flask-conical',
  'cloud',
  'box',
  'briefcase',
  'file-code-2',
  'archive',
];

/** 常用图标的中文关键词检索映射（配合英文 kebab-case 名称模糊匹配全套 2,465 枚 Lucide 图标）。 */
export const TAG_ICON_SEARCH_KEYWORDS: Readonly<Record<string, string>> = {
  tag: '标签 标记 分类 tag label',
  tags: '多标签 批量 标签 tags',
  bug: '缺陷 问题 修复 虫子 bug issue fix',
  wrench: '工具 维修 工程 重构 wrench tool',
  layers: '层级 架构 模块 设计 layers architecture',
  'file-text': '文档 说明 笔记 文本 doc file text',
  zap: '闪电 性能 极速 热点 zap fast perf',
  compass: '指南针 探索 调研 导航 compass explore',
  shield: '盾牌 安全 权限 护栏 shield security auth',
  'shield-check': '安全校验 认证 shield check',
  flame: '火焰 紧急 热门 线上 flame hot urgent',
  bookmark: '书签 收藏 稍后 bookmark save',
  rocket: '火箭 发布 上线 部署 rocket launch deploy',
  cpu: '芯片 核心 内核 算法 引擎 cpu core kernel',
  sparkles: '星光 灵感 亮点 智能 sparkles magic',
  'code-2': '代码 编程 开发 源码 code dev',
  code: '代码 源码 code',
  'git-branch': '分支 版本 协作 git branch',
  'git-merge': '合并 分支 git merge',
  'git-pull-request': '合并请求 评审 pr git pull request',
  database: '数据库 存储 表 sqlite postgres database db',
  globe: '地球 网络 网页 国际化 web globe i18n',
  terminal: '终端 命令行 脚本 cli terminal shell',
  folder: '文件夹 目录 项目 folder dir project',
  'folder-git-2': '仓库 项目 目录 git repo folder',
  package: '依赖 包 发布 组件 package pkg',
  server: '服务器 后端 节点 守护进程 server backend node',
  palette: '调色板 设计 界面 样式 主题 palette ui design theme',
  lock: '锁 加密 密钥 隐私 lock secret',
  'key-round': '钥匙 凭据 令牌 key token',
  bot: '机器人 代理 自动化 bot agent',
  brain: '大脑 模型 推理 记忆 brain ai model memory',
  bell: '铃铛 通知 提醒 告警 bell notify alert',
  star: '星星 精选 重要 置顶 star favorite pin',
  heart: '爱心 喜欢 偏好 heart love',
  clock: '时钟 定时 计划 历史 clock time schedule',
  calendar: '日历 排期 里程碑 calendar plan',
  'book-open': '书籍 文档 规范 手册 book docs spec',
  'check-circle-2': '完成 通过 验收 已解决 check done ok',
  'alert-triangle': '警告 风险 注意 alert warn risk',
  lightbulb: '灯泡 想法 方案 创意 lightbulb idea',
  'flask-conical': '烧瓶 实验 测试 原型 flask lab test',
  cloud: '云端 同步 远端 中继 cloud sync remote',
  box: '盒子 容器 沙盒 产物 box container artifact',
  briefcase: '公文包 业务 工作 需求 briefcase work',
  'file-code-2': '代码文件 脚本 file code',
  archive: '归档 收纳 历史 archive',
  search: '搜索 查找 检索 search find',
  settings: '设置 配置 参数 settings config',
  sliders: '调节 开关 控制 sliders',
  smartphone: '手机 移动 端 mobile phone',
  laptop: '电脑 桌面 端 desktop laptop',
  monitor: '显示器 屏幕 界面 monitor screen',
  'message-square': '消息 对话 讨论 chat message',
  mail: '邮件 通信 mail email',
  link: '链接 关联 桥接 link',
  paperclip: '附件 文件 paperclip attach',
  image: '图片 截图 视觉 image photo',
  video: '视频 录屏 video',
  music: '音乐 音频 music audio',
  coffee: '咖啡 休息 日常 coffee',
  gamepad: '游戏 娱乐 gamepad game',
  'gamepad-2': '手柄 游戏 娱乐 gamepad game',
  trophy: '奖杯 成就 目标 trophy goal',
  flag: '旗帜 标记 里程碑 flag milestone',
  pin: '图钉 置顶 固定 pin',
  trash: '垃圾桶 清理 删除 trash delete',
  'trash-2': '垃圾桶 清理 删除 trash delete',
  refresh: '刷新 同步 refresh',
  'refresh-cw': '刷新 重试 同步 refresh sync',
  activity: '监控 指标 活跃 activity metrics',
  'bar-chart-3': '图表 统计 用量 chart stats',
  'pie-chart': '饼图 分布 统计 pie chart',
  workflow: '工作流 编排 流程 workflow pipeline',
  puzzle: '拼图 插件 扩展 puzzle plugin',
  plug: '插头 连接 接入 plug mcp',
  network: '网络 拓扑 集群 network',
  wifi: '无线 网络 连接 wifi',
  home: '首页 主页 home',
  user: '用户 个人 成员 user',
  users: '团队 协作 成员 users team',
  eye: '查看 预览 巡检 eye preview',
  pencil: '编辑 修改 撰写 pencil edit',
  scissors: '裁剪 拆分 清理 scissors',
  hammer: '锤子 构建 编译 hammer build',
  'hard-drive': '硬盘 本地 磁盘 storage disk',
  'shield-alert': '安全告警 风险 shield alert',
  'check-check': '全部完成 已读 check',
};

/**
 * 规范化标签图标短名（与后端 `contracts.NormalizeTagIcon` 保持一致）。
 * 非法字符、空白或超长输入安全回退至 `'tag'`。
 */
export function normalizeTagIconName(iconName?: string | null): string {
  const key = (iconName ?? '').trim().toLowerCase();
  if (!key || key.length > 64 || !SAFE_TAG_ICON_PATTERN.test(key)) {
    return DEFAULT_TAG_ICON;
  }
  return key;
}

// ==============================
// Tier 2 动态目录加载器与内存缓存
// ==============================

let cachedImportMap: LucideDynamicIconImportMap | null = null;
let cachedCatalogNames: readonly string[] | null = null;
let catalogLoadPromise: Promise<LucideDynamicIconImportMap> | null = null;

const resolvedDynamicIcons = new Map<string, LucideIcon>();
const inFlightIconLoads = new Map<string, Promise<LucideIcon | null>>();

async function loadDynamicIconImportMap(): Promise<LucideDynamicIconImportMap> {
  if (cachedImportMap) return cachedImportMap;
  if (!catalogLoadPromise) {
    catalogLoadPromise = loadLucideDynamicImportMap()
      .then((map) => {
        cachedImportMap = map;
        cachedCatalogNames = Object.keys(map);
        return map;
      })
      .catch(() => {
        cachedImportMap = {};
        cachedCatalogNames = [...POPULAR_LUCIDE_ICON_IDS];
        return cachedImportMap;
      });
  }
  return catalogLoadPromise;
}

/**
 * 异步加载全套 Lucide 图标名称目录（`2,465` 枚 kebab-case 名称，带内存缓存）。
 */
export async function loadAllLucideIconNames(): Promise<readonly string[]> {
  if (cachedCatalogNames) return cachedCatalogNames;
  const map = await loadDynamicIconImportMap();
  if (!cachedCatalogNames) {
    cachedCatalogNames = Object.keys(map);
  }
  return cachedCatalogNames;
}

/**
 * 同步读取已就绪的 Lucide 图标组件（命中 Tier 1 同步表或已加载的 Tier 2 缓存）；
 * 未加载的 Tier 2 图标暂返回 `Tag` 兜底，建议在 UI 渲染中直接使用 {@link TagLucideIcon}。
 */
export function resolveTagIcon(iconName?: string | null): LucideIcon {
  const key = normalizeTagIconName(iconName);
  return TIER1_TAG_ICONS[key] ?? resolvedDynamicIcons.get(key) ?? Tag;
}

/**
 * 按需加载指定 kebab-case 名称的 Lucide 图标组件并缓存；不存在或加载失败返回 `null`。
 */
export async function loadLucideIcon(iconName?: string | null): Promise<LucideIcon | null> {
  const key = normalizeTagIconName(iconName);
  const tier1 = TIER1_TAG_ICONS[key];
  if (tier1) return tier1;
  const cached = resolvedDynamicIcons.get(key);
  if (cached) return cached;

  const existing = inFlightIconLoads.get(key);
  if (existing) return existing;

  const promise = loadDynamicIconImportMap()
    .then(async (map) => {
      const loader = map[key];
      if (typeof loader !== 'function') {
        return null;
      }
      const mod = await loader();
      const IconComp = mod?.default ?? null;
      if (IconComp) {
        resolvedDynamicIcons.set(key, IconComp);
      }
      return IconComp;
    })
    .catch(() => null)
    .finally(() => {
      inFlightIconLoads.delete(key);
    });

  inFlightIconLoads.set(key, promise);
  return promise;
}

/**
 * 在给定 Lucide 图标名列表中按中英文关键词即时检索并按相关度排序。
 */
export function filterLucideIconNames(
  catalog: readonly string[],
  rawQuery: string,
): string[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) {
    // 无搜索词时将高频精选置前，随后平滑衔接全库其余图标
    const popularSet = new Set(POPULAR_LUCIDE_ICON_IDS);
    const ordered: string[] = [];
    for (const id of POPULAR_LUCIDE_ICON_IDS) {
      if (catalog.length === 0 || catalog.includes(id) || TIER1_TAG_ICONS[id]) {
        ordered.push(id);
      }
    }
    for (const id of catalog) {
      if (!popularSet.has(id)) {
        ordered.push(id);
      }
    }
    return ordered;
  }

  const tokens = query.split(/[\s,，/]+/).filter(Boolean);
  const scored: Array<{ readonly id: string; readonly score: number }> = [];
  const source = catalog.length > 0 ? catalog : POPULAR_LUCIDE_ICON_IDS;

  for (const id of source) {
    const zhKeywords = TAG_ICON_SEARCH_KEYWORDS[id] ?? '';
    const searchable = `${id} ${id.replace(/-/g, ' ')} ${zhKeywords}`.toLowerCase();
    let allMatched = true;
    for (const token of tokens) {
      if (!searchable.includes(token)) {
        allMatched = false;
        break;
      }
    }
    if (!allMatched) continue;

    let score = 0;
    if (id === query) score += 1000;
    else if (id.startsWith(query)) score += 600;
    else if (id.includes(query)) score += 300;
    if (zhKeywords && zhKeywords.toLowerCase().includes(query)) score += 450;
    if (TIER1_TAG_ICONS[id]) score += 80;
    // 更短的标准名优先于长变体名
    score -= Math.min(id.length, 40);

    scored.push({ id, score });
  }

  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return scored.map((item) => item.id);
}

// ==============================
// 导出双层同步/动态 Lucide 渲染组件
// ==============================

/** {@link TagLucideIcon} 组件属性。 */
export interface TagLucideIconProps extends Omit<LucideProps, 'name'> {
  /** Lucide kebab-case 图标短名（支持全套 2,465 枚图标，非法值兜底 `tag`）。 */
  readonly name?: string | null;
}

/**
 * `[Renderer]` 统一标签 Lucide 图标渲染组件（Tier 1 零闪烁同步渲染 + Tier 2 按需加载缓存）。
 */
export const TagLucideIcon: React.FC<TagLucideIconProps> = React.memo(
  ({ name, ...svgProps }) => {
    const normalized = normalizeTagIconName(name);
    const syncIcon: LucideIcon | null =
      TIER1_TAG_ICONS[normalized] ?? resolvedDynamicIcons.get(normalized) ?? null;
    const [loadedIcon, setLoadedIcon] = React.useState<{
      readonly key: string;
      readonly icon: LucideIcon;
    } | null>(null);

    React.useEffect(() => {
      if (syncIcon !== null) return;
      let cancelled = false;
      void loadLucideIcon(normalized).then((icon) => {
        if (!cancelled && icon) {
          setLoadedIcon({ key: normalized, icon });
        }
      });
      return () => {
        cancelled = true;
      };
    }, [normalized, syncIcon]);

    const Comp =
      syncIcon ?? (loadedIcon && loadedIcon.key === normalized ? loadedIcon.icon : Tag);
    return <Comp {...svgProps} />;
  },
);
TagLucideIcon.displayName = 'TagLucideIcon';

// ==============================
// 导出 6 档幽篁纸墨标签语义色系
// ==============================

/** 6 档克制纸墨标签语义色键。 */
export type TagColorToken = 'neutral' | 'bamboo' | 'lapis' | 'amber' | 'vermilion' | 'plum';

/** 单个语义色系的元数据与语义样式类。 */
export interface TagColorOption {
  readonly id: TagColorToken;
  readonly label: string;
  /** 仅供语义色圆点按钮使用的 CSS 变量引用。 */
  readonly swatchVar: string;
  /** 标签胶囊使用的语义样式类（100% 语义 Token）。 */
  readonly pillClassName: string;
}

/** 6 档纸墨标签语义色表（暗/浅双主题自动适配）。 */
export const TAG_COLOR_OPTIONS: readonly TagColorOption[] = (
  [
    {
      id: 'neutral',
      swatchVar: 'var(--muted-foreground)',
      pillClassName: 'verdor-tag-pill verdor-tag-neutral',
    },
    {
      id: 'bamboo',
      swatchVar: 'var(--primary)',
      pillClassName: 'verdor-tag-pill verdor-tag-bamboo',
    },
    {
      id: 'lapis',
      swatchVar: 'var(--verdor-lapis)',
      pillClassName: 'verdor-tag-pill verdor-tag-lapis',
    },
    {
      id: 'amber',
      swatchVar: 'var(--verdor-amber)',
      pillClassName: 'verdor-tag-pill verdor-tag-amber',
    },
    {
      id: 'vermilion',
      swatchVar: 'var(--destructive)',
      pillClassName: 'verdor-tag-pill verdor-tag-vermilion',
    },
    {
      id: 'plum',
      swatchVar: 'var(--verdor-plum)',
      pillClassName: 'verdor-tag-pill verdor-tag-plum',
    },
  ] as const
).map((entry) => ({
  id: entry.id,
  swatchVar: entry.swatchVar,
  pillClassName: entry.pillClassName,
  get label() {
    return translateNav(`sidebar.tags.colors.${entry.id}`);
  },
}));

const TAG_COLOR_MAP: Record<string, TagColorOption> = Object.fromEntries(
  TAG_COLOR_OPTIONS.map((item) => [item.id, item]),
);

/**
 * 解析标签语义色配置；非法或未知值静默回退为 `'neutral'`。
 */
export function resolveTagColorOption(colorToken?: string | null): TagColorOption {
  const normalized = (colorToken ?? '').trim().toLowerCase();
  return TAG_COLOR_MAP[normalized] ?? TAG_COLOR_OPTIONS[0];
}
