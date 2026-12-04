import type {
  GetConfigSummaryResponse__Output,
  HarnessCapabilities__Output,
  HarnessInfo__Output,
  HarnessKind,
  ProviderAuthStatus,
  ProviderCapabilityFlags,
  ProviderDisplayMeta,
  SessionConfigChoice__Output as ProtoSessionConfigChoice__Output,
  SessionConfigOption__Output as ProtoSessionConfigOption__Output,
} from '@shared/types/index';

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
  /** 是否使用 VerdorDaemon 内置 `models.json` 核心模型目录。 */
  readonly usesCoreModelCatalog: boolean;
  /** 建会前预探或建会后水合得到的动态配置项；为空时诚实显示「建会后水合」。 */
  readonly configOptions: readonly SessionConfigOption[];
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
  readonly displayName: string;
  readonly transportLabel: string;
  readonly harnessKind: HarnessKind;
  readonly usesCoreModelCatalog: boolean;
  readonly summary: string;
  readonly defaults: Partial<ProviderCapabilityFlags>;
}

const KNOWN_PROVIDER_PRESETS: readonly KnownProviderPreset[] = [
  {
    providerId: 'bamboo',
    displayName: 'Bamboo',
    transportLabel: 'native',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    usesCoreModelCatalog: true,
    summary: '幽篁内置智能体 · 支持运行中即时纠偏、任务排队与检查点回退',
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
    summary: 'Google Antigravity 智能体 · 支持执行计划、表单确认与图片输入',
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
    summary: 'Pi 编程智能体 · 支持运行中即时纠偏与任务排队',
    defaults: {
      supportsDynamicConfig: true,
      supportsMultimodalImage: true,
      supportsSlashCommands: true,
      supportsSteer: true,
      supportsFollowUp: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'claude-code',
    displayName: 'Claude Code',
    transportLabel: 'stream-json',
    harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
    usesCoreModelCatalog: false,
    summary: 'Claude Code · 支持执行计划与工具权限审批',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsMultimodalImage: true,
      supportsSlashCommands: true,
      supportsStreaming: true,
      supportsToolApproval: true,
    },
  },
  {
    providerId: 'codex',
    displayName: 'Codex',
    transportLabel: 'app-server',
    harnessKind: 'HARNESS_KIND_CODEX',
    usesCoreModelCatalog: false,
    summary: 'OpenAI Codex · 支持运行中即时纠偏与工具权限审批',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsMultimodalImage: true,
      supportsSlashCommands: true,
      supportsSteer: true,
      supportsStreaming: true,
      supportsToolApproval: true,
    },
  },
  {
    providerId: 'gemini-cli',
    displayName: 'Gemini CLI',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summary: 'Gemini CLI · 支持执行计划、表单确认与图片输入',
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
    providerId: 'opencode',
    displayName: 'OpenCode',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summary: 'OpenCode · 支持执行计划与动态模型配置',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'cursor',
    displayName: 'Cursor Agent',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summary: 'Cursor Agent · 支持图片上下文与执行计划',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsMultimodalImage: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'kiro',
    displayName: 'Kiro CLI',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summary: 'Kiro CLI · 支持结构化计划与表单确认',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsElicitation: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'kimi-code',
    displayName: 'Kimi Code',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summary: 'Kimi Code · 支持长上下文与工具执行',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'qwen-code',
    displayName: 'Qwen Code',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summary: 'Qwen Code · 支持斜杠指令与执行计划',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsSlashCommands: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'cline',
    displayName: 'Cline',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summary: 'Cline · 支持多步工程任务与工具权限审批',
    defaults: {
      supportsDynamicConfig: true,
      supportsPlan: true,
      supportsToolApproval: true,
      supportsStreaming: true,
    },
  },
  {
    providerId: 'github-copilot',
    displayName: 'GitHub Copilot',
    transportLabel: 'acp',
    harnessKind: 'HARNESS_KIND_ACP',
    usesCoreModelCatalog: false,
    summary: 'GitHub Copilot · 结合项目上下文协助编码',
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
    (kind === 'HARNESS_KIND_ACP' || kind === '2' || kind === '5') &&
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
    readonly sessionCapabilities?: HarnessCapabilities__Output | null;
    readonly activeHarnessKind?: HarnessKind;
  } = {},
): NamedProviderEntry[] {
  const visibleHarnesses = filterVisibleProviders(harnesses);

  if (visibleHarnesses.length === 0) {
    const bambooPreset = KNOWN_PROVIDER_PRESETS[0]!;
    return [
      {
        providerId: bambooPreset.providerId,
        harnessKind: bambooPreset.harnessKind,
        displayName: bambooPreset.displayName,
        transportLabel: bambooPreset.transportLabel,
        authStatus: 'ready',
        available: true,
        version: '内置核心',
        usesCoreModelCatalog: true,
        summary: bambooPreset.summary,
        iconKey: bambooPreset.providerId,
        capabilities: normalizeCapabilities(null, bambooPreset.defaults, true),
        configOptions:
          options.hydratedOptionsByProvider?.[bambooPreset.providerId] ??
          buildBambooConfigOptionsFromSummary(options.configSummary),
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

    const effectiveCaps =
      options.sessionCapabilities && options.activeHarnessKind === raw.kind
        ? options.sessionCapabilities
        : raw.capabilities;

    const capabilities = normalizeCapabilities(
      effectiveCaps,
      preset?.defaults,
      usesCoreModelCatalog,
    );

    const transportLabel =
      (raw.protocol || '').trim() || preset?.transportLabel || inferTransportLabel(raw.kind);
    const displayName =
      cleanDisplayName(raw.displayName, preset?.displayName) || preset?.displayName || raw.id;
    const summary =
      preset?.summary ??
      `${displayName} · 支持流式对话与智能体任务协同`;

    const hydrated = options.hydratedOptionsByProvider?.[providerId];
    const configOptions =
      hydrated && hydrated.length > 0
        ? hydrated
        : usesCoreModelCatalog
          ? buildBambooConfigOptionsFromSummary(options.configSummary)
          : [];

    result.push({
      providerId,
      harnessKind: normalizeHarnessKind(raw.kind, preset?.harnessKind),
      displayName,
      transportLabel,
      authStatus,
      available,
      version: raw.version || (providerId === 'bamboo' ? '内置核心' : undefined),
      unavailableReason: raw.unavailableReason || undefined,
      summary,
      iconKey: providerId,
      usesCoreModelCatalog,
      capabilities,
      configOptions,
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
      for (const model of provider.models ?? []) {
        const value = `${provider.providerId}::${model.id}`;
        const ctxNum = Number.parseInt(model.contextWindow || '0', 10) || 0;
        const ctxLabel = ctxNum >= 1000 ? `${Math.round(ctxNum / 1000)}K 上下文` : '';
        const metaParts = [
          ctxLabel,
          provider.providerId,
          model.reasoning ? '支持推理思考' : '',
        ].filter(Boolean);
        choices.push({
          value,
          label: model.name || model.id,
          meta: metaParts.join(' · ') || undefined,
          providerId: provider.providerId,
          contextWindow: ctxNum > 0 ? ctxNum : undefined,
        });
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
      name: '主模型',
      category: 'model',
      kind: 'select',
      currentValue: matchedCurrent,
      choices,
    },
    {
      id: 'thought_level',
      name: '思考深度',
      category: 'thought_level',
      kind: 'select',
      currentValue: currentEffort,
      choices: [
        { value: 'off', label: '关' },
        { value: 'low', label: '轻' },
        { value: 'medium', label: '均衡' },
        { value: 'high', label: '深度' },
      ],
    },
    {
      id: 'speed',
      name: '响应速度',
      category: 'speed',
      kind: 'select',
      currentValue: currentSpeed,
      choices: [
        { value: 'balanced', label: '标准' },
        { value: 'fast', label: '极速' },
      ],
    },
    {
      id: 'mode',
      name: '执行权限模式',
      category: 'mode',
      kind: 'select',
      currentValue: currentMode,
      choices: [
        { value: 'ask', label: '仅询问' },
        { value: 'plan', label: '仅规划' },
        { value: 'accept-edits', label: '接受编辑' },
        { value: 'auto', label: '全自动' },
      ],
    },
    {
      id: 'auto-read',
      name: '免审批只读检索',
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
          { value: nextStr, label: '全自动 (YOLO)', meta: '跳过常规工具确认' },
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
        name: '执行权限',
        category: 'mode',
        kind: 'select',
        currentValue: nextValue,
        choices: [
          { value: 'default', label: '按需确认' },
          { value: 'yolo', label: '全自动 (YOLO)', meta: '跳过常规工具确认' },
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

  return options.map((opt) => {
    if (opt.category !== 'model' || opt.kind !== 'select') {
      return opt;
    }
    const choices = opt.choices ?? [];
    const exactMatch =
      (compositeTarget
        ? choices.find((c) => c.value === compositeTarget)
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
      meta: cleanProvider ? `${cleanProvider} · 当前会话已绑定` : '当前会话已绑定',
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
 * 严格遵循 `design/0019` 审阅定稿：输入胶囊与 Effort 分段轨直接显示简洁英文
 * （`Low` / `Medium` / `High` / `Max`），当值为 `off` 或 `none` 时返回空串。
 */
export function formatEffortTriggerLabel(value?: string | null, label?: string | null): string {
  const rawValue = (value ?? '').trim().toLowerCase();
  const rawLabel = (label ?? '').trim();
  const key = `${rawValue} ${rawLabel.toLowerCase()}`.trim();
  if (!key || rawValue === 'off' || rawValue === 'none' || rawValue === 'disabled') {
    return '';
  }
  if (
    rawValue === 'max' ||
    rawValue === 'xhigh' ||
    rawValue === 'extra_high' ||
    rawValue === 'extra-high' ||
    rawValue === 'maximum' ||
    key.includes('极深') ||
    key.includes('最高') ||
    key.includes('max')
  ) {
    return 'Max';
  }
  if (
    rawValue === 'high' ||
    rawValue === 'deep' ||
    key.includes('深度') ||
    key.includes('高思考') ||
    rawLabel === '高'
  ) {
    return 'High';
  }
  if (
    rawValue === 'medium' ||
    rawValue === 'med' ||
    rawValue === 'standard' ||
    rawValue === 'balanced' ||
    rawValue === 'normal' ||
    rawValue === 'default' ||
    key.includes('标准') ||
    key.includes('均衡') ||
    rawLabel === '中'
  ) {
    return 'Medium';
  }
  if (
    rawValue === 'low' ||
    rawValue === 'minimal' ||
    rawValue === 'fast' ||
    rawValue === 'light' ||
    key.includes('轻度') ||
    key.includes('快速') ||
    rawLabel === '低'
  ) {
    return 'Low';
  }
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
      model: fallbackModelLabel?.trim() || '默认模型',
      meta: '',
      fast: false,
      hydrated: false,
    };
  }

  const modelOpt = options.find((o) => o.category === 'model');
  const effortOpt = options.find((o) => o.category === 'thought_level');
  const speedOpt = options.find((o) => o.category === 'speed');

  const modelChoice = modelOpt?.choices?.find((c) => c.value === modelOpt.currentValue);
  const effortChoice = effortOpt?.choices?.find((c) => c.value === effortOpt.currentValue);

  const model =
    modelChoice?.label || fallbackModelLabel?.trim() || modelOpt?.currentValue || '默认模型';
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
  if (
    key.includes('yolo') ||
    key.includes('full') ||
    key.includes('bypass') ||
    key.includes('dangerously') ||
    key.includes('托管') ||
    key.includes('完全') ||
    key.includes('全自动')
  ) {
    return 'yolo';
  }
  if (key.includes('accept') || key.includes('edit') || key.includes('auto') || key.includes('自动')) {
    return 'auto';
  }
  if (key.includes('plan') || key.includes('只读') || key.includes('规划')) {
    return 'plan';
  }
  return 'default';
}

/**
 * 返回权限模式的面向用户简体中文提示语。
 */
export function describePermissionMode(value?: string, label?: string): string | null {
  const key = `${value ?? ''} ${label ?? ''}`.trim();
  if (!key) return null;
  switch (classifyPermissionTone(value, label)) {
    case 'yolo':
      return '全程自动执行编辑与命令，适合受信任的工作区；对话途中切换会在当前工具完成后自动续跑';
    case 'auto':
      return '常规文件编辑自动生效，涉及高风险命令时再征求确认';
    case 'plan':
      return '仅分析与制定方案，不直接改动本地文件';
    default:
      return '修改文件与执行命令前，均先征求你的确认';
  }
}

/**
 * 从当前配置项中提取执行权限选项，始终确保包含「全自动 (YOLO)」可选项；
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
    const hasYoloChoice = choices.some((c) => {
      const v = c.value.trim().toLowerCase();
      return (
        v === 'yolo' ||
        v === 'bypass' ||
        v === 'bypasspermissions' ||
        v === 'dangerously-skip-permissions' ||
        v === 'full'
      );
    });
    if (hasYoloChoice) return existing;
    return {
      ...existing,
      choices: [
        ...choices,
        { value: 'yolo', label: '全自动 (YOLO)', meta: '跳过常规工具确认' },
      ],
    };
  }
  return {
    id: 'mode',
    name: '执行权限',
    category: 'mode',
    kind: 'select',
    currentValue: 'default',
    choices: [
      { value: 'default', label: '按需确认' },
      { value: 'yolo', label: '全自动 (YOLO)', meta: '跳过常规工具确认' },
    ],
  };
}

/**
 * 从复合模型值（如 `'anthropic::claude-sonnet-4-5'` 或纯模型 ID）拆解出 `(modelProvider, modelId)`。
 */
export function splitCompositeModelValue(
  rawValue?: string,
): { readonly modelProvider?: string; readonly modelId?: string } {
  const trimmed = (rawValue || '').trim();
  if (!trimmed) return {};
  const sep = trimmed.indexOf('::');
  if (sep > 0) {
    return {
      modelProvider: trimmed.slice(0, sep),
      modelId: trimmed.slice(sep + 2),
    };
  }
  return { modelId: trimmed };
}

const PROVIDER_CONFIG_CACHE_KEY = 'verdor.composer.providerConfigSnapshot.v1';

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

    return {
      id,
      name: opt.name || defaultConfigOptionLabel(category, id),
      category,
      kind: isBoolean ? 'boolean' : 'select',
      ...(isBoolean
        ? { currentBool: Boolean(opt.currentBool) }
        : {
            currentValue: opt.currentValue || undefined,
            choices: (opt.choices ?? []).map((c: ProtoSessionConfigChoice__Output) => ({
              value: c.value,
              label: c.label || c.value,
              meta: c.description || c.group || undefined,
            })),
          }),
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
      const split = splitCompositeModelValue(opt.currentValue);
      modelProvider = split.modelProvider;
      modelId = split.modelId;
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
    current[providerId] = [...options];
    storage.setItem(PROVIDER_CONFIG_CACHE_KEY, JSON.stringify(current));
  } catch {
    // 忽略无 DOM / 隐私模式存储受限环境
  }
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
      return '模型';
    case 'thought_level':
      return '思考深度';
    case 'speed':
      return '输出速率';
    case 'mode':
      return '运行模式';
    default:
      return id || '配置项';
  }
}

// ==============================
// 私有规范化辅助函数
// ==============================

function matchKnownProviderPreset(raw: HarnessInfo__Output): KnownProviderPreset | undefined {
  const idLower = (raw.id || '').trim().toLowerCase().replace(/_/g, '-');
  const nameLower = (raw.displayName || '').trim().toLowerCase();
  const kindStr = String(raw.kind ?? '').toUpperCase();

  for (const preset of KNOWN_PROVIDER_PRESETS) {
    if (idLower === preset.providerId || idLower.includes(preset.providerId)) {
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
  if (preset) return preset.providerId;
  const cleaned = (raw.id || raw.displayName || String(raw.kind))
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-');
  return cleaned || 'custom-provider';
}

function resolveProviderAuthStatus(raw: HarnessInfo__Output): ProviderAuthStatus {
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

function normalizeCapabilities(
  raw: HarnessCapabilities__Output | null | undefined,
  defaults: Partial<ProviderCapabilityFlags> | undefined,
  usesCoreModelCatalog: boolean,
): ProviderCapabilityFlags {
  return {
    supportsModelCatalog: usesCoreModelCatalog || Boolean(defaults?.supportsModelCatalog),
    supportsDynamicConfig: Boolean(defaults?.supportsDynamicConfig ?? true),
    supportsPlan: Boolean(defaults?.supportsPlan ?? usesCoreModelCatalog),
    supportsElicitation: Boolean(defaults?.supportsElicitation ?? false),
    supportsMultimodalImage: Boolean(defaults?.supportsMultimodalImage ?? usesCoreModelCatalog),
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
    supportsSkillIsolation: raw ? Boolean(raw.supportsSkillIsolation) : false,
    supportsMcpOverride: raw ? Boolean(raw.supportsMcpOverride) : false,
  };
}

function normalizeThinkingLevel(raw?: string): string {
  const lower = (raw || '').trim().toLowerCase();
  if (!lower) return '';
  if (lower === 'none' || lower === 'off') return 'off';
  if (lower === 'low' || lower === 'minimal') return 'low';
  if (lower === 'medium' || lower === 'standard' || lower === 'balanced') return 'medium';
  if (lower === 'high' || lower === 'deep' || lower === 'max' || lower === 'xhigh') return 'high';
  return lower;
}
