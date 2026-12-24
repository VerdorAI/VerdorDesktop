/**
 * `[Renderer]` 「项目」板块项目库受控弹窗集合（添加项目文件夹 / 移出项目库确认，`design/0076`、`design/0082`）。
 *
 * @remarks
 * - `AddProjectDialog`：双栖支持系统原生目录选择与手动绝对路径输入，采用共享原语 {@link UnifiedTagPicker} 绑定全局标签，
 *   支持平台高阶能力「自动生成描述」披露与可选「同时加入虚拟工作区」一步归组；
 * - `RemoveProjectDialog`：明确列出引用该项目的虚拟工作区，强调仅移出白名单绝不删本机文件。
 */

import * as React from 'react';
import { useRouter } from '@tanstack/react-router';
import { AlertTriangle, Check, FolderOpen, FolderPlus, Loader2 } from 'lucide-react';
import {
  ERROR_REASONS,
  extractStructuredErrorInfo,
  type RegisteredRepo__Output,
  type WorkspacePreset__Output,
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
import { UnifiedTagPicker } from '@/components/ui/unified-tag-picker';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { isProviderReady } from '@/lib/modelProviderUtils';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceCanvasStore } from '@/stores/workspace-canvas.store';

// ==============================
// 导出属性契约与私有路由辅助
// ==============================

function useSafeRouter() {
  try {
    return useRouter({ warn: false });
  } catch {
    return undefined;
  }
}

/** {@link AddProjectDialog} 组件输入属性。 */
export interface AddProjectDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** 兼容保留的既有字符串标签池（升级全局标签库后可选）。 */
  readonly existingTags?: readonly string[];
  /** 可选直接加入的虚拟工作区列表。 */
  readonly workspaces: readonly WorkspacePreset__Output[];
  /** 登记成功后的可选回调（返回新登记项目）。 */
  readonly onCreated?: (repo: RegisteredRepo__Output) => void;
  /** 可选点击「管理全部标签 ↗」跳转至「标签管理」的回调。 */
  readonly onManageAllTags?: () => void;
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
  workspaces,
  onCreated,
  onManageAllTags,
}) => {
  const router = useSafeRouter();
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
  const tagDefinitions = useSessionStore((s) => s.tagDefinitions);
  const loadTagDefinitions = useSessionStore((s) => s.loadTagDefinitions);
  const upsertTagDefinition = useSessionStore((s) => s.upsertTagDefinition);
  const setLastProjectsView = useWorkspaceCanvasStore((s) => s.setLastProjectsView);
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

  const { t, i18n } = useAppTranslation(['projects', 'errors']);
  const [originRootPath, setOriginRootPath] = React.useState('');
  const [displayName, setDisplayName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [selectedTagIds, setSelectedTagIds] = React.useState<string[]>([]);
  const [generateDescription, setGenerateDescription] = React.useState(true);
  const [joinWorkspaceIds, setJoinWorkspaceIds] = React.useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<unknown>(null);

  const presentedError = React.useMemo(
    () => (formError ? presentError(formError) : null),
    [formError, i18n.language],
  );
  const pathFieldError = React.useMemo(() => {
    const fieldErr =
      presentedError?.fieldErrors?.origin_root_path ?? presentedError?.fieldErrors?.path;
    if (fieldErr) return fieldErr;
    const r = presentedError?.reason;
    if (
      r === ERROR_REASONS.PROJECT_PATH_CONTAINS_VERDOR_ROOT ||
      r === ERROR_REASONS.PROJECT_PATH_INSIDE_VERDOR_ROOT ||
      r === ERROR_REASONS.PROJECT_PATH_NOT_FOUND ||
      r === ERROR_REASONS.PROJECT_PATH_NOT_DIRECTORY ||
      r === ERROR_REASONS.PROJECT_PATH_SYMLINK_FORBIDDEN ||
      r === ERROR_REASONS.PROJECT_PATH_IMMUTABLE ||
      r === ERROR_REASONS.PROJECT_NOT_GIT_REPO ||
      r === ERROR_REASONS.PROJECT_REPO_ALREADY_EXISTS
    ) {
      return presentedError?.message ?? null;
    }
    return null;
  }, [presentedError]);
  const nameFieldError = React.useMemo(() => {
    const fieldErr = presentedError?.fieldErrors?.display_name;
    if (fieldErr) return fieldErr;
    if (presentedError?.reason === ERROR_REASONS.PROJECT_DISPLAY_NAME_REQUIRED) {
      return presentedError.message;
    }
    return null;
  }, [presentedError]);

  React.useEffect(() => {
    if (!open) return;
    setOriginRootPath('');
    setDisplayName('');
    setDescription('');
    setSelectedTagIds([]);
    setGenerateDescription(true);
    setJoinWorkspaceIds(new Set());
    setFormError(null);
    setSubmitting(false);
    void refreshConfigSummary();
    void loadTagDefinitions();
  }, [loadTagDefinitions, open, refreshConfigSummary]);

  const handleManageAllTags = React.useCallback(() => {
    onOpenChange(false);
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
  }, [activeNodeId, nodeKey, onManageAllTags, onOpenChange, router, setLastProjectsView]);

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
      setFormError(err);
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
      const defNameById = new Map<string, string>();
      for (const def of tagDefinitions) {
        if (def.tagId && def.name) defNameById.set(def.tagId, def.name);
      }
      const selectedTagNames = selectedTagIds
        .map((id) => defNameById.get(id)?.trim() ?? '')
        .filter(Boolean);

      const requestDescription = allowDescription && generateDescription && !description.trim();
      const created = await registerRepo({
        ...(requestDescription ? { generateDescription: true } : {}),
        originRootPath: trimmedPath,
        ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(selectedTagIds.length > 0 ? { tagIds: selectedTagIds } : {}),
        tags: selectedTagNames,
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
          t('libraryModals.addedJoinPartialFailToast', {
            name: created.displayName,
            workspaces: failedNames.join(t('common.listSeparator')),
          }),
          'warning',
        );
      } else if (joinedNames.length > 0) {
        pushToast(
          t('libraryModals.addedAndJoinedToast', {
            name: created.displayName,
            workspaces: joinedNames.join(t('common.listSeparator')),
          }),
        );
      } else if (created.descriptionPending) {
        pushToast(t('libraryModals.addedGeneratingDescToast', { name: created.displayName }));
      } else {
        pushToast(t('libraryModals.addedProjectToast', { name: created.displayName }));
      }

      onCreated?.(created);
      onOpenChange(false);
    } catch (err) {
      setFormError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!submitting) onOpenChange(next); }}>
      <DialogContent className="max-h-[calc(100vh-2rem)] max-w-[520px] overflow-y-auto">
        <form onSubmit={(e) => void handleSubmit(e)} className="min-w-0 space-y-4">
          <DialogHeader className="pr-8">
            <DialogTitle>{t('libraryModals.addTitle')}</DialogTitle>
            <DialogDescription>
              {t('libraryModals.addDesc')}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="verdor-add-repo-path"
                  className="text-[12px] font-medium text-foreground"
                >
                  {t('libraryModals.pathLabel')}
                </label>
                {!capabilities.canSelectLocalDir ? (
                  <span className="text-[11px] text-muted-foreground">
                    {t('libraryModals.webPathHint')}
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="verdor-add-repo-path"
                  type="text"
                  autoFocus
                  value={originRootPath}
                  aria-invalid={Boolean(pathFieldError) || undefined}
                  aria-describedby={pathFieldError ? 'verdor-add-repo-path-error' : undefined}
                  data-field-error={pathFieldError ? 'origin_root_path' : undefined}
                  onChange={(e) => {
                    setOriginRootPath(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="/Users/you/Projects/MyRepo"
                  disabled={submitting}
                  className={cn(
                    'flex h-9 min-w-0 flex-1 select-text rounded-lg border bg-background px-3 font-mono text-[12.5px] text-foreground placeholder:text-muted-foreground/70 tx-fast focus-visible:outline-none',
                    pathFieldError
                      ? 'border-destructive focus:border-destructive'
                      : 'border-input focus:border-primary',
                  )}
                />
                {capabilities.canSelectLocalDir ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={submitting}
                    onClick={() => void handlePickDirectory()}
                    className="shrink-0"
                  >
                    <FolderOpen className="size-3.5" strokeWidth={1.75} />
                    <span>{t('libraryModals.chooseDir')}</span>
                  </Button>
                ) : null}
              </div>
              {pathFieldError ? (
                <p
                  id="verdor-add-repo-path-error"
                  data-slot="field-error-origin_root_path"
                  className="text-[11.5px] text-destructive"
                >
                  {pathFieldError}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="verdor-add-repo-name"
                className="text-[12px] font-medium text-foreground"
              >
                {t('libraryModals.nameLabel')}
              </label>
              <input
                id="verdor-add-repo-name"
                type="text"
                maxLength={48}
                value={displayName}
                aria-invalid={Boolean(nameFieldError) || undefined}
                aria-describedby={nameFieldError ? 'verdor-add-repo-name-error' : undefined}
                data-field-error={nameFieldError ? 'display_name' : undefined}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder={t('libraryModals.namePlaceholder')}
                disabled={submitting}
                className={cn(
                  'flex h-9 w-full select-text rounded-lg border bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground/70 tx-fast focus-visible:outline-none',
                  nameFieldError
                    ? 'border-destructive focus:border-destructive'
                    : 'border-input focus:border-primary',
                )}
              />
              {nameFieldError ? (
                <p
                  id="verdor-add-repo-name-error"
                  data-slot="field-error-display_name"
                  className="text-[11.5px] text-destructive"
                >
                  {nameFieldError}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <span className="block text-[12px] font-medium text-foreground">
                {t('detail.tagsTitle')}（可选）
              </span>
              <UnifiedTagPicker
                tagDefinitions={tagDefinitions}
                selectedTagIds={selectedTagIds}
                onChange={setSelectedTagIds}
                onCreateTag={async (payload) => {
                  const created = await upsertTagDefinition({
                    name: payload.name,
                    icon: payload.icon,
                    colorToken: payload.colorToken,
                  });
                  pushToast(`已新建标签「${created.name || payload.name}」`);
                  return created;
                }}
                onManageAllTags={handleManageAllTags}
                maxTags={12}
                disabled={submitting}
                dataSlot="add-project-tag-picker"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="verdor-add-repo-desc"
                className="text-[12px] font-medium text-foreground"
              >
                {t('libraryModals.descLabel')}
              </label>
              <input
                id="verdor-add-repo-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('libraryModals.descPlaceholder')}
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
                    <span>{t('libraryModals.autoGenerateDesc')}</span>
                  </label>
                  <p>
                    {description.trim()
                      ? t('libraryModals.descAlreadyFilledHint')
                      : t('libraryModals.autoGenerateCostHint', { model: modelLabel })}
                  </p>
                </div>
              ) : null}
            </div>

            {workspaces.length > 0 ? (
              <div className="space-y-1.5">
                <span className="block text-[12px] font-medium text-foreground">
                  {t('libraryModals.joinWorkspacesLabel')}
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
                data-error-reason={presentedError?.reason}
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
              >
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
                <ErrorMessage error={formError} />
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
              className="shrink-0"
            >
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={!originRootPath.trim() || submitting} className="shrink-0">
              {submitting ? (
                <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} />
              ) : (
                <FolderPlus className="size-3.5" strokeWidth={1.75} />
              )}
              <span>{submitting ? t('libraryModals.submittingAdd') : t('libraryModals.submitAdd')}</span>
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
  const { t, i18n } = useAppTranslation(['projects', 'errors']);
  const unregisterRepo = useProjectStore((s) => s.unregisterRepo);
  const pushToast = useUiStore((s) => s.pushToast);
  const [removing, setRemoving] = React.useState(false);
  const [removeError, setRemoveError] = React.useState<unknown>(null);

  React.useEffect(() => {
    setRemoveError(null);
    setRemoving(false);
  }, [repo?.repoId]);

  const presentedRemoveError = React.useMemo(
    () => (removeError ? presentError(removeError) : null),
    [i18n.language, removeError],
  );
  const inUseCount = React.useMemo(() => {
    if (presentedRemoveError?.reason !== ERROR_REASONS.PROJECT_REPO_IN_USE) return null;
    return extractStructuredErrorInfo(removeError)?.metadata?.project_count?.trim() || '1';
  }, [presentedRemoveError?.reason, removeError]);

  const handleConfirm = async () => {
    if (!repo || removing) return;
    const target = repo;
    setRemoving(true);
    setRemoveError(null);
    try {
      await unregisterRepo(target.repoId);
      onOpenChange(false);
      onRemoved?.(target.repoId);
      pushToast(t('libraryModals.removedToast', { name: target.displayName }));
    } catch (err) {
      setRemoveError(err);
      pushToast(presentError(err).message, 'error');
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
        <DialogHeader className="pr-8">
          <DialogTitle className="break-words">{t('libraryModals.removeTitle', { name: repo?.displayName ?? '' })}</DialogTitle>
          <DialogDescription>
            {affectedWorkspaces.length > 0
              ? t('libraryModals.removeAffectedDesc', {
                  workspaces: affectedWorkspaces.map((w) => w.name).join(t('common.listSeparator')),
                })
              : t('libraryModals.removeSafeDesc')}
          </DialogDescription>
        </DialogHeader>

        {removeError ? (
          <div
            role="alert"
            data-slot="remove-project-error"
            data-error-reason={presentedRemoveError?.reason}
            className="space-y-1.5 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
              <ErrorMessage error={removeError} />
            </div>
            {inUseCount ? (
              <p
                data-slot="project-repo-in-use-hint"
                className="pl-5.5 text-[11.5px] text-muted-foreground"
              >
                {t('errors:actions.repoInUseGuidance', { project_count: inUseCount })}
              </p>
            ) : null}
          </div>
        ) : null}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={removing}
            onClick={() => onOpenChange(false)}
            className="shrink-0"
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={removing}
            onClick={() => void handleConfirm()}
            className="shrink-0"
          >
            {removing ? t('libraryModals.removing') : t('detail.removeFromLibraryBtn')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
RemoveProjectDialog.displayName = 'RemoveProjectDialog';
