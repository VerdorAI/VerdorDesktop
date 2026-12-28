/**
 * `[Renderer]` 「项目」板块多设备视图辅助、设备微标、目标设备选择器与跨设备标签归一化聚合（`design/0082`、`design/0085`）。
 *
 * @remarks
 * - 零硬编码色值：全部设备语义色经 `@/components/ui/device-color-registry` 的 {@link resolveDeviceColorTone} 绑定 CSS 变量；
 * - 严守 `spec/0007` L0–L2 文案红线，零工程黑话，所有文案取自已冻结的 `projects:multiDevice.*` 与 `common:deviceScope.*` 词典；
 * - 零跨 Feature 导入（遵守 `spec/0018`），仅依赖 `@shared`、`@/components/ui` 与 `@/stores`。
 */

import * as React from 'react';
import { Check } from 'lucide-react';
import type {
  DeviceRecord,
  ProjectSummary__Output,
  RegisteredRepo__Output,
  RepoTagRef__Output,
  SessionSummary__Output,
  SessionTagDefinition__Output,
  WorkspacePreset__Output,
} from '@shared/types/index';
import { resolveDeviceColorTone } from '@/components/ui/device-color-registry';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { type PerNodeProjectBucket, resolveRepoTags } from '@/stores/project.store';

// ==============================
// 导出多设备作用域与聚合类型契约
// ==============================

/** 附带所属设备 ID 的已登记项目条目。 */
export interface ScopedRepoEntry {
  readonly nodeId: string;
  readonly repo: RegisteredRepo__Output;
}

/** 附带所属设备 ID 的虚拟工作区预设条目。 */
export interface ScopedWorkspaceEntry {
  readonly nodeId: string;
  readonly preset: WorkspacePreset__Output;
}

/** 跨设备按归一化标签名（`name.trim().toLowerCase()`）聚合后的标签条目。 */
export interface AggregatedNormalizedTag {
  /** 稳定筛选键（`norm:<lowercase>`）。 */
  readonly key: string;
  /** 归一化后的小写标签名。 */
  readonly normName: string;
  /** 用于界面展示的首选标签名。 */
  readonly displayName: string;
  /** 代表图标名。 */
  readonly icon: string;
  /** 代表语义色令牌。 */
  readonly colorToken: string;
  /** 覆盖的设备 ID 集合（有序去重）。 */
  readonly deviceIds: readonly string[];
  /** 按设备 ID 映射的具体 `tagId`（若该设备存在对应全局标签定义）。 */
  readonly tagIdByNode: Readonly<Record<string, string>>;
  /** 全部关联的真实 `tagId` 列表（去重）。 */
  readonly tagIds: readonly string[];
  /** 跨设备关联的活跃顶层对话总数。 */
  readonly sessionCount: number;
  /** 跨设备关联的已授权项目总数。 */
  readonly repoCount: number;
  /** 合计项目 + 对话总数。 */
  readonly totalCount: number;
}

// ==============================
// 导出纯辅助函数
// ==============================

/** 解析设备面向用户展示的自然名称（别名 ＞ 主机名 ＞ 本机兜底文案 ＞ ID）。 */
export function resolveProjectDeviceLabel(
  device: Pick<DeviceRecord, 'deviceId' | 'alias' | 'hostname' | 'isLocal'>,
  localFallback: string,
): string {
  const alias = device.alias?.trim();
  if (alias) return alias;
  const host = device.hostname?.trim();
  if (host) return host;
  return device.isLocal ? localFallback : device.deviceId;
}

/** 过滤出当前处于已连接态的设备清单（本机置顶）。 */
export function listConnectedProjectDevices(
  devices: readonly DeviceRecord[],
): DeviceRecord[] {
  return devices
    .filter((d) => d.status === 'connected')
    .sort((a, b) => {
      if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1;
      return (a.alias || a.hostname || a.deviceId).localeCompare(
        b.alias || b.hostname || b.deviceId,
      );
    });
}

/**
 * 解析「项目」板块当前生效的设备视角范围：
 * - 多设备池激活（`devices.length > 0`）时尊重 `viewScope`（`'all'` 或单台设备 ID）；
 * - 旧版单节点态（`devices.length === 0`）回落至 `activeNodeId || 'default'`。
 */
export function resolveProjectsEffectiveScope(
  viewScope: 'all' | string,
  devices: readonly DeviceRecord[],
  activeNodeId: string | null | undefined,
): 'all' | string {
  if (devices.length === 0) {
    return (activeNodeId ?? '').trim() || 'default';
  }
  const clean = (viewScope ?? '').trim();
  if (!clean || clean === 'all') return 'all';
  return clean;
}

/** 构造归一化标签筛选键。 */
export function makeNormalizedTagKey(rawName: string): string {
  return `norm:${rawName.trim().toLowerCase()}`;
}

/** 按当前设备视角收集跨设备或单设备的项目库、工作区预设与虚拟项目映射。 */
export interface ScopedProjectsSnapshot {
  readonly scopedRepos: readonly ScopedRepoEntry[];
  readonly scopedPresets: readonly ScopedWorkspaceEntry[];
  readonly reposByNode: Readonly<Record<string, readonly RegisteredRepo__Output[]>>;
  readonly workspacesByNode: Readonly<Record<string, readonly WorkspacePreset__Output[]>>;
  readonly repoNodeById: Readonly<Record<string, string>>;
  readonly presetNodeById: Readonly<Record<string, string>>;
  readonly projectsById: Readonly<Record<string, ProjectSummary__Output>>;
}

/**
 * 从 `useProjectStore` 多节点分桶与顶层投影中聚合当前生效视角（`'all'` 或单台设备）下的项目与工作区快照。
 */
export function collectScopedProjectsData(params: {
  readonly effectiveScope: 'all' | string;
  readonly devices: readonly DeviceRecord[];
  readonly fallbackNodeId: string;
  readonly projectActiveNodeId: string;
  readonly byNode: Readonly<Record<string, PerNodeProjectBucket>>;
  readonly topLevelRepos: readonly RegisteredRepo__Output[];
  readonly topLevelPresets: readonly WorkspacePreset__Output[];
  readonly topLevelProjectsById: Readonly<Record<string, ProjectSummary__Output>>;
}): ScopedProjectsSnapshot {
  const {
    effectiveScope,
    devices,
    fallbackNodeId,
    projectActiveNodeId,
    byNode,
    topLevelRepos,
    topLevelPresets,
    topLevelProjectsById,
  } = params;

  const cleanFallback = fallbackNodeId.trim() || 'default';

  // 旧版单节点模式：直接回落顶层投影，保障既有单测 100% 兼容
  if (devices.length === 0) {
    const repoNodeById: Record<string, string> = {};
    const scopedRepos: ScopedRepoEntry[] = topLevelRepos.map((repo) => {
      repoNodeById[repo.repoId] = cleanFallback;
      return { nodeId: cleanFallback, repo };
    });
    const presetNodeById: Record<string, string> = {};
    const scopedPresets: ScopedWorkspaceEntry[] = topLevelPresets.map((preset) => {
      presetNodeById[preset.workspaceId] = cleanFallback;
      return { nodeId: cleanFallback, preset };
    });
    return {
      scopedRepos,
      scopedPresets,
      reposByNode: { [cleanFallback]: [...topLevelRepos] },
      workspacesByNode: { [cleanFallback]: [...topLevelPresets] },
      repoNodeById,
      presetNodeById,
      projectsById: { ...topLevelProjectsById },
    };
  }

  const connectedDevices = listConnectedProjectDevices(devices);
  const bucketKeys = Object.keys(byNode);
  const allPoolNodeIds = Array.from(
    new Set(
      [
        ...connectedDevices.map((d) => d.deviceId),
        ...(effectiveScope !== 'all' ? [effectiveScope] : []),
        ...(connectedDevices.length === 0 ? [...bucketKeys, cleanFallback] : []),
      ].filter(Boolean),
    ),
  );

  const readNodeRepos = (nid: string): readonly RegisteredRepo__Output[] => {
    const bucket = byNode[nid];
    if (bucket) {
      if (bucket.registeredRepos.length > 0 || nid !== projectActiveNodeId) {
        return bucket.registeredRepos;
      }
      return topLevelRepos;
    }
    if (nid === projectActiveNodeId || (bucketKeys.length === 0 && nid === cleanFallback)) {
      return topLevelRepos;
    }
    return [];
  };

  const readNodePresets = (nid: string): readonly WorkspacePreset__Output[] => {
    const bucket = byNode[nid];
    if (bucket) {
      if (bucket.workspacePresets.length > 0 || nid !== projectActiveNodeId) {
        return bucket.workspacePresets;
      }
      return topLevelPresets;
    }
    if (nid === projectActiveNodeId || (bucketKeys.length === 0 && nid === cleanFallback)) {
      return topLevelPresets;
    }
    return [];
  };

  const readNodeProjects = (nid: string): Readonly<Record<string, ProjectSummary__Output>> => {
    const bucket = byNode[nid];
    if (bucket) {
      return nid === projectActiveNodeId && Object.keys(bucket.projectsById).length === 0
        ? topLevelProjectsById
        : bucket.projectsById;
    }
    if (nid === projectActiveNodeId || (bucketKeys.length === 0 && nid === cleanFallback)) {
      return topLevelProjectsById;
    }
    return {};
  };

  const reposByNode: Record<string, readonly RegisteredRepo__Output[]> = {};
  const workspacesByNode: Record<string, readonly WorkspacePreset__Output[]> = {};
  const mergedProjectsById: Record<string, ProjectSummary__Output> = { ...topLevelProjectsById };
  for (const nid of allPoolNodeIds) {
    reposByNode[nid] = readNodeRepos(nid);
    workspacesByNode[nid] = readNodePresets(nid);
    Object.assign(mergedProjectsById, readNodeProjects(nid));
  }

  const scopeNodeIds =
    effectiveScope === 'all'
      ? connectedDevices.length > 0
        ? connectedDevices.map((d) => d.deviceId)
        : allPoolNodeIds
      : [effectiveScope];

  const scopedRepos: ScopedRepoEntry[] = [];
  const scopedPresets: ScopedWorkspaceEntry[] = [];
  const repoNodeById: Record<string, string> = {};
  const presetNodeById: Record<string, string> = {};

  for (const nid of scopeNodeIds) {
    for (const repo of reposByNode[nid] ?? []) {
      scopedRepos.push({ nodeId: nid, repo });
      if (!repoNodeById[repo.repoId]) {
        repoNodeById[repo.repoId] = nid;
      }
    }
    for (const preset of workspacesByNode[nid] ?? []) {
      scopedPresets.push({ nodeId: nid, preset });
      if (!presetNodeById[preset.workspaceId]) {
        presetNodeById[preset.workspaceId] = nid;
      }
    }
  }

  return {
    scopedRepos,
    scopedPresets,
    reposByNode,
    workspacesByNode,
    repoNodeById,
    presetNodeById,
    projectsById: mergedProjectsById,
  };
}

/** 判断一组项目标签引用是否命中指定的归一化标签筛选键。 */
export function repoRefsMatchNormalizedTagKey(
  refs: readonly RepoTagRef__Output[],
  normalizedKey: string,
): boolean {
  if (!normalizedKey.startsWith('norm:')) return false;
  const expectedNorm = normalizedKey.slice(5);
  return refs.some((ref) => ref.name.trim().toLowerCase() === expectedNorm);
}

/**
 * 在「全部设备」视角下按归一化标签名（`name.trim().toLowerCase()`）跨设备聚合项目与对话标签。
 */
export function aggregateCrossDeviceTags(params: {
  readonly scopedRepos: readonly ScopedRepoEntry[];
  readonly scopedSessions?: readonly {
    readonly nodeId: string;
    readonly session: SessionSummary__Output;
  }[];
  readonly tagDefsByNode?: Readonly<Record<string, readonly SessionTagDefinition__Output[]>>;
  readonly fallbackTagDefs?: readonly SessionTagDefinition__Output[];
}): AggregatedNormalizedTag[] {
  const {
    scopedRepos,
    scopedSessions = [],
    tagDefsByNode = {},
    fallbackTagDefs = [],
  } = params;

  interface MutableEntry {
    readonly normName: string;
    displayName: string;
    icon: string;
    colorToken: string;
    readonly deviceIds: Set<string>;
    readonly tagIdByNode: Record<string, string>;
    readonly tagIds: Set<string>;
    readonly repoKeys: Set<string>;
    readonly sessionKeys: Set<string>;
  }

  const byNorm = new Map<string, MutableEntry>();

  const ensureEntry = (
    name: string,
    icon: string,
    colorToken: string,
    nodeId: string,
    tagId?: string,
  ): MutableEntry | null => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const norm = trimmed.toLowerCase();
    let entry = byNorm.get(norm);
    if (!entry) {
      entry = {
        normName: norm,
        displayName: trimmed,
        icon: icon || 'tag',
        colorToken: colorToken || 'neutral',
        deviceIds: new Set<string>(),
        tagIdByNode: {},
        tagIds: new Set<string>(),
        repoKeys: new Set<string>(),
        sessionKeys: new Set<string>(),
      };
      byNorm.set(norm, entry);
    }
    if (nodeId) entry.deviceIds.add(nodeId);
    if (tagId) {
      entry.tagIds.add(tagId);
      if (nodeId && !entry.tagIdByNode[nodeId]) {
        entry.tagIdByNode[nodeId] = tagId;
      }
    }
    if (entry.icon === 'tag' && icon && icon !== 'tag') {
      entry.icon = icon;
    }
    if (entry.colorToken === 'neutral' && colorToken && colorToken !== 'neutral') {
      entry.colorToken = colorToken;
    }
    return entry;
  };

  // 1. 先收录各设备全局标签定义
  for (const [nodeId, defs] of Object.entries(tagDefsByNode)) {
    for (const def of defs) {
      ensureEntry(def.name, def.icon || 'tag', def.colorToken || 'neutral', nodeId, def.tagId);
    }
  }

  // 2. 统计各设备已授权项目标签
  for (const { nodeId, repo } of scopedRepos) {
    const nodeDefs = tagDefsByNode[nodeId] ?? fallbackTagDefs;
    const refs = resolveRepoTags(repo, nodeDefs);
    for (const ref of refs) {
      const entry = ensureEntry(ref.name, ref.icon, ref.colorToken, nodeId, ref.tagId || undefined);
      if (entry) {
        entry.repoKeys.add(`${nodeId}::${repo.repoId}`);
      }
    }
  }

  // 3. 统计各设备未归档顶层对话标签
  for (const { nodeId, session } of scopedSessions) {
    if (!session.sessionId) continue;
    if (Number(session.archivedUnixMs) > 0) continue;
    if (Boolean(session.parentSessionId) || Number(session.subsessionDepth) > 0) continue;
    for (const binding of session.tags ?? []) {
      const entry = ensureEntry(
        binding.name,
        binding.icon || 'tag',
        binding.colorToken || 'neutral',
        nodeId,
        binding.tagId || undefined,
      );
      if (entry) {
        entry.sessionKeys.add(`${nodeId}::${session.sessionId}`);
      }
    }
  }

  return Array.from(byNorm.values())
    .map((item) => ({
      key: makeNormalizedTagKey(item.normName),
      normName: item.normName,
      displayName: item.displayName,
      icon: item.icon,
      colorToken: item.colorToken,
      deviceIds: Array.from(item.deviceIds),
      tagIdByNode: item.tagIdByNode,
      tagIds: Array.from(item.tagIds),
      sessionCount: item.sessionKeys.size,
      repoCount: item.repoKeys.size,
      totalCount: item.sessionKeys.size + item.repoKeys.size,
    }))
    .sort((a, b) => b.totalCount - a.totalCount || a.displayName.localeCompare(b.displayName));
}

// ==============================
// 导出轻量设备微标与目标设备选择器组件
// ==============================

/** 轻量设备语义色点 + 别名徽标（用于「全部设备」混排的项目行、工作区行与详情页）。 */
export interface ProjectDeviceBadgeProps {
  readonly device: Pick<DeviceRecord, 'deviceId' | 'alias' | 'hostname' | 'isLocal' | 'colorToken'>;
  readonly dataSlot?: string;
  readonly compact?: boolean;
  readonly className?: string;
}

/** `[Renderer]` 多设备混排视图下的轻量设备语义色点与别名徽标组件（`design/0085`）。 */
export const ProjectDeviceBadge: React.FC<ProjectDeviceBadgeProps> = ({
  device,
  dataSlot = 'project-device-badge',
  compact = false,
  className,
}) => {
  const { t } = useAppTranslation('common');
  const tone = resolveDeviceColorTone(device.colorToken);
  const label = resolveProjectDeviceLabel(device, t('deviceScope.localDevice'));

  return (
    <span
      data-slot={dataSlot}
      data-device-id={device.deviceId}
      title={label}
      style={{ backgroundColor: tone.softBg }}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-sm px-1.5 py-0.5 text-[10.5px] leading-none font-medium text-foreground/85',
        compact && 'px-1 text-[10px]',
        className,
      )}
    >
      <span
        aria-hidden="true"
        data-slot={`${dataSlot}-dot`}
        className="size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: tone.dotColor }}
      />
      <span className="max-w-[96px] truncate">{label}</span>
    </span>
  );
};
ProjectDeviceBadge.displayName = 'ProjectDeviceBadge';

/** 表单顶部的单选「所属设备」胶囊选择器（零原生 `<select>`，100% 语义色变量）。 */
export interface ProjectTargetDeviceSelectorProps {
  readonly devices: readonly DeviceRecord[];
  readonly value: string;
  readonly onChange: (deviceId: string) => void;
  readonly label: string;
  readonly hint?: string;
  readonly disabled?: boolean;
  readonly locked?: boolean;
  readonly dataSlot?: string;
}

/** `[Renderer]` 项目与工作区表单顶部的单选「所属设备」胶囊选择器（零原生 `<select>`，对应 `design/0085`）。 */
export const ProjectTargetDeviceSelector: React.FC<ProjectTargetDeviceSelectorProps> = ({
  devices,
  value,
  onChange,
  label,
  hint,
  disabled = false,
  locked = false,
  dataSlot = 'project-target-device-selector',
}) => {
  const { t } = useAppTranslation('common');

  if (devices.length === 0) return null;

  return (
    <div data-slot={dataSlot} className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-foreground">{label}</span>
      </div>
      <div
        role="radiogroup"
        aria-label={label}
        className="flex flex-wrap gap-1.5"
      >
        {devices.map((dev) => {
          const selected = dev.deviceId === value;
          const tone = resolveDeviceColorTone(dev.colorToken);
          const displayName = resolveProjectDeviceLabel(dev, t('deviceScope.localDevice'));
          const isDisabled = disabled || (locked && !selected);
          return (
            <button
              key={dev.deviceId}
              type="button"
              role="radio"
              aria-checked={selected}
              data-slot={`${dataSlot}-option`}
              data-device-id={dev.deviceId}
              disabled={isDisabled}
              onClick={() => {
                if (!locked && !disabled) {
                  onChange(dev.deviceId);
                }
              }}
              className={cn(
                'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[12px] tx-fast',
                selected
                  ? 'border-emphasis bg-emphasis/10 font-medium text-foreground'
                  : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
                isDisabled && !selected && 'cursor-not-allowed opacity-45',
                locked && selected && 'cursor-default',
              )}
            >
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: tone.dotColor }}
              />
              <span className="max-w-[140px] truncate">{displayName}</span>
              {selected ? (
                <Check className="size-3 shrink-0 text-emphasis" strokeWidth={2.25} aria-hidden="true" />
              ) : null}
            </button>
          );
        })}
      </div>
      {hint ? <p className="text-[11.5px] leading-relaxed text-muted-foreground">{hint}</p> : null}
    </div>
  );
};
ProjectTargetDeviceSelector.displayName = 'ProjectTargetDeviceSelector';
