/**
 * `[Renderer]` 设置分类元数据与即时搜索索引（`design/0045`）。
 *
 * @remarks
 * 对应设计与规范见 `design/0045`、`design/0024`、`design/0025`、`design/0030`、`design/0036`、
 * `design/0040`、`design/0042` 与 `spec/0007`。
 */

import { isMacPlatform } from '@/lib/keybindings';
import type { PlatformCapabilities } from '@/platform/capabilities';
import type { SettingsSectionId } from '@/stores/ui.store';
import type { SettingsNavSectionMeta, SettingsSearchItem } from './types';

// ==============================
// 导出分类元数据目录
// ==============================

/** 设置中心左侧导览的一级分类有序清单（严格区分 `'app'` 与 `'device'` 作用域）。 */
export const SETTINGS_NAV_SECTIONS: readonly SettingsNavSectionMeta[] = Object.freeze([
  // 1. 偏好与视觉（本机生效）
  {
    id: 'appearance',
    group: 'preferences',
    groupLabel: '偏好与视觉',
    scope: 'app',
    title: '外观与布局',
    subtitle: '自定义界面明暗主题、对话时间线、实况看板布局与交互动效节奏',
    icon: 'palette',
  },
  {
    id: 'typography',
    group: 'preferences',
    groupLabel: '偏好与视觉',
    scope: 'app',
    title: '字体与排版',
    subtitle: '一屏实时预览软件界面、对话阅读与代码三域字号与字形配置',
    icon: 'type',
  },
  {
    id: 'shortcuts',
    group: 'preferences',
    groupLabel: '偏好与视觉',
    scope: 'app',
    title: '快捷键',
    subtitle: '点击任意键帽录制自定义组合键，自动检测冲突并支持一键还原',
    icon: 'keyboard',
  },
  {
    id: 'notifications',
    group: 'preferences',
    groupLabel: '偏好与视觉',
    scope: 'app',
    title: '通知',
    subtitle: '管理待确认操作、对话完成与后台任务提醒方式及隐私保护',
    icon: 'bell',
  },

  // 2. 模型与能力（设备专属）
  {
    id: 'models',
    group: 'models_agents',
    groupLabel: '模型与能力',
    scope: 'device',
    title: '模型与服务商',
    subtitle: '安全托管各家模型接口与 API 密钥，客户端本地不保存任何明文凭据',
    icon: 'key-round',
  },
  {
    id: 'agents',
    group: 'models_agents',
    groupLabel: '模型与能力',
    scope: 'device',
    title: '智能体引擎',
    subtitle: '管理幽篁原生适配引擎、其他助手与自定义外部助手的安装及登录',
    icon: 'bot',
  },
  {
    id: 'advanced',
    group: 'models_agents',
    groupLabel: '模型与能力',
    scope: 'device',
    title: '高阶能力',
    subtitle: '管理 Bamboo 对话与内置高阶能力，以及外部引擎的配置托管与隔离模式',
    icon: 'sparkles',
  },
  {
    id: 'instructions',
    group: 'models_agents',
    groupLabel: '模型与能力',
    scope: 'device',
    title: '全局指令',
    subtitle: '查看当前设备生效的 AGENTS.md、CLAUDE.md 与幽篁全局协作规则来源并随时重载',
    icon: 'file-text',
  },

  // 3. 工作区与数据（设备专属；原「项目与工作树」已收口至独立「项目」板块，见 design/0076）
  {
    id: 'conversations',
    group: 'workspace_data',
    groupLabel: '工作区与数据',
    scope: 'device',
    title: '对话、回退与隐私',
    subtitle: '管理对话发送方式、回退记录、闲置自动归档与隔离工作区保留策略。',
    icon: 'history',
  },
  {
    id: 'browser',
    group: 'workspace_data',
    groupLabel: '工作区与数据',
    scope: 'device',
    title: '浏览器',
    subtitle: '管理智能体如何浏览网页，以及如何预览对话中的链接。',
    icon: 'globe',
  },
  {
    id: 'computer',
    group: 'workspace_data',
    groupLabel: '工作区与数据',
    scope: 'device',
    title: '电脑操作',
    subtitle: '管理智能体操作桌面软件的权限、窗口画面感知与已授权软件清单。',
    icon: 'monitor',
  },

  // 4. 系统与设备（本机管理）
  {
    id: 'devices',
    group: 'system',
    groupLabel: '系统与设备',
    scope: 'app',
    title: '设备与连接',
    subtitle: '查看当前连接的电脑设备，管理远端设备与 VerdorHub 中继',
    icon: 'laptop',
  },
  {
    id: 'about',
    group: 'system',
    groupLabel: '系统与设备',
    scope: 'app',
    title: '关于与更新',
    subtitle: '检查应用更新、切换更新频道、管理本机服务运行方式与系统诊断',
    icon: 'info',
  },
]);

// ==============================
// 导出跨分区声明式检索索引
// ==============================

/** 覆盖所有设置域的声明式搜索条目索引，按运行时能力动态裁剪后供即时检索。 */
export const SETTINGS_SEARCH_INDEX: readonly SettingsSearchItem[] = Object.freeze([
  // 01. 外观与布局
  {
    id: 'appearance-theme',
    sectionId: 'appearance',
    rowId: 'settings-row-theme',
    title: '界面主题',
    description: '日和浅色 / 墨竹暗色 / 跟随系统',
    keywords: ['主题', '暗色', '浅色', '墨竹', '日和', '外观', 'dark', 'light', 'system', 'theme'],
  },
  {
    id: 'appearance-chat-timeline',
    sectionId: 'appearance',
    rowId: 'settings-row-chat-timeline',
    title: '对话时间线',
    description: '选择每轮回复显示多少条过程步骤，不影响回复正文',
    keywords: ['时间线', '时间轴', 'Timeline', '过程步骤', '全部显示', '完全折叠', '只显示最近'],
  },
  {
    id: 'appearance-board-placement',
    sectionId: 'appearance',
    rowId: 'settings-row-board-placement',
    title: '实况看板形态与尺寸',
    description: '内部看板 / 悬浮看板、活动状态上限、覆盖高度与悬浮列宽调节',
    keywords: [
      '状态上限',
      '活动状态上限',
      '状态条数',
      '看板',
      '实况看板',
      '内部看板',
      '悬浮看板',
      '停靠右侧',
      '外部悬浮',
      '高度',
      '列宽',
      'board',
      'kanban',
      'floating',
      'embedded',
    ],
  },
  {
    id: 'appearance-motion',
    sectionId: 'appearance',
    rowId: 'settings-row-motion',
    title: '动效档位',
    description: '标准 / 精简 / 关闭 / 跟随系统（含行内动效试演）',
    keywords: ['动效', '动画', '过渡', '减弱', '关闭', 'motion', 'reduced', 'animation'],
  },
  {
    id: 'appearance-ambient-background',
    sectionId: 'appearance',
    rowId: 'settings-row-ambient-background',
    title: '背景光影',
    description: '动态光影 / 静态柔光 / 完全关闭（控制工作台背景双色光晕与流动动画）',
    keywords: [
      '背景',
      '背景动画',
      '背景光影',
      '环境光',
      '氛围光',
      '光晕',
      '光斑',
      '静态柔光',
      '动态光影',
      '关闭背景',
      'ambient',
      'background',
      'glow',
    ],
  },
  {
    id: 'appearance-render-framerate',
    sectionId: 'appearance',
    rowId: 'settings-row-render-framerate',
    title: '渲染流畅度',
    description: '原生高刷 / 均衡节能（按需切换高刷新率与完整流式光影）',
    keywords: ['帧率', '高刷', '刷新率', '流畅度', '节能', '省电', '原生高刷', '均衡节能', 'fps', 'framerate'],
  },

  // 02. 字体与排版
  {
    id: 'typography-ui-font-size',
    sectionId: 'typography',
    rowId: 'settings-row-ui-font-size',
    title: '软件界面字号',
    description: '11–16 px 自由步进微调，作用于侧栏、标题栏、按钮与设置界面',
    keywords: ['界面字号', '软件界面字号', 'UI 字号', '界面大小', '文字大小', '缩放', 'ui', 'font', 'size'],
  },
  {
    id: 'typography-markdown-scale',
    sectionId: 'typography',
    rowId: 'settings-row-markdown-scale',
    title: '阅读字号',
    description: '12–20 px 自由步进微调，作用于对话正文与文档阅读区域',
    keywords: ['排版', '阅读', '字号', '正文字号', '大小', '舒展', '紧凑', 'markdown', 'reading', 'scale', 'size', 'typography'],
  },
  {
    id: 'fonts-ui',
    sectionId: 'typography',
    rowId: 'settings-row-font-ui',
    title: '软件界面字体',
    description: '配置导航栏、标题栏与界面控件的显示字体',
    keywords: ['界面字体', '软件字体', '字体', 'font', 'ui', 'inter', 'pingfang', 'misans', 'noto'],
  },
  {
    id: 'fonts-prose',
    sectionId: 'typography',
    rowId: 'settings-row-font-prose',
    title: '对话输出内容字体',
    description: '配置助手正文与长文阅读区域的字体',
    keywords: [
      '对话字体',
      '正文字体',
      '内容字体',
      '宋体',
      '霞鹜',
      '文楷',
      'font',
      'prose',
      'serif',
      'wenkai',
    ],
  },
  {
    id: 'fonts-code',
    sectionId: 'typography',
    rowId: 'settings-row-font-code',
    title: '代码字体',
    description: '配置代码块、对比视图、文件树与终端的等宽字体',
    keywords: [
      '代码字体',
      '等宽字体',
      '终端字体',
      'font',
      'code',
      'mono',
      'jetbrains',
      'fira',
      'maple',
      'cascadia',
    ],
  },
  {
    id: 'fonts-code-scale',
    sectionId: 'typography',
    rowId: 'settings-row-code-scale',
    title: '代码字号',
    description: '10–18 px 自由步进微调，联动代码块、差异对比、终端与文件列表',
    keywords: ['代码字号', '字号', '11px', '12px', '13px', '终端', '文件树', 'code', 'scale', 'size'],
  },
  {
    id: 'fonts-code-ligatures',
    sectionId: 'typography',
    rowId: 'settings-row-code-ligatures',
    title: '代码连字',
    description: '将 =>、!==、>= 等编程运算符渲染为连字符号',
    keywords: ['连字', '代码连字', '运算符', 'ligature', 'ligatures', 'calt', 'liga'],
  },
  {
    id: 'fonts-reset',
    sectionId: 'typography',
    rowId: 'settings-row-font-reset',
    title: '恢复全部默认字体',
    description: '将界面、对话与代码三域字体及代码排版细节还原为默认配置',
    keywords: ['恢复默认', '重置字体', '还原', 'reset', 'default', 'fonts'],
  },

  // 03. 快捷键
  {
    id: 'about-shortcuts',
    sectionId: 'shortcuts',
    rowId: 'settings-row-shortcuts',
    title: '自定义快捷键',
    description: '查看并自定义命令面板、打开设置、新建对话、归档与面板切换快捷键',
    keywords: [
      '快捷键',
      '键盘',
      '自定义',
      '修改',
      '录键',
      'shortcut',
      'shortcuts',
      'hotkey',
      'command',
      'ctrl',
      'esc',
    ],
  },

  // 03b. 通知
  {
    id: 'notifications-enabled',
    sectionId: 'notifications',
    rowId: 'settings-row-notifications-enabled',
    title: '开启通知与系统提醒',
    description: '控制待确认操作、对话完成、后台任务与自动化结果的桌面或浏览器通知',
    keywords: ['通知', '提醒', '系统通知', '勿扰', '静音', 'notification', 'notifications', 'alert'],
  },
  {
    id: 'notifications-macos-notch',
    sectionId: 'notifications',
    rowId: 'settings-row-notifications-macos-style',
    title: '刘海灵动岛提醒',
    description: '在 macOS 屏幕顶部刘海区域以灵动岛展示实时提醒与后台进行中任务',
    keywords: ['刘海', '灵动岛', '顶部提醒', '不占用菜单栏', 'notch', 'island', 'dynamic island', 'macos'],
    requiresCapability: 'macosNotch',
  },
  {
    id: 'notifications-privacy',
    sectionId: 'notifications',
    rowId: 'settings-row-notifications-lockscreen',
    title: '提醒提示音、消息摘要与锁屏隐私',
    description: '配置提示音开关、回复首句摘要预览与电脑锁屏时自动隐藏对话内容',
    keywords: ['提示音', '声音', '锁屏', '隐藏内容', '消息摘要', '隐私', 'sound', 'preview', 'lockscreen'],
  },
  {
    id: 'notifications-badge',
    sectionId: 'notifications',
    rowId: 'settings-row-notifications-badge',
    title: '应用图标未读标记',
    description: '存在待确认操作时在桌面应用图标上显示未读角标',
    keywords: ['未读角标', '角标', '红点', '图标标记', 'dock', 'badge'],
    requiresCapability: 'nativeNotifications',
  },

  // 04. 模型与服务商
  {
    id: 'models-default-chat',
    sectionId: 'models',
    rowId: 'settings-row-default-model',
    title: '默认对话模型与思考深度',
    description: '配置新建对话与内生助手默认使用的主力模型和思考强度',
    keywords: ['默认模型', '主力模型', '思考深度', 'default model', 'thinking', 'reasoning'],
  },
  {
    id: 'harnesses-model-providers',
    sectionId: 'models',
    rowId: 'settings-row-model-providers',
    title: '模型服务商与 API 密钥',
    description: '添加或管理 OpenAI、Anthropic、Gemini、Ollama 及自定义兼容接口与密钥',
    keywords: [
      'API 密钥',
      '密钥',
      '服务商',
      '模型',
      '添加接口',
      '测速',
      '测试连接',
      '环境变量',
      'OpenAI',
      'Anthropic',
      'Gemini',
      'DeepSeek',
      'OpenRouter',
      'Ollama',
      'model',
      'provider',
      'api',
      'key',
      'test',
    ],
  },

  // 05. 智能体引擎
  {
    id: 'harnesses-agents-native',
    sectionId: 'agents',
    rowId: 'settings-row-agents-native',
    title: '幽篁原生适配引擎',
    description: '管理 Pi Coding Agent、Claude Code 与 Codex 等直连本机编码引擎',
    keywords: [
      '幽篁原生适配引擎',
      '原生引擎',
      'pi',
      'claude',
      'codex',
      'agent',
      'harness',
    ],
  },
  {
    id: 'harnesses-agents-others',
    sectionId: 'agents',
    rowId: 'settings-row-agents-others',
    title: '其他助手目录',
    description: '统一管理 Antigravity、Gemini CLI、Cursor、GitHub Copilot、Kimi、Qwen、OpenCode 等外部编码助手',
    keywords: [
      '其他助手',
      '外部编码助手',
      '托管安装',
      '一键安装',
      '检查更新',
      '登录认证',
      '按需拉起',
      'antigravity',
      'gemini',
      'cursor',
      'copilot',
      'kiro',
      'junie',
      'devin',
      'grok',
      'mistral',
      'factory',
      'auggie',
      'gitlab',
      'kimi',
      'qwen',
      'codebuddy',
      'minimax',
      'qoder',
      'dimcode',
      'opencode',
      'cline',
      'kilo',
      'goose',
      'deepagents',
      'fast-agent',
      'npx',
      'uvx',
    ],
  },
  {
    id: 'harnesses-agents-custom',
    sectionId: 'agents',
    rowId: 'settings-row-agents-custom',
    title: '自定义外部助手',
    description: '添加、编辑或删除自定义外部编码助手启动命令与脱敏环境变量键',
    keywords: [
      '自定义助手',
      '自定义外部助手',
      '添加自定义助手',
      '环境变量',
      'custom',
      'provider',
    ],
  },

  // 06. 高阶能力
  {
    id: 'harnesses-bamboo-control',
    sectionId: 'advanced',
    rowId: 'settings-row-bamboo-control',
    title: 'Bamboo 内置能力与对话',
    description: '独立启停 Bamboo 对话智能体与面向全部主对话的平台高阶能力，配置轻量模型、测试调用与查看调用记录',
    keywords: [
      '高阶能力',
      'Bamboo',
      '内置高阶能力',
      '自动标题',
      '自动回顾',
      '对话回顾',
      '下一步推荐',
      '后续建议',
      '对话整理',
      '智能标签',
      '对话摘要',
      '上下文压缩',
      '提交信息建议',
      '建议项目名称',
      '项目描述',
      '测试调用',
      '调用记录',
      'bamboo',
      'recap',
      'advanced',
      'capabilities',
    ],
  },
  {
    id: 'harnesses-isolation',
    sectionId: 'advanced',
    rowId: 'settings-row-harnesses-isolation',
    title: '外部引擎配置模式与隔离能力',
    description: '选择 Verdor 托管接管（推荐）或透传引擎原有配置',
    keywords: [
      '高阶能力',
      '智能体',
      '隔离',
      '托管接管',
      '透传',
      'harness',
      'isolation',
      'managed',
      'passthrough',
      'advanced',
    ],
  },

  // 06. 全局指令（含已迁至「市场」的插件 / MCP / 技能直达引导项）
  {
    id: 'extensions-global-instructions',
    sectionId: 'instructions',
    rowId: 'settings-row-global-instructions',
    title: '全局指令',
    description: '查看全局 AGENTS.md / CLAUDE.md 规则来源、只读预览与重新加载',
    keywords: ['全局指令', '指令', '规则', 'agents.md', 'claude.md', 'instruction', 'instructions'],
  },
  {
    id: 'market-discover',
    sectionId: 'instructions',
    rowId: 'market-discover',
    title: '前往市场 · 发现扩展与技能',
    description: '浏览官方与自定义市场源，安装插件、MCP 工具与托管技能',
    keywords: ['市场', '应用市场', '插件市场', '发现', '安装', 'market', 'store', 'marketplace'],
    marketTarget: { view: 'discover' },
  },
  {
    id: 'extensions-plugins',
    sectionId: 'instructions',
    rowId: 'market-installed-plugins',
    title: '前往市场 · 插件与权限信任',
    description: '在「市场 → 已安装」管理插件启停、信任审批、导入外部插件与检查更新',
    keywords: [
      '插件',
      '权限',
      '信任',
      '工作区插件',
      '导入',
      'claude',
      'codex',
      'plugin',
      'plugins',
      'trust',
    ],
    marketTarget: { view: 'installed', tab: 'plugins' },
  },
  {
    id: 'extensions-mcp',
    sectionId: 'instructions',
    rowId: 'market-installed-mcp',
    title: '前往市场 · MCP 服务',
    description: '在「市场 → 已安装」管理 MCP 工具服务、添加自定义服务、查看工具与重连',
    keywords: ['mcp', '工具', '服务', '重试连接', 'server', 'tools', 'bridge'],
    marketTarget: { view: 'installed', tab: 'mcp' },
  },
  {
    id: 'extensions-skills',
    sectionId: 'instructions',
    rowId: 'market-installed-skills',
    title: '前往市场 · 托管技能',
    description: '在「市场 → 已安装」查看当前设备托管技能清单并预览说明文档',
    keywords: ['技能', '托管技能', 'skill', 'skills'],
    marketTarget: { view: 'installed', tab: 'skills' },
  },

  // 07. 独立「项目」板块快捷引导与工作树回收策略（design/0076）
  {
    id: 'projects-library',
    sectionId: 'conversations',
    rowId: 'projects-hub-library',
    title: '前往项目 · 全部项目',
    description: '在左侧「项目」板块查看、管理与移出已授权的本地项目文件夹',
    keywords: ['项目库', '项目', '文件夹', '目录', '授权', '工作区', 'project', 'projects', 'repo'],
    projectsTarget: { view: 'library' },
  },
  {
    id: 'projects-add',
    sectionId: 'conversations',
    rowId: 'projects-hub-add',
    title: '添加项目文件夹',
    description: '前往「项目」板块授权新的本地项目目录供对话挂载使用',
    keywords: ['添加项目', '新增项目', '授权目录', '选择文件夹', 'add project', 'register'],
    projectsTarget: { view: 'library', add: true },
  },
  {
    id: 'projects-workspaces',
    sectionId: 'conversations',
    rowId: 'projects-hub-workspaces',
    title: '前往项目 · 虚拟工作区',
    description: '在左侧「项目」板块管理常用项目组合并统筹改动与直聊',
    keywords: ['工作区', '项目组合', '批量添加', 'workspace', 'presets'],
    projectsTarget: { view: 'workspace' },
  },
  {
    id: 'projects-worktree-retention',
    sectionId: 'conversations',
    rowId: 'settings-row-worktree-retention',
    title: '独立工作树回收策略',
    description: '设置已归档隔离工作区的保留上限与自动清理周期',
    keywords: ['工作树', 'worktree', '回收', '清理', '配额', '磁盘', 'retention', 'ttl'],
  },

  // 08. 对话、回退与隐私
  {
    id: 'conversations-running-send-mode',
    sectionId: 'conversations',
    rowId: 'settings-row-running-send-mode',
    title: '运行中发送方式',
    description: '设置助手运行中继续发消息时默认插入当前轮还是排队等待本轮结束（本机生效）',
    keywords: [
      '运行中',
      '发送方式',
      '排队',
      '排队发送',
      '插入',
      '插入发送',
      '消息队列',
      'steer',
      'follow_up',
      'followup',
      'queue',
    ],
  },
  {
    id: 'harnesses-rollback-retention',
    sectionId: 'conversations',
    rowId: 'settings-row-rollback-retention',
    title: '对话回退记录上限',
    description: '设置单个对话最多保留的可回退轮数（0 ~ 50 轮）',
    keywords: [
      '回退',
      '撤销',
      '重做',
      '快照',
      '对话历史',
      '轮数',
      'rollback',
      'undo',
      'redo',
      'checkpoint',
    ],
  },
  {
    id: 'conversations-archiving',
    sectionId: 'conversations',
    rowId: 'settings-row-archiving',
    title: '闲置对话自动归档',
    description: '配置闲置非置顶对话的自动归档周期与已归档对话入口',
    keywords: ['归档', '自动归档', '已归档', 'archive', 'archived', 'lifecycle'],
  },
  {
    id: 'appearance-web-preview',
    sectionId: 'browser',
    rowId: 'settings-row-web-preview',
    title: '自动预览公网链接',
    description: '悬停或展示对话中的公网链接时自动获取网页摘要卡片（本机生效）',
    keywords: ['链接', '预览', '公网', '摘要', '网页', 'link', 'preview', 'opengraph', 'url'],
  },
  {
    id: 'appearance-browser-internal-cookies',
    sectionId: 'browser',
    rowId: 'settings-row-browser-internal-cookies',
    title: '允许使用内置浏览器 Cookie',
    description: '链接摘要预览访问同域受保护页面时复用内置浏览器登录态（默认关闭）',
    keywords: ['cookie', 'cookies', '登录态', '浏览器', '预览', '凭据', '隐私', 'browser', 'auth'],
  },
  {
    id: 'conversations-browser-use',
    sectionId: 'browser',
    requiresCapability: 'nativeBrowser',
    rowId: 'settings-row-browser-use',
    title: '允许智能体控制内置浏览器',
    description: '管理智能体在内置浏览器中打开隔离标签页、点击交互与人机共驾接管的权限开关',
    keywords: ['browser', 'use', '浏览器', '智能体', '自动化', '共驾', '接管', '调试'],
  },
  {
    id: 'conversations-computer-use',
    sectionId: 'computer',
    rowId: 'settings-row-computer-use',
    title: '允许智能体操作此电脑',
    description: '开启后智能体可按需选择或启动桌面软件，每个软件仅首次操作时请求授权，并可随时在已授权软件列表中撤销',
    keywords: ['电脑', '电脑控制', '操作此电脑', '应用窗口', '已授权软件', '软件授权', '窗口画面'],
    requiresCapability: 'computerControl',
  },
  {
    id: 'computer-use-images',
    sectionId: 'computer',
    rowId: 'settings-row-computer-use-images',
    title: '允许观察时附带窗口画面',
    description: '开启后智能体读取已授权应用窗口时可获取该单窗画面以辅助理解界面',
    keywords: ['窗口画面', '屏幕录制', '截图', '电脑操作', '观察画面'],
    requiresCapability: 'computerControl',
  },
  {
    id: 'computer-use-apps',
    sectionId: 'computer',
    rowId: 'settings-row-computer-use-apps',
    title: '已授权软件',
    description: '查看并撤销已允许智能体直接读取与操作的桌面软件',
    keywords: ['已授权软件', '软件授权', '撤销授权', '白名单', '电脑操作'],
    requiresCapability: 'computerControl',
  },
  {
    id: 'conversations-browser-use-domains',
    sectionId: 'browser',
    requiresCapability: 'nativeBrowser',
    rowId: 'settings-row-browser-use-domains',
    title: '受信任的主机',
    description: '配置智能体在内置浏览器中无需弹窗确认即可直接访问的本地服务或受信域名',
    keywords: ['域名', '白名单', 'localhost', '主机', '信任', '浏览器', 'browser', 'domain'],
  },
  {
    id: 'browser-debug',
    sectionId: 'browser',
    requiresCapability: 'nativeBrowser',
    rowId: 'settings-row-browser-debug',
    title: '高级调试',
    description: '每次检查页面布局和样式前，都需要你确认。',
    keywords: ['浏览器', '调试', '布局', '样式', 'browser', 'cdp'],
  },

  // 设备与连接
  {
    id: 'devices-nodes',
    sectionId: 'devices',
    rowId: 'settings-row-device-nodes',
    title: '已连接电脑与远端设备',
    description: '查看接入的电脑数量、切换活跃设备或管理已保存远端设备',
    keywords: ['设备', '电脑', '节点', '连接', '切换设备', '重连', 'device', 'node', 'connection'],
  },
  {
    id: 'devices-add-ssh',
    sectionId: 'devices',
    rowId: 'settings-row-add-device',
    title: '添加 SSH 隧道远端设备',
    description: '通过 SSH 隧道安全接入远程主机上的幽篁服务',
    keywords: ['ssh', '隧道', '远端设备', '远程主机', 'tunnel', 'remote'],
    requiresCapability: 'sshTunnel',
  },
  {
    id: 'devices-add-https',
    sectionId: 'devices',
    rowId: 'settings-row-add-device',
    title: '添加 HTTPS 直连设备',
    description: '通过 HTTPS 地址与访问令牌直连远端幽篁服务',
    keywords: ['https', '直连', '远端设备', 'tls', '添加设备', 'remote', 'proxy', '代理'],
  },
  {
    id: 'devices-verdorhub',
    sectionId: 'devices',
    rowId: 'settings-row-verdorhub',
    title: 'VerdorHub',
    description: '管理已接入的 VerdorHub 账号与在线设备配对',
    keywords: ['verdorhub', 'hub', '中继', '配对', '链接', '密钥', 'relay', 'pairing'],
  },

  // 10. 关于与更新
  {
    id: 'about-version',
    sectionId: 'about',
    rowId: 'settings-row-about-version',
    title: '关于与更新',
    description: '检查桌面端版本更新、切换更新频道并在检测到服务更新时一键升级',
    keywords: ['版本', '关于', '更新', '频道', 'version', 'about', 'update', 'channel'],
  },
  {
    id: 'devices-local-launch-mode',
    sectionId: 'about',
    rowId: 'settings-row-local-launch-mode',
    title: '本机服务运行方式',
    description: '选择随应用启动与退出或后台常驻运行本机服务',
    keywords: [
      '本机服务启动方式',
      '本机启动方式',
      '本机服务',
      '运行方式',
      '启动方式',
      '后台常驻',
      '随应用启动',
      'local',
      'runtime',
      'launch',
      'persistent',
      'ephemeral',
    ],
    requiresCapability: 'localDaemonControl',
  },
  {
    id: 'about-diagnostics-hint',
    sectionId: 'about',
    rowId: 'settings-row-diagnostics-hint',
    title: '系统诊断与连接自检',
    description: '查看当前连接状态、版本信息与健康巡检详情',
    keywords: ['系统诊断', '诊断', '自检', '排障', 'diagnostics', 'debug'],
  },
  {
    id: 'about-export-logs',
    sectionId: 'about',
    rowId: 'settings-row-export-logs',
    title: '导出诊断日志',
    description: '打包脱敏后的应用与服务运行日志，便于排查问题或提交反馈',
    keywords: [
      '导出日志',
      '诊断日志',
      '日志',
      '日志包',
      '报错',
      '反馈',
      '排障',
      'export',
      'log',
      'logs',
      'zip',
      'bundle',
    ],
  },
]);

// ==============================
// 私有分组映射缓存
// ==============================

const SECTION_META_MAP = new Map<SettingsSectionId, SettingsNavSectionMeta>(
  SETTINGS_NAV_SECTIONS.map((section) => [section.id, section]),
);

// ==============================
// 导出能力判定与跨分组检索函数
// ==============================

/**
 * 按分类 ID 读取设置分区元数据。
 */
export function getSettingsSectionMeta(sectionId: SettingsSectionId): SettingsNavSectionMeta | undefined {
  return SECTION_META_MAP.get(sectionId);
}

/**
 * 判断单条设置检索项在当前平台运行时能力矩阵下是否可见可用。
 */
export function isSettingsItemSupported(
  item: SettingsSearchItem,
  capabilities: PlatformCapabilities,
): boolean {
  switch (item.requiresCapability) {
    case 'localDaemonControl':
      return capabilities.canProbeLocalDaemon || capabilities.canSpawnSidecar;
    case 'sshTunnel':
      return capabilities.canUseSshTunnel;
    case 'nativeBrowser':
      return capabilities.canEmbedNativeBrowser;
    case 'computerControl':
      return capabilities.canUseComputerControl;
    case 'nativeNotifications':
      return capabilities.canUseNativeNotifications;
    case 'macosNotch':
      return capabilities.canUseNativeNotifications && isMacPlatform();
    default:
      return true;
  }
}

/**
 * 在当前平台能力裁剪后的设置索引中执行中英文大小写不敏感多词即时检索。
 */
export function searchSettingsItems(
  query: string,
  capabilities: PlatformCapabilities,
): SettingsSearchItem[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const tokens = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const results: SettingsSearchItem[] = [];

  for (const item of SETTINGS_SEARCH_INDEX) {
    if (!isSettingsItemSupported(item, capabilities)) {
      continue;
    }

    const section = SECTION_META_MAP.get(item.sectionId);
    const searchableFields = [
      item.title,
      item.description,
      ...item.keywords,
      section?.title ?? '',
      section?.groupLabel ?? '',
    ]
      .join(' ')
      .toLowerCase();

    const matched = tokens.every((token) => searchableFields.includes(token));
    if (matched) {
      results.push(item);
    }
  }

  return results;
}
