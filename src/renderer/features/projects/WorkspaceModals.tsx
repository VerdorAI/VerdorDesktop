/**
 * `[Renderer]` 项目管理画板受控模态弹窗集合（新建工作区 / 管理项目 / 编辑与删除工作区 / 新建独立目录）。
 *
 * @remarks
 * 全部基于 `@/components/ui/dialog`（`@base-ui/react/dialog`）实现，自动遵循单层 `Escape` 退栈与无障碍标题绑定。
 */

import * as React from 'react';
import { Check, FolderOpen, FolderPlus, Loader2, RefreshCw, Search } from 'lucide-react';
import {
  ERROR_REASONS,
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
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useCanOpenLocalFiles } from '@/lib/localFileActions';
import { cn } from '@/lib/utils';
import { presentError } from '@/lib/presentError';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useUiStore } from '@/stores/ui.store';
import {
  ProjectDeviceBadge,
  ProjectTargetDeviceSelector,
  listConnectedProjectDevices,
} from './projectDeviceHelpers';

// ==============================
// 导出弹窗组件属性契约
// ==============================

/** 新建工作区弹窗属性。 */
export interface CreateWorkspaceDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly registeredRepos: readonly RegisteredRepo__Output[];
  /** 多设备池下按 `nodeId` 分桶的仓库映射（用于严格锁死单设备虚拟工作区物理边界）。 */
  readonly reposByNode?: Readonly<Record<string, readonly RegisteredRepo__Output[]>>;
  /** 可选默认或锁定的所属设备节点 ID。 */
  readonly targetNodeId?: string;
  /** 是否锁定所属设备不允许切换（如从单项目详情页发起新建工作区时）。 */
  readonly lockTargetDevice?: boolean;
  /** 可选预选项目 ID（如从单项目详情页点击「新建工作区并加入」时预勾选）。 */
  readonly initialRepoIds?: readonly string[];
  readonly onSubmit: (payload: {
    readonly name: string;
    readonly description: string;
    readonly repoIds: string[];
    readonly nodeId?: string;
  }) => Promise<void>;
}

/** 管理工作区关联项目弹窗属性。 */
export interface ManageWorkspaceReposDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly workspace: WorkspacePreset__Output | null;
  /** 该工作区锁定的唯一所属设备节点 ID（严守单机 `p/<hash>` 物理边界）。 */
  readonly targetNodeId?: string;
  readonly registeredRepos: readonly RegisteredRepo__Output[];
  readonly onSubmit: (repoIds: string[]) => Promise<void>;
}

/** 编辑或删除工作区弹窗属性。 */
export interface EditWorkspaceDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly workspace: WorkspacePreset__Output | null;
  /** 该工作区锁定的唯一所属设备节点 ID。 */
  readonly targetNodeId?: string;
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
  /** 可选目标设备 ID（用于定向原位登记与远端隐藏本机文件夹选择器）。 */
  readonly targetNodeId?: string;
  readonly emptyText?: string;
}

const RepoMultiSelectList: React.FC<RepoMultiSelectListProps> = ({
  repos,
  selectedIds,
  onToggle,
  onRepoRegistered,
  targetNodeId,
  emptyText,
}) => {
  const registerRepo = useProjectStore((s) => s.registerRepo);
  const pushToast = useUiStore((s) => s.pushToast);
  const devices = useConnectionStore((s) => s.devices);
  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const capabilities = getPlatformCapabilities();
  const canOpenLocalForTarget = useCanOpenLocalFiles(targetNodeId);
  const canPickLocalDir =
    capabilities.canSelectLocalDir &&
    (devices.length > 0 || connectionStatus === 'connected' ? canOpenLocalForTarget : true);

  const { t, i18n } = useAppTranslation(['projects', 'errors']);
  const effectiveEmptyText = emptyText ?? t('workspaceModals.emptyReposDefault');
  const [query, setQuery] = React.useState('');
  const [inlineAddOpen, setInlineAddOpen] = React.useState(false);
  const [inlinePath, setInlinePath] = React.useState('');
  const [inlineName, setInlineName] = React.useState('');
  const [inlineBusy, setInlineBusy] = React.useState(false);
  const [inlineError, setInlineError] = React.useState<unknown>(null);

  const presentedInlineError = React.useMemo(
    () => (inlineError ? presentError(inlineError) : null),
    [i18n.language, inlineError],
  );
  const inlinePathFieldError =
    presentedInlineError?.fieldErrors?.origin_root_path ??
    presentedInlineError?.fieldErrors?.path ??
    null;
  const inlineNameFieldError = presentedInlineError?.fieldErrors?.display_name ?? null;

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
    if (!canPickLocalDir) return;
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
      setInlineError(err);
    }
  };

  const handleConfirmInlineAdd = async () => {
    const trimmedPath = inlinePath.trim();
    if (!trimmedPath || inlineBusy) return;
    setInlineBusy(true);
    setInlineError(null);
    try {
      const created = await registerRepo(
        {
          originRootPath: trimmedPath,
          ...(inlineName.trim() ? { displayName: inlineName.trim() } : {}),
        },
        targetNodeId,
      );
      setInlinePath('');
      setInlineName('');
      setInlineAddOpen(false);
      onRepoRegistered?.(created);
      pushToast(t('workspaceModals.inlineAddedToast', { name: created.displayName }));
    } catch (err) {
      setInlineError(err);
    } finally {
      setInlineBusy(false);
    }
  };

  return (
    <div className="min-w-0 space-y-2">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">
          {t('workspaceModals.selectedCount', { count: selectedIds.size })}
        </span>
        <button
          type="button"
          data-slot="workspace-modal-inline-add-toggle"
          onClick={() => {
            setInlineAddOpen((v) => !v);
            setInlineError(null);
          }}
          className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-[12px] font-medium text-emphasis tx-fast hover:bg-emphasis/10"
        >
          <FolderPlus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          <span>{inlineAddOpen ? t('workspaceModals.collapseInlineAdd') : t('workspaceModals.openInlineAdd')}</span>
        </button>
      </div>

      {inlineAddOpen ? (
        <div
          data-slot="workspace-modal-inline-add-form"
          className="min-w-0 space-y-2 rounded-lg border border-emphasis/40 bg-emphasis/6 p-3"
        >
          <div className="text-[12px] font-medium text-foreground">
            {t('workspaceModals.inlineAddHeader')}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={inlinePath}
              disabled={inlineBusy}
              aria-invalid={Boolean(inlinePathFieldError) || undefined}
              onChange={(e) => {
                setInlinePath(e.target.value);
                if (inlineError) setInlineError(null);
              }}
              placeholder="/Users/you/Projects/NewRepo"
              aria-label={t('workspaceModals.inlinePathAria')}
              className={cn(
                'h-8 min-w-0 flex-1 select-text rounded-md border bg-background px-2.5 font-mono text-[12px] text-foreground placeholder:text-muted-foreground/75 tx-fast focus-visible:outline-none',
                inlinePathFieldError
                  ? 'border-destructive focus:border-destructive'
                  : 'border-input focus:border-primary',
              )}
            />
            {canPickLocalDir ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={inlineBusy}
                onClick={() => void handlePickInlineDir()}
                className="h-8 shrink-0 bg-background px-2.5 text-[12px]"
              >
                <FolderOpen className="size-3.5" strokeWidth={1.75} />
                <span>{t('libraryModals.chooseDir')}</span>
              </Button>
            ) : null}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={inlineName}
              disabled={inlineBusy}
              maxLength={48}
              aria-invalid={Boolean(inlineNameFieldError) || undefined}
              onChange={(e) => {
                setInlineName(e.target.value);
                if (inlineError) setInlineError(null);
              }}
              placeholder={t('workspaceModals.inlineNamePlaceholder')}
              aria-label={t('workspaceModals.inlineNameAria')}
              className={cn(
                'h-8 min-w-0 flex-1 select-text rounded-md border bg-background px-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/75 tx-fast focus-visible:outline-none',
                inlineNameFieldError
                  ? 'border-destructive focus:border-destructive'
                  : 'border-input focus:border-primary',
              )}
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
              <span>{inlineBusy ? t('workspaceModals.inlineAdding') : t('workspaceModals.inlineAddConfirm')}</span>
            </Button>
          </div>
          {inlineError ? (
            <p role="alert" className="text-[11.5px] text-destructive">
              <ErrorMessage error={inlineError} />
            </p>
          ) : null}
        </div>
      ) : null}

      {repos.length === 0 ? (
        <div className="rounded-lg border border-border/70 bg-muted/30 px-3.5 py-5 text-center text-[12.5px] text-muted-foreground">
          {effectiveEmptyText}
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
                placeholder={t('workspaceModals.filterReposPlaceholder')}
                aria-label={t('workspaceModals.filterReposAria')}
                className="h-8 w-full select-text rounded-md border border-input bg-background pl-8 pr-3 text-[12.5px] text-foreground placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none"
              />
            </div>
          ) : null}

          <div className="max-h-[260px] min-w-0 space-y-1.5 overflow-x-hidden overflow-y-auto pr-0.5">
            {filtered.length === 0 ? (
              <div className="py-5 text-center text-[12px] text-muted-foreground">
                {t('workspaceModals.noMatchedRepos')}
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
                        ? 'border-emphasis/50 bg-emphasis/8'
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
  reposByNode,
  targetNodeId,
  lockTargetDevice = false,
  initialRepoIds,
  onSubmit,
}) => {
  const { t, i18n } = useAppTranslation(['projects', 'errors']);
  const devices = useConnectionStore((s) => s.devices);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const localDeviceId = useConnectionStore((s) => s.localDeviceId);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const projectByNode = useProjectStore((s) => s.byNode);

  const connectedDevices = React.useMemo(() => listConnectedProjectDevices(devices), [devices]);
  const isMultiDevice = connectedDevices.length > 1;

  const resolveInitialTargetDevice = React.useCallback((): string => {
    const explicit = (targetNodeId ?? '').trim();
    if (explicit) return explicit;
    if (connectedDevices.length > 0) {
      if (viewScope && viewScope !== 'all' && connectedDevices.some((d) => d.deviceId === viewScope)) {
        return viewScope;
      }
      if (localDeviceId && connectedDevices.some((d) => d.deviceId === localDeviceId)) {
        return localDeviceId;
      }
      if (focusedNodeId && connectedDevices.some((d) => d.deviceId === focusedNodeId)) {
        return focusedNodeId;
      }
      return connectedDevices[0]!.deviceId;
    }
    return '';
  }, [connectedDevices, focusedNodeId, localDeviceId, targetNodeId, viewScope]);

  const [selectedNodeId, setSelectedNodeId] = React.useState<string>(() =>
    resolveInitialTargetDevice(),
  );
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const wasOpenRef = React.useRef(false);

  const effectiveTargetNodeId = lockTargetDevice
    ? (targetNodeId ?? '').trim() || selectedNodeId || resolveInitialTargetDevice()
    : selectedNodeId || resolveInitialTargetDevice();

  // 严守单机物理边界：仅展示归属当前唯一目标设备的项目库，绝不允许跨设备混选仓库
  const scopedReposForTarget = React.useMemo<readonly RegisteredRepo__Output[]>(() => {
    if (effectiveTargetNodeId) {
      if (reposByNode) {
        return reposByNode[effectiveTargetNodeId] ?? [];
      }
      if (isMultiDevice) {
        return projectByNode[effectiveTargetNodeId]?.registeredRepos ?? [];
      }
    }
    return registeredRepos;
  }, [effectiveTargetNodeId, isMultiDevice, projectByNode, registeredRepos, reposByNode]);

  const presentedError = React.useMemo(
    () => (error ? presentError(error) : null),
    [error, i18n.language],
  );
  const nameFieldError =
    presentedError?.fieldErrors?.name ??
    (presentedError?.reason === ERROR_REASONS.PRESET_NAME_TAKEN
      ? presentedError.message
      : null);
  const repoIdsFieldError = presentedError?.fieldErrors?.repo_ids ?? null;

  // 仅在弹窗从关闭切至打开瞬间初始化草稿，避免打开期间父组件因原位登记重渲染而冲掉用户已勾选项目
  React.useEffect(() => {
    if (open && !wasOpenRef.current) {
      setSelectedNodeId(resolveInitialTargetDevice());
      setName('');
      setDescription('');
      setSelectedIds(new Set(initialRepoIds ?? []));
      setError(null);
      setSubmitting(false);
    }
    wasOpenRef.current = open;
  }, [initialRepoIds, open, resolveInitialTargetDevice]);

  const handleChangeTargetNode = React.useCallback((nextNodeId: string) => {
    setSelectedNodeId(nextNodeId);
    // 切换设备时立即清空已勾选项目，确保物理上绝不可能混入其他设备的 repoId
    setSelectedIds(new Set());
    setError(null);
  }, []);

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
      setError(t('workspaceModals.wsNameRequired'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      // 仅保留属于当前目标设备的合法项目 ID，二次兜底单设备边界
      const validIdsOnTarget = new Set(scopedReposForTarget.map((r) => r.repoId));
      const orderedIds = scopedReposForTarget
        .filter((r) => selectedIds.has(r.repoId))
        .map((r) => r.repoId);
      const orderedSet = new Set(orderedIds);
      for (const id of selectedIds) {
        if (!orderedSet.has(id) && (!isMultiDevice || validIdsOnTarget.has(id))) {
          orderedIds.push(id);
        }
      }
      await onSubmit({
        name: trimmedName,
        description: description.trim(),
        repoIds: orderedIds,
        ...(effectiveTargetNodeId ? { nodeId: effectiveTargetNodeId } : {}),
      });
      onOpenChange(false);
    } catch (err) {
      const msg = presentError(err).message;
      if (/repo_ids is required/i.test(msg)) {
        setError(t('common.emptyWorkspaceCreateUnsupported'));
      } else {
        setError(err);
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
            <DialogTitle>{t('workspaceModals.createWsTitle')}</DialogTitle>
            <DialogDescription>
              {t('workspaceModals.createWsDesc')}
            </DialogDescription>
          </DialogHeader>

          <div className="min-w-0 space-y-3">
            {isMultiDevice ? (
              <div className="space-y-1.5">
                <ProjectTargetDeviceSelector
                  devices={connectedDevices}
                  value={effectiveTargetNodeId}
                  onChange={handleChangeTargetNode}
                  label={t('multiDevice.targetDeviceLabel')}
                  disabled={submitting}
                  locked={lockTargetDevice}
                  dataSlot="workspace-target-device-selector"
                />
                <p
                  data-slot="workspace-single-device-notice"
                  className="text-[11.5px] leading-relaxed text-muted-foreground"
                >
                  {t('multiDevice.workspaceSingleDeviceNotice')}
                </p>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <label
                htmlFor="create-ws-name"
                className="block text-[12px] font-medium text-foreground"
              >
                {t('workspaceModals.nameLabel')}
              </label>
              <input
                id="create-ws-name"
                type="text"
                autoFocus
                maxLength={64}
                value={name}
                aria-invalid={Boolean(nameFieldError) || undefined}
                aria-describedby={nameFieldError ? 'create-ws-name-error' : undefined}
                data-field-error={nameFieldError ? 'name' : undefined}
                onChange={(e) => {
                  setName(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={t('workspaceModals.createWsNamePlaceholder')}
                className={cn(
                  'h-9 w-full select-text rounded-lg border bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground tx-fast focus-visible:outline-none',
                  nameFieldError
                    ? 'border-destructive focus:border-destructive'
                    : 'border-input focus:border-primary',
                )}
              />
              {nameFieldError ? (
                <p
                  id="create-ws-name-error"
                  data-slot="field-error-name"
                  className="text-[11.5px] text-destructive"
                >
                  {nameFieldError}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="create-ws-desc"
                className="block text-[12px] font-medium text-foreground"
              >
                {t('workspaceModals.descOptionalLabel')}
              </label>
              <input
                id="create-ws-desc"
                type="text"
                maxLength={200}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('workspaceModals.descPlaceholder')}
                className="h-9 w-full select-text rounded-lg border border-input bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-[12px] font-medium text-foreground">{t('workspaceModals.linkedProjectsOptionalLabel')}</span>
              <div
                className={cn(
                  repoIdsFieldError && 'rounded-lg border border-destructive/60 p-2',
                )}
              >
                <RepoMultiSelectList
                  repos={scopedReposForTarget}
                  selectedIds={selectedIds}
                  targetNodeId={effectiveTargetNodeId || undefined}
                  onToggle={(id) => {
                    handleToggle(id);
                    if (error) setError(null);
                  }}
                  onRepoRegistered={(created) =>
                    setSelectedIds((prev) => new Set([...prev, created.repoId]))
                  }
                />
              </div>
              {repoIdsFieldError ? (
                <p
                  data-slot="field-error-repo_ids"
                  className="text-[11.5px] text-destructive"
                >
                  {repoIdsFieldError}
                </p>
              ) : null}
            </div>

            {error ? (
              <p
                role="alert"
                data-slot="create-workspace-error"
                data-error-reason={presentedError?.reason}
                className="text-[12px] text-destructive"
              >
                <ErrorMessage error={error} />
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
              className="shrink-0"
            >
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={submitting || !name.trim()} className="shrink-0">
              {submitting ? t('common.creating') : t('workspaceModals.createSubmit')}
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
  targetNodeId,
  registeredRepos,
  onSubmit,
}) => {
  const { t, i18n } = useAppTranslation(['projects', 'errors']);
  const loadWorkspacePresets = useProjectStore((s) => s.loadWorkspacePresets);
  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const connectedDevices = React.useMemo(() => listConnectedProjectDevices(devices), [devices]);
  const lockedDevice = targetNodeId ? devicesById[targetNodeId] ?? null : null;
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const initKeyRef = React.useRef<string | null>(null);

  const presentedError = React.useMemo(
    () => (error ? presentError(error) : null),
    [error, i18n.language],
  );
  const repoIdsFieldError = presentedError?.fieldErrors?.repo_ids ?? null;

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
        setError(t('common.emptyWorkspaceUnsupported'));
      } else {
        setError(err);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100vh-2rem)] max-w-[480px] overflow-y-auto">
        <DialogHeader className="pr-8">
          <DialogTitle>{t('workspaceModals.manageReposTitle')}</DialogTitle>
          <DialogDescription>
            {t('workspaceModals.manageReposDesc')}
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-3 py-1">
          {connectedDevices.length > 1 && lockedDevice ? (
            <div
              data-slot="workspace-single-device-notice"
              className="flex flex-wrap items-center gap-2 rounded-lg border border-border/75 bg-muted/40 px-3 py-2 text-[11.5px] text-muted-foreground"
            >
              <span className="font-medium text-foreground">
                {t('multiDevice.targetDeviceLabel')}
              </span>
              <ProjectDeviceBadge device={lockedDevice} />
              <span>{t('multiDevice.workspaceSingleDeviceNotice')}</span>
            </div>
          ) : null}
          <div className={cn(repoIdsFieldError && 'rounded-lg border border-destructive/60 p-2')}>
            <RepoMultiSelectList
              repos={registeredRepos}
              selectedIds={selectedIds}
              targetNodeId={targetNodeId}
              onToggle={(id) => {
                handleToggle(id);
                if (error) setError(null);
              }}
              onRepoRegistered={(created) =>
                setSelectedIds((prev) => new Set([...prev, created.repoId]))
              }
            />
          </div>
          {repoIdsFieldError ? (
            <p data-slot="field-error-repo_ids" className="text-[11.5px] text-destructive">
              {repoIdsFieldError}
            </p>
          ) : null}
          {error ? (
            <div
              role="alert"
              data-slot="manage-workspace-repos-error"
              data-error-reason={presentedError?.reason}
              className="space-y-1.5 text-[12px] text-destructive"
            >
              <ErrorMessage error={error} />
              {presentedError?.reason === ERROR_REASONS.PRESET_REVISION_MISMATCH ? (
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-slot="preset-revision-refresh-btn"
                    onClick={() => {
                      setError(null);
                      void loadWorkspacePresets(targetNodeId);
                    }}
                    className="h-7 text-[11.5px]"
                  >
                    <RefreshCw className="size-3" strokeWidth={1.75} />
                    <span>{t('errors:actions.refreshWorkspaces')}</span>
                  </Button>
                </div>
              ) : null}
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
          <Button type="button" size="sm" disabled={submitting} onClick={() => void handleSave()} className="shrink-0">
            {submitting ? t('common.saving') : t('workspaceModals.saveWithCount', { count: selectedIds.size })}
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
  targetNodeId,
  initialDescription,
  onSave,
  onDelete,
}) => {
  const { t, i18n } = useAppTranslation(['projects', 'errors']);
  const loadWorkspacePresets = useProjectStore((s) => s.loadWorkspacePresets);
  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const connectedDevices = React.useMemo(() => listConnectedProjectDevices(devices), [devices]);
  const lockedDevice = targetNodeId ? devicesById[targetNodeId] ?? null : null;
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);

  const presentedError = React.useMemo(
    () => (error ? presentError(error) : null),
    [error, i18n.language],
  );
  const nameFieldError =
    presentedError?.fieldErrors?.name ??
    (presentedError?.reason === ERROR_REASONS.PRESET_NAME_TAKEN
      ? presentedError.message
      : null);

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
      setError(t('workspaceModals.wsNameRequired'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSave({ name: trimmed, description: description.trim() });
      onOpenChange(false);
    } catch (err) {
      setError(err);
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
      setError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100vh-2rem)] max-w-[440px] overflow-y-auto">
        <form onSubmit={(e) => void handleSave(e)} className="min-w-0 space-y-4">
          <DialogHeader className="pr-8">
            <DialogTitle>{t('workspaceModals.editWsTitle')}</DialogTitle>
            <DialogDescription>{t('workspaceModals.editWsDesc')}</DialogDescription>
          </DialogHeader>

          <div className="min-w-0 space-y-3">
            {connectedDevices.length > 1 && lockedDevice ? (
              <div
                data-slot="workspace-single-device-notice"
                className="flex flex-wrap items-center gap-2 rounded-lg border border-border/75 bg-muted/40 px-3 py-2 text-[11.5px] text-muted-foreground"
              >
                <span className="font-medium text-foreground">
                  {t('multiDevice.targetDeviceLabel')}
                </span>
                <ProjectDeviceBadge device={lockedDevice} />
                <span>{t('multiDevice.workspaceSingleDeviceNotice')}</span>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <label
                htmlFor="edit-ws-name"
                className="block text-[12px] font-medium text-foreground"
              >
                {t('workspaceModals.nameLabel')}
              </label>
              <input
                id="edit-ws-name"
                type="text"
                maxLength={64}
                value={name}
                aria-invalid={Boolean(nameFieldError) || undefined}
                aria-describedby={nameFieldError ? 'edit-ws-name-error' : undefined}
                data-field-error={nameFieldError ? 'name' : undefined}
                onChange={(e) => {
                  setName(e.target.value);
                  if (error) setError(null);
                }}
                className={cn(
                  'h-9 w-full select-text rounded-lg border bg-background px-3 text-[13px] text-foreground tx-fast focus-visible:outline-none',
                  nameFieldError
                    ? 'border-destructive focus:border-destructive'
                    : 'border-input focus:border-primary',
                )}
              />
              {nameFieldError ? (
                <p
                  id="edit-ws-name-error"
                  data-slot="field-error-name"
                  className="text-[11.5px] text-destructive"
                >
                  {nameFieldError}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="edit-ws-desc"
                className="block text-[12px] font-medium text-foreground"
              >
                {t('workspaceModals.descLabel')}
              </label>
              <input
                id="edit-ws-desc"
                type="text"
                maxLength={200}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('workspaceModals.descPlaceholder')}
                className="h-9 w-full select-text rounded-lg border border-input bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none"
              />
            </div>

            {confirmDelete ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12px]">
                <p className="font-medium text-destructive">
                  {t('workspaceModals.deleteConfirmTitle', { name: workspace?.name ?? '' })}
                </p>
                <p className="mt-1 text-muted-foreground">
                  {t('workspaceModals.deleteConfirmDesc')}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={submitting}
                    onClick={() => void handleDelete()}
                  >
                    {submitting ? t('workspaceModals.deleting') : t('workspaceModals.confirmDelete')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={submitting}
                    onClick={() => setConfirmDelete(false)}
                  >
                    {t('common.cancel')}
                  </Button>
                </div>
              </div>
            ) : null}

            {error ? (
              <div
                role="alert"
                data-slot="edit-workspace-error"
                data-error-reason={presentedError?.reason}
                className="space-y-1.5 text-[12px] text-destructive"
              >
                <ErrorMessage error={error} />
                {presentedError?.reason === ERROR_REASONS.PRESET_REVISION_MISMATCH ? (
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-slot="preset-revision-refresh-btn"
                      onClick={() => {
                        setError(null);
                        void loadWorkspacePresets();
                      }}
                      className="h-7 text-[11.5px]"
                    >
                      <RefreshCw className="size-3" strokeWidth={1.75} />
                      <span>{t('errors:actions.refreshWorkspaces')}</span>
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <DialogFooter className="flex-wrap gap-2 sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={submitting || confirmDelete}
              onClick={() => setConfirmDelete(true)}
              className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              {t('workspaceModals.deleteWsBtn')}
            </Button>
            <div className="flex shrink-0 items-center gap-2">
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
              <Button type="submit" size="sm" disabled={submitting || !name.trim()} className="shrink-0">
                {submitting ? t('common.saving') : t('common.save')}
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
  const { t, i18n } = useAppTranslation(['projects', 'errors']);
  const [branch, setBranch] = React.useState('');
  const [baseRef, setBaseRef] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);

  const presentedError = React.useMemo(
    () => (error ? presentError(error) : null),
    [error, i18n.language],
  );
  const branchFieldError =
    presentedError?.fieldErrors?.branch ??
    (presentedError?.reason === ERROR_REASONS.GIT_BRANCH_ALREADY_EXISTS ||
    presentedError?.reason === ERROR_REASONS.GIT_BRANCH_INVALID_NAME
      ? presentedError.message
      : null);
  const baseRefFieldError =
    presentedError?.fieldErrors?.base_ref ??
    (presentedError?.reason === ERROR_REASONS.GIT_BRANCH_NOT_FOUND
      ? presentedError.message
      : null);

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
      setError(t('workspaceModals.branchRequired'));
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
      setError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100vh-2rem)] max-w-[420px] overflow-y-auto">
        <form onSubmit={(e) => void handleConfirm(e)} className="min-w-0 space-y-4">
          <DialogHeader className="pr-8">
            <DialogTitle>{t('workspaceModals.createWorkdirTitle')}</DialogTitle>
            <DialogDescription>
              {t('workspaceModals.createWorkdirDesc', { name: repo?.displayName ?? '' })}
            </DialogDescription>
          </DialogHeader>

          <div className="min-w-0 space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="create-wd-branch"
                className="block text-[12px] font-medium text-foreground"
              >
                {t('workspaceModals.newBranchLabel')}
              </label>
              <input
                id="create-wd-branch"
                type="text"
                autoFocus
                value={branch}
                aria-invalid={Boolean(branchFieldError) || undefined}
                aria-describedby={branchFieldError ? 'create-wd-branch-error' : undefined}
                data-field-error={branchFieldError ? 'branch' : undefined}
                onChange={(e) => {
                  setBranch(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={t('workspaceModals.newBranchPlaceholder')}
                className={cn(
                  'h-9 w-full select-text rounded-lg border bg-background px-3 font-mono text-[12.5px] text-foreground placeholder:font-sans placeholder:text-muted-foreground tx-fast focus-visible:outline-none',
                  branchFieldError
                    ? 'border-destructive focus:border-destructive'
                    : 'border-input focus:border-primary',
                )}
              />
              {branchFieldError ? (
                <p
                  id="create-wd-branch-error"
                  data-slot="field-error-branch"
                  className="text-[11.5px] text-destructive"
                >
                  {branchFieldError}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="create-wd-base"
                className="block text-[12px] font-medium text-foreground"
              >
                {t('workspaceModals.baseBranchLabel')}
              </label>
              <input
                id="create-wd-base"
                type="text"
                value={baseRef}
                aria-invalid={Boolean(baseRefFieldError) || undefined}
                aria-describedby={baseRefFieldError ? 'create-wd-base-error' : undefined}
                data-field-error={baseRefFieldError ? 'base_ref' : undefined}
                onChange={(e) => {
                  setBaseRef(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={t('workspaceModals.baseBranchPlaceholder')}
                className={cn(
                  'h-9 w-full select-text rounded-lg border bg-background px-3 font-mono text-[12.5px] text-foreground placeholder:font-sans placeholder:text-muted-foreground tx-fast focus-visible:outline-none',
                  baseRefFieldError
                    ? 'border-destructive focus:border-destructive'
                    : 'border-input focus:border-primary',
                )}
              />
              {baseRefFieldError ? (
                <p
                  id="create-wd-base-error"
                  data-slot="field-error-base_ref"
                  className="text-[11.5px] text-destructive"
                >
                  {baseRefFieldError}
                </p>
              ) : null}
            </div>

            {error ? (
              <p
                role="alert"
                data-slot="create-workdir-error"
                data-error-reason={presentedError?.reason}
                className="text-[12px] text-destructive"
              >
                <ErrorMessage error={error} />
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
              className="shrink-0"
            >
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={submitting || !branch.trim()} className="shrink-0">
              {submitting ? t('common.creating') : t('workspaceModals.createWorkdirSubmit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
CreateWorkdirDialog.displayName = 'CreateWorkdirDialog';
