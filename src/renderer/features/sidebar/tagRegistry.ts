/**
 * `[Renderer]` 会话自定义标签（Tag）图标白名单与 6 档幽篁纸墨语义色注册表（`design/0027`）。
 *
 * @remarks
 * 严格遵循 `spec/0008`：
 * - 图标统一限定在 12 枚精选 `lucide-react` 线性图标中，未知图标名静默降级为 `Tag`；
 * - 配色 100% 绑定语义 CSS Token，绝不在组件中硬编码 Hex 色值。
 */

import {
  Bookmark,
  Bug,
  Compass,
  Cpu,
  FileText,
  Flame,
  Layers,
  Rocket,
  Shield,
  Tag,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';

// ==============================
// 导出标签图标白名单与解析函数
// ==============================

/** 支持用户创建自定义标签时挑选的 Lucide 线性图标标识。 */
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

/** 单个可选图标元数据。 */
export interface TagIconOption {
  readonly id: TagIconId;
  readonly label: string;
  readonly icon: LucideIcon;
}

/** 12 枚精选 Lucide 线性图标白名单（顺序对齐 `reader/0027`）。 */
export const TAG_ICON_OPTIONS: readonly TagIconOption[] = [
  { id: 'bug', label: '排障', icon: Bug },
  { id: 'wrench', label: '重构', icon: Wrench },
  { id: 'layers', label: '架构', icon: Layers },
  { id: 'file-text', label: '文档', icon: FileText },
  { id: 'zap', label: '性能', icon: Zap },
  { id: 'compass', label: '调研', icon: Compass },
  { id: 'shield', label: '安全', icon: Shield },
  { id: 'flame', label: '紧急', icon: Flame },
  { id: 'bookmark', label: '收藏', icon: Bookmark },
  { id: 'rocket', label: '发版', icon: Rocket },
  { id: 'cpu', label: '内核', icon: Cpu },
  { id: 'tag', label: '通用', icon: Tag },
];

const TAG_ICON_MAP: Record<string, LucideIcon> = Object.fromEntries(
  TAG_ICON_OPTIONS.map((item) => [item.id, item.icon]),
);

/**
 * 将后端下发的 `icon` 字符串安全解析为对应的 Lucide 图标组件，未知值自动回退至 `Tag`。
 */
export function resolveTagIcon(iconName?: string | null): LucideIcon {
  const normalized = (iconName ?? '').trim().toLowerCase();
  return TAG_ICON_MAP[normalized] ?? Tag;
}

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
export const TAG_COLOR_OPTIONS: readonly TagColorOption[] = [
  {
    id: 'neutral',
    label: '玄墨中性',
    swatchVar: 'var(--muted-foreground)',
    pillClassName: 'verdor-tag-pill verdor-tag-neutral',
  },
  {
    id: 'bamboo',
    label: '纸墨竹青',
    swatchVar: 'var(--primary)',
    pillClassName: 'verdor-tag-pill verdor-tag-bamboo',
  },
  {
    id: 'lapis',
    label: '青金石蓝',
    swatchVar: 'var(--verdor-lapis)',
    pillClassName: 'verdor-tag-pill verdor-tag-lapis',
  },
  {
    id: 'amber',
    label: '暖琥珀',
    swatchVar: 'var(--verdor-amber)',
    pillClassName: 'verdor-tag-pill verdor-tag-amber',
  },
  {
    id: 'vermilion',
    label: '朱红印',
    swatchVar: 'var(--destructive)',
    pillClassName: 'verdor-tag-pill verdor-tag-vermilion',
  },
  {
    id: 'plum',
    label: '暮梅紫',
    swatchVar: 'var(--verdor-plum)',
    pillClassName: 'verdor-tag-pill verdor-tag-plum',
  },
];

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
