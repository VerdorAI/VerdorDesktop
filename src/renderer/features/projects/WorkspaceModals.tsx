/**
 * `[Renderer]` 项目管理画板受控模态弹窗集合（新建工作区 / 管理项目 / 编辑与删除工作区 / 新建独立目录）。
 *
 * @remarks
 * 全部基于 `@/components/ui/dialog`（`@base-ui/react/dialog`）实现，自动遵循单层 `Escape` 退栈与无障碍标题绑定。
 */

import * as React from 'react';
import { Check, FolderOpen, FolderPlus, Loader2, Search } from 'lucide-react';
import type {
  RegisteredRepo__Output,
  WorkspacePreset__Output,
} from '@shared/types/index';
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
import { presentError } from '@/lib/presentError';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useProjectStore } from '@/stores/project.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出弹窗组件属性契约
// ==============================

/** 新建工作区弹窗属性。 */
export interface CreateWorkspaceDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly registeredRepos: readonly RegisteredRepo__Output[];
  /** 可选预选项目 ID（如从单项目详情页点击「新建工作区并加入」时预勾选）。 */
  readonly initialRepoIds?: readonly string[];
  readonly onSubmit: (payload: {
    readonly name: string;
    readonly description: string;
    readonly repoIds: string[];
  }) => Promise<void>;
}

/** 管理工作区关联项目弹窗属性。 */
export interface ManageWorkspaceReposDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly workspace: WorkspacePreset__Output | null;
  readonly registeredRepos: readonly RegisteredRepo__Output[];
  readonly onSubmit: (repoIds: string[]) => Promise<void>;
}

/** 编辑或删除工作区弹窗属性。 */
export interface EditWorkspaceDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly workspace: WorkspacePreset__Output | null;
  readonly initialDescription: string;
  readonly onSave: (payload: {
    readonly name: string;
    readonly description: string;
  }) => Promise<void>;
  readonly onDelete: () => Promise<void>;
}

/** 为单项目新建独立工作目录弹窗属性。 */
export interface CreateWorkdirDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly repo: RegisteredRepo__Output | null;
  readonly onSubmit: (payload: {
    readonly branch: string;
    readonly baseRef?: string;
  }) => Promise<void>;
}

// ==============================
// 私有项目多选清单辅助
// ==============================

interface RepoMultiSelectListProps {
  readonly repos: readonly RegisteredRepo__Output[];
  readonly selectedIds: ReadonlySet<string>;
  readonly onToggle: (repoId: string) => void;
  /** 原位登记新本地项目成功后的回调（自动勾选并置顶可见）。 */
  readonly onRepoRegistered?: (repo: RegisteredRepo__Output) => void;
  readonly emptyText?: string;
}

const RepoMultiSelectList: React.FC<RepoMultiSelectListProps> = ({
  repos,
  selectedIds,
  onToggle,
  onRepoRegistered,
  emptyText = '还没有已授权项目文件夹，可直接点击上方「添加本地项目」原位入库。',
}) => {
  const registerRepo = useProjectStore((s) => s.registerRepo);
  const pushToast = useUiStore((s) => s.pushToast);
  const capabilities = getPlatformCapabilities();

  const [query, setQuery] = React.useState('');
  const [inlineAddOpen, setInlineAddOpen] = React.useState(false);
  const [inlinePath, setInlinePath] = React.useState('');
  const [inlineName, setInlineName] = React.useState('');
  const [inlineBusy, setInlineBusy] = React.useState(false);
  const [inlineError, setInlineError] = React.useState<string | null>(null);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return repos;
    return repos.filter(
      (repo) =>
        repo.displayName.toLowerCase().includes(q) ||
        repo.originRootPath.toLowerCase().includes(q) ||
        (repo.description ?? '').toLowerCase().includes(q),
    );
  }, [query, repos]);

  const handlePickInlineDir = async () => {
    setInlineError(null);
    if (!capabilities.canSelectLocalDir) return;
    try {
      const picked = await getVerdorClient().selectDirectory();
      if (picked) {
        setInlinePath(picked);
        if (!inlineName.trim()) {
          const base = picked.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '';
          if (base) setInlineName(base);
        }
      }
    } catch (err) {
      setInlineError(presentError(err).message || '选择目录失败');
    }
  };

  const handleConfirmInlineAdd = async () => {
    const trimmedPath = inlinePath.trim();
    if (!trimmedPath || inlineBusy) return;
    setInlineBusy(true);
    setInlineError(null);
    try {
      const created = await registerRepo({
        originRootPath: trimmedPath,
        ...(inlineName.trim() ? { displayName: inlineName.trim() } : {}),
      });
      setInlinePath('');
      setInlineName('');
      setInlineAddOpen(false);
      onRepoRegistered?.(created);
      pushToast(`已添加「${created.displayName}」至项目库并自动勾选`);
    } catch (err) {
      setInlineError(presentError(err).message || '添加本地项目失败');
    } finally {
      setInlineBusy(false);
    }
  };

  return (
    <div className="min-w-0 space-y-2">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="font-mono text-[11px] text-muted-foreground">
          已选 {selectedIds.size} 项
        </span>
        <button
          type="button"
          data-slot="workspace-modal-inline-add-toggle"
          onClick={() => {
            setInlineAddOpen((v) => !v);
            setInlineError(null);
          }}
          className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-[12px] font-medium text-primary tx-fast hover:bg-primary/10"
        >
          <FolderPlus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          <span>{inlineAddOpen ? '收起添加' : '添加本地项目…'}</span>
        </button>
      </div>

      {inlineAddOpen ? (
        <div
          data-slot="workspace-modal-inline-add-form"
          className="min-w-0 space-y-2 rounded-lg border border-primary/40 bg-primary/6 p-3"
        >
          <div className="text-[12px] font-medium text-foreground">
            原位授权新本地目录并自动勾选
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={inlinePath}
              disabled={inlineBusy}
              onChange={(e) => {
                setInlinePath(e.target.value);
                if (inlineError) setInlineError(null);
              }}
              placeholder="/Users/you/Projects/NewRepo"
              aria-label="新本地项目路径"
              className="h-8 min-w-0 flex-1 select-text rounded-md border border-input bg-background px-2.5 font-mono text-[12px] text-foreground placeholder:text-muted-foreground/75 tx-fast focus:border-primary focus-visible:outline-none"
            />
            {capabilities.canSelectLocalDir ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={inlineBusy}
                onClick={() => void handlePickInlineDir()}
                className="h-8 shrink-0 bg-background px-2.5 text-[12px]"
              >
                <FolderOpen className="size-3.5" strokeWidth={1.75} />
                <span>选择目录</span>
              </Button>
            ) : null}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={inlineName}
              disabled={inlineBusy}
              maxLength={48}
              onChange={(e) => setInlineName(e.target.value)}
              placeholder="显示名称（可选，留空取目录名）"
              aria-label="新本地项目名称"
              className="h-8 min-w-0 flex-1 select-text rounded-md border border-input bg-background px-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/75 tx-fast focus:border-primary focus-visible:outline-none"
            />
            <Button
              type="button"
              size="sm"
              data-slot="workspace-modal-inline-add-confirm"
              disabled={!inlinePath.trim() || inlineBusy}
              onClick={() => void handleConfirmInlineAdd()}
              className="h-8 shrink-0 px-3 text-[12px]"
            >
              {inlineBusy ? <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} /> : null}
              <span>{inlineBusy ? '入库中…' : '入库并勾选'}</span>
            </Button>
          </div>
          {inlineError ? (
            <p role="alert" className="text-[11.5px] text-destructive">
              {inlineError}
            </p>
          ) : null}
        </div>
      ) : null}

      {repos.length === 0 ? (
        <div className="rounded-lg border border-border/70 bg-muted/30 px-3.5 py-5 text-center text-[12.5px] text-muted-foreground">
          {emptyText}
        </div>
      ) : (
        <>
          {repos.length > 5 ? (
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="筛选已登记项目…"
                aria-label="筛选已登记项目"
                className="h-8 w-full select-text rounded-md border border-input bg-background pl-8 pr-3 text-[12.5px] text-foreground placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none"
              />
            </div>
          ) : null}

          <div className="max-h-[260px] min-w-0 space-y-1.5 overflow-x-hidden overflow-y-auto pr-0.5">
            {filtered.length === 0 ? (
              <div className="py-5 text-center text-[12px] text-muted-foreground">
                未匹配到相关项目
              </div>
            ) : (
              filtered.map((repo) => {
                const checked = selectedIds.has(repo.repoId);
                return (
                  <button
                    key={repo.repoId}
                    type="button"
                    data-slot="workspace-repo-pick-row"
                    aria-pressed={checked}
                    onClick={() => onToggle(repo.repoId)}
                    className={cn(
                      'flex w-full min-w-0 cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left tx-fast',
                      checked
                        ? 'border-primary/50 bg-primary/8'
                        : 'border-border bg-card hover:bg-accent/60',
                    )}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className={cn(
                          'flex size-4 shrink-0 items-center justify-center rounded-sm border tx-fast',
                          checked
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-input bg-background',
                        )}
                      >
                        {checked ? <Check className="size-3" strokeWidth={2.5} /> : null}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium text-foreground">
                          {repo.displayName}
                        </div>
                        <div className="truncate font-mono text-[11px] text-muted-foreground">
                          {repo.description || repo.originRootPath}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );
};

// ==============================
// 导出业务弹窗组件
// ==============================

/**
 * `[Renderer]` 新建虚拟工作区弹窗（支持 0 项目先建草稿，随时在画板内增减）。
 */
export const CreateWorkspaceDialog: React.FC<CreateWorkspaceDialogProps> = ({
  open,
  onOpenChange,
  registeredRepos,
  initialRepoIds,
  onSubmit,
}) => {
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const wasOpenRef = React.useRef(false);

  // 仅在弹窗从关闭切至打开瞬间初始化草稿，避免打开期间父组件因原位登记重渲染而冲掉用户已勾选项目
  React.useEffect(() => {
    if (open && !wasOpenRef.current) {
      setName('');
      setDescription('');
      setSelectedIds(new Set(initialRepoIds ?? []));
      setError(null);
      setSubmitting(false);
    }
    wasOpenRef.current = open;
  }, [initialRepoIds, open]);

  const handleToggle = React.useCallback((repoId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(repoId)) next.delete(repoId);
      else next.add(repoId);
      return next;
    });
  }, []);

  const handleConfirm = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('请输入工作区名称');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const orderedIds = registeredRepos
        .filter((r) => selectedIds.has(r.repoId))
        .map((r) => r.repoId);
      const orderedSet = new Set(orderedIds);
      for (const id of selectedIds) {
        if (!orderedSet.has(id)) orderedIds.push(id);
      }
      await onSubmit({
        name: trimmedName,
        description: description.trim(),
        repoIds: orderedIds,
      });
      onOpenChange(false);
    } catch (err) {
      const msg = presentError(err).message;
      if (/repo_ids is required/i.test(msg)) {
        setError('当前连接的服务版本暂不支持空工作区，请先选择至少 1 个项目');
      } else {
        setError(msg || '创建工作区失败');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100vh-2rem)] max-w-[480px] overflow-y-auto">
        <form onSubmit={(e) => void handleConfirm(e)} className="min-w-0 space-y-4">
          <DialogHeader className="pr-8">
            <DialogTitle>新建工作区</DialogTitle>
            <DialogDescription>
              可先建空草稿工作区，随时在画板内增减项目。
            </DialogDescription>
          </DialogHeader>

          <div className="min-w-0 space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="create-ws-name"
                className="block text-[12px] font-medium text-foreground"
              >
                名称
              </label>
              <input
                id="create-ws-name"
                type="text"
                autoFocus
                maxLength={64}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：桌面端联调"
                className="h-9 w-full select-text rounded-lg border border-input bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="create-ws-desc"
                className="block text-[12px] font-medium text-foreground"
              >
                备注（可选）
              </label>
              <input
                id="create-ws-desc"
                type="text"
                maxLength={200}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="一句话说明这个工作区的目标"
                className="h-9 w-full select-text rounded-lg border border-input bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-[12px] font-medium text-foreground">关联项目（可选）</span>
              <RepoMultiSelectList
                repos={registeredRepos}
                selectedIds={selectedIds}
                onToggle={handleToggle}
                onRepoRegistered={(created) =>
                  setSelectedIds((prev) => new Set([...prev, created.repoId]))
                }
              />
            </div>

            {error ? (
              <p role="alert" className="text-[12px] text-destructive">
                {error}
              </p>
            ) : null}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button type="submit" size="sm" disabled={submitting || !name.trim()}>
              {submitting ? '创建中…' : '创建'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
CreateWorkspaceDialog.displayName = 'CreateWorkspaceDialog';

/**
 * `[Renderer]` 管理当前工作区关联项目弹窗。
 */
export const ManageWorkspaceReposDialog: React.FC<ManageWorkspaceReposDialogProps> = ({
  open,
  onOpenChange,
  workspace,
  registeredRepos,
  onSubmit,
}) => {
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const initKeyRef = React.useRef<string | null>(null);

  // 仅在弹窗打开或切换目标工作区时初始化勾选集，避免原位登记刷新期间重置未保存勾选
  React.useEffect(() => {
    if (!open || !workspace) {
      initKeyRef.current = null;
      return;
    }
    if (initKeyRef.current !== workspace.workspaceId) {
      initKeyRef.current = workspace.workspaceId;
      setSelectedIds(new Set(workspace.repoIds));
      setError(null);
      setSubmitting(false);
    }
  }, [open, workspace]);

  const handleToggle = React.useCallback((repoId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(repoId)) next.delete(repoId);
      else next.add(repoId);
      return next;
    });
  }, []);

  const handleSave = async () => {
    if (!workspace) return;
    setSubmitting(true);
    setError(null);
    try {
      // 尽量保持已有成员原序，新勾选成员追加在后
      const preserved = workspace.repoIds.filter((id) => selectedIds.has(id));
      const preservedSet = new Set(preserved);
      const added = registeredRepos
        .filter((r) => selectedIds.has(r.repoId) && !preservedSet.has(r.repoId))
        .map((r) => r.repoId);
      const addedSet = new Set(added);
      for (const id of selectedIds) {
        if (!preservedSet.has(id) && !addedSet.has(id)) {
          added.push(id);
        }
      }
      await onSubmit([...preserved, ...added]);
      onOpenChange(false);
    } catch (err) {
      const msg = presentError(err).message;
      if (/repo_ids is required/i.test(msg)) {
        setError('当前连接的服务版本暂不支持空工作区，请保留至少 1 个项目');
      } else {
        setError(msg || '保存项目失败');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100vh-2rem)] max-w-[480px] overflow-y-auto">
        <DialogHeader className="pr-8">
          <DialogTitle>管理工作区项目</DialogTitle>
          <DialogDescription>
            从已有项目库勾选，或直接原位添加新的本地文件夹入库并加入；增减不会改动本机文件。
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-3 py-1">
          <RepoMultiSelectList
            repos={registeredRepos}
            selectedIds={selectedIds}
            onToggle={handleToggle}
            onRepoRegistered={(created) =>
              setSelectedIds((prev) => new Set([...prev, created.repoId]))
            }
          />
          {error ? (
            <p role="alert" className="text-[12px] text-destructive">
              {error}
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button type="button" size="sm" disabled={submitting} onClick={() => void handleSave()}>
            {submitting ? '保存中…' : `保存（${selectedIds.size}）`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
ManageWorkspaceReposDialog.displayName = 'ManageWorkspaceReposDialog';

/**
 * `[Renderer]` 编辑工作区名称/备注及删除工作区弹窗。
 */
export const EditWorkspaceDialog: React.FC<EditWorkspaceDialogProps> = ({
  open,
  onOpenChange,
  workspace,
  initialDescription,
  onSave,
  onDelete,
}) => {
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open && workspace) {
      setName(workspace.name);
      setDescription(initialDescription);
      setConfirmDelete(false);
      setError(null);
      setSubmitting(false);
    }
  }, [open, workspace, initialDescription]);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('请输入工作区名称');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSave({ name: trimmed, description: description.trim() });
      onOpenChange(false);
    } catch (err) {
      setError(presentError(err).message || '更新工作区失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await onDelete();
      onOpenChange(false);
    } catch (err) {
      setError(presentError(err).message || '删除工作区失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100vh-2rem)] max-w-[440px] overflow-y-auto">
        <form onSubmit={(e) => void handleSave(e)} className="min-w-0 space-y-4">
          <DialogHeader className="pr-8">
            <DialogTitle>编辑工作区</DialogTitle>
            <DialogDescription>修改名称或备注，不影响既有对话与本机文件夹。</DialogDescription>
          </DialogHeader>

          <div className="min-w-0 space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="edit-ws-name"
                className="block text-[12px] font-medium text-foreground"
              >
                名称
              </label>
              <input
                id="edit-ws-name"
                type="text"
                maxLength={64}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-9 w-full select-text rounded-lg border border-input bg-background px-3 text-[13px] text-foreground tx-fast focus:border-primary focus-visible:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="edit-ws-desc"
                className="block text-[12px] font-medium text-foreground"
              >
                备注
              </label>
              <input
                id="edit-ws-desc"
                type="text"
                maxLength={200}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="一句话说明这个工作区的目标"
                className="h-9 w-full select-text rounded-lg border border-input bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none"
              />
            </div>

            {confirmDelete ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12px]">
                <p className="font-medium text-destructive">
                  确认删除「{workspace?.name}」？
                </p>
                <p className="mt-1 text-muted-foreground">
                  仅移除此工作区组合，本机项目文件夹与历史对话均会完整保留。
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={submitting}
                    onClick={() => void handleDelete()}
                  >
                    {submitting ? '删除中…' : '确认删除'}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={submitting}
                    onClick={() => setConfirmDelete(false)}
                  >
                    取消
                  </Button>
                </div>
              </div>
            ) : null}

            {error ? (
              <p role="alert" className="text-[12px] text-destructive">
                {error}
              </p>
            ) : null}
          </div>

          <DialogFooter className="sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={submitting || confirmDelete}
              onClick={() => setConfirmDelete(true)}
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              删除工作区
            </Button>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={submitting}
                onClick={() => onOpenChange(false)}
              >
                取消
              </Button>
              <Button type="submit" size="sm" disabled={submitting || !name.trim()}>
                {submitting ? '保存中…' : '保存'}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
EditWorkspaceDialog.displayName = 'EditWorkspaceDialog';

/**
 * `[Renderer]` 为单项目新建独立工作目录弹窗。
 */
export const CreateWorkdirDialog: React.FC<CreateWorkdirDialogProps> = ({
  open,
  onOpenChange,
  repo,
  onSubmit,
}) => {
  const [branch, setBranch] = React.useState('');
  const [baseRef, setBaseRef] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setBranch('');
      setBaseRef('');
      setError(null);
      setSubmitting(false);
    }
  }, [open]);

  const handleConfirm = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedBranch = branch.trim();
    if (!trimmedBranch) {
      setError('请输入新分支名称');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        branch: trimmedBranch,
        baseRef: baseRef.trim() || undefined,
      });
      onOpenChange(false);
    } catch (err) {
      setError(presentError(err).message || '新建独立工作目录失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100vh-2rem)] max-w-[420px] overflow-y-auto">
        <form onSubmit={(e) => void handleConfirm(e)} className="min-w-0 space-y-4">
          <DialogHeader className="pr-8">
            <DialogTitle>新建独立工作目录</DialogTitle>
            <DialogDescription>
              为「{repo?.displayName}」创建独立分支目录，可与主目录并行开发、免重启切换。
            </DialogDescription>
          </DialogHeader>

          <div className="min-w-0 space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="create-wd-branch"
                className="block text-[12px] font-medium text-foreground"
              >
                新分支名称
              </label>
              <input
                id="create-wd-branch"
                type="text"
                autoFocus
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="例如：feat/workspace-canvas"
                className="h-9 w-full select-text rounded-lg border border-input bg-background px-3 font-mono text-[12.5px] text-foreground placeholder:font-sans placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="create-wd-base"
                className="block text-[12px] font-medium text-foreground"
              >
                起始分支（可选，留空默认当前分支）
              </label>
              <input
                id="create-wd-base"
                type="text"
                value={baseRef}
                onChange={(e) => setBaseRef(e.target.value)}
                placeholder="例如：main"
                className="h-9 w-full select-text rounded-lg border border-input bg-background px-3 font-mono text-[12.5px] text-foreground placeholder:font-sans placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none"
              />
            </div>

            {error ? (
              <p role="alert" className="text-[12px] text-destructive">
                {error}
              </p>
            ) : null}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button type="submit" size="sm" disabled={submitting || !branch.trim()}>
              {submitting ? '创建中…' : '创建目录'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
CreateWorkdirDialog.displayName = 'CreateWorkdirDialog';
