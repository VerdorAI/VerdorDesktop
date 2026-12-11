/**
 * `[Renderer]` Agent Harness 能力评估与对比矩阵领域类型定义。
 *
 * @remarks
 * 本模块仅包含纯 TypeScript 类型与接口定义，供同目录的 `capabilities` 模块及上层
 * Harness 配置抽屉、输入栏、检查点/Worktree 面板统一引用。
 */

import type { HarnessKind } from '@shared/types/index';

// ==============================
// 能力键与支持度标识类型
// ==============================

/**
 * 渲染层统一评估的 11 项 Agent Harness 能力键枚举联合类型。
 */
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
  | 'multimodal'
  | 'sessionFork';

/**
 * 单项能力的 UI 诚实降级状态徽章标识。
 *
 * @remarks
 * - `'supported'`：当前 Harness 完整支持该能力；
 * - `'degraded'`：Harness 可用但原生不支持该能力，界面需置灰或提示降级路径；
 * - `'unavailable'`：Harness 本身在当前节点未就绪或不可用（如缺少本地 CLI 可执行文件）。
 */
export type FeatureSupportBadge = 'supported' | 'degraded' | 'unavailable';

// ==============================
// 能力评估结果与对比矩阵接口
// ==============================

/**
 * 单个 Harness 在某一项具体特性上的评估结果与诚实降级文案。
 */
export interface HarnessFeatureEvaluation {
  /** 被评估的特性键名。 */
  readonly feature: HarnessFeatureKey;
  /** 面向界面展示的特性中文名称。 */
  readonly label: string;
  /** 当前特性是否受完整支持。 */
  readonly supported: boolean;
  /** 能力支持度状态徽章标识。 */
  readonly badge: FeatureSupportBadge;
  /** 不支持或节点不可用时的诚实降级原因说明；完整支持时为 `null`。 */
  readonly reason: string | null;
}

/**
 * 单个 Harness 的全量 11 项能力评估摘要与降级提示集合。
 */
export interface HarnessCapabilitySummary {
  /** Harness 实例唯一标识（未传入 `HarnessInfo` 时回退为 `'unknown'`）。 */
  readonly harnessId: string;
  /** Harness 类型枚举或字符串标识（未传入时回退为 `'HARNESS_KIND_UNSPECIFIED'`）。 */
  readonly harnessKind: HarnessKind | string;
  /** 面向用户展示的 Harness 规范化显示名称。 */
  readonly displayName: string;
  /** 当前节点上该 Harness 是否处于可用就绪状态。 */
  readonly available: boolean;
  /** 节点不可用时的原始探测原因（如未在 `PATH` 中找到 CLI）；可用时为 `null`。 */
  readonly unavailableReason: string | null;
  /** 以 {@link HarnessFeatureKey} 为键的各项能力评估明细映射表。 */
  readonly features: Readonly<Record<HarnessFeatureKey, HarnessFeatureEvaluation>>;
  /** 所有未完整支持或不可用特性的降级说明去重收集列表（按固定特性顺序排列）。 */
  readonly degradedNotices: readonly string[];
}

/**
 * 多 Harness 能力对比矩阵中的单行单元格状态模型。
 */
export interface HarnessComparisonCell {
  /** 所属列对应的 Harness 唯一标识。 */
  readonly harnessId: string;
  /** 所属列的 Harness 显示名称。 */
  readonly displayName: string;
  /** 该 Harness 是否完整支持当前行对应的特性。 */
  readonly supported: boolean;
  /** 支持度状态徽章标识。 */
  readonly badge: FeatureSupportBadge;
  /** 降级或不可用说明；完整支持时为 `null`。 */
  readonly reason: string | null;
}

/**
 * 多 Harness 能力对比矩阵中的单行特性对比数据。
 */
export interface HarnessComparisonRow {
  /** 当前行对应的特性键名。 */
  readonly feature: HarnessFeatureKey;
  /** 特性中文短标题。 */
  readonly label: string;
  /** 特性能力语义一句话描述。 */
  readonly description: string;
  /** 与矩阵表头 `harnesses` 顺序一一对应的各列评估单元格。 */
  readonly cells: readonly HarnessComparisonCell[];
}

/**
 * 供设置页与 `HarnessMatrixDrawer` 渲染的完整多 Harness 能力对比矩阵模型。
 */
export interface HarnessComparisonMatrix {
  /** 作为矩阵列头的 Harness 基本信息列表。 */
  readonly harnesses: ReadonlyArray<{
    /** Harness 唯一标识。 */
    readonly id: string;
    /** Harness 类型枚举值。 */
    readonly kind: HarnessKind | string;
    /** 规范化显示名称。 */
    readonly displayName: string;
    /** 当前节点是否可用。 */
    readonly available: boolean;
    /** 检测到的 CLI 或运行时版本号。 */
    readonly version: string;
    /** 通信协议标识（如 `'native'`、`'cli-json'`、`'acp'`）。 */
    readonly protocol: string;
    /** 可选显式品牌图标键。 */
    readonly iconKey?: string;
  }>;
  /** 固定 11 项特性的对比行集合。 */
  readonly rows: readonly HarnessComparisonRow[];
}
