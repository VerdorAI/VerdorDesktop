/**
 * `[Renderer]` 「设置 → 项目库（`registered_repos`）」管理页组件。
 *
 * @remarks
 * 作为虚拟项目空间（`design/0016`）的唯一授权项目目录白名单池管理入口：
 * - 支持 Electron 原生目录选择与纯静态 Web 手动绝对路径输入的双栖诚实降级；
 * - 完整支持登记（`registerRepo`）、编辑与路径重定位（`updateRegisteredRepo`）及安全移出（`unregisterRepo`）；
 * - 清晰呈现 Daemon 返回的安全校验错误（如禁止登记 `~/.verdor/`、路径不存在或自环路径）；
 * - 当连接旧版未实现 `ProjectService` 的守护进程时，展示清晰的升级引导而不崩溃。
 */

import * as React from 'react';
import {
  AlertTriangle,
  Check,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  Loader2,
  Pencil,
  RefreshCw,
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
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useUiStore } from '@/stores/ui.store';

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
  const simulatedRuntime = useUiStore((s) => s.simulatedRuntime);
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

  const capabilities = React.useMemo(
    () => getPlatformCapabilities(simulatedRuntime ?? undefined),
    [simulatedRuntime],
  );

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
  const [editError, setEditError] = React.useState<string | null>(null);

  // 移出确认弹窗状态
  const [removingRepo, setRemovingRepo] = React.useState<RegisteredRepo__Output | null>(null);
  const [removing, setRemoving] = React.useState(false);

  React.useEffect(() => {
    void loadRegisteredRepos();
  }, [loadRegisteredRepos, nodeKey]);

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
      const created = await registerRepo({
        originRootPath: trimmedPath,
        ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
        tags: parseRepoTagsInput(tagsText),
      });
      setOriginRootPath('');
      setDisplayName('');
      setDescription('');
      setTagsText('');
      pushToast(`已登记项目「${created.displayName}」`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenEdit = (repo: RegisteredRepo__Output) => {
    setEditingRepo(repo);
    setEditPath(repo.originRootPath);
    setEditName(repo.displayName);
    setEditDesc(repo.description ?? '');
    setEditTagsText((repo.tags ?? []).join(', '));
    setEditError(null);
  };

  const handleEditSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingRepo || editSaving) return;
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
        originRootPath: trimmedPath,
        displayName: trimmedName || editingRepo.displayName,
        description: editDesc.trim(),
        tags: parseRepoTagsInput(editTagsText),
        updateTags: true,
      });
      setEditingRepo(null);
      pushToast(`已更新项目「${updated.displayName}」`);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : String(err));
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
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-card p-4">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2 text-[14px] font-medium text-foreground">
            <FolderGit2 className="size-4 text-primary" strokeWidth={1.75} />
            <span>已授权项目库白名单</span>
          </div>
          <p className="text-[12.5px] leading-relaxed text-muted-foreground">
            仅此处登记的本机目录允许挂载至虚拟项目空间或由 AI 发起审批申请；未登记的磁盘目录对 AI 完全不可见。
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
          className="flex items-start gap-2.5 rounded-xl border border-amber/35 bg-amber/8 p-4 text-[13px] text-foreground"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber" strokeWidth={1.75} />
          <div className="space-y-1">
            <div className="font-medium">当前连接的守护进程版本暂不支持虚拟项目库</div>
            <p className="text-[12.5px] text-muted-foreground">
              检测到守护进程未实现 <span className="font-mono">ProjectService</span>（UNIMPLEMENTED）。
              新建对话将自动回退为传统单目录选择流程，升级 VerdorDaemon 后即可启用 0 挂载直聊与多仓动态挂载。
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* 登记新项目表单 */}
          <form
            onSubmit={(e) => void handleAddSubmit(e)}
            className="space-y-3 rounded-xl border border-border bg-card p-4"
            aria-label="登记项目至项目库"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-[13.5px] font-medium text-foreground">
                <FolderPlus className="size-4 text-primary" strokeWidth={1.75} />
                <span>添加项目目录</span>
              </h2>
              {!capabilities.canSelectLocalDir ? (
                <span className="text-[11.5px] text-muted-foreground">
                  纯静态 Web 运行态 · 请手动输入守护进程宿主机绝对路径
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
                    className="flex h-9 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 font-mono text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus-visible:outline-none"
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
                  className="flex h-9 w-full rounded-lg border border-input bg-background px-3 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus-visible:outline-none"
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
                  placeholder="backend, go, daemon"
                  disabled={submitting}
                  className="flex h-9 w-full rounded-lg border border-input bg-background px-3 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus-visible:outline-none"
                />
              </div>

              <div className="space-y-1 sm:col-span-2">
                <label
                  htmlFor="verdor-repo-desc-input"
                  className="text-[12px] font-medium text-foreground"
                >
                  简介（可选，帮助 AI 了解仓库职责）
                </label>
                <input
                  id="verdor-repo-desc-input"
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="例如：Verdor 守护进程内核（Go + SQLite + gRPC）"
                  disabled={submitting}
                  className="flex h-9 w-full rounded-lg border border-input bg-background px-3 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus-visible:outline-none"
                />
              </div>
            </div>

            {formError ? (
              <div
                role="alert"
                data-slot="project-library-error"
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
              >
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
                <span className="min-w-0 flex-1 break-words">{formError}</span>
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
            className="divide-y divide-border rounded-xl border border-border bg-card"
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
                暂无已登记项目。在上方添加本机项目目录后，即可在对话顶栏随时勾选挂载或让 AI 审批挂载。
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
                          className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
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
          if (!open && !editSaving) setEditingRepo(null);
        }}
      >
        <DialogContent className="z-[var(--z-modal)] max-w-lg">
          <DialogHeader>
            <DialogTitle>编辑项目与重定位路径</DialogTitle>
            <DialogDescription>
              当本机仓库目录发生迁移时，可在此重定位物理路径并更新项目名称、简介或标签。
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={(e) => void handleEditSubmit(e)} className="space-y-3">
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
                className="flex h-9 w-full rounded-lg border border-input bg-background px-3 text-[12.5px] text-foreground focus:border-primary focus-visible:outline-none"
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
                  className="flex h-9 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 font-mono text-[12.5px] text-foreground focus:border-primary focus-visible:outline-none"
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
              <label
                htmlFor="verdor-edit-repo-desc"
                className="text-[12px] font-medium text-foreground"
              >
                简介
              </label>
              <input
                id="verdor-edit-repo-desc"
                type="text"
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                disabled={editSaving}
                className="flex h-9 w-full rounded-lg border border-input bg-background px-3 text-[12.5px] text-foreground focus:border-primary focus-visible:outline-none"
              />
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
                className="flex h-9 w-full rounded-lg border border-input bg-background px-3 text-[12.5px] text-foreground focus:border-primary focus-visible:outline-none"
              />
            </div>

            {editError ? (
              <p role="alert" className="text-[12px] text-destructive">
                {editError}
              </p>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={editSaving}
                onClick={() => setEditingRepo(null)}
              >
                <X className="size-3.5" strokeWidth={1.75} />
                <span>取消</span>
              </Button>
              <Button type="submit" size="sm" disabled={editSaving || !editPath.trim()}>
                {editSaving ? (
                  <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} />
                ) : (
                  <Check className="size-3.5" strokeWidth={1.75} />
                )}
                <span>{editSaving ? '保存中…' : '保存变更'}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 移出项目库确认弹窗 */}
      <Dialog
        open={Boolean(removingRepo)}
        onOpenChange={(open) => {
          if (!open && !removing) setRemovingRepo(null);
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
              disabled={removing}
              onClick={() => setRemovingRepo(null)}
            >
              取消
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
