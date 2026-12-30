/**
 * `[Renderer]` Agent Harness 能力矩阵求值与诚实降级判断逻辑模块。
 *
 * @remarks
 * 根据 `design/0006 §3.6` 诚实降级原则，对守护进程探测到的 {@link HarnessInfo__Output}
 * 或原始能力位图 {@link HarnessCapabilities__Output} 执行无副作用的能力评估，
 * 为 Composer、Worktree、Checkpoints 与设置抽屉提供一致的中文降级提示。
 */

import type {
  HarnessCapabilities__Output,
  HarnessInfo__Output,
  HarnessKind,
} from '@shared/types/index';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import type {
  HarnessCapabilitySummary,
  HarnessComparisonMatrix,
  HarnessComparisonRow,
  HarnessFeatureEvaluation,
  HarnessFeatureKey,
} from './types';

// ==============================
// 公开领域类型重导出
// ==============================

export type {
  FeatureSupportBadge,
  HarnessCapabilitySummary,
  HarnessComparisonCell,
  HarnessComparisonMatrix,
  HarnessComparisonRow,
  HarnessFeatureEvaluation,
  HarnessFeatureKey,
} from './types';

// ==============================
// 内部能力元数据与默认值辅助
// ==============================

function tCap(key: string, options?: Record<string, unknown>): string {
  return String(
    rendererI18n.t(`harnessCapabilities.${key}`, {
      ns: 'common',
      lng: getActiveRendererLocale(),
      ...(options ?? {}),
    }),
  );
}

function getFeatureMeta(feature: HarnessFeatureKey): { label: string; description: string } {
  return {
    label: tCap(`features.${feature}.label`),
    description: tCap(`features.${feature}.description`),
  };
}

// 对比矩阵与摘要汇总使用的固定特性遍历顺序。
const ORDERED_FEATURES: readonly HarnessFeatureKey[] = Object.freeze([
  'checkpointUndo',
  'worktreeIsolation',
  'steer',
  'followUp',
  'toolApproval',
  'approvalRewrite',
  'sessionResume',
  'streaming',
  'coreModelCatalog',
  'slashCommands',
  'multimodal',
  'sessionFork',
]);

function resolveDisplayName(harness?: HarnessInfo__Output | null): string {
  if (!harness) return tCap('currentHarness');
  if (harness.displayName) return harness.displayName;
  switch (harness.kind) {
    case 'HARNESS_KIND_BAMBOO':
      return tCap('bambooNativeName');
    case 'HARNESS_KIND_CLAUDE_CODE':
      return 'Claude Code';
    case 'HARNESS_KIND_CODEX':
      return 'Codex';
    case 'HARNESS_KIND_PI':
      return 'Pi';
    case 'HARNESS_KIND_ACP':
      return 'ACP';
    case 'HARNESS_KIND_ANTIGRAVITY':
      return 'Antigravity';
    default:
      return harness.id || tCap('unknownHarness');
  }
}

/**
 * 读取后端权威下发的同轮无中断插入能力状态（仅用于 UI 展示提示，不替代后端裁决）。
 *
 * @remarks
 * 插入与排队的真实能力裁决统一由 `VerdorDaemon` 维护并通过 `HarnessCapabilities.supportsSteer` 下发，
 * 前端严禁再按 `HARNESS_KIND_ACP` / `HARNESS_KIND_ANTIGRAVITY` 硬编码篡改用户意图。
 */
export function resolveAcpRunningMode(
  kind: HarnessKind | undefined,
  caps: HarnessCapabilities__Output | null | undefined,
): 'steer' | 'follow_up' | null {
  if (kind !== 'HARNESS_KIND_ACP' && kind !== 'HARNESS_KIND_ANTIGRAVITY') return null;
  if (!caps) return null;
  return caps.supportsSteer ? 'steer' : 'follow_up';
}

function defaultCapabilitiesForKind(kind?: HarnessKind | string): HarnessCapabilities__Output {
  if (kind === 'HARNESS_KIND_BAMBOO') {
    return {
      daemonFollowUp: false,
      supportsSteer: true,
      supportsFollowUp: true,
      supportsApprovalRewrite: true,
      supportsCheckpointUndo: true,
      usesCoreModelCatalog: true,
      supportsSessionResume: true,
      supportsStreaming: true,
      supportsToolApproval: true,
      supportsSkillIsolation: false,
      supportsMcpOverride: false,
      supportsSessionFork: false,
      supportsQueueControl: false,
      supportsStructuredUiPrompt: false,
      supportsConversationRollback: true,
      supportsCrossProviderContinuation: true,
      supportsNativeModelSwitch: true,
      steerCapability: 'STEER_CAPABILITY_COOPERATIVE_BOUNDARY',
      promptImageCapability: 'PROMPT_IMAGE_CAPABILITY_SUPPORTED',
    };
  }
  return {
    daemonFollowUp: false,
    supportsSteer: false,
    supportsFollowUp: false,
    supportsApprovalRewrite: false,
    supportsCheckpointUndo: false,
    usesCoreModelCatalog: false,
    supportsSessionResume: false,
    supportsStreaming: true,
    supportsToolApproval: false,
    supportsSkillIsolation: false,
    supportsMcpOverride: false,
    supportsSessionFork: false,
    supportsQueueControl: false,
    supportsStructuredUiPrompt: false,
    supportsConversationRollback: false,
    supportsCrossProviderContinuation: false,
    supportsNativeModelSwitch: false,
    steerCapability: 'STEER_CAPABILITY_FOLLOW_UP_ONLY',
    promptImageCapability: 'PROMPT_IMAGE_CAPABILITY_UNSPECIFIED',
  };
}

function isHarnessAvailable(harness?: HarnessInfo__Output | null): boolean {
  return harness ? harness.available : true;
}

// ==============================
// 公开能力评估与对比矩阵构建函数
// ==============================

/**
 * 评估单个 Harness 或原始能力位图对指定特性的支持状态。
 *
 * @remarks
 * 依照 `design/0006 §3.6` 诚实降级规范处理三类边界：
 * - 当传入 `HarnessInfo__Output` 且 `available === false` 时，所有特性统一标记为
 *   `'unavailable'`，并优先附加节点的 `unavailableReason`；
 * - 当 `harnessOrCaps` 为 `null` 或 `undefined` 时，回退为外部 Harness 的保守默认能力位图
 *   （仅默认开启流式输出，其余高级能力均按未声明降级处理）；
 * - `worktreeIsolation` 由 VerdorDaemon 托管创建，但外部 Harness 若既不支持断线恢复
 *   也不支持检查点回滚，则降级提示为共享工作目录运行。
 *
 * @param harnessOrCaps - 完整 Harness 描述对象、纯能力位图或空值
 * @param feature - 待评估的 {@link HarnessFeatureKey} 特性键
 * @returns 包含支持状态、徽章与中文降级提示的 {@link HarnessFeatureEvaluation}
 *
 * @example
 * ```ts
 * const evalResult = evaluateHarnessFeature(harness, 'checkpointUndo');
 * if (!evalResult.supported) {
 *   console.info(evalResult.reason);
 * }
 * ```
 */
export function evaluateHarnessFeature(
  harnessOrCaps: HarnessInfo__Output | HarnessCapabilities__Output | null | undefined,
  feature: HarnessFeatureKey,
): HarnessFeatureEvaluation {
  const meta = getFeatureMeta(feature);
  const isHarnessInfo =
    harnessOrCaps !== null &&
    harnessOrCaps !== undefined &&
    'kind' in harnessOrCaps;

  const harness = isHarnessInfo ? (harnessOrCaps as HarnessInfo__Output) : null;
  const displayName = resolveDisplayName(harness);
  const available = isHarnessAvailable(harness);

  if (harness && !available) {
    const why = harness.unavailableReason
      ? tCap('unavailableWithReason', { name: displayName, reason: harness.unavailableReason })
      : tCap('unavailableDefault', { name: displayName });
    return {
      feature,
      label: meta.label,
      supported: false,
      badge: 'unavailable',
      reason: why,
    };
  }

  const caps: HarnessCapabilities__Output = isHarnessInfo
    ? (harness?.capabilities ?? defaultCapabilitiesForKind(harness?.kind))
    : ((harnessOrCaps as HarnessCapabilities__Output | null | undefined) ??
      defaultCapabilitiesForKind(undefined));

  const kind = harness?.kind;
  const degradedReason = () => tCap(`features.${feature}.degraded`, { name: displayName });

  switch (feature) {
    case 'checkpointUndo':
      return caps.supportsCheckpointUndo
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: degradedReason(),
          };

    case 'worktreeIsolation': {
      // Worktree 本身由 VerdorDaemon 创建托管；仅当外部 Harness 既不支持原生会话恢复
      // 也不支持核心检查点回滚时，降级提示为共享工作目录运行。
      if (kind === 'HARNESS_KIND_BAMBOO' || !kind) {
        return { feature, label: meta.label, supported: true, badge: 'supported', reason: null };
      }
      if (caps.supportsSessionResume || caps.supportsCheckpointUndo) {
        return { feature, label: meta.label, supported: true, badge: 'supported', reason: null };
      }
      return {
        feature,
        label: meta.label,
        supported: false,
        badge: 'degraded',
        reason: degradedReason(),
      };
    }

    case 'steer':
      return caps.supportsSteer
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: degradedReason(),
          };

    case 'followUp':
      return caps.supportsFollowUp
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: degradedReason(),
          };

    case 'toolApproval':
      return caps.supportsToolApproval
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: degradedReason(),
          };

    case 'approvalRewrite':
      return caps.supportsApprovalRewrite
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: degradedReason(),
          };

    case 'sessionResume':
      return caps.supportsSessionResume
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: degradedReason(),
          };

    case 'streaming':
      return caps.supportsStreaming
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: degradedReason(),
          };

    case 'coreModelCatalog':
      return caps.usesCoreModelCatalog
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: degradedReason(),
          };

    case 'slashCommands': {
      const supported =
        kind === 'HARNESS_KIND_BAMBOO' ||
        kind === 'HARNESS_KIND_CLAUDE_CODE' ||
        kind === 'HARNESS_KIND_CODEX' ||
        kind === 'HARNESS_KIND_PI' ||
        caps.usesCoreModelCatalog;
      return supported
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: degradedReason(),
          };
    }

    case 'multimodal': {
      const promptImgCap = caps.promptImageCapability;
      const supported =
        promptImgCap === 'PROMPT_IMAGE_CAPABILITY_SUPPORTED'
          ? true
          : promptImgCap === 'PROMPT_IMAGE_CAPABILITY_UNSUPPORTED'
            ? false
            : kind === 'HARNESS_KIND_BAMBOO' ||
              kind === 'HARNESS_KIND_CLAUDE_CODE' ||
              kind === 'HARNESS_KIND_CODEX' ||
              kind === 'HARNESS_KIND_ANTIGRAVITY' ||
              kind === 'HARNESS_KIND_PI' ||
              kind === 'HARNESS_KIND_ACP' ||
              caps.usesCoreModelCatalog;
      return supported
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: degradedReason(),
          };
    }

    case 'sessionFork':
      return caps.supportsSessionFork
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: degradedReason(),
          };
  }
}

/**
 * 计算单个 Harness 的完整能力摘要及去重后的诚实降级通知列表。
 *
 * @param harness - 目标 Harness 描述对象；传入 `null` 时按未指定基础能力评估
 * @param capsOverride - 可选能力位图覆写（常用于测试或局部能力探测覆盖）
 * @returns 包含全部 11 项特性评估映射与降级提示集合的 {@link HarnessCapabilitySummary}
 */
export function evaluateHarnessCapabilities(
  harness: HarnessInfo__Output | null,
  capsOverride?: HarnessCapabilities__Output | null,
): HarnessCapabilitySummary {
  const effectiveInput: HarnessInfo__Output | HarnessCapabilities__Output | null =
    harness && capsOverride
      ? { ...harness, capabilities: capsOverride }
      : (harness ?? capsOverride ?? null);

  const features = {} as Record<HarnessFeatureKey, HarnessFeatureEvaluation>;
  const degradedNotices: string[] = [];

  for (const key of ORDERED_FEATURES) {
    const evalResult = evaluateHarnessFeature(effectiveInput, key);
    features[key] = evalResult;
    if (!evalResult.supported && evalResult.reason) {
      degradedNotices.push(evalResult.reason);
    }
  }

  return {
    harnessId: harness?.id || 'unknown',
    harnessKind: harness?.kind || 'HARNESS_KIND_UNSPECIFIED',
    displayName: resolveDisplayName(harness),
    available: isHarnessAvailable(harness),
    unavailableReason: harness && !harness.available ? harness.unavailableReason || null : null,
    features,
    degradedNotices,
  };
}

/**
 * 构建用于设置页与 `HarnessMatrixDrawer` 视图的多 Harness 能力横向对比矩阵。
 *
 * @param harnesses - 当前节点探测到的 Harness 列表；传入空数组时仍返回 11 行表结构
 * @returns 列头信息与 11 行对比数据组成的 {@link HarnessComparisonMatrix}
 */
export function buildHarnessComparisonMatrix(
  harnesses: readonly HarnessInfo__Output[],
): HarnessComparisonMatrix {
  const evaluated = harnesses.map((h) => ({
    raw: h,
    summary: evaluateHarnessCapabilities(h),
  }));

  const rows: HarnessComparisonRow[] = ORDERED_FEATURES.map((feature) => {
    const meta = getFeatureMeta(feature);
    return {
      feature,
      label: meta.label,
      description: meta.description,
      cells: evaluated.map(({ raw, summary }) => {
        const cell = summary.features[feature];
        return {
          harnessId: raw.id || String(raw.kind),
          displayName: summary.displayName,
          supported: cell.supported,
          badge: cell.badge,
          reason: cell.reason,
        };
      }),
    };
  });

  return {
    harnesses: evaluated.map(({ raw, summary }) => ({
      id: raw.id || String(raw.kind),
      kind: raw.kind,
      displayName: summary.displayName,
      available: raw.available,
      version: raw.version,
      protocol: raw.protocol,
      iconKey: raw.iconKey || undefined,
    })),
    rows,
  };
}
