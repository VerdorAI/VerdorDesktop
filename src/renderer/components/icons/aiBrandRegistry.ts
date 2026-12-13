/**
 * `[Renderer]` 第三方 AI 品牌、智能体、模型家族与协议静态矢量资产注册表。
 *
 * @remarks
 * 本文件是全仓**唯一允许导入 `@lobehub/icons-static-svg`** 的收口模块（受 `spec/0011` 与
 * `scripts/check-ui-sop.mjs` 规则 E 静态门禁强制守护）。严格实行三级资产分层：
 * - **Tier 0（幽篁原生）**：`bamboo` 由本地原生 React SVG 组件渲染，不依赖外部资产；
 * - **Tier 1（高频核心集）**：显式白名单静态 `.svg?url` 导入（含 `pi` 等），首帧 `0ms` 零闪烁；
 * - **Tier 2（长尾精选集）**：显式懒加载函数表 + 模块级结果缓存，零首屏包体开销，严禁全目录通配扫描。
 *
 * @packageDocumentation
 */

// ==============================
// Tier 1 高频核心静态 SVG 资源导入（?url）
// ==============================

import anthropicMonoUrl from '@lobehub/icons-static-svg/icons/anthropic.svg?url';
import antigravityColorUrl from '@lobehub/icons-static-svg/icons/antigravity-color.svg?url';
import antigravityMonoUrl from '@lobehub/icons-static-svg/icons/antigravity.svg?url';
import azureColorUrl from '@lobehub/icons-static-svg/icons/azure-color.svg?url';
import azureMonoUrl from '@lobehub/icons-static-svg/icons/azure.svg?url';
import bedrockColorUrl from '@lobehub/icons-static-svg/icons/bedrock-color.svg?url';
import bedrockMonoUrl from '@lobehub/icons-static-svg/icons/bedrock.svg?url';
import claudeColorUrl from '@lobehub/icons-static-svg/icons/claude-color.svg?url';
import claudeMonoUrl from '@lobehub/icons-static-svg/icons/claude.svg?url';
import claudecodeColorUrl from '@lobehub/icons-static-svg/icons/claudecode-color.svg?url';
import claudecodeMonoUrl from '@lobehub/icons-static-svg/icons/claudecode.svg?url';
import clineMonoUrl from '@lobehub/icons-static-svg/icons/cline.svg?url';
import codexColorUrl from '@lobehub/icons-static-svg/icons/codex-color.svg?url';
import codexMonoUrl from '@lobehub/icons-static-svg/icons/codex.svg?url';
import cursorMonoUrl from '@lobehub/icons-static-svg/icons/cursor.svg?url';
import deepseekColorUrl from '@lobehub/icons-static-svg/icons/deepseek-color.svg?url';
import deepseekMonoUrl from '@lobehub/icons-static-svg/icons/deepseek.svg?url';
import doubaoColorUrl from '@lobehub/icons-static-svg/icons/doubao-color.svg?url';
import doubaoMonoUrl from '@lobehub/icons-static-svg/icons/doubao.svg?url';
import geminiColorUrl from '@lobehub/icons-static-svg/icons/gemini-color.svg?url';
import geminiMonoUrl from '@lobehub/icons-static-svg/icons/gemini.svg?url';
import geminicliColorUrl from '@lobehub/icons-static-svg/icons/geminicli-color.svg?url';
import geminicliMonoUrl from '@lobehub/icons-static-svg/icons/geminicli.svg?url';
import githubMonoUrl from '@lobehub/icons-static-svg/icons/github.svg?url';
import githubcopilotMonoUrl from '@lobehub/icons-static-svg/icons/githubcopilot.svg?url';
import googleColorUrl from '@lobehub/icons-static-svg/icons/google-color.svg?url';
import googleMonoUrl from '@lobehub/icons-static-svg/icons/google.svg?url';
import grokMonoUrl from '@lobehub/icons-static-svg/icons/grok.svg?url';
import kimiColorUrl from '@lobehub/icons-static-svg/icons/kimi-color.svg?url';
import kimiMonoUrl from '@lobehub/icons-static-svg/icons/kimi.svg?url';
import kiroColorUrl from '@lobehub/icons-static-svg/icons/kiro-color.svg?url';
import kiroMonoUrl from '@lobehub/icons-static-svg/icons/kiro.svg?url';
import mcpMonoUrl from '@lobehub/icons-static-svg/icons/mcp.svg?url';
import metaColorUrl from '@lobehub/icons-static-svg/icons/meta-color.svg?url';
import metaMonoUrl from '@lobehub/icons-static-svg/icons/meta.svg?url';
import minimaxColorUrl from '@lobehub/icons-static-svg/icons/minimax-color.svg?url';
import minimaxMonoUrl from '@lobehub/icons-static-svg/icons/minimax.svg?url';
import mistralColorUrl from '@lobehub/icons-static-svg/icons/mistral-color.svg?url';
import mistralMonoUrl from '@lobehub/icons-static-svg/icons/mistral.svg?url';
import moonshotMonoUrl from '@lobehub/icons-static-svg/icons/moonshot.svg?url';
import ollamaMonoUrl from '@lobehub/icons-static-svg/icons/ollama.svg?url';
import openaiMonoUrl from '@lobehub/icons-static-svg/icons/openai.svg?url';
import opencodeMonoUrl from '@lobehub/icons-static-svg/icons/opencode.svg?url';
import openrouterColorUrl from '@lobehub/icons-static-svg/icons/openrouter-color.svg?url';
import openrouterMonoUrl from '@lobehub/icons-static-svg/icons/openrouter.svg?url';
import piMonoUrl from '@lobehub/icons-static-svg/icons/pi.svg?url';
import qwenColorUrl from '@lobehub/icons-static-svg/icons/qwen-color.svg?url';
import qwenMonoUrl from '@lobehub/icons-static-svg/icons/qwen.svg?url';
import vertexaiColorUrl from '@lobehub/icons-static-svg/icons/vertexai-color.svg?url';
import vertexaiMonoUrl from '@lobehub/icons-static-svg/icons/vertexai.svg?url';
import volcengineColorUrl from '@lobehub/icons-static-svg/icons/volcengine-color.svg?url';
import volcengineMonoUrl from '@lobehub/icons-static-svg/icons/volcengine.svg?url';
import xaiMonoUrl from '@lobehub/icons-static-svg/icons/xai.svg?url';
import zhipuColorUrl from '@lobehub/icons-static-svg/icons/zhipu-color.svg?url';
import zhipuMonoUrl from '@lobehub/icons-static-svg/icons/zhipu.svg?url';

// ==============================
// 静态精简单色 16x16 currentColor 品牌矢量（缺失于 lobe-icons 的 6 款精选 + 自定义通用）
// ==============================

function toInlineMonoSvgDataUrl(innerPaths: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16" fill="currentColor">${innerPaths}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const JETBRAINS_MONO_URL = toInlineMonoSvgDataUrl(
  '<rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5.2 4.6h1.6v4.1c0 1.4-.9 2.3-2.3 2.3-.7 0-1.2-.2-1.6-.6l.8-1.1c.2.2.5.4.8.4.5 0 .7-.3.7-.9V4.6zm2.8 6.4h4.2v1.3H8V11z"/>',
);
const FACTORY_MONO_URL = toInlineMonoSvgDataUrl(
  '<path d="M2 13.5V6.8l4.2 2.4V6.8l4.2 2.4V3.5h3.6v10H2zm1.5-1.5h9V5h-.6v6.2L7.7 8.8v2.4L3.5 8.8V12z"/>',
);
const AUGMENT_MONO_URL = toInlineMonoSvgDataUrl(
  '<path d="M8 1.8 14 13.5h-2.2l-1.3-2.7H5.5l-1.3 2.7H2L8 1.8zm0 3.7L6.3 9h3.4L8 5.5z"/>',
);
const GITLAB_MONO_URL = toInlineMonoSvgDataUrl(
  '<path d="M8 14 1.6 9.3c-.3-.2-.4-.6-.3-1l.9-2.9L3.5 1.7c.1-.4.7-.4.8 0l1.2 3.7h5l1.2-3.7c.1-.4.7-.4.8 0l1.3 3.7.9 2.9c.1.4 0 .8-.3 1L8 14z"/>',
);
const DIMCODE_MONO_URL = toInlineMonoSvgDataUrl(
  '<path d="M2.5 3h4.6c3 0 5.4 2.2 5.4 5s-2.4 5-5.4 5H2.5V3zm2 1.8v6.4h2.5c2 0 3.4-1.3 3.4-3.2S9 4.8 7 4.8H4.5z"/><circle cx="13" cy="3.5" r="1.3"/>',
);
const FASTAGENT_MONO_URL = toInlineMonoSvgDataUrl(
  '<path d="M9.4 1.5 3.3 9h4.1l-1 5.5L12.7 7H8.6l.8-5.5z"/>',
);

// ==============================
// 导出品牌规范键与资产契约类型
// ==============================

/**
 * `[Renderer]` 幽篁支持的规范 AI 品牌标识符集合（Tier 0 原生 + Tier 1 高频 + Tier 2 长尾）。
 */
export type AiBrandId =
  // Tier 0：幽篁原生保留
  | 'bamboo'
  // Tier 1：高频核心智能体 / 模型家族 / 服务商 / 协议（静态导入）
  | 'pi'
  | 'claudecode'
  | 'claude'
  | 'anthropic'
  | 'codex'
  | 'openai'
  | 'antigravity'
  | 'geminicli'
  | 'gemini'
  | 'google'
  | 'opencode'
  | 'cursor'
  | 'kiro'
  | 'kimi'
  | 'moonshot'
  | 'qwen'
  | 'cline'
  | 'githubcopilot'
  | 'github'
  | 'deepseek'
  | 'minimax'
  | 'zhipu'
  | 'doubao'
  | 'volcengine'
  | 'openrouter'
  | 'ollama'
  | 'xai'
  | 'grok'
  | 'mistral'
  | 'meta'
  | 'bedrock'
  | 'vertexai'
  | 'azure'
  | 'mcp'
  // Tier 2：长尾精选（显式按需异步加载）
  | 'together'
  | 'fireworks'
  | 'groq'
  | 'cohere'
  | 'perplexity'
  | 'siliconcloud'
  | 'stepfun'
  | 'hunyuan'
  | 'baichuan'
  | 'yi'
  | 'spark'
  | 'nvidia'
  | 'lmstudio'
  | 'vllm'
  | 'cloudflare'
  | 'huggingface'
  | 'windsurf'
  | 'trae'
  | 'goose'
  | 'openclaw'
  | 'roocode'
  | 'amp'
  | 'copilot'
  // 新增精选 ACP 品牌（6 款 lobe-icons 懒加载 + 6 款静态 16x16 单色矢量）
  | 'aws'
  | 'devin'
  | 'tencentcloud'
  | 'qoder'
  | 'kilocode'
  | 'langchain'
  | 'jetbrains'
  | 'factory'
  | 'augment'
  | 'gitlab'
  | 'dimcode'
  | 'fastagent';

/** 图标视觉变体：`'color'` 优先彩标（无彩标自动回退单色），`'mono'` 强制单色 `currentColor`。 */
export type AiBrandVariant = 'color' | 'mono';

/** 异步 SVG URL 模块加载函数签名。 */
export type LazySvgUrlLoader = () => Promise<{ readonly default: string }>;

/**
 * `[Renderer]` 单个 AI 品牌的资产元数据条目。
 */
export interface AiBrandAssetEntry {
  /** 规范品牌标识。 */
  readonly id: AiBrandId;
  /** 面向无障碍的规范品牌展示名。 */
  readonly displayName: string;
  /** 资产加载层级：`0` 原生组件、`1` 静态导入、`2` 按需懒加载。 */
  readonly tier: 0 | 1 | 2;
  /** Tier 1 静态单色标 URL（`fill="currentColor"`，走 `mask-image` 通道）。 */
  readonly monoUrl?: string;
  /** Tier 1 静态多色标 URL（走 `<img>` 独立文档上下文通道）。 */
  readonly colorUrl?: string;
  /** Tier 2 异步单色标加载器。 */
  readonly loadMono?: LazySvgUrlLoader;
  /** Tier 2 异步多色标加载器。 */
  readonly loadColor?: LazySvgUrlLoader;
  /** 多色标是否含实白/浅色满幅底板（在日和浅色主题下补极淡光学轮廓）。 */
  readonly needsLightRing?: boolean;
  /** 多色标内部是否混用 `currentColor`（在 `<img>` 通道下暗色主题会变黑，需自动切单色 `mask-image`）。 */
  readonly darkFallbackToMono?: boolean;
}

/** 已解析完成的同步渲染资源描述符。 */
export interface ResolvedBrandRenderAsset {
  /** 资产地址（data URI 或相对静态文件路径）。 */
  readonly url: string;
  /** 实际落位的渲染通道：`'img'` 用于多色标，`'mask'` 用于单色 `currentColor` 标。 */
  readonly mode: 'img' | 'mask';
  /** 是否需要在浅色主题下补极淡光学外环。 */
  readonly needsLightRing: boolean;
  /** 若多色标混用 `currentColor`，提供暗色主题下零闪烁切换的单色 `mask-image` 地址。 */
  readonly darkMonoUrl?: string;
}

// ==============================
// 权威资产注册表（Tier 0 + Tier 1 + Tier 2）
// ==============================

/**
 * `[Renderer]` 全部已登记 AI 品牌的只读资产注册表。
 */
export const AI_BRAND_REGISTRY: Readonly<Record<AiBrandId, AiBrandAssetEntry>> = Object.freeze({
  // Tier 0：幽篁原生保留
  bamboo: { id: 'bamboo', displayName: 'Bamboo', tier: 0 },

  // Tier 1：高频核心智能体 / 模型家族 / 服务商 / 协议
  pi: {
    id: 'pi',
    displayName: 'Pi',
    tier: 1,
    monoUrl: piMonoUrl,
  },
  claudecode: {
    id: 'claudecode',
    displayName: 'Claude Code',
    tier: 1,
    monoUrl: claudecodeMonoUrl,
    colorUrl: claudecodeColorUrl,
  },
  claude: {
    id: 'claude',
    displayName: 'Claude',
    tier: 1,
    monoUrl: claudeMonoUrl,
    colorUrl: claudeColorUrl,
  },
  anthropic: {
    id: 'anthropic',
    displayName: 'Anthropic',
    tier: 1,
    monoUrl: anthropicMonoUrl,
  },
  codex: {
    id: 'codex',
    displayName: 'Codex',
    tier: 1,
    monoUrl: codexMonoUrl,
    colorUrl: codexColorUrl,
    needsLightRing: true,
  },
  openai: {
    id: 'openai',
    displayName: 'OpenAI',
    tier: 1,
    monoUrl: openaiMonoUrl,
  },
  antigravity: {
    id: 'antigravity',
    displayName: 'Antigravity',
    tier: 1,
    monoUrl: antigravityMonoUrl,
    colorUrl: antigravityColorUrl,
  },
  geminicli: {
    id: 'geminicli',
    displayName: 'Gemini CLI',
    tier: 1,
    monoUrl: geminicliMonoUrl,
    colorUrl: geminicliColorUrl,
  },
  gemini: {
    id: 'gemini',
    displayName: 'Gemini',
    tier: 1,
    monoUrl: geminiMonoUrl,
    colorUrl: geminiColorUrl,
  },
  google: {
    id: 'google',
    displayName: 'Google',
    tier: 1,
    monoUrl: googleMonoUrl,
    colorUrl: googleColorUrl,
  },
  opencode: {
    id: 'opencode',
    displayName: 'OpenCode',
    tier: 1,
    monoUrl: opencodeMonoUrl,
  },
  cursor: {
    id: 'cursor',
    displayName: 'Cursor',
    tier: 1,
    monoUrl: cursorMonoUrl,
  },
  kiro: {
    id: 'kiro',
    displayName: 'Kiro',
    tier: 1,
    monoUrl: kiroMonoUrl,
    colorUrl: kiroColorUrl,
  },
  kimi: {
    id: 'kimi',
    displayName: 'Kimi',
    tier: 1,
    monoUrl: kimiMonoUrl,
    colorUrl: kimiColorUrl,
    darkFallbackToMono: true,
  },
  moonshot: {
    id: 'moonshot',
    displayName: 'Moonshot',
    tier: 1,
    monoUrl: moonshotMonoUrl,
  },
  qwen: {
    id: 'qwen',
    displayName: 'Qwen',
    tier: 1,
    monoUrl: qwenMonoUrl,
    colorUrl: qwenColorUrl,
  },
  cline: {
    id: 'cline',
    displayName: 'Cline',
    tier: 1,
    monoUrl: clineMonoUrl,
  },
  githubcopilot: {
    id: 'githubcopilot',
    displayName: 'GitHub Copilot',
    tier: 1,
    monoUrl: githubcopilotMonoUrl,
  },
  github: {
    id: 'github',
    displayName: 'GitHub',
    tier: 1,
    monoUrl: githubMonoUrl,
  },
  deepseek: {
    id: 'deepseek',
    displayName: 'DeepSeek',
    tier: 1,
    monoUrl: deepseekMonoUrl,
    colorUrl: deepseekColorUrl,
  },
  minimax: {
    id: 'minimax',
    displayName: 'MiniMax',
    tier: 1,
    monoUrl: minimaxMonoUrl,
    colorUrl: minimaxColorUrl,
  },
  zhipu: {
    id: 'zhipu',
    displayName: 'Zhipu AI',
    tier: 1,
    monoUrl: zhipuMonoUrl,
    colorUrl: zhipuColorUrl,
  },
  doubao: {
    id: 'doubao',
    displayName: 'Doubao',
    tier: 1,
    monoUrl: doubaoMonoUrl,
    colorUrl: doubaoColorUrl,
  },
  volcengine: {
    id: 'volcengine',
    displayName: 'Volcengine',
    tier: 1,
    monoUrl: volcengineMonoUrl,
    colorUrl: volcengineColorUrl,
  },
  openrouter: {
    id: 'openrouter',
    displayName: 'OpenRouter',
    tier: 1,
    monoUrl: openrouterMonoUrl,
    colorUrl: openrouterColorUrl,
  },
  ollama: {
    id: 'ollama',
    displayName: 'Ollama',
    tier: 1,
    monoUrl: ollamaMonoUrl,
  },
  xai: {
    id: 'xai',
    displayName: 'xAI',
    tier: 1,
    monoUrl: xaiMonoUrl,
  },
  grok: {
    id: 'grok',
    displayName: 'Grok',
    tier: 1,
    monoUrl: grokMonoUrl,
  },
  mistral: {
    id: 'mistral',
    displayName: 'Mistral',
    tier: 1,
    monoUrl: mistralMonoUrl,
    colorUrl: mistralColorUrl,
  },
  meta: {
    id: 'meta',
    displayName: 'Meta',
    tier: 1,
    monoUrl: metaMonoUrl,
    colorUrl: metaColorUrl,
  },
  bedrock: {
    id: 'bedrock',
    displayName: 'Amazon Bedrock',
    tier: 1,
    monoUrl: bedrockMonoUrl,
    colorUrl: bedrockColorUrl,
  },
  vertexai: {
    id: 'vertexai',
    displayName: 'Vertex AI',
    tier: 1,
    monoUrl: vertexaiMonoUrl,
    colorUrl: vertexaiColorUrl,
  },
  azure: {
    id: 'azure',
    displayName: 'Azure AI',
    tier: 1,
    monoUrl: azureMonoUrl,
    colorUrl: azureColorUrl,
  },
  mcp: {
    id: 'mcp',
    displayName: 'Model Context Protocol',
    tier: 1,
    monoUrl: mcpMonoUrl,
  },

  // Tier 2：长尾精选（显式按需异步加载，首屏零开销）
  together: {
    id: 'together',
    displayName: 'Together AI',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/together.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/together-color.svg?url'),
  },
  fireworks: {
    id: 'fireworks',
    displayName: 'Fireworks AI',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/fireworks.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/fireworks-color.svg?url'),
  },
  groq: {
    id: 'groq',
    displayName: 'Groq',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/groq.svg?url'),
  },
  cohere: {
    id: 'cohere',
    displayName: 'Cohere',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/cohere.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/cohere-color.svg?url'),
  },
  perplexity: {
    id: 'perplexity',
    displayName: 'Perplexity',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/perplexity.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/perplexity-color.svg?url'),
  },
  siliconcloud: {
    id: 'siliconcloud',
    displayName: 'SiliconCloud',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/siliconcloud.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/siliconcloud-color.svg?url'),
  },
  stepfun: {
    id: 'stepfun',
    displayName: 'StepFun',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/stepfun.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/stepfun-color.svg?url'),
  },
  hunyuan: {
    id: 'hunyuan',
    displayName: 'Hunyuan',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/hunyuan.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/hunyuan-color.svg?url'),
  },
  baichuan: {
    id: 'baichuan',
    displayName: 'Baichuan',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/baichuan.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/baichuan-color.svg?url'),
  },
  yi: {
    id: 'yi',
    displayName: '01.AI Yi',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/yi.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/yi-color.svg?url'),
    darkFallbackToMono: true,
  },
  spark: {
    id: 'spark',
    displayName: 'iFlytek Spark',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/spark.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/spark-color.svg?url'),
  },
  nvidia: {
    id: 'nvidia',
    displayName: 'NVIDIA',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/nvidia.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/nvidia-color.svg?url'),
  },
  lmstudio: {
    id: 'lmstudio',
    displayName: 'LM Studio',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/lmstudio.svg?url'),
  },
  vllm: {
    id: 'vllm',
    displayName: 'vLLM',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/vllm.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/vllm-color.svg?url'),
  },
  cloudflare: {
    id: 'cloudflare',
    displayName: 'Cloudflare',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/cloudflare.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/cloudflare-color.svg?url'),
  },
  huggingface: {
    id: 'huggingface',
    displayName: 'Hugging Face',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/huggingface.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/huggingface-color.svg?url'),
  },
  windsurf: {
    id: 'windsurf',
    displayName: 'Windsurf',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/windsurf.svg?url'),
  },
  trae: {
    id: 'trae',
    displayName: 'Trae',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/trae.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/trae-color.svg?url'),
  },
  goose: {
    id: 'goose',
    displayName: 'Goose',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/goose.svg?url'),
  },
  openclaw: {
    id: 'openclaw',
    displayName: 'OpenClaw',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/openclaw.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/openclaw-color.svg?url'),
  },
  roocode: {
    id: 'roocode',
    displayName: 'Roo Code',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/roocode.svg?url'),
  },
  amp: {
    id: 'amp',
    displayName: 'Amp',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/amp.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/amp-color.svg?url'),
  },
  copilot: {
    id: 'copilot',
    displayName: 'Copilot',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/copilot.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/copilot-color.svg?url'),
  },
  aws: {
    id: 'aws',
    displayName: 'AWS',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/aws.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/aws-color.svg?url'),
  },
  devin: {
    id: 'devin',
    displayName: 'Devin',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/devin.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/devin-color.svg?url'),
  },
  tencentcloud: {
    id: 'tencentcloud',
    displayName: 'Codebuddy Code',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/tencentcloud.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/tencentcloud-color.svg?url'),
  },
  qoder: {
    id: 'qoder',
    displayName: 'Qoder',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/qoder.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/qoder-color.svg?url'),
  },
  kilocode: {
    id: 'kilocode',
    displayName: 'Kilo Code',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/kilocode.svg?url'),
  },
  langchain: {
    id: 'langchain',
    displayName: 'LangChain',
    tier: 2,
    loadMono: () => import('@lobehub/icons-static-svg/icons/langchain.svg?url'),
    loadColor: () => import('@lobehub/icons-static-svg/icons/langchain-color.svg?url'),
  },
  jetbrains: {
    id: 'jetbrains',
    displayName: 'JetBrains Junie',
    tier: 1,
    monoUrl: JETBRAINS_MONO_URL,
  },
  factory: {
    id: 'factory',
    displayName: 'Factory Droid',
    tier: 1,
    monoUrl: FACTORY_MONO_URL,
  },
  augment: {
    id: 'augment',
    displayName: 'Auggie CLI',
    tier: 1,
    monoUrl: AUGMENT_MONO_URL,
  },
  gitlab: {
    id: 'gitlab',
    displayName: 'GitLab Duo',
    tier: 1,
    monoUrl: GITLAB_MONO_URL,
  },
  dimcode: {
    id: 'dimcode',
    displayName: 'DimCode',
    tier: 1,
    monoUrl: DIMCODE_MONO_URL,
  },
  fastagent: {
    id: 'fastagent',
    displayName: 'fast-agent',
    tier: 1,
    monoUrl: FASTAGENT_MONO_URL,
  },
});

// ==============================
// 同步查询与 Tier 2 模块级去重懒加载缓存
// ==============================

const lazyAssetCache = new Map<string, ResolvedBrandRenderAsset>();
const lazyPendingMap = new Map<string, Promise<ResolvedBrandRenderAsset | null>>();

function makeCacheKey(id: AiBrandId, variant: AiBrandVariant): string {
  return `${id}:${variant}`;
}

/**
 * `[Renderer]` 判断给定字符串是否为已登记的 {@link AiBrandId}。
 */
export function isKnownAiBrandId(value: string): value is AiBrandId {
  return Object.prototype.hasOwnProperty.call(AI_BRAND_REGISTRY, value);
}

/**
 * `[Renderer]` 获取指定品牌的资产描述条目。
 */
export function getAiBrandAsset(id: AiBrandId): AiBrandAssetEntry {
  return AI_BRAND_REGISTRY[id];
}

/**
 * `[Renderer]` 同步读取可直接用于渲染的资产描述符（Tier 1 静态表或已命中的 Tier 2 内存缓存）。
 *
 * @returns 已就绪的渲染资源；若为 Tier 0 原生组件或尚未加载的 Tier 2 资产则返回 `null`
 */
export function getSyncBrandRenderAsset(
  id: AiBrandId,
  variant: AiBrandVariant,
): ResolvedBrandRenderAsset | null {
  const entry = AI_BRAND_REGISTRY[id];
  if (entry.tier === 0) return null;

  if (entry.tier === 1) {
    if (variant === 'color' && entry.colorUrl) {
      return {
        url: entry.colorUrl,
        mode: 'img',
        needsLightRing: Boolean(entry.needsLightRing),
        darkMonoUrl: entry.darkFallbackToMono ? entry.monoUrl : undefined,
      };
    }
    if (entry.monoUrl) {
      return {
        url: entry.monoUrl,
        mode: 'mask',
        needsLightRing: false,
      };
    }
    if (entry.colorUrl) {
      return {
        url: entry.colorUrl,
        mode: 'img',
        needsLightRing: Boolean(entry.needsLightRing),
      };
    }
    return null;
  }

  return lazyAssetCache.get(makeCacheKey(id, variant)) ?? null;
}

/**
 * `[Renderer]` 异步加载 Tier 2 长尾品牌的 SVG 资产并写入模块级去重缓存。
 *
 * @remarks
 * 同屏多个相同长尾品牌图标会复用同一个在途 Promise，加载异常时静默返回 `null` 由调用方保持兜底占位。
 */
export async function loadBrandRenderAsset(
  id: AiBrandId,
  variant: AiBrandVariant,
): Promise<ResolvedBrandRenderAsset | null> {
  const syncHit = getSyncBrandRenderAsset(id, variant);
  if (syncHit) return syncHit;

  const entry = AI_BRAND_REGISTRY[id];
  if (entry.tier !== 2) return null;

  const cacheKey = makeCacheKey(id, variant);
  const pending = lazyPendingMap.get(cacheKey);
  if (pending) return pending;

  const useColor = variant === 'color' && typeof entry.loadColor === 'function';
  const loader = useColor ? entry.loadColor : (entry.loadMono ?? entry.loadColor);
  if (!loader) return null;

  const mode: 'img' | 'mask' = useColor || (!entry.loadMono && Boolean(entry.loadColor)) ? 'img' : 'mask';
  const needDarkMono = mode === 'img' && Boolean(entry.darkFallbackToMono) && typeof entry.loadMono === 'function';

  const task = Promise.all([loader(), needDarkMono && entry.loadMono ? entry.loadMono() : Promise.resolve(null)])
    .then(([mod, monoMod]) => {
      const url = typeof mod?.default === 'string' ? mod.default : '';
      if (!url) return null;
      const darkMonoUrl = typeof monoMod?.default === 'string' ? monoMod.default : undefined;
      const resolved: ResolvedBrandRenderAsset = {
        url,
        mode,
        needsLightRing: mode === 'img' && Boolean(entry.needsLightRing),
        darkMonoUrl,
      };
      lazyAssetCache.set(cacheKey, resolved);
      return resolved;
    })
    .catch(() => null)
    .finally(() => {
      lazyPendingMap.delete(cacheKey);
    });

  lazyPendingMap.set(cacheKey, task);
  return task;
}
