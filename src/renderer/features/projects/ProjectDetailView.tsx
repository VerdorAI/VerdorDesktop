/**
 * `[Renderer]` 单项目「详情」下钻视图（严格对齐设置中心无框通透工艺，`design/0076`）。
 *
 * @remarks
 * - 复用 `@/components/ui/setting-row`（`SettingsGroupCard` / `SettingsRow` / `SettingsSectionDivider`）与 `840px` 居中宽轴；
 * - 物理绝对路径严格只读锁定（支持复制与桌面端在文件管理器中显示，禁止修改路径）；
 * - 标签采用 {@link TagChipsInput} 直接添加，简介支持点击直接生成，名称支持 AI 建议；
 * - 集成 `.git` 识别、GitHub 组织图标刷新、Worktree 列表、规则文件（`AGENTS.md`/`CLAUDE.md`/`README.md`）、
 *   项目自带技能、所属虚拟工作区切换、近期关联对话及底部独立危险移出区。
 */

import * as React from 'react';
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
import type {
  InspectRegisteredRepoResult,
  ProjectSummary__Output,
  RegisteredRepo__Output,
  SessionSummary__Output,
  WorkspacePreset__Output,
} from '@shared/types/index';
import { WindowControls } from '@/components/layout/WindowControls';
import { Button } from '@/components/ui/button';
import {
  SettingsGroupCard,
  SettingsRow,
  SettingsSectionDivider,
} from '@/components/ui/setting-row';
import { TagChipsInput } from '@/components/ui/tag-chips-input';
import {
  isConfigRpcUnimplemented,
  isProviderReady,
} from '@/lib/modelProviderUtils';
import { formatRelativeTime } from '@/lib/format';
import {
  getRevealInFileManagerLabel,
  openLocalFileWithFeedback,
  revealLocalPathWithFeedback,
  useCanOpenLocalFiles,
} from '@/lib/localFileActions';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceCanvasStore } from '@/stores/workspace-canvas.store';
import { RepoAvatar } from './RepoAvatar';

// ==============================
// 导出属性契约与私有辅助
// ==============================

/** {@link ProjectDetailView} 组件输入属性。 */
export interface ProjectDetailViewProps {
  readonly repo: RegisteredRepo__Output;
  readonly existingTags: readonly string[];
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
}

function isRpcUnimplemented(error: unknown): boolean {
  if (isConfigRpcUnimplemented(error)) return true;
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /\bHTTP\s+404\b/i.test(message) || /not implemented/i.test(message);
}

function formatRepoAssistError(error: unknown, kind: 'name' | 'description'): string {
  if (isRpcUnimplemented(error)) {
    return kind === 'description'
      ? '当前服务版本暂不支持按需生成简介，请更新后重试。'
      : '当前服务版本暂不支持建议名称，请更新后重试。';
  }
  const raw = error instanceof Error ? error.message : String(error ?? '');
  if (kind === 'description' && /未找到可用于总结的\s*README|readme/i.test(raw)) {
    return '未找到可用于总结的 README 或项目说明，请手动填写。';
  }
  if (
    /disabled|not ready/i.test(raw) ||
    (/unavailable/i.test(raw) && !/description suggestion unavailable|name suggestion unavailable/i.test(raw))
  ) {
    return kind === 'description'
      ? '未启用自动生成项目描述或高阶能力模型尚未就绪，请在「设置 → 高阶能力」中检查。'
      : '未启用建议项目名称或高阶能力模型尚未就绪，请在「设置 → 高阶能力」中检查。';
  }
  return kind === 'description'
    ? '未能生成项目简介建议，请稍后重试或手动填写。'
    : '未能获取建议名称，请重试或手动填写。';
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
  existingTags,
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
}) => {
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const nodeKey = activeNodeId || endpointAddress || 'default';
  const summary = useConnectionStore((s) =>
    s.configSummaryNodeId === nodeKey ? s.configSummary : null,
  );
  const refreshConfigSummary = useConnectionStore((s) => s.refreshConfigSummary);

  const updateRegisteredRepo = useProjectStore((s) => s.updateRegisteredRepo);
  const loadRegisteredRepos = useProjectStore((s) => s.loadRegisteredRepos);
  const saveWorkspacePreset = useProjectStore((s) => s.saveWorkspacePreset);
  const pushToast = useUiStore((s) => s.pushToast);

  const repoGitByPath = useWorkspaceCanvasStore((s) => s.repoGitByPath);
  const repoWorktreesByPath = useWorkspaceCanvasStore((s) => s.repoWorktreesByPath);
  const refreshRepoPaths = useWorkspaceCanvasStore((s) => s.refreshRepoPaths);

  const canOpenLocalFiles = useCanOpenLocalFiles();

  // ---- 可编辑元数据草稿 ----
  const [nameDraft, setNameDraft] = React.useState(repo.displayName);
  const [descDraft, setDescDraft] = React.useState(repo.description ?? '');
  const [tagsDraft, setTagsDraft] = React.useState<string[]>(() => [...(repo.tags ?? [])]);
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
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
    setTagsDraft([...(repo.tags ?? [])]);
    setFormError(null);
  }, [repo.repoId, repo.revision, repo.displayName, repo.description, repo.tags]);

  const runInspect = React.useCallback(
    async (refreshIcon = false) => {
      const client = getVerdorClient().project;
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
          void loadRegisteredRepos();
          pushToast(
            res.repo.gitMeta?.hostKind === 'github' && res.repo.iconDataUrl
              ? '已重新识别 .git 并同步 GitHub 图标'
              : '已重新识别本地目录与 .git 状态',
          );
        }
      } catch (err) {
        if (inspectGenRef.current !== gen) return;
        if (isRpcUnimplemented(err)) {
          setInspectUnsupported(true);
        } else if (refreshIcon) {
          pushToast(presentError(err).message || '刷新识别失败', 'warning');
        }
      } finally {
        if (inspectGenRef.current === gen) {
          setInspectLoading(false);
        }
      }
    },
    [loadRegisteredRepos, pushToast, repo.repoId],
  );

  React.useEffect(() => {
    setInspection(null);
    setInspectLoading(false);
    setSuggestingName(false);
    setGeneratingDesc(false);
    setSaving(false);
    setTogglingWsId(null);
    setFormError(null);
    void refreshConfigSummary();
    void runInspect(false);
    if (repo.originRootPath) {
      void refreshRepoPaths([repo.originRootPath]);
    }
    return () => {
      inspectGenRef.current += 1;
      nameSuggestGenRef.current += 1;
      descSuggestGenRef.current += 1;
      saveGenRef.current += 1;
      wsToggleGenRef.current += 1;
    };
  }, [repo.repoId, repo.originRootPath, refreshConfigSummary, refreshRepoPaths, runInspect]);

  const effectiveRepo = inspection?.repo ?? repo;
  const gitStatus = repoGitByPath[repo.originRootPath]?.status ?? null;
  const worktrees = repoWorktreesByPath[repo.originRootPath]?.items ?? [];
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
      typeof getVerdorClient().project?.suggestRepoName === 'function',
  );
  const canSuggestDesc = Boolean(
    modelReady &&
      bamboo?.features?.project_description === true &&
      (supportedCaps.length === 0 || supportedCaps.includes('project_description')) &&
      typeof getVerdorClient().project?.suggestRepoDescription === 'function',
  );

  const isDirty =
    nameDraft.trim() !== repo.displayName ||
    descDraft.trim() !== (repo.description ?? '').trim() ||
    !tagsEqual(tagsDraft, repo.tags ?? []);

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
      setFormError('显示名称不能为空');
      return;
    }
    if (saving) return;
    const gen = ++saveGenRef.current;
    setSaving(true);
    setFormError(null);
    try {
      const updated = await updateRegisteredRepo({
        repoId: repo.repoId,
        expectedRevision: repo.revision,
        displayName: trimmedName,
        description: descDraft.trim(),
        tags: tagsDraft,
        updateTags: true,
      });
      if (saveGenRef.current !== gen) return;
      pushToast(`已保存项目「${updated.displayName}」变更`);
    } catch (err) {
      if (saveGenRef.current !== gen) return;
      setFormError(presentError(err).message || '保存变更失败');
      void loadRegisteredRepos();
    } finally {
      if (saveGenRef.current === gen) {
        setSaving(false);
      }
    }
  };

  const handleSuggestName = async () => {
    const project = getVerdorClient().project;
    if (!project?.suggestRepoName || suggestingName) return;
    const gen = ++nameSuggestGenRef.current;
    setSuggestingName(true);
    setFormError(null);
    try {
      const res = await project.suggestRepoName(repo.repoId);
      if (nameSuggestGenRef.current !== gen) return;
      const suggested = (res.suggestedName ?? '').trim();
      if (!suggested) {
        setFormError('未能获取有效的建议名称，请重试或手动填写。');
        return;
      }
      setNameDraft(suggested);
      pushToast('已填入建议名称，点击右上角「保存变更」生效');
    } catch (err) {
      if (nameSuggestGenRef.current === gen) {
        setFormError(formatRepoAssistError(err, 'name'));
      }
    } finally {
      if (nameSuggestGenRef.current === gen) setSuggestingName(false);
    }
  };

  const handleGenerateDescription = async () => {
    const project = getVerdorClient().project;
    if (!project?.suggestRepoDescription || generatingDesc) return;
    const gen = ++descSuggestGenRef.current;
    setGeneratingDesc(true);
    setFormError(null);
    try {
      const res = await project.suggestRepoDescription(repo.repoId);
      if (descSuggestGenRef.current !== gen) return;
      const suggested = (res?.suggestedDescription ?? '').trim();
      if (!suggested) {
        setFormError('未找到可用于总结的 README 或项目说明，请手动填写。');
        return;
      }
      setDescDraft(suggested);
      pushToast('已生成项目简介，核对后点击「保存变更」生效');
    } catch (err) {
      if (descSuggestGenRef.current === gen) {
        setFormError(formatRepoAssistError(err, 'description'));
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
    pushToast('已复制目录路径');
  };

  const handleRevealPath = async (targetPath: string) => {
    await revealLocalPathWithFeedback(targetPath);
  };

  const handleOpenRuleFile = async (targetPath: string) => {
    await openLocalFileWithFeedback(targetPath);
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
      await saveWorkspacePreset({
        workspaceId: ws.workspaceId,
        expectedRevision: ws.revision,
        name: ws.name,
        repoIds: nextIds,
        description: ws.description,
        pinned: ws.pinned,
      });
      if (wsToggleGenRef.current !== gen) return;
      pushToast(has ? `已从「${ws.name}」移出` : `已加入「${ws.name}」`);
    } catch (err) {
      if (wsToggleGenRef.current !== gen) return;
      const msg = presentError(err).message;
      pushToast(
        /repo_ids is required/i.test(msg)
          ? '当前连接的服务版本暂不支持空工作区，请保留至少 1 个项目'
          : msg || '更新工作区归属失败',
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
      aria-label={`${repo.displayName} 项目详情`}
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
              aria-label="展开侧边栏"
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
            <span>全部项目</span>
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
            className="h-[29px] bg-background text-[12.5px]"
          >
            以此项目新建对话
          </Button>
          <Button
            type="button"
            size="sm"
            data-slot="project-detail-save-btn"
            disabled={!isDirty || saving || !nameDraft.trim()}
            onClick={() => void handleSave()}
            className="h-[29px] text-[12.5px]"
          >
            {saving ? <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} /> : null}
            <span>{saving ? '保存中…' : '保存变更'}</span>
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
                <h2 className="truncate text-[20px] font-semibold tracking-[-0.015em] text-foreground">
                  {repo.displayName}
                </h2>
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
                      <GitBranch className="size-3 text-primary" strokeWidth={1.75} />
                      <span>{remoteSlug || '本地 Git 仓库'}</span>
                    </span>
                  ) : (
                    <span className="rounded-sm bg-muted px-2 py-0.5 text-[11.5px]">
                      普通本地文件夹（无 .git）
                    </span>
                  )}

                  {branchLabel ? (
                    <span className="rounded-sm bg-muted px-2 py-0.5 font-mono text-[11.5px]">
                      {branchLabel}
                    </span>
                  ) : null}

                  {isGitRepo ? (
                    <span className={changedCount > 0 ? 'text-amber' : 'text-muted-foreground'}>
                      {changedCount > 0 ? `${changedCount} 处未提交改动` : '工作区干净'}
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
                className="h-[29px] text-[12px]"
              >
                <RefreshCw
                  className={cn('size-3.5', inspectLoading && 'spin-slow')}
                  strokeWidth={1.75}
                />
                <span>{inspectLoading ? '同步中…' : '刷新 GitHub 图标'}</span>
              </Button>
            ) : null}
          </div>

          {formError ? (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12.5px] text-destructive"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
              <span>{formError}</span>
            </div>
          ) : null}

          <SettingsSectionDivider className="my-5.5" />

          {/* 章节 1：基础信息 */}
          <SettingsGroupCard
            title="基础信息"
            description="管理项目在对话与列表中的展示名称、标签和面向智能体的简介"
            dataSlot="project-detail-basic-section"
          >
            <SettingsRow
              title="显示名称"
              description="仅影响幽篁内的展示名称，不会重命名本地文件夹"
            >
              <div className="flex w-[320px] max-w-full items-center gap-2">
                <input
                  type="text"
                  aria-label="项目显示名称"
                  maxLength={48}
                  value={nameDraft}
                  disabled={saving}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="h-8 min-w-0 flex-1 select-text rounded-lg border border-input bg-background px-3 text-[13px] text-foreground tx-fast focus:border-primary focus-visible:outline-none"
                />
                {canSuggestName ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={suggestingName || saving}
                    onClick={() => void handleSuggestName()}
                    className="h-8 shrink-0 px-2.5 text-[12px] text-primary"
                  >
                    {suggestingName ? (
                      <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} />
                    ) : (
                      <Sparkles className="size-3.5" strokeWidth={1.75} />
                    )}
                    <span>建议</span>
                  </Button>
                ) : null}
              </div>
            </SettingsRow>

            <SettingsRow
              vertical
              title={
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span>物理目录路径</span>
                  <span
                    data-slot="project-detail-path-locked"
                    className="rounded-sm bg-muted px-1.5 py-0.5 text-[10.5px] font-normal text-muted-foreground"
                  >
                    已锁定 · 不可修改
                  </span>
                  {pathMissing ? (
                    <span className="rounded-sm border border-amber/35 bg-amber/12 px-1.5 py-0.5 text-[10.5px] font-normal text-amber">
                      目录当前不可访问
                    </span>
                  ) : null}
                </span>
              }
              description="登记后禁止直接修改物理路径以保障历史会话映射安全；若目录已移动，请先移出后重新添加"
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
                    <Check className="size-3.5 text-primary" strokeWidth={2} />
                  ) : (
                    <Copy className="size-3.5" strokeWidth={1.75} />
                  )}
                  <span>{copiedPath ? '已复制' : '复制'}</span>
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
              title="项目标签"
              description="输入后按 Enter 直接添加，或点击下方常用标签快速追加"
            >
              <TagChipsInput
                value={tagsDraft}
                onChange={setTagsDraft}
                suggestions={existingTags}
                disabled={saving}
                ariaLabel="项目标签"
              />
            </SettingsRow>

            <SettingsRow
              vertical
              title="项目简介"
              description="挂载到对话时将提供给智能体，帮助快速理解职责边界"
              headerAction={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-slot="project-detail-gen-desc-btn"
                  disabled={generatingDesc || saving || !canSuggestDesc}
                  title={
                    canSuggestDesc
                      ? '根据项目 README 直接生成简介'
                      : '请在「设置 → 高阶能力」中启用并配置生成项目描述模型'
                  }
                  onClick={() => void handleGenerateDescription()}
                  className="h-7.5 px-2.5 text-[12px] text-primary"
                >
                  {generatingDesc ? (
                    <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} />
                  ) : (
                    <Sparkles className="size-3.5" strokeWidth={1.75} />
                  )}
                  <span>
                    {generatingDesc
                      ? '生成简介中…'
                      : descDraft.trim()
                        ? '重新生成简介'
                        : '点击直接生成'}
                  </span>
                </Button>
              }
            >
              <textarea
                aria-label="项目简介"
                rows={3}
                value={descDraft}
                disabled={saving}
                onChange={(e) => setDescDraft(e.target.value)}
                placeholder="可手动填写，或点击右上角按钮根据 README 直接生成"
                className="min-h-[78px] w-full resize-y select-text rounded-lg border border-input bg-background px-3 py-2 text-[13px] leading-relaxed text-foreground placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus-visible:outline-none"
              />
            </SettingsRow>
          </SettingsGroupCard>

          <SettingsSectionDivider className="my-5.5" />

          {/* 章节 2：代码仓库与工作目录 */}
          <SettingsGroupCard
            title="代码仓库与工作目录"
            description="自动识别本地 .git 信息、托管平台图标与独立工作目录"
            headerRight={
              !inspectUnsupported ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={inspectLoading}
                  onClick={() => void runInspect(true)}
                  className="h-7 text-[12px]"
                >
                  <RefreshCw
                    className={cn('size-3.5', inspectLoading && 'spin-slow')}
                    strokeWidth={1.75}
                  />
                  <span>重新识别 .git</span>
                </Button>
              ) : null
            }
            dataSlot="project-detail-git-section"
          >
            <SettingsRow
              title=".git 与托管平台识别"
              description={
                hostKind === 'github' && remoteSlug
                  ? `已识别 GitHub 仓库 ${remoteSlug}${effectiveRepo.iconDataUrl ? '，并已缓存组织图标至本地' : ''}`
                  : isGitRepo
                    ? '已识别本地 .git 目录，未配置 GitHub 远端（使用默认 Git 图标）'
                    : '当前目录未检测到 .git，将作为普通本地文件夹提供给对话读写'
              }
            >
              {hostKind === 'github' && safeRemoteWebUrl ? (
                <a
                  href={safeRemoteWebUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-7.5 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-[12px] font-medium text-foreground tx-fast hover:bg-accent"
                >
                  <span>在 GitHub 查看</span>
                  <ExternalLink className="size-3" strokeWidth={1.75} />
                </a>
              ) : (
                <span className="rounded-sm bg-muted px-2 py-0.5 text-[11.5px] text-muted-foreground">
                  {isGitRepo ? '仅本地仓库' : '无 .git'}
                </span>
              )}
            </SettingsRow>

            {isGitRepo ? (
              <SettingsRow
                vertical
                title="独立工作目录"
                description={`当前仓库共有 ${Math.max(1, worktrees.length)} 个工作目录，可在对话中免重启热切分支`}
                headerAction={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onOpenCreateWorkdir(repo)}
                    className="h-7 text-[12px]"
                  >
                    新建独立目录
                  </Button>
                }
              >
                <div className="space-y-1.5">
                  {(worktrees.length > 0
                    ? worktrees.map((wt, idx) => ({
                        path: wt.path,
                        label: wt.isMain ? '主目录' : `独立目录 · ${idx}`,
                        branch: wt.branch || (wt.isDetached ? '分离头指针' : '默认分支'),
                      }))
                    : [
                        {
                          path: repo.originRootPath,
                          label: '主目录',
                          branch: branchLabel || '默认分支',
                        },
                      ]
                  ).map((wt) => (
                    <div
                      key={wt.path}
                      className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-[13px] font-medium text-foreground">
                          <span>{wt.label}</span>
                          <span className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[11px] font-normal text-muted-foreground">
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
                        复制路径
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
            title="智能体上下文与规则"
            description="自动清点此项目根目录中会对智能体生效的协作规范与项目自带技能"
            dataSlot="project-detail-context-section"
          >
            {inspectUnsupported ? (
              <SettingsRow
                title="项目规则与自带技能探测"
                description="升级本机服务后即可自动探测项目根目录的 AGENTS.md / CLAUDE.md 与项目级技能"
              />
            ) : (
              <>
                <SettingsRow
                  vertical
                  title="项目规则文件（AGENTS.md / CLAUDE.md）"
                  description={
                    (inspection?.ruleFiles.length ?? 0) > 0
                      ? `已探测到 ${inspection?.ruleFiles.length} 份项目级规则或说明文档，挂载至对话时自动生效`
                      : '根目录暂未发现 AGENTS.md、CLAUDE.md 或 README.md'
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
                              <span className="font-mono">{file.name}</span>
                              <span className="rounded-sm bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">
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
                              打开文件
                            </Button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </SettingsRow>

                <SettingsRow
                  title="项目自带技能"
                  description="来自项目内 .agents/skills/ 或 .claude/skills/ 目录的专属技能（只读探测）"
                >
                  {(inspection?.projectSkills.length ?? 0) > 0 ? (
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {inspection?.projectSkills.map((skill) => (
                        <span
                          key={skill}
                          className="rounded-sm bg-primary/12 px-2 py-0.5 text-[11.5px] font-medium text-primary"
                        >
                          {skill}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-[12px] text-muted-foreground">未发现项目级技能</span>
                  )}
                </SettingsRow>
              </>
            )}
          </SettingsGroupCard>

          <SettingsSectionDivider className="my-5.5" />

          {/* 章节 4：虚拟工作区与近期对话 */}
          <SettingsGroupCard
            title="工作区归属与关联对话"
            description="管理该项目参与的虚拟工作区，或快速回到近期挂载此项目的对话"
            dataSlot="project-detail-relations-section"
          >
            <SettingsRow
              vertical
              title="所属虚拟工作区"
              description={`点击胶囊切换归属状态；当前已加入 ${linkedWorkspaces.length} 个工作区`}
              headerAction={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onCreateWorkspaceWithRepo(repo.repoId)}
                  className="h-7 text-[12px]"
                >
                  新建工作区并加入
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
                            ? 'border-primary bg-primary/12 font-medium text-primary'
                            : 'border-border bg-card text-foreground hover:border-primary/60',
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
                  暂无虚拟工作区，可点击右上角新建并将此项目加入。
                </p>
              )}
            </SettingsRow>

            <SettingsRow
              vertical
              title="近期关联对话"
              description={
                relatedSessions.length > 0
                  ? `最近有 ${relatedSessions.length} 条对话挂载了此项目`
                  : '暂未有近期对话挂载此项目'
              }
            >
              {relatedSessions.length > 0 ? (
                <div className="space-y-1.5">
                  {relatedSessions.map((session) => {
                    const updatedMs =
                      Number.parseInt(String(session.updatedUnixMs || '0'), 10) || 0;
                    return (
                      <div
                        key={session.sessionId}
                        className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] font-medium text-foreground">
                            {session.title || '未命名对话'}
                          </div>
                          <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                            {formatRelativeTime(updatedMs)}
                            {session.turnStatus === 'TURN_STATUS_RUNNING' ? ' · 进行中' : ''}
                          </div>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => onOpenSession(session.sessionId)}
                          className="h-6.5 shrink-0 px-2 text-[12px]"
                        >
                          打开对话 →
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
              title={<span className="text-destructive">从项目库移出</span>}
              description="仅解除幽篁的授权登记，绝不删除本机文件；如需更换目录路径，请先移出后重新添加"
            >
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-slot="project-detail-danger-remove-btn"
                onClick={() => onRequestRemove(repo)}
                className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                移出项目库
              </Button>
            </SettingsRow>
          </SettingsGroupCard>
        </div>
      </div>
    </section>
  );
};
ProjectDetailView.displayName = 'ProjectDetailView';
