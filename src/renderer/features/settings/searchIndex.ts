/**
 * `[Renderer]` 设置悬浮大卡片 3 组 8 大分类元数据目录与跨分组即时搜索索引。
 *
 * @remarks
 * 对应设计与规范见 `design/0024`、`design/0025`、`design/0030`、`design/0036` 与 `spec/0007`。
 */

import type { PlatformCapabilities } from '@/platform/capabilities';
import type { SettingsSectionId } from '@/stores/ui.store';
import type { SettingsNavSectionMeta, SettingsSearchItem } from './types';

// ==============================
// 导出 3 组 8 大分类元数据目录
// ==============================

/** 设置悬浮大卡片左侧导览的 3 组 8 大一级分类有序清单（基于 `design/0025` 并按 `design/0024` 独立拆出字体设置）。 */
export const SETTINGS_NAV_SECTIONS: readonly SettingsNavSectionMeta[] = Object.freeze([
  {
    id: 'appearance',
    group: 'preferences',
    groupLabel: '偏好与视觉',
    title: '通用与外观',
    subtitle: '界面主题、动效节奏、实况看板形态与对话阅读排版',
    icon: 'palette',
  },
  {
    id: 'fonts',
    group: 'preferences',
    groupLabel: '偏好与视觉',
    title: '字体设置',
    subtitle: '软件界面、对话内容与代码三域字体独立配置及即时预览',
    icon: 'type',
  },
  {
    id: 'projects',
    group: 'workspace',
    groupLabel: '工作区与能力',
    title: '项目库',
    subtitle: '管理已授权给智能体访问的本地项目文件夹',
    icon: 'folder-open',
  },
  {
    id: 'harnesses',
    group: 'workspace',
    groupLabel: '工作区与能力',
    title: '智能体与模型',
    subtitle: 'Bamboo 内置能力、模型服务商与密钥、外部智能体隔离与能力对比',
    icon: 'bot',
  },
  {
    id: 'extensions',
    group: 'workspace',
    groupLabel: '工作区与能力',
    title: '插件、MCP 与指令',
    subtitle: '插件权限信任、MCP 工具集、托管技能与全局指令来源',
    icon: 'puzzle',
  },
  {
    id: 'devices',
    group: 'system',
    groupLabel: '系统与连接',
    title: '设备与连接',
    subtitle: '本机服务运行方式、执行设备切换与 VerdorHub',
    icon: 'laptop',
  },
  {
    id: 'shortcuts',
    group: 'system',
    groupLabel: '系统与连接',
    title: '快捷键',
    subtitle: '点击任意键帽录制自定义组合键，自动检测冲突并支持一键还原',
    icon: 'keyboard',
  },
  {
    id: 'about',
    group: 'system',
    groupLabel: '系统与连接',
    title: '关于与更新',
    subtitle: '应用版本、更新频道、双栖服务升级与系统诊断',
    icon: 'info',
  },
]);

// ==============================
// 导出跨 8 域声明式检索索引
// ==============================

/** 覆盖全 8 大设置域的声明式搜索条目索引，按运行时能力动态裁剪后供即时检索。 */
export const SETTINGS_SEARCH_INDEX: readonly SettingsSearchItem[] = Object.freeze([
  // 1. 通用与外观
  {
    id: 'appearance-theme',
    sectionId: 'appearance',
    rowId: 'settings-row-theme',
    title: '界面主题',
    description: '日和浅色 / 墨竹暗色 / 跟随系统',
    keywords: ['主题', '暗色', '浅色', '墨竹', '日和', '外观', 'dark', 'light', 'system', 'theme'],
  },
  {
    id: 'appearance-motion',
    sectionId: 'appearance',
    rowId: 'settings-row-motion',
    title: '动效档位',
    description: '标准 / 精简 / 关闭 / 跟随系统',
    keywords: ['动效', '动画', '过渡', '减弱', '关闭', 'motion', 'reduced', 'animation'],
  },
  {
    id: 'appearance-board-placement',
    sectionId: 'appearance',
    rowId: 'settings-row-board-placement',
    title: '实况看板形态',
    description: '内部看板 / 悬浮看板',
    keywords: [
      '看板',
      '实况看板',
      '内部看板',
      '悬浮看板',
      '停靠右侧',
      '外部悬浮',
      'board',
      'kanban',
      'floating',
      'embedded',
    ],
  },
  {
    id: 'appearance-web-preview',
    sectionId: 'appearance',
    rowId: 'settings-row-web-preview',
    title: '公网链接自动预览',
    description: '悬停或展示对话中的公网链接时自动获取网页摘要卡片',
    keywords: ['链接', '预览', '公网', '摘要', '网页', 'link', 'preview', 'opengraph', 'url'],
  },
  {
    id: 'appearance-browser-internal-cookies',
    sectionId: 'appearance',
    rowId: 'settings-row-browser-internal-cookies',
    title: '允许使用内置浏览器 Cookie',
    description: '链接摘要预览访问同域受保护页面时复用内置浏览器登录态（默认关闭）',
    keywords: ['cookie', 'cookies', '登录态', '浏览器', '预览', '凭据', 'browser', 'auth'],
  },
  {
    id: 'appearance-browser-runtime',
    sectionId: 'appearance',
    rowId: 'settings-row-browser-runtime',
    title: '内置浏览器内核',
    description: '自动匹配本机兼容浏览器、一键下载内置轻量内核或手动指定路径',
    keywords: ['浏览器', '内核', 'chrome', 'edge', 'chromium', '路径', '下载', 'browser', 'runtime'],
  },
  {
    id: 'appearance-chat-stage-style',
    sectionId: 'appearance',
    rowId: 'settings-row-chat-stage-style',
    title: '对话主区样式',
    description: '静谧裱框 / 书斋宣纸 / 精密手账',
    keywords: [
      '对话主区',
      '对话样式',
      '静谧裱框',
      '书斋宣纸',
      '精密手账',
      '脉搏条',
      '心跳卡',
      '遥测仪',
      'chat',
      'style',
      'stage',
    ],
  },
  {
    id: 'appearance-markdown-preset',
    sectionId: 'appearance',
    rowId: 'settings-row-markdown-preset',
    title: '排版风格',
    description: '清朗现代 / 纸墨书卷 / 紧凑工程',
    keywords: [
      '排版',
      '风格',
      'markdown',
      '纸墨书卷',
      '清朗现代',
      '紧凑工程',
      'typography',
      'preset',
    ],
  },
  {
    id: 'appearance-markdown-scale',
    sectionId: 'appearance',
    rowId: 'settings-row-markdown-scale',
    title: '阅读字号',
    description: '紧凑 / 标准 / 舒展',
    keywords: ['阅读', '字号', '正文字号', '大小', '舒展', '紧凑', 'reading', 'scale', 'size'],
  },
  {
    id: 'appearance-markdown-streaming',
    sectionId: 'appearance',
    rowId: 'settings-row-markdown-streaming',
    title: '流式呈现',
    description: '柔和流式 / 即时直出',
    keywords: ['流式', '呈现', '输出', '直出', 'streaming', 'smooth', 'instant'],
  },

  // 2. 字体设置
  {
    id: 'fonts-ui',
    sectionId: 'fonts',
    rowId: 'settings-row-font-ui',
    title: '软件界面字体',
    description: '配置导航栏、标题栏与界面控件的显示字体',
    keywords: ['界面字体', '软件字体', '字体', 'font', 'ui', 'inter', 'pingfang', 'misans', 'noto'],
  },
  {
    id: 'fonts-prose',
    sectionId: 'fonts',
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
    sectionId: 'fonts',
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
    sectionId: 'fonts',
    rowId: 'settings-row-code-scale',
    title: '代码字号',
    description: '紧凑 (11px) / 标准 (12px) / 舒展 (13px)，联动代码块、终端与文件列表',
    keywords: ['代码字号', '字号', '11px', '12px', '13px', '终端', '文件树', 'code', 'scale'],
  },
  {
    id: 'fonts-code-ligatures',
    sectionId: 'fonts',
    rowId: 'settings-row-code-ligatures',
    title: '代码连字',
    description: '将 =>、!==、>= 等编程运算符渲染为连字符号',
    keywords: ['连字', '代码连字', '运算符', 'ligature', 'ligatures', 'calt', 'liga'],
  },
  {
    id: 'fonts-reset',
    sectionId: 'fonts',
    rowId: 'settings-row-font-reset',
    title: '恢复全部默认字体',
    description: '将界面、对话与代码三域字体及代码排版细节还原为默认配置',
    keywords: ['恢复默认', '重置字体', '还原', 'reset', 'default', 'fonts'],
  },

  // 3. 项目库
  {
    id: 'projects-library',
    sectionId: 'projects',
    rowId: 'settings-row-projects-library',
    title: '项目库管理',
    description: '查看、编辑别名或移出已授权给智能体访问的项目文件夹',
    keywords: ['项目库', '项目', '文件夹', '目录', '授权', '工作区', 'project', 'projects', 'repo'],
  },
  {
    id: 'projects-add',
    sectionId: 'projects',
    rowId: 'settings-row-projects-add',
    title: '添加项目文件夹',
    description: '授权新的本地项目目录供对话挂载使用',
    keywords: ['添加项目', '新增项目', '授权目录', '选择文件夹', 'add project', 'register'],
  },

  // 4. 智能体与模型
  {
    id: 'harnesses-bamboo-control',
    sectionId: 'harnesses',
    rowId: 'settings-row-bamboo-control',
    title: 'Bamboo 内置能力与对话',
    description: '独立启停 Bamboo 对话智能体与平台内置高阶能力，配置默认模型与思考深度',
    keywords: [
      'Bamboo',
      '内置高阶能力',
      '默认模型',
      '思考深度',
      '自动标题',
      '智能标签',
      '对话摘要',
      '提交信息建议',
      'bamboo',
      'default model',
      'capabilities',
    ],
  },
  {
    id: 'harnesses-model-providers',
    sectionId: 'harnesses',
    rowId: 'settings-row-model-providers',
    title: '模型服务商与 API 密钥',
    description: '添加或管理 OpenAI、Anthropic、Gemini、Ollama 及自定义兼容接口与密钥',
    keywords: [
      'API 密钥',
      '密钥',
      '服务商',
      '模型',
      '添加接口',
      '默认模型',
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
  {
    id: 'harnesses-rollback-retention',
    sectionId: 'harnesses',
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
    id: 'harnesses-isolation',
    sectionId: 'harnesses',
    rowId: 'settings-row-harnesses-isolation',
    title: '外部智能体隔离模式',
    description: '选择 Verdor 托管接管（默认）或透传引擎原有配置',
    keywords: [
      '智能体',
      '隔离',
      '托管接管',
      '透传',
      'harness',
      'isolation',
      'managed',
      'passthrough',
    ],
  },
  {
    id: 'harnesses-matrix',
    sectionId: 'harnesses',
    rowId: 'settings-row-harnesses-matrix',
    title: '智能体能力对比',
    description: '对比 Bamboo、Antigravity、Claude Code、Codex 与 Pi 的支持能力并重新探测',
    keywords: [
      '能力对比',
      '能力矩阵',
      '重新探测',
      '独立工作目录',
      '检查点',
      'bamboo',
      'antigravity',
      'claude',
      'codex',
      'pi',
      'harness',
    ],
  },

  // 5. 插件、MCP 与指令
  {
    id: 'extensions-plugins',
    sectionId: 'extensions',
    rowId: 'settings-row-plugins',
    title: '插件与权限信任',
    description: '管理已安装插件的启停状态、导入 Claude / Codex 插件与工作区信任审批',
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
  },
  {
    id: 'extensions-mcp',
    sectionId: 'extensions',
    rowId: 'settings-row-mcp',
    title: 'MCP 服务',
    description: '查看已接入 MCP 工具服务的连接状态、工具数量与断连重试',
    keywords: ['mcp', '工具', '服务', '重试连接', 'server', 'tools', 'bridge'],
  },
  {
    id: 'extensions-skills',
    sectionId: 'extensions',
    rowId: 'settings-row-skills',
    title: '托管技能总览',
    description: '查看当前设备已发现与托管注入的全局技能清单',
    keywords: ['技能', '托管技能', 'skill', 'skills'],
  },
  {
    id: 'extensions-global-instructions',
    sectionId: 'extensions',
    rowId: 'settings-row-global-instructions',
    title: '全局指令',
    description: '查看全局 AGENTS.md 规则来源路径、系统编辑器打开与重新加载',
    keywords: ['全局指令', '指令', '规则', 'agents.md', 'instruction', 'instructions'],
  },

  // 6. 设备与连接
  {
    id: 'devices-local-launch-mode',
    sectionId: 'devices',
    rowId: 'settings-row-local-launch-mode',
    title: '本机服务启动方式',
    description: '选择随应用启动与退出或后台常驻运行本机服务',
    keywords: [
      '本机启动方式',
      '本机服务',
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
    id: 'devices-nodes',
    sectionId: 'devices',
    rowId: 'settings-row-device-nodes',
    title: '本机与远端设备',
    description: '切换当前活跃设备、重连离线节点或管理已保存连接档案',
    keywords: ['设备', '节点', '连接', '切换设备', '重连', 'device', 'node', 'connection'],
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

  // 7. 快捷键
  {
    id: 'about-shortcuts',
    sectionId: 'shortcuts',
    rowId: 'settings-row-shortcuts',
    title: '自定义快捷键',
    description: '查看并自定义命令面板、打开设置、新建对话与面板切换快捷键',
    keywords: ['快捷键', '键盘', '自定义', '修改', 'shortcut', 'shortcuts', 'hotkey', 'command', 'ctrl', 'esc'],
  },

  // 8. 关于与更新
  {
    id: 'about-version',
    sectionId: 'about',
    rowId: 'settings-row-about-version',
    title: '关于与双栖更新',
    description: '查看桌面端与已连设备服务版本号、切换更新频道并一键升级',
    keywords: ['版本', '关于', '更新', '频道', 'version', 'about', 'update', 'channel'],
  },
  {
    id: 'about-diagnostics-hint',
    sectionId: 'about',
    rowId: 'settings-row-diagnostics-hint',
    title: '系统诊断指引',
    description: '通过全局命令面板按需呼出进程状态查看与排障日志导出',
    keywords: ['系统诊断', '诊断', '日志', '排障', 'diagnostics', 'logs', 'debug'],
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
 * 判断单条设置检索项在当前平台运行时能力矩阵下是否可见可用。
 *
 * @param item - 待判定的设置搜索条目
 * @param capabilities - 当前运行时平台能力矩阵
 * @returns 支持展示并允许搜索命中时返回 `true`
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
    default:
      return true;
  }
}

/**
 * 在当前平台能力裁剪后的 7 大域设置索引中执行中英文大小写不敏感多词即时检索。
 *
 * @remarks
 * - 空字符串或纯空白输入直接返回空数组 `[]`；
 * - 多个空白分隔词按逻辑与（AND）匹配，每个分词均须命中标题、说明、关键词或所属分组名之一；
 * - 严格按 {@link isSettingsItemSupported} 剔除当前宿主不支持的设置项，杜绝搜出不可用条目。
 *
 * @param query - 用户输入的搜索关键词
 * @param capabilities - 当前运行时平台能力矩阵
 * @returns 按索引定义顺序排列的匹配设置项列表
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
