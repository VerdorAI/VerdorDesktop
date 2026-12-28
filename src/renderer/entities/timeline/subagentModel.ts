/**
 * `[Renderer]` 外部子代理模型归一化、权威度择优、继承边界判定与友好展示名解析（`BUG 0188`）。
 *
 * @remarks
 * 严格遵循 `spec/0007`（L0–L2 面向用户的自然语言表达，不暴露 `inherit`/`default` 等占位词，
 * 未知模型诚实隐藏，绝不硬编「默认模型」）与 `design/0038` 子代理隔离契约。
 */

import type {
  SessionConfigOption__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import type { ExternalSubagentState, ToolCallTimelineItem } from './types';

// ==============================
// 导出模型占位词归一化与权威度择优
// ==============================

const SUBAGENT_MODEL_PLACEHOLDERS = new Set([
  'inherit',
  'default',
  'auto',
  '<synthetic>',
  'synthetic',
  'none',
  'null',
]);

const SUBAGENT_MODEL_EXPLICIT_INHERIT = new Set(['inherit', 'default', 'auto']);

const SHORT_MODEL_ALIASES = new Set([
  'pro',
  'flash',
  'flash_lite',
  'flash-lite',
  'lite',
  'haiku',
  'sonnet',
  'opus',
  'mini',
  'fast',
  'smart',
  'reasoning',
]);

/** 判断原始模型字符串是否为无具体指向的继承/合成占位词。 */
export function isSubagentModelPlaceholder(raw?: string | null): boolean {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return true;
  return SUBAGENT_MODEL_PLACEHOLDERS.has(trimmed.toLowerCase());
}

/** 判断入参模型值是否显式表达「继承当前对话默认模型」（如 `inherit` / `default` / `auto`）。 */
export function isExplicitInheritModelValue(raw?: string | null): boolean {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return false;
  return SUBAGENT_MODEL_EXPLICIT_INHERIT.has(trimmed.toLowerCase());
}

/** 归一化子代理模型标识，剔除首尾空白及 `inherit`/`default`/`auto`/`<synthetic>` 等占位词。 */
export function normalizeSubagentModelId(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || SUBAGENT_MODEL_PLACEHOLDERS.has(trimmed.toLowerCase())) {
    return '';
  }
  return trimmed;
}

function isShortAliasOrDisplayLabel(model: string): boolean {
  if (/\s/.test(model)) return true;
  return SHORT_MODEL_ALIASES.has(model.toLowerCase());
}

function isCanonicalRuntimeModelId(model: string): boolean {
  if (!model || isShortAliasOrDisplayLabel(model)) return false;
  return /[-/.:]/.test(model);
}

/**
 * 在已有模型 `prevModel` 与新值 `nextModel` 之间择优保留权威子代理模型：
 * - 空值或占位词不冲空已有模型；
 * - 若 `prevModel` 已是规范运行时模型 ID（如 `gemini-4-carbon-high`、`claude-haiku-4-5-20251001`），
 *   不被短别名或含空格展示名（如 `pro`、`haiku`、`Gemini Carbon (High)`）反向降级；
 * - 其余非空有效新值正常升级覆写。
 */
export function selectAuthoritativeSubagentModel(
  prevModel?: string | null,
  nextModel?: string | null,
): string {
  const prev = normalizeSubagentModelId(prevModel);
  const next = normalizeSubagentModelId(nextModel);
  if (!next) return prev;
  if (!prev) return next;
  if (isCanonicalRuntimeModelId(prev) && !isCanonicalRuntimeModelId(next)) {
    return prev;
  }
  return next;
}

// ==============================
// 导出父会话活跃模型提取与同引擎继承边界判定
// ==============================

function stripCompositeProviderPrefix(rawModel: string): string {
  const trimmed = rawModel.trim();
  const sepIdx = trimmed.indexOf('::');
  if (sepIdx > 0 && sepIdx + 2 < trimmed.length) {
    return trimmed.slice(sepIdx + 2).trim();
  }
  return trimmed;
}

function isModelConfigOption(opt: SessionConfigOption__Output | null | undefined): boolean {
  if (!opt) return false;
  const cat = (opt.category ?? '').trim().toLowerCase();
  const id = (opt.id ?? '').trim().toLowerCase();
  return cat === 'model' || id === 'model';
}

/**
 * 提取会话当前实际生效的模型 ID：优先读 `session.modelId`，
 * 若会话以引擎默认模型启动导致 `session.modelId` 为空，则回退读取 `configOptions` 中的 `model` 当前值。
 */
export function extractSessionActiveModelId(
  session?: Pick<SessionSummary__Output, 'modelId'> | null,
  configOptions?: readonly SessionConfigOption__Output[] | null,
): string {
  const direct = normalizeSubagentModelId(session?.modelId);
  if (direct) return direct;
  if (!configOptions || configOptions.length === 0) return '';
  for (const opt of configOptions) {
    if (!isModelConfigOption(opt)) continue;
    const rawVal = stripCompositeProviderPrefix(opt.currentValue ?? '');
    const normalized = normalizeSubagentModelId(rawVal);
    if (normalized) return normalized;
  }
  return '';
}

function normalizeToolLeafName(toolName?: string | null): string {
  const raw = (toolName ?? '').trim().toLowerCase();
  if (!raw) return '';
  const dunderIdx = raw.lastIndexOf('__');
  const afterDunder = dunderIdx >= 0 ? raw.slice(dunderIdx + 2) : raw;
  const sepIdx = Math.max(
    afterDunder.lastIndexOf(':'),
    afterDunder.lastIndexOf('.'),
    afterDunder.lastIndexOf('/'),
  );
  return (sepIdx >= 0 ? afterDunder.slice(sepIdx + 1) : afterDunder).trim();
}

const SAME_ENGINE_INHERIT_TOOLS = new Set([
  'invoke_subagent',
  'swarm',
  'agent',
  'task',
  'collabagenttoolcall',
  'subagentactivity',
  'spawn_agent',
  'codebase_investigator',
]);

/**
 * 判定未显式上报自身模型的外部子代理是否可以诚实回退为「继承父会话模型」。
 *
 * @remarks
 * - `browser_subagent` 内部使用专用浏览器操控模型，绝不冒充父会话模型；
 * - 未关联委派工具且非已知同引擎前缀的泛化 ACP 原生子代理（`acp_native`）亦不盲目套用父模型。
 */
export function canSubagentInheritParentModel(params: {
  readonly toolName?: string | null;
  readonly subagentId?: string | null;
  readonly recognitionTier?: string | null;
  readonly explicitInherit?: boolean;
}): boolean {
  const leafTool = normalizeToolLeafName(params.toolName);
  if (leafTool === 'browser_subagent') {
    return false;
  }
  if (params.explicitInherit) {
    return true;
  }
  if (leafTool && SAME_ENGINE_INHERIT_TOOLS.has(leafTool)) {
    return true;
  }
  const cleanId = (params.subagentId ?? '').trim().toLowerCase();
  if (
    cleanId.startsWith('agy-subagent:') ||
    cleanId.startsWith('claude-task:') ||
    cleanId.startsWith('claude-agent:') ||
    cleanId.startsWith('codex-collab:') ||
    cleanId.startsWith('codex-thread:') ||
    cleanId.startsWith('meta:')
  ) {
    return true;
  }
  return (params.recognitionTier ?? '').trim().toLowerCase() === 'meta_transcript';
}

/** 经三级优先级裁决后解析出的子代理生效模型信息。 */
export interface ResolvedSubagentModel {
  readonly modelId: string;
  readonly modelProvider: string;
  readonly inherited: boolean;
}

/**
 * 按「Daemon 权威上报模型 > 父委派工具显式非占位模型 > 同引擎继承父会话模型」三级优先级解析子代理有效模型。
 */
export function resolveSubagentEffectiveModel(params: {
  readonly externalSubagent?: ExternalSubagentState | null;
  readonly parentTool?: ToolCallTimelineItem | null;
  readonly session?: SessionSummary__Output | null;
  readonly configOptions?: readonly SessionConfigOption__Output[] | null;
}): ResolvedSubagentModel {
  const { externalSubagent, parentTool, session, configOptions } = params;
  const extModel = normalizeSubagentModelId(externalSubagent?.modelId);
  const subMeta = parentTool?.activity.subagent;
  const toolModel = normalizeSubagentModelId(subMeta?.model);
  const explicitInherit = Boolean(subMeta?.inheritModel);
  const authoritative = selectAuthoritativeSubagentModel(toolModel, extModel);

  if (authoritative) {
    return {
      modelId: authoritative,
      modelProvider: (externalSubagent?.modelProvider ?? '').trim(),
      inherited: explicitInherit && !toolModel,
    };
  }

  const parentModel = extractSessionActiveModelId(session, configOptions);
  if (
    parentModel &&
    canSubagentInheritParentModel({
      toolName: parentTool?.toolName,
      subagentId: externalSubagent?.subagentId,
      recognitionTier: externalSubagent?.recognitionTier,
      explicitInherit,
    })
  ) {
    return {
      modelId: parentModel,
      modelProvider: (session?.modelProvider ?? '').trim(),
      inherited: true,
    };
  }

  return { modelId: '', modelProvider: '', inherited: false };
}

// ==============================
// 导出目录反查与友好模型名格式化
// ==============================

/** 面向顶栏徽标、实况看板与悬停提示展示的子代理模型呈现元数据。 */
export interface SubagentModelPresentation {
  /** 面向顶栏徽标与看板行展示的简洁友好名称（如 `Gemini Carbon (High)`、`Claude Haiku 4.5`）。 */
  readonly label: string;
  /** 悬停提示展示的完整模型信息（含供应方与原始 ID）。 */
  readonly fullTitle: string;
  /** 归一化后的原始模型标识。 */
  readonly rawModelId: string;
}

function matchChoiceLabelInOptions(
  options: readonly SessionConfigOption__Output[] | null | undefined,
  rawLower: string,
  tailLower: string,
): string {
  if (!options || options.length === 0) return '';
  for (const opt of options) {
    if (!isModelConfigOption(opt)) continue;
    for (const choice of opt.choices ?? []) {
      const val = (choice.value ?? '').trim();
      const label = (choice.label ?? '').trim();
      if (!val || !label) continue;
      const valLower = val.toLowerCase();
      const valStripped = stripCompositeProviderPrefix(val).toLowerCase();
      const valTail = valStripped.includes('/')
        ? (valStripped.split('/').pop() ?? valStripped)
        : valStripped;
      if (
        valLower === rawLower ||
        valStripped === rawLower ||
        valTail === tailLower ||
        label.toLowerCase() === rawLower
      ) {
        return label;
      }
    }
  }
  return '';
}

function capitalizeWord(word: string): string {
  if (!word) return '';
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

function formatEffortSuffix(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (lower === 'xhigh') return 'XHigh';
  if (lower === 'high') return 'High';
  if (lower === 'medium') return 'Medium';
  if (lower === 'low') return 'Low';
  return capitalizeWord(lower);
}

/**
 * 将原始模型 ID 智能美化为简洁、保留核心代号与档位区分度的友好展示名（不丢弃 Carbon/Neon/Effort 等关键后缀）。
 */
export function formatReadableModelSlug(rawModelId: string): string {
  const normalized = normalizeSubagentModelId(rawModelId);
  if (!normalized) return '';
  const stripped = stripCompositeProviderPrefix(normalized);
  const tail = stripped.includes('/') ? (stripped.split('/').pop() ?? stripped) : stripped;

  // 含空格的官方展示名（如 "Gemini Carbon (High)"）直接保留。
  if (/\s/.test(tail)) {
    return tail;
  }

  const lower = tail.toLowerCase();

  // Gemini 4 代号系列（如 gemini-4-carbon-high / gemini-4-neon-xhigh / gemini-4-helium-medium）
  const geminiCodenameMatch =
    /^gemini[-_]([\d.]+)[-_](carbon|neon|helium|hydrogen|argon)(?:[-_](xhigh|high|medium|low))?$/i.exec(
      lower,
    );
  if (geminiCodenameMatch) {
    const codename = capitalizeWord(geminiCodenameMatch[2]!);
    const effort = geminiCodenameMatch[3] ? ` (${formatEffortSuffix(geminiCodenameMatch[3])})` : '';
    return `Gemini ${codename}${effort}`;
  }

  // Gemini 标准系列（如 gemini-2.5-pro / gemini-2.5-flash-lite / gemini-3-pro-preview）
  const geminiStdMatch =
    /^gemini[-_]([\d.]+)[-_](pro|flash[-_]?lite|flash)(?:[-_](preview|exp|thinking|high|medium|low))?$/i.exec(
      lower,
    );
  if (geminiStdMatch) {
    const variantRaw = geminiStdMatch[2]!.toLowerCase();
    const variant = variantRaw.includes('lite')
      ? 'Flash Lite'
      : variantRaw === 'flash'
        ? 'Flash'
        : 'Pro';
    const extra = geminiStdMatch[3] ? ` ${formatEffortSuffix(geminiStdMatch[3])}` : '';
    return `Gemini ${geminiStdMatch[1]} ${variant}${extra}`;
  }

  // Claude 4+ 与 3.x 系列
  const claudeNewMatch = /claude[-_](sonnet|opus|haiku)[-_](\d+)(?:[.-](\d+))?/i.exec(lower);
  if (claudeNewMatch) {
    const tier = capitalizeWord(claudeNewMatch[1]!);
    const ver = claudeNewMatch[3]
      ? `${claudeNewMatch[2]}.${claudeNewMatch[3]}`
      : claudeNewMatch[2]!;
    return `Claude ${tier} ${ver}`;
  }
  const claudeOldMatch = /claude[-_](\d+)[.-](\d+)[-_](sonnet|opus|haiku)/i.exec(lower);
  if (claudeOldMatch) {
    const tier = capitalizeWord(claudeOldMatch[3]!);
    return `Claude ${tier} ${claudeOldMatch[1]}.${claudeOldMatch[2]}`;
  }

  // GPT / Codex 系列
  const gptMatch = /^(gpt[-_][\d.]+(?:[-_](?:mini|nano|turbo|codex|pro))?)/i.exec(lower);
  if (gptMatch) {
    return gptMatch[1]!.replace(/^gpt/i, 'GPT').replace(/_/g, '-');
  }

  // DeepSeek 系列
  const deepseekMatch = /^deepseek[-_](r\d+|v\d+(?:\.\d+)?)/i.exec(lower);
  if (deepseekMatch) {
    return `DeepSeek ${deepseekMatch[1]!.toUpperCase()}`;
  }

  // 常见短别名（pro / flash / flash_lite / haiku / sonnet / opus）
  if (lower === 'flash_lite' || lower === 'flash-lite') return 'Flash Lite';
  if (SHORT_MODEL_ALIASES.has(lower)) {
    return capitalizeWord(lower);
  }

  return tail;
}

/**
 * 优先通过当前会话 `configOptions` 反查官方模型标签，
 * 未命中时使用 {@link formatReadableModelSlug} 友好化展示；模型为空或占位词时诚实返回 `null`。
 */
export function formatSubagentModelPresentation(params: {
  readonly modelId?: string | null;
  readonly modelProvider?: string | null;
  readonly configOptions?: readonly SessionConfigOption__Output[] | null;
}): SubagentModelPresentation | null {
  const rawModelId = normalizeSubagentModelId(params.modelId);
  if (!rawModelId) return null;

  const stripped = stripCompositeProviderPrefix(rawModelId);
  const rawLower = stripped.toLowerCase();
  const tailLower = rawLower.includes('/') ? (rawLower.split('/').pop() ?? rawLower) : rawLower;

  const matchedLabel = matchChoiceLabelInOptions(params.configOptions, rawLower, tailLower);
  const label = matchedLabel || formatReadableModelSlug(rawModelId);
  const cleanProvider = (params.modelProvider ?? '').trim();
  const fullCore = cleanProvider ? `${cleanProvider} / ${rawModelId}` : rawModelId;
  const fullTitle =
    label.toLowerCase() === rawModelId.toLowerCase() ? fullCore : `${label} · ${fullCore}`;

  return { label, fullTitle, rawModelId };
}
