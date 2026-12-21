/**
 * `[Renderer]` 「项目」板块项目库受控弹窗集合（添加项目文件夹 / 移出项目库确认，`design/0076`）。
 *
 * @remarks
 * - `AddProjectDialog`：双栖支持系统原生目录选择与手动绝对路径输入，采用 {@link TagChipsInput} 直添标签，
 *   支持平台高阶能力「自动生成描述」披露与可选「同时加入虚拟工作区」一步归组；
 * - `RemoveProjectDialog`：明确列出引用该项目的虚拟工作区，强调仅移出白名单绝不删本机文件。
 */

import * as React from 'react';
import { AlertTriangle, Check, FolderOpen, FolderPlus, Loader2 } from 'lucide-react';
import type {
  RegisteredRepo__Output,
  WorkspacePreset__Output,
} from '@shared/types/index';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { TagChipsInput } from '@/components/ui/tag-chips-input';
import { isProviderReady } from '@/lib/modelProviderUtils';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出属性契约
// ==============================

/** {@link AddProjectDialog} 组件输入属性。 */
export interface AddProjectDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** 现有项目库中已用过的标签池，用于快速建议。 */
  readonly existingTags: readonly string[];
  /** 可选直接加入的虚拟工作区列表。 */
  readonly workspaces: readonly WorkspacePreset__Output[];
  /** 登记成功后的可选回调（返回新登记项目）。 */
  readonly onCreated?: (repo: RegisteredRepo__Output) => void;
}

/** {@link RemoveProjectDialog} 组件输入属性。 */
export interface RemoveProjectDialogProps {
  readonly repo: RegisteredRepo__Output | null;
  readonly affectedWorkspaces: readonly WorkspacePreset__Output[];
  readonly onOpenChange: (open: boolean) => void;
  readonly onRemoved?: (repoId: string) => void;
}

// ==============================
// 导出添加项目弹窗
// ==============================

/**
 * `[Renderer]` 添加本地项目文件夹弹窗（支持直添标签与可选同时加入虚拟工作区）。
 */
export const AddProjectDialog: React.FC<AddProjectDialogProps> = ({
  open,
  onOpenChange,
  existingTags,
  workspaces,
  onCreated,
}) => {
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const nodeKey = activeNodeId || endpointAddress || 'default';

  const summary = useConnectionStore((s) =>
    s.configSummaryNodeId === nodeKey ? s.configSummary : null,
  );
  const refreshConfigSummary = useConnectionStore((s) => s.refreshConfigSummary);
  const registerRepo = useProjectStore((s) => s.registerRepo);
  const saveWorkspacePreset = useProjectStore((s) => s.saveWorkspacePreset);
  const loadWorkspacePresets = useProjectStore((s) => s.loadWorkspacePresets);
  const pushToast = useUiStore((s) => s.pushToast);

  const capabilities = getPlatformCapabilities();

  const bamboo = summary?.bambooCapabilities;
  const supportedCaps = summary?.supportedPlatformCapabilities ?? [];
  const provider = summary?.providers?.find((item) => item.providerId === bamboo?.providerId);
  const modelLabel =
    bamboo?.enabled &&
    bamboo.providerId &&
    bamboo.modelId &&
    provider &&
    isProviderReady(provider) &&
    provider.models?.some((item) => item.id === bamboo.modelId)
      ? `${provider.displayName || provider.providerId} · ${bamboo.modelId}`
      : null;
  const allowDescription = Boolean(
    modelLabel &&
      bamboo?.features?.project_description === true &&
      (supportedCaps.length === 0 || supportedCaps.includes('project_description')),
  );

  const [originRootPath, setOriginRootPath] = React.useState('');
  const [displayName, setDisplayName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [tags, setTags] = React.useState<string[]>([]);
  const [generateDescription, setGenerateDescription] = React.useState(true);
  const [joinWorkspaceIds, setJoinWorkspaceIds] = React.useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setOriginRootPath('');
    setDisplayName('');
    setDescription('');
    setTags([]);
    setGenerateDescription(true);
    setJoinWorkspaceIds(new Set());
    setFormError(null);
    setSubmitting(false);
    void refreshConfigSummary();
  }, [open, refreshConfigSummary]);

  const handlePickDirectory = async () => {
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

  const toggleWorkspace = (wsId: string) => {
    setJoinWorkspaceIds((prev) => {
      const next = new Set(prev);
      if (next.has(wsId)) next.delete(wsId);
      else next.add(wsId);
      return next;
    });
  };

  const handleSubmit = async (event: React.FormEvent) => {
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
        tags,
      });

      // 登记成功后依次将新项目加入用户勾选的虚拟工作区；部分失败绝不重复登记
      const targetWorkspaces = workspaces.filter((w) => joinWorkspaceIds.has(w.workspaceId));
      const joinedNames: string[] = [];
      const failedNames: string[] = [];

      for (const ws of targetWorkspaces) {
        if (ws.repoIds.includes(created.repoId)) {
          joinedNames.push(ws.name);
          continue;
        }
        try {
          await saveWorkspacePreset({
            workspaceId: ws.workspaceId,
            expectedRevision: ws.revision,
            name: ws.name,
            repoIds: [...ws.repoIds, created.repoId],
            description: ws.description,
            pinned: ws.pinned,
          });
          joinedNames.push(ws.name);
        } catch {
          failedNames.push(ws.name);
        }
      }

      if (failedNames.length > 0) {
        void loadWorkspacePresets();
        pushToast(
          `已添加「${created.displayName}」，但加入以下工作区失败（请重试）：${failedNames.join('、')}`,
          'warning',
        );
      } else if (joinedNames.length > 0) {
        pushToast(`已添加「${created.displayName}」并加入：${joinedNames.join('、')}`);
      } else if (created.descriptionPending) {
        pushToast(`已添加「${created.displayName}」，正在生成简介`);
      } else {
        pushToast(`已添加项目「${created.displayName}」`);
      }

      onCreated?.(created);
      onOpenChange(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!submitting) onOpenChange(next); }}>
      <DialogContent className="max-h-[calc(100vh-2rem)] max-w-[520px] overflow-y-auto">
        <form onSubmit={(e) => void handleSubmit(e)} className="min-w-0 space-y-4">
          <DialogHeader className="pr-8">
            <DialogTitle>添加项目文件夹</DialogTitle>
            <DialogDescription>
              登记后物理路径将锁定不可修改；系统会自动识别 .git 并在命中 GitHub 时拉取项目图标。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="verdor-add-repo-path"
                  className="text-[12px] font-medium text-foreground"
                >
                  物理目录绝对路径
                </label>
                {!capabilities.canSelectLocalDir ? (
                  <span className="text-[11px] text-muted-foreground">
                    网页端请直接输入目标设备上的文件夹绝对路径
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="verdor-add-repo-path"
                  type="text"
                  autoFocus
                  value={originRootPath}
                  onChange={(e) => {
                    setOriginRootPath(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="/Users/you/Projects/MyRepo"
                  disabled={submitting}
                  className="flex h-9 min-w-0 flex-1 select-text rounded-lg border border-input bg-background px-3 font-mono text-[12.5px] text-foreground placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus-visible:outline-none"
                />
                {capabilities.canSelectLocalDir ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={submitting}
                    onClick={() => void handlePickDirectory()}
                  >
                    <FolderOpen className="size-3.5" strokeWidth={1.75} />
                    <span>选择目录</span>
                  </Button>
                ) : null}
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="verdor-add-repo-name"
                className="text-[12px] font-medium text-foreground"
              >
                显示名称（可选）
              </label>
              <input
                id="verdor-add-repo-name"
                type="text"
                maxLength={48}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="留空默认取末段目录名"
                disabled={submitting}
                className="flex h-9 w-full select-text rounded-lg border border-input bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus-visible:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="verdor-add-repo-tags"
                className="text-[12px] font-medium text-foreground"
              >
                标签（可选，输入后按 Enter 直接添加）
              </label>
              <TagChipsInput
                inputId="verdor-add-repo-tags"
                value={tags}
                onChange={setTags}
                suggestions={existingTags}
                disabled={submitting}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="verdor-add-repo-desc"
                className="text-[12px] font-medium text-foreground"
              >
                简介（可选）
              </label>
              <input
                id="verdor-add-repo-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="例如：核心后端服务与接口层（也可在详情页一键生成）"
                disabled={submitting}
                className="flex h-9 w-full select-text rounded-lg border border-input bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus-visible:outline-none"
              />
              {allowDescription ? (
                <div className="space-y-1 pt-0.5 text-[11.5px] text-muted-foreground">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-foreground">
                    <span className="relative inline-flex shrink-0 items-center justify-center">
                      <input
                        type="checkbox"
                        checked={generateDescription && !description.trim()}
                        disabled={submitting || Boolean(description.trim())}
                        onChange={(event) => setGenerateDescription(event.target.checked)}
                        className="peer sr-only"
                      />
                      <span
                        aria-hidden="true"
                        className="inline-flex size-4 items-center justify-center rounded-sm border border-input bg-background text-transparent tx-fast peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-hover:border-primary/60 peer-disabled:opacity-50"
                      >
                        <Check className="size-3" strokeWidth={2.5} />
                      </span>
                    </span>
                    <span>登记后自动生成描述</span>
                  </label>
                  <p>
                    {description.trim()
                      ? '已填写简介，不会自动生成。'
                      : `将把项目名称、标签和 README 开头发送给 ${modelLabel}，可能产生费用。`}
                  </p>
                </div>
              ) : null}
            </div>

            {workspaces.length > 0 ? (
              <div className="space-y-1.5">
                <span className="block text-[12px] font-medium text-foreground">
                  同时加入虚拟工作区（可选）
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {workspaces.map((ws) => {
                    const active = joinWorkspaceIds.has(ws.workspaceId);
                    return (
                      <button
                        key={ws.workspaceId}
                        type="button"
                        disabled={submitting}
                        aria-pressed={active}
                        onClick={() => toggleWorkspace(ws.workspaceId)}
                        className={cn(
                          'inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-[12px] tx-fast',
                          active
                            ? 'border-primary bg-primary/12 font-medium text-primary'
                            : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
                        )}
                      >
                        <span>{active ? '✓' : '+'}</span>
                        <span className="max-w-[160px] truncate">{ws.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {formError ? (
              <div
                role="alert"
                data-slot="add-project-error"
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
              >
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
                <ErrorMessage error={formError} action="添加项目失败" />
              </div>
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
            <Button type="submit" size="sm" disabled={!originRootPath.trim() || submitting}>
              {submitting ? (
                <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} />
              ) : (
                <FolderPlus className="size-3.5" strokeWidth={1.75} />
              )}
              <span>{submitting ? '校验并添加中…' : '添加至项目库'}</span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
AddProjectDialog.displayName = 'AddProjectDialog';

// ==============================
// 导出移出项目确认弹窗
// ==============================

/**
 * `[Renderer]` 从项目库移出项目的二次确认弹窗（自动列出受影响工作区，绝不删除本机文件）。
 */
export const RemoveProjectDialog: React.FC<RemoveProjectDialogProps> = ({
  repo,
  affectedWorkspaces,
  onOpenChange,
  onRemoved,
}) => {
  const unregisterRepo = useProjectStore((s) => s.unregisterRepo);
  const pushToast = useUiStore((s) => s.pushToast);
  const [removing, setRemoving] = React.useState(false);

  const handleConfirm = async () => {
    if (!repo || removing) return;
    const target = repo;
    setRemoving(true);
    try {
      await unregisterRepo(target.repoId);
      onOpenChange(false);
      onRemoved?.(target.repoId);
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
    <Dialog
      open={Boolean(repo)}
      onOpenChange={(next) => {
        if (!next && !removing) onOpenChange(false);
      }}
    >
      <DialogContent className="max-w-[440px]">
        <DialogHeader>
          <DialogTitle>移出「{repo?.displayName}」？</DialogTitle>
          <DialogDescription>
            {affectedWorkspaces.length > 0
              ? `仅从项目库移出，不会删除本机文件夹；同时以下虚拟工作区将不再包含此项目：${affectedWorkspaces
                  .map((w) => w.name)
                  .join('、')}。`
              : '仅从项目库移出，不会删除本机文件夹；如需更换目录路径，移出后可按新位置重新添加。'}
          </DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={removing}
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={removing}
            onClick={() => void handleConfirm()}
          >
            {removing ? '移出中…' : '移出项目库'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
RemoveProjectDialog.displayName = 'RemoveProjectDialog';
