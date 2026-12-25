/**
 * `[Renderer]` 单项目「详情」下钻视图（严格对齐设置中心无框通透工艺，`design/0076`、`design/0082`）。
 *
 * @remarks
 * - 复用 `@/components/ui/setting-row`（`SettingsGroupCard` / `SettingsRow` / `SettingsSectionDivider`）与 `840px` 居中宽轴；
 * - 物理绝对路径严格只读锁定（支持复制与桌面端在文件管理器中显示，禁止修改路径）；
 * - 标签采用全局共享原语 {@link UnifiedTagPicker} 点选或原地新建全局标签，简介支持点击直接生成，名称支持 AI 建议；
 * - 集成 `.git` 识别、GitHub 组织图标刷新、Worktree 列表、规则文件（`AGENTS.md`/`CLAUDE.md`/`README.md`）、
 *   项目自带技能、所属虚拟工作区切换、近期关联对话及底部独立危险移出区。
 */

import * as React from 'react';
import { useRouter } from '@tanstack/react-router';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  FolderOpen,
  GitBranch,
  Loader2,
  PanelLeftOpen,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import {
  ERROR_REASONS,
  type InspectRegisteredRepoResult,
  type ProjectSummary__Output,
  type RegisteredRepo__Output,
  type SessionSummary__Output,
  type WorkspacePreset__Output,
} from '@shared/types/index';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { WindowControls } from '@/components/layout/WindowControls';
import { Button } from '@/components/ui/button';
import {
  SettingsGroupCard,
  SettingsRow,
  SettingsSectionDivider,
} from '@/components/ui/setting-row';
import { TagPill } from '@/components/ui/tag-pill';
import { UnifiedTagPicker } from '@/components/ui/unified-tag-picker';
import {
  isConfigRpcUnimplemented,
  isProviderReady,
} from '@/lib/modelProviderUtils';
import { formatRelativeTime } from '@/lib/format';
import { formatRelativeTimeIntl } from '@/lib/formatIntl';
import {
  getRevealInFileManagerLabel,
  openLocalFileWithFeedback,
  revealLocalPathWithFeedback,
  useCanOpenLocalFiles,
} from '@/lib/localFileActions';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { resolveRepoTags, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import {
  lookupCanvasRepoGit,
  lookupCanvasRepoWorktrees,
  useWorkspaceCanvasStore,
} from '@/stores/workspace-canvas.store';
import {
  ProjectDeviceBadge,
  listConnectedProjectDevices,
} from './projectDeviceHelpers';
import { RepoAvatar } from './RepoAvatar';

// ==============================
// 导出属性契约与私有辅助
// ==============================

function useSafeRouter() {
  try {
    return useRouter({ warn: false });
  } catch {
    return undefined;
  }
}

/** {@link ProjectDetailView} 组件输入属性。 */
export interface ProjectDetailViewProps {
  readonly repo: RegisteredRepo__Output;
  /** 该项目真实归属的设备节点 ID（用于多设备定向 RPC 与本机 Finder 门控）。 */
  readonly projectNodeId?: string;
  /** 兼容保留的既有项目字符串标签池（升级为全局标签库后可选）。 */
  readonly existingTags?: readonly string[];
  readonly workspaces: readonly WorkspacePreset__Output[];
  readonly sessions: readonly SessionSummary__Output[];
  readonly projectsById: Readonly<Record<string, ProjectSummary__Output>>;
  readonly sidebarOpen: boolean;
  readonly isElectron: boolean;
  readonly hasMacTrafficLights: boolean;
  readonly isNarrowViewport: boolean;
  readonly onExpandSidebar: () => void;
  readonly onBackToLibrary: () => void;
  readonly onStartChatWithRepo: (repoId: string) => void;
  readonly onOpenSession: (sessionId: string) => void;
  readonly onCreateWorkspaceWithRepo: (repoId: string) => void;
  readonly onOpenCreateWorkdir: (repo: RegisteredRepo__Output) => void;
  readonly onRequestRemove: (repo: RegisteredRepo__Output) => void;
  /** 可选点击「管理全部标签 ↗」跳转至「标签管理」的回调。 */
  readonly onManageAllTags?: () => void;
  /** 可选点击关联对话内标签胶囊跳转至「标签管理」对应标签的回调。 */
  readonly onOpenTagDetail?: (tagId: string) => void;
}

function isRpcUnimplemented(error: unknown): boolean {
  if (isConfigRpcUnimplemented(error)) return true;
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /\bHTTP\s+404\b/i.test(message) || /not implemented/i.test(message);
}

function formatRepoAssistError(
  error: unknown,
  kind: 'name' | 'description',
  t: (key: string) => string,
): string {
  if (isRpcUnimplemented(error)) {
    return kind === 'description'
      ? t('detail.assistDescUnsupported')
      : t('detail.assistNameUnsupported');
  }
  const raw = error instanceof Error ? error.message : String(error ?? '');
  if (kind === 'description' && /readme/i.test(raw)) {
    return t('detail.assistDescNoReadme');
  }
  if (
    /disabled|not ready/i.test(raw) ||
    (/unavailable/i.test(raw) && !/description suggestion unavailable|name suggestion unavailable/i.test(raw))
  ) {
    return kind === 'description'
      ? t('detail.assistDescDisabled')
      : t('detail.assistNameDisabled');
  }
  return kind === 'description'
    ? t('detail.assistDescFailed')
    : t('detail.assistNameFailed');
}

function formatByteSize(raw: string | number | undefined): string {
  const bytes = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? '0'), 10);
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function tagsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isSafeHttpsUrl(raw?: string | null): boolean {
  return typeof raw === 'string' && /^https:\/\/[^\s]+$/i.test(raw.trim());
}

// ==============================
// 导出设置同源工艺单项目详情页
// ==============================

/**
 * `[Renderer]` 单项目设置式详情画板。
 */
export const ProjectDetailView: React.FC<ProjectDetailViewProps> = ({
  repo,
  projectNodeId,
  workspaces,
  sessions,
  projectsById,
  sidebarOpen,
  isElectron,
  hasMacTrafficLights,
  isNarrowViewport,
  onExpandSidebar,
  onBackToLibrary,
  onStartChatWithRepo,
  onOpenSession,
  onCreateWorkspaceWithRepo,
  onOpenCreateWorkdir,
  onRequestRemove,
  onManageAllTags,
  onOpenTagDetail,
}) => {
  const router = useSafeRouter();
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const resolvedProjectNodeId =
    (projectNodeId ?? '').trim() || activeNodeId || endpointAddress || 'default';
  const nodeKey = resolvedProjectNodeId;
  const connectedDevices = React.useMemo(() => listConnectedProjectDevices(devices), [devices]);
  const ownerDevice = devicesById[resolvedProjectNodeId] ?? null;

  const summary = useConnectionStore(
    (s) =>
      s.configSummaryByNode[resolvedProjectNodeId] ??
      (s.configSummaryNodeId === resolvedProjectNodeId ? s.configSummary : null),
  );
  const refreshConfigSummary = useConnectionStore((s) => s.refreshConfigSummary);

  const updateRegisteredRepo = useProjectStore((s) => s.updateRegisteredRepo);
  const loadRegisteredRepos = useProjectStore((s) => s.loadRegisteredRepos);
  const saveWorkspacePreset = useProjectStore((s) => s.saveWorkspacePreset);
  const tagDefinitions = useSessionStore((s) => s.tagDefinitions);
  const loadTagDefinitions = useSessionStore((s) => s.loadTagDefinitions);
  const upsertTagDefinition = useSessionStore((s) => s.upsertTagDefinition);
  const pushToast = useUiStore((s) => s.pushToast);
  const localSessionAliases = useUiStore((s) => s.localSessionAliases);

  const repoGitByPath = useWorkspaceCanvasStore((s) => s.repoGitByPath);
  const repoWorktreesByPath = useWorkspaceCanvasStore((s) => s.repoWorktreesByPath);
  const refreshRepoPaths = useWorkspaceCanvasStore((s) => s.refreshRepoPaths);
  const setLastProjectsView = useWorkspaceCanvasStore((s) => s.setLastProjectsView);

  // 显式传入项目真实所属设备节点，确保远端项目在多活池本机在线时绝不误露 Finder/系统打开按钮
  const canOpenLocalFiles = useCanOpenLocalFiles(resolvedProjectNodeId);

  const getScopedProjectClient = React.useCallback(() => {
    const base = getVerdorClient();
    const clean = resolvedProjectNodeId.trim();
    if (clean && clean !== 'default' && typeof base.forNode === 'function') {
      return base.forNode(clean).project;
    }
    return base.project;
  }, [resolvedProjectNodeId]);

  const { t, i18n, locale } = useAppTranslation(['projects', 'errors']);

  const baselineResolvedTags = React.useMemo(
    () => resolveRepoTags(repo, tagDefinitions),
    [repo, tagDefinitions],
  );
  const baselineTagIds = React.useMemo(
    () => Array.from(new Set(baselineResolvedTags.map((item) => item.tagId).filter(Boolean))),
    [baselineResolvedTags],
  );
  const baselineLegacyTagNames = React.useMemo(
    () =>
      Array.from(
        new Set(
          baselineResolvedTags
            .filter((item) => !item.tagId)
            .map((item) => item.name.trim())
            .filter(Boolean),
        ),
      ),
    [baselineResolvedTags],
  );

  // ---- 可编辑元数据草稿 ----
  const [nameDraft, setNameDraft] = React.useState(repo.displayName);
  const [descDraft, setDescDraft] = React.useState(repo.description ?? '');
  const [selectedTagIds, setSelectedTagIds] = React.useState<string[]>(() => baselineTagIds);
  const [legacyTagNames, setLegacyTagNames] = React.useState<string[]>(() => baselineLegacyTagNames);
  const [tagsTouched, setTagsTouched] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<unknown>(null);

  const presentedFormError = React.useMemo(
    () => (formError ? presentError(formError) : null),
    [formError, i18n.language],
  );
  const nameFieldError =
    presentedFormError?.fieldErrors?.display_name ??
    (presentedFormError?.reason === ERROR_REASONS.PROJECT_DISPLAY_NAME_REQUIRED
      ? presentedFormError.message
      : null);
  const descFieldError = presentedFormError?.fieldErrors?.description ?? null;
  const [suggestingName, setSuggestingName] = React.useState(false);
  const [generatingDesc, setGeneratingDesc] = React.useState(false);
  const [copiedPath, setCopiedPath] = React.useState(false);

  // ---- 实时探测状态（.git / GitHub 图标 / 规则文件 / 技能） ----
  const [inspection, setInspection] = React.useState<InspectRegisteredRepoResult | null>(null);
  const [inspectLoading, setInspectLoading] = React.useState(false);
  const [inspectUnsupported, setInspectUnsupported] = React.useState(false);
  const [togglingWsId, setTogglingWsId] = React.useState<string | null>(null);

  const inspectGenRef = React.useRef(0);
  const nameSuggestGenRef = React.useRef(0);
  const descSuggestGenRef = React.useRef(0);
  const saveGenRef = React.useRef(0);
  const wsToggleGenRef = React.useRef(0);

  // 切换项目或版本更新后同步表单草稿
  React.useEffect(() => {
    setNameDraft(repo.displayName);
    setDescDraft(repo.description ?? '');
    setTagsTouched(false);
    setFormError(null);
  }, [repo.repoId, repo.revision, repo.displayName, repo.description]);

  // 全局标签定义异步加载或项目标签版本变更时，若用户尚未手工改标则同步基线
  React.useEffect(() => {
    if (tagsTouched) return;
    setSelectedTagIds(baselineTagIds);
    setLegacyTagNames(baselineLegacyTagNames);
  }, [baselineLegacyTagNames, baselineTagIds, tagsTouched]);

  const runInspect = React.useCallback(
    async (refreshIcon = false) => {
      const client = getScopedProjectClient();
      const gen = ++inspectGenRef.current;
      if (typeof client?.inspectRegisteredRepo !== 'function') {
        setInspectUnsupported(true);
        return;
      }
      setInspectUnsupported(false);
      setInspectLoading(true);
      try {
        const res = await client.inspectRegisteredRepo({
          repoId: repo.repoId,
          refreshIcon,
        });
        if (inspectGenRef.current !== gen) return;
        setInspection(res);
        if (refreshIcon) {
          void loadRegisteredRepos('', resolvedProjectNodeId);
          pushToast(
            res.repo.gitMeta?.hostKind === 'github' && res.repo.iconDataUrl
              ? t('detail.inspectSyncedGithubToast')
              : t('detail.inspectSyncedLocalToast'),
          );
        }
      } catch (err) {
        if (inspectGenRef.current !== gen) return;
        if (isRpcUnimplemented(err)) {
          setInspectUnsupported(true);
        } else if (refreshIcon) {
          pushToast(presentError(err).message || t('detail.inspectFailedToast'), 'warning');
        }
      } finally {
        if (inspectGenRef.current === gen) {
          setInspectLoading(false);
        }
      }
    },
    [getScopedProjectClient, loadRegisteredRepos, pushToast, repo.repoId, resolvedProjectNodeId, t],
  );

  React.useEffect(() => {
    setInspection(null);
    setInspectLoading(false);
    setSuggestingName(false);
    setGeneratingDesc(false);
    setSaving(false);
    setTogglingWsId(null);
    setFormError(null);
    void refreshConfigSummary(resolvedProjectNodeId);
    void loadTagDefinitions(resolvedProjectNodeId);
    void runInspect(false);
    if (repo.originRootPath) {
      void refreshRepoPaths([repo.originRootPath], { nodeId: resolvedProjectNodeId });
    }
    return () => {
      inspectGenRef.current += 1;
      nameSuggestGenRef.current += 1;
      descSuggestGenRef.current += 1;
      saveGenRef.current += 1;
      wsToggleGenRef.current += 1;
    };
  }, [
    loadTagDefinitions,
    repo.repoId,
    repo.originRootPath,
    refreshConfigSummary,
    refreshRepoPaths,
    resolvedProjectNodeId,
    runInspect,
  ]);

  const effectiveRepo = inspection?.repo ?? repo;
  const gitStatus =
    lookupCanvasRepoGit(repoGitByPath, resolvedProjectNodeId, repo.originRootPath)?.status ?? null;
  const worktrees =
    lookupCanvasRepoWorktrees(repoWorktreesByPath, resolvedProjectNodeId, repo.originRootPath)
      ?.items ?? [];
  const gitMeta = effectiveRepo.gitMeta;
  const isGitRepo = Boolean(gitMeta?.isGitRepo || gitStatus?.isGitRepo);
  const hostKind = gitMeta?.hostKind || (isGitRepo ? 'local' : 'none');
  const branchLabel = gitMeta?.currentBranch || gitStatus?.branch || '';
  const changedCount = gitStatus?.changes?.length ?? 0;
  const pathMissing = inspection ? !inspection.pathExists : false;

  const bamboo = summary?.bambooCapabilities;
  const supportedCaps = summary?.supportedPlatformCapabilities ?? [];
  const provider = summary?.providers?.find((item) => item.providerId === bamboo?.providerId);
  const modelReady = Boolean(
    bamboo?.enabled &&
      bamboo.providerId &&
      bamboo.modelId &&
      provider &&
      isProviderReady(provider) &&
      provider.models?.some((item) => item.id === bamboo.modelId),
  );
  const canSuggestName = Boolean(
    modelReady &&
      bamboo?.features?.project_rename === true &&
      (supportedCaps.length === 0 || supportedCaps.includes('project_rename')) &&
      typeof getScopedProjectClient()?.suggestRepoName === 'function',
  );
  const canSuggestDesc = Boolean(
    modelReady &&
      bamboo?.features?.project_description === true &&
      (supportedCaps.length === 0 || supportedCaps.includes('project_description')) &&
      typeof getScopedProjectClient()?.suggestRepoDescription === 'function',
  );

  const isDirty =
    nameDraft.trim() !== repo.displayName ||
    descDraft.trim() !== (repo.description ?? '').trim() ||
    !tagsEqual(selectedTagIds, baselineTagIds) ||
    !tagsEqual(legacyTagNames, baselineLegacyTagNames);

  const handleManageAllTags = React.useCallback(() => {
    if (onManageAllTags) {
      onManageAllTags();
      return;
    }
    if (!router || !activeNodeId) return;
    setLastProjectsView(nodeKey, { view: 'tags' });
    void router.navigate({
      to: '/nodes/$nodeId/projects' as never,
      params: { nodeId: activeNodeId } as never,
      search: { view: 'tags' } as never,
    });
  }, [activeNodeId, nodeKey, onManageAllTags, router, setLastProjectsView]);

  const handleOpenTagDetail = React.useCallback(
    (tagId: string) => {
      if (!tagId) return;
      if (onOpenTagDetail) {
        onOpenTagDetail(tagId);
        return;
      }
      if (!router || !activeNodeId) return;
      setLastProjectsView(nodeKey, { view: 'tags' });
      void router.navigate({
        to: '/nodes/$nodeId/projects' as never,
        params: { nodeId: activeNodeId } as never,
        search: { view: 'tags', tag: tagId, tagTab: 'sessions' } as never,
      });
    },
    [activeNodeId, nodeKey, onOpenTagDetail, router, setLastProjectsView],
  );

  const linkedWorkspaces = React.useMemo(
    () => workspaces.filter((w) => w.repoIds.includes(repo.repoId)),
    [repo.repoId, workspaces],
  );

  const relatedSessions = React.useMemo(() => {
    const matched = sessions.filter((s) => {
      const mounts =
        (s.mountedRepos && s.mountedRepos.length > 0
          ? s.mountedRepos
          : s.projectId
            ? projectsById[s.projectId]?.mounts
            : undefined) ?? [];
      return mounts.some((m) => m.status !== 'detached' && m.repoId === repo.repoId);
    });
    return matched
      .slice()
      .sort(
        (a, b) =>
          (Number.parseInt(String(b.updatedUnixMs || '0'), 10) || 0) -
          (Number.parseInt(String(a.updatedUnixMs || '0'), 10) || 0),
      )
      .slice(0, 5);
  }, [projectsById, repo.repoId, sessions]);

  const handleSave = async () => {
    const trimmedName = nameDraft.trim();
    if (!trimmedName) {
      setFormError(t('detail.nameRequiredError'));
      return;
    }
    if (saving) return;
    const gen = ++saveGenRef.current;
    setSaving(true);
    setFormError(null);
    try {
      const defNameById = new Map<string, string>();
      for (const def of tagDefinitions) {
        if (def.tagId && def.name) defNameById.set(def.tagId, def.name);
      }
      for (const ref of repo.tagRefs ?? []) {
        if (ref.tagId && ref.name && !defNameById.has(ref.tagId)) {
          defNameById.set(ref.tagId, ref.name);
        }
      }
      const selectedTagNames = selectedTagIds
        .map((id) => defNameById.get(id)?.trim() ?? '')
        .filter(Boolean);
      const mergedTagNames = Array.from(new Set([...selectedTagNames, ...legacyTagNames]));

      const updated = await updateRegisteredRepo(
        {
          repoId: repo.repoId,
          expectedRevision: repo.revision,
          displayName: trimmedName,
          description: descDraft.trim(),
          // 新版服务优先消费 tagIds + updateTagIds；旧版服务忽略未知字段平滑回退至 tags + updateTags；
          // 当存在旧版未匹配到全局库的遗留纯字符串标签时，保留 tags 写路径避免误清空。
          ...(legacyTagNames.length === 0
            ? { tagIds: selectedTagIds, updateTagIds: true }
            : {}),
          tags: mergedTagNames,
          updateTags: true,
        },
        resolvedProjectNodeId,
      );
      if (saveGenRef.current !== gen) return;
      setTagsTouched(false);
      pushToast(t('detail.savedToast', { name: updated.displayName }));
    } catch (err) {
      if (saveGenRef.current !== gen) return;
      setFormError(err);
      void loadRegisteredRepos('', resolvedProjectNodeId);
    } finally {
      if (saveGenRef.current === gen) {
        setSaving(false);
      }
    }
  };

  const handleSuggestName = async () => {
    const project = getScopedProjectClient();
    if (!project?.suggestRepoName || suggestingName) return;
    const gen = ++nameSuggestGenRef.current;
    setSuggestingName(true);
    setFormError(null);
    try {
      const res = await project.suggestRepoName(repo.repoId);
      if (nameSuggestGenRef.current !== gen) return;
      const suggested = (res.suggestedName ?? '').trim();
      if (!suggested) {
        setFormError(t('detail.suggestNameEmptyError'));
        return;
      }
      setNameDraft(suggested);
      pushToast(t('detail.suggestNameFilledToast'));
    } catch (err) {
      if (nameSuggestGenRef.current === gen) {
        setFormError(formatRepoAssistError(err, 'name', t));
      }
    } finally {
      if (nameSuggestGenRef.current === gen) setSuggestingName(false);
    }
  };

  const handleGenerateDescription = async () => {
    const project = getScopedProjectClient();
    if (!project?.suggestRepoDescription || generatingDesc) return;
    const gen = ++descSuggestGenRef.current;
    setGeneratingDesc(true);
    setFormError(null);
    try {
      const res = await project.suggestRepoDescription(repo.repoId);
      if (descSuggestGenRef.current !== gen) return;
      const suggested = (res?.suggestedDescription ?? '').trim();
      if (!suggested) {
        setFormError(t('detail.assistDescNoReadme'));
        return;
      }
      setDescDraft(suggested);
      pushToast(t('detail.descGeneratedToast'));
    } catch (err) {
      if (descSuggestGenRef.current === gen) {
        setFormError(formatRepoAssistError(err, 'description', t));
      }
    } finally {
      if (descSuggestGenRef.current === gen) setGeneratingDesc(false);
    }
  };

  const handleCopyPath = (targetPath: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(targetPath).catch(() => {});
    }
    if (targetPath === repo.originRootPath) {
      setCopiedPath(true);
      window.setTimeout(() => setCopiedPath(false), 1400);
    }
    pushToast(t('detail.copiedPathToast'));
  };

  const handleRevealPath = async (targetPath: string) => {
    await revealLocalPathWithFeedback(targetPath, resolvedProjectNodeId);
  };

  const handleOpenRuleFile = async (targetPath: string) => {
    await openLocalFileWithFeedback(targetPath, resolvedProjectNodeId);
  };

  const handleToggleWorkspace = async (ws: WorkspacePreset__Output) => {
    if (togglingWsId) return;
    const gen = ++wsToggleGenRef.current;
    const has = ws.repoIds.includes(repo.repoId);
    const nextIds = has
      ? ws.repoIds.filter((id) => id !== repo.repoId)
      : [...ws.repoIds, repo.repoId];
    setTogglingWsId(ws.workspaceId);
    try {
      await saveWorkspacePreset(
        {
          workspaceId: ws.workspaceId,
          expectedRevision: ws.revision,
          name: ws.name,
          repoIds: nextIds,
          description: ws.description,
          pinned: ws.pinned,
        },
        resolvedProjectNodeId,
      );
      if (wsToggleGenRef.current !== gen) return;
      pushToast(
        has
          ? t('detail.removedFromWsToast', { name: ws.name })
          : t('detail.addedToWsToast', { name: ws.name }),
      );
    } catch (err) {
      if (wsToggleGenRef.current !== gen) return;
      const msg = presentError(err).message;
      pushToast(
        /repo_ids is required/i.test(msg)
          ? t('common.emptyWorkspaceUnsupported')
          : msg || t('detail.updateWsMembershipFailed'),
        'warning',
      );
    } finally {
      if (wsToggleGenRef.current === gen) {
        setTogglingWsId(null);
      }
    }
  };

  const remoteSlug =
    gitMeta?.remoteOwner && gitMeta?.remoteRepo
      ? `${gitMeta.remoteOwner}/${gitMeta.remoteRepo}`
      : '';
  const safeRemoteWebUrl = isSafeHttpsUrl(gitMeta?.remoteWebUrl)
    ? gitMeta!.remoteWebUrl.trim()
    : hostKind === 'github' && remoteSlug && isSafeHttpsUrl(`https://github.com/${remoteSlug}`)
      ? `https://github.com/${remoteSlug}`
      : '';

  return (
    <section
      data-slot="project-detail-view"
      aria-label={t('detail.viewAria', { name: repo.displayName })}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-sidebar text-foreground select-none"
    >
      {/* 1. 单层无硬底线面包屑顶栏（正式能力，无 Beta） */}
      <header
        data-slot="project-detail-topbar"
        style={isElectron ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties) : undefined}
        className={cn(
          'flex shrink-0 items-center justify-between gap-3 bg-sidebar pr-4.5 pl-4',
          isElectron ? 'verdor-drag-region h-[52px]' : 'h-12',
          hasMacTrafficLights && isNarrowViewport && 'pl-[92px]',
        )}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {isNarrowViewport ? (
            <button
              type="button"
              onClick={onExpandSidebar}
              aria-label={t('common.expandSidebar')}
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
            >
              <PanelLeftOpen className="size-4" strokeWidth={1.75} />
            </button>
          ) : null}

          <button
            type="button"
            data-slot="project-detail-back-btn"
            onClick={onBackToLibrary}
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[13px] text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" strokeWidth={1.75} />
            <span>{t('library.allProjects')}</span>
          </button>
          <span aria-hidden="true" className="text-muted-foreground/45">
            /
          </span>
          <h1 className="truncate text-[15px] font-medium text-foreground">{repo.displayName}</h1>
        </div>

        <div
          className="flex shrink-0 items-center gap-2"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onStartChatWithRepo(repo.repoId)}
            className="h-[29px] shrink-0 bg-background text-[12.5px]"
          >
            {t('detail.startChatBtn')}
          </Button>
          <Button
            type="button"
            size="sm"
            data-slot="project-detail-save-btn"
            disabled={!isDirty || saving || !nameDraft.trim()}
            onClick={() => void handleSave()}
            className="h-[29px] shrink-0 text-[12.5px]"
          >
            {saving ? <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} /> : null}
            <span>{saving ? t('common.saving') : t('detail.saveChanges')}</span>
          </Button>
          <WindowControls size="topbar" withDivider />
        </div>
      </header>

      {/* 2. 设置同源通透无卡片宽轴主画布 */}
      <div
        className={cn(
          'flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-background px-8 py-6 pb-16',
          sidebarOpen && 'rounded-tl-xl',
        )}
      >
        <div className="mx-auto flex w-full max-w-[840px] flex-col">
          {/* 顶部身份铭牌 */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 flex-1 items-center gap-3.5">
              <RepoAvatar repo={effectiveRepo} size="lg" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-[20px] font-semibold tracking-[-0.015em] text-foreground">
                    {repo.displayName}
                  </h2>
                  {ownerDevice && connectedDevices.length > 1 ? (
                    <ProjectDeviceBadge device={ownerDevice} dataSlot="project-detail-device-badge" />
                  ) : null}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
                  {hostKind === 'github' && remoteSlug && safeRemoteWebUrl ? (
                    <a
                      href={safeRemoteWebUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 font-mono text-[11.5px] text-foreground tx-fast hover:bg-accent"
                    >
                      <span>{remoteSlug}</span>
                      <ExternalLink className="size-3 text-muted-foreground" strokeWidth={1.75} />
                    </a>
                  ) : isGitRepo ? (
                    <span className="inline-flex items-center gap-1 rounded-sm bg-muted px-2 py-0.5 text-[11.5px] text-foreground">
                      <GitBranch className="size-3 text-emphasis" strokeWidth={1.75} />
                      <span>{remoteSlug || t('common.localGitRepo')}</span>
                    </span>
                  ) : (
                    <span className="rounded-sm bg-muted px-2 py-0.5 text-[11.5px]">
                      {t('detail.plainLocalFolderBadge')}
                    </span>
                  )}

                  {branchLabel ? (
                    <span className="rounded-sm bg-muted px-2 py-0.5 font-mono text-[11.5px]">
                      {branchLabel}
                    </span>
                  ) : null}

                  {isGitRepo ? (
                    <span className={changedCount > 0 ? 'text-amber' : 'text-muted-foreground'}>
                      {changedCount > 0
                        ? t('detail.uncommittedChanges', { count: changedCount })
                        : t('detail.workspaceClean')}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>

            {hostKind === 'github' && !inspectUnsupported ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-slot="project-detail-refresh-icon-btn"
                disabled={inspectLoading}
                onClick={() => void runInspect(true)}
                className="h-[29px] shrink-0 text-[12px]"
              >
                <RefreshCw
                  className={cn('size-3.5', inspectLoading && 'spin-slow')}
                  strokeWidth={1.75}
                />
                <span>{inspectLoading ? t('detail.syncing') : t('detail.refreshGithubIcon')}</span>
              </Button>
            ) : null}
          </div>

          {formError ? (
            <div
              role="alert"
              data-slot="project-detail-error"
              data-error-reason={presentedFormError?.reason}
              className="mt-4 flex flex-wrap items-start justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12.5px] text-destructive"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
                <ErrorMessage error={formError} />
              </div>
              {presentedFormError?.reason === ERROR_REASONS.PRESET_REVISION_MISMATCH ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-slot="project-detail-refresh-btn"
                  onClick={() => {
                    setFormError(null);
                    void loadRegisteredRepos('', resolvedProjectNodeId);
                  }}
                  className="h-6.5 shrink-0 text-[11.5px]"
                >
                  <RefreshCw className="size-3" strokeWidth={1.75} />
                  <span>{t('errors:actions.refreshProjects')}</span>
                </Button>
              ) : null}
            </div>
          ) : null}

          <SettingsSectionDivider className="my-5.5" />

          {/* 章节 1：基础信息 */}
          <SettingsGroupCard
            title={t('detail.basicSectionTitle')}
            description={t('detail.basicSectionDesc')}
            dataSlot="project-detail-basic-section"
          >
            <SettingsRow
              title={t('detail.displayNameTitle')}
              description={t('detail.displayNameDesc')}
            >
              <div className="w-[320px] max-w-full space-y-1">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    aria-label={t('detail.displayNameAria')}
                    aria-invalid={Boolean(nameFieldError) || undefined}
                    data-field-error={nameFieldError ? 'display_name' : undefined}
                    maxLength={48}
                    value={nameDraft}
                    disabled={saving}
                    onChange={(e) => {
                      setNameDraft(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    className={cn(
                      'h-8 min-w-0 flex-1 select-text rounded-lg border bg-background px-3 text-[13px] text-foreground tx-fast focus-visible:outline-none',
                      nameFieldError
                        ? 'border-destructive focus:border-destructive'
                        : 'border-input focus:border-primary',
                    )}
                  />
                  {canSuggestName ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={suggestingName || saving}
                      onClick={() => void handleSuggestName()}
                      className="h-8 shrink-0 px-2.5 text-[12px] text-emphasis"
                    >
                      {suggestingName ? (
                        <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} />
                      ) : (
                        <Sparkles className="size-3.5" strokeWidth={1.75} />
                      )}
                      <span>{t('detail.suggestBtn')}</span>
                    </Button>
                  ) : null}
                </div>
                {nameFieldError ? (
                  <p
                    data-slot="field-error-display_name"
                    className="text-[11.5px] text-destructive"
                  >
                    {nameFieldError}
                  </p>
                ) : null}
              </div>
            </SettingsRow>

            <SettingsRow
              vertical
              title={
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span>{t('detail.physicalPathTitle')}</span>
                  <span
                    data-slot="project-detail-path-locked"
                    className="rounded-sm bg-muted px-1.5 py-0.5 text-[10.5px] font-normal text-muted-foreground"
                  >
                    {t('detail.pathLockedBadge')}
                  </span>
                  {pathMissing ? (
                    <span className="rounded-sm border border-amber/35 bg-amber/12 px-1.5 py-0.5 text-[10.5px] font-normal text-amber">
                      {t('detail.pathMissingBadge')}
                    </span>
                  ) : null}
                </span>
              }
              description={t('detail.physicalPathDesc')}
            >
              <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/60 px-2.5 py-1.5">
                <span
                  data-slot="project-detail-readonly-path"
                  title={repo.originRootPath}
                  className="min-w-0 flex-1 truncate font-mono text-[12px] text-foreground select-text"
                >
                  {repo.originRootPath}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => handleCopyPath(repo.originRootPath)}
                  className="h-6.5 shrink-0 px-2 text-[12px]"
                >
                  {copiedPath ? (
                    <Check className="size-3.5 text-emphasis" strokeWidth={2} />
                  ) : (
                    <Copy className="size-3.5" strokeWidth={1.75} />
                  )}
                  <span>{copiedPath ? t('detail.copied') : t('detail.copy')}</span>
                </Button>
                {canOpenLocalFiles && !pathMissing ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void handleRevealPath(repo.originRootPath)}
                    className="h-6.5 shrink-0 bg-background px-2.5 text-[12px]"
                  >
                    <FolderOpen className="size-3.5" strokeWidth={1.75} />
                    <span>{getRevealInFileManagerLabel()}</span>
                  </Button>
                ) : null}
              </div>
            </SettingsRow>

            <SettingsRow
              vertical
              title={t('detail.tagsTitle')}
              description="从全软件统一全局标签库点选或原地新建标签，项目与对话共享同一套图标与配色。"
            >
              <div className="space-y-2">
                <UnifiedTagPicker
                  tagDefinitions={tagDefinitions}
                  selectedTagIds={selectedTagIds}
                  onChange={(nextIds) => {
                    setTagsTouched(true);
                    setSelectedTagIds(nextIds);
                    if (formError) setFormError(null);
                  }}
                  onCreateTag={async (payload) => {
                    const created = await upsertTagDefinition(
                      {
                        name: payload.name,
                        icon: payload.icon,
                        colorToken: payload.colorToken,
                      },
                      resolvedProjectNodeId,
                    );
                    setTagsTouched(true);
                    pushToast(`已新建标签「${created.name || payload.name}」`);
                    return created;
                  }}
                  onManageAllTags={handleManageAllTags}
                  maxTags={12}
                  disabled={saving}
                  dataSlot="project-detail-tag-picker"
                />
                {legacyTagNames.length > 0 ? (
                  <div
                    data-slot="project-detail-legacy-tags"
                    className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border/65 bg-muted/35 px-2.5 py-2"
                  >
                    <span className="text-[11px] text-muted-foreground">历史文本标签：</span>
                    {legacyTagNames.map((name) => (
                      <TagPill
                        key={name}
                        name={name}
                        icon="tag"
                        colorToken="neutral"
                        size="sm"
                        disabled={saving}
                        onRemove={() => {
                          setTagsTouched(true);
                          setLegacyTagNames((prev) => prev.filter((item) => item !== name));
                        }}
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            </SettingsRow>

            <SettingsRow
              vertical
              title={t('detail.descTitle')}
              description={t('detail.descDesc')}
              headerAction={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-slot="project-detail-gen-desc-btn"
                  disabled={generatingDesc || saving || !canSuggestDesc}
                  title={
                    canSuggestDesc
                      ? t('detail.genDescTitleReady')
                      : t('detail.genDescTitleDisabled')
                  }
                  onClick={() => void handleGenerateDescription()}
                  className="h-7.5 shrink-0 px-2.5 text-[12px] text-emphasis"
                >
                  {generatingDesc ? (
                    <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} />
                  ) : (
                    <Sparkles className="size-3.5" strokeWidth={1.75} />
                  )}
                  <span>
                    {generatingDesc
                      ? t('detail.generatingDesc')
                      : descDraft.trim()
                        ? t('detail.regenerateDesc')
                        : t('detail.generateDesc')}
                  </span>
                </Button>
              }
            >
              <textarea
                aria-label={t('detail.descTitle')}
                aria-invalid={Boolean(descFieldError) || undefined}
                rows={3}
                value={descDraft}
                disabled={saving}
                onChange={(e) => {
                  setDescDraft(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder={t('detail.descPlaceholder')}
                className={cn(
                  'min-h-[78px] w-full resize-y select-text rounded-lg border bg-background px-3 py-2 text-[13px] leading-relaxed text-foreground placeholder:text-muted-foreground/70 tx-fast focus-visible:outline-none',
                  descFieldError
                    ? 'border-destructive focus:border-destructive'
                    : 'border-input focus:border-primary',
                )}
              />
              {descFieldError ? (
                <p data-slot="field-error-description" className="mt-1 text-[11.5px] text-destructive">
                  {descFieldError}
                </p>
              ) : null}
            </SettingsRow>
          </SettingsGroupCard>

          <SettingsSectionDivider className="my-5.5" />

          {/* 章节 2：代码仓库与工作目录 */}
          <SettingsGroupCard
            title={t('detail.gitSectionTitle')}
            description={t('detail.gitSectionDesc')}
            headerRight={
              !inspectUnsupported ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={inspectLoading}
                  onClick={() => void runInspect(true)}
                  className="h-7 shrink-0 text-[12px]"
                >
                  <RefreshCw
                    className={cn('size-3.5', inspectLoading && 'spin-slow')}
                    strokeWidth={1.75}
                  />
                  <span>{t('detail.redetectGit')}</span>
                </Button>
              ) : null
            }
            dataSlot="project-detail-git-section"
          >
            <SettingsRow
              title={t('detail.gitHostTitle')}
              description={
                hostKind === 'github' && remoteSlug
                  ? effectiveRepo.iconDataUrl
                    ? t('detail.gitHostGithubWithIconDesc', { slug: remoteSlug })
                    : t('detail.gitHostGithubDesc', { slug: remoteSlug })
                  : isGitRepo
                    ? t('detail.gitHostLocalDesc')
                    : t('detail.gitHostNoneDesc')
              }
            >
              {hostKind === 'github' && safeRemoteWebUrl ? (
                <a
                  href={safeRemoteWebUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-7.5 shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-[12px] font-medium text-foreground tx-fast hover:bg-accent"
                >
                  <span>{t('detail.viewOnGithub')}</span>
                  <ExternalLink className="size-3" strokeWidth={1.75} />
                </a>
              ) : (
                <span className="shrink-0 rounded-sm bg-muted px-2 py-0.5 text-[11.5px] text-muted-foreground">
                  {isGitRepo ? t('detail.localOnlyBadge') : t('detail.noGitBadge')}
                </span>
              )}
            </SettingsRow>

            {isGitRepo ? (
              <SettingsRow
                vertical
                title={t('detail.workdirsTitle')}
                description={t('detail.workdirsDesc', { count: Math.max(1, worktrees.length) })}
                headerAction={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onOpenCreateWorkdir(repo)}
                    className="h-7 shrink-0 text-[12px]"
                  >
                    {t('detail.createWorkdirBtn')}
                  </Button>
                }
              >
                <div className="space-y-1.5">
                  {(worktrees.length > 0
                    ? worktrees.map((wt, idx) => ({
                        path: wt.path,
                        label: wt.isMain ? t('common.mainDir') : t('common.worktreeIndex', { index: idx }),
                        branch: wt.branch || (wt.isDetached ? t('common.detachedHead') : t('common.defaultBranch')),
                      }))
                    : [
                        {
                          path: repo.originRootPath,
                          label: t('common.mainDir'),
                          branch: branchLabel || t('common.defaultBranch'),
                        },
                      ]
                  ).map((wt) => (
                    <div
                      key={wt.path}
                      className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-[13px] font-medium text-foreground">
                          <span className="truncate">{wt.label}</span>
                          <span className="truncate rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[11px] font-normal text-muted-foreground">
                            {wt.branch}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[11.5px] text-muted-foreground select-text">
                          {wt.path}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => handleCopyPath(wt.path)}
                        className="h-6.5 shrink-0 px-2 text-[12px]"
                      >
                        {t('detail.copyPath')}
                      </Button>
                    </div>
                  ))}
                </div>
              </SettingsRow>
            ) : null}
          </SettingsGroupCard>

          <SettingsSectionDivider className="my-5.5" />

          {/* 章节 3：智能体上下文与项目规则 */}
          <SettingsGroupCard
            title={t('detail.contextSectionTitle')}
            description={t('detail.contextSectionDesc')}
            dataSlot="project-detail-context-section"
          >
            {inspectUnsupported ? (
              <SettingsRow
                title={t('detail.contextUnsupportedTitle')}
                description={t('detail.contextUnsupportedDesc')}
              />
            ) : (
              <>
                <SettingsRow
                  vertical
                  title={t('detail.ruleFilesTitle')}
                  description={
                    (inspection?.ruleFiles.length ?? 0) > 0
                      ? t('detail.ruleFilesFoundDesc', { count: inspection?.ruleFiles.length ?? 0 })
                      : t('detail.ruleFilesEmptyDesc')
                  }
                >
                  {(inspection?.ruleFiles.length ?? 0) > 0 ? (
                    <div className="space-y-1.5">
                      {inspection?.ruleFiles.map((file) => (
                        <div
                          key={file.path}
                          className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 text-[13px] font-medium text-foreground">
                              <span className="truncate font-mono">{file.name}</span>
                              <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">
                                {formatByteSize(file.sizeBytes)}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate font-mono text-[11.5px] text-muted-foreground select-text">
                              {file.path}
                            </div>
                          </div>
                          {canOpenLocalFiles ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => void handleOpenRuleFile(file.path)}
                              className="h-6.5 shrink-0 px-2.5 text-[12px]"
                            >
                              {t('detail.openFile')}
                            </Button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </SettingsRow>

                <SettingsRow
                  title={t('detail.projectSkillsTitle')}
                  description={t('detail.projectSkillsDesc')}
                >
                  {(inspection?.projectSkills.length ?? 0) > 0 ? (
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {inspection?.projectSkills.map((skill) => (
                        <span
                          key={skill}
                          className="rounded-sm bg-emphasis/12 px-2 py-0.5 text-[11.5px] font-medium text-emphasis"
                        >
                          {skill}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-[12px] text-muted-foreground">{t('detail.noProjectSkills')}</span>
                  )}
                </SettingsRow>
              </>
            )}
          </SettingsGroupCard>

          <SettingsSectionDivider className="my-5.5" />

          {/* 章节 4：虚拟工作区与近期对话 */}
          <SettingsGroupCard
            title={t('detail.relationsSectionTitle')}
            description={t('detail.relationsSectionDesc')}
            dataSlot="project-detail-relations-section"
          >
            <SettingsRow
              vertical
              title={t('detail.workspacesTitle')}
              description={t('detail.workspacesDesc', { count: linkedWorkspaces.length })}
              headerAction={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onCreateWorkspaceWithRepo(repo.repoId)}
                  className="h-7 shrink-0 text-[12px]"
                >
                  {t('detail.createWsWithRepoBtn')}
                </Button>
              }
            >
              {workspaces.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {workspaces.map((ws) => {
                    const has = ws.repoIds.includes(repo.repoId);
                    const busy = togglingWsId === ws.workspaceId;
                    return (
                      <button
                        key={ws.workspaceId}
                        type="button"
                        disabled={Boolean(togglingWsId)}
                        aria-pressed={has}
                        onClick={() => void handleToggleWorkspace(ws)}
                        className={cn(
                          'inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[12.5px] tx-fast',
                          has
                            ? 'border-emphasis bg-emphasis/12 font-medium text-emphasis'
                            : 'border-border bg-card text-foreground hover:border-emphasis/60',
                          busy && 'opacity-65',
                        )}
                      >
                        <span>{has ? '✓' : '+'}</span>
                        <span className="max-w-[180px] truncate">{ws.name}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[12.5px] text-muted-foreground">
                  {t('detail.noWorkspacesHint')}
                </p>
              )}
            </SettingsRow>

            <SettingsRow
              vertical
              title={t('detail.recentSessionsTitle')}
              description={
                relatedSessions.length > 0
                  ? t('detail.recentSessionsFoundDesc', { count: relatedSessions.length })
                  : t('detail.recentSessionsEmptyDesc')
              }
            >
              {relatedSessions.length > 0 ? (
                <div className="space-y-1.5">
                  {relatedSessions.map((session) => {
                    const updatedMs =
                      Number.parseInt(String(session.updatedUnixMs || '0'), 10) || 0;
                    const relativeTime =
                      locale === 'zh-CN'
                        ? formatRelativeTime(updatedMs)
                        : formatRelativeTimeIntl(updatedMs, { locale }) || t('common.justNow');
                    const sessionTags = (session.tags ?? []).slice(0, 3);
                    return (
                      <div
                        key={session.sessionId}
                        className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-[13px] font-medium text-foreground">
                              {localSessionAliases[session.sessionId]?.trim() ||
                                session.title ||
                                t('common.untitledSession')}
                            </span>
                            {sessionTags.map((tb) => {
                              const live = tagDefinitions.find((def) => def.tagId === tb.tagId);
                              return (
                                <TagPill
                                  key={tb.tagId || tb.name}
                                  name={live?.name || tb.name}
                                  icon={live?.icon || tb.icon}
                                  colorToken={live?.colorToken || tb.colorToken}
                                  size="sm"
                                  onClick={
                                    tb.tagId ? () => handleOpenTagDetail(tb.tagId) : undefined
                                  }
                                />
                              );
                            })}
                          </div>
                          <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                            {relativeTime}
                            {session.turnStatus === 'TURN_STATUS_RUNNING' ? t('detail.runningSuffix') : ''}
                          </div>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => onOpenSession(session.sessionId)}
                          className="h-6.5 shrink-0 px-2 text-[12px]"
                        >
                          {t('detail.openSession')}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </SettingsRow>
          </SettingsGroupCard>

          <SettingsSectionDivider className="my-5.5" />

          {/* 底部危险操作区 */}
          <SettingsGroupCard dataSlot="project-detail-danger-section">
            <SettingsRow
              title={<span className="text-destructive">{t('detail.dangerRemoveTitle')}</span>}
              description={t('detail.dangerRemoveDesc')}
            >
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-slot="project-detail-danger-remove-btn"
                onClick={() => onRequestRemove(repo)}
                className="shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                {t('detail.removeFromLibraryBtn')}
              </Button>
            </SettingsRow>
          </SettingsGroupCard>
        </div>
      </div>
    </section>
  );
};
ProjectDetailView.displayName = 'ProjectDetailView';
