/**
 * `[Renderer]` 渲染层共享的模型服务商与平台高阶能力纯格式化及状态判定辅助。
 *
 * @remarks
 * 由设置中心下沉至 `@/lib` 以满足 `spec/0018` §三跨业务模块零直引约束，
 * 供 `features/settings` 与 `features/projects` 共同复用（对应 `design/0030`、`design/0053`、`design/0067` 与 `spec/0007`）。
 */

import type {
  GetConfigSummaryResponse__Output,
  ModelProviderSummary__Output,
} from '@shared/types/index';

// ==============================
// 导出常量配置项
// ==============================

/** Bamboo 默认思考深度分段选项。 */
export const BAMBOO_THINKING_OPTIONS = [
  { value: 'off', label: '关', dataSlot: 'bamboo-thinking-off' },
  { value: 'low', label: '轻', dataSlot: 'bamboo-thinking-low' },
  { value: 'medium', label: '均衡', dataSlot: 'bamboo-thinking-medium' },
  { value: 'high', label: '深度', dataSlot: 'bamboo-thinking-high' },
] as const;

/** Bamboo 思考深度分段合法取值联合类型（`'off' | 'low' | 'medium' | 'high'`）。 */
export type BambooThinkingLevel = (typeof BAMBOO_THINKING_OPTIONS)[number]['value'];

/** 旧版守护进程增量探测的三项辅助能力键名。 */
export type BambooAssistanceKey = 'project_rename' | 'project_description' | 'session_recap';

/** 全部 8 项平台内置高阶能力键名联合类型（`design/0067`）。 */
export type BambooCapabilityFeatureKey =
  | 'auto_title'
  | 'session_recap'
  | 'next_action_suggestions'
  | 'auto_tag'
  | 'context_summary'
  | 'commit_assist'
  | 'project_rename'
  | 'project_description';

/** 单条平台内置高阶能力配置项展示元数据。 */
export interface BambooCapabilityFeatureItem {
  readonly key: BambooCapabilityFeatureKey;
  readonly label: string;
  readonly description: string;
}

/**
 * 全部 8 项平台内置高阶能力的权威展示清单（按 2×4 对称网格顺序排列，覆盖全部主对话，`design/0067`）。
 */
export const PLATFORM_CAPABILITY_FEATURES: readonly BambooCapabilityFeatureItem[] = [
  {
    key: 'auto_title',
    label: '自动生成会话标题',
    description: '所有主对话首轮问答后发送首轮内容生成简短清晰的对话标题，手动改名后将锁定，也可在编辑对话中重新生成。',
  },
  {
    key: 'session_recap',
    label: '自动回顾',
    description: '所有主对话完成并停顿片刻后整理当前进展与已确认结论，随时可刷新或清除。',
  },
  {
    key: 'next_action_suggestions',
    label: '下一步推荐',
    description: '对话结束后在回顾下方提供 2–3 个可直接点击发送的后续建议，快速承接下一步操作。',
  },
  {
    key: 'auto_tag',
    label: '智能标签建议',
    description: '对话结束后可从已有标签中自动添加或移除会话标签，也可按需推荐；不会自动新建、修改或删除全局标签定义。',
  },
  {
    key: 'context_summary',
    label: '对话摘要与压缩辅助',
    description: '在长对话压缩与跨智能体切换接续时发送较早历史内容，生成精炼上下文摘要。',
  },
  {
    key: 'commit_assist',
    label: '提交信息建议',
    description: '在提交区域点击生成草稿时发送已暂存的非敏感改动内容，草拟简洁规范的提交说明，不自动提交。',
  },
  {
    key: 'project_rename',
    label: '建议项目名称',
    description: '在项目库或任意主对话中请求建议时发送项目名称、标签与简介，确认后才改名。',
  },
  {
    key: 'project_description',
    label: '自动生成项目描述',
    description: '添加或编辑项目时按需发送名称、标签与项目 README 开头，生成一句用途简介且不覆盖手写内容。',
  },
] as const;

const FEATURE_BY_KEY = new Map<BambooCapabilityFeatureKey, BambooCapabilityFeatureItem>(
  PLATFORM_CAPABILITY_FEATURES.map((item) => [item.key, item]),
);

/** 旧版守护进程基础 4 项平台高阶能力清单（与 {@link PLATFORM_CAPABILITY_FEATURES} 共享文案真源）。 */
export const BAMBOO_CAPABILITY_FEATURES: readonly BambooCapabilityFeatureItem[] = [
  FEATURE_BY_KEY.get('auto_title')!,
  FEATURE_BY_KEY.get('auto_tag')!,
  FEATURE_BY_KEY.get('context_summary')!,
  FEATURE_BY_KEY.get('commit_assist')!,
] as const;

/** 旧版守护进程经 `bambooAssistanceSupported` 探测的三项辅助能力清单。 */
export const BAMBOO_ASSISTANCE_FEATURES: readonly BambooCapabilityFeatureItem[] = [
  FEATURE_BY_KEY.get('project_rename')!,
  FEATURE_BY_KEY.get('project_description')!,
  FEATURE_BY_KEY.get('session_recap')!,
] as const;

/**
 * 依据当前设备服务的能力自省清单解析应展示的平台高阶能力子项。
 *
 * @remarks
 * 新版服务优先按 `supportedPlatformCapabilities` 门控并依 {@link PLATFORM_CAPABILITY_FEATURES}
 * 统一顺序展示；当连接旧版服务返回空数组时，自动回退至 `bambooAssistanceSupported` + 基础 4 项逻辑。
 */
export function resolveSupportedPlatformCapabilityFeatures(
  summary?: Pick<
    GetConfigSummaryResponse__Output,
    'supportedPlatformCapabilities' | 'bambooAssistanceSupported'
  > | null,
): readonly BambooCapabilityFeatureItem[] {
  const declared = summary?.supportedPlatformCapabilities ?? [];
  if (declared.length > 0) {
    const supportedSet = new Set(declared);
    return PLATFORM_CAPABILITY_FEATURES.filter((item) => supportedSet.has(item.key));
  }
  if (summary?.bambooAssistanceSupported === true) {
    return [...BAMBOO_ASSISTANCE_FEATURES, ...BAMBOO_CAPABILITY_FEATURES];
  }
  return BAMBOO_CAPABILITY_FEATURES;
}

/** 将后台调用记录中的能力键名映射为自然中文标签（严禁向界面裸露内部键名或底层机制词）。 */
export function formatPlatformCapabilityLabel(feature?: string | null): string {
  const key = (feature ?? '').trim();
  const matched = FEATURE_BY_KEY.get(key as BambooCapabilityFeatureKey);
  if (matched) return matched.label;
  if (key === 'post_turn_bundle') return '对话整理';
  if (key === 'capability_test') return '模型测试调用';
  if (key === 'diagnostic_assist') return '异常原因辅助分析';
  return '平台高阶能力';
}

/** 将后台调用记录的触发来源映射为面向用户的简洁中文文案。 */
export function formatPlatformActivityTriggerLabel(trigger?: string | null): string {
  const value = (trigger ?? '').trim().toLowerCase();
  if (value === 'auto') return '自动触发';
  if (value === 'manual') return '手动触发';
  if (value === 'test') return '测试调用';
  return '后台调用';
}

/** 将后台调用记录的执行状态映射为语义徽章文案与配色变体。 */
export function formatPlatformActivityStatusMeta(status?: string | null): {
  readonly label: string;
  readonly variant: 'default' | 'destructive' | 'muted' | 'secondary';
} {
  const value = (status ?? '').trim().toLowerCase();
  if (value === 'ok') return { label: '成功', variant: 'default' };
  if (value === 'failed') return { label: '失败', variant: 'destructive' };
  if (value === 'skipped') return { label: '已跳过', variant: 'muted' };
  return { label: '已记录', variant: 'secondary' };
}

/** 支持选择的接口协议选项。 */
export const PROVIDER_API_PROTOCOL_OPTIONS = [
  { value: 'openai-completions', label: 'OpenAI 兼容' },
  { value: 'openai-responses', label: 'OpenAI Responses' },
  { value: 'anthropic-messages', label: 'Anthropic' },
  { value: 'google-generative-ai', label: 'Google Gemini' },
] as const;

const ENV_VAR_EXPR_PATTERN = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;

// ==============================
// 导出状态与异常判定辅助
// ==============================

/**
 * 判定单个模型服务商是否处于可用就绪态（至少配置 1 个模型，且已保存密钥或声明本机免密钥）。
 */
export function isProviderReady(provider: ModelProviderSummary__Output): boolean {
  const hasModels = Array.isArray(provider.models) && provider.models.length > 0;
  return hasModels && (Boolean(provider.authConfigured) || Boolean(provider.authOptional));
}

/**
 * 判定异常是否属于旧版设备服务未实现对应接口（gRPC `UNIMPLEMENTED` / HTTP 501）。
 */
export function isConfigRpcUnimplemented(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const errObj = error as { grpcCode?: unknown; code?: unknown; rawCode?: unknown };
    if (errObj.grpcCode === 12 || errObj.code === 12) return true;
    for (const candidate of [errObj.code, errObj.rawCode]) {
      if (typeof candidate === 'string' && candidate.trim().toLowerCase() === 'unimplemented') {
        return true;
      }
    }
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    /\bUNIMPLEMENTED\b/i.test(message) ||
    /\bHTTP\s+501\b/i.test(message) ||
    /\bunknown\s+(?:service|method)\b/i.test(message)
  );
}

/**
 * 归一化 Bamboo 思考深度取值至合法四档（缺省回退 `'medium'`）。
 */
export function normalizeBambooThinkingLevel(raw?: string | null): BambooThinkingLevel {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === 'off' || value === 'none') return 'off';
  if (value === 'low' || value === 'minimal') return 'low';
  if (value === 'high' || value === 'max' || value === 'deep') return 'high';
  return 'medium';
}

// ==============================
// 导出界面展示格式化辅助
// ==============================

/**
 * 将协议标识格式化为面向用户的简洁中文协议标签。
 */
export function formatApiProtocolLabel(api?: string | null): string {
  const value = (api ?? '').trim().toLowerCase();
  if (value.includes('anthropic')) return 'Anthropic';
  if (value.includes('google') || value.includes('gemini')) return 'Gemini';
  return 'OpenAI 兼容';
}

/**
 * 提取接口地址域名供列表摘要紧凑展示。
 */
export function extractEndpointDomain(baseUrl?: string | null): string {
  const trimmed = (baseUrl ?? '').trim();
  if (!trimmed) return '默认官方地址';
  try {
    const parsed = new URL(trimmed);
    return parsed.host || trimmed;
  } catch {
    return trimmed;
  }
}

/**
 * 检测接口地址是否为非本机的明文 `http://` 地址（用于展示低饱和琥珀安全提示）。
 */
export function isInsecureRemoteHttpUrl(baseUrl?: string | null): boolean {
  const trimmed = (baseUrl ?? '').trim();
  if (!/^http:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    return host !== 'localhost' && host !== '127.0.0.1' && host !== '::1' && host !== '[::1]';
  } catch {
    return true;
  }
}

/**
 * 生成服务商脱敏密钥状态展示文案与语义色调。
 */
export function formatAuthStatusPresentation(provider: ModelProviderSummary__Output): {
  readonly label: string;
  readonly tone: 'ready' | 'local' | 'missing';
} {
  if (provider.authConfigured) {
    const hint = (provider.authHint ?? '').trim();
    if (ENV_VAR_EXPR_PATTERN.test(hint)) {
      return { label: `环境变量 · ${hint}`, tone: 'ready' };
    }
    if (hint) {
      return { label: `已保存 · ${hint}`, tone: 'ready' };
    }
    return { label: '已保存密钥', tone: 'ready' };
  }
  if (provider.authOptional) {
    return { label: '免密钥（本机）', tone: 'local' };
  }
  return { label: '未配置密钥', tone: 'missing' };
}

/**
 * 将上下文窗口 Token 数值格式化为简短徽标文本（如 `200K` / `1M`）。
 */
export function formatContextWindowShort(raw?: string | number | null): string {
  const n = typeof raw === 'number' ? raw : Number(raw ?? 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (n >= 1_000) {
    return `${Math.round(n / 1_000)}K`;
  }
  return String(Math.round(n));
}

/**
 * 将用户输入的环境变量名归一化为 `${ENV_VAR}` 表达式；非法变量名返回空串。
 */
export function normalizeEnvVarExpression(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const unwrapped = trimmed.replace(/^\$\{?/, '').replace(/\}$/, '').trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(unwrapped)) {
    return '';
  }
  return `\${${unwrapped}}`;
}

/**
 * 从脱敏 `authHint` 提取纯环境变量名（若为 `${VAR}` 形态），用于编辑已有环境变量服务商时回填变量名。
 */
export function extractEnvVarNameFromHint(authHint?: string | null): string {
  const trimmed = (authHint ?? '').trim();
  if (!ENV_VAR_EXPR_PATTERN.test(trimmed)) return '';
  return trimmed.slice(2, -1);
}

/**
 * 根据展示名与预置标识生成稳定且不与现有冲突的 `providerId`。
 */
export function deriveProviderIdSlug(
  displayName: string,
  presetId: string,
  existingIds: ReadonlySet<string>,
): string {
  const isCustomPreset = !presetId || presetId.startsWith('custom_');
  const slugFromName = displayName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const base = (!isCustomPreset ? presetId : slugFromName || presetId.replace(/^custom_/, 'custom-')) || 'custom-provider';
  if (!existingIds.has(base)) {
    return base;
  }
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${base}-${i}`;
    if (!existingIds.has(candidate)) {
      return candidate;
    }
  }
  return `${base}-${Date.now()}`;
}
