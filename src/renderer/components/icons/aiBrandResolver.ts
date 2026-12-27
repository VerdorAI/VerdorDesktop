/**
 * `[Renderer]` AI 品牌、具名智能体、模型家族与服务商标识的确定性解析器。
 *
 * @remarks
 * 纯函数、零副作用，负责将来自 Proto `HarnessKind`、`providerId`、复合 `modelId`
 * （如 `openrouter/anthropic/claude-sonnet-4-5`）与可选协议风格归一映射为规范
 * {@link AiBrandId}。
 *
 * ## 设计纪律
 * - 智能体维度区分 `claudecode`（Claude Code 像素标）与 `claude`（Claude 模型星芒标），
 *   以及 `geminicli`（Gemini CLI）与 `gemini`（Gemini 模型家族）；
 * - 自定义私有网关（如 `corp-proxy`）无法命中已知服务商时严格返回 `null`，不强行冒充官方品牌。
 *
 * @packageDocumentation
 */

import { isKnownAiBrandId, type AiBrandId } from './aiBrandRegistry';

// ==============================
// 导出输入契约类型
// ==============================

/**
 * {@link resolveAiBrandId} 的多维品牌线索输入。
 */
export interface ResolveBrandInput {
  /** 显式指定的规范品牌键或别名（优先级最高）。 */
  readonly brand?: AiBrandId | string | null;
  /** 具名智能体或模型服务商 ID（如 `'claude-code'`、`'openrouter'`、`'deepseek'`）。 */
  readonly providerId?: string | null;
  /** 底层 Proto `HarnessKind` 枚举值或短别名（如 `'HARNESS_KIND_CLAUDE_CODE'`）。 */
  readonly harnessKind?: string | null;
  /** 模型 ID 或复合模型值（如 `'anthropic/claude-sonnet-4'`、`'gpt-5.2-codex'`）。 */
  readonly modelId?: string | null;
  /** 可选协议风格提示（仅当 `fallbackToApiStyle: true` 时参与兜底）。 */
  readonly apiStyle?: string | null;
  /** 是否允许在 providerId / modelId 均未命中时回退至 `apiStyle` 推断；默认 `false`。 */
  readonly fallbackToApiStyle?: boolean;
}

// ==============================
// 私有精确字典与模型家族匹配规则
// ==============================

/** 智能体与服务商精确别名表（已按小写 trim + 分隔符归一查表）。 */
const EXACT_AGENT_OR_PROVIDER_ALIASES: Readonly<Record<string, AiBrandId>> = Object.freeze({
  // Tier 0 幽篁原生
  bamboo: 'bamboo',
  harness_kind_bamboo: 'bamboo',
  pi: 'pi',
  'pi-agent': 'pi',
  'pi-coding-agent': 'pi',
  harness_kind_pi: 'pi',

  // 具名智能体（对应 providerCatalog.ts KNOWN_PROVIDER_PRESETS）
  'claude-code': 'claudecode',
  claude_code: 'claudecode',
  claudecode: 'claudecode',
  harness_kind_claude_code: 'claudecode',
  codex: 'codex',
  'codex-cli': 'codex',
  'openai-codex': 'codex',
  harness_kind_codex: 'codex',
  antigravity: 'antigravity',
  'google-antigravity': 'antigravity',
  harness_kind_antigravity: 'antigravity',
  'gemini-cli': 'geminicli',
  gemini_cli: 'geminicli',
  geminicli: 'geminicli',
  opencode: 'opencode',
  'open-code': 'opencode',
  cursor: 'cursor',
  'cursor-agent': 'cursor',
  'cursor-cli': 'cursor',
  kiro: 'kiro',
  'kiro-cli': 'kiro',
  'kimi-code': 'kimi',
  'kimi-cli': 'kimi',
  'qwen-code': 'qwen',
  'qwen-cli': 'qwen',
  cline: 'cline',
  'github-copilot': 'githubcopilot',
  github_copilot: 'githubcopilot',
  githubcopilot: 'githubcopilot',
  'github-copilot-cli': 'githubcopilot',
  copilot: 'githubcopilot',
  junie: 'jetbrains',
  jetbrains: 'jetbrains',
  'jetbrains-junie': 'jetbrains',
  devin: 'devin',
  'devin-cli': 'devin',
  'grok-build': 'grok',
  'mistral-vibe': 'mistral',
  'factory-droid': 'factory',
  factory: 'factory',
  droid: 'factory',
  auggie: 'augment',
  augment: 'augment',
  'gitlab-duo': 'gitlab',
  gitlab: 'gitlab',
  'codebuddy-code': 'tencentcloud',
  codebuddy: 'tencentcloud',
  tencentcloud: 'tencentcloud',
  'minimax-code': 'minimax',
  qoder: 'qoder',
  qodercli: 'qoder',
  'qoder-cli': 'qoder',
  dimcode: 'dimcode',
  'deepseek-harness': 'deepseek',
  'deepseek-dsh': 'deepseek',
  dsh: 'deepseek',
  kilo: 'kilocode',
  kilocode: 'kilocode',
  'kilo-code': 'kilocode',
  deepagents: 'langchain',
  langchain: 'langchain',
  'fast-agent': 'fastagent',
  fastagent: 'fastagent',
  aws: 'aws',
  windsurf: 'windsurf',
  trae: 'trae',
  goose: 'goose',
  openclaw: 'openclaw',
  'open-claw': 'openclaw',
  roocode: 'roocode',
  'roo-code': 'roocode',
  amp: 'amp',

  // 模型服务商与协议
  claude: 'claude',
  anthropic: 'anthropic',
  openai: 'openai',
  chatgpt: 'openai',
  gemini: 'gemini',
  google: 'google',
  'google-ai': 'google',
  'google-genai': 'google',
  'google-vertex': 'vertexai',
  vertex: 'vertexai',
  vertexai: 'vertexai',
  'vertex-ai': 'vertexai',
  bedrock: 'bedrock',
  'aws-bedrock': 'bedrock',
  'amazon-bedrock': 'bedrock',
  azure: 'azure',
  'azure-openai': 'azure',
  azureai: 'azure',
  'azure-ai': 'azure',
  deepseek: 'deepseek',
  'deep-seek': 'deepseek',
  qwen: 'qwen',
  dashscope: 'qwen',
  tongyi: 'qwen',
  minimax: 'minimax',
  kimi: 'kimi',
  moonshot: 'moonshot',
  'moonshot-ai': 'moonshot',
  zhipu: 'zhipu',
  zhipuai: 'zhipu',
  'zhipu-ai': 'zhipu',
  bigmodel: 'zhipu',
  chatglm: 'zhipu',
  glm: 'zhipu',
  doubao: 'doubao',
  volcengine: 'volcengine',
  ark: 'volcengine',
  bytedance: 'volcengine',
  openrouter: 'openrouter',
  'open-router': 'openrouter',
  ollama: 'ollama',
  xai: 'xai',
  'x-ai': 'xai',
  grok: 'grok',
  mistral: 'mistral',
  mistralai: 'mistral',
  meta: 'meta',
  llama: 'meta',
  github: 'github',
  'github-models': 'github',
  together: 'together',
  togetherai: 'together',
  'together-ai': 'together',
  fireworks: 'fireworks',
  fireworksai: 'fireworks',
  'fireworks-ai': 'fireworks',
  groq: 'groq',
  cohere: 'cohere',
  perplexity: 'perplexity',
  pplx: 'perplexity',
  siliconflow: 'siliconcloud',
  siliconcloud: 'siliconcloud',
  'silicon-flow': 'siliconcloud',
  stepfun: 'stepfun',
  hunyuan: 'hunyuan',
  tencent: 'hunyuan',
  baichuan: 'baichuan',
  yi: 'yi',
  '01ai': 'yi',
  '01-ai': 'yi',
  spark: 'spark',
  xfyun: 'spark',
  nvidia: 'nvidia',
  nim: 'nvidia',
  lmstudio: 'lmstudio',
  'lm-studio': 'lmstudio',
  vllm: 'vllm',
  cloudflare: 'cloudflare',
  'cloudflare-workers-ai': 'cloudflare',
  huggingface: 'huggingface',
  'hugging-face': 'huggingface',
  hf: 'huggingface',
  mcp: 'mcp',
  'model-context-protocol': 'mcp',
});

/** 模型名正则家族匹配表（按特异性从高到低排列）。 */
const MODEL_FAMILY_RULES: ReadonlyArray<readonly [RegExp, AiBrandId]> = [
  // Codex 专属模型在通用 OpenAI 之前匹配
  [/\bcodex\b|codex[-_]/i, 'codex'],
  // Claude 家族（模型行统一使用经典星芒标 claude）
  [/\bclaude\b|claude[-_]/i, 'claude'],
  // OpenAI GPT / o1 / o3 / o4 / ChatGPT 系列
  [/^(?:gpt[-_.]?|chatgpt[-_.]?|o[134](?:[-_.]|$)|text-embedding-|whisper-|dall-e)/i, 'openai'],
  [/\b(?:gpt-[345]|gpt-oss|o1-|o3-|o4-mini)\b/i, 'openai'],
  // Gemini / Gemma
  [/\bgemini\b|gemini[-_]/i, 'gemini'],
  [/\bgemma\b|gemma[-_]/i, 'google'],
  // DeepSeek
  [/\bdeepseek\b|deepseek[-_]/i, 'deepseek'],
  // Qwen / QwQ / QvQ
  [/\b(?:qwen|qwq|qvq)\b|qwen\d/i, 'qwen'],
  // MiniMax / abab
  [/\bminimax\b|minimax[-_]|^abab\d/i, 'minimax'],
  // Kimi / Moonshot
  [/\bkimi\b|kimi[-_]/i, 'kimi'],
  [/\bmoonshot\b|moonshot[-_]/i, 'moonshot'],
  // Zhipu / GLM / ChatGLM
  [/\b(?:glm|chatglm|codegeex)\b|glm[-_.]?\d/i, 'zhipu'],
  // Doubao / Seed
  [/\bdoubao\b|doubao[-_]/i, 'doubao'],
  // Grok / xAI
  [/\bgrok\b|grok[-_]/i, 'grok'],
  // Mistral / Mixtral / Codestral / Pixtral / Ministral
  [/\b(?:mistral|mixtral|codestral|pixtral|ministral|devstral|magistral)\b/i, 'mistral'],
  // Meta Llama
  [/\bllama\b|llama[-_.]?\d/i, 'meta'],
  // Cohere Command / Aya
  [/\b(?:command-r|command-a|cohere|c4ai-aya)\b/i, 'cohere'],
  // Perplexity Sonar
  [/\b(?:sonar|perplexity)\b/i, 'perplexity'],
  // 国产长尾模型家族
  [/\bstep[-_.]?\d|\bstepfun\b/i, 'stepfun'],
  [/\bhunyuan\b/i, 'hunyuan'],
  [/\bbaichuan\b/i, 'baichuan'],
  [/^yi[-_.]/i, 'yi'],
  [/\bspark[-_.]?/i, 'spark'],
  [/\bnemotron\b/i, 'nvidia'],
];

function normalizeToken(raw?: string | null): string {
  return (raw ?? '').trim().toLowerCase();
}

function matchProviderOrAgentToken(raw?: string | null): AiBrandId | null {
  const token = normalizeToken(raw);
  if (!token) return null;
  if (token === 'acp' || token === 'harness_kind_acp' || token === 'harness_kind_unspecified') {
    return null;
  }

  const exact = EXACT_AGENT_OR_PROVIDER_ALIASES[token];
  if (exact) return exact;

  if (isKnownAiBrandId(token)) return token;

  // 兼容带后缀或分隔符的常见具名标识（如 claude-code-v2、gemini-cli-local、openai-official）
  const compact = token.replace(/[\s_]+/g, '-');
  const compactExact = EXACT_AGENT_OR_PROVIDER_ALIASES[compact];
  if (compactExact) return compactExact;

  // 具名子串有序匹配（严控边界避免误伤自定义网关名）
  if (compact.includes('claude-code') || compact.includes('claudecode')) return 'claudecode';
  if (compact.includes('antigravity')) return 'antigravity';
  if (compact.includes('gemini-cli') || compact.includes('geminicli')) return 'geminicli';
  if (compact.includes('github-copilot') || compact.includes('githubcopilot')) return 'githubcopilot';
  if (compact.includes('kimi-code') || compact.includes('kimi-cli')) return 'kimi';
  if (compact.includes('qwen-code') || compact.includes('qwen-cli')) return 'qwen';
  if (compact.includes('openrouter')) return 'openrouter';
  if (compact.includes('deepseek')) return 'deepseek';
  if (compact.includes('minimax')) return 'minimax';
  if (compact.includes('anthropic')) return 'anthropic';
  if (compact.includes('vertex')) return 'vertexai';
  if (compact.includes('bedrock')) return 'bedrock';
  if (compact.includes('volcengine')) return 'volcengine';
  if (compact.includes('siliconflow') || compact.includes('siliconcloud')) return 'siliconcloud';
  if (compact.includes('lmstudio') || compact.includes('lm-studio')) return 'lmstudio';
  if (compact.includes('huggingface')) return 'huggingface';
  if (compact.includes('opencode')) return 'opencode';
  if (compact.includes('openclaw')) return 'openclaw';
  if (compact.includes('windsurf')) return 'windsurf';
  if (compact.includes('roocode') || compact.includes('roo-code')) return 'roocode';
  if (compact.includes('bamboo')) return 'bamboo';

  // 首段精确前缀命中（如 `openai-prod`、`gemini-enterprise`、`zhipu-cn`、`ollama-local`）
  const firstSegment = compact.split(/[-/:]/)[0];
  if (firstSegment && firstSegment.length >= 2) {
    // `pi-*` 仅在明确 `pi` 或 `pi-agent` 时命中（上面已处理），避免误匹配 `pixel` / `pipeline`
    if (firstSegment !== 'pi') {
      const segHit = EXACT_AGENT_OR_PROVIDER_ALIASES[firstSegment];
      if (segHit) return segHit;
    }
  }

  return null;
}

function matchModelId(rawModelId?: string | null): AiBrandId | null {
  const normalized = normalizeToken(rawModelId);
  if (!normalized) return null;

  // 复合路径如 `openrouter/anthropic/claude-sonnet-4-5` 或 `google/gemini-2.5-pro:free`
  const withoutTag = normalized.split(':')[0] ?? normalized;
  const segments = withoutTag.split('/').filter(Boolean);
  const leaf = segments[segments.length - 1] ?? withoutTag;

  // 1. 优先从最末段真实模型名识别模型家族
  for (const [pattern, brandId] of MODEL_FAMILY_RULES) {
    if (pattern.test(leaf)) return brandId;
  }
  if (segments.length > 1) {
    for (const [pattern, brandId] of MODEL_FAMILY_RULES) {
      if (pattern.test(withoutTag)) return brandId;
    }
    // 2. 模型名未命中时，倒序尝试路径中的上游厂商段（跳过聚合网关段）
    for (let i = segments.length - 2; i >= 0; i -= 1) {
      const seg = segments[i];
      if (!seg || seg === 'openrouter' || seg === 'models') continue;
      const segHit = EXACT_AGENT_OR_PROVIDER_ALIASES[seg];
      if (segHit) return segHit;
    }
  }

  return null;
}

function matchApiStyle(rawApi?: string | null): AiBrandId | null {
  const token = normalizeToken(rawApi);
  if (!token) return null;
  if (token.includes('anthropic')) return 'anthropic';
  if (token.includes('openai')) return 'openai';
  if (token.includes('gemini') || token.includes('google') || token.includes('vertex')) {
    return 'gemini';
  }
  if (token.includes('bedrock')) return 'bedrock';
  if (token.includes('ollama')) return 'ollama';
  return null;
}

// ==============================
// 导出统一品牌解析函数
// ==============================

/**
 * `[Renderer]` 按确定性优先级解析 AI 品牌规范键。
 *
 * @remarks
 * 优先级顺序：`brand` → `providerId` → `harnessKind` → `modelId` →（可选）`apiStyle`。
 * 无法匹配时返回 `null`，由渲染层按场景决定展示首字母徽章或静默隐藏。
 */
export function resolveAiBrandId(input: ResolveBrandInput): AiBrandId | null {
  const fromBrand = matchProviderOrAgentToken(input.brand);
  if (fromBrand) return fromBrand;

  const fromProvider = matchProviderOrAgentToken(input.providerId);
  if (fromProvider) return fromProvider;

  const fromHarness = matchProviderOrAgentToken(input.harnessKind);
  if (fromHarness) return fromHarness;

  const fromModel = matchModelId(input.modelId);
  if (fromModel) return fromModel;

  if (input.fallbackToApiStyle) {
    return matchApiStyle(input.apiStyle);
  }

  return null;
}

/**
 * `[Renderer]` 面向候选模型列表行的专用解析函数。
 *
 * @remarks
 * 与 {@link resolveAiBrandId} 的关键区别在于优先级顺序：**先从 `modelId` 推断真实模型家族**
 * （例如通过 OpenRouter 调用 `anthropic/claude-sonnet-4` 时优先显示 Claude 标），
 * 未命中时再回退至 `modelProvider`（排除聚合代理误判）。
 */
export function resolveModelBrandId(
  modelId?: string | null,
  modelProvider?: string | null,
): AiBrandId | null {
  const fromModel = matchModelId(modelId);
  if (fromModel) return fromModel;

  return matchProviderOrAgentToken(modelProvider);
}
