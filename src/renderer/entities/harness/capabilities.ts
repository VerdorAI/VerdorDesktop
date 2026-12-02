import type {
  HarnessCapabilities__Output,
  HarnessInfo__Output,
  HarnessKind,
} from '@shared/types/index';

export type HarnessFeatureKey =
  | 'checkpointUndo'
  | 'worktreeIsolation'
  | 'steer'
  | 'followUp'
  | 'toolApproval'
  | 'approvalRewrite'
  | 'sessionResume'
  | 'streaming'
  | 'coreModelCatalog'
  | 'slashCommands'
  | 'multimodal';

export type FeatureSupportBadge = 'supported' | 'degraded' | 'unavailable';

export interface HarnessFeatureEvaluation {
  readonly feature: HarnessFeatureKey;
  readonly label: string;
  readonly supported: boolean;
  readonly badge: FeatureSupportBadge;
  /** Honest user-facing degradation explanation when unsupported or degraded. */
  readonly reason: string | null;
}

export interface HarnessCapabilitySummary {
  readonly harnessId: string;
  readonly harnessKind: HarnessKind | string;
  readonly displayName: string;
  readonly available: boolean;
  readonly unavailableReason: string | null;
  readonly features: Readonly<Record<HarnessFeatureKey, HarnessFeatureEvaluation>>;
  readonly degradedNotices: readonly string[];
}

export interface HarnessComparisonRow {
  readonly feature: HarnessFeatureKey;
  readonly label: string;
  readonly description: string;
  readonly cells: ReadonlyArray<{
    readonly harnessId: string;
    readonly displayName: string;
    readonly supported: boolean;
    readonly badge: FeatureSupportBadge;
    readonly reason: string | null;
  }>;
}

export interface HarnessComparisonMatrix {
  readonly harnesses: ReadonlyArray<{
    readonly id: string;
    readonly kind: HarnessKind | string;
    readonly displayName: string;
    readonly available: boolean;
    readonly version: string;
    readonly protocol: string;
  }>;
  readonly rows: readonly HarnessComparisonRow[];
}

const FEATURE_META: Readonly<
  Record<HarnessFeatureKey, { label: string; description: string }>
> = Object.freeze({
  checkpointUndo: {
    label: '/undo 检查点',
    description: '支持会话级文件系统快照回滚与重做',
  },
  worktreeIsolation: {
    label: 'Worktree 隔离',
    description: '允许在独立 Git Worktree 分支中隔离运行会话变更',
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
    description: '敏感工具调用前挂起并跨端广播 First-Decision-Wins 审批',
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
    description: '复用 ZephyrDaemon 统一模型配置与脱敏目录',
  },
  slashCommands: {
    label: 'Slash 斜杠命令',
    description: '支持 /slash 命令列表与会话内联执行',
  },
  multimodal: {
    label: '多模态附件',
    description: '支持图像等非纯文本上下文输入',
  },
});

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

function defaultCapabilitiesForKind(kind?: HarnessKind | string): HarnessCapabilities__Output {
  if (kind === 'HARNESS_KIND_BAMBOO') {
    return {
      supportsSteer: true,
      supportsFollowUp: true,
      supportsApprovalRewrite: true,
      supportsCheckpointUndo: true,
      usesCoreModelCatalog: true,
      supportsSessionResume: true,
      supportsStreaming: true,
      supportsToolApproval: true,
    };
  }
  return {
    supportsSteer: false,
    supportsFollowUp: false,
    supportsApprovalRewrite: false,
    supportsCheckpointUndo: false,
    usesCoreModelCatalog: false,
    supportsSessionResume: false,
    supportsStreaming: true,
    supportsToolApproval: false,
  };
}

function isHarnessAvailable(harness?: HarnessInfo__Output | null): boolean {
  return harness ? harness.available : true;
}

/**
 * Pure capability evaluator for a single feature on a Harness or raw capability bitmap.
 * Produces honest degradation messages per design/0006 §3.6.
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
      // Worktree creation is managed by ZephyrDaemon, but requires the harness to be available;
      // external harnesses without native resume or core integration still run in worktree cwd
      // unless explicitly unavailable or ACP/unknown without session resume.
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
        reason: `${displayName} 不支持 Worktree 隔离会话恢复，已降级为共享工作目录运行`,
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
            reason: `${displayName} 使用自有模型配置，不受 ZephyrDaemon 核心模型目录切换影响`,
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
        kind === 'HARNESS_KIND_ANTIGRAVITY' ||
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
  }
}

/**
 * Evaluates the full capability summary & honest degradation notices for a Harness.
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
 * Builds a structured multi-harness comparison matrix for the Settings / HarnessMatrixDrawer view.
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
    })),
    rows,
  };
}
