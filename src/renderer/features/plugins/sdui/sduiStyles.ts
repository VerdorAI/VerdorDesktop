/**
 * `[Renderer]` `ui.sdui@v1` 声明式界面公共动作契约、节点共享属性与语义样式令牌映射表（对应 `spec/0005`、`spec/0008`）。
 */

import type {
  PluginSemanticSurface,
  PluginSemanticTone,
  PluginViewNodeDto,
} from '@shared/types/index';

// ==============================
// 导出公共动作上下文契约
// ==============================

/**
 * SDUI 交互节点向宿主派发动作时的标准化事件载荷。
 */
export interface SduiActionContext {
  /** 触发动作的标识符（如插件注册的动作 ID 或内置动作名）。 */
  actionId: string;
  /** 动作执行类别（如 `'call_plugin_action'`、`'compose_quote'` 或 `'open_link'`）。 */
  actionKind: string;
  /** 序列化后的动作参数 JSON 字符串。 */
  payloadJson: string;
  /** 分页加载更多时携带的游标令牌。 */
  cursor?: string;
}

// ==============================
// 内部节点 Props 与语义样式令牌
// ==============================

/**
 * 内部 SDUI 节点渲染组件共享属性。
 *
 * @internal
 */
export interface SduiNodeProps {
  /** 待渲染的单个 SDUI 视图节点定义。 */
  node: PluginViewNodeDto;
  /** 是否为当前视图文档的根节点（仅根节点承接宿主顶栏下方的覆盖切换层）。 */
  isRoot?: boolean;
  /** 当前视图关联的扁平或嵌套局部状态字典。 */
  state: Record<string, unknown>;
  /** 当输入、选项卡或折叠节点修改局部状态时的回调。 */
  onStateChange: (stateKey: string, value: unknown) => void;
  /** 当按钮、列表项或表格触发动作时的派发回调。 */
  onAction: (action: SduiActionContext) => void;
}

/**
 * 安全解析节点 `propsJson` 为普通键值对象。
 *
 * @internal
 * @param raw - 节点携带的原始 JSON 字符串
 * @returns 普通键值映射；空串、格式非法或非普通对象（如数组）时返回空对象 `{}`
 */
export function parseSduiProps(raw: string | undefined): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * SDUI 语义色调枚举到文本颜色 Tailwind 类名的映射表。
 *
 * @internal
 */
export const TONE_TEXT_CLASS: Record<PluginSemanticTone, string> = {
  default: 'text-foreground',            // 默认正文前景色
  primary: 'text-emphasis',               // 主品牌强调色
  muted: 'text-muted-foreground',        // 次要辅助文本色
  destructive: 'text-destructive',       // 危险/告警语义色
  amber: 'text-[var(--verdor-amber)]',   // 琥珀提示/待审批语义色
  done: 'text-[var(--verdor-done)]',     // 已完成/通过语义色
};

/**
 * SDUI 语义色调枚举到徽章边框与背景 Tailwind 类名的映射表。
 *
 * @internal
 */
export const TONE_BADGE_CLASS: Record<PluginSemanticTone, string> = {
  default: 'border-border bg-muted/60 text-foreground',                                                // 中性默认徽章
  primary: 'border-emphasis/25 bg-emphasis/12 text-emphasis',                                             // 主品牌高亮徽章
  muted: 'border-border/70 bg-muted/40 text-muted-foreground',                                         // 柔和辅助徽章
  destructive: 'border-destructive/30 bg-destructive/12 text-destructive',                             // 危险告警徽章
  amber: 'border-[var(--verdor-amber)]/30 bg-[var(--verdor-amber)]/12 text-[var(--verdor-amber)]',     // 琥珀警示徽章
  done: 'border-[var(--verdor-done)]/30 bg-[var(--verdor-done)]/12 text-[var(--verdor-done)]',         // 已完成/通过徽章
};

/**
 * SDUI 表面层级枚举到容器样式 Tailwind 类名的映射表。
 *
 * @internal
 */
export const SURFACE_CLASS: Record<PluginSemanticSurface, string> = {
  base: 'bg-background',                                      // 基础画布背景
  card: 'rounded-lg border border-border bg-card p-3',        // 标准卡片容器
  elevated: 'rounded-lg border border-border bg-popover p-3 shadow-sm', // 浮层阴影卡片容器
};
