/**
 * `[Renderer]` 「项目 → 标签管理」同屏双栏画板主视图（`design/0082`）。
 *
 * @remarks
 * 与虚拟工作区画板（{@link ./ProjectsCanvas#ProjectsCanvas | ProjectsCanvas}）同源的双栏工艺：
 * - 单层 `52px` 无硬底线顶栏（正式能力，无 `Beta` 标识），支持 Electron 窗口拖拽；
 * - 左侧 `256px` 全局标签列：顶部仅保留名称搜索框与 6 档纸墨色圆点过滤（零碎分类胶囊），
 *   置顶「全部对话」与「未打标」快捷视图，下方全局标签单击即实时切换右侧内容（2.5px 竹青左竖条），
 *   悬停行尾滑出极简图标按钮「编辑 / 合并 / 删除」（零冗余「查看关联」按钮）；
 * - 右侧主内容区：选中具体标签时支持「对话｜项目」双分栏切换，支持多选吸顶批量操作条——
 *   改标/分流、移出当前标签（带「撤销」Toast）、100% 复用 {@link useArchiveActions} 批量归档、
 *   以及带独立工作目录风险预检的有序批量删除；严禁展示任何 AI 自动标注角标或筛选入口。
 */

import * as React from 'react';
import {
  Archive,
  Check,
  CheckSquare,
  GitMerge,
  Inbox,
  MessageSquare,
  MessageSquarePlus,
  Minus,
  PanelLeftOpen,
  Pencil,
  Plus,
  Search,
  Tags,
  Trash2,
  X,
} from 'lucide-react';
import type {
  RegisteredRepo__Output,
  SessionSummary__Output,
  SessionTagDefinition__Output,
} from '@shared/types/index';
import { ContextualDeviceScopePill } from '@/components/common/ContextualDeviceScopePill';
import { WindowControls } from '@/components/layout/WindowControls';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { StatusSpine } from '@/components/ui/status-badge';
import { TagPill } from '@/components/ui/tag-pill';
import { TAG_COLOR_OPTIONS } from '@/components/ui/tag-registry';
import { useArchiveActions } from '@/features/archive/ArchiveProvider';
import { rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatRelativeTime } from '@/lib/format';
import { formatRelativeTimeIntl } from '@/lib/formatIntl';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { resolveRepoTags, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import {
  aggregateCrossDeviceTags,
  collectScopedProjectsData,
  listConnectedProjectDevices,
  ProjectDeviceBadge,
  ProjectTargetDeviceSelector,
  resolveProjectsEffectiveScope,
  type AggregatedNormalizedTag,
} from './projectDeviceHelpers';
import { RepoAvatar } from './RepoAvatar';
import {
  AttachReposToTagModal,
  BatchDeleteSessionsModal,
  BatchRetagModal,
  DeleteTagsConfirmModal,
  MergeTagsModal,
  TagEditorModal,
  type BatchRetagMode,
  type TagEditorSubmitPayload,
} from './TagManageModals';
import {
  TAG_SELECTION_ALL,
  TAG_SELECTION_UNTAGGED,
  countActiveTopLevelSessions,
  countUntaggedSessions,
  estimateTagsImpact,
  filterGlobalTags,
  filterReposForTag,
  filterSessionsForTagSelection,
  resolveTagCounts,
  resolveTagSessionVisualStatus,
  type TagColorFilter,
  type TagSessionStatusFilter,
  type TagSessionVisualStatus,
} from './tagViewHelpers';

// ==============================
// 导出属性契约
// ==============================

/** {@link TagsSplitView} 同屏双栏标签管理画板组件输入属性。 */
export interface TagsSplitViewProps {
  /** 外层工作台侧边栏是否展开（决定左上角 `rounded-tl-xl` 衔接）。 */
  readonly sidebarOpen: boolean;
  /** 是否运行于 Electron 桌面端（控制 `52px` 拖拽区与窗口控制键）。 */
  readonly isElectron: boolean;
  /** macOS 非全屏下是否存在原生红绿灯占位。 */
  readonly hasMacTrafficLights: boolean;
  /** 当前视口是否处于窄屏抽屉模式（`< 1024px`）。 */
  readonly isNarrowViewport: boolean;
  /** 窄屏下展开工作台侧边栏回调。 */
  readonly onExpandSidebar: () => void;
  /** 当前选中的左列键：`'__all__'` | `'__untagged__'` | `<tagId>`。 */
  readonly selectedTagKey?: string;
  /** 选中具体全局标签时右侧激活分栏（`'sessions'` | `'projects'`）。 */
  readonly activeTagTab?: 'sessions' | 'projects';
  /** 切换左列选中标签或快捷视图键的回调。 */
  readonly onSelectTagKey: (key: string) => void;
  /** 切换右侧「对话｜项目」分栏的回调。 */
  readonly onChangeTagTab: (tab: 'sessions' | 'projects') => void;
  /** 点击对话行打开对应会话详情页的回调。 */
  readonly onOpenSession: (sessionId: string, nodeId?: string) => void;
  /** 点击项目行或「详情」进入单项目详情页的回调。 */
  readonly onOpenRepoDetail: (repoId: string, nodeId?: string) => void;
  /** 点击「新建对话」跳回首页新对话舞台并可选预带标签的回调。 */
  readonly onNewChatWithTag: (tagId?: string, nodeId?: string) => void;
  /** 顶栏上下文设备范围胶囊切换回调。 */
  readonly onScopeChange?: (nextScope: 'all' | string) => void;
  /** 可选外部递增触发器：当用户从侧栏 `+` 菜单点击「新建全局标签」时直接拉起新建弹窗。 */
  readonly externalCreateTrigger?: number;
}

// ==============================
// 私有状态样式与微控件辅助
// ==============================

const STATUS_FILTER_OPTIONS: ReadonlyArray<{
  readonly value: TagSessionStatusFilter;
  readonly label: string;
}> = [
  { value: 'all', label: '全部' },
  { value: 'running', label: '进行中' },
  { value: 'attention', label: '待处理' },
];

function spineToneForVisualStatus(
  status: TagSessionVisualStatus,
): 'primary' | 'amber' | 'done' | 'none' {
  if (status === 'running') return 'primary';
  if (status === 'attention') return 'amber';
  if (status === 'unread') return 'done';
  return 'none';
}

function statusBadgeLabel(status: TagSessionVisualStatus): string {
  if (status === 'running') return '进行中';
  if (status === 'attention') return '待处理';
  if (status === 'unread') return '未读';
  return '';
}

function formatSessionRepoSummary(
  session: SessionSummary__Output,
  reposById: Readonly<Record<string, RegisteredRepo__Output>>,
): string {
  const names = (session.mountedRepos ?? [])
    .filter((mount) => mount.status !== 'detached')
    .map((mount) => reposById[mount.repoId]?.displayName || mount.mountAlias)
    .filter(Boolean);
  return names.length > 0 ? names.join('、') : '未关联项目';
}

interface CompactCheckboxProps {
  readonly checked: boolean;
  readonly indeterminate?: boolean;
  readonly ariaLabel: string;
  readonly onToggle: () => void;
  readonly dataSlot?: string;
}

const CompactCheckbox: React.FC<CompactCheckboxProps> = ({
  checked,
  indeterminate = false,
  ariaLabel,
  onToggle,
  dataSlot,
}) => {
  const filled = checked || indeterminate;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? 'mixed' : checked}
      aria-label={ariaLabel}
      data-slot={dataSlot}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      className={cn(
        'inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm border tx-fast',
        filled
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-input bg-background text-transparent hover:border-emphasis/70',
      )}
    >
      {indeterminate ? (
        <Minus className="size-3" strokeWidth={2.5} aria-hidden="true" />
      ) : checked ? (
        <Check className="size-3" strokeWidth={2.5} aria-hidden="true" />
      ) : null}
    </button>
  );
};

// ==============================
// 导出同屏双栏「标签管理」画板主组件
// ==============================

/**
 * `[Renderer]` 同屏双栏「标签管理」画板（左全局标签列 + 右按标签分对话/项目批量管理区）。
 */
export const TagsSplitView: React.FC<TagsSplitViewProps> = ({
  sidebarOpen,
  isElectron,
  hasMacTrafficLights,
  isNarrowViewport,
  onExpandSidebar,
  selectedTagKey,
  activeTagTab = 'sessions',
  onSelectTagKey,
  onChangeTagTab,
  onOpenSession,
  onOpenRepoDetail,
  onNewChatWithTag,
  onScopeChange,
  externalCreateTrigger,
}) => {
  const { t, locale } = useAppTranslation('projects');
  const { archive } = useArchiveActions();

  // ---- 多设备连接上下文 ----
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);

  const effectiveScope = resolveProjectsEffectiveScope(
    viewScope,
    devices,
    focusedNodeId || activeNodeId,
  );
  const connectedDevices = React.useMemo(
    () => listConnectedProjectDevices(devices),
    [devices],
  );
  const isMultiDeviceAll = effectiveScope === 'all' && connectedDevices.length > 1;
  const singleScopeNodeId =
    devices.length > 0 && effectiveScope !== 'all' ? effectiveScope : undefined;

  // 多设备「全部设备」视角下用于写操作（新建/编辑/合并/删除全局标签）的显式目标设备
  const [writeTargetNodeId, setWriteTargetNodeId] = React.useState<string>(() => {
    if (singleScopeNodeId) return singleScopeNodeId;
    if (focusedNodeId && connectedDevices.some((d) => d.deviceId === focusedNodeId)) {
      return focusedNodeId;
    }
    return connectedDevices[0]?.deviceId || focusedNodeId || activeNodeId || '';
  });

  React.useEffect(() => {
    if (singleScopeNodeId) {
      setWriteTargetNodeId(singleScopeNodeId);
      return;
    }
    if (
      connectedDevices.length > 0 &&
      !connectedDevices.some((d) => d.deviceId === writeTargetNodeId)
    ) {
      const next =
        (focusedNodeId && connectedDevices.some((d) => d.deviceId === focusedNodeId)
          ? focusedNodeId
          : connectedDevices[0]?.deviceId) || '';
      setWriteTargetNodeId(next);
    }
  }, [connectedDevices, focusedNodeId, singleScopeNodeId, writeTargetNodeId]);

  const effectiveWriteNodeId = isMultiDeviceAll
    ? writeTargetNodeId || connectedDevices[0]?.deviceId || undefined
    : singleScopeNodeId;

  // ---- Store 订阅 ----
  const topLevelSessions = useSessionStore((s) => s.sessions);
  const sessionsByNode = useSessionStore((s) => s.sessionsByNode);
  const storeTagDefinitions = useSessionStore((s) => s.tagDefinitions);
  const loadingTagDefinitions = useSessionStore((s) => s.loadingTagDefinitions);
  const pendingApprovalBySession = useSessionStore((s) => s.pendingApprovalBySession);
  const pendingDecisionBySession = useSessionStore((s) => s.pendingDecisionBySession);
  const loadTagDefinitions = useSessionStore((s) => s.loadTagDefinitions);
  const refreshSessions = useSessionStore((s) => s.refreshSessions);
  const upsertTagDefinition = useSessionStore((s) => s.upsertTagDefinition);
  const batchDeleteTagDefinitions = useSessionStore((s) => s.batchDeleteTagDefinitions);
  const mergeTagDefinitions = useSessionStore((s) => s.mergeTagDefinitions);
  const batchUpdateSessionTags = useSessionStore((s) => s.batchUpdateSessionTags);

  const projectActiveNodeId = useProjectStore((s) => s.activeNodeId);
  const projectByNode = useProjectStore((s) => s.byNode);
  const topLevelRegisteredRepos = useProjectStore((s) => s.registeredRepos);
  const topLevelWorkspacePresets = useProjectStore((s) => s.workspacePresets);
  const topLevelProjectsById = useProjectStore((s) => s.projectsById);
  const loadForNode = useProjectStore((s) => s.loadForNode);
  const loadRegisteredRepos = useProjectStore((s) => s.loadRegisteredRepos);
  const batchUpdateRepoTags = useProjectStore((s) => s.batchUpdateRepoTags);

  const scopedProjects = React.useMemo(
    () =>
      collectScopedProjectsData({
        effectiveScope,
        devices,
        fallbackNodeId: focusedNodeId || activeNodeId || 'default',
        projectActiveNodeId,
        byNode: projectByNode,
        topLevelRepos: topLevelRegisteredRepos,
        topLevelPresets: topLevelWorkspacePresets,
        topLevelProjectsById,
      }),
    [
      activeNodeId,
      devices,
      effectiveScope,
      focusedNodeId,
      projectActiveNodeId,
      projectByNode,
      topLevelProjectsById,
      topLevelRegisteredRepos,
      topLevelWorkspacePresets,
    ],
  );

  // 按设备拉取各自全局标签定义（多设备「全部设备」混排时用于归一化聚合与写入路由）
  const [tagDefsByNode, setTagDefsByNode] = React.useState<
    Record<string, SessionTagDefinition__Output[]>
  >({});

  const refreshMultiDeviceTagDefinitions = React.useCallback(async () => {
    if (!isMultiDeviceAll) return;
    const baseClient = getVerdorClient();
    const entries = await Promise.all(
      connectedDevices.map(async (dev) => {
        const scopedClient =
          typeof baseClient.forNode === 'function' ? baseClient.forNode(dev.deviceId) : baseClient;
        if (typeof scopedClient.listTagDefinitions !== 'function') {
          return [dev.deviceId, [] as SessionTagDefinition__Output[]] as const;
        }
        try {
          const res = await scopedClient.listTagDefinitions();
          return [dev.deviceId, [...(res ?? [])]] as const;
        } catch {
          return [dev.deviceId, [] as SessionTagDefinition__Output[]] as const;
        }
      }),
    );
    const nextMap: Record<string, SessionTagDefinition__Output[]> = {};
    for (const [nid, defs] of entries) {
      nextMap[nid] = [...defs];
    }
    setTagDefsByNode(nextMap);
  }, [connectedDevices, isMultiDeviceAll]);

  const tagDefinitions = React.useMemo<SessionTagDefinition__Output[]>(() => {
    if (isMultiDeviceAll && effectiveWriteNodeId && tagDefsByNode[effectiveWriteNodeId]) {
      return tagDefsByNode[effectiveWriteNodeId];
    }
    return storeTagDefinitions;
  }, [effectiveWriteNodeId, isMultiDeviceAll, storeTagDefinitions, tagDefsByNode]);

  // 构造当前作用域下的会话清单与 sessionId -> nodeId 映射
  const { sessions, scopedSessions, sessionNodeById } = React.useMemo(() => {
    const nodeMap: Record<string, string> = {};
    const fallbackNode = focusedNodeId || activeNodeId || 'default';
    if (devices.length === 0) {
      const entries = topLevelSessions.map((session) => {
        nodeMap[session.sessionId] = fallbackNode;
        return { nodeId: fallbackNode, session };
      });
      return {
        sessions: topLevelSessions,
        scopedSessions: entries,
        sessionNodeById: nodeMap,
      };
    }

    const targetIds =
      effectiveScope === 'all'
        ? connectedDevices.map((d) => d.deviceId)
        : [effectiveScope];
    const entries: Array<{ readonly nodeId: string; readonly session: SessionSummary__Output }> =
      [];
    const seen = new Set<string>();
    for (const nid of targetIds) {
      const nodeList =
        sessionsByNode[nid] ??
        (nid === fallbackNode ? topLevelSessions : []);
      for (const session of nodeList) {
        const key = `${nid}::${session.sessionId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        entries.push({ nodeId: nid, session });
        if (!nodeMap[session.sessionId]) {
          nodeMap[session.sessionId] = nid;
        }
      }
    }
    return {
      sessions: entries.map((e) => e.session),
      scopedSessions: entries,
      sessionNodeById: nodeMap,
    };
  }, [
    activeNodeId,
    connectedDevices,
    devices.length,
    effectiveScope,
    focusedNodeId,
    sessionsByNode,
    topLevelSessions,
  ]);

  const registeredRepos = React.useMemo(
    () => scopedProjects.scopedRepos.map((e) => e.repo),
    [scopedProjects.scopedRepos],
  );
  const projectsById = scopedProjects.projectsById;
  const repoNodeById = scopedProjects.repoNodeById;

  const localSessionAliases = useUiStore((s) => s.localSessionAliases);
  const sessionReadSeq = useUiStore((s) => s.sessionReadSeq);
  const pushToast = useUiStore((s) => s.pushToast);

  // ---- 左列筛选与批量态 ----
  const [leftQuery, setLeftQuery] = React.useState('');
  const [leftColorFilter, setLeftColorFilter] = React.useState<TagColorFilter>('all');
  const [leftBulkMode, setLeftBulkMode] = React.useState(false);
  const [selectedLeftTagIds, setSelectedLeftTagIds] = React.useState<Set<string>>(() => new Set());

  // ---- 右侧筛选与多选态 ----
  const [sessionQuery, setSessionQuery] = React.useState('');
  const [sessionStatusFilter, setSessionStatusFilter] =
    React.useState<TagSessionStatusFilter>('all');
  const [selectedSessionIds, setSelectedSessionIds] = React.useState<Set<string>>(() => new Set());

  const [repoQuery, setRepoQuery] = React.useState('');
  const [selectedRepoIds, setSelectedRepoIds] = React.useState<Set<string>>(() => new Set());

  // ---- 6 类单层弹窗受控态 ----
  const [editorState, setEditorState] = React.useState<{
    readonly open: boolean;
    readonly mode: 'create' | 'edit';
    readonly tag: SessionTagDefinition__Output | null;
  }>({ open: false, mode: 'create', tag: null });
  const [mergeSourceTags, setMergeSourceTags] = React.useState<
    readonly SessionTagDefinition__Output[] | null
  >(null);
  const [deleteTargetTags, setDeleteTargetTags] = React.useState<
    readonly SessionTagDefinition__Output[] | null
  >(null);
  const [retagState, setRetagState] = React.useState<{
    readonly open: boolean;
    readonly kind: 'sessions' | 'repos';
    readonly targetIds: readonly string[];
  }>({ open: false, kind: 'sessions', targetIds: [] });
  const [attachReposOpen, setAttachReposOpen] = React.useState(false);
  const [deleteSessionsModalOpen, setDeleteSessionsModalOpen] = React.useState(false);

  // 进入视图时刷新全局标签定义与多设备项目/标签分桶
  React.useEffect(() => {
    if (isMultiDeviceAll) {
      for (const dev of connectedDevices) {
        void loadForNode(dev.deviceId);
      }
      void refreshMultiDeviceTagDefinitions();
      if (effectiveWriteNodeId) {
        void loadTagDefinitions(effectiveWriteNodeId);
      }
      return;
    }
    void loadTagDefinitions(singleScopeNodeId);
    if (singleScopeNodeId) {
      void loadForNode(singleScopeNodeId);
    }
  }, [
    connectedDevices,
    effectiveWriteNodeId,
    isMultiDeviceAll,
    loadForNode,
    loadTagDefinitions,
    refreshMultiDeviceTagDefinitions,
    singleScopeNodeId,
  ]);

  // 响应侧栏 `+` 菜单的「新建全局标签」外部拉起信号
  const prevExternalTriggerRef = React.useRef<number>(externalCreateTrigger ?? 0);
  React.useEffect(() => {
    const next = externalCreateTrigger ?? 0;
    if (next > 0 && next !== prevExternalTriggerRef.current) {
      prevExternalTriggerRef.current = next;
      setEditorState({ open: true, mode: 'create', tag: null });
    }
  }, [externalCreateTrigger]);

  // ---- 派生索引与当前选中解析 ----
  const tagById = React.useMemo(() => {
    const map = new Map<string, SessionTagDefinition__Output>();
    for (const tag of tagDefinitions) {
      map.set(tag.tagId, tag);
    }
    return map;
  }, [tagDefinitions]);

  const reposById = React.useMemo<Record<string, RegisteredRepo__Output>>(() => {
    const map: Record<string, RegisteredRepo__Output> = {};
    for (const repo of registeredRepos) {
      map[repo.repoId] = repo;
    }
    return map;
  }, [registeredRepos]);

  // 跨设备归一化标签聚合条目（仅在「全部设备」且 > 1 台在线设备时激活）
  const crossDeviceTags = React.useMemo<readonly AggregatedNormalizedTag[]>(() => {
    if (!isMultiDeviceAll) return [];
    return aggregateCrossDeviceTags({
      scopedRepos: scopedProjects.scopedRepos,
      scopedSessions,
      tagDefsByNode,
      fallbackTagDefs: storeTagDefinitions,
    });
  }, [
    isMultiDeviceAll,
    scopedProjects.scopedRepos,
    scopedSessions,
    storeTagDefinitions,
    tagDefsByNode,
  ]);

  const crossTagByKey = React.useMemo(() => {
    const map = new Map<string, AggregatedNormalizedTag>();
    for (const item of crossDeviceTags) {
      map.set(item.key, item);
    }
    return map;
  }, [crossDeviceTags]);

  const effectiveSelection = React.useMemo(() => {
    if (selectedTagKey === TAG_SELECTION_ALL || selectedTagKey === TAG_SELECTION_UNTAGGED) {
      return selectedTagKey;
    }
    if (isMultiDeviceAll) {
      if (selectedTagKey && crossTagByKey.has(selectedTagKey)) {
        return selectedTagKey;
      }
      if (selectedTagKey) {
        const matchedByTagId = crossDeviceTags.find((entry) =>
          entry.tagIds.includes(selectedTagKey),
        );
        if (matchedByTagId) return matchedByTagId.key;
      }
      return crossDeviceTags[0]?.key ?? TAG_SELECTION_ALL;
    }
    if (selectedTagKey && tagById.has(selectedTagKey)) {
      return selectedTagKey;
    }
    return tagDefinitions[0]?.tagId ?? TAG_SELECTION_ALL;
  }, [
    crossDeviceTags,
    crossTagByKey,
    isMultiDeviceAll,
    selectedTagKey,
    tagById,
    tagDefinitions,
  ]);

  const activeCrossTag = React.useMemo<AggregatedNormalizedTag | null>(() => {
    if (!isMultiDeviceAll) return null;
    return crossTagByKey.get(effectiveSelection) ?? null;
  }, [crossTagByKey, effectiveSelection, isMultiDeviceAll]);

  const activeTag = React.useMemo<SessionTagDefinition__Output | null>(() => {
    if (
      effectiveSelection === TAG_SELECTION_ALL ||
      effectiveSelection === TAG_SELECTION_UNTAGGED
    ) {
      return null;
    }
    if (isMultiDeviceAll && activeCrossTag) {
      const targetTagId =
        (effectiveWriteNodeId ? activeCrossTag.tagIdByNode[effectiveWriteNodeId] : undefined) ||
        activeCrossTag.tagIds[0] ||
        '';
      const existing = targetTagId ? tagById.get(targetTagId) : undefined;
      if (existing) return existing;
      return {
        tagId: targetTagId || activeCrossTag.key,
        name: activeCrossTag.displayName,
        icon: activeCrossTag.icon,
        colorToken: activeCrossTag.colorToken,
        sessionCount: activeCrossTag.sessionCount,
        repoCount: activeCrossTag.repoCount,
        createdUnixMs: '0',
        updatedUnixMs: '0',
      };
    }
    return tagById.get(effectiveSelection) ?? null;
  }, [activeCrossTag, effectiveSelection, effectiveWriteNodeId, isMultiDeviceAll, tagById]);

  const effectiveTab: 'sessions' | 'projects' = activeTag ? activeTagTab : 'sessions';

  // 并发安全：多窗口删除或合并当前选中的全局标签后，自动平滑切换至首个可用标签或「全部对话」并清空多选
  React.useEffect(() => {
    if (loadingTagDefinitions) return;
    if (
      !selectedTagKey ||
      selectedTagKey === TAG_SELECTION_ALL ||
      selectedTagKey === TAG_SELECTION_UNTAGGED
    ) {
      return;
    }
    if (isMultiDeviceAll) {
      const valid =
        crossTagByKey.has(selectedTagKey) ||
        crossDeviceTags.some((entry) => entry.tagIds.includes(selectedTagKey));
      if (!valid) {
        const fallback = crossDeviceTags[0]?.key ?? TAG_SELECTION_ALL;
        setSelectedSessionIds(new Set());
        setSelectedRepoIds(new Set());
        onSelectTagKey(fallback);
      }
      return;
    }
    if (!tagById.has(selectedTagKey)) {
      const fallback = tagDefinitions[0]?.tagId ?? TAG_SELECTION_ALL;
      setSelectedSessionIds(new Set());
      setSelectedRepoIds(new Set());
      onSelectTagKey(fallback);
    }
  }, [
    crossDeviceTags,
    crossTagByKey,
    isMultiDeviceAll,
    loadingTagDefinitions,
    onSelectTagKey,
    selectedTagKey,
    tagById,
    tagDefinitions,
  ]);

  // 切换选中标签或分栏时重置右侧局部筛选与多选集
  React.useEffect(() => {
    setSelectedSessionIds(new Set());
    setSelectedRepoIds(new Set());
  }, [effectiveSelection, effectiveTab]);

  // 清理已移除标签/会话/项目的残留勾选 ID
  React.useEffect(() => {
    setSelectedLeftTagIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<string>();
      for (const id of prev) {
        if (tagById.has(id)) next.add(id);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [tagById]);

  // ---- 左列数据 ----
  const allActiveSessionCount = React.useMemo(
    () => countActiveTopLevelSessions(sessions),
    [sessions],
  );
  const untaggedSessionCount = React.useMemo(() => countUntaggedSessions(sessions), [sessions]);
  const filteredLeftTags = React.useMemo(
    () => filterGlobalTags(tagDefinitions, leftQuery, leftColorFilter),
    [leftColorFilter, leftQuery, tagDefinitions],
  );

  const leftCountsById = React.useMemo(() => {
    const map = new Map<string, ReturnType<typeof resolveTagCounts>>();
    for (const tag of tagDefinitions) {
      map.set(tag.tagId, resolveTagCounts(tag, sessions, registeredRepos, tagDefinitions));
    }
    return map;
  }, [registeredRepos, sessions, tagDefinitions]);

  const selectedLeftTags = React.useMemo(
    () => tagDefinitions.filter((tag) => selectedLeftTagIds.has(tag.tagId)),
    [selectedLeftTagIds, tagDefinitions],
  );

  const filteredCrossDeviceTags = React.useMemo(() => {
    if (!isMultiDeviceAll) return [];
    const q = leftQuery.trim().toLowerCase();
    return crossDeviceTags.filter((entry) => {
      if (leftColorFilter !== 'all' && (entry.colorToken || 'neutral') !== leftColorFilter) {
        return false;
      }
      if (!q) return true;
      return entry.displayName.toLowerCase().includes(q);
    });
  }, [crossDeviceTags, isMultiDeviceAll, leftColorFilter, leftQuery]);

  // ---- 右侧「对话」数据 ----
  const baseSessions = React.useMemo(() => {
    if (isMultiDeviceAll && activeCrossTag) {
      return filterSessionsForTagSelection(
        sessions.filter((session) =>
          (session.tags ?? []).some(
            (binding) => binding.name.trim().toLowerCase() === activeCrossTag.normName,
          ),
        ),
        TAG_SELECTION_ALL,
        '',
        'all',
        pendingApprovalBySession,
        pendingDecisionBySession,
        reposById,
        localSessionAliases,
      );
    }
    return filterSessionsForTagSelection(
      sessions,
      effectiveSelection,
      '',
      'all',
      pendingApprovalBySession,
      pendingDecisionBySession,
      reposById,
      localSessionAliases,
    );
  }, [
    activeCrossTag,
    effectiveSelection,
    isMultiDeviceAll,
    localSessionAliases,
    pendingApprovalBySession,
    pendingDecisionBySession,
    reposById,
    sessions,
  ]);

  const visibleSessions = React.useMemo(() => {
    if (isMultiDeviceAll && activeCrossTag) {
      return filterSessionsForTagSelection(
        baseSessions,
        TAG_SELECTION_ALL,
        sessionQuery,
        sessionStatusFilter,
        pendingApprovalBySession,
        pendingDecisionBySession,
        reposById,
        localSessionAliases,
      );
    }
    return filterSessionsForTagSelection(
      sessions,
      effectiveSelection,
      sessionQuery,
      sessionStatusFilter,
      pendingApprovalBySession,
      pendingDecisionBySession,
      reposById,
      localSessionAliases,
    );
  }, [
    activeCrossTag,
    baseSessions,
    effectiveSelection,
    isMultiDeviceAll,
    localSessionAliases,
    pendingApprovalBySession,
    pendingDecisionBySession,
    reposById,
    sessionQuery,
    sessionStatusFilter,
    sessions,
  ]);

  const baseSessionIdSet = React.useMemo(
    () => new Set(baseSessions.map((item) => item.sessionId)),
    [baseSessions],
  );

  const selectedSessionsList = React.useMemo(
    () => baseSessions.filter((item) => selectedSessionIds.has(item.sessionId)),
    [baseSessions, selectedSessionIds],
  );

  const visibleSessionSelectedCount = React.useMemo(
    () => visibleSessions.filter((item) => selectedSessionIds.has(item.sessionId)).length,
    [selectedSessionIds, visibleSessions],
  );
  const allVisibleSessionsSelected =
    visibleSessions.length > 0 && visibleSessionSelectedCount === visibleSessions.length;
  const someVisibleSessionsSelected =
    visibleSessionSelectedCount > 0 && !allVisibleSessionsSelected;

  // ---- 右侧「项目」数据 ----
  const baseRepos = React.useMemo(() => {
    if (isMultiDeviceAll && activeCrossTag) {
      return scopedProjects.scopedRepos
        .filter(({ nodeId, repo }) => {
          const defs = tagDefsByNode[nodeId] ?? storeTagDefinitions;
          return resolveRepoTags(repo, defs).some(
            (ref) => ref.name.trim().toLowerCase() === activeCrossTag.normName,
          );
        })
        .map((e) => e.repo);
    }
    return activeTag ? filterReposForTag(registeredRepos, activeTag.tagId, tagDefinitions, '') : [];
  }, [
    activeCrossTag,
    activeTag,
    isMultiDeviceAll,
    registeredRepos,
    scopedProjects.scopedRepos,
    storeTagDefinitions,
    tagDefinitions,
    tagDefsByNode,
  ]);

  const visibleRepos = React.useMemo(() => {
    if (isMultiDeviceAll && activeCrossTag) {
      const q = repoQuery.trim().toLowerCase();
      if (!q) return baseRepos;
      return baseRepos.filter(
        (repo) =>
          repo.displayName.toLowerCase().includes(q) ||
          repo.originRootPath.toLowerCase().includes(q) ||
          (repo.description ?? '').toLowerCase().includes(q),
      );
    }
    return activeTag
      ? filterReposForTag(registeredRepos, activeTag.tagId, tagDefinitions, repoQuery)
      : [];
  }, [activeCrossTag, activeTag, baseRepos, isMultiDeviceAll, registeredRepos, repoQuery, tagDefinitions]);

  const selectedReposList = React.useMemo(
    () => baseRepos.filter((repo) => selectedRepoIds.has(repo.repoId)),
    [baseRepos, selectedRepoIds],
  );

  const visibleRepoSelectedCount = React.useMemo(
    () => visibleRepos.filter((repo) => selectedRepoIds.has(repo.repoId)).length,
    [selectedRepoIds, visibleRepos],
  );
  const allVisibleReposSelected =
    visibleRepos.length > 0 && visibleRepoSelectedCount === visibleRepos.length;
  const someVisibleReposSelected =
    visibleRepoSelectedCount > 0 && !allVisibleReposSelected;

  // 清理不属于当前分组的会话/项目多选残留
  React.useEffect(() => {
    setSelectedSessionIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<string>();
      for (const id of prev) {
        if (baseSessionIdSet.has(id)) next.add(id);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [baseSessionIdSet]);

  // ---- 辅助：同步刷新关联仓储 ----
  const syncAfterTagDefinitionMutation = React.useCallback(() => {
    if (isMultiDeviceAll) {
      for (const dev of connectedDevices) {
        void loadForNode(dev.deviceId);
      }
      void refreshMultiDeviceTagDefinitions();
      return;
    }
    void loadRegisteredRepos('', singleScopeNodeId);
  }, [
    connectedDevices,
    isMultiDeviceAll,
    loadForNode,
    loadRegisteredRepos,
    refreshMultiDeviceTagDefinitions,
    singleScopeNodeId,
  ]);

  // ---- 左列交互回调 ----
  const handleSelectLeftKey = React.useCallback(
    (key: string) => {
      setSessionQuery('');
      setSessionStatusFilter('all');
      setRepoQuery('');
      onSelectTagKey(key);
      if (key === TAG_SELECTION_ALL || key === TAG_SELECTION_UNTAGGED) {
        onChangeTagTab('sessions');
      }
    },
    [onChangeTagTab, onSelectTagKey],
  );

  const toggleLeftTagSelection = React.useCallback((tagId: string) => {
    setSelectedLeftTagIds((prev) => {
      const next = new Set(prev);
      if (next.has(tagId)) next.delete(tagId);
      else next.add(tagId);
      return next;
    });
  }, []);

  const allLeftVisibleSelected =
    filteredLeftTags.length > 0 &&
    filteredLeftTags.every((tag) => selectedLeftTagIds.has(tag.tagId));

  const handleToggleAllLeftVisible = React.useCallback(() => {
    setSelectedLeftTagIds((prev) => {
      const next = new Set(prev);
      if (allLeftVisibleSelected) {
        for (const tag of filteredLeftTags) next.delete(tag.tagId);
      } else {
        for (const tag of filteredLeftTags) next.add(tag.tagId);
      }
      return next;
    });
  }, [allLeftVisibleSelected, filteredLeftTags]);

  // ---- 全局标签 CRUD 回调 ----
  const handleSubmitTagEditor = React.useCallback(
    async (payload: TagEditorSubmitPayload) => {
      const saved = await upsertTagDefinition(
        {
          ...(payload.tagId ? { tagId: payload.tagId } : {}),
          name: payload.name,
          icon: payload.icon,
          colorToken: payload.colorToken,
        },
        effectiveWriteNodeId,
      );
      syncAfterTagDefinitionMutation();
      if (payload.tagId) {
        void refreshSessions('', '', effectiveWriteNodeId);
        pushToast(
          String(rendererI18n.t('common:toast.tagUpdated', { lng: locale, name: saved.name })),
          'success',
        );
      } else {
        onSelectTagKey(saved.tagId);
        onChangeTagTab('sessions');
        pushToast(
          String(rendererI18n.t('common:toast.tagCreated', { lng: locale, name: saved.name })),
          'success',
        );
      }
    },
    [
      effectiveWriteNodeId,
      onChangeTagTab,
      onSelectTagKey,
      pushToast,
      refreshSessions,
      syncAfterTagDefinitionMutation,
      upsertTagDefinition,
    ],
  );

  const handleConfirmMergeTags = React.useCallback(
    async (sourceTagIds: string[], targetTagId: string) => {
      const res = await mergeTagDefinitions(
        { sourceTagIds, targetTagId },
        effectiveWriteNodeId,
      );
      syncAfterTagDefinitionMutation();
      const targetName = res.targetTag?.name || tagById.get(targetTagId)?.name || '目标标签';
      setSelectedLeftTagIds(new Set());
      setLeftBulkMode(false);
      if (sourceTagIds.includes(effectiveSelection)) {
        onSelectTagKey(targetTagId);
      }
      pushToast(
        `已将 ${res.mergedTagCount || sourceTagIds.length} 个标签合并到「${targetName}」`,
      );
    },
    [
      effectiveSelection,
      effectiveWriteNodeId,
      mergeTagDefinitions,
      onSelectTagKey,
      pushToast,
      syncAfterTagDefinitionMutation,
      tagById,
    ],
  );

  const handleConfirmDeleteTags = React.useCallback(
    async (tagIds: string[]) => {
      const res = await batchDeleteTagDefinitions(tagIds, effectiveWriteNodeId);
      syncAfterTagDefinitionMutation();
      const deletedSet = new Set(tagIds);
      setSelectedLeftTagIds(new Set());
      setLeftBulkMode(false);
      if (deletedSet.has(effectiveSelection)) {
        const remaining = tagDefinitions.find((tag) => !deletedSet.has(tag.tagId));
        onSelectTagKey(remaining?.tagId ?? TAG_SELECTION_ALL);
      }
      const deletedCount = res.deletedCount || tagIds.length;
      pushToast(deletedCount === 1 ? '已删除 1 个标签' : `已删除 ${deletedCount} 个标签`);
    },
    [
      batchDeleteTagDefinitions,
      effectiveSelection,
      effectiveWriteNodeId,
      onSelectTagKey,
      pushToast,
      syncAfterTagDefinitionMutation,
      tagDefinitions,
    ],
  );

  // ---- 右侧「对话」批量动作 ----
  const toggleSessionSelection = React.useCallback((sessionId: string) => {
    setSelectedSessionIds((prev) => {
      const next = new Set(prev);
      if (next.has(sessionId)) next.delete(sessionId);
      else next.add(sessionId);
      return next;
    });
  }, []);

  const handleToggleAllVisibleSessions = React.useCallback(() => {
    setSelectedSessionIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSessionsSelected) {
        for (const item of visibleSessions) next.delete(item.sessionId);
      } else {
        for (const item of visibleSessions) next.add(item.sessionId);
      }
      return next;
    });
  }, [allVisibleSessionsSelected, visibleSessions]);

  const handleRemoveSessionsFromCurrentTag = React.useCallback(async () => {
    if (!activeTag || selectedSessionsList.length === 0) return;
    const tagName = activeTag.name;

    // 按所属设备分组路由，确保每条会话仅对其所在设备发起标签写操作
    const groups = new Map<string, { readonly tagId: string; readonly sessionIds: string[] }>();
    for (const item of selectedSessionsList) {
      const ownerNode = sessionNodeById[item.sessionId] || singleScopeNodeId || '';
      const resolvedTagId = isMultiDeviceAll
        ? activeCrossTag?.tagIdByNode[ownerNode] ||
          (item.tags ?? []).find(
            (b) => b.name.trim().toLowerCase() === (activeCrossTag?.normName ?? ''),
          )?.tagId ||
          activeTag.tagId
        : activeTag.tagId;
      if (!resolvedTagId) continue;
      const existing = groups.get(ownerNode) ?? { tagId: resolvedTagId, sessionIds: [] };
      existing.sessionIds.push(item.sessionId);
      groups.set(ownerNode, existing);
    }
    if (groups.size === 0) return;

    try {
      let updated = 0;
      for (const [ownerNode, group] of groups.entries()) {
        const res = await batchUpdateSessionTags(
          {
            sessionIds: group.sessionIds,
            removeTagIds: [group.tagId],
          },
          ownerNode || undefined,
        );
        updated += res.updatedCount || group.sessionIds.length;
      }
      setSelectedSessionIds(new Set());
      pushToast(`已将 ${updated} 条对话移出「${tagName}」`, 'info', {
        label: '撤销',
        onClick: () => {
          void Promise.all(
            Array.from(groups.entries()).map(([ownerNode, group]) =>
              batchUpdateSessionTags(
                {
                  sessionIds: group.sessionIds,
                  addTagIds: [group.tagId],
                },
                ownerNode || undefined,
              ),
            ),
          )
            .then(() => {
              pushToast(
                String(
                  rendererI18n.t('common:toast.tagUndoRemoved', { lng: locale, name: tagName }),
                ),
                'success',
              );
            })
            .catch((err) => {
              pushToast(presentError(err).message || '撤销失败', 'error');
            });
        },
      });
    } catch (err) {
      pushToast(presentError(err).message || '移出标签失败', 'error');
    }
  }, [
    activeCrossTag,
    activeTag,
    batchUpdateSessionTags,
    isMultiDeviceAll,
    pushToast,
    selectedSessionsList,
    sessionNodeById,
    singleScopeNodeId,
  ]);

  const handleArchiveSelectedSessions = React.useCallback(async () => {
    if (selectedSessionsList.length === 0) return;
    await archive([...selectedSessionsList], true);
    setSelectedSessionIds(new Set());
    void loadTagDefinitions(effectiveWriteNodeId);
    void refreshMultiDeviceTagDefinitions();
  }, [
    archive,
    effectiveWriteNodeId,
    loadTagDefinitions,
    refreshMultiDeviceTagDefinitions,
    selectedSessionsList,
  ]);

  const handleConfirmBatchDeleteSessions = React.useCallback(
    async (options: { readonly cleanupWorktree: boolean; readonly forceDirtyWorktree: boolean }) => {
      if (selectedSessionsList.length === 0) return;
      const targets = [...selectedSessionsList];
      let succeeded = 0;
      let failed = 0;
      const deleteSession = useSessionStore.getState().deleteSession;

      for (const session of targets) {
        const ownerNode = sessionNodeById[session.sessionId] || singleScopeNodeId;
        try {
          await deleteSession({
            sessionId: session.sessionId,
            cleanupWorktree: options.cleanupWorktree,
            forceDirtyWorktree: options.forceDirtyWorktree,
            ...(ownerNode ? { nodeId: ownerNode } : {}),
          });
          succeeded += 1;
        } catch {
          failed += 1;
        }
      }

      setSelectedSessionIds(new Set());
      void loadTagDefinitions(effectiveWriteNodeId);
      void refreshMultiDeviceTagDefinitions();
      void refreshSessions('', '', effectiveWriteNodeId);

      if (failed === 0) {
        pushToast(`已永久删除 ${succeeded} 条对话`);
      } else if (succeeded > 0) {
        pushToast(`已删除 ${succeeded} 条对话，${failed} 条删除失败`, 'warning');
      } else {
        pushToast(`批量删除失败（共 ${failed} 条）`, 'error');
      }
    },
    [
      effectiveWriteNodeId,
      loadTagDefinitions,
      pushToast,
      refreshMultiDeviceTagDefinitions,
      refreshSessions,
      selectedSessionsList,
      sessionNodeById,
      singleScopeNodeId,
    ],
  );

  // ---- 右侧「项目」批量动作 ----
  const toggleRepoSelection = React.useCallback((repoId: string) => {
    setSelectedRepoIds((prev) => {
      const next = new Set(prev);
      if (next.has(repoId)) next.delete(repoId);
      else next.add(repoId);
      return next;
    });
  }, []);

  const handleToggleAllVisibleRepos = React.useCallback(() => {
    setSelectedRepoIds((prev) => {
      const next = new Set(prev);
      if (allVisibleReposSelected) {
        for (const repo of visibleRepos) next.delete(repo.repoId);
      } else {
        for (const repo of visibleRepos) next.add(repo.repoId);
      }
      return next;
    });
  }, [allVisibleReposSelected, visibleRepos]);

  const handleAttachReposToCurrentTag = React.useCallback(
    async (repoIdsToAdd: string[]) => {
      if (!activeTag || repoIdsToAdd.length === 0) return;
      const res = await batchUpdateRepoTags(
        {
          repoIds: repoIdsToAdd,
          addTagIds: [activeTag.tagId],
        },
        effectiveWriteNodeId,
      );
      const suffix =
        res.skippedLimitCount > 0
          ? `（${res.skippedLimitCount} 个项目已达标签上限）`
          : '';
      pushToast(
        `已为 ${res.updatedCount || repoIdsToAdd.length} 个项目添加「${activeTag.name}」${suffix}`,
      );
    },
    [activeTag, batchUpdateRepoTags, effectiveWriteNodeId, pushToast],
  );

  const handleRemoveReposFromCurrentTag = React.useCallback(
    async (repoIds: readonly string[]) => {
      if (!activeTag || repoIds.length === 0) return;
      const tagName = activeTag.name;
      const groups = new Map<string, { readonly tagId: string; readonly ids: string[] }>();
      for (const id of repoIds) {
        const ownerNode = repoNodeById[id] || singleScopeNodeId || '';
        const resolvedTagId = isMultiDeviceAll
          ? activeCrossTag?.tagIdByNode[ownerNode] || activeTag.tagId
          : activeTag.tagId;
        if (!resolvedTagId) continue;
        const g = groups.get(ownerNode) ?? { tagId: resolvedTagId, ids: [] };
        g.ids.push(id);
        groups.set(ownerNode, g);
      }
      if (groups.size === 0) return;

      try {
        let updated = 0;
        for (const [ownerNode, g] of groups.entries()) {
          const res = await batchUpdateRepoTags(
            {
              repoIds: g.ids,
              removeTagIds: [g.tagId],
            },
            ownerNode || undefined,
          );
          updated += res.updatedCount || g.ids.length;
        }
        setSelectedRepoIds((prev) => {
          const next = new Set(prev);
          for (const id of repoIds) next.delete(id);
          return next;
        });
        pushToast(`已将 ${updated} 个项目移出「${tagName}」`, 'info', {
          label: '撤销',
          onClick: () => {
            void Promise.all(
              Array.from(groups.entries()).map(([ownerNode, g]) =>
                batchUpdateRepoTags(
                  {
                    repoIds: g.ids,
                    addTagIds: [g.tagId],
                  },
                  ownerNode || undefined,
                ),
              ),
            )
              .then(() => {
                pushToast(
                  String(
                    rendererI18n.t('common:toast.tagUndoRemoved', { lng: locale, name: tagName }),
                  ),
                  'success',
                );
              })
              .catch((err) => {
                pushToast(presentError(err).message || '撤销失败', 'error');
              });
          },
        });
      } catch (err) {
        pushToast(presentError(err).message || '移出项目标签失败', 'error');
      }
    },
    [
      activeCrossTag,
      activeTag,
      batchUpdateRepoTags,
      isMultiDeviceAll,
      pushToast,
      repoNodeById,
      singleScopeNodeId,
    ],
  );

  // ---- 统一批量改标提交 ----
  const handleConfirmBatchRetag = React.useCallback(
    async (payload: { readonly mode: BatchRetagMode; readonly tagIds: string[] }) => {
      const targetIds = [...retagState.targetIds];
      if (targetIds.length === 0 || payload.tagIds.length === 0) return;

      const addTagIds = payload.mode === 'remove' ? [] : payload.tagIds;
      const removeTagIds =
        payload.mode === 'remove'
          ? payload.tagIds
          : payload.mode === 'move' && activeTag
            ? [activeTag.tagId]
            : [];

      if (retagState.kind === 'sessions') {
        const res = await batchUpdateSessionTags(
          {
            sessionIds: targetIds,
            addTagIds,
            removeTagIds,
          },
          effectiveWriteNodeId,
        );
        setSelectedSessionIds(new Set());
        const notes: string[] = [];
        if (res.skippedArchivedCount > 0) {
          notes.push(`跳过 ${res.skippedArchivedCount} 条已归档`);
        }
        if (res.skippedLimitCount > 0) {
          notes.push(`${res.skippedLimitCount} 条已达标签上限`);
        }
        const suffix = notes.length > 0 ? `（${notes.join('，')}）` : '';
        pushToast(`已更新 ${res.updatedCount || targetIds.length} 条对话的标签${suffix}`);
      } else {
        const res = await batchUpdateRepoTags(
          {
            repoIds: targetIds,
            addTagIds,
            removeTagIds,
          },
          effectiveWriteNodeId,
        );
        setSelectedRepoIds(new Set());
        const suffix =
          res.skippedLimitCount > 0
            ? `（${res.skippedLimitCount} 个已达标签上限）`
            : '';
        pushToast(`已更新 ${res.updatedCount || targetIds.length} 个项目的标签${suffix}`);
      }
    },
    [
      activeTag,
      batchUpdateRepoTags,
      batchUpdateSessionTags,
      effectiveWriteNodeId,
      pushToast,
      retagState,
    ],
  );

  // ---- 弹窗预计算影响数 ----
  const editorImpact = React.useMemo(() => {
    if (editorState.mode !== 'edit' || !editorState.tag) {
      return { sessionCount: 0, repoCount: 0 };
    }
    return (
      leftCountsById.get(editorState.tag.tagId) ??
      resolveTagCounts(editorState.tag, sessions, registeredRepos, tagDefinitions)
    );
  }, [editorState.mode, editorState.tag, leftCountsById, registeredRepos, sessions, tagDefinitions]);

  const deleteTagsImpact = React.useMemo(
    () =>
      deleteTargetTags && deleteTargetTags.length > 0
        ? estimateTagsImpact(
            deleteTargetTags.map((item) => item.tagId),
            sessions,
            registeredRepos,
            tagDefinitions,
          )
        : { affectedSessionCount: 0, affectedRepoCount: 0 },
    [deleteTargetTags, registeredRepos, sessions, tagDefinitions],
  );

  const activeTagCounts = activeTag
    ? leftCountsById.get(activeTag.tagId) ?? {
        sessionCount: baseSessions.length,
        repoCount: baseRepos.length,
        totalCount: baseSessions.length + baseRepos.length,
      }
    : null;

  return (
    <section
      data-slot="tags-split-view"
      aria-label="标签管理"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-sidebar text-foreground select-none"
    >
      {/* 1. 顶部单层 52px 无硬底线顶栏（正式能力，无 Beta 标识） */}
      <header
        data-slot="projects-topbar"
        style={isElectron ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties) : undefined}
        className={cn(
          'flex shrink-0 items-center justify-between gap-3 bg-sidebar pr-4.5 pl-4',
          isElectron ? 'verdor-drag-region h-[52px]' : 'h-12',
          hasMacTrafficLights && isNarrowViewport && 'pl-[92px]',
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {isNarrowViewport ? (
            <button
              type="button"
              onClick={onExpandSidebar}
              aria-label="展开侧边栏"
              title="展开侧边栏 (⌘\)"
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
            >
              <PanelLeftOpen className="size-4" strokeWidth={1.75} />
            </button>
          ) : null}

          <h1 className="truncate text-[15px] font-medium text-foreground">标签管理</h1>
          <span
            data-slot="tags-topbar-count"
            className="shrink-0 whitespace-nowrap text-[12px] text-muted-foreground tabular-nums"
          >
            {tagDefinitions.length} 个全局标签
          </span>
        </div>

        <div
          className="flex shrink-0 items-center gap-2"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <ContextualDeviceScopePill mode="scope" onScopeChange={onScopeChange} />

          <Button
            type="button"
            variant={leftBulkMode ? 'default' : 'outline'}
            size="sm"
            data-slot="tags-bulk-mode-btn"
            disabled={!leftBulkMode && tagDefinitions.length === 0}
            onClick={() => {
              setLeftBulkMode((prev) => !prev);
              setSelectedLeftTagIds(new Set());
            }}
            className={cn(
              'h-[29px] shrink-0 text-[12.5px]',
              !leftBulkMode && 'bg-background',
            )}
          >
            <CheckSquare className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>{leftBulkMode ? '完成整理' : '批量管理标签'}</span>
          </Button>

          <Button
            type="button"
            size="sm"
            data-slot="tags-create-btn"
            onClick={() => setEditorState({ open: true, mode: 'create', tag: null })}
            className="h-[29px] shrink-0 text-[12.5px]"
          >
            <Plus className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
            <span>新建标签</span>
          </Button>

          <WindowControls size="topbar" withDivider />
        </div>
      </header>

      {/* 2. 圆角无缝同屏双栏画板（256px 左标签列 + 右侧对话/项目主区） */}
      <div
        className={cn(
          'grid min-h-0 min-w-0 flex-1 grid-cols-1 overflow-hidden bg-background lg:grid-cols-[256px_minmax(0,1fr)]',
          sidebarOpen && 'rounded-tl-xl',
        )}
      >
        {/* 左栏：256px 全局标签列 */}
        <section
          data-slot="tags-left-column"
          aria-label="全局标签列"
          className="flex max-h-[240px] min-h-0 flex-col border-b border-border/55 bg-background lg:max-h-none lg:border-r lg:border-b-0"
        >
          {/* 顶部仅保留搜索框 + 6 档纸墨色系微圆点 */}
          <div className="flex shrink-0 flex-col gap-2 px-3 pt-3 pb-2">
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <input
                type="text"
                value={leftQuery}
                onChange={(event) => setLeftQuery(event.target.value)}
                placeholder="筛选标签…"
                aria-label="筛选全局标签"
                data-slot="tags-left-search"
                className="h-[30px] w-full select-text rounded-md border border-border bg-background pr-7 pl-8 text-[12px] text-foreground placeholder:text-muted-foreground/75 tx-fast focus:border-primary focus-visible:outline-none"
              />
              {leftQuery ? (
                <button
                  type="button"
                  aria-label="清空标签筛选"
                  onClick={() => setLeftQuery('')}
                  className="absolute right-1.5 inline-flex size-5 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                >
                  <X className="size-3" strokeWidth={2} aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <div className="flex items-center justify-between gap-2 px-0.5">
              <div
                role="group"
                aria-label="按色系筛选标签"
                className="flex items-center gap-1.5"
              >
                {TAG_COLOR_OPTIONS.map((opt) => {
                  const active = leftColorFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      title={opt.label}
                      aria-label={`按${opt.label}筛选`}
                      aria-pressed={active}
                      data-slot="tags-left-color-dot"
                      data-color-token={opt.id}
                      onClick={() =>
                        setLeftColorFilter((prev) => (prev === opt.id ? 'all' : opt.id))
                      }
                      className={cn(
                        'size-3.5 cursor-pointer rounded-full tx-fast',
                        active
                          ? 'scale-110 opacity-100 ring-2 ring-ring ring-offset-2 ring-offset-background'
                          : 'opacity-70 hover:scale-110 hover:opacity-100',
                      )}
                      style={{ backgroundColor: opt.swatchVar }}
                    />
                  );
                })}
              </div>
              {leftColorFilter !== 'all' ? (
                <button
                  type="button"
                  onClick={() => setLeftColorFilter('all')}
                  className="cursor-pointer rounded-sm px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                >
                  重置
                </button>
              ) : (
                <span className="text-[11px] text-muted-foreground/85">按色系</span>
              )}
            </div>
          </div>

          {/* 中段滚动区：置顶快捷视图 + 全部全局标签 */}
          <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto no-scrollbar px-2 pb-2.5">
            {!leftBulkMode ? (
              <>
                <button
                  type="button"
                  data-slot="tags-left-all-sessions"
                  aria-current={effectiveSelection === TAG_SELECTION_ALL ? 'page' : undefined}
                  onClick={() => handleSelectLeftKey(TAG_SELECTION_ALL)}
                  className={cn(
                    'relative flex h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-lg pr-2.5 pl-3 text-left tx-fast',
                    effectiveSelection === TAG_SELECTION_ALL
                      ? 'bg-accent font-medium text-foreground'
                      : 'text-foreground/90 hover:bg-accent/55',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'pointer-events-none absolute top-2 bottom-2 left-0 w-[2.5px] rounded-full',
                      effectiveSelection === TAG_SELECTION_ALL ? 'bg-primary' : 'bg-transparent',
                    )}
                  />
                  <span className="flex min-w-0 items-center gap-2 text-[13px]">
                    <MessageSquare
                      className="size-3.5 shrink-0 text-muted-foreground"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <span className="truncate">全部对话</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                    {allActiveSessionCount}
                  </span>
                </button>

                <button
                  type="button"
                  data-slot="tags-left-untagged"
                  aria-current={effectiveSelection === TAG_SELECTION_UNTAGGED ? 'page' : undefined}
                  onClick={() => handleSelectLeftKey(TAG_SELECTION_UNTAGGED)}
                  className={cn(
                    'relative flex h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-lg pr-2.5 pl-3 text-left tx-fast',
                    effectiveSelection === TAG_SELECTION_UNTAGGED
                      ? 'bg-accent font-medium text-foreground'
                      : 'text-foreground/90 hover:bg-accent/55',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'pointer-events-none absolute top-2 bottom-2 left-0 w-[2.5px] rounded-full',
                      effectiveSelection === TAG_SELECTION_UNTAGGED
                        ? 'bg-primary'
                        : 'bg-transparent',
                    )}
                  />
                  <span className="flex min-w-0 items-center gap-2 text-[13px]">
                    <Inbox
                      className="size-3.5 shrink-0 text-muted-foreground"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <span className="truncate">未打标</span>
                  </span>
                  <span
                    className={cn(
                      'shrink-0 font-mono text-[11px] tabular-nums',
                      untaggedSessionCount > 0 ? 'text-amber' : 'text-muted-foreground',
                    )}
                  >
                    {untaggedSessionCount}
                  </span>
                </button>

                <div className="mx-2 my-1.5 h-px bg-border/55" />
              </>
            ) : null}

            <div className="flex items-center justify-between gap-2 px-2 py-1 text-[11px] font-medium text-muted-foreground">
              <span>
                全部标签（{isMultiDeviceAll ? filteredCrossDeviceTags.length : filteredLeftTags.length}）
              </span>
              {!isMultiDeviceAll && leftBulkMode && filteredLeftTags.length > 0 ? (
                <button
                  type="button"
                  onClick={handleToggleAllLeftVisible}
                  className="cursor-pointer rounded-sm px-1.5 py-0.5 text-[11px] font-normal text-emphasis tx-fast hover:bg-emphasis/10"
                >
                  {allLeftVisibleSelected ? '取消全选' : '全选'}
                </button>
              ) : null}
            </div>

            {isMultiDeviceAll ? (
              <div
                data-slot="tags-write-target-device"
                className="mx-1 mb-1.5 rounded-lg border border-border/60 bg-muted/35 p-2"
              >
                <ProjectTargetDeviceSelector
                  devices={connectedDevices}
                  value={effectiveWriteNodeId ?? ''}
                  onChange={setWriteTargetNodeId}
                  label={t('multiDevice.targetDeviceLabel')}
                  dataSlot="tags-write-target-device-selector"
                />
              </div>
            ) : null}

            {isMultiDeviceAll ? (
              filteredCrossDeviceTags.length === 0 ? (
                <div className="px-2.5 py-6 text-center text-[12px] text-muted-foreground">
                  {crossDeviceTags.length === 0 ? '还没有全局标签' : '没有匹配的标签'}
                </div>
              ) : (
                filteredCrossDeviceTags.map((entry) => {
                  const isSelected = effectiveSelection === entry.key;
                  const targetTagId =
                    (effectiveWriteNodeId ? entry.tagIdByNode[effectiveWriteNodeId] : undefined) ||
                    entry.tagIds[0];
                  const editableTag = targetTagId ? tagById.get(targetTagId) : undefined;
                  return (
                    <div
                      key={entry.key}
                      data-slot="tags-left-row"
                      data-tag-key={entry.key}
                      className={cn(
                        'group relative flex min-h-[44px] items-center justify-between gap-1.5 rounded-lg py-1.5 pr-1.5 pl-3 tx-fast',
                        isSelected ? 'bg-accent' : 'hover:bg-accent/55',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'pointer-events-none absolute top-2 bottom-2 left-0 w-[2.5px] rounded-full',
                          isSelected ? 'bg-primary' : 'bg-transparent',
                        )}
                      />
                      <button
                        type="button"
                        aria-current={isSelected ? 'page' : undefined}
                        onClick={() => handleSelectLeftKey(entry.key)}
                        className="flex min-w-0 flex-1 cursor-pointer flex-col items-start gap-0.5 text-left"
                      >
                        <TagPill
                          name={entry.displayName}
                          icon={entry.icon}
                          colorToken={entry.colorToken}
                          size="sm"
                          className="pointer-events-none"
                        />
                        <span
                          data-slot="tags-cross-device-count"
                          className="truncate pl-0.5 text-[11px] text-muted-foreground tabular-nums"
                        >
                          {t('multiDevice.tagCrossDeviceCount', {
                            devices: Math.max(1, entry.deviceIds.length),
                            count: entry.totalCount,
                          })}
                        </span>
                      </button>

                      {editableTag ? (
                        <div className="hidden shrink-0 items-center gap-0.5 group-hover:inline-flex group-focus-within:inline-flex">
                          <button
                            type="button"
                            title="编辑标签"
                            aria-label={`编辑标签「${entry.displayName}」`}
                            data-slot="tags-left-edit-btn"
                            onClick={(event) => {
                              event.stopPropagation();
                              setEditorState({ open: true, mode: 'edit', tag: editableTag });
                            }}
                            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-background hover:text-foreground"
                          >
                            <Pencil className="size-3" strokeWidth={1.8} aria-hidden="true" />
                          </button>
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )
            ) : filteredLeftTags.length === 0 ? (
              <div className="px-2.5 py-6 text-center text-[12px] text-muted-foreground">
                {tagDefinitions.length === 0 ? '还没有全局标签' : '没有匹配的标签'}
              </div>
            ) : (
              filteredLeftTags.map((tag) => {
                const counts = leftCountsById.get(tag.tagId) ?? {
                  sessionCount: 0,
                  repoCount: 0,
                  totalCount: 0,
                };
                const isSelected = !leftBulkMode && effectiveSelection === tag.tagId;
                const isChecked = selectedLeftTagIds.has(tag.tagId);

                return (
                  <div
                    key={tag.tagId}
                    data-slot="tags-left-row"
                    data-tag-id={tag.tagId}
                    className={cn(
                      'group relative flex min-h-[44px] items-center justify-between gap-1.5 rounded-lg py-1.5 pr-1.5 pl-3 tx-fast',
                      isSelected ? 'bg-accent' : 'hover:bg-accent/55',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'pointer-events-none absolute top-2 bottom-2 left-0 w-[2.5px] rounded-full',
                        isSelected ? 'bg-primary' : 'bg-transparent',
                      )}
                    />

                    {leftBulkMode ? (
                      <CompactCheckbox
                        checked={isChecked}
                        ariaLabel={`选择标签「${tag.name}」`}
                        onToggle={() => toggleLeftTagSelection(tag.tagId)}
                        dataSlot="tags-left-row-checkbox"
                      />
                    ) : null}

                    <button
                      type="button"
                      aria-current={isSelected ? 'page' : undefined}
                      onClick={() => {
                        if (leftBulkMode) {
                          toggleLeftTagSelection(tag.tagId);
                        } else {
                          handleSelectLeftKey(tag.tagId);
                        }
                      }}
                      className="flex min-w-0 flex-1 cursor-pointer flex-col items-start gap-0.5 text-left"
                    >
                      <TagPill
                        name={tag.name}
                        icon={tag.icon}
                        colorToken={tag.colorToken}
                        size="sm"
                        className="pointer-events-none"
                      />
                      <span className="truncate pl-0.5 text-[11px] text-muted-foreground tabular-nums">
                        {counts.sessionCount} 对话 · {counts.repoCount} 项目
                      </span>
                    </button>

                    <div className="flex shrink-0 items-center">
                      <span
                        className={cn(
                          'px-1 font-mono text-[11px] text-muted-foreground tabular-nums',
                          !leftBulkMode &&
                            'group-hover:hidden group-focus-within:hidden',
                        )}
                      >
                        {counts.totalCount}
                      </span>

                      {!leftBulkMode ? (
                        <div className="hidden items-center gap-0.5 group-hover:inline-flex group-focus-within:inline-flex">
                          <button
                            type="button"
                            title="编辑标签"
                            aria-label={`编辑标签「${tag.name}」`}
                            data-slot="tags-left-edit-btn"
                            onClick={(event) => {
                              event.stopPropagation();
                              setEditorState({ open: true, mode: 'edit', tag });
                            }}
                            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-background hover:text-foreground"
                          >
                            <Pencil className="size-3" strokeWidth={1.8} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            title="合并标签"
                            aria-label={`合并标签「${tag.name}」`}
                            disabled={tagDefinitions.length < 2}
                            data-slot="tags-left-merge-btn"
                            onClick={(event) => {
                              event.stopPropagation();
                              setMergeSourceTags([tag]);
                            }}
                            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-background hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                          >
                            <GitMerge className="size-3" strokeWidth={1.8} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            title="删除标签"
                            aria-label={`删除标签「${tag.name}」`}
                            data-slot="tags-left-delete-btn"
                            onClick={(event) => {
                              event.stopPropagation();
                              setDeleteTargetTags([tag]);
                            }}
                            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-destructive/10 hover:text-destructive"
                          >
                            <Trash2 className="size-3" strokeWidth={1.8} aria-hidden="true" />
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* 左列底部：普通态「+ 新建全局标签」 / 批量态「已选 N 项 · 合并 · 删除 (N)」 */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border/55 px-2.5 py-2">
            {leftBulkMode ? (
              <>
                <span className="truncate text-[12px] text-muted-foreground tabular-nums">
                  已选 {selectedLeftTags.length} 项
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-slot="tags-left-bulk-merge-btn"
                    disabled={selectedLeftTags.length === 0 || tagDefinitions.length < 2}
                    onClick={() => setMergeSourceTags(selectedLeftTags)}
                    className="h-7 px-2 text-[11.5px]"
                  >
                    合并
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-slot="tags-left-bulk-delete-btn"
                    disabled={selectedLeftTags.length === 0}
                    onClick={() => setDeleteTargetTags(selectedLeftTags)}
                    className="h-7 border-destructive/35 px-2 text-[11.5px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                  >
                    删除 ({selectedLeftTags.length})
                  </Button>
                </div>
              </>
            ) : (
              <button
                type="button"
                data-slot="tags-left-create-btn"
                onClick={() => setEditorState({ open: true, mode: 'create', tag: null })}
                className="flex h-[30px] w-full cursor-pointer items-center gap-1.5 rounded-md px-2 text-[12px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
              >
                <Plus className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className="truncate">新建全局标签</span>
              </button>
            )}
          </div>
        </section>

        {/* 右栏：按选中标签实时呈现对话与项目 */}
        <section
          data-slot="tags-right-pane"
          aria-label="标签内容区"
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        >
          {/* 右侧头部子栏 */}
          {activeTag ? (
            <div
              data-slot="tags-right-subbar"
              className="flex min-h-[54px] shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/55 px-6 py-2.5"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <TagPill
                  name={activeTag.name}
                  icon={activeTag.icon}
                  colorToken={activeTag.colorToken}
                  size="lg"
                />
                <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">
                  {activeTagCounts?.sessionCount ?? baseSessions.length} 条对话 ·{' '}
                  {activeTagCounts?.repoCount ?? baseRepos.length} 个项目
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <SegmentedControl
                  role="tablist"
                  tone="default"
                  size="sm"
                  ariaLabel="标签内容分栏切换"
                  dataSlot="tags-right-tabs"
                  value={effectiveTab}
                  onChange={(nextTab) => onChangeTagTab(nextTab)}
                  className="h-[30px]"
                  itemClassName="h-[26px] min-h-0 py-0 text-[12px]"
                  options={[
                    {
                      value: 'sessions',
                      label: `对话 (${baseSessions.length})`,
                      dataSlot: 'tags-tab-sessions',
                    },
                    {
                      value: 'projects',
                      label: `项目 (${baseRepos.length})`,
                      dataSlot: 'tags-tab-projects',
                    },
                  ]}
                />

                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    title="编辑标签"
                    aria-label="编辑当前标签"
                    data-slot="tags-right-edit-btn"
                    onClick={() => setEditorState({ open: true, mode: 'edit', tag: activeTag })}
                    className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                  >
                    <Pencil className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    title="合并到其他标签"
                    aria-label="合并当前标签"
                    disabled={tagDefinitions.length < 2}
                    data-slot="tags-right-merge-btn"
                    onClick={() => setMergeSourceTags([activeTag])}
                    className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                  >
                    <GitMerge className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    title="删除标签"
                    aria-label="删除当前标签"
                    data-slot="tags-right-delete-btn"
                    onClick={() => setDeleteTargetTags([activeTag])}
                    className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>

                <Button
                  type="button"
                  size="sm"
                  data-slot="tags-right-new-chat-btn"
                  onClick={() => onNewChatWithTag(activeTag.tagId)}
                  className="h-[29px] shrink-0 text-[12.5px]"
                >
                  <MessageSquarePlus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>新建对话</span>
                </Button>
              </div>
            </div>
          ) : (
            <div
              data-slot="tags-right-subbar"
              className="flex min-h-[54px] shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/55 px-6 py-2.5"
            >
              <div className="min-w-0">
                <h2 className="truncate text-[15px] font-medium text-foreground">
                  {effectiveSelection === TAG_SELECTION_UNTAGGED ? '未打标对话' : '全部对话'}
                </h2>
                <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
                  {effectiveSelection === TAG_SELECTION_UNTAGGED
                    ? `${baseSessions.length} 条待归类，勾选可一键打标、归档或清理`
                    : `共 ${baseSessions.length} 条对话，勾选可批量改标、归档或删除`}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                data-slot="tags-right-new-chat-btn"
                onClick={() => onNewChatWithTag(undefined)}
                className="h-[29px] shrink-0 text-[12.5px]"
              >
                <MessageSquarePlus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>新建对话</span>
              </Button>
            </div>
          )}

          {/* 右侧主滚动内容区 */}
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4 pb-12">
            <div className="mx-auto flex w-full max-w-[880px] flex-col gap-3.5">
              {effectiveTab === 'sessions' ? (
                <>
                  {/* 「对话」工具条：全选 + 搜索 + 状态分段过滤（仅 全部 / 进行中 / 待处理） */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
                      <CompactCheckbox
                        checked={allVisibleSessionsSelected}
                        indeterminate={someVisibleSessionsSelected}
                        ariaLabel="全选当前对话"
                        onToggle={handleToggleAllVisibleSessions}
                        dataSlot="tags-sessions-select-all"
                      />

                      <div className="relative flex w-full max-w-[260px] items-center">
                        <Search
                          className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                        <input
                          type="text"
                          value={sessionQuery}
                          onChange={(event) => setSessionQuery(event.target.value)}
                          placeholder="搜索对话标题、项目或标签…"
                          aria-label="搜索对话"
                          data-slot="tags-sessions-search"
                          className="h-8 w-full select-text rounded-lg border border-input bg-background pr-7 pl-8 text-[12.5px] text-foreground placeholder:text-muted-foreground/75 tx-fast focus:border-primary focus-visible:outline-none"
                        />
                        {sessionQuery ? (
                          <button
                            type="button"
                            aria-label="清空对话搜索"
                            onClick={() => setSessionQuery('')}
                            className="absolute right-1.5 inline-flex size-5 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                          >
                            <X className="size-3" strokeWidth={2} aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>

                      <SegmentedControl
                        role="radiogroup"
                        tone="default"
                        size="sm"
                        ariaLabel="对话状态筛选"
                        dataSlot="tags-sessions-status-filter"
                        value={sessionStatusFilter}
                        onChange={(nextStatus) => setSessionStatusFilter(nextStatus)}
                        className="h-[30px]"
                        itemClassName="h-[26px] min-h-0 py-0 text-[12px]"
                        options={STATUS_FILTER_OPTIONS.map((opt) => ({
                          value: opt.value,
                          label:
                            opt.value === 'all'
                              ? `${opt.label} (${baseSessions.length})`
                              : opt.label,
                          dataSlot: `tags-status-${opt.value}`,
                        }))}
                      />
                    </div>
                  </div>

                  {/* 对话多选吸顶批量操作条 */}
                  {selectedSessionsList.length > 0 ? (
                    <div
                      data-slot="tags-sessions-bulk-bar"
                      className="sticky top-0 z-[var(--z-local-float)] flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-emphasis/35 bg-card/95 px-3.5 py-2 shadow-xs backdrop-blur-sm"
                    >
                      <div className="flex items-center gap-2 text-[12.5px] font-medium text-foreground">
                        <span className="tabular-nums">
                          已选 {selectedSessionsList.length} 条对话
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setSelectedSessionIds(new Set())}
                          className="h-7 px-2 text-[12px]"
                        >
                          取消选择
                        </Button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          data-slot="tags-sessions-bulk-retag-btn"
                          disabled={tagDefinitions.length === 0}
                          onClick={() =>
                            setRetagState({
                              open: true,
                              kind: 'sessions',
                              targetIds: selectedSessionsList.map((item) => item.sessionId),
                            })
                          }
                          className="h-7 bg-background px-2.5 text-[12px]"
                        >
                          <Tags className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                          <span>{activeTag ? '改标 / 分流' : '批量打标'}</span>
                        </Button>

                        {activeTag ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            data-slot="tags-sessions-bulk-remove-tag-btn"
                            onClick={() => void handleRemoveSessionsFromCurrentTag()}
                            className="h-7 bg-background px-2.5 text-[12px]"
                          >
                            <X className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
                            <span>移出「{activeTag.name}」</span>
                          </Button>
                        ) : null}

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          data-slot="tags-sessions-bulk-archive-btn"
                          onClick={() => void handleArchiveSelectedSessions()}
                          className="h-7 bg-background px-2.5 text-[12px]"
                        >
                          <Archive className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                          <span>归档</span>
                        </Button>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          data-slot="tags-sessions-bulk-delete-btn"
                          onClick={() => setDeleteSessionsModalOpen(true)}
                          className="h-7 border-destructive/40 bg-background px-2.5 text-[12px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                          <span>删除 ({selectedSessionsList.length})</span>
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {/* 对话列表容器 */}
                  <section
                    aria-label="对话列表"
                    data-slot="tags-sessions-list"
                    className="space-y-0.5 rounded-xl border border-border bg-card p-1.5 shadow-2xs"
                  >
                    {visibleSessions.length === 0 ? (
                      <div className="flex flex-col items-center justify-center gap-2.5 px-6 py-12 text-center">
                        <h3 className="text-[14.5px] font-medium text-foreground">
                          {baseSessions.length === 0
                            ? activeTag
                              ? `「${activeTag.name}」下还没有对话`
                              : effectiveSelection === TAG_SELECTION_UNTAGGED
                                ? '所有对话都已打标'
                                : '暂无活跃对话'
                            : '没有匹配的对话'}
                        </h3>
                        <p className="max-w-[380px] text-[12.5px] leading-relaxed text-muted-foreground">
                          {baseSessions.length === 0 && activeTag
                            ? '点击「新建对话」即可预带此标签开始协作，也可从「未打标」批量归类进来。'
                            : '试试清除搜索词或切换状态筛选条件。'}
                        </p>
                        {baseSessions.length === 0 && activeTag ? (
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => onNewChatWithTag(activeTag.tagId)}
                          >
                            <MessageSquarePlus
                              className="size-3.5"
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                            <span>以此标签新建对话</span>
                          </Button>
                        ) : null}
                      </div>
                    ) : (
                      visibleSessions.map((session) => {
                        const checked = selectedSessionIds.has(session.sessionId);
                        const visualStatus = resolveTagSessionVisualStatus(
                          session,
                          pendingApprovalBySession,
                          pendingDecisionBySession,
                          sessionReadSeq,
                        );
                        const statusText = statusBadgeLabel(visualStatus);
                        const titleText =
                          localSessionAliases[session.sessionId]?.trim() ||
                          session.title ||
                          '未命名对话';
                        const agentText = session.modelId || session.providerId || '对话';
                        const repoSummary = formatSessionRepoSummary(session, reposById);
                        const updatedMs =
                          Number.parseInt(
                            String(session.updatedUnixMs || session.createdUnixMs || '0'),
                            10,
                          ) || 0;
                        const relativeTime =
                          locale === 'zh-CN'
                            ? formatRelativeTime(updatedMs)
                            : formatRelativeTimeIntl(updatedMs, { locale }) || '刚刚';

                        // 展示其余标签胶囊（不展示任何 AI 自动标注来源角标）
                        const otherTags = (session.tags ?? []).filter(
                          (binding) => !activeTag || binding.tagId !== activeTag.tagId,
                        );

                        const sessionNodeId = sessionNodeById[session.sessionId];
                        const sessionDevice = sessionNodeId ? devicesById[sessionNodeId] : undefined;

                        return (
                          <div
                            key={
                              sessionNodeId
                                ? `${sessionNodeId}::${session.sessionId}`
                                : session.sessionId
                            }
                            data-slot="tags-session-row"
                            data-session-id={session.sessionId}
                            data-node-id={sessionNodeId || undefined}
                            className={cn(
                              'relative flex items-center justify-between gap-3 rounded-lg py-2.5 pr-3 pl-3.5 tx-fast',
                              checked ? 'bg-emphasis/8' : 'hover:bg-accent/50',
                            )}
                          >
                            <StatusSpine
                              tone={spineToneForVisualStatus(visualStatus)}
                              pulse={visualStatus === 'running'}
                              className="top-2.5 bottom-2.5"
                            />

                            <div className="flex min-w-0 flex-1 items-center gap-3">
                              <CompactCheckbox
                                checked={checked}
                                ariaLabel={`选择对话「${titleText}」`}
                                onToggle={() => toggleSessionSelection(session.sessionId)}
                                dataSlot="tags-session-row-checkbox"
                              />

                              <div
                                role="button"
                                tabIndex={0}
                                onClick={() => onOpenSession(session.sessionId, sessionNodeId)}
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault();
                                    onOpenSession(session.sessionId, sessionNodeId);
                                  }
                                }}
                                className="min-w-0 flex-1 cursor-pointer space-y-1 text-left"
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="truncate text-[13.5px] font-medium text-foreground">
                                    {titleText}
                                  </span>
                                  {isMultiDeviceAll && sessionDevice ? (
                                    <ProjectDeviceBadge
                                      device={sessionDevice}
                                      compact
                                      dataSlot="tags-item-device-badge"
                                    />
                                  ) : null}
                                  {statusText ? (
                                    <span
                                      className={cn(
                                        'shrink-0 text-[11px] font-medium',
                                        visualStatus === 'running' && 'text-emphasis',
                                        visualStatus === 'attention' && 'text-amber',
                                        visualStatus === 'unread' && 'text-done',
                                      )}
                                    >
                                      {statusText}
                                    </span>
                                  ) : null}
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted-foreground">
                                  <span className="truncate">{agentText}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="truncate">{repoSummary}</span>
                                  {otherTags.map((binding) => {
                                    const live = tagById.get(binding.tagId);
                                    const tagName = live?.name || binding.name;
                                    const tagIcon = live?.icon || binding.icon;
                                    const tagColor = live?.colorToken || binding.colorToken;
                                    return (
                                      <TagPill
                                        key={binding.tagId}
                                        name={tagName}
                                        icon={tagIcon}
                                        colorToken={tagColor}
                                        size="sm"
                                        title={`切换至「${tagName}」`}
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          handleSelectLeftKey(binding.tagId);
                                        }}
                                      />
                                    );
                                  })}
                                </div>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-2">
                              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                                {relativeTime}
                              </span>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => onOpenSession(session.sessionId, sessionNodeId)}
                                className="h-7 shrink-0 bg-background px-2.5 text-[12px]"
                              >
                                打开
                              </Button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </section>
                </>
              ) : (
                <>
                  {/* 「项目」工具条：全选 + 搜索 + 添加项目到此标签 */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <CompactCheckbox
                        checked={allVisibleReposSelected}
                        indeterminate={someVisibleReposSelected}
                        ariaLabel="全选当前项目"
                        onToggle={handleToggleAllVisibleRepos}
                        dataSlot="tags-repos-select-all"
                      />

                      <div className="relative flex w-full max-w-[260px] items-center">
                        <Search
                          className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                        <input
                          type="text"
                          value={repoQuery}
                          onChange={(event) => setRepoQuery(event.target.value)}
                          placeholder="搜索此标签下的项目…"
                          aria-label="搜索此标签下的项目"
                          data-slot="tags-repos-search"
                          className="h-8 w-full select-text rounded-lg border border-input bg-background pr-7 pl-8 text-[12.5px] text-foreground placeholder:text-muted-foreground/75 tx-fast focus:border-primary focus-visible:outline-none"
                        />
                        {repoQuery ? (
                          <button
                            type="button"
                            aria-label="清空项目搜索"
                            onClick={() => setRepoQuery('')}
                            className="absolute right-1.5 inline-flex size-5 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                          >
                            <X className="size-3" strokeWidth={2} aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-slot="tags-repos-attach-btn"
                      onClick={() => setAttachReposOpen(true)}
                      className="h-8 shrink-0 bg-background text-[12px]"
                    >
                      <Plus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                      <span>添加项目到此标签</span>
                    </Button>
                  </div>

                  {/* 项目多选吸顶批量操作条 */}
                  {selectedReposList.length > 0 && activeTag ? (
                    <div
                      data-slot="tags-repos-bulk-bar"
                      className="sticky top-0 z-[var(--z-local-float)] flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-emphasis/35 bg-card/95 px-3.5 py-2 shadow-xs backdrop-blur-sm"
                    >
                      <div className="flex items-center gap-2 text-[12.5px] font-medium text-foreground">
                        <span className="tabular-nums">
                          已选 {selectedReposList.length} 个项目
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setSelectedRepoIds(new Set())}
                          className="h-7 px-2 text-[12px]"
                        >
                          取消选择
                        </Button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          data-slot="tags-repos-bulk-retag-btn"
                          onClick={() =>
                            setRetagState({
                              open: true,
                              kind: 'repos',
                              targetIds: selectedReposList.map((repo) => repo.repoId),
                            })
                          }
                          className="h-7 bg-background px-2.5 text-[12px]"
                        >
                          <Tags className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                          <span>改标</span>
                        </Button>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          data-slot="tags-repos-bulk-remove-btn"
                          onClick={() =>
                            void handleRemoveReposFromCurrentTag(
                              selectedReposList.map((repo) => repo.repoId),
                            )
                          }
                          className="h-7 border-destructive/40 bg-background px-2.5 text-[12px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                        >
                          <X className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
                          <span>从此标签移出</span>
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {/* 项目列表容器 */}
                  <section
                    aria-label="关联项目列表"
                    data-slot="tags-repos-list"
                    className="space-y-0.5 rounded-xl border border-border bg-card p-1.5 shadow-2xs"
                  >
                    {visibleRepos.length === 0 ? (
                      <div className="flex flex-col items-center justify-center gap-2.5 px-6 py-12 text-center">
                        <h3 className="text-[14.5px] font-medium text-foreground">
                          {baseRepos.length === 0 && activeTag
                            ? `「${activeTag.name}」下还没有项目`
                            : '没有匹配的项目'}
                        </h3>
                        <p className="max-w-[380px] text-[12.5px] leading-relaxed text-muted-foreground">
                          {baseRepos.length === 0
                            ? '将相关本机仓库归入此标签后，在全部项目与虚拟工作区中一目了然。'
                            : '试试清除搜索条件查看此标签下的全部项目。'}
                        </p>
                        {baseRepos.length === 0 ? (
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => setAttachReposOpen(true)}
                          >
                            <Plus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                            <span>添加项目到此标签</span>
                          </Button>
                        ) : null}
                      </div>
                    ) : (
                      visibleRepos.map((repo) => {
                        const checked = selectedRepoIds.has(repo.repoId);
                        const repoNodeId = repoNodeById[repo.repoId];
                        const repoDevice = repoNodeId ? devicesById[repoNodeId] : undefined;
                        const nodeDefs =
                          (repoNodeId ? tagDefsByNode[repoNodeId] : undefined) ?? tagDefinitions;
                        const repoTags = resolveRepoTags(repo, nodeDefs);
                        const otherTags = repoTags.filter(
                          (ref) =>
                            !activeTag ||
                            (isMultiDeviceAll && activeCrossTag
                              ? ref.name.trim().toLowerCase() !== activeCrossTag.normName
                              : ref.tagId !== activeTag.tagId),
                        );

                        return (
                          <div
                            key={repoNodeId ? `${repoNodeId}::${repo.repoId}` : repo.repoId}
                            data-slot="tags-repo-row"
                            data-repo-id={repo.repoId}
                            data-node-id={repoNodeId || undefined}
                            className={cn(
                              'flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 tx-fast',
                              checked ? 'bg-emphasis/8' : 'hover:bg-accent/50',
                            )}
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-3">
                              <CompactCheckbox
                                checked={checked}
                                ariaLabel={`选择项目「${repo.displayName}」`}
                                onToggle={() => toggleRepoSelection(repo.repoId)}
                                dataSlot="tags-repo-row-checkbox"
                              />
                              <RepoAvatar repo={repo} size="sm" />
                              <div
                                role="button"
                                tabIndex={0}
                                onClick={() => onOpenRepoDetail(repo.repoId, repoNodeId)}
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault();
                                    onOpenRepoDetail(repo.repoId, repoNodeId);
                                  }
                                }}
                                className="min-w-0 flex-1 cursor-pointer space-y-0.5 text-left"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate text-[13.5px] font-medium text-foreground">
                                    {repo.displayName}
                                  </span>
                                  {isMultiDeviceAll && repoDevice ? (
                                    <ProjectDeviceBadge
                                      device={repoDevice}
                                      compact
                                      dataSlot="tags-item-device-badge"
                                    />
                                  ) : null}
                                  {repo.gitMeta?.currentBranch ? (
                                    <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                                      {repo.gitMeta.currentBranch}
                                    </span>
                                  ) : null}
                                  {otherTags.map((ref) => (
                                    <TagPill
                                      key={ref.tagId || ref.name}
                                      name={ref.name}
                                      icon={ref.icon}
                                      colorToken={ref.colorToken}
                                      size="sm"
                                      title={ref.tagId ? `切换至「${ref.name}」` : ref.name}
                                      onClick={
                                        ref.tagId
                                          ? (event) => {
                                              event.stopPropagation();
                                              onSelectTagKey(ref.tagId);
                                            }
                                          : undefined
                                      }
                                    />
                                  ))}
                                </div>
                                <div
                                  className="truncate select-text font-mono text-[11.5px] text-muted-foreground"
                                  title={repo.originRootPath}
                                >
                                  {repo.originRootPath}
                                </div>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => onOpenRepoDetail(repo.repoId, repoNodeId)}
                                className="h-7 shrink-0 bg-background px-2.5 text-[12px]"
                              >
                                详情
                              </Button>
                              {activeTag ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  aria-label={`将「${repo.displayName}」移出「${activeTag.name}」`}
                                  onClick={() => void handleRemoveReposFromCurrentTag([repo.repoId])}
                                  className="h-7 shrink-0 px-2 text-[12px] text-muted-foreground hover:text-destructive"
                                >
                                  移出
                                </Button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </section>
                </>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* 3. 全套单层管理弹窗（均挂载于 Dialog Portal，嵌套深度 <= 1） */}
      <TagEditorModal
        open={editorState.open}
        onOpenChange={(open) => setEditorState((prev) => ({ ...prev, open }))}
        mode={editorState.mode}
        initialTag={editorState.tag}
        existingTags={tagDefinitions}
        affectedSessionCount={editorImpact.sessionCount}
        affectedRepoCount={editorImpact.repoCount}
        onSubmit={handleSubmitTagEditor}
      />

      <MergeTagsModal
        open={Boolean(mergeSourceTags && mergeSourceTags.length > 0)}
        onOpenChange={(open) => {
          if (!open) setMergeSourceTags(null);
        }}
        sourceTags={mergeSourceTags ?? []}
        allTags={tagDefinitions}
        sessions={sessions}
        repos={registeredRepos}
        onConfirm={handleConfirmMergeTags}
      />

      <DeleteTagsConfirmModal
        open={Boolean(deleteTargetTags && deleteTargetTags.length > 0)}
        onOpenChange={(open) => {
          if (!open) setDeleteTargetTags(null);
        }}
        tags={deleteTargetTags ?? []}
        affectedSessionCount={deleteTagsImpact.affectedSessionCount}
        affectedRepoCount={deleteTagsImpact.affectedRepoCount}
        onConfirm={handleConfirmDeleteTags}
      />

      <BatchRetagModal
        open={retagState.open}
        onOpenChange={(open) => setRetagState((prev) => ({ ...prev, open }))}
        targetKind={retagState.kind}
        targetCount={retagState.targetIds.length}
        currentTag={activeTag}
        allTags={tagDefinitions}
        onConfirm={handleConfirmBatchRetag}
      />

      <AttachReposToTagModal
        open={attachReposOpen}
        onOpenChange={setAttachReposOpen}
        tag={activeTag}
        allRepos={registeredRepos}
        allTags={tagDefinitions}
        onConfirm={handleAttachReposToCurrentTag}
      />

      <BatchDeleteSessionsModal
        open={deleteSessionsModalOpen}
        onOpenChange={setDeleteSessionsModalOpen}
        sessions={selectedSessionsList}
        projectsById={projectsById}
        onConfirm={handleConfirmBatchDeleteSessions}
      />
    </section>
  );
};
TagsSplitView.displayName = 'TagsSplitView';
