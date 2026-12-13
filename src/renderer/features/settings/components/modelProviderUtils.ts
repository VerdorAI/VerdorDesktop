/**
 * `[Renderer]` 设置页「智能体与模型」服务商与 Bamboo 能力配置的纯格式化与状态判定辅助。
 */

import type { ModelProviderSummary__Output } from '@shared/types/index';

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

export type BambooThinkingLevel = (typeof BAMBOO_THINKING_OPTIONS)[number]['value'];

/** Bamboo 平台内置高阶能力子项清单。 */
export type BambooAssistanceKey = 'project_rename' | 'project_description' | 'session_recap';

export interface BambooCapabilityFeatureItem {
  readonly key: 'auto_title' | 'auto_tag' | 'context_summary' | 'commit_assist' | BambooAssistanceKey;
  readonly label: string;
  readonly description: string;
}

export const BAMBOO_CAPABILITY_FEATURES: readonly BambooCapabilityFeatureItem[] = [
  {
    key: 'auto_title',
    label: '自动生成会话标题',
    description: '首轮对话后自动总结简短清晰的会话标题',
  },
  {
    key: 'auto_tag',
    label: '智能标签建议',
    description: '根据对话主题提供会话标签建议',
  },
  {
    key: 'context_summary',
    label: '对话摘要与压缩辅助',
    description: '在长对话中辅助生成精炼的上下文摘要',
  },
  {
    key: 'commit_assist',
    label: '提交信息建议',
    description: '结合当前改动草拟简洁规范的提交说明',
  },
] as const;

/** 仅展示当前节点已接通的能力，不以存量开关推断支持情况。 */
export const BAMBOO_ASSISTANCE_FEATURES = [
  {
    key: 'project_rename',
    label: '建议项目名称',
    description: '请求建议时发送当前名称、标签和已有描述，确认后才改名。',
  },
  {
    key: 'project_description',
    label: '自动生成项目描述',
    description: '添加项目时另行勾选后，发送名称、标签和 README 开头。',
  },
  {
    key: 'session_recap',
    label: '自动回顾',
    description: 'Bamboo 主对话完成后发送上次回顾与最近最多 6 轮可见问答。',
  },
] as const satisfies readonly BambooCapabilityFeatureItem[];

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
