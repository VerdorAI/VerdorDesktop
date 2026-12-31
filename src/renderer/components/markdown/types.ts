/**
 * `[Renderer]` 幽篁统一 Markdown 渲染引擎（`design/0023`）公开类型与场景策略契约。
 */

import type { MarkdownReadingScale } from '@shared/types/index';

export type { MarkdownReadingScale };

// ==============================
// 导出业务场景 Profile 与策略矩阵契约
// ==============================

/** 幽篁 Markdown 业务渲染场景标识（含悬浮预览 `file-hover`）。 */
export type MarkdownProfileId =
  | 'chat-prose'
  | 'chat-thinking'
  | 'chat-user'
  | 'file-reader'
  | 'file-hover'
  | 'plugin-sdui';

/** GFM 语义提示块（Alerts）五类标准级别。 */
export type MarkdownAlertKind = 'note' | 'tip' | 'important' | 'warning' | 'caution';

/** 单个业务场景 Profile 的声明式渲染策略配置。 */
export interface MarkdownProfileConfig {
  /** 场景唯一标识。 */
  readonly id: MarkdownProfileId;
  /** 是否允许进入流式解析模式。 */
  readonly allowStreaming: boolean;
  /** 流式态下是否启用自适应流速缓冲器（`StreamPacer`）。 */
  readonly enablePacer: boolean;
  /** 逐词揭示动效上限策略。 */
  readonly animationMode: 'soft-blur' | 'fade-only' | 'none';
  /** 是否在顶部剥离并渲染 YAML Frontmatter 元数据条。 */
  readonly parseFrontmatter: boolean;
  /** 是否将 GFM `> [!NOTE]` 等警示语法转译为语义提示块。 */
  readonly parseAlerts: boolean;
  /** 是否将 `{{ref:...}}` 芯片转译为白名单 `<verdor-ref>` 节点。 */
  readonly parseInlineRefs: boolean;
  /** 是否在对话场景（`chat-user` / `chat-prose`）中将已知 `/skill` 与 `/skill:<name>` 转译为受控 `<verdor-skill>` 胶囊节点。 */
  readonly parseSkillRefs?: boolean;
  /** 是否在插件讨论流（`plugin-sdui`）中将正文里的 `@用户名` 与 `#编号` 转译为白名单 `<verdor-entity-ref>` 节点。 */
  readonly parseEntityRefs?: boolean;
  /** 是否从 H1–H4 标题抽取文档目录大纲（TOC）与锚点。 */
  readonly extractToc: boolean;
  /** 是否在预处理阶段启用嵌套代码围栏容错升格（对话三态与 `plugin-sdui` 开启，`file-reader`/`file-hover` 关闭）。 */
  readonly repairNestedCodeFences: boolean;
  /** 围栏代码块渲染密度与能力等级。 */
  readonly codeBlockMode: 'full' | 'compact' | 'minimal';
  /** 是否将合法 `diff`/`patch` 围栏智能路由至 `<DiffViewer>`。 */
  readonly routeDiffFences: boolean;
  /** 是否启用 Mermaid 图表离线渲染（`pele/lazy`）。 */
  readonly enableMermaid: boolean;
  /** 是否启用数学公式（KaTeX）并执行单 `$` 金额防误判保护。 */
  readonly enableMath: boolean;
  /** 图片加载安全策略。 */
  readonly imagePolicy: 'workspace-and-guarded-remote' | 'guarded-remote' | 'alt-only';
  /** 链接悬停与预取策略。 */
  readonly linkPolicy: 'smart-hover' | 'smart-no-prefetch' | 'external-safe-only';
  /** 是否跟随用户的阅读字号尺度偏好。 */
  readonly allowUserPresetOverride: boolean;
}

// ==============================
// 导出预处理产物、元信息与组件 Props 契约
// ==============================

/** Frontmatter 源格式标识（YAML `---` 或 TOML `+++`）。 */
export type FrontmatterFormat = 'yaml' | 'toml';

/** 解析后的 YAML / TOML Frontmatter 结构化元数据条目。 */
export interface FrontmatterEntry {
  /** 键名（已去首尾空白与成对引号）。 */
  readonly key: string;
  /** 标量字符串或字符串列表值。 */
  readonly value: string | readonly string[];
  /**
   * 可选保留原始缩进与换行的复杂值片段（如对象数组、嵌套映射、多行块标量或 TOML 子表）。
   * 展开查看时优先以此保留原始结构展示，避免压平成单行文本。
   */
  readonly rawValue?: string;
}

/** 文档顶部合法 YAML / TOML Frontmatter 解析结果。 */
export interface ParsedFrontmatter {
  /** 原始 Frontmatter 文本（不含起止 `---` / `+++` 分隔行）。 */
  readonly raw: string;
  /** 解析出的键值列表。 */
  readonly entries: readonly FrontmatterEntry[];
  /** 源格式标识（默认 `'yaml'`，支持 `'toml'`）。 */
  readonly format?: FrontmatterFormat;
}

/** 供文件精读目录大纲（TOC）使用的标题节点。 */
export interface TocHeading {
  /** 去重后的 DOM 锚点 ID。 */
  readonly id: string;
  /** 标题级别（H1–H4）。 */
  readonly level: 1 | 2 | 3 | 4;
  /** 去除 Markdown 装饰后的纯文本标题。 */
  readonly text: string;
}

/** 由预处理器同步产出的文档结构元信息。 */
export interface MarkdownDocumentMeta {
  /** 顶部解析出的 Frontmatter；无合法 Frontmatter 时为 `null`。 */
  readonly frontmatter: ParsedFrontmatter | null;
  /** 提取出的 H1–H4 目录大纲列表。 */
  readonly headings: readonly TocHeading[];
}

/** 围栏代码块第一行附加元数据（标题/路径、起始行号、高亮行集合）。 */
export interface CodeFenceMeta {
  /** 原始语言标识（已转小写）。 */
  readonly language?: string;
  /** 展示文件名或标题（如 `title="src/a.ts"` 或直接写路径）。 */
  readonly title?: string;
  /** 可选起始行号（默认 1）。 */
  readonly startLine?: number;
  /** 需要淡高亮的 1-based 行号集合（来自 `{3-5,8}` 语法）。 */
  readonly highlightLines?: readonly number[];
}

/** `<VerdorMarkdown />` 统一入口组件属性契约。 */
export interface VerdorMarkdownProps {
  /** 原始 Markdown 内容；空白串时组件返回 `null`。 */
  readonly content: string;
  /** 业务场景 Profile，决定流式、预处理、富块与安全策略。 */
  readonly profile: MarkdownProfileId;
  /** 是否处于实时流式输出阶段（仅对允许流式的 profile 生效）。 */
  readonly isStreaming?: boolean;
  /**
   * 挂载当帧已存在的初始正文是否源自快照/历史水合（跳过首帧逐词高斯模糊与已有富块入场弹入），
   * 仅对其后实时流式追加的新字符与新块启用高斯模糊揭示。
   *
   * @defaultValue false
   */
  readonly skipInitialStreamingMotion?: boolean;
  /**
   * 快照水合同步代次（每次会话快照刷新递增）；递增时立即 flush `StreamPacer` 并将快照补齐的
   * 已有文本与富块静默落定为已展示态，避免断流刷新或热缓存回填时整篇重播高斯模糊。
   */
  readonly hydratedSyncEpoch?: number;
  /** 可选该条用户消息显式关联的 `@mention` 引用路径列表（仅 `chat-user` 精准还原行内 Label）。 */
  readonly mentions?: readonly string[];
  /** 文件阅读或带上下文对话时的文档基准目录（用于解析相对路径图片与链接）。 */
  readonly baseDir?: string;
  /** 工作区根目录（用于校验本地相对图片不越界）。 */
  readonly workspaceRoot?: string;
  /** 可选目标设备节点 ID（多设备快捷终端路由）。 */
  readonly nodeId?: string;
  /** 可选当前关联会话 ID（供快捷终端代码块联动对话续答）。 */
  readonly sessionId?: string;
  /** 可选关联消息 ID（供快捷终端代码块归属追踪）。 */
  readonly sourceMessageId?: string;
  /** 可选命令运行工作目录（外部文件须为文件所在父目录，严禁传入外部哨兵）。 */
  readonly workingDir?: string;
  /** 可选文档/消息作用域稳定键（拼接抗虚拟列表卸载的围栏槽位键）。 */
  readonly scopeDocKey?: string;
  /** 当前会话是否允许写入/运行快捷命令。 */
  readonly isSessionWritable?: boolean;
  /** 目标节点是否支持 `quick_shell.v1` 能力位（省略时自动从连接状态推导）。 */
  readonly supportsQuickShell?: boolean;
  /** 内联抽屉开合或拖拽落定时通知外层刷新虚拟化测高。 */
  readonly onBlockLayoutSettled?: () => void;
  /** 可选局部覆写字号尺度（缺省读取 `useUiStore.markdownScale`）。 */
  readonly scaleOverride?: MarkdownReadingScale;
  /** 代码块行级引用回调（与 `FilePreviewSheet` / 对话引用打通）。 */
  readonly onQuoteCodeLines?: (startLine: number, endLine: number, snippet: string) => void;
  /** 供外层获取抽取出的目录大纲与 Frontmatter 元数据。 */
  readonly onDocumentMetaChange?: (meta: MarkdownDocumentMeta) => void;
  /** 是否处于只读惰性态（如右键菜单内置预览，禁用 Frontmatter 展开按钮等交互）。 */
  readonly inert?: boolean;
  /** 容器补充样式类名。 */
  readonly className?: string;
}
