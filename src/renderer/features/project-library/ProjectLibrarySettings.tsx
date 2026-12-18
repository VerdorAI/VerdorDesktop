/**
 * `[Renderer]` 「设置 → 项目库（`registered_repos`）」管理页组件。
 *
 * @remarks
 * 作为虚拟项目空间（`design/0016`、`design/0053`、`design/0067`）的唯一授权项目目录白名单池管理入口：
 * - 支持 Electron 原生目录选择与纯静态 Web 手动绝对路径输入的双栖诚实降级；
 * - 完整支持登记（`registerRepo`）、编辑与路径重定位（`updateRegisteredRepo`）及安全移出（`unregisterRepo`）；
 * - 启用平台内置高阶能力时，支持新建自动生成描述、编辑弹窗按需建议名称与按需生成简介（仅填充草稿，经确认保存）；
 * - 清晰呈现 Daemon 返回的安全校验错误（如禁止登记 `~/.verdor/`、路径不存在或自环路径）；
 * - 当连接旧版未实现 `ProjectService` 的守护进程时，展示清晰的升级引导而不崩溃。
 */

import * as React from 'react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import {
  AlertTriangle,
  Check,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  Loader2,
  Pencil,
  RefreshCw,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { RegisteredRepo__Output } from '@shared/types/index';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  isConfigRpcUnimplemented,
  isProviderReady,
} from '@/features/settings/components/modelProviderUtils';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 私有辅助函数
// ==============================

function isRepoAssistRpcUnimplemented(error: unknown): boolean {
  if (isConfigRpcUnimplemented(error)) return true;
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /\bHTTP\s+404\b/i.test(message) || /not implemented/i.test(message);
}

function formatRepoAssistError(error: unknown, kind: 'name' | 'description'): string {
  if (isRepoAssistRpcUnimplemented(error)) {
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
      ? '未启用自动生成项目描述或高阶能力模型尚未就绪，请在设置中检查。'
      : '未启用建议项目名称或高阶能力模型尚未就绪，请在设置中检查。';
  }
  return kind === 'description'
    ? '未能生成项目简介建议，请稍后重试或手动填写。'
    : '未能获取建议名称，请重试或手动填写。';
}

// ==============================
// 导出 Props 与项目库设置视图
// ==============================

/**
 * {@link ProjectLibrarySettings} 组件属性。
 */
export interface ProjectLibrarySettingsProps {
  /** 可选附加容器样式类名。 */
  className?: string;
}

/**
 * 解析逗号或空白分隔的标签文本为去重字符串数组。
 */
export function parseRepoTagsInput(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[,，\n]+/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

/**
 * `[Renderer]` 「设置 → 项目库」白名单仓库管理面板。
 */
export const ProjectLibrarySettings: React.FC<ProjectLibrarySettingsProps> = ({ className }) => {
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const pushToast = useUiStore((s) => s.pushToast);

  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const loadingRepos = useProjectStore((s) => s.loadingRepos);
  const unsupportedByNode = useProjectStore((s) => s.unsupportedByNode);
  const loadRegisteredRepos = useProjectStore((s) => s.loadRegisteredRepos);
  const registerRepo = useProjectStore((s) => s.registerRepo);
  const updateRegisteredRepo = useProjectStore((s) => s.updateRegisteredRepo);
  const unregisterRepo = useProjectStore((s) => s.unregisterRepo);

  const nodeKey = activeNodeId || endpointAddress || 'default';
  const unsupported = Boolean(unsupportedByNode[nodeKey]);

  const capabilities = getPlatformCapabilities();
  const summary = useConnectionStore((s) => s.configSummaryNodeId === nodeKey ? s.configSummary : null);
  const refreshConfigSummary = useConnectionStore((s) => s.refreshConfigSummary);
  const bamboo = summary?.bambooCapabilities;
  const supportedCaps = summary?.supportedPlatformCapabilities ?? [];
  const provider = summary?.providers?.find((item) => item.providerId === bamboo?.providerId);
  const model = bamboo?.enabled && bamboo.providerId && bamboo.modelId && provider &&
    isProviderReady(provider) && provider.models?.some((item) => item.id === bamboo.modelId)
    ? `${provider.displayName || provider.providerId} · ${bamboo.modelId}`
    : null;
  const allowDescription = Boolean(
    model &&
      bamboo?.features?.project_description === true &&
      (supportedCaps.length === 0 || supportedCaps.includes('project_description')),
  );
  const allowRename = Boolean(
    model &&
      bamboo?.features?.project_rename === true &&
      (supportedCaps.length === 0 || supportedCaps.includes('project_rename')),
  );
  const [generateDescription, setGenerateDescription] = React.useState(true);

  // 新增登记表单状态
  const [originRootPath, setOriginRootPath] = React.useState('');
  const [displayName, setDisplayName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [tagsText, setTagsText] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  // 编辑 / 重定位弹窗状态
  const [editingRepo, setEditingRepo] = React.useState<RegisteredRepo__Output | null>(null);
  const [editPath, setEditPath] = React.useState('');
  const [editName, setEditName] = React.useState('');
  const [editDesc, setEditDesc] = React.useState('');
  const [editTagsText, setEditTagsText] = React.useState('');
  const [editSaving, setEditSaving] = React.useState(false);
  const [allowDismissWhileEditSaving, setAllowDismissWhileEditSaving] = React.useState(false);
  React.useEffect(() => {
    if (!editSaving) {
      setAllowDismissWhileEditSaving(false);
      return;
    }
    const timer = setTimeout(() => setAllowDismissWhileEditSaving(true), 5_000);
    return () => clearTimeout(timer);
  }, [editSaving]);
  const [editError, setEditError] = React.useState<string | null>(null);
  const [suggesting, setSuggesting] = React.useState(false);
  const [candidate, setCandidate] = React.useState<string | null>(null);
  const suggestionRequest = React.useRef(0);
  const [suggestingDesc, setSuggestingDesc] = React.useState(false);
  const [descGenHint, setDescGenHint] = React.useState<string | null>(null);
  const descSuggestReqRef = React.useRef(0);
  const canSuggest = Boolean(
    allowRename &&
      editingRepo?.revision &&
      editingRepo.revision !== '0' &&
      getVerdorClient().project?.suggestRepoName,
  );
  const canSuggestDescription = Boolean(
    allowDescription &&
      editingRepo &&
      typeof getVerdorClient().project?.suggestRepoDescription === 'function',
  );
  const hasDraft = editingRepo && (editName !== editingRepo.displayName ||
    editPath !== editingRepo.originRootPath || editDesc !== (editingRepo.description ?? '') ||
    editTagsText !== (editingRepo.tags ?? []).join(', '));

  // 移出确认弹窗状态
  const [removingRepo, setRemovingRepo] = React.useState<RegisteredRepo__Output | null>(null);
  const [removing, setRemoving] = React.useState(false);
  const [allowDismissWhileRemoving, setAllowDismissWhileRemoving] = React.useState(false);
  React.useEffect(() => {
    if (!removing) {
      setAllowDismissWhileRemoving(false);
      return;
    }
    const timer = setTimeout(() => setAllowDismissWhileRemoving(true), 5_000);
    return () => clearTimeout(timer);
  }, [removing]);

  React.useEffect(() => {
    void loadRegisteredRepos();
    void refreshConfigSummary();
    return () => {
      suggestionRequest.current += 1;
      descSuggestReqRef.current += 1;
      setSuggesting(false);
      setSuggestingDesc(false);
      setDescGenHint(null);
    };
  }, [loadRegisteredRepos, refreshConfigSummary, nodeKey]);

  const handlePickAddDirectory = async () => {
    setFormError(null);
    if (!capabilities.canSelectLocalDir) return;
    try {
      const picked = await getVerdorClient().selectDirectory();
      if (picked) {
        setOriginRootPath(picked);
        if (!displayName.trim()) {
          const base = picked.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '';
          if (base) setDisplayName(base);
        }
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePickEditDirectory = async () => {
    setEditError(null);
    if (!capabilities.canSelectLocalDir) return;
    try {
      const picked = await getVerdorClient().selectDirectory();
      if (picked) {
        setEditPath(picked);
      }
    } catch (err) {
      setEditError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedPath = originRootPath.trim();
    if (!trimmedPath || submitting) return;

    setSubmitting(true);
    setFormError(null);
    try {
      const requestDescription = allowDescription && generateDescription && !description.trim();
      const created = await registerRepo({
        ...(requestDescription ? { generateDescription: true } : {}),
        originRootPath: trimmedPath,
        ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
        tags: parseRepoTagsInput(tagsText),
      });
      setOriginRootPath('');
      setDisplayName('');
      setDescription('');
      setTagsText('');
      setGenerateDescription(true);
      pushToast(created.descriptionPending
        ? `已添加「${created.displayName}」，正在生成描述`
        : requestDescription && !created.description
          ? '项目已添加，描述未生成。可在项目库中手动填写。'
          : `已登记项目「${created.displayName}」`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenEdit = (repo: RegisteredRepo__Output) => {
    suggestionRequest.current += 1;
    descSuggestReqRef.current += 1;
    setSuggesting(false);
    setSuggestingDesc(false);
    setDescGenHint(null);
    setCandidate(null);
    setEditingRepo(repo);
    setEditPath(repo.originRootPath);
    setEditName(repo.displayName);
    setEditDesc(repo.description ?? '');
    setEditTagsText((repo.tags ?? []).join(', '));
    setEditError(null);
  };

  // 只展示最新值，绝不自动重试写入。普通编辑重新载入所有字段，避免覆盖他人修改。
  const refreshAfterConflict = async (repo: RegisteredRepo__Output, name: string | null) => {
    const request = suggestionRequest.current;
    const repos = await loadRegisteredRepos();
    if (request !== suggestionRequest.current) return true;
    const latest = repos.find((item) => item.repoId === repo.repoId);
    if (!latest) {
      setEditingRepo(null);
      pushToast('项目已移出，请刷新项目库。');
      return true;
    }
    if (latest.revision === repo.revision) return false;
    handleOpenEdit(latest);
    setCandidate(name);
    setEditError('项目已被修改，已显示最新信息。请核对后重新确认。');
    return true;
  };

  const handleSuggest = async () => {
    const project = getVerdorClient().project;
    if (!project || !editingRepo || !canSuggest || suggesting || suggestingDesc || editSaving || hasDraft) return;
    const request = ++suggestionRequest.current;
    setSuggesting(true);
    setEditError(null);
    try {
      const result = await project.suggestRepoName(editingRepo.repoId);
      if (request !== suggestionRequest.current) return;
      const suggestedName = (result.suggestedName ?? '').trim();
      if (!suggestedName) {
        setEditError('未能获取有效的建议名称，请重试或手动填写。');
        return;
      }
      if (result.revision !== editingRepo.revision) {
        if (!await refreshAfterConflict(editingRepo, suggestedName)) {
          setEditError('请刷新项目库后重新获取建议。');
        }
        return;
      }
      setCandidate(suggestedName);
    } catch (err) {
      if (request === suggestionRequest.current) {
        setEditError(formatRepoAssistError(err, 'name'));
      }
    } finally {
      if (request === suggestionRequest.current) setSuggesting(false);
    }
  };

  const handleSuggestDescription = async () => {
    const project = getVerdorClient().project;
    if (
      !project?.suggestRepoDescription ||
      !editingRepo ||
      !allowDescription ||
      suggestingDesc ||
      suggesting ||
      editSaving
    ) {
      return;
    }
    const request = ++descSuggestReqRef.current;
    const targetRepoId = editingRepo.repoId;
    const hadPreviousDraft = Boolean(editDesc.trim());
    setSuggestingDesc(true);
    setEditError(null);
    setDescGenHint(null);
    try {
      const result = await project.suggestRepoDescription(targetRepoId);
      if (request !== descSuggestReqRef.current) return;
      const suggested = (result?.suggestedDescription ?? '').trim();
      if (!suggested) {
        setEditError('未找到可用于总结的 README 或项目说明，请手动填写。');
        return;
      }
      setEditDesc(suggested);
      setDescGenHint('已生成简介建议，核对后点击「保存变更」生效。');
      if (hadPreviousDraft) {
        pushToast('已生成项目简介草稿，核对后点击保存');
      }
    } catch (err) {
      if (request !== descSuggestReqRef.current) return;
      setEditError(formatRepoAssistError(err, 'description'));
    } finally {
      if (request === descSuggestReqRef.current) {
        setSuggestingDesc(false);
      }
    }
  };

  const handleApplyName = async () => {
    const project = getVerdorClient().project;
    const name = candidate?.trim();
    if (!project || !editingRepo || !canSuggest || !name || [...name].length > 48 || editSaving) return;
    setEditSaving(true);
    setEditError(null);
    try {
      const updated = await project.applyRepoName({
        repoId: editingRepo.repoId,
        expectedRevision: editingRepo.revision,
        displayName: name,
      });
      descSuggestReqRef.current += 1;
      setSuggestingDesc(false);
      setDescGenHint(null);
      setEditingRepo(null);
      pushToast(`项目已改名为「${updated.displayName}」`);
      void loadRegisteredRepos();
    } catch {
      if (!await refreshAfterConflict(editingRepo, name)) {
        setEditError('未能应用名称，请检查名称后重试。');
      }
    } finally {
      setEditSaving(false);
    }
  };

  const handleEditSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingRepo || editSaving || suggesting || suggestingDesc || candidate !== null) return;
    const trimmedPath = editPath.trim();
    const trimmedName = editName.trim();
    if (!trimmedPath) {
      setEditError('物理路径不能为空');
      return;
    }

    setEditSaving(true);
    setEditError(null);
    try {
      const updated = await updateRegisteredRepo({
        repoId: editingRepo.repoId,
        expectedRevision: editingRepo.revision,
        originRootPath: trimmedPath,
        displayName: trimmedName || editingRepo.displayName,
        description: editDesc.trim(),
        tags: parseRepoTagsInput(editTagsText),
        updateTags: true,
      });
      descSuggestReqRef.current += 1;
      setSuggestingDesc(false);
      setDescGenHint(null);
      setEditingRepo(null);
      pushToast(`已更新项目「${updated.displayName}」`);
    } catch (err) {
      if (!await refreshAfterConflict(editingRepo, null)) {
        setEditError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setEditSaving(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removingRepo || removing) return;
    const target = removingRepo;
    setRemoving(true);
    try {
      await unregisterRepo(target.repoId);
      setRemovingRepo(null);
      pushToast(`已从项目库移出「${target.displayName}」`);
    } catch (err) {
      pushToast(
        `移出项目失败：${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    } finally {
      setRemoving(false);
    }
  };

  return (
    <div data-slot="project-library-settings" className={cn('space-y-4', className)}>
      {/* 顶部说明与刷新操作 */}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-border bg-card p-4">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2 text-[14px] font-medium text-foreground">
            <FolderGit2 className="size-4 text-primary" strokeWidth={1.75} />
            <span>已授权项目文件夹</span>
          </div>
          <p className="text-[12.5px] leading-relaxed text-muted-foreground">
            仅此处添加的文件夹可供对话关联访问；未添加的本地目录不会对智能体开放。
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={loadingRepos || unsupported}
          onClick={() => void loadRegisteredRepos()}
        >
          <RefreshCw
            className={cn('size-3.5', loadingRepos && 'spin-slow')}
            strokeWidth={1.75}
          />
          <span>刷新</span>
        </Button>
      </div>

      {unsupported ? (
        <div
          role="status"
          data-slot="project-library-unsupported"
          className="flex items-start gap-2.5 rounded-lg border border-amber/35 bg-amber/8 p-4 text-[13px] text-foreground"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber" strokeWidth={1.75} />
          <div className="space-y-1">
            <div className="font-medium">当前连接的服务版本暂不支持多项目关联</div>
            <p className="text-[12.5px] text-muted-foreground">
              新建对话将自动使用单文件夹模式；升级本机服务后即可随时关联多个项目文件夹。
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* 添加新项目表单 */}
          <form
            onSubmit={(e) => void handleAddSubmit(e)}
            className="space-y-3 rounded-lg border border-border bg-card p-4"
            aria-label="添加项目文件夹"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-[13.5px] font-medium text-foreground">
                <FolderPlus className="size-4 text-primary" strokeWidth={1.75} />
                <span>添加项目文件夹</span>
              </h2>
              {!capabilities.canSelectLocalDir ? (
                <span className="text-[11.5px] text-muted-foreground">
                  网页端暂不支持本地浏览窗口，请直接输入目标设备上的文件夹路径
                </span>
              ) : null}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1 sm:col-span-2">
                <label
                  htmlFor="verdor-repo-path-input"
                  className="text-[12px] font-medium text-foreground"
                >
                  物理目录绝对路径
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="verdor-repo-path-input"
                    type="text"
                    value={originRootPath}
                    onChange={(e) => {
                      setOriginRootPath(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    placeholder="/Users/you/Projects/MyRepo"
                    disabled={submitting}
                    className="flex h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 font-mono text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus-visible:outline-none"
                  />
                  {capabilities.canSelectLocalDir ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={submitting}
                      onClick={() => void handlePickAddDirectory()}
                    >
                      <FolderOpen className="size-3.5" strokeWidth={1.75} />
                      <span>选择目录</span>
                    </Button>
                  ) : null}
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="verdor-repo-name-input"
                  className="text-[12px] font-medium text-foreground"
                >
                  显示名称（可选）
                </label>
                <input
                  id="verdor-repo-name-input"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="留空默认取末段目录名"
                  disabled={submitting}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus-visible:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="verdor-repo-tags-input"
                  className="text-[12px] font-medium text-foreground"
                >
                  标签（可选，逗号分隔）
                </label>
                <input
                  id="verdor-repo-tags-input"
                  type="text"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="backend, go, web"
                  disabled={submitting}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus-visible:outline-none"
                />
              </div>

              <div className="space-y-1 sm:col-span-2">
                <label
                  htmlFor="verdor-repo-desc-input"
                  className="text-[12px] font-medium text-foreground"
                >
                  简介（可选，帮助智能体了解项目职责）
                </label>
                <input
                  id="verdor-repo-desc-input"
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="例如：核心后端服务与接口层"
                  disabled={submitting}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus-visible:outline-none"
                />
                {allowDescription ? (
                  <div className="space-y-1 pt-1 text-[12px] text-muted-foreground">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-foreground">
                      <span className="relative inline-flex shrink-0 items-center justify-center">
                        <input
                          type="checkbox"
                          checked={generateDescription && !description.trim()}
                          disabled={submitting || Boolean(description.trim())}
                          onChange={(event) => setGenerateDescription(event.target.checked)}
                          aria-describedby="repo-description-disclosure"
                          className="peer sr-only"
                        />
                        <span
                          aria-hidden="true"
                          className="inline-flex size-4 items-center justify-center rounded-sm border border-input bg-background text-transparent tx-fast peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-hover:border-primary/60 peer-focus-visible:ring-2 peer-focus-visible:ring-ring/50 peer-disabled:opacity-50"
                        >
                          <Check className="size-3" strokeWidth={2.5} />
                        </span>
                      </span>
                      <span>自动生成描述</span>
                    </label>
                    <p id="repo-description-disclosure">
                      {description.trim() ? '已填写简介，不会自动生成。' :
                        `将把项目名称、标签和 README 开头发送给 ${model}，可能产生费用。`}
                    </p>
                  </div>
                ) : null}
              </div>
            </div>

            {formError ? (
              <div
                role="alert"
                data-slot="project-library-error"
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
              >
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
                <ErrorMessage error={formError} action="添加项目失败" />
              </div>
            ) : null}

            <div className="flex items-center justify-end">
              <Button type="submit" size="sm" disabled={!originRootPath.trim() || submitting}>
                {submitting ? (
                  <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} />
                ) : (
                  <FolderPlus className="size-3.5" strokeWidth={1.75} />
                )}
                <span>{submitting ? '校验并登记中…' : '登记至项目库'}</span>
              </Button>
            </div>
          </form>

          {/* 已登记项目列表 */}
          <section
            aria-label="已登记项目库清单"
            className="divide-y divide-border rounded-lg border border-border bg-card"
          >
            <div className="flex items-center justify-between px-4 py-2.5 text-[12.5px] text-muted-foreground">
              <span>
                已登记项目{' '}
                <span className="font-mono tabular text-foreground">{registeredRepos.length}</span>
              </span>
              {loadingRepos ? (
                <Loader2 className="size-3.5 spin-slow text-muted-foreground" strokeWidth={1.75} />
              ) : null}
            </div>

            {registeredRepos.length === 0 ? (
              <div className="px-4 py-8 text-center text-[13px] text-muted-foreground">
                尚未添加项目文件夹。在上方添加后，即可在对话中随时关联。
              </div>
            ) : (
              registeredRepos.map((repo) => (
                <div
                  key={repo.repoId}
                  data-slot="registered-repo-row"
                  data-repo-id={repo.repoId}
                  className="flex flex-wrap items-start justify-between gap-3 p-4"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[14px] font-medium text-foreground">
                        {repo.displayName}
                      </span>
                      {(repo.tags ?? []).map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
                        >
                          <Tag className="size-2.5" strokeWidth={1.75} />
                          <span>{tag}</span>
                        </span>
                      ))}
                    </div>

                    <div
                      className="truncate font-mono text-[12px] text-muted-foreground"
                      title={repo.originRootPath}
                    >
                      {repo.originRootPath}
                    </div>

                    {repo.description ? (
                      <p className="text-[12.5px] text-muted-foreground/90">{repo.description}</p>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-slot="registered-repo-edit-btn"
                      aria-label={`编辑或重定位 ${repo.displayName}`}
                      title="编辑信息或重定位物理路径"
                      onClick={() => handleOpenEdit(repo)}
                    >
                      <Pencil className="size-3.5" strokeWidth={1.75} />
                      <span>编辑 / 重定位</span>
                    </Button>

                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      aria-label={`移出项目库 ${repo.displayName}`}
                      title="从项目库移出"
                      onClick={() => setRemovingRepo(repo)}
                    >
                      <Trash2 className="size-3.5" strokeWidth={1.75} />
                      <span>移出</span>
                    </Button>
                  </div>
                </div>
              ))
            )}
          </section>
        </>
      )}

      {/* 编辑与路径重定位弹窗 */}
      <Dialog
        open={Boolean(editingRepo)}
        onOpenChange={(open) => {
          if (!open && (!editSaving || allowDismissWhileEditSaving)) {
            suggestionRequest.current += 1;
            descSuggestReqRef.current += 1;
            setSuggesting(false);
            setSuggestingDesc(false);
            setDescGenHint(null);
            setEditingRepo(null);
          }
        }}
      >
        <DialogContent className="z-[var(--z-modal)] max-w-lg">
          <DialogHeader>
            <DialogTitle>{candidate === null ? '编辑项目与重定位路径' : '确认项目名称'}</DialogTitle>
            <DialogDescription>
              {candidate === null ? '可更新项目名称、简介和标签，或在移动文件夹后修改路径。' :
                '只修改项目库中的显示名称，不会重命名文件夹或更改对话标题。'}
            </DialogDescription>
          </DialogHeader>

          {candidate !== null ? (
            <div className="space-y-3">
              <label className="block space-y-1 text-[13px] text-foreground">
                <span>原名：{editingRepo?.displayName} → 建议名称</span>
                <input
                  aria-label="建议名称"
                  value={candidate}
                  disabled={editSaving}
                  onChange={(event) => setCandidate(event.target.value)}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-foreground focus:border-primary focus-visible:outline-none"
                />
              </label>
              {!canSuggest || [...candidate.trim()].length > 48 || editError ? (
                <p role="alert" className="text-[12px] text-destructive">
                  {!canSuggest ? '名称建议已停用。' : [...candidate.trim()].length > 48
                    ? '名称不能超过 48 个字符。' : editError}
                </p>
              ) : null}
              <DialogFooter>
                <Button type="button" size="sm" variant="outline" disabled={editSaving}
                  onClick={() => { setCandidate(null); setEditError(null); }}>
                  取消
                </Button>
                <Button type="button" size="sm" onClick={() => void handleApplyName()}
                  disabled={editSaving || !canSuggest || !candidate.trim() || [...candidate.trim()].length > 48}>
                  {editSaving ? '正在应用…' : '应用名称'}
                </Button>
              </DialogFooter>
            </div>
          ) : (
          <form onSubmit={(e) => void handleEditSubmit(e)} className="space-y-3">
            {canSuggest ? (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-slot="edit-repo-suggest-name-btn"
                  disabled={editSaving || suggesting || suggestingDesc || Boolean(hasDraft)}
                  onClick={() => void handleSuggest()}
                >
                  {suggesting ? '正在获取建议…' : '建议名称'}
                </Button>
                <p className="text-[12px] text-muted-foreground">
                  {hasDraft ? '请先保存或撤销当前修改。' :
                    `将把已保存的名称、标签和简介发送给 ${model}，可能产生费用。`}
                </p>
              </div>
            ) : null}
            <fieldset disabled={suggesting} className="space-y-3">
            <div className="space-y-1">
              <label
                htmlFor="verdor-edit-repo-name"
                className="text-[12px] font-medium text-foreground"
              >
                显示名称
              </label>
              <input
                id="verdor-edit-repo-name"
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                disabled={editSaving}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-[12.5px] text-foreground focus:border-primary focus-visible:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="verdor-edit-repo-path"
                className="text-[12px] font-medium text-foreground"
              >
                物理目录绝对路径
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="verdor-edit-repo-path"
                  type="text"
                  value={editPath}
                  onChange={(e) => {
                    setEditPath(e.target.value);
                    if (editError) setEditError(null);
                  }}
                  disabled={editSaving}
                  className="flex h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 font-mono text-[12.5px] text-foreground focus:border-primary focus-visible:outline-none"
                />
                {capabilities.canSelectLocalDir ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={editSaving}
                    onClick={() => void handlePickEditDirectory()}
                  >
                    <FolderOpen className="size-3.5" strokeWidth={1.75} />
                    <span>重选</span>
                  </Button>
                ) : null}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="verdor-edit-repo-desc"
                  className="text-[12px] font-medium text-foreground"
                >
                  简介
                </label>
                {canSuggestDescription ? (
                  <button
                    type="button"
                    data-slot="edit-repo-suggest-desc-btn"
                    disabled={editSaving || suggesting || suggestingDesc}
                    onClick={() => void handleSuggestDescription()}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-medium text-primary tx-fast cursor-pointer hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {suggestingDesc ? (
                      <Loader2 className="size-3 spin-slow" strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <Sparkles className="size-3" strokeWidth={1.75} aria-hidden="true" />
                    )}
                    <span>{suggestingDesc ? '生成中…' : '自动生成'}</span>
                  </button>
                ) : null}
              </div>
              <input
                id="verdor-edit-repo-desc"
                data-slot="edit-repo-desc-input"
                type="text"
                value={editDesc}
                onChange={(e) => {
                  setEditDesc(e.target.value);
                  if (descGenHint) setDescGenHint(null);
                  if (editError) setEditError(null);
                }}
                disabled={editSaving || suggestingDesc}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-[12.5px] text-foreground focus:border-primary focus-visible:outline-none disabled:opacity-60"
              />
              {descGenHint ? (
                <p
                  data-slot="edit-repo-desc-hint"
                  className="text-[11.5px] text-muted-foreground"
                >
                  {descGenHint}
                </p>
              ) : null}
            </div>

            <div className="space-y-1">
              <label
                htmlFor="verdor-edit-repo-tags"
                className="text-[12px] font-medium text-foreground"
              >
                标签（逗号分隔）
              </label>
              <input
                id="verdor-edit-repo-tags"
                type="text"
                value={editTagsText}
                onChange={(e) => setEditTagsText(e.target.value)}
                disabled={editSaving}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-[12.5px] text-foreground focus:border-primary focus-visible:outline-none"
              />
            </div>

            </fieldset>
            {editError ? (
              <p role="alert" className="text-[12px] text-destructive">
                <ErrorMessage error={editError} action="修改项目失败" />
              </p>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={editSaving && !allowDismissWhileEditSaving}
                onClick={() => {
                  suggestionRequest.current += 1;
                  descSuggestReqRef.current += 1;
                  setSuggesting(false);
                  setSuggestingDesc(false);
                  setDescGenHint(null);
                  setEditingRepo(null);
                }}
              >
                <X className="size-3.5" strokeWidth={1.75} />
                <span>{editSaving && allowDismissWhileEditSaving ? '后台保存并关闭' : '取消'}</span>
              </Button>
              <Button type="submit" size="sm" disabled={editSaving || suggesting || suggestingDesc || !editPath.trim()}>
                {editSaving ? (
                  <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} />
                ) : (
                  <Check className="size-3.5" strokeWidth={1.75} />
                )}
                <span>{editSaving ? '保存中…' : '保存变更'}</span>
              </Button>
            </DialogFooter>
          </form>
          )}
        </DialogContent>
      </Dialog>

      {/* 移出项目库确认弹窗 */}
      <Dialog
        open={Boolean(removingRepo)}
        onOpenChange={(open) => {
          if (!open && (!removing || allowDismissWhileRemoving)) setRemovingRepo(null);
        }}
      >
        <DialogContent className="z-[var(--z-modal)] max-w-md">
          <DialogHeader>
            <DialogTitle>从项目库移出</DialogTitle>
            <DialogDescription>
              确认将「{removingRepo?.displayName}」移出已授权项目库吗？此操作不会删除磁盘上的原始代码仓库，也不会影响历史会话的消息与路径回放。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={removing && !allowDismissWhileRemoving}
              onClick={() => setRemovingRepo(null)}
            >
              {removing && allowDismissWhileRemoving ? '后台移出并关闭' : '取消'}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={removing}
              onClick={() => void handleConfirmRemove()}
            >
              <Trash2 className="size-3.5" strokeWidth={1.75} />
              <span>{removing ? '移出中…' : '确认移出'}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
ProjectLibrarySettings.displayName = 'ProjectLibrarySettings';
