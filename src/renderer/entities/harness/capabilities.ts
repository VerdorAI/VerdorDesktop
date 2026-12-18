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

// 全部 11 项 Harness 特性的中文展示标题与一句话语义描述映射表。
const FEATURE_META: Readonly<
  Record<HarnessFeatureKey, { label: string; description: string }>
> = Object.freeze({
  checkpointUndo: {
    label: '/undo 检查点',
    description: '支持会话级文件系统快照回滚与重做',
  },
  worktreeIsolation: {
    label: '独立工作目录',
    description: '允许在隔离工作目录中独立运行会话变更，不干扰主分支',
  },
  steer: {
    label: 'Steer 实时插队',
    description: '在当前轮次执行中途向 Agent 注入纠偏指令',
  },
  followUp: {
    label: 'FollowUp 追问排队',
    description: '在当前轮次运行期间提前排队下一条追问消息',
  },
  toolApproval: {
    label: '工具权限审批',
    description: '敏感工具调用前挂起确认，任一设备处理后自动同步',
  },
  approvalRewrite: {
    label: '审批参数改写',
    description: '批准工具执行时允许修改输入参数再放行',
  },
  sessionResume: {
    label: '断线恢复会话',
    description: '支持重启或断连后恢复外部 Harness 会话上下文',
  },
  streaming: {
    label: '增量流式输出',
    description: '支持逐块流式文本与思考过程推送',
  },
  coreModelCatalog: {
    label: '核心模型目录',
    description: '复用 VerdorDaemon 统一模型配置与脱敏目录',
  },
  slashCommands: {
    label: 'Slash 斜杠命令',
    description: '支持 /slash 命令列表与会话内联执行',
  },
  multimodal: {
    label: '多模态附件',
    description: '支持图像等非纯文本上下文输入',
  },
  sessionFork: {
    label: '对话分叉',
    description: '支持从任意历史发言位置分叉出平行新对话',
  },
});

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
  if (!harness) return '当前 Harness';
  if (harness.displayName) return harness.displayName;
  switch (harness.kind) {
    case 'HARNESS_KIND_BAMBOO':
      return 'Bamboo (幽篁原生)';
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
      return harness.id || '未知 Harness';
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
  const meta = FEATURE_META[feature];
  const isHarnessInfo =
    harnessOrCaps !== null &&
    harnessOrCaps !== undefined &&
    'kind' in harnessOrCaps;

  const harness = isHarnessInfo ? (harnessOrCaps as HarnessInfo__Output) : null;
  const displayName = resolveDisplayName(harness);
  const available = isHarnessAvailable(harness);

  if (harness && !available) {
    const why = harness.unavailableReason
      ? `${displayName} 当前不可用：${harness.unavailableReason}`
      : `${displayName} 未在当前节点就绪，功能已置灰`;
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

  switch (feature) {
    case 'checkpointUndo':
      return caps.supportsCheckpointUndo
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: `${displayName} 不支持会话级 /undo 检查点回滚，检查点面板已置灰`,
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
        reason: `${displayName} 暂不支持独立工作目录会话恢复，将直接在当前工作目录运行`,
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
            reason: `${displayName} 不支持运行中 Steer 插队纠偏，请等待当前轮次完成或先中断`,
          };

    case 'followUp':
      return caps.supportsFollowUp
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: `${displayName} 不支持 FollowUp 追问排队，将在当前轮次结束后方可提交下一轮`,
          };

    case 'toolApproval':
      return caps.supportsToolApproval
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: `${displayName} 不支持细粒度跨端工具审批拦截，权限由其自身策略接管`,
          };

    case 'approvalRewrite':
      return caps.supportsApprovalRewrite
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: `${displayName} 不支持审批时改写工具入参，仅支持直接允许或拒绝`,
          };

    case 'sessionResume':
      return caps.supportsSessionResume
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: `${displayName} 不支持跨重启恢复外部会话上下文，断连后需新建会话`,
          };

    case 'streaming':
      return caps.supportsStreaming
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: `${displayName} 不支持增量流式输出，将在整轮完成后一次性返回结果`,
          };

    case 'coreModelCatalog':
      return caps.usesCoreModelCatalog
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: `${displayName} 使用自有模型配置，不受 VerdorDaemon 核心模型目录切换影响`,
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
            reason: `${displayName} 未声明内置 Slash 命令协议，命令补全仅提供基础会话指令`,
          };
    }

    case 'multimodal': {
      const supported =
        kind === 'HARNESS_KIND_BAMBOO' ||
        kind === 'HARNESS_KIND_CLAUDE_CODE' ||
        kind === 'HARNESS_KIND_CODEX' ||
        kind === 'HARNESS_KIND_ANTIGRAVITY' ||
        kind === 'HARNESS_KIND_PI' ||
        caps.usesCoreModelCatalog;
      return supported
        ? { feature, label: meta.label, supported: true, badge: 'supported', reason: null }
        : {
            feature,
            label: meta.label,
            supported: false,
            badge: 'degraded',
            reason: `${displayName} 当前仅支持纯文本与代码引用，不支持多模态图像附件`,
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
            reason: `${displayName} 暂不支持从历史发言位置原生分叉对话`,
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

  const rows: HarnessComparisonRow[] = ORDERED_FEATURES.map((feature) => ({
    feature,
    label: FEATURE_META[feature].label,
    description: FEATURE_META[feature].description,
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
  }));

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
