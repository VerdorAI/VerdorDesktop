/**
 * `[Renderer]` 具名 Provider 目录构建、配置项归一化、权限色调判定与按节点缓存模型配置模块。
 *
 * @remarks
 * 承接 `design/0019`（过滤裸 `ACP` 条目与三段式配置项）、`design/0030`（Bamboo 直连配置）、
 * `design/0046`（多 ACP Provider 精选直连目录）、`design/0068`（多账号）与 `design/0069`（上下文长度匹配）。
 */

import type {
  GetConfigSummaryResponse__Output,
  HarnessAuthState__Output,
  HarnessCapabilities__Output,
  HarnessCatalogTier__Output,
  HarnessGroup__Output,
  HarnessInfo__Output,
  HarnessInstallState__Output,
  HarnessKind,
  ModelCatalogCandidate__Output,
  ModelDefinition__Output,
  ModelMetadataQueryInput,
  ProviderAuthStatus,
  ProviderCapabilityFlags,
  ProviderDisplayMeta,
  ResolvedModelMetadata__Output,
  SessionConfigChoice__Output as ProtoSessionConfigChoice__Output,
  SessionConfigOption__Output as ProtoSessionConfigOption__Output,
} from '@shared/types/index';
import { buildScopedModelCacheKey } from './useModelMetadataCatalog';
import { tComposer } from './composerI18n';

// ==============================
// 导出具名 Provider 与配置选项契约
// ==============================

/**
 * 动态会话配置项的语义分类（对齐 ACP `ConfigOptions` 与 `design/0019 §3`）。
 */
export type SessionConfigCategory =
  | 'model'
  | 'thought_level'
  | 'speed'
  | 'mode'
  | '_custom';

/**
 * 单选类配置项的候选项定义。
 */
export interface SessionConfigChoice {
  /** 配置项值（提交至后端或模型目录的稳定键）。 */
  readonly value: string;
  /** 面向人类可读的选项名称。 */
  readonly label: string;
  /** 可选次级元信息（如上下文窗口与特长描述）。 */
  readonly meta?: string;
  /** 可选所属模型提供方 ID（Bamboo `models.json` 多提供方区分用）。 */
  readonly providerId?: string;
  /** 可选模型上下文窗口大小（tokens）。 */
  readonly contextWindow?: number;
  /** 单次响应最大输出 Token 数。 */
  readonly maxOutputTokens?: number;
  /** 单次最大输入 Token 限制。 */
  readonly inputLimit?: number;
  /** 是否支持深度推理思考。 */
  readonly reasoning?: boolean;
  /** 支持的推理强度挡位列表（如 `low` / `medium` / `high`）。 */
  readonly reasoningEfforts?: readonly string[];
  /** 是否支持文件或图片附件输入。 */
  readonly attachment?: boolean;
  /** 是否支持工具调用。 */
  readonly toolCall?: boolean;
  /** 是否支持结构化 JSON 输出。 */
  readonly structuredOutput?: boolean;
  /** 支持的输入模态列表（如 `text` / `image` / `pdf`）。 */
  readonly inputModalities?: readonly string[];
  /** 支持的输出模态列表。 */
  readonly outputModalities?: readonly string[];
  /** models.dev 标准规范模型标识。 */
  readonly canonicalId?: string;
  /** 可选上下文规格匹配来源（`design/0069`）。 */
  readonly matchSource?: string;
  /** 可选绑定的标准模型目录引用（如 `deepseek/deepseek-chat`）。 */
  readonly catalogRef?: string;
  /** Harness 实测上报的该模型专属思考深度档位列表（原样保留真实值与展示名）。 */
  readonly effortChoices?: readonly SessionConfigChoice[];
  /** Harness 上报的该模型默认思考深度值。 */
  readonly defaultEffort?: string;
  /** 标识该模型是否已由 Harness 权威探测思考深度；`true` 且 `effortChoices` 为空代表显式不支持思考深度。 */
  readonly effortProbed?: boolean;
}

/**
 * 解析并合并后的当前模型展示与上下文窗口元信息。
 */
export interface ResolvedModelDisplayMeta {
  /** 模型标识符。 */
  readonly modelId: string;
  /** 关联提供方标识。 */
  readonly providerId?: string;
  /** 面向界面的可读名称。 */
  readonly displayName: string;
  /** 上下文窗口上限（Tokens；未知时为 `0`）。 */
  readonly contextWindow: number;
  /** 单次最大输出 Token 上限。 */
  readonly maxOutputTokens?: number;
  /** 单次最大输入 Token 上限。 */
  readonly inputLimit?: number;
  /** 是否支持深度推理思考。 */
  readonly reasoning: boolean;
  /** 支持的推理强度挡位列表。 */
  readonly reasoningEfforts: readonly string[];
  /** 是否支持附件理解。 */
  readonly attachment: boolean;
  /** 是否支持工具调用。 */
  readonly toolCall: boolean;
  /** 是否支持结构化输出。 */
  readonly structuredOutput: boolean;
  /** 输入模态列表。 */
  readonly inputModalities: readonly string[];
  /** 输出模态列表。 */
  readonly outputModalities: readonly string[];
  /** 规范模型标识。 */
  readonly canonicalId?: string;
  /** 实际命中的目录提供方键。 */
  readonly matchedProvider?: string;
  /** 上下文规格匹配来源（如 `explicit` / `native_codex` / `catalog_ref` / `catalog_ref_cached` / `catalog_auto` / `''`）。 */
  readonly matchSource?: string;
  /** 已绑定的标准模型目录引用（如 `deepseek/deepseek-chat`）。 */
  readonly catalogRef?: string;
  /** 未命中或模糊匹配时服务端预计算的推荐标准模型候选列表。 */
  readonly candidates?: readonly ModelCatalogCandidate__Output[];
  /** 映射目标或自动命中标准模型的展示名称（含离线快照展示名）。 */
  readonly cachedDisplayName?: string;
}

/**
 * 归一化后的会话配置项（支持单选轨道/列表与布尔开关）。
 */
export interface SessionConfigOption {
  /** 配置项唯一 ID（如 `'model'`、`'thought_level'`、`'speed'`、`'mode'`）。 */
  readonly id: string;
  /** 面向用户的中文或协议标题。 */
  readonly name: string;
  /** 语义分类，决定在 `ModelConfigPopover` 三段式面板中的落位区块。 */
  readonly category: SessionConfigCategory;
  /** 控件类型：单选或布尔开关。 */
  readonly kind: 'select' | 'boolean';
  /** 单选类当前生效值。 */
  readonly currentValue?: string;
  /** 单选类可选列表。 */
  readonly choices?: readonly SessionConfigChoice[];
  /** 布尔开关当前生效值。 */
  readonly currentBool?: boolean;
  /** 选项来源标注（如 `'models.json'` 或 `'ACP ConfigOptions'`）。 */
  readonly sourceLabel?: string;
}

/**
 * 局部会话配置增量补丁载荷（严格遵循 `incidents/0008`：单次仅提交变更的单项）。
 */
export interface PartialSessionConfigPatch {
  /** 目标 Provider ID。 */
  readonly providerId: string;
  /** 目标配置项 ID。 */
  readonly optionId: string;
  /** 配置项语义分类。 */
  readonly category: SessionConfigCategory;
  /** 变更类型与新值。 */
  readonly value: string | boolean;
  /** 当 `category === 'model'` 且来自 Bamboo 核心目录时附带的 `modelProvider`。 */
  readonly modelProvider?: string;
}

/**
 * 界面层具名 Provider 完整目录条目（彻底过滤裸 `ACP` 协议占位）。
 */
export interface NamedProviderEntry extends ProviderDisplayMeta {
  /** 映射回底层 `verdor.core.v1.HarnessKind` 枚举（用于创建会话 RPC）。 */
  readonly harnessKind: HarnessKind;
  /** 是否使用 VerdorDaemon 内置模型目录。 */
  readonly usesCoreModelCatalog: boolean;
  /** 认证方式标注：默认走 ACP 统一流式登录；`'external-env'` 表示通过环境变量或本机命令独立鉴权，不展示伪造的登录按钮。 */
  readonly authMode?: 'acp' | 'external-env';
  /** 建会前预探或建会后同步得到的动态配置项。 */
  readonly configOptions: readonly SessionConfigOption[];
  /** 生态分组（原生 / 国际 / 国内 / 开源 / 自定义）。 */
  readonly group?: HarnessGroup__Output;
  /** 目录层级（featured 置顶 / curated 折叠）。 */
  readonly tier?: HarnessCatalogTier__Output;
  /** 本地安装状态。 */
  readonly installState?: HarnessInstallState__Output;
  /** 观测到的认证状态。 */
  readonly authState?: HarnessAuthState__Output;
  /** 是否为用户自定义外部编码助手。 */
  readonly isCustom?: boolean;
}

/**
 * 按三段就绪度分组后的具名 Provider 目录结果。
 */
export interface PartitionedProviders {
  /** 第一段：本地就绪、可直接对话的可用 Provider（默认展开）。 */
  readonly ready: readonly NamedProviderEntry[];
  /** 第二段：状态为 `AUTH_REQUIRED` 的待授权 Provider（允许直接选中，绝不置灰禁用）。 */
  readonly authRequired: readonly NamedProviderEntry[];
  /** 第三段：本地未检测到运行时或被停用的未就绪 Provider（默认折叠收拢）。 */
  readonly unavailable: readonly NamedProviderEntry[];
}

/**
 * 复合模型触发胶囊的摘要信息。
 */
export interface ModelTriggerSummary {
  /** 主模型可读名称（无配置时回退 `'默认配置'`）。 */
  readonly model: string;
  /** 次级微标文本（优先展示当前推理 Effort，其次展示权限模式）。 */
  readonly meta: string;
  /** 是否处于极速响应档位（用于显示闪电微标）。 */
  readonly fast: boolean;
  /** 是否具备已水合/缓存的配置项。 */
  readonly hydrated: boolean;
}

// ==============================
// 裸 ACP 过滤与具名 Provider 规范化
// ==============================

interface KnownProviderPreset {
  readonly providerId: string;
  readonly aliases?: readonly string[];
  readonly iconKey?: string;
  readonly displayName: string;
  readonly transportLabel: string;
  readonly harnessKind: HarnessKind;
  readonly usesCoreModelCatalog: boolean;
  readonly authMode?: 'acp' | 'external-env';
  readonly summaryKey: string;
  readonly defaults: Partial<ProviderCapabilityFlags>;
}

const KNOWN_PROVIDER_PRESETS: readonly KnownProviderPreset[] = [
  {
    providerId: 'bamboo',
    displayName: 'Bamboo',
    transportLabel: 'native',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    usesCoreModelCatalog: true,
    summaryKey: 'catalog.presetSummary.bamboo',
    defaults: {
      supportsModelCatalog: true,
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsElicitation: true,
      supportsMultimodalImage: true,
      supportsSlashCommands: true,
      supportsSteer: true,
      supportsFollowUp: true,
      supportsCheckpointUndo: true,
      supportsSessionResume: true,
      supportsStreaming: true,
      supportsToolApproval: true,
    },
  },
  {
    providerId: 'antigravity',
    displayName: 'Antigravity',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.antigravity',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsElicitation: true,
      supportsMultimodalImage: true,
      supportsSlashCommands: true,
      supportsSteer: false,
      supportsFollowUp: false,
      supportsCheckpointUndo: false,
      supportsStreaming: true,
      supportsToolApproval: true,
    },
  },
  {
    providerId: 'pi',
    displayName: 'Pi',
    transportLabel: 'pi-rpc',
    harnessKind: 'HARNESS_KIND_PI',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.pi',
    defaults: {
      supportsDynamicConfig: true,
      supportsMultimodalImage: true,
      supportsSlashCommands: true,
      supportsSteer: true,
      supportsFollowUp: true,
      supportsStreaming: true,
      supportsToolApproval: true,
      supportsSessionResume: true,
      supportsSkillIsolation: true,
      supportsMcpOverride: true,
    },
  },
  {
    providerId: 'claude-code',
    displayName: 'Claude Code',
    transportLabel: 'stream-json',
    harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.claude-code',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsElicitation: true,
      supportsMultimodalImage: true,
      supportsSlashCommands: true,
      supportsStreaming: true,
      supportsToolApproval: true,
      supportsSessionResume: true,
      supportsSessionFork: true,
      supportsSkillIsolation: true,
      supportsMcpOverride: true,
      supportsConversationRollback: true,
    },
  },
  {
    providerId: 'codex',
    displayName: 'Codex',
    transportLabel: 'app-server',
    harnessKind: 'HARNESS_KIND_CODEX',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.codex',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsElicitation: true,
      supportsMultimodalImage: true,
      supportsSlashCommands: true,
      supportsSteer: true,
      supportsStreaming: true,
      supportsToolApproval: true,
      supportsSessionResume: true,
      supportsSessionFork: true,
      supportsSkillIsolation: true,
      supportsMcpOverride: true,
      supportsConversationRollback: true,
    },
  },
  {
    providerId: 'gemini',
    aliases: ['gemini-cli', 'gemini_cli'],
    iconKey: 'gemini',
    displayName: 'Gemini CLI',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.gemini',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsElicitation: true,
      supportsMultimodalImage: true,
      supportsSlashCommands: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'cursor',
    aliases: ['cursor-agent', 'cursor-cli'],
    iconKey: 'cursor',
    displayName: 'Cursor',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.cursor',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsMultimodalImage: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'copilot',
    aliases: ['github-copilot', 'github-copilot-cli', 'github_copilot'],
    iconKey: 'githubcopilot',
    displayName: 'GitHub Copilot',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.copilot',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'kiro',
    aliases: ['kiro-cli'],
    iconKey: 'kiro',
    displayName: 'Kiro CLI',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.kiro',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsElicitation: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'junie',
    aliases: ['jetbrains-junie'],
    iconKey: 'jetbrains',
    displayName: 'JetBrains Junie',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.junie',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'devin',
    aliases: ['devin-cli'],
    iconKey: 'devin',
    displayName: 'Devin CLI',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.devin',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'grok',
    aliases: ['grok-build'],
    iconKey: 'grok',
    displayName: 'Grok Build',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.grok',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'mistral-vibe',
    aliases: ['vibe-acp'],
    iconKey: 'mistral',
    displayName: 'Mistral Vibe',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.mistral-vibe',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'factory-droid',
    aliases: ['droid'],
    iconKey: 'factory',
    displayName: 'Factory Droid',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.factory-droid',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'auggie',
    aliases: ['augment'],
    iconKey: 'augment',
    displayName: 'Auggie CLI',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.auggie',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'gitlab-duo',
    aliases: ['duo'],
    iconKey: 'gitlab',
    displayName: 'GitLab Duo',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.gitlab-duo',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'kimi-code',
    aliases: ['kimi-cli'],
    iconKey: 'kimi',
    displayName: 'Kimi Code',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.kimi-code',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'qwen-code',
    aliases: ['qwen-cli'],
    iconKey: 'qwen',
    displayName: 'Qwen Code',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.qwen-code',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsSlashCommands: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'codebuddy-code',
    aliases: ['codebuddy'],
    iconKey: 'tencentcloud',
    displayName: 'Codebuddy Code',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.codebuddy-code',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'minimax-code',
    aliases: ['code-acp'],
    iconKey: 'minimax',
    displayName: 'MiniMax Code',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.minimax-code',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'qoder',
    aliases: ['qodercli', 'qoder-cli'],
    iconKey: 'qoder',
    displayName: 'Qoder CLI',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.qoder',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'dimcode',
    iconKey: 'dimcode',
    displayName: 'DimCode',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.dimcode',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'deepseek-harness',
    aliases: ['dsh', 'deepseek-dsh'],
    iconKey: 'deepseek',
    displayName: 'DeepSeek Harness',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    authMode: 'external-env',
    summaryKey: 'catalog.presetSummary.deepseek-harness',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: false,
      supportsStreaming: false,
    },
  },
  {
    providerId: 'opencode',
    aliases: ['open-code'],
    iconKey: 'opencode',
    displayName: 'OpenCode',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.opencode',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsMultimodalImage: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'cline',
    iconKey: 'cline',
    displayName: 'Cline',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.cline',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsToolApproval: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'kilo',
    aliases: ['kilocode', 'kilo-code'],
    iconKey: 'kilocode',
    displayName: 'Kilo Code',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.kilo',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'goose',
    aliases: ['block-goose'],
    iconKey: 'goose',
    displayName: 'Block Goose',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.goose',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'deepagents',
    aliases: ['langchain-deepagents', 'deepagents-acp'],
    iconKey: 'langchain',
    displayName: 'LangChain DeepAgents',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.deepagents',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'fast-agent',
    aliases: ['fastagent', 'fast-agent-acp'],
    iconKey: 'fastagent',
    displayName: 'fast-agent',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summaryKey: 'catalog.presetSummary.fast-agent',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
];

const BARE_ACP_NAMES = new Set([
  'acp',
  'acp (generic)',
  'acp (agent client protocol)',
  'agent client protocol',
  'generic acp',
  'bare acp',
  'acp protocol',
  'harness_kind_acp',
]);

const BARE_ACP_IDS = new Set([
  'acp',
  'generic-acp',
  'acp-generic',
  'bare-acp',
]);

const AUTH_REQUIRED_PATTERN =
  /\bauth[_\s-]?required\b|未授权|需授权|需要授权|登录过期|需要登录|token\s*expired|unauthorized|not\s*authenticated|login\s*required/i;

/**
 * 判定一条 Harness / Provider 记录是否为应当在界面彻底过滤隐藏的「裸 ACP」协议占位条目。
 *
 * @remarks
 * 严格落实 `design/0019 §2.1` 与 Wave 3 M02：界面只呈现具名 Provider（如 `Antigravity`、`Gemini CLI`、
 * `OpenCode`、`Cursor` 或用户自建具名 Provider），对保留 ID（`acp` / `generic-acp` / `acp-generic`）
 * 及 Daemon 探针返回的 `ACP (Agent Client Protocol)` 一律判定为裸 ACP 并彻底过滤。
 */
export function isBareAcpHarness(
  entry: Pick<HarnessInfo__Output, 'id' | 'kind' | 'displayName'> | Pick<ProviderDisplayMeta, 'providerId' | 'displayName'>,
): boolean {
  const rawId = ('providerId' in entry ? entry.providerId : entry.id || '').trim().toLowerCase();
  const rawName = (entry.displayName || '').trim().toLowerCase();
  const kind = 'kind' in entry ? String(entry.kind ?? '').toUpperCase() : '';

  if (BARE_ACP_IDS.has(rawId) || BARE_ACP_NAMES.has(rawName)) {
    return true;
  }

  if (
    (kind === 'HARNESS_KIND_ACP' || kind === '2') &&
    !rawId &&
    !rawName
  ) {
    return true;
  }

  return false;
}

/**
 * 从原始 Provider 列表中过滤掉所有裸 `ACP` 条目，仅保留具名 Provider。
 */
export function filterVisibleProviders<
  T extends
    | Pick<HarnessInfo__Output, 'id' | 'kind' | 'displayName'>
    | Pick<ProviderDisplayMeta, 'providerId' | 'displayName'>,
>(providers: readonly T[]): T[] {
  return providers.filter((item) => !isBareAcpHarness(item));
}

/**
 * 将具名 Provider 列表划分为三段有序分组：可用 / 待授权（可直接选中） / 未就绪（默认折叠）。
 */
export function partitionProvidersByReadiness<
  T extends Pick<ProviderDisplayMeta, 'providerId' | 'displayName' | 'authStatus' | 'available'>,
>(providers: readonly T[]): {
  readonly ready: T[];
  readonly authRequired: T[];
  readonly unavailable: T[];
} {
  const visible = filterVisibleProviders(providers);
  const ready: T[] = [];
  const authRequired: T[] = [];
  const unavailable: T[] = [];

  for (const provider of visible) {
    if (provider.authStatus === 'auth_required') {
      authRequired.push(provider);
    } else if (provider.available && provider.authStatus === 'ready') {
      ready.push(provider);
    } else {
      unavailable.push(provider);
    }
  }

  return { ready, authRequired, unavailable };
}

/**
 * 基于守护进程探测到的 `HarnessInfo__Output[]` 构建界面层具名 Provider 目录（自动过滤裸 `ACP`）。
 */
export function buildProviderCatalog(
  harnesses: readonly HarnessInfo__Output[],
  options: {
    readonly configSummary?: GetConfigSummaryResponse__Output | null;
    readonly hydratedOptionsByProvider?: Readonly<Record<string, readonly SessionConfigOption[]>>;
    readonly warmedCapabilitiesByProvider?: Readonly<
      Record<string, HarnessCapabilities__Output | null | undefined>
    >;
    readonly sessionCapabilities?: HarnessCapabilities__Output | null;
    readonly activeHarnessKind?: HarnessKind;
    readonly activeProviderId?: string;
  } = {},
): NamedProviderEntry[] {
  const visibleHarnesses = filterVisibleProviders(harnesses);

  if (visibleHarnesses.length === 0) {
    const bambooPreset = KNOWN_PROVIDER_PRESETS[0]!;
    const hydratedBamboo = options.hydratedOptionsByProvider?.[bambooPreset.providerId];
    const bambooFromSummary = buildBambooConfigOptionsFromSummary(options.configSummary);
    return [
      {
        providerId: bambooPreset.providerId,
        harnessKind: bambooPreset.harnessKind,
        displayName: bambooPreset.displayName,
        transportLabel: bambooPreset.transportLabel,
        authStatus: 'ready',
        available: true,
        version: tComposer('catalog.builtinCoreVersion'),
        usesCoreModelCatalog: true,
        summary: tComposer(bambooPreset.summaryKey),
        iconKey: bambooPreset.providerId,
        capabilities: normalizeCapabilities(null, bambooPreset.defaults, true, bambooPreset.harnessKind),
        configOptions:
          options.configSummary != null
            ? mergeWarmedConfigOptions(bambooFromSummary, hydratedBamboo)
            : hydratedBamboo && hydratedBamboo.length > 0
              ? hydratedBamboo
              : [],
      },
    ];
  }

  const result: NamedProviderEntry[] = [];
  const seenIds = new Set<string>();

  for (const raw of visibleHarnesses) {
    const preset = matchKnownProviderPreset(raw);
    const providerId = normalizeProviderId(raw, preset);
    if (seenIds.has(providerId)) continue;
    seenIds.add(providerId);

    const authStatus = resolveProviderAuthStatus(raw);
    const available = authStatus === 'auth_required' ? true : Boolean(raw.available);
    const usesCoreModelCatalog =
      Boolean(raw.capabilities?.usesCoreModelCatalog) ||
      preset?.usesCoreModelCatalog ||
      raw.kind === 'HARNESS_KIND_BAMBOO';
    const resolvedHarnessKind = normalizeHarnessKind(raw.kind, preset?.harnessKind);

    const isActiveMatch = options.activeProviderId
      ? options.activeProviderId.toLowerCase() === providerId.toLowerCase()
      : options.activeHarnessKind === raw.kind;
    const warmedCaps =
      options.warmedCapabilitiesByProvider?.[providerId] ??
      options.warmedCapabilitiesByProvider?.[providerId.toLowerCase()] ??
      null;
    const effectiveCaps = mergeObservedHarnessCapabilities(
      isActiveMatch ? options.sessionCapabilities : null,
      warmedCaps,
      raw.capabilities,
    );

    const capabilities = normalizeCapabilities(
      effectiveCaps,
      preset?.defaults,
      usesCoreModelCatalog,
      resolvedHarnessKind,
    );

    const transportLabel =
      (raw.protocol || '').trim() || preset?.transportLabel || inferTransportLabel(raw.kind);
    const displayName =
      cleanDisplayName(raw.displayName, preset?.displayName) || preset?.displayName || raw.id;
    const summary = preset
      ? tComposer(preset.summaryKey)
      : tComposer('catalog.fallbackSummary', { name: displayName });

    const hydrated = options.hydratedOptionsByProvider?.[providerId];
    const bambooFromSummary = usesCoreModelCatalog
      ? buildBambooConfigOptionsFromSummary(options.configSummary)
      : [];
    // Bamboo（核心模型目录）始终以最新 configSummary 作为候选模型列表唯一权威源，
    // 本地缓存仅用于保留用户的选中偏好值，绝不遮蔽设置中新增或删除的模型。
    const configOptions = usesCoreModelCatalog
      ? options.configSummary != null
        ? mergeWarmedConfigOptions(bambooFromSummary, hydrated)
        : hydrated && hydrated.length > 0
          ? hydrated
          : []
      : hydrated && hydrated.length > 0
        ? hydrated
        : [];

    result.push({
      providerId,
      harnessKind: normalizeHarnessKind(raw.kind, preset?.harnessKind),
      displayName,
      transportLabel,
      authStatus,
      available,
      version: raw.version || (providerId === 'bamboo' ? tComposer('catalog.builtinCoreVersion') : undefined),
      unavailableReason: raw.unavailableReason || undefined,
      summary,
      iconKey: (raw.iconKey || '').trim() || preset?.iconKey || providerId,
      usesCoreModelCatalog,
      ...(preset?.authMode ? { authMode: preset.authMode } : {}),
      capabilities,
      configOptions,
      group: raw.group,
      tier: raw.tier,
      installState: raw.installState,
      authState: raw.authState,
      isCustom: Boolean(raw.isCustom),
    });
  }

  return result;
}

/**
 * 将 `ConfigService.GetConfigSummary` 的脱敏模型目录转化为 Bamboo 三段式配置选项列表。
 */
export function buildBambooConfigOptionsFromSummary(
  summary?: GetConfigSummaryResponse__Output | null,
  overrides: {
    readonly modelKey?: string;
    readonly thoughtLevel?: string;
    readonly speed?: string;
    readonly mode?: string;
    readonly autoRead?: boolean;
  } = {},
): SessionConfigOption[] {
  const choices: SessionConfigChoice[] = [];
  if (summary?.providers && summary.providers.length > 0) {
    for (const provider of summary.providers) {
      // 仅向 Bamboo 对话模型目录暴露已具备有效凭据或声明本机免鉴权的服务商模型
      if (!provider.authConfigured && !provider.authOptional) {
        continue;
      }
      const providerDisplay = (provider.displayName || '').trim() || provider.providerId;
      for (const model of provider.models ?? []) {
        const cleanModelId = (model.id || '').trim();
        if (!cleanModelId) continue;
        const value = `${provider.providerId}::${cleanModelId}`;
        choices.push(
          buildChoiceFromModelDef({
            value,
            label: (model.name || '').trim() || cleanModelId,
            providerId: provider.providerId,
            providerDisplayName: providerDisplay,
            model,
          }),
        );
      }
    }
  }

  if (choices.length === 0) {
    return [];
  }

  const defaultComposite =
    summary?.defaultProvider && summary?.defaultModel
      ? `${summary.defaultProvider}::${summary.defaultModel}`
      : '';
  const matchedCurrent =
    (overrides.modelKey && choices.some((c) => c.value === overrides.modelKey)
      ? overrides.modelKey
      : '') ||
    (defaultComposite && choices.some((c) => c.value === defaultComposite)
      ? defaultComposite
      : '') ||
    choices[0]!.value;

  const currentEffort =
    overrides.thoughtLevel || normalizeThinkingLevel(summary?.defaultThinkingLevel) || 'medium';
  const currentSpeed = overrides.speed || 'balanced';
  const currentMode = overrides.mode || 'accept-edits';

  return [
    {
      id: 'model',
      name: tComposer('catalog.optModel'),
      category: 'model',
      kind: 'select',
      currentValue: matchedCurrent,
      choices,
    },
    {
      id: 'thought_level',
      name: tComposer('catalog.optThoughtLevel'),
      category: 'thought_level',
      kind: 'select',
      currentValue: currentEffort,
      choices: [
        { value: 'off', label: tComposer('catalog.effortOff') },
        { value: 'low', label: tComposer('catalog.effortLow') },
        { value: 'medium', label: tComposer('catalog.effortMedium') },
        { value: 'high', label: tComposer('catalog.effortHigh') },
      ],
    },
    {
      id: 'speed',
      name: tComposer('catalog.optSpeed'),
      category: 'speed',
      kind: 'select',
      currentValue: currentSpeed,
      choices: [
        { value: 'balanced', label: tComposer('catalog.speedBalanced') },
        { value: 'fast', label: tComposer('catalog.speedFast') },
      ],
    },
    {
      id: 'mode',
      name: tComposer('catalog.optMode'),
      category: 'mode',
      kind: 'select',
      currentValue: currentMode,
      choices: [
        { value: 'ask', label: tComposer('catalog.modeAsk') },
        { value: 'plan', label: tComposer('catalog.modePlan') },
        { value: 'accept-edits', label: tComposer('catalog.modeAcceptEdits') },
        { value: 'auto', label: tComposer('catalog.modeAuto') },
      ],
    },
    {
      id: 'auto-read',
      name: tComposer('catalog.optAutoRead'),
      category: '_custom',
      kind: 'boolean',
      currentBool: overrides.autoRead ?? true,
    },
  ];
}

/**
 * 判断权限模式取值是否表示全自动免审批（YOLO / bypass）模式。
 */
export function isYoloPermissionModeValue(value?: string | null): boolean {
  const normalized = (value ?? '').trim().toLowerCase();
  return (
    normalized === 'yolo' ||
    normalized === 'bypass' ||
    normalized === 'bypass-permissions' ||
    normalized === 'bypass_permissions' ||
    normalized === 'bypasspermissions' ||
    normalized === 'dangerously-skip-permissions' ||
    normalized === 'dangerously_skip_permissions' ||
    normalized === 'full'
  );
}

/**
 * 局部应用单条配置项变更，生成新的不可变配置选项数组（严禁跨项覆盖）。
 */
export function applyPartialConfigOptionChange(
  options: readonly SessionConfigOption[],
  optionId: string,
  nextValue: string | boolean,
): SessionConfigOption[] {
  let matched = false;
  const updated = options.map((opt) => {
    if (opt.id !== optionId) return opt;
    matched = true;
    if (opt.kind === 'boolean') {
      return { ...opt, currentBool: Boolean(nextValue) };
    }
    const nextStr = String(nextValue);
    if (
      opt.category === 'mode' &&
      isYoloPermissionModeValue(nextStr) &&
      opt.choices &&
      !opt.choices.some((choice) => choice.value === nextStr)
    ) {
      return {
        ...opt,
        currentValue: nextStr,
        choices: [
          ...opt.choices,
          {
            value: nextStr,
            label: tComposer('permission.labelYolo'),
            meta: tComposer('permission.yoloMeta'),
          },
        ],
      };
    }
    return { ...opt, currentValue: nextStr };
  });
  if (!matched && optionId === 'mode' && typeof nextValue === 'string') {
    return [
      ...updated,
      {
        id: 'mode',
        name: tComposer('permission.optionName'),
        category: 'mode',
        kind: 'select',
        currentValue: nextValue,
        choices: [
          { value: 'default', label: tComposer('permission.labelFallback') },
          {
            value: 'yolo',
            label: tComposer('permission.labelYolo'),
            meta: tComposer('permission.yoloMeta'),
          },
        ],
      },
    ];
  }
  return updated;
}

/**
 * 在对话态将已有会话绑定的 `(modelProvider, modelId)` 回填到配置项列表中（H04 防回归）。
 *
 * @remarks
 * 严禁用节点默认模型静默覆盖已有 Bamboo 会话的模型：
 * - 若会话 `modelId` 命中目录中的某一项（优先精确匹配 `provider::modelId`，其次匹配 `::modelId` 或裸 `modelId`），
 *   将模型选项的 `currentValue` 初始化为该会话已绑定项；
 * - 若会话绑定的历史模型已不在当前 `models.json` 中，补充一条诚实的「当前会话已绑定」选项并设为当前值。
 */
export function bindSessionModelToConfigOptions(
  options: readonly SessionConfigOption[],
  sessionModelProvider?: string | null,
  sessionModelId?: string | null,
): SessionConfigOption[] {
  const cleanModelId = (sessionModelId || '').trim();
  if (!cleanModelId || options.length === 0) {
    return [...options];
  }
  const cleanProvider = (sessionModelProvider || '').trim();
  const compositeTarget = cleanProvider ? `${cleanProvider}::${cleanModelId}` : '';
  const slashCompositeTarget = cleanProvider ? `${cleanProvider}/${cleanModelId}` : '';

  return options.map((opt) => {
    if (opt.category !== 'model' || opt.kind !== 'select') {
      return opt;
    }
    const choices = opt.choices ?? [];
    const exactMatch =
      (compositeTarget
        ? choices.find((c) => c.value === compositeTarget)
        : undefined) ??
      (slashCompositeTarget
        ? choices.find((c) => c.value === slashCompositeTarget)
        : undefined) ??
      choices.find((c) => c.value === cleanModelId) ??
      choices.find((c) => {
        const split = splitCompositeModelValue(c.value);
        if (split.modelId !== cleanModelId) return false;
        return !cleanProvider || !split.modelProvider || split.modelProvider === cleanProvider;
      });

    if (exactMatch) {
      if (opt.currentValue === exactMatch.value) return opt;
      return {
        ...opt,
        currentValue: exactMatch.value,
      };
    }

    const syntheticValue = compositeTarget || cleanModelId;
    const syntheticChoice: SessionConfigChoice = {
      value: syntheticValue,
      label: cleanModelId,
      meta: cleanProvider
        ? tComposer('catalog.sessionBoundWithProvider', { provider: cleanProvider })
        : tComposer('catalog.sessionBound'),
      ...(cleanProvider ? { providerId: cleanProvider } : {}),
    };
    return {
      ...opt,
      currentValue: syntheticValue,
      choices: [syntheticChoice, ...choices],
    };
  });
}

/**
 * 将 Effort / 思考深度配置项映射为面向触发器与 Effort 分段轨的简明英文标签（无框包裹展示）。
 *
 * @remarks
 * 严格遵循 `design/0019` 审阅定稿，同时尊重各 Harness 自身的真实英文标签：
 * - Antigravity 下发 `{ value: 'xhigh', label: 'Extra' }` 时原样显示 `Extra`，绝不强行篡改为 `Max`；
 * - 严格区分 `max`（`Max`）与 `xhigh`（`Extra` 或 `XHigh`），避免多档位碰撞；
 * - 当值为 `off` / `none` / `disabled` 时返回空串。
 */
export function formatEffortTriggerLabel(value?: string | null, label?: string | null): string {
  const rawValue = (value ?? '').trim().toLowerCase();
  const rawLabel = (label ?? '').trim();
  const key = `${rawValue} ${rawLabel.toLowerCase()}`.trim();
  if (!key || rawValue === 'off' || rawValue === 'none' || rawValue === 'disabled') {
    return '';
  }

  // 1. 优先尊重 Harness 原生下发的简洁英文档位标签（如 Antigravity 的 `Extra`）。
  if (/^extra$/i.test(rawLabel)) return 'Extra';
  if (/^xhigh$/i.test(rawLabel) || /^extra[\s_-]?high$/i.test(rawLabel)) return 'XHigh';
  if (/^max(?:imum)?$/i.test(rawLabel)) return 'Max';
  if (/^high$/i.test(rawLabel)) return 'High';
  if (/^medium$/i.test(rawLabel)) return 'Medium';
  if (/^minimal$/i.test(rawLabel)) return 'Minimal';
  if (/^low$/i.test(rawLabel)) return 'Low';

  // 2. 按协议值映射（严格区分 `max` 与 `xhigh`）。
  if (rawValue === 'max' || rawValue === 'maximum') {
    return 'Max';
  }
  if (rawValue === 'xhigh' || rawValue === 'extra_high' || rawValue === 'extra-high') {
    return 'XHigh';
  }
  if (rawValue === 'high' || rawValue === 'deep') {
    return 'High';
  }
  if (
    rawValue === 'medium' ||
    rawValue === 'med' ||
    rawValue === 'standard' ||
    rawValue === 'balanced' ||
    rawValue === 'normal' ||
    rawValue === 'default'
  ) {
    return 'Medium';
  }
  if (rawValue === 'minimal') {
    return 'Minimal';
  }
  if (rawValue === 'low' || rawValue === 'fast' || rawValue === 'light') {
    return 'Low';
  }

  // 3. 兜底匹配中文化或本地化展示文案。
  if (/极深|最高|最大|\bmax\b/.test(key)) return 'Max';
  if (/超高|极高|\bxhigh\b|extra[\s_-]?high/.test(key)) return 'XHigh';
  if (/深度|高思考/.test(key) || /^高$/.test(rawLabel)) return 'High';
  if (/标准|均衡/.test(key) || /^中$/.test(rawLabel)) return 'Medium';
  if (/微思/.test(key)) return 'Minimal';
  if (/轻度|快速/.test(key) || /^低$/.test(rawLabel)) return 'Low';

  if (/^[a-z0-9][a-z0-9._ -]*$/i.test(rawLabel)) {
    return rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1);
  }
  if (/^[a-z0-9][a-z0-9._ -]*$/i.test(rawValue)) {
    return rawValue.charAt(0).toUpperCase() + rawValue.slice(1);
  }
  return rawLabel;
}

/**
 * 从当前配置项集合推导单一复合模型触发胶囊的摘要（模型名 + 英文 Effort + 极速闪电标）。
 */
export function formatModelTriggerSummary(
  options: readonly SessionConfigOption[],
  fallbackModelLabel?: string,
): ModelTriggerSummary {
  if (!options || options.length === 0) {
    return {
      model: fallbackModelLabel?.trim() || tComposer('catalog.defaultModelFallback'),
      meta: '',
      fast: false,
      hydrated: false,
    };
  }

  const modelOpt = options.find((o) => o.category === 'model');
  const effortOpt = resolveEffectiveEffortOption(options);
  const speedOpt = options.find((o) => o.category === 'speed');

  const modelChoice = modelOpt?.choices?.find((c) => c.value === modelOpt.currentValue);
  const effortChoice = effortOpt?.choices?.find((c) => c.value === effortOpt.currentValue);

  const model =
    modelChoice?.label ||
    fallbackModelLabel?.trim() ||
    modelOpt?.currentValue ||
    tComposer('catalog.defaultModelFallback');
  const meta = effortChoice
    ? formatEffortTriggerLabel(effortChoice.value, effortChoice.label)
    : effortOpt?.currentValue
      ? formatEffortTriggerLabel(effortOpt.currentValue)
      : '';
  const fast = speedOpt?.currentValue === 'fast';

  return {
    model,
    meta,
    fast,
    hydrated: true,
  };
}

/**
 * 权限模式视觉色调分类。
 */
export type PermissionModeTone = 'yolo' | 'auto' | 'plan' | 'default';

/**
 * 根据权限模式值或名称归纳视觉语义色调。
 */
export function classifyPermissionTone(value?: string, label?: string): PermissionModeTone {
  const key = `${value ?? ''} ${label ?? ''}`.toLowerCase();
  if (/yolo|full|bypass|dangerously|托管|完全|全自动/.test(key)) {
    return 'yolo';
  }
  if (/accept|edit|auto|自动/.test(key)) {
    return 'auto';
  }
  if (/plan|只读|规划/.test(key)) {
    return 'plan';
  }
  return 'default';
}

/**
 * 返回权限模式的面向用户提示语。
 */
export function describePermissionMode(value?: string, label?: string): string | null {
  const key = `${value ?? ''} ${label ?? ''}`.trim();
  if (!key) return null;
  switch (classifyPermissionTone(value, label)) {
    case 'yolo':
      return tComposer('permission.descYolo');
    case 'auto':
      return tComposer('permission.descAuto');
    case 'plan':
      return tComposer('permission.descPlan');
    default:
      return tComposer('permission.descDefault');
  }
}

/**
 * 从当前配置项中提取执行权限选项，始终确保包含「完全权限」可选项；
 * 当底层尚未下发 `mode` 项时提供标准默认二元切换项。
 */
export function resolvePermissionModeOption(
  configOptions: readonly SessionConfigOption[],
): SessionConfigOption {
  const existing =
    configOptions.find(
      (o) => o.category === 'mode' || o.id === 'mode' || o.id === 'permission_mode',
    ) ?? null;
  if (existing) {
    const choices = existing.choices ?? [];
    const hasYoloChoice = choices.some((c) => isYoloPermissionModeValue(c.value));
    if (hasYoloChoice) return existing;
    return {
      ...existing,
      choices: [
        ...choices,
        {
          value: 'yolo',
          label: tComposer('permission.labelYolo'),
          meta: tComposer('permission.yoloMeta'),
        },
      ],
    };
  }
  return {
    id: 'mode',
    name: tComposer('permission.optionName'),
    category: 'mode',
    kind: 'select',
    currentValue: 'default',
    choices: [
      { value: 'default', label: tComposer('permission.labelFallback') },
      {
        value: 'yolo',
        label: tComposer('permission.labelYolo'),
        meta: tComposer('permission.yoloMeta'),
      },
    ],
  };
}

/**
 * 查询具名引擎在静态目录中声明的认证模式（如 `'external-env'` 表示通过环境变量或本机命令独立鉴权）。
 */
export function resolveKnownProviderAuthMode(
  harnessOrId:
    | Pick<HarnessInfo__Output, 'id' | 'kind' | 'displayName' | 'isCustom'>
    | string
    | null
    | undefined,
): 'acp' | 'external-env' | undefined {
  if (!harnessOrId) return undefined;
  if (typeof harnessOrId === 'string') {
    const clean = harnessOrId.trim().toLowerCase().replace(/_/g, '-');
    if (!clean || clean.startsWith('custom:')) return undefined;
    const matched = KNOWN_PROVIDER_PRESETS.find(
      (preset) =>
        preset.providerId === clean ||
        preset.aliases?.some((alias) => alias.toLowerCase() === clean),
    );
    return matched?.authMode;
  }
  return matchKnownProviderPreset(harnessOrId)?.authMode;
}

/**
 * 解析严格 2 元素非空字符串 JSON 数组模型值（如 `'["deepseek-official","deepseek-v4-flash"]'`）。
 */
function parseJsonModelTuple(
  trimmed: string,
): { readonly modelProvider: string; readonly modelId: string } | null {
  if (trimmed.length < 7 || !trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    if (typeof parsed[0] !== 'string' || typeof parsed[1] !== 'string') return null;
    const modelProvider = parsed[0].trim();
    const modelId = parsed[1].trim();
    if (!modelProvider || !modelId) return null;
    return { modelProvider, modelId };
  } catch {
    return null;
  }
}

function isValidConfigChoice(
  value: string | undefined | null,
  label: string | undefined | null,
): boolean {
  if (String(value ?? '').trim() !== '') return true;
  return String(label ?? '').trim() !== '';
}

function hasExplicitEmptyChoice(
  choices: readonly Pick<SessionConfigChoice, 'value' | 'label'>[] | undefined,
): boolean {
  if (!choices || choices.length === 0) return false;
  return choices.some(
    (choice) =>
      String(choice?.value ?? '').trim() === '' && String(choice?.label ?? '').trim() !== '',
  );
}

/**
 * 从复合模型值（如 `'anthropic::claude-sonnet-4-5'`、JSON 二元组 `'["deepseek-official","deepseek-v4-flash"]'` 或纯模型 ID）
 * 拆解出 `(modelProvider, modelId)`。
 */
export function splitCompositeModelValue(
  rawValue?: string,
): { readonly modelProvider?: string; readonly modelId?: string } {
  const trimmed = (rawValue || '').trim();
  if (!trimmed) return {};
  const tuple = parseJsonModelTuple(trimmed);
  if (tuple) {
    return tuple;
  }
  const sep = trimmed.indexOf('::');
  if (sep > 0) {
    return {
      modelProvider: trimmed.slice(0, sep),
      modelId: trimmed.slice(sep + 2),
    };
  }
  return { modelId: trimmed };
}

/**
 * 当模型 ID 携带与 `modelProvider` 同名的 `provider/` 前缀时（例如 `'xlf-minimax/minimax-m4'`），
 * 仅剥离重复的供应方前缀并保留跨供应方模型 ID 自带的路径段（如 `openrouter` 下的 `'anthropic/claude-3.5-sonnet'`）。
 */
export function stripDuplicateModelProviderPrefix(
  modelId?: string,
  modelProvider?: string,
): string | undefined {
  let cleanModel = (modelId ?? '').trim();
  if (!cleanModel) return undefined;
  const cleanProvider = (modelProvider ?? '').trim().toLowerCase();
  if (!cleanProvider) return cleanModel;
  while (true) {
    const slashIdx = cleanModel.indexOf('/');
    if (slashIdx <= 0) break;
    const prefix = cleanModel.slice(0, slashIdx).trim().toLowerCase();
    const suffix = cleanModel.slice(slashIdx + 1).trim();
    if (prefix !== cleanProvider || !suffix) break;
    cleanModel = suffix;
  }
  return cleanModel;
}

const PROVIDER_CONFIG_CACHE_KEY = 'verdor.composer.providerConfigSnapshot.v1';
const MODEL_EFFORT_CACHE_KEY = 'verdor.composer.modelEffortCache.v1';
const MAX_CACHED_MODEL_EFFORT_ENTRIES = 256;
const MODEL_PREFERENCE_KEY = 'verdor.composer.lastModel.v1.';
const PROVIDER_PREFERENCE_KEY = 'verdor.composer.lastProvider.v1';

/**
 * 模型级思考深度缓存作用域（按节点、Provider 与账号三元组隔离，避免跨账号/跨模型串台）。
 */
export interface ModelEffortCacheScope {
  /** 连接节点标识（省略时回退 `'default'`）。 */
  readonly nodeKey?: string | null;
  /** 具名 Provider ID（如 `'antigravity'` / `'pi'` / `'codex'` / `'claude-code'`）。 */
  readonly providerId: string;
  /** 账号标识（省略时回退 `'default'`）。 */
  readonly accountId?: string | null;
}

/**
 * 按单个模型粒度缓存的 Harness 真实思考深度规格与用户偏好。
 */
export interface CachedModelEffortSpec {
  /** 是否已由 Harness 权威探测该模型的真实档位；`false` 表示仅记录了用户偏好、尚未完成档位探测。 */
  readonly probed: boolean;
  /** Harness 实测上报的思考深度档位列表（当 `probed === true` 且为空数组时表示该模型明确不支持思考深度）。 */
  readonly choices: readonly SessionConfigChoice[];
  /** Harness 上报的该模型默认档位值。 */
  readonly defaultEffort?: string;
  /** 用户最近为该模型显式选择的思考深度偏好值。 */
  readonly preferredEffort?: string;
  /** 最近一次写入时间戳（毫秒）。 */
  readonly updatedAtMs: number;
}

function normalizePreferenceProviderId(providerId: string): string {
  return (providerId || '').trim().toLowerCase();
}

function normalizePreferenceNodeKey(nodeKey?: string): string {
  return (nodeKey || '').trim();
}

function buildProviderPrefStorageKey(nodeKey?: string): string {
  const cleanNode = normalizePreferenceNodeKey(nodeKey);
  return cleanNode ? `${PROVIDER_PREFERENCE_KEY}.${cleanNode}` : PROVIDER_PREFERENCE_KEY;
}

function buildModelPrefStorageKey(providerId: string, nodeKey?: string): string {
  const normProvider = normalizePreferenceProviderId(providerId);
  const cleanNode = normalizePreferenceNodeKey(nodeKey);
  return cleanNode
    ? `${MODEL_PREFERENCE_KEY}${cleanNode}.${normProvider}`
    : `${MODEL_PREFERENCE_KEY}${normProvider}`;
}

/** 记住用户最近明确选用的智能体（支持按连接节点 `nodeKey` 隔离，同时回写无节点兜底键）。 */
export function rememberProviderSelection(providerId: string, nodeKey?: string): void {
  const normProvider = normalizePreferenceProviderId(providerId);
  if (!normProvider) return;
  try {
    globalThis.localStorage?.setItem(buildProviderPrefStorageKey(nodeKey), normProvider);
    if (normalizePreferenceNodeKey(nodeKey)) {
      globalThis.localStorage?.setItem(PROVIDER_PREFERENCE_KEY, normProvider);
    }
  } catch {
    // 存储受限时仍允许本次切换。
  }
}

/** 读取上次为新对话选用的智能体，仅当仍在当前目录中可用或待授权时返回。 */
export function restoreDraftProvider(
  catalog: readonly NamedProviderEntry[],
  fallback: NamedProviderEntry | undefined,
  nodeKey?: string,
): NamedProviderEntry | undefined {
  if (catalog.length === 0) return fallback;
  let stored: string | null = null;
  try {
    stored =
      (normalizePreferenceNodeKey(nodeKey)
        ? globalThis.localStorage?.getItem(buildProviderPrefStorageKey(nodeKey))
        : null) ??
      globalThis.localStorage?.getItem(PROVIDER_PREFERENCE_KEY) ??
      null;
  } catch {
    return fallback;
  }
  const normStored = normalizePreferenceProviderId(stored ?? '');
  if (!normStored) return fallback;
  const matched = catalog.find(
    (entry) =>
      normalizePreferenceProviderId(entry.providerId) === normStored &&
      (entry.available || entry.authStatus === 'auth_required'),
  );
  return matched ?? fallback;
}

/** 直接按 `(providerId, modelValue)` 持久化新对话偏好（用于建会成功、接续确认与设置页切换主力模型）。 */
export function rememberDraftModelPreference(
  providerId: string,
  modelValue: string,
  nodeKey?: string,
  options?: { readonly rememberProvider?: boolean },
): void {
  const normProvider = normalizePreferenceProviderId(providerId);
  const cleanVal = (modelValue || '').trim();
  if (!normProvider || !cleanVal) return;
  try {
    globalThis.localStorage?.setItem(buildModelPrefStorageKey(normProvider, nodeKey), cleanVal);
    if (normalizePreferenceNodeKey(nodeKey)) {
      globalThis.localStorage?.setItem(buildModelPrefStorageKey(normProvider), cleanVal);
    }
  } catch {
    // 存储受限时仍允许本次切换。
  }
  if (options?.rememberProvider !== false) {
    rememberProviderSelection(normProvider, nodeKey);
  }
}

/** 清除指定智能体的局部模型缓存（用于模型失效或显式重置场景）。 */
export function clearModelSelection(providerId: string, nodeKey?: string): void {
  const normProvider = normalizePreferenceProviderId(providerId);
  if (!normProvider) return;
  try {
    globalThis.localStorage?.removeItem?.(buildModelPrefStorageKey(normProvider, nodeKey));
    globalThis.localStorage?.removeItem?.(buildModelPrefStorageKey(normProvider));
  } catch {
    // 忽略存储清理异常。
  }
}

/** 只记住明确选择，避免会话水合和目录刷新覆盖新对话的偏好（同时记住所属智能体）。 */
export function rememberModelSelection(patch: PartialSessionConfigPatch, nodeKey?: string): void {
  if (patch.category !== 'model' || typeof patch.value !== 'string' || !patch.value) return;
  rememberDraftModelPreference(patch.providerId, patch.value, nodeKey, { rememberProvider: true });
}

function findMatchingModelChoice(
  choices: readonly SessionConfigChoice[] | undefined,
  savedValue: string,
): SessionConfigChoice | undefined {
  if (!choices || choices.length === 0) return undefined;
  const exact = choices.find((choice) => choice.value === savedValue);
  if (exact) return exact;

  const savedParts = splitCompositeModelValue(savedValue);
  const savedModel = stripDuplicateModelProviderPrefix(
    savedParts.modelId,
    savedParts.modelProvider,
  )?.toLowerCase();
  const savedProvider = savedParts.modelProvider?.trim().toLowerCase();
  if (!savedModel) return undefined;

  // 兼容外部智能体在对话态（裸 modelId）与欢迎态（provider::modelId）之间的格式差异
  return choices.find((choice) => {
    const choiceParts = splitCompositeModelValue(choice.value);
    const choiceProvider = (choice.providerId || choiceParts.modelProvider || '')
      .trim()
      .toLowerCase();
    const choiceModel = stripDuplicateModelProviderPrefix(
      choiceParts.modelId,
      choiceProvider || undefined,
    )?.toLowerCase();
    if (choiceModel !== savedModel) return false;
    if (savedProvider && choiceProvider && savedProvider !== choiceProvider) return false;
    return true;
  });
}

/** 只在新对话中恢复仍在当前目录内的可用选项（支持节点隔离与 `provider::modelId` / 裸 ID 兼容匹配）。 */
export function restoreDraftModel(
  providerId: string,
  options: readonly SessionConfigOption[],
  nodeKey?: string,
): readonly SessionConfigOption[] {
  const normProvider = normalizePreferenceProviderId(providerId);
  if (!normProvider) return options;
  let value: string | null = null;
  try {
    const scopedKey = normalizePreferenceNodeKey(nodeKey)
      ? buildModelPrefStorageKey(normProvider, nodeKey)
      : null;
    value =
      (scopedKey ? globalThis.localStorage?.getItem(scopedKey) : null) ??
      globalThis.localStorage?.getItem(buildModelPrefStorageKey(normProvider)) ??
      null;
  } catch {
    return options;
  }
  const model = options.find((option) => option.category === 'model');
  if (!value || !model) return options;
  const matchedChoice = findMatchingModelChoice(model.choices, value);
  if (!matchedChoice) {
    // 若当前目录已有完整候选项但未命中，说明旧缓存模型已失效或被移除，直接回退目录默认项而不锁死旧值
    return options;
  }
  if (matchedChoice.value === model.currentValue) return options;
  return applyPartialConfigOptionChange(options, model.id, matchedChoice.value);
}

/**
 * 将后端 Proto `SessionConfigOption`（来自 ACP `ConfigOptions` 或会话摘要）
 * 转换为前端 `ModelConfigPopover` 消费的三段式 {@link SessionConfigOption}。
 */
export function protoConfigOptionsToSessionConfigOptions(
  raw: readonly ProtoSessionConfigOption__Output[] | null | undefined,
  sourceLabel = '',
): SessionConfigOption[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];

  return raw.map((opt) => {
    const id = String(opt.id || '');
    const category = normalizeConfigCategory(opt.category, id);
    const kindLower = String(opt.kind || '').trim().toLowerCase();
    const isBoolean = kindLower === 'boolean' || kindLower === 'bool';

    if (isBoolean) {
      return {
        id,
        name: opt.name || defaultConfigOptionLabel(category, id),
        category,
        kind: 'boolean',
        currentBool: Boolean(opt.currentBool),
        sourceLabel,
      };
    }

    const choices: SessionConfigChoice[] = (opt.choices ?? [])
      .filter((c: ProtoSessionConfigChoice__Output) => Boolean(c && isValidConfigChoice(c.value, c.label)))
      .map((c: ProtoSessionConfigChoice__Output) => {
        const split = category === 'model' ? splitCompositeModelValue(c.value) : {};
        const rawEfforts = category === 'model' ? (c.effortChoices ?? []) : [];
        const effortChoices: SessionConfigChoice[] = rawEfforts
          .filter((e) => Boolean(e && isValidConfigChoice(e.value, e.label)))
          .map((e) => {
            const val = String(e.value ?? '').trim();
            return {
              value: val,
              label: String(e.label || val).trim(),
              meta: e.description || e.group || undefined,
            };
          });
        const rawDefaultEffort =
          category === 'model' ? String(c.defaultEffort ?? '').trim() : '';
        const defaultEffort =
          category === 'model'
            ? rawDefaultEffort !== ''
              ? rawDefaultEffort
              : hasExplicitEmptyChoice(effortChoices)
                ? ''
                : undefined
            : undefined;
        const effortProbed =
          category === 'model' ? Boolean(c.effortProbed || effortChoices.length > 0) : false;
        const normalizedValue =
          String(c.value ?? '').trim() === '' ? '' : c.value;
        return {
          value: normalizedValue,
          label: String(c.label || normalizedValue).trim(),
          meta: c.description || c.group || undefined,
          ...(split.modelProvider ? { providerId: split.modelProvider } : {}),
          ...(effortProbed ? { effortProbed: true, effortChoices } : {}),
          ...(defaultEffort !== undefined ? { defaultEffort } : {}),
        };
      });

    const hasEmptyChoice = hasExplicitEmptyChoice(choices);
    const currentValue =
      opt.currentValue !== undefined && opt.currentValue !== null && opt.currentValue !== ''
        ? opt.currentValue
        : hasEmptyChoice && opt.currentValue === ''
          ? ''
          : undefined;

    return {
      id,
      name: opt.name || defaultConfigOptionLabel(category, id),
      category,
      kind: 'select',
      currentValue,
      choices,
      sourceLabel,
    };
  });
}

/**
 * 从当前生效的配置项中提取创建会话时可直接传递的参数（`modelProvider`/`modelId`/`harnessOptions`）。
 */
export function extractDraftCreateOptions(
  options: readonly SessionConfigOption[],
): {
  readonly modelProvider?: string;
  readonly modelId?: string;
  readonly harnessOptions: Record<string, string>;
} {
  const harnessOptions: Record<string, string> = {};
  let modelProvider: string | undefined;
  let modelId: string | undefined;

  for (const opt of options) {
    if (opt.category === 'model' && opt.currentValue) {
      const rawModelValue = opt.currentValue.trim();
      const jsonTuple = parseJsonModelTuple(rawModelValue);
      const split = jsonTuple ?? splitCompositeModelValue(rawModelValue);
      modelProvider = split.modelProvider;
      modelId = split.modelId;
      // 对 JSON 二元组等复合不透明协议值同步保留原始值至 harnessOptions.model，确保建会零歧义。
      if (jsonTuple) {
        harnessOptions.model = rawModelValue;
      }
      continue;
    }

    if (opt.kind === 'boolean') {
      if (opt.currentBool !== undefined) {
        harnessOptions[opt.id] = String(Boolean(opt.currentBool));
      }
      continue;
    }

    const val = (opt.currentValue || '').trim();
    if (!val) continue;

    if (opt.category === 'thought_level') {
      harnessOptions.effort = val;
    } else if (opt.category === 'mode') {
      harnessOptions.mode = val;
      harnessOptions.permission_mode = val;
      if (isYoloPermissionModeValue(val)) {
        harnessOptions.dangerously_skip_permissions = 'true';
      }
    } else {
      harnessOptions[opt.id] = val;
    }
  }

  return { modelProvider, modelId, harnessOptions };
}

/**
 * 读取本地缓存的各 Provider 最近一次会话动态配置快照，用于新建会话（`WelcomeStage`）预填充。
 */
export function loadCachedProviderConfigOptions(): Record<string, SessionConfigOption[]> {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return {};
    const raw = storage.getItem(PROVIDER_CONFIG_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const result: Record<string, SessionConfigOption[]> = {};
    for (const [providerId, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(list) && list.length > 0) {
        result[providerId] = list as SessionConfigOption[];
      }
    }
    return result;
  } catch {
    return {};
  }
}

/**
 * 持久化指定 Provider 最近一次从 Daemon 水合得到的动态配置快照，供下次新建会话预展示。
 *
 * @remarks
 * 写入时会自动保留既有快照中各模型已探测出的 `effortChoices` / `defaultEffort` / `effortProbed`，
 * 防止单会话快照（仅携带当前激活模型的 `thought_level`）冲掉其他模型已探测好的真实档位。
 */
export function saveCachedProviderConfigOptions(
  providerId: string,
  options: readonly SessionConfigOption[],
): void {
  if (!providerId || options.length === 0) return;
  try {
    const storage = globalThis.localStorage;
    if (!storage) return;
    const current = loadCachedProviderConfigOptions();
    current[providerId] = preserveModelChoiceEffortMetadata(options, current[providerId]);
    storage.setItem(PROVIDER_CONFIG_CACHE_KEY, JSON.stringify(current));
  } catch {
    // 忽略无 DOM / 隐私模式存储受限环境
  }
}

const EFFORT_LEVEL_RANK: Readonly<Record<string, number>> = {
  off: 0,
  none: 0,
  minimal: 1,
  low: 2,
  fast: 2,
  light: 2,
  medium: 3,
  med: 3,
  standard: 3,
  balanced: 3,
  normal: 3,
  high: 4,
  deep: 4,
  xhigh: 5,
  extra_high: 5,
  'extra-high': 5,
  extra: 5,
  max: 6,
  maximum: 6,
};

function normalizeModelEffortScopePrefix(scope: ModelEffortCacheScope): string {
  const node = normalizePreferenceNodeKey(scope.nodeKey ?? undefined) || 'default';
  const provider = normalizePreferenceProviderId(scope.providerId);
  const account = (scope.accountId ?? '').trim().toLowerCase() || 'default';
  if (!provider) return '';
  return `${node}::${provider}::${account}::`;
}

function buildModelEffortCacheKey(scope: ModelEffortCacheScope, modelValue: string): string {
  const prefix = normalizeModelEffortScopePrefix(scope);
  const cleanModel = (modelValue || '').trim().toLowerCase();
  if (!prefix || !cleanModel) return '';
  return `${prefix}${cleanModel}`;
}

function sanitizeLeafEffortChoices(
  choices: readonly SessionConfigChoice[] | undefined,
): SessionConfigChoice[] {
  if (!choices || choices.length === 0) return [];
  const seen = new Set<string>();
  const out: SessionConfigChoice[] = [];
  for (const c of choices) {
    if (!c) continue;
    const val = String(c.value ?? '').trim();
    const label = String(c.label ?? '').trim();
    if (!val && !label) continue;
    const low = val.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    out.push({
      value: val,
      label: label || val,
      ...(c.meta ? { meta: c.meta } : {}),
    });
  }
  return out;
}

function preserveModelChoiceEffortMetadata(
  incomingOptions: readonly SessionConfigOption[],
  existingOptions?: readonly SessionConfigOption[] | null,
): SessionConfigOption[] {
  if (!existingOptions || existingOptions.length === 0) {
    return [...incomingOptions];
  }
  const existingModelOpt = existingOptions.find((opt) => opt.category === 'model');
  if (!existingModelOpt?.choices?.length) {
    return [...incomingOptions];
  }
  const probedByValue = new Map<string, SessionConfigChoice>();
  for (const choice of existingModelOpt.choices) {
    if (choice.effortProbed) {
      probedByValue.set(choice.value.trim().toLowerCase(), choice);
    }
  }
  if (probedByValue.size === 0) {
    return [...incomingOptions];
  }
  return incomingOptions.map((opt) => {
    if (opt.category !== 'model' || !opt.choices?.length) {
      return opt;
    }
    let changed = false;
    const mergedChoices = opt.choices.map((choice) => {
      if (choice.effortProbed) return choice;
      const prev = probedByValue.get(choice.value.trim().toLowerCase());
      if (!prev) return choice;
      changed = true;
      return {
        ...choice,
        effortProbed: true,
        effortChoices: prev.effortChoices ?? [],
        ...(prev.defaultEffort !== undefined && choice.defaultEffort === undefined
          ? { defaultEffort: prev.defaultEffort }
          : {}),
      };
    });
    return changed ? { ...opt, choices: mergedChoices } : opt;
  });
}

function loadCachedModelEffortMap(): Record<string, CachedModelEffortSpec> {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return {};
    const raw = storage.getItem(MODEL_EFFORT_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, CachedModelEffortSpec> = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      const rec = val as Record<string, unknown>;
      const probed = Boolean(rec.probed);
      const rawChoices = Array.isArray(rec.choices)
        ? sanitizeLeafEffortChoices(rec.choices as SessionConfigChoice[])
        : [];
      const rawDefault =
        typeof rec.defaultEffort === 'string' ? rec.defaultEffort.trim() : undefined;
      const defaultEffort =
        rawDefault !== undefined && (rawDefault !== '' || hasExplicitEmptyChoice(rawChoices))
          ? rawDefault
          : undefined;
      const rawPreferred =
        typeof rec.preferredEffort === 'string' ? rec.preferredEffort.trim() : undefined;
      const preferredEffort =
        rawPreferred !== undefined &&
        (rawPreferred !== '' || !probed || hasExplicitEmptyChoice(rawChoices))
          ? rawPreferred
          : undefined;
      const updatedAtMs =
        typeof rec.updatedAtMs === 'number' && Number.isFinite(rec.updatedAtMs)
          ? rec.updatedAtMs
          : 0;
      out[key] = {
        probed,
        choices: rawChoices,
        ...(defaultEffort !== undefined ? { defaultEffort } : {}),
        ...(preferredEffort !== undefined ? { preferredEffort } : {}),
        updatedAtMs,
      };
    }
    return out;
  } catch {
    return {};
  }
}

function saveCachedModelEffortMap(map: Record<string, CachedModelEffortSpec>): void {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return;
    const entries = Object.entries(map);
    let toWrite = map;
    if (entries.length > MAX_CACHED_MODEL_EFFORT_ENTRIES) {
      entries.sort((a, b) => (b[1].updatedAtMs || 0) - (a[1].updatedAtMs || 0));
      toWrite = Object.fromEntries(entries.slice(0, MAX_CACHED_MODEL_EFFORT_ENTRIES));
    }
    storage.setItem(MODEL_EFFORT_CACHE_KEY, JSON.stringify(toWrite));
  } catch {
    // 忽略无 DOM / 隐私模式存储受限环境
  }
}

/**
 * 按模型粒度查询已缓存的 Harness 真实思考深度规格与用户偏好。
 */
export function lookupCachedModelEffortSpec(
  scope: ModelEffortCacheScope,
  modelValue?: string | null,
): CachedModelEffortSpec | null {
  const cleanModel = (modelValue || '').trim();
  if (!cleanModel) return null;
  const prefix = normalizeModelEffortScopePrefix(scope);
  if (!prefix) return null;
  const map = loadCachedModelEffortMap();
  const exactKey = `${prefix}${cleanModel.toLowerCase()}`;
  if (map[exactKey]) {
    return map[exactKey];
  }

  // 兼容带 `provider::model` 与裸 `model` 形态的无歧义回退匹配。
  const targetBare = (splitCompositeModelValue(cleanModel).modelId || cleanModel)
    .trim()
    .toLowerCase();
  if (!targetBare) return null;
  let matched: CachedModelEffortSpec | null = null;
  for (const [key, spec] of Object.entries(map)) {
    if (!key.startsWith(prefix)) continue;
    const storedModel = key.slice(prefix.length);
    const storedBare = (splitCompositeModelValue(storedModel).modelId || storedModel)
      .trim()
      .toLowerCase();
    if (storedBare !== targetBare) continue;
    if (matched) {
      // 同前缀下存在多个同名模型时不做模糊猜测，避免串台。
      return null;
    }
    matched = spec;
  }
  return matched;
}

/**
 * 将预热结果或实时会话配置项中的模型级思考深度写入按模型粒度隔离的本地缓存。
 *
 * @remarks
 * - 对每个 `effortProbed === true` 的模型候选项独立落盘其真实档位（含空数组表示明确不支持）；
 * - 若实时会话快照未在模型选项上附带 `effortProbed`，则仅更新当前激活模型这一条，绝不污染同 Provider 下的其他模型。
 */
export function recordModelEffortCacheFromOptions(
  options: readonly SessionConfigOption[],
  scope: ModelEffortCacheScope,
): void {
  const prefix = normalizeModelEffortScopePrefix(scope);
  if (!prefix || options.length === 0) return;

  const modelOpt = options.find((opt) => opt.category === 'model');
  if (!modelOpt) return;
  const effortOpt = options.find((opt) => opt.category === 'thought_level');

  const map = loadCachedModelEffortMap();
  const now = Date.now();
  let mutated = false;
  const recordedKeys = new Set<string>();

  const upsertProbed = (
    modelVal: string,
    rawChoices: readonly SessionConfigChoice[] | undefined,
    defaultEffort?: string,
  ) => {
    const key = buildModelEffortCacheKey(scope, modelVal);
    if (!key) return;
    const existing = map[key];
    const choices = sanitizeLeafEffortChoices(rawChoices);
    const allowsEmpty = hasExplicitEmptyChoice(choices);
    const cleanDefault =
      defaultEffort !== undefined
        ? defaultEffort.trim() !== ''
          ? defaultEffort.trim()
          : allowsEmpty
            ? ''
            : undefined
        : undefined;
    let keptPreferred: string | undefined;
    if (existing?.preferredEffort !== undefined && choices.length > 0) {
      const target = existing.preferredEffort.trim().toLowerCase();
      if (target === '') {
        if (allowsEmpty) {
          keptPreferred = '';
        }
      } else {
        const matched = choices.find((c) => c.value.trim().toLowerCase() === target);
        if (matched) keptPreferred = matched.value;
      }
    }
    map[key] = {
      probed: true,
      choices,
      ...(cleanDefault !== undefined ? { defaultEffort: cleanDefault } : {}),
      ...(keptPreferred !== undefined ? { preferredEffort: keptPreferred } : {}),
      updatedAtMs: now,
    };
    recordedKeys.add(key);
    mutated = true;
  };

  for (const choice of modelOpt.choices ?? []) {
    if (!choice.effortProbed) continue;
    upsertProbed(choice.value, choice.effortChoices, choice.defaultEffort);
  }

  const activeModelVal = (modelOpt.currentValue || '').trim();
  if (activeModelVal) {
    const activeKey = buildModelEffortCacheKey(scope, activeModelVal);
    if (activeKey && !recordedKeys.has(activeKey) && effortOpt?.choices?.length) {
      const existing = map[activeKey];
      upsertProbed(
        activeModelVal,
        effortOpt.choices,
        existing?.defaultEffort !== undefined ? existing.defaultEffort : effortOpt.currentValue,
      );
    }
  }

  if (mutated) {
    saveCachedModelEffortMap(map);
  }
}

/**
 * 记住用户在指定模型上显式点选的思考深度偏好（独立按模型保存，切回该模型时自动恢复）。
 *
 * @remarks
 * 允许显式记住空串 `""`（如 `Provider default`）以覆盖旧档位偏好，防止切模或刷新后旧档位回弹。
 */
export function rememberModelEffortPreference(
  scope: ModelEffortCacheScope,
  modelValue: string,
  effortValue: string | undefined,
): void {
  const key = buildModelEffortCacheKey(scope, modelValue);
  if (!key || effortValue === undefined) return;
  const cleanEffort = effortValue.trim();
  const map = loadCachedModelEffortMap();
  const existing = map[key];
  if (cleanEffort === '' && existing?.probed && !hasExplicitEmptyChoice(existing.choices)) {
    return;
  }
  map[key] = {
    probed: existing?.probed ?? false,
    choices: existing?.choices ?? [],
    ...(existing?.defaultEffort !== undefined ? { defaultEffort: existing.defaultEffort } : {}),
    preferredEffort: cleanEffort,
    updatedAtMs: Date.now(),
  };
  saveCachedModelEffortMap(map);
}

function pickEffortValueForModel(
  choices: readonly SessionConfigChoice[],
  hints: {
    readonly preferred?: string;
    readonly current?: string;
    readonly defaultEffort?: string;
  },
): string {
  if (choices.length === 0) return '';
  const allowsEmpty = hasExplicitEmptyChoice(choices);
  const findExact = (candidate?: string): string | undefined => {
    if (candidate === undefined) return undefined;
    const clean = candidate.trim().toLowerCase();
    if (!clean) {
      if (!allowsEmpty) return undefined;
      return choices.find((c) => c.value.trim() === '' && c.label.trim() !== '')?.value;
    }
    return choices.find((c) => c.value.trim().toLowerCase() === clean)?.value;
  };

  const byPreferred = findExact(hints.preferred);
  if (byPreferred !== undefined) return byPreferred;

  const byCurrent = findExact(hints.current);
  if (byCurrent !== undefined) return byCurrent;

  const byDefault = findExact(hints.defaultEffort);
  if (byDefault !== undefined) return byDefault;

  // 若先前档位（如 Neon 的 `xhigh`）在新模型（如 Carbon 的 `low/medium/high`）中不存在，
  // 向下夹取到最接近的合法档位（`high`），避免突兀跳回 `low`。
  const currentKey = (hints.current || '').trim().toLowerCase();
  const currentRank = EFFORT_LEVEL_RANK[currentKey];
  if (currentRank !== undefined) {
    let bestLower: { value: string; rank: number } | null = null;
    let bestHigher: { value: string; rank: number } | null = null;
    for (const c of choices) {
      const rank = EFFORT_LEVEL_RANK[c.value.trim().toLowerCase()];
      if (rank === undefined) continue;
      if (rank <= currentRank && (!bestLower || rank > bestLower.rank)) {
        bestLower = { value: c.value, rank };
      } else if (rank > currentRank && (!bestHigher || rank < bestHigher.rank)) {
        bestHigher = { value: c.value, rank };
      }
    }
    if (bestLower) return bestLower.value;
    if (bestHigher) return bestHigher.value;
  }

  return choices[0]!.value;
}

/**
 * 判断目标模型在当前配置项或模型级缓存中是否已具备 Harness 权威探测过的思考深度规格。
 */
export function isModelEffortKnown(
  options: readonly SessionConfigOption[],
  modelValue: string,
  scope?: ModelEffortCacheScope | null,
): boolean {
  const cleanModel = (modelValue || '').trim();
  if (!cleanModel) return false;
  const modelOpt = options.find((opt) => opt.category === 'model');
  const matched = findMatchingModelChoice(modelOpt?.choices, cleanModel);
  if (matched?.effortProbed) return true;
  if (scope) {
    const cached = lookupCachedModelEffortSpec(scope, matched?.value || cleanModel);
    if (cached?.probed) return true;
  }
  return false;
}

/**
 * 根据当前选中的模型，同步调整配置项中的 `thought_level`（思考深度）候选项与默认/记忆值。
 *
 * @remarks
 * 优先级严格遵循 Harness 权威事实：
 * 1. 模型 choice 自身携带的 `effortProbed === true`；
 * 2. 模型级本地缓存（{@link lookupCachedModelEffortSpec}）；
 * 3. 若均未探测则保持原配置项不变，绝不伪造固定档位。
 * 当模型被权威确认无可用思考深度（空数组）时，移除 `thought_level` 以隐藏底栏。
 */
export function syncEffortOptionForActiveModel(
  options: readonly SessionConfigOption[],
  scope?: ModelEffortCacheScope | null,
): SessionConfigOption[] {
  if (options.length === 0) return [];
  const modelOpt = options.find((opt) => opt.category === 'model');
  if (!modelOpt) return [...options];

  const activeModelValue =
    (modelOpt.currentValue || '').trim() || modelOpt.choices?.[0]?.value || '';
  if (!activeModelValue) return [...options];

  const activeChoice = findMatchingModelChoice(modelOpt.choices, activeModelValue);
  const lookupModelVal = activeChoice?.value || activeModelValue;
  const cached = scope ? lookupCachedModelEffortSpec(scope, lookupModelVal) : null;

  let resolvedChoices: readonly SessionConfigChoice[] | null = null;
  let resolvedDefault: string | undefined;

  if (activeChoice?.effortProbed) {
    resolvedChoices = sanitizeLeafEffortChoices(activeChoice.effortChoices);
    resolvedDefault =
      activeChoice.defaultEffort !== undefined ? activeChoice.defaultEffort : cached?.defaultEffort;
  } else if (cached?.probed) {
    resolvedChoices = sanitizeLeafEffortChoices(cached.choices);
    resolvedDefault = cached.defaultEffort;
  }

  if (resolvedChoices === null) {
    return [...options];
  }

  const effortIdx = options.findIndex((opt) => opt.category === 'thought_level');
  const existingEffort = effortIdx >= 0 ? options[effortIdx] : undefined;

  if (resolvedChoices.length === 0) {
    if (effortIdx < 0) return [...options];
    return options.filter((_, idx) => idx !== effortIdx);
  }

  const nextCurrentValue = pickEffortValueForModel(resolvedChoices, {
    preferred: cached?.preferredEffort,
    current: existingEffort?.currentValue,
    defaultEffort: resolvedDefault,
  });

  const nextEffortOpt: SessionConfigOption = {
    id: existingEffort?.id || 'thought_level',
    name: existingEffort?.name || defaultConfigOptionLabel('thought_level', 'thought_level'),
    category: 'thought_level',
    kind: 'select',
    currentValue: nextCurrentValue,
    choices: resolvedChoices,
    ...(existingEffort?.sourceLabel ? { sourceLabel: existingEffort.sourceLabel } : {}),
  };

  if (effortIdx >= 0) {
    return options.map((opt, idx) => (idx === effortIdx ? nextEffortOpt : opt));
  }

  const modelIdx = options.findIndex((opt) => opt.category === 'model');
  const next = [...options];
  next.splice(modelIdx + 1, 0, nextEffortOpt);
  return next;
}

function normalizeConfigCategory(rawCategory: string | undefined, optionId: string): SessionConfigCategory {
  const cat = (rawCategory || '').trim().toLowerCase();
  const idLower = optionId.trim().toLowerCase();

  if (cat === 'model') return 'model';
  if (cat === 'thought_level' || cat === 'thinking' || cat === 'reasoning_effort' || cat === 'effort') {
    return 'thought_level';
  }
  if (cat === 'speed') return 'speed';
  if (cat === 'mode') return 'mode';

  if (idLower === 'model') return 'model';
  if (idLower === 'thought_level' || idLower === 'effort' || idLower === 'reasoning_effort') {
    return 'thought_level';
  }
  if (idLower === 'speed') return 'speed';
  if (idLower === 'mode' || idLower === 'permission_mode') return 'mode';
  return '_custom';
}

function defaultConfigOptionLabel(category: SessionConfigCategory, id: string): string {
  switch (category) {
    case 'model':
      return tComposer('catalog.defaultOptModel');
    case 'thought_level':
      return tComposer('catalog.defaultOptThoughtLevel');
    case 'speed':
      return tComposer('catalog.defaultOptSpeed');
    case 'mode':
      return tComposer('catalog.defaultOptMode');
    default:
      return id || tComposer('catalog.defaultOptCustom');
  }
}

// ==============================
// 私有规范化辅助函数
// ==============================

function matchKnownProviderPreset(
  raw: Pick<HarnessInfo__Output, 'id' | 'kind' | 'displayName' | 'isCustom'>,
): KnownProviderPreset | undefined {
  const rawIdLower = (raw.id || '').trim().toLowerCase();
  const idHyphen = rawIdLower.replace(/_/g, '-');
  const nameLower = (raw.displayName || '').trim().toLowerCase();
  const kindStr = String(raw.kind ?? '').toUpperCase();

  if (rawIdLower.startsWith('custom:') || raw.isCustom) {
    return undefined;
  }

  for (const preset of KNOWN_PROVIDER_PRESETS) {
    if (
      idHyphen === preset.providerId ||
      preset.aliases?.some((alias) => alias.toLowerCase() === idHyphen)
    ) {
      return preset;
    }
  }

  for (const preset of KNOWN_PROVIDER_PRESETS) {
    if (idHyphen && idHyphen.includes(preset.providerId)) {
      return preset;
    }
    if (nameLower && nameLower.includes(preset.displayName.toLowerCase())) {
      return preset;
    }
  }

  switch (kindStr) {
    case 'HARNESS_KIND_BAMBOO':
    case '1':
      return KNOWN_PROVIDER_PRESETS.find((p) => p.providerId === 'bamboo');
    case 'HARNESS_KIND_ANTIGRAVITY':
    case '3':
      return KNOWN_PROVIDER_PRESETS.find((p) => p.providerId === 'antigravity');
    case 'HARNESS_KIND_PI':
    case '4':
      return KNOWN_PROVIDER_PRESETS.find((p) => p.providerId === 'pi');
    case 'HARNESS_KIND_CLAUDE_CODE':
    case '5':
      return KNOWN_PROVIDER_PRESETS.find((p) => p.providerId === 'claude-code');
    case 'HARNESS_KIND_CODEX':
    case '6':
      return KNOWN_PROVIDER_PRESETS.find((p) => p.providerId === 'codex');
    default:
      return undefined;
  }
}

function normalizeProviderId(
  raw: HarnessInfo__Output,
  preset?: KnownProviderPreset,
): string {
  const rawId = (raw.id || '').trim().toLowerCase();
  if (rawId && !BARE_ACP_IDS.has(rawId)) {
    if (rawId === 'claude_code') return 'claude-code';
    return rawId;
  }
  if (preset) return preset.providerId;
  const cleaned = (raw.displayName || String(raw.kind))
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9:_-]+/g, '-');
  return cleaned || 'custom-provider';
}

function resolveProviderAuthStatus(raw: HarnessInfo__Output): ProviderAuthStatus {
  const installState = String(raw.installState ?? '').toUpperCase();
  if (
    installState === 'HARNESS_INSTALL_STATE_NOT_INSTALLED' ||
    installState === 'HARNESS_INSTALL_STATE_DISABLED'
  ) {
    return 'unavailable';
  }
  const authState = String(raw.authState ?? '').toUpperCase();
  if (authState === 'HARNESS_AUTH_STATE_REQUIRED') {
    return 'auth_required';
  }
  const reason = (raw.unavailableReason || '').trim();
  if (reason && AUTH_REQUIRED_PATTERN.test(reason)) {
    return 'auth_required';
  }
  return raw.available ? 'ready' : 'unavailable';
}

function cleanDisplayName(rawName: string, presetName?: string): string {
  const trimmed = (rawName || '').trim();
  if (!trimmed) return presetName || '';
  if (trimmed === 'BambooHarness') return 'Bamboo';
  return trimmed;
}

function inferTransportLabel(kind: HarnessKind | string | number): string {
  const upper = String(kind ?? '').toUpperCase();
  if (upper === 'HARNESS_KIND_BAMBOO' || upper === '1') return 'native';
  if (upper === 'HARNESS_KIND_ACP' || upper === '2') return 'acp';
  if (upper === 'HARNESS_KIND_ANTIGRAVITY' || upper === '3') return 'acp';
  if (upper === 'HARNESS_KIND_PI' || upper === '4') return 'pi-rpc';
  if (upper === 'HARNESS_KIND_CLAUDE_CODE' || upper === '5') return 'stream-json';
  if (upper === 'HARNESS_KIND_CODEX' || upper === '6') return 'app-server';
  return 'acp';
}

function normalizeHarnessKind(
  rawKind: HarnessKind | string | number | undefined,
  fallback?: HarnessKind,
): HarnessKind {
  if (typeof rawKind === 'string' && rawKind.startsWith('HARNESS_KIND_')) {
    return rawKind as HarnessKind;
  }
  switch (rawKind) {
    case 1:
      return 'HARNESS_KIND_BAMBOO';
    case 2:
      return 'HARNESS_KIND_ACP';
    case 3:
      return 'HARNESS_KIND_ANTIGRAVITY';
    case 4:
      return 'HARNESS_KIND_PI';
    case 5:
      return 'HARNESS_KIND_CLAUDE_CODE';
    case 6:
      return 'HARNESS_KIND_CODEX';
    default:
      return fallback ?? 'HARNESS_KIND_BAMBOO';
  }
}

function mergeObservedHarnessCapabilities(
  sessionCaps: HarnessCapabilities__Output | null | undefined,
  warmedCaps: HarnessCapabilities__Output | null | undefined,
  probeCaps: HarnessCapabilities__Output | null | undefined,
): HarnessCapabilities__Output | null | undefined {
  const base = sessionCaps ?? warmedCaps ?? probeCaps;
  if (!base) return base;
  const resolvedPromptImg =
    (sessionCaps?.promptImageCapability &&
    sessionCaps.promptImageCapability !== 'PROMPT_IMAGE_CAPABILITY_UNSPECIFIED'
      ? sessionCaps.promptImageCapability
      : undefined) ??
    (warmedCaps?.promptImageCapability &&
    warmedCaps.promptImageCapability !== 'PROMPT_IMAGE_CAPABILITY_UNSPECIFIED'
      ? warmedCaps.promptImageCapability
      : undefined) ??
    (probeCaps?.promptImageCapability &&
    probeCaps.promptImageCapability !== 'PROMPT_IMAGE_CAPABILITY_UNSPECIFIED'
      ? probeCaps.promptImageCapability
      : undefined) ??
    base.promptImageCapability;
  if (resolvedPromptImg === base.promptImageCapability) {
    return base;
  }
  return {
    ...base,
    promptImageCapability: resolvedPromptImg,
  };
}

function normalizeCapabilities(
  raw: HarnessCapabilities__Output | null | undefined,
  defaults: Partial<ProviderCapabilityFlags> | undefined,
  usesCoreModelCatalog: boolean,
  harnessKind?: HarnessKind,
): ProviderCapabilityFlags {
  const rawPromptImgCap = raw?.promptImageCapability;
  const supportsMultimodalImage =
    rawPromptImgCap === 'PROMPT_IMAGE_CAPABILITY_SUPPORTED'
      ? true
      : rawPromptImgCap === 'PROMPT_IMAGE_CAPABILITY_UNSUPPORTED'
        ? false
        : Boolean(
            defaults?.supportsMultimodalImage ??
              (usesCoreModelCatalog || harnessKind === 'HARNESS_KIND_ACP'),
          );
  return {
    supportsModelCatalog: usesCoreModelCatalog || Boolean(defaults?.supportsModelCatalog),
    supportsDynamicConfig: Boolean(defaults?.supportsDynamicConfig ?? true),
    supportsPlan: Boolean(defaults?.supportsPlan ?? usesCoreModelCatalog),
    supportsElicitation: Boolean(defaults?.supportsElicitation ?? false),
    supportsMultimodalImage,
    supportsSlashCommands: Boolean(defaults?.supportsSlashCommands ?? usesCoreModelCatalog),
    supportsSteer: raw ? Boolean(raw.supportsSteer) : Boolean(defaults?.supportsSteer),
    supportsFollowUp: raw ? Boolean(raw.supportsFollowUp) : Boolean(defaults?.supportsFollowUp),
    supportsCheckpointUndo: raw
      ? Boolean(raw.supportsCheckpointUndo)
      : Boolean(defaults?.supportsCheckpointUndo),
    supportsSessionResume: raw
      ? Boolean(raw.supportsSessionResume)
      : Boolean(defaults?.supportsSessionResume),
    supportsStreaming: raw ? Boolean(raw.supportsStreaming) : Boolean(defaults?.supportsStreaming ?? true),
    supportsToolApproval: raw
      ? Boolean(raw.supportsToolApproval)
      : Boolean(defaults?.supportsToolApproval),
    supportsSkillIsolation: raw
      ? Boolean(raw.supportsSkillIsolation)
      : Boolean(defaults?.supportsSkillIsolation),
    supportsMcpOverride: raw
      ? Boolean(raw.supportsMcpOverride)
      : Boolean(defaults?.supportsMcpOverride),
    supportsSessionFork: raw
      ? Boolean(raw.supportsSessionFork)
      : Boolean(defaults?.supportsSessionFork),
    supportsConversationRollback: raw
      ? Boolean(raw.supportsConversationRollback)
      : Boolean(defaults?.supportsConversationRollback),
  };
}

/**
 * 输入舱图片输入能力的双层裁决状态（BUG 0206）。
 *
 * - `'supported'`：允许粘贴并以多模态图片透传发送；
 * - `'provider_unsupported'`：当前智能体/协议通道不支持图片透传（硬门禁：提交时本机路径降级路径链接、纯内存图阻断）；
 * - `'model_unsupported'`：通道支持图片透传，但当前模型在目录中声明的 `inputModalities` 不含 `image`
 *   （软提示：粘贴与附件托盘温和提示，不硬拦提交以防误杀自定义/覆写多模态模型）。
 */
export type ComposerImageSupportStatus =
  | 'supported'
  | 'provider_unsupported'
  | 'model_unsupported';

/**
 * 输入舱图片输入能力的双层裁决结果。
 */
export interface ComposerImageSupportEvaluation {
  readonly status: ComposerImageSupportStatus;
  readonly providerSupportsImage: boolean;
  readonly modelLabel?: string;
}

/**
 * 综合 Provider 通道能力（硬门禁）与当前选中模型目录模态（软提示）裁决图片输入交互状态（BUG 0206）。
 */
export function evaluateComposerImageSupport(params: {
  readonly providerSupportsImage: boolean;
  readonly activeModelMetadata?: Pick<
    ResolvedModelDisplayMeta,
    'displayName' | 'modelId' | 'inputModalities'
  > | null;
}): ComposerImageSupportEvaluation {
  if (!params.providerSupportsImage) {
    return {
      status: 'provider_unsupported',
      providerSupportsImage: false,
    };
  }
  const meta = params.activeModelMetadata;
  const inputs = meta?.inputModalities ?? [];
  if (
    inputs.length > 0 &&
    !inputs.some((modality) => modality.trim().toLowerCase() === 'image')
  ) {
    return {
      status: 'model_unsupported',
      providerSupportsImage: true,
      modelLabel: (meta?.displayName || meta?.modelId || '').trim() || undefined,
    };
  }
  return {
    status: 'supported',
    providerSupportsImage: true,
  };
}

/** 将思考深度别名归一化并完整保留 7 档原值（`off` / `minimal` / `low` / `medium` / `high` / `xhigh` / `max`）。 */
export function normalizeThinkingLevel(raw?: string): string {
  const lower = (raw || '').trim().toLowerCase();
  if (!lower) return '';
  if (lower === 'none' || lower === 'off') return 'off';
  if (lower === 'minimal' || lower === 'low' || lower === 'medium' || lower === 'high' || lower === 'xhigh' || lower === 'max') {
    return lower;
  }
  if (lower === 'standard' || lower === 'balanced') return 'medium';
  if (lower === 'deep') return 'high';
  if (lower === 'maximum' || lower === 'extra_high' || lower === 'extra-high') return 'xhigh';
  return lower;
}

// ==============================
// 模型上下文与能力元信息解析助手（对接 ConfigService.ResolveModelMetadata）
// ==============================

/**
 * 安全解析正整数 Token 数值（支持 Proto3 `int64/uint64` 字符串与数字）。
 */
export function parseModelTokenCount(raw?: string | number | null): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  }
  const n = Number.parseInt(String(raw ?? '').trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * 将上下文窗口 Token 上限格式化为简洁徽标文本（如 `'1M'`、`'200K'`、`'128K'`）。
 */
export function formatContextBadgeText(tokens?: number): string {
  if (!tokens || !Number.isFinite(tokens) || tokens <= 0) return '';
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    const rounded = Number(millions.toFixed(1));
    return `${rounded}M`;
  }
  if (tokens >= 1000) {
    return `${Math.round(tokens / 1000)}K`;
  }
  return String(Math.round(tokens));
}

function buildCapabilitySummaryTags(model: {
  readonly inputModalities?: readonly string[];
  readonly attachment?: boolean;
  readonly reasoning?: boolean;
}): string[] {
  const tags: string[] = [];
  if (model.reasoning) {
    tags.push(tComposer('catalog.capReasoning'));
  }
  const inputs = model.inputModalities ?? [];
  if (inputs.some((m) => m.toLowerCase() === 'image')) {
    tags.push(tComposer('catalog.capVision'));
  }
  if (model.attachment || inputs.some((m) => m.toLowerCase() === 'pdf')) {
    tags.push(tComposer('catalog.capAttachment'));
  }
  return tags;
}

function buildChoiceFromModelDef(params: {
  readonly value: string;
  readonly label: string;
  readonly providerId?: string;
  readonly providerDisplayName?: string;
  readonly existingMeta?: string;
  readonly model: ModelDefinition__Output;
}): SessionConfigChoice {
  const { value, label, providerId, providerDisplayName, existingMeta, model } = params;
  const ctxNum = parseModelTokenCount(model.contextWindow);
  const maxOut = parseModelTokenCount(model.maxTokens);
  const inputLimit = parseModelTokenCount(model.inputLimit);
  const badge = formatContextBadgeText(ctxNum);
  const ctxLabel = badge ? tComposer('catalog.contextSuffix', { badge }) : '';
  const inputModalities = model.input ?? [];
  const outputModalities = model.output ?? [];
  const capTags = buildCapabilitySummaryTags({
    inputModalities,
    attachment: Boolean(model.attachment),
    reasoning: Boolean(model.reasoning),
  });
  const providerLabel = (providerDisplayName || '').trim() || providerId;
  const baseSubtitle =
    existingMeta && !/^\s*\d+(?:\.\d+)?\s*[KM]\b/i.test(existingMeta)
      ? existingMeta
      : [providerLabel, ...capTags].filter(Boolean).join(' · ');
  const metaParts = [ctxLabel, baseSubtitle].filter(Boolean);

  return {
    value,
    label: label || model.name || value,
    meta: metaParts.join(' · ') || existingMeta || undefined,
    ...(providerId ? { providerId } : {}),
    ...(ctxNum > 0 ? { contextWindow: ctxNum } : {}),
    ...(maxOut > 0 ? { maxOutputTokens: maxOut } : {}),
    ...(inputLimit > 0 ? { inputLimit } : {}),
    ...(model.reasoning ? { reasoning: true } : {}),
    ...(model.reasoningEfforts?.length ? { reasoningEfforts: model.reasoningEfforts } : {}),
    ...(model.attachment ? { attachment: true } : {}),
    ...(model.toolCall ? { toolCall: true } : {}),
    ...(model.structuredOutput ? { structuredOutput: true } : {}),
    ...(inputModalities.length > 0 ? { inputModalities } : {}),
    ...(outputModalities.length > 0 ? { outputModalities } : {}),
    ...(model.canonicalId ? { canonicalId: model.canonicalId } : {}),
    ...(model.matchSource ? { matchSource: model.matchSource } : {}),
    ...(model.catalogRef ? { catalogRef: model.catalogRef } : {}),
  };
}

/**
 * 构建统一的模型元信息缓存查找键（`provider::model` 小写形式；缺省 provider 时为 `::model`）。
 */
export function buildModelLookupKey(
  providerId?: string | null,
  modelId?: string | null,
): string {
  const rawModel = (modelId ?? '').trim();
  if (!rawModel) return '';
  const split = splitCompositeModelValue(rawModel);
  const cleanProvider = (providerId || split.modelProvider || '').trim().toLowerCase();
  const cleanModel = (split.modelId ?? '').trim().toLowerCase();
  if (!cleanModel) return '';
  return `${cleanProvider}::${cleanModel}`;
}

/**
 * Google Antigravity 渠道对 Google/Gemini 系模型施加的实际上下文窗口上限（512K = `524,288` Token）。
 *
 * @remarks
 * 底层 Gemini 模型原生上下文为 1M（`1,048,576`），但在 Antigravity 渠道下受平台约束上限为 512K；
 * Claude 等非 Google 模型及其他直连渠道不受此约束。
 */
export const ANTIGRAVITY_GOOGLE_MAX_CONTEXT_WINDOW = 512 * 1024;

const NON_GOOGLE_FAMILY_TOKENS = new Set([
  'claude',
  'anthropic',
  'sonnet',
  'opus',
  'haiku',
  'fable',
  'gpt',
  'chatgpt',
  'o1',
  'o3',
  'o4',
  'openai',
  'grok',
  'deepseek',
  'qwen',
  'qwq',
  'llama',
  'glm',
  'chatglm',
  'kimi',
  'moonshot',
  'minimax',
  'abab',
  'mistral',
  'mixtral',
  'codestral',
  'pixtral',
  'doubao',
  'ernie',
  'hunyuan',
  'command',
]);

const ANTIGRAVITY_GOOGLE_TOKENS = new Set([
  'gemini',
  'gemma',
  'google',
  'orchestrator',
  'neon',
  'carbon',
  'helium',
  'hydrogen',
  'argon',
]);

/**
 * 判断 `(providerId, modelId, matchedProvider)` 是否属于 Antigravity 渠道下的 Google 模型
 * （显式排除 Claude / Anthropic 及其他非 Google 模型）。
 */
export function isAntigravityGoogleModel(
  providerId?: string | null,
  modelId?: string | null,
  matchedProvider?: string | null,
): boolean {
  if ((providerId ?? '').trim().toLowerCase() !== 'antigravity') {
    return false;
  }
  let raw = (modelId ?? '').trim();
  if (!raw) return false;
  const sep = raw.indexOf('::');
  if (sep > 0 && sep < raw.length - 2) {
    raw = raw.slice(sep + 2).trim();
  }
  const low = raw.toLowerCase();
  let vendorPrefix = '';
  let modelPart = low;
  const slash = low.indexOf('/');
  if (slash > 0 && slash < low.length - 1) {
    vendorPrefix = low.slice(0, slash).trim();
    modelPart = low.slice(slash + 1).trim();
  }
  if (
    vendorPrefix &&
    !['google', 'google-vertex', 'google-ai', 'google_ai', 'vertex', 'antigravity', 'gemini'].includes(
      vendorPrefix,
    )
  ) {
    return false;
  }
  const tokens = modelPart.split(/[^a-z0-9]+/).filter(Boolean);
  let hasGoogleToken = false;
  for (const tok of tokens) {
    if (NON_GOOGLE_FAMILY_TOKENS.has(tok)) {
      return false;
    }
    if (ANTIGRAVITY_GOOGLE_TOKENS.has(tok)) {
      hasGoogleToken = true;
    }
  }
  if (hasGoogleToken) return true;
  if (['google', 'google-vertex', 'google-ai', 'google_ai', 'vertex', 'gemini'].includes(vendorPrefix)) {
    return true;
  }
  const normMatched = (matchedProvider ?? '').trim().toLowerCase();
  return normMatched === 'google' || normMatched === 'google-vertex';
}

/**
 * 对 Antigravity 渠道下的 Google 模型施加 512K 上限收敛（保留用户 `explicit` 手动覆写）。
 */
export function clampAntigravityGoogleContextWindow(
  tokens: number,
  options: {
    readonly providerId?: string | null;
    readonly modelId?: string | null;
    readonly matchedProvider?: string | null;
    readonly matchSource?: string | null;
  },
): number {
  if (!Number.isFinite(tokens) || tokens <= ANTIGRAVITY_GOOGLE_MAX_CONTEXT_WINDOW) {
    return tokens;
  }
  if ((options.matchSource ?? '').trim() === 'explicit') {
    return tokens;
  }
  if (
    isAntigravityGoogleModel(
      options.providerId,
      options.modelId,
      options.matchedProvider,
    )
  ) {
    return ANTIGRAVITY_GOOGLE_MAX_CONTEXT_WINDOW;
  }
  return tokens;
}

const AUTHORITATIVE_MATCH_SOURCES = new Set([
  'explicit',
  'native_codex',
  'catalog_ref',
  'catalog_ref_cached',
]);

function normalizeQueryAccountId(raw?: string | null): string {
  const clean = (raw ?? '').trim();
  if (!clean || clean.toLowerCase() === 'default') return '';
  return clean;
}

function lookupResolvedMetadata(
  resolvedByKey: ReadonlyMap<string, ResolvedModelMetadata__Output> | undefined,
  providerId?: string | null,
  modelId?: string | null,
  options?: {
    readonly accountId?: string | null;
    readonly includeUnmatched?: boolean;
  },
): ResolvedModelMetadata__Output | undefined {
  if (!resolvedByKey || resolvedByKey.size === 0 || !modelId?.trim()) {
    return undefined;
  }
  const includeUnmatched = Boolean(options?.includeUnmatched);
  const isAcceptable = (
    entry: ResolvedModelMetadata__Output | undefined,
  ): entry is ResolvedModelMetadata__Output => {
    if (!entry) return false;
    if (entry.matched && entry.model) return true;
    return includeUnmatched;
  };

  // 1. 优先按带账号作用域的精确键查找，防止同引擎多账号缓存串台（design/0069）。
  const scopedKey = buildScopedModelCacheKey(providerId, modelId, options?.accountId);
  if (scopedKey && resolvedByKey.has(scopedKey)) {
    const scoped = resolvedByKey.get(scopedKey);
    if (isAcceptable(scoped)) return scoped;
  }

  // 2. 其次按常规 provider::model 键查找。
  const exactKey = buildModelLookupKey(providerId, modelId);
  if (exactKey && exactKey !== scopedKey && resolvedByKey.has(exactKey)) {
    const exact = resolvedByKey.get(exactKey);
    if (isAcceptable(exact)) return exact;
  }

  // 3. 兼容未提供 provider 的全局键查找。
  const bareKey = buildModelLookupKey('', modelId);
  if (bareKey && resolvedByKey.has(bareKey)) {
    const bare = resolvedByKey.get(bareKey);
    if (isAcceptable(bare)) return bare;
  }

  // 4. 按同 provider 或 matchedProvider 做受控回退，避免跨引擎误命中。
  const targetBare = (splitCompositeModelValue(modelId).modelId ?? '').trim().toLowerCase();
  const targetProvider = (providerId ?? '').trim().toLowerCase();
  let unmatchedFallback: ResolvedModelMetadata__Output | undefined;
  for (const item of resolvedByKey.values()) {
    const itemModelBare = (splitCompositeModelValue(item.queryModelId).modelId ?? '')
      .trim()
      .toLowerCase();
    if (!itemModelBare || itemModelBare !== targetBare) continue;
    const itemProvider = (item.queryProviderId || '').trim().toLowerCase();
    const matchedProv = (item.matchedProvider || '').trim().toLowerCase();
    if (item.matched && item.model) {
      if (
        !targetProvider ||
        !itemProvider ||
        itemProvider === targetProvider ||
        matchedProv === targetProvider
      ) {
        return item;
      }
    } else if (includeUnmatched && !unmatchedFallback) {
      if (!targetProvider || !itemProvider || itemProvider === targetProvider) {
        unmatchedFallback = item;
      }
    }
  }
  return unmatchedFallback;
}

/**
 * 从当前配置项与会话模型标识中收集需要向服务端目录批量查询的模型清单（支持携带多账号 `accountId` 作用域）。
 */
export function collectModelMetadataQueries(
  options: readonly SessionConfigOption[],
  fallbackProviderId?: string | null,
  extra?: {
    readonly providerId?: string | null;
    readonly modelId?: string | null;
    readonly accountId?: string | null;
  } | null,
  accountId?: string | null,
): ModelMetadataQueryInput[] {
  const seen = new Set<string>();
  const queries: ModelMetadataQueryInput[] = [];
  const cleanAccountId = normalizeQueryAccountId(extra?.accountId ?? accountId);

  const pushQuery = (providerId?: string | null, modelId?: string | null) => {
    const rawModel = (modelId ?? '').trim();
    if (!rawModel) return;
    const split = splitCompositeModelValue(rawModel);
    const resolvedProvider = (providerId || split.modelProvider || fallbackProviderId || '').trim();
    const resolvedModel = (split.modelId ?? '').trim();
    if (!resolvedModel) return;
    const dedupeKey = cleanAccountId
      ? `${resolvedProvider.toLowerCase()}::${resolvedModel.toLowerCase()}@@${cleanAccountId.toLowerCase()}`
      : `${resolvedProvider.toLowerCase()}::${resolvedModel.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    queries.push({
      ...(resolvedProvider ? { providerId: resolvedProvider } : {}),
      modelId: resolvedModel,
      ...(cleanAccountId ? { accountId: cleanAccountId } : {}),
    });
  };

  for (const opt of options) {
    if (opt.category !== 'model') continue;
    if (opt.currentValue) {
      pushQuery(undefined, opt.currentValue);
    }
    for (const choice of opt.choices ?? []) {
      pushQuery(choice.providerId, choice.value);
    }
  }
  if (extra?.modelId) {
    pushQuery(extra.providerId, extra.modelId);
  }
  return queries;
}

/**
 * 将建会前预热探测返回的最新配置项与本地已有草稿选择无损合并。
 *
 * @remarks
 * - 始终采用 `freshOptions` 的最新候选项列表（模型列表、可用 Effort 与模式）；
 * - 若 `previousOptions` 中某个同类别/同 ID 选项的当前值依然在 `freshOptions` 合法候选中，
 *   保留用户的历史偏好值，避免后台刷新把用户已选好的模型或思考深度重置跳回默认。
 */
export function mergeWarmedConfigOptions(
  freshOptions: readonly SessionConfigOption[],
  previousOptions?: readonly SessionConfigOption[] | null,
): SessionConfigOption[] {
  if (!previousOptions || previousOptions.length === 0) {
    return [...freshOptions];
  }
  const withPreservedEfforts = preserveModelChoiceEffortMetadata(freshOptions, previousOptions);
  return withPreservedEfforts.map((fresh) => {
    const prev =
      previousOptions.find((item) => item.id === fresh.id) ??
      previousOptions.find((item) => item.category === fresh.category);
    if (!prev) return fresh;
    if (fresh.kind === 'boolean') {
      return { ...fresh, currentBool: prev.currentBool ?? fresh.currentBool };
    }
    if (prev.currentValue === undefined) return fresh;
    const prevVal = prev.currentValue.trim();
    if (!fresh.choices || fresh.choices.length === 0) {
      return fresh;
    }
    if (prevVal === '') {
      if (hasExplicitEmptyChoice(fresh.choices)) {
        return { ...fresh, currentValue: '' };
      }
      return fresh;
    }
    if (fresh.choices.some((choice) => choice.value === prevVal)) {
      return { ...fresh, currentValue: prevVal };
    }
    return fresh;
  });
}

/** Pi 历史会话可能只记录当前模型；仅补候选，不借用预热会话的选中值或其他配置。 */
export function restorePiModelChoices(
  options: readonly SessionConfigOption[],
  catalog: readonly SessionConfigOption[],
): readonly SessionConfigOption[] {
  const model = options.find((opt) => opt.category === 'model');
  const source = catalog.find((opt) => opt.category === 'model');
  if (!source?.choices?.length) return options;
  if (!model) return [{ ...source, currentValue: '' }, ...options];
  const existing = model.choices ?? [];
  if (existing.length > 1) return options;
  const missing = source.choices.filter((c) => !existing.some((item) => item.value === c.value));
  if (!missing.length) return options;
  return options.map((opt) =>
    opt === model ? { ...model, choices: [...existing, ...missing] } : opt,
  );
}

/**
 * 将对话态已有 Bamboo 会话的配置项与最新节点 `configSummary` 构建的实时模型目录合并。
 *
 * @remarks
 * - 模型候选项始终取 `liveCatalogOptions` 的最新全量目录，保证在设置中新增服务商或模型后，
 *   正在进行的对话也能立即看到并热切新模型；
 * - 严格保留会话当前已绑定的 `currentValue`（或 `boundModelProvider/boundModelId`），
 *   若历史已绑定模型不在最新目录中则置顶保留该绑定项，绝不用节点全局默认模型静默覆盖已有会话（H04）。
 */
export function mergeBambooChatConfigOptions(
  sessionOptions: readonly SessionConfigOption[],
  liveCatalogOptions: readonly SessionConfigOption[],
  boundModelProvider?: string | null,
  boundModelId?: string | null,
): SessionConfigOption[] {
  const liveModel = liveCatalogOptions.find((opt) => opt.category === 'model');
  const base = sessionOptions.length ? [...sessionOptions] : [...liveCatalogOptions];
  const sessionModel = base.find((opt) => opt.category === 'model');
  const choices = [...(liveModel?.choices ?? [])];
  const modelId = boundModelId?.trim();
  const provider = boundModelProvider?.trim();
  let currentValue = sessionModel?.currentValue ?? '';
  if (modelId) {
    // 模型原值可能以服务商名称开头，不能因目录变化把 foo/foo-model 改为 foo-model。
    const exact = provider ? `${provider}::${modelId}` : modelId;
    const matches = choices.filter((choice) => {
      const pair = splitCompositeModelValue(choice.value);
      return pair.modelId === modelId && (!provider || pair.modelProvider === provider);
    });
    currentValue = matches.length === 1 ? matches[0]!.value : exact;
  }
  if (currentValue && !choices.some((choice) => choice.value === currentValue)) {
    const pair = splitCompositeModelValue(currentValue);
    choices.unshift({
      value: currentValue,
      label: tComposer('catalog.unavailableModelSuffix', { model: pair.modelId || currentValue }),
      providerId: pair.modelProvider,
      meta: tComposer('catalog.unavailableModelMeta'),
    });
  }
  if (!sessionModel && !liveModel && !currentValue) return base;
  const model: SessionConfigOption = {
    id: 'model', name: tComposer('catalog.optModel'), kind: 'select', category: 'model',
    ...(sessionModel ?? liveModel), currentValue, choices,
  };
  return sessionModel ? base.map((opt) => opt === sessionModel ? model : opt) : [model, ...base];
}

/**
 * 解析当前生效的 `thought_level`（Effort）配置项并在候选列表缺失时进行一致性兜底。
 *
 * @remarks
 * - 若 `thought_level` 项存在但 `choices` 为空，优先采用当前选中模型经服务端目录解析出的
 *   `reasoningEfforts` 补齐选项；若仍为空且存在 `currentValue`，至少保留当前值项，
 *   确保触发胶囊与弹出面板底栏 Effort 栏语义一致；
 * - 若 `choices` 非空但未包含当前生效值 `currentValue`，自动补入该值以避免选中态缺失。
 */
export function resolveEffectiveEffortOption(
  options: readonly SessionConfigOption[],
): SessionConfigOption | null {
  const effortOpt = options.find((o) => o.category === 'thought_level') ?? null;
  const modelOpt = options.find((o) => o.category === 'model');
  const activeModelChoice =
    modelOpt?.choices?.find((c) => c.value === modelOpt.currentValue) ?? modelOpt?.choices?.[0];

  // 若 Harness 已权威探测该模型，严格以 Harness 探测结果为准，严禁借用 models.dev 或旧模型档位覆盖。
  if (activeModelChoice?.effortProbed) {
    const probedChoices = sanitizeLeafEffortChoices(activeModelChoice.effortChoices);
    if (probedChoices.length === 0) {
      return null;
    }
    const nextCurrent = pickEffortValueForModel(probedChoices, {
      current: effortOpt?.currentValue,
      defaultEffort: activeModelChoice.defaultEffort,
    });
    return {
      id: effortOpt?.id || 'thought_level',
      name: effortOpt?.name || defaultConfigOptionLabel('thought_level', 'thought_level'),
      category: 'thought_level',
      kind: 'select',
      currentValue: nextCurrent,
      choices: probedChoices,
      ...(effortOpt?.sourceLabel ? { sourceLabel: effortOpt.sourceLabel } : {}),
    };
  }

  if (!effortOpt) return null;

  const currentVal = (effortOpt.currentValue ?? '').trim();
  const existingChoices = effortOpt.choices ?? [];

  if (existingChoices.length > 0) {
    if (!currentVal || existingChoices.some((c) => c.value === currentVal)) {
      return effortOpt;
    }
    return {
      ...effortOpt,
      choices: [
        ...existingChoices,
        {
          value: currentVal,
          label: formatEffortTriggerLabel(currentVal) || currentVal,
        },
      ],
    };
  }

  const rawEfforts = (activeModelChoice?.reasoningEfforts ?? [])
    .map((item) => item.trim())
    .filter(Boolean);

  const fallbackValues: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawEfforts) {
    if (!seen.has(raw)) {
      seen.add(raw);
      fallbackValues.push(raw);
    }
  }
  if (currentVal && !seen.has(currentVal)) {
    seen.add(currentVal);
    fallbackValues.push(currentVal);
  }
  if (fallbackValues.length === 0) {
    return effortOpt;
  }

  return {
    ...effortOpt,
    choices: fallbackValues.map((value) => ({
      value,
      label: formatEffortTriggerLabel(value) || value,
    })),
  };
}

/**
 * 使用守护进程返回的 `ResolveModelMetadata` 结果非破坏性补全配置项中的上下文窗与能力字段。
 */
export function enrichConfigOptionsWithResolvedMetadata(
  options: readonly SessionConfigOption[],
  resolvedByKey: ReadonlyMap<string, ResolvedModelMetadata__Output>,
  fallbackProviderId?: string | null,
  accountId?: string | null,
): SessionConfigOption[] {
  if (options.length === 0 || resolvedByKey.size === 0) {
    return [...options];
  }
  let changed = false;
  const nextOptions = options.map((opt) => {
    if (opt.category !== 'model' || !opt.choices || opt.choices.length === 0) {
      return opt;
    }
    let optChanged = false;
    const nextChoices = opt.choices.map((choice) => {
      const split = splitCompositeModelValue(choice.value);
      const prov = choice.providerId || split.modelProvider || fallbackProviderId || '';
      const resolved = lookupResolvedMetadata(resolvedByKey, prov, split.modelId || choice.value, {
        accountId,
      });
      if (!resolved?.matched || !resolved.model) return choice;

      const resolvedMatchSource = resolved.matchSource || resolved.model.matchSource || '';
      const resolvedCatalogRef = resolved.catalogRef || resolved.model.catalogRef || '';
      const rawResolvedCtx = parseModelTokenCount(resolved.model.contextWindow);
      const clampedResolvedCtx = clampAntigravityGoogleContextWindow(rawResolvedCtx, {
        providerId: fallbackProviderId || prov,
        modelId: split.modelId || choice.value,
        matchedProvider: resolved.matchedProvider || prov,
        matchSource: choice.matchSource || resolvedMatchSource,
      });
      const effectiveModel =
        clampedResolvedCtx !== rawResolvedCtx
          ? { ...resolved.model, contextWindow: String(clampedResolvedCtx) }
          : resolved.model;

      const enriched = buildChoiceFromModelDef({
        value: choice.value,
        label: choice.label,
        providerId: choice.providerId || resolved.matchedProvider || undefined,
        existingMeta: choice.meta,
        model: effectiveModel,
      });

      const rawMergedCtx = choice.contextWindow ?? enriched.contextWindow;
      const mergedCtx =
        rawMergedCtx !== undefined
          ? clampAntigravityGoogleContextWindow(rawMergedCtx, {
              providerId: fallbackProviderId || prov,
              modelId: split.modelId || choice.value,
              matchedProvider: resolved.matchedProvider || prov,
              matchSource: choice.matchSource || resolvedMatchSource,
            })
          : undefined;
      const mergedMeta =
        choice.contextWindow && mergedCtx === choice.contextWindow
          ? choice.meta
          : enriched.meta ?? choice.meta;
      const probedReasoningEfforts = choice.effortProbed
        ? (choice.effortChoices ?? []).map((e) => e.value)
        : undefined;
      const mergedReasoningEfforts = choice.effortProbed
        ? probedReasoningEfforts
        : choice.reasoningEfforts ?? enriched.reasoningEfforts;
      if (
        mergedCtx === choice.contextWindow &&
        mergedMeta === choice.meta &&
        (choice.effortProbed || Boolean(choice.reasoningEfforts?.length)) &&
        choice.matchSource === (choice.matchSource || resolvedMatchSource || undefined)
      ) {
        return choice;
      }
      optChanged = true;
      return {
        ...enriched,
        ...choice,
        contextWindow: mergedCtx,
        meta: mergedMeta,
        maxOutputTokens: choice.maxOutputTokens ?? enriched.maxOutputTokens,
        inputLimit: choice.inputLimit ?? enriched.inputLimit,
        reasoning: choice.reasoning ?? enriched.reasoning,
        reasoningEfforts: mergedReasoningEfforts,
        attachment: choice.attachment ?? enriched.attachment,
        toolCall: choice.toolCall ?? enriched.toolCall,
        structuredOutput: choice.structuredOutput ?? enriched.structuredOutput,
        inputModalities: choice.inputModalities ?? enriched.inputModalities,
        outputModalities: choice.outputModalities ?? enriched.outputModalities,
        canonicalId: choice.canonicalId ?? enriched.canonicalId,
        ...(choice.matchSource || resolvedMatchSource
          ? { matchSource: choice.matchSource || resolvedMatchSource }
          : {}),
        ...(choice.catalogRef || resolvedCatalogRef
          ? { catalogRef: choice.catalogRef || resolvedCatalogRef }
          : {}),
      };
    });
    if (!optChanged) return opt;
    changed = true;
    return {
      ...opt,
      choices: nextChoices,
    };
  });

  // 若配置项中已存在 thought_level 但其 choices 为空，利用刚刚补全的模型 reasoningEfforts 同步兜底。
  const resolvedEffort = resolveEffectiveEffortOption(nextOptions);
  if (resolvedEffort) {
    const effortIdx = nextOptions.findIndex((o) => o.category === 'thought_level');
    if (effortIdx >= 0 && nextOptions[effortIdx] !== resolvedEffort) {
      nextOptions[effortIdx] = resolvedEffort;
      changed = true;
    }
  }

  return changed ? nextOptions : [...options];
}

/**
 * 解析当前生效模型的上下文窗口上限、来源标识、候选推荐与能力元信息（优先带账号作用域的精确键，保留未命中项供底栏引导选配）。
 */
export function resolveActiveModelMetadata(params: {
  readonly configOptions?: readonly SessionConfigOption[];
  readonly modelProvider?: string | null;
  readonly modelId?: string | null;
  readonly fallbackProviderId?: string | null;
  readonly accountId?: string | null;
  readonly resolvedByKey?: ReadonlyMap<string, ResolvedModelMetadata__Output>;
}): ResolvedModelDisplayMeta | null {
  const modelOpt = params.configOptions?.find((o) => o.category === 'model');
  const activeChoice =
    modelOpt?.choices?.find((c) => c.value === modelOpt.currentValue) ?? modelOpt?.choices?.[0];
  const rawModelValue = activeChoice?.value || modelOpt?.currentValue || params.modelId || '';
  if (!rawModelValue.trim()) {
    return null;
  }

  const split = splitCompositeModelValue(rawModelValue);
  const providerId =
    activeChoice?.providerId ||
    split.modelProvider ||
    params.modelProvider ||
    params.fallbackProviderId ||
    undefined;
  const bareModelId = split.modelId || rawModelValue.trim();

  const resolved =
    lookupResolvedMetadata(params.resolvedByKey, providerId, bareModelId, {
      accountId: params.accountId,
      includeUnmatched: true,
    }) ??
    (params.fallbackProviderId &&
    params.fallbackProviderId.trim().toLowerCase() !== (providerId ?? '').trim().toLowerCase()
      ? lookupResolvedMetadata(params.resolvedByKey, params.fallbackProviderId, bareModelId, {
          accountId: params.accountId,
          includeUnmatched: true,
        })
      : undefined);

  const resolvedDef = resolved?.matched ? (resolved.model ?? null) : null;
  const resolvedCtx = parseModelTokenCount(resolvedDef?.contextWindow);
  const matchSource = (
    resolved?.matchSource ||
    resolvedDef?.matchSource ||
    activeChoice?.matchSource ||
    ''
  ).trim();
  const catalogRef = (
    resolved?.catalogRef ||
    resolvedDef?.catalogRef ||
    activeChoice?.catalogRef ||
    ''
  ).trim();
  const candidates = resolved?.candidates ?? [];
  const isAuthoritativeResolved =
    Boolean(resolved?.matched) &&
    resolvedCtx > 0 &&
    AUTHORITATIVE_MATCH_SOURCES.has(matchSource);
  const rawContextWindow = isAuthoritativeResolved
    ? resolvedCtx
    : (activeChoice?.contextWindow ?? resolvedCtx);
  const contextWindow = clampAntigravityGoogleContextWindow(rawContextWindow, {
    providerId: params.fallbackProviderId || providerId,
    modelId: bareModelId,
    matchedProvider: resolved?.matchedProvider || providerId,
    matchSource,
  });
  const maxOutputTokens =
    activeChoice?.maxOutputTokens ?? (parseModelTokenCount(resolvedDef?.maxTokens) || undefined);
  const rawInputLimit =
    activeChoice?.inputLimit ?? (parseModelTokenCount(resolvedDef?.inputLimit) || undefined);
  const inputLimit =
    rawInputLimit !== undefined
      ? clampAntigravityGoogleContextWindow(rawInputLimit, {
          providerId: params.fallbackProviderId || providerId,
          modelId: bareModelId,
          matchedProvider: resolved?.matchedProvider || providerId,
          matchSource,
        })
      : undefined;

  if (contextWindow <= 0 && !activeChoice && !resolvedDef && !resolved) {
    return null;
  }

  return {
    modelId: bareModelId,
    providerId,
    displayName: activeChoice?.label || resolvedDef?.name || bareModelId,
    contextWindow,
    maxOutputTokens,
    inputLimit,
    reasoning: Boolean(activeChoice?.reasoning ?? resolvedDef?.reasoning),
    reasoningEfforts: activeChoice?.reasoningEfforts ?? resolvedDef?.reasoningEfforts ?? [],
    attachment: Boolean(activeChoice?.attachment ?? resolvedDef?.attachment),
    toolCall: Boolean(activeChoice?.toolCall ?? resolvedDef?.toolCall),
    structuredOutput: Boolean(activeChoice?.structuredOutput ?? resolvedDef?.structuredOutput),
    inputModalities: activeChoice?.inputModalities ?? resolvedDef?.input ?? [],
    outputModalities: activeChoice?.outputModalities ?? resolvedDef?.output ?? [],
    canonicalId: activeChoice?.canonicalId || resolvedDef?.canonicalId || undefined,
    matchedProvider: resolved?.matchedProvider || providerId,
    matchSource,
    ...(catalogRef ? { catalogRef } : {}),
    ...(candidates.length > 0 ? { candidates } : {}),
    ...(resolvedDef?.name ? { cachedDisplayName: resolvedDef.name } : {}),
  };
}
