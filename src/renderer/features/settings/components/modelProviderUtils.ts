/**
 * `[Renderer]` 设置中心模型服务商与平台高阶能力国际化辅助及兼容再导出。
 *
 * @remarks
 * 纯逻辑与兼容常量承接自 `@/lib/modelProviderUtils`，本模块额外提供响应界面语言热切换的
 * `t` 参数化版本（缺省自动读取 `rendererI18n` 当前语种），供 `settings/components/**` 统一复用。
 */

import type {
  GetConfigSummaryResponse__Output,
  HarnessInstallStage__Output,
  ModelProviderSummary__Output,
} from '@shared/types/index';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import {
  BAMBOO_ASSISTANCE_FEATURES,
  BAMBOO_CAPABILITY_FEATURES,
  BAMBOO_THINKING_OPTIONS,
  PLATFORM_CAPABILITY_FEATURES,
  PROVIDER_API_PROTOCOL_OPTIONS,
  deriveProviderIdSlug,
  extractEnvVarNameFromHint,
  formatContextWindowShort,
  isConfigRpcUnimplemented,
  isInsecureRemoteHttpUrl,
  isProviderReady,
  normalizeBambooThinkingLevel,
  normalizeEnvVarExpression,
  type BambooAssistanceKey,
  type BambooCapabilityFeatureItem,
  type BambooCapabilityFeatureKey,
  type BambooThinkingLevel,
} from '@/lib/modelProviderUtils';

export {
  BAMBOO_ASSISTANCE_FEATURES,
  BAMBOO_CAPABILITY_FEATURES,
  BAMBOO_THINKING_OPTIONS,
  PLATFORM_CAPABILITY_FEATURES,
  PROVIDER_API_PROTOCOL_OPTIONS,
  deriveProviderIdSlug,
  extractEnvVarNameFromHint,
  formatContextWindowShort,
  isConfigRpcUnimplemented,
  isInsecureRemoteHttpUrl,
  isProviderReady,
  normalizeBambooThinkingLevel,
  normalizeEnvVarExpression,
  type BambooAssistanceKey,
  type BambooCapabilityFeatureItem,
  type BambooCapabilityFeatureKey,
  type BambooThinkingLevel,
};

// ==============================
// 导出国际化翻译契约与动态选项辅助
// ==============================

/** `settings` 命名空间翻译函数签名。 */
export type SettingsTranslateFn = (key: string, options?: Record<string, unknown>) => string;

function resolveSettingsT(t?: SettingsTranslateFn): SettingsTranslateFn {
  if (t) return t;
  return (key: string, options?: Record<string, unknown>): string => {
    const result = rendererI18n.t(key, {
      ns: 'settings',
      lng: getActiveRendererLocale(),
      ...(options ?? {}),
    });
    return typeof result === 'string' ? result : String(result);
  };
}

const ENV_VAR_EXPR_PATTERN = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;

const PLATFORM_CAPABILITY_KEYS: readonly BambooCapabilityFeatureKey[] = [
  'auto_title',
  'session_recap',
  'next_action_suggestions',
  'auto_tag',
  'context_summary',
  'commit_assist',
  'project_rename',
  'project_description',
] as const;

const LEGACY_BASE_CAPABILITY_KEYS: readonly BambooCapabilityFeatureKey[] = [
  'auto_title',
  'auto_tag',
  'context_summary',
  'commit_assist',
] as const;

const LEGACY_ASSISTANCE_CAPABILITY_KEYS: readonly BambooCapabilityFeatureKey[] = [
  'project_rename',
  'project_description',
  'session_recap',
] as const;

const CAPABILITY_KEY_SET = new Set<string>(PLATFORM_CAPABILITY_KEYS);

/** 返回随当前界面语言动态生成的 Bamboo 默认思考深度选项。 */
export function getBambooThinkingOptions(t?: SettingsTranslateFn): ReadonlyArray<{
  readonly value: BambooThinkingLevel;
  readonly label: string;
  readonly dataSlot: string;
}> {
  const tr = resolveSettingsT(t);
  return [
    { value: 'off', label: tr('components.utils.thinkingOptions.off'), dataSlot: 'bamboo-thinking-off' },
    { value: 'low', label: tr('components.utils.thinkingOptions.low'), dataSlot: 'bamboo-thinking-low' },
    { value: 'medium', label: tr('components.utils.thinkingOptions.medium'), dataSlot: 'bamboo-thinking-medium' },
    { value: 'high', label: tr('components.utils.thinkingOptions.high'), dataSlot: 'bamboo-thinking-high' },
  ];
}

/** 返回随当前界面语言动态生成的模型服务商接口协议选项。 */
export function getProviderApiProtocolOptions(t?: SettingsTranslateFn): ReadonlyArray<{
  readonly value: string;
  readonly label: string;
}> {
  const tr = resolveSettingsT(t);
  return [
    { value: 'openai-completions', label: tr('components.utils.apiProtocols.openaiCompletions') },
    { value: 'openai-responses', label: tr('components.utils.apiProtocols.openaiResponses') },
    { value: 'anthropic-messages', label: tr('components.utils.apiProtocols.anthropicMessages') },
    { value: 'google-generative-ai', label: tr('components.utils.apiProtocols.googleGenerativeAi') },
  ];
}

function buildCapabilityFeatureItem(
  key: BambooCapabilityFeatureKey,
  tr: SettingsTranslateFn,
): BambooCapabilityFeatureItem {
  return {
    key,
    label: tr(`components.utils.capabilities.${key}.label`),
    description: tr(`components.utils.capabilities.${key}.description`),
  };
}

/**
 * 依据当前设备服务的能力自省清单解析应展示的平台高阶能力子项（支持热切语言）。
 */
export function resolveSupportedPlatformCapabilityFeatures(
  summary?: Pick<
    GetConfigSummaryResponse__Output,
    'supportedPlatformCapabilities' | 'bambooAssistanceSupported'
  > | null,
  t?: SettingsTranslateFn,
): readonly BambooCapabilityFeatureItem[] {
  const tr = resolveSettingsT(t);
  const declared = summary?.supportedPlatformCapabilities ?? [];
  if (declared.length > 0) {
    const supportedSet = new Set(declared);
    return PLATFORM_CAPABILITY_KEYS.filter((key) => supportedSet.has(key)).map((key) =>
      buildCapabilityFeatureItem(key, tr),
    );
  }
  if (summary?.bambooAssistanceSupported === true) {
    return [...LEGACY_ASSISTANCE_CAPABILITY_KEYS, ...LEGACY_BASE_CAPABILITY_KEYS].map((key) =>
      buildCapabilityFeatureItem(key, tr),
    );
  }
  return LEGACY_BASE_CAPABILITY_KEYS.map((key) => buildCapabilityFeatureItem(key, tr));
}

/** 将后台调用记录中的能力键名映射为自然语言标签（向后兼容无 `t` 调用）。 */
export function formatPlatformCapabilityLabel(
  feature?: string | null,
  t?: SettingsTranslateFn,
): string {
  const tr = resolveSettingsT(t);
  const key = (feature ?? '').trim();
  if (CAPABILITY_KEY_SET.has(key)) {
    return tr(`components.utils.capabilities.${key}.label`);
  }
  if (key === 'post_turn_bundle') return tr('components.utils.capabilityLabels.postTurnBundle');
  if (key === 'capability_test') return tr('components.utils.capabilityLabels.capabilityTest');
  if (key === 'diagnostic_assist') return tr('components.utils.capabilityLabels.diagnosticAssist');
  return tr('components.utils.capabilityLabels.default');
}

/** 将后台调用记录的触发来源映射为面向用户的简洁文案（向后兼容无 `t` 调用）。 */
export function formatPlatformActivityTriggerLabel(
  trigger?: string | null,
  t?: SettingsTranslateFn,
): string {
  const tr = resolveSettingsT(t);
  const value = (trigger ?? '').trim().toLowerCase();
  if (value === 'auto') return tr('components.utils.activityTriggers.auto');
  if (value === 'manual') return tr('components.utils.activityTriggers.manual');
  if (value === 'test') return tr('components.utils.activityTriggers.test');
  return tr('components.utils.activityTriggers.default');
}

/** 将后台调用记录的执行状态映射为语义徽章文案与配色变体（向后兼容无 `t` 调用）。 */
export function formatPlatformActivityStatusMeta(
  status?: string | null,
  t?: SettingsTranslateFn,
): {
  readonly label: string;
  readonly variant: 'default' | 'destructive' | 'muted' | 'secondary';
} {
  const tr = resolveSettingsT(t);
  const value = (status ?? '').trim().toLowerCase();
  if (value === 'ok') return { label: tr('components.utils.activityStatus.ok'), variant: 'default' };
  if (value === 'failed') {
    return { label: tr('components.utils.activityStatus.failed'), variant: 'destructive' };
  }
  if (value === 'skipped') {
    return { label: tr('components.utils.activityStatus.skipped'), variant: 'muted' };
  }
  return { label: tr('components.utils.activityStatus.default'), variant: 'secondary' };
}

/** 将协议标识格式化为面向用户的简洁协议标签。 */
export function formatApiProtocolLabel(
  api?: string | null,
  t?: SettingsTranslateFn,
): string {
  const tr = resolveSettingsT(t);
  const value = (api ?? '').trim().toLowerCase();
  if (value.includes('anthropic')) return tr('components.utils.apiProtocols.anthropicMessages');
  if (value.includes('google') || value.includes('gemini')) {
    return tr('components.utils.apiProtocols.geminiShort');
  }
  return tr('components.utils.apiProtocols.openaiCompletions');
}

/** 提取接口地址域名供列表摘要紧凑展示。 */
export function extractEndpointDomain(
  baseUrl?: string | null,
  t?: SettingsTranslateFn,
): string {
  const tr = resolveSettingsT(t);
  const trimmed = (baseUrl ?? '').trim();
  if (!trimmed) return tr('components.utils.defaultOfficialEndpoint');
  try {
    const parsed = new URL(trimmed);
    return parsed.host || trimmed;
  } catch {
    return trimmed;
  }
}

/** 生成服务商脱敏密钥状态展示文案与语义色调。 */
export function formatAuthStatusPresentation(
  provider: ModelProviderSummary__Output,
  t?: SettingsTranslateFn,
): {
  readonly label: string;
  readonly tone: 'ready' | 'local' | 'missing';
} {
  const tr = resolveSettingsT(t);
  if (provider.authConfigured) {
    const hint = (provider.authHint ?? '').trim();
    if (ENV_VAR_EXPR_PATTERN.test(hint)) {
      return { label: tr('components.utils.authStatus.envVar', { hint }), tone: 'ready' };
    }
    if (hint) {
      return { label: tr('components.utils.authStatus.savedWithHint', { hint }), tone: 'ready' };
    }
    return { label: tr('components.utils.authStatus.saved'), tone: 'ready' };
  }
  if (provider.authOptional) {
    return { label: tr('components.utils.authStatus.localOptional'), tone: 'local' };
  }
  return { label: tr('components.utils.authStatus.missing'), tone: 'missing' };
}

/** 将模型上下文匹配来源协议值格式化为面向用户的自然语言来源说明。 */
export function formatLocalizedModelContextMatchSource(
  matchSource?: string | null,
  cachedDisplayName?: string | null,
  t?: SettingsTranslateFn,
): string {
  const tr = resolveSettingsT(t);
  const name = cachedDisplayName?.trim() ?? '';
  switch ((matchSource ?? '').trim()) {
    case 'explicit':
      return tr('components.utils.matchSource.explicit');
    case 'native_codex':
    case 'native_pi':
      return tr('components.utils.matchSource.native');
    case 'catalog_ref':
      return name
        ? tr('components.utils.matchSource.catalogRefWithName', { name })
        : tr('components.utils.matchSource.catalogRef');
    case 'catalog_ref_cached':
      return name
        ? tr('components.utils.matchSource.catalogRefCachedWithName', { name })
        : tr('components.utils.matchSource.catalogRefCached');
    case 'catalog_auto':
      return name
        ? tr('components.utils.matchSource.catalogAutoWithName', { name })
        : tr('components.utils.matchSource.catalogAuto');
    case 'runtime':
      return tr('components.utils.matchSource.runtime');
    case 'upstream':
      return tr('components.utils.matchSource.upstream');
    default:
      return tr('components.utils.matchSource.unknown');
  }
}

/** 将外部编码助手托管安装阶段枚举格式化为面向用户的阶段文案。 */
export function formatInstallStageLabel(
  stage: HarnessInstallStage__Output,
  t?: SettingsTranslateFn,
): string {
  const tr = resolveSettingsT(t);
  switch (stage) {
    case 'HARNESS_INSTALL_STAGE_RESOLVING':
      return tr('components.utils.installStage.resolving');
    case 'HARNESS_INSTALL_STAGE_DOWNLOADING':
      return tr('components.utils.installStage.downloading');
    case 'HARNESS_INSTALL_STAGE_VERIFYING':
      return tr('components.utils.installStage.verifying');
    case 'HARNESS_INSTALL_STAGE_EXTRACTING':
      return tr('components.utils.installStage.extracting');
    case 'HARNESS_INSTALL_STAGE_INSTALLING_PACKAGES':
      return tr('components.utils.installStage.installingPackages');
    case 'HARNESS_INSTALL_STAGE_READY':
      return tr('components.utils.installStage.ready');
    case 'HARNESS_INSTALL_STAGE_FAILED':
      return tr('components.utils.installStage.failed');
    default:
      return tr('components.utils.installStage.preparing');
  }
}
