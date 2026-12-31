/**
 * `[Renderer]` 临时克隆一键转正并保存至本机项目库受控弹窗（`design/0105`）。
 *
 * @remarks
 * - 桌面端直连本机节点时复用既有系统原生目录选择能力（`getVerdorClient().selectDirectory()`）；
 * - 网页端或连接远端设备时诚实展示绝对路径输入框与引导提示；
 * - 提交后调用 `useProjectStore.promoteTempCloneMount`，成功后关闭弹窗并同步提示用户。
 */

import * as React from 'react';
import { AlertTriangle, FolderOpen, FolderPlus, Loader2 } from 'lucide-react';
import type {
  ProjectMount__Output,
  PromoteTempCloneMountResult,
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
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { formatMountDisplayTarget, useProjectStore } from '@/stores/project.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出属性契约
// ==============================

/**
 * {@link TempClonePromoteModal} 组件输入属性。
 */
export interface TempClonePromoteModalProps {
  /** 待转正的临时克隆挂载点；为 `null` 时关闭弹窗。 */
  readonly mount: ProjectMount__Output | null;
  /** 所属虚拟项目 ID。 */
  readonly projectId: string;
  /** 可选目标设备节点 ID。 */
  readonly targetNodeId?: string;
  /** 控制弹窗开关回调。 */
  readonly onOpenChange: (open: boolean) => void;
  /** 转正成功后的回调。 */
  readonly onPromoted?: (result: PromoteTempCloneMountResult) => void;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 将远端临时克隆迁移至本机文件夹并登记入项目库的模态对话框。
 */
export const TempClonePromoteModal: React.FC<TempClonePromoteModalProps> = ({
  mount,
  projectId,
  targetNodeId,
  onOpenChange,
  onPromoted,
}) => {
  const { t } = useAppTranslation('projects');
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const devices = useConnectionStore((s) => s.devices);
  const connectionStatus = useConnectionStore((s) => s.connection.status);

  const effectiveNodeId = (targetNodeId ?? '').trim() || activeNodeId || '';
  const capabilities = getPlatformCapabilities();
  const canOpenLocalForTarget = useCanOpenLocalFiles(effectiveNodeId || undefined);
  const canPickLocalDir =
    capabilities.canSelectLocalDir &&
    (devices.length > 0 || connectionStatus === 'connected' ? canOpenLocalForTarget : true);

  const promoteTempCloneMount = useProjectStore((s) => s.promoteTempCloneMount);
  const pushToast = useUiStore((s) => s.pushToast);

  const [targetRootPath, setTargetRootPath] = React.useState('');
  const [displayName, setDisplayName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<unknown>(null);

  React.useEffect(() => {
    if (!mount) return;
    setTargetRootPath('');
    setDisplayName('');
    setDescription('');
    setFormError(null);
    setSubmitting(false);
  }, [mount?.mountId]);

  const mountLabel = mount?.mountAlias?.trim() || t('tempClone.remoteTargetFallback');
  const sanitizedOrigin = mount ? formatMountDisplayTarget(mount) : '';

  const handlePickDirectory = async () => {
    if (!canPickLocalDir || submitting) return;
    setFormError(null);
    try {
      const picked = await getVerdorClient().selectDirectory();
      if (picked) {
        const cleanBase = picked.replace(/[\\/]+$/, '');
        const suggestedFolder =
          mount?.mountAlias?.trim() && !cleanBase.endsWith(`/${mount.mountAlias.trim()}`)
            ? `${cleanBase}/${mount.mountAlias.trim()}`
            : picked;
        setTargetRootPath(suggestedFolder);
      }
    } catch (err) {
      setFormError(err);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!mount || submitting) return;

    const trimmedPath = targetRootPath.trim();
    if (!trimmedPath) {
      setFormError(new Error(t('promoteTempClone.targetPathRequiredError')));
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      const res = await promoteTempCloneMount(
        {
          projectId,
          mountId: mount.mountId,
          targetRootPath: trimmedPath,
          ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
          ...(description.trim() ? { description: description.trim() } : {}),
        },
        (targetNodeId ?? '').trim() || undefined,
      );
      pushToast(
        t('promoteTempClone.successToast', {
          name: res.repo.displayName || mountLabel,
        }),
      );
      onPromoted?.(res);
      onOpenChange(false);
    } catch (err) {
      setFormError(err);
      pushToast(presentError(err, t('promoteTempClone.failedToast')).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={Boolean(mount)}
      onOpenChange={(next) => {
        if (!submitting) onOpenChange(next);
      }}
    >
      <DialogContent
        data-slot="temp-clone-promote-modal"
        className="max-h-[calc(100vh-2rem)] max-w-[480px] overflow-y-auto"
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="min-w-0 space-y-4">
          <DialogHeader className="pr-8">
            <DialogTitle>{t('promoteTempClone.title')}</DialogTitle>
            <DialogDescription>
              {t('promoteTempClone.desc', { name: mountLabel })}
            </DialogDescription>
            {sanitizedOrigin ? (
              <p
                data-slot="promote-remote-source"
                title={sanitizedOrigin}
                className="truncate font-mono text-[11px] text-muted-foreground"
              >
                {sanitizedOrigin}
              </p>
            ) : null}
          </DialogHeader>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="verdor-promote-target-path"
                  className="text-[12px] font-medium text-foreground"
                >
                  {t('promoteTempClone.targetPathLabel')}
                </label>
                {!canPickLocalDir ? (
                  <span
                    data-slot="promote-web-path-hint"
                    className="text-[11px] text-muted-foreground"
                  >
                    {t('promoteTempClone.targetPathWebHint')}
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="verdor-promote-target-path"
                  type="text"
                  autoFocus
                  value={targetRootPath}
                  onChange={(e) => {
                    setTargetRootPath(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder={t('promoteTempClone.targetPathPlaceholder')}
                  aria-label={t('promoteTempClone.targetPathAria')}
                  data-slot="promote-target-path-input"
                  disabled={submitting}
                  className={cn(
                    'flex h-9 min-w-0 flex-1 select-text rounded-lg border border-input bg-background px-3 font-mono text-[12.5px] text-foreground placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus-visible:outline-none disabled:opacity-60',
                  )}
                />
                {canPickLocalDir ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-slot="promote-choose-dir-btn"
                    disabled={submitting}
                    onClick={() => void handlePickDirectory()}
                    className="shrink-0"
                  >
                    <FolderOpen className="size-3.5" strokeWidth={1.75} />
                    <span>{t('promoteTempClone.chooseFolderButton')}</span>
                  </Button>
                ) : null}
              </div>
              <p className="text-[11px] leading-snug text-muted-foreground">
                {t('promoteTempClone.targetPathHint')}
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="verdor-promote-display-name"
                className="text-[12px] font-medium text-foreground"
              >
                {t('promoteTempClone.displayNameLabel')}
              </label>
              <input
                id="verdor-promote-display-name"
                type="text"
                maxLength={48}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={t('promoteTempClone.displayNamePlaceholder')}
                disabled={submitting}
                className="flex h-9 w-full select-text rounded-lg border border-input bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus-visible:outline-none disabled:opacity-60"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="verdor-promote-description"
                className="text-[12px] font-medium text-foreground"
              >
                {t('promoteTempClone.descriptionLabel')}
              </label>
              <input
                id="verdor-promote-description"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('promoteTempClone.descriptionPlaceholder')}
                disabled={submitting}
                className="flex h-9 w-full select-text rounded-lg border border-input bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus-visible:outline-none disabled:opacity-60"
              />
            </div>

            {formError ? (
              <div
                role="alert"
                data-slot="promote-temp-clone-error"
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
              >
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
                <ErrorMessage error={formError} action={t('promoteTempClone.failedToast')} />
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
            <Button
              type="submit"
              size="sm"
              data-slot="promote-submit-btn"
              disabled={!targetRootPath.trim() || submitting}
              className="shrink-0"
            >
              {submitting ? (
                <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} />
              ) : (
                <FolderPlus className="size-3.5" strokeWidth={1.75} />
              )}
              <span>
                {submitting
                  ? t('promoteTempClone.submittingButton')
                  : t('promoteTempClone.submitButton')}
              </span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
TempClonePromoteModal.displayName = 'TempClonePromoteModal';
