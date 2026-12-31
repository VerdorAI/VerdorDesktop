/**
 * `[Renderer]` 含未保存改动或探测失败的临时克隆移除二次确认弹窗（`design/0105`）。
 *
 * @remarks
 * - 完整展示三合一 Fail-Closed 探测明细（未提交文件数、未推送提交数、暂存储藏数及探测失败警告）；
 * - 提供三选一安全出口：「先转正保存到项目库（推荐）」、「暂保留」以及默认禁用、勾选二次确认复选框后才解锁的
 *   「确认丢弃并移除」（由调用方携带 `confirmDiscardTempClone: true` 执行）；
 * - 绝不暴露受管目录 `p/<hash>`，统一经 `formatMountDisplayTarget` 脱敏展示来源仓库地址。
 */

import * as React from 'react';
import { AlertTriangle, Check, FolderPlus, Loader2, Trash2 } from 'lucide-react';
import type {
  InspectTempCloneMountResult,
  ProjectMount__Output,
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
import { formatMountDisplayTarget } from '@/stores/project.store';

// ==============================
// 导出属性契约
// ==============================

/**
 * {@link TempCloneDetachConfirmModal} 组件输入属性。
 */
export interface TempCloneDetachConfirmModalProps {
  /** 待移除的临时克隆挂载点；为 `null` 时关闭弹窗。 */
  readonly mount: ProjectMount__Output | null;
  /** 三合一脏检结果（包含未提交文件、未推送提交、储藏数及探测失败标记）。 */
  readonly inspection: InspectTempCloneMountResult | null;
  /** 是否正在执行只读状态检测。 */
  readonly inspecting?: boolean;
  /** 是否正在提交强制移除请求。 */
  readonly removing?: boolean;
  /** 可选移除失败错误文本。 */
  readonly errorText?: string | null;
  /** 可选初始确认勾选态（默认 `false`，主要便于确定性单测覆盖解锁态）。 */
  readonly defaultConfirmed?: boolean;
  /** 关闭/保留弹窗回调。 */
  readonly onOpenChange: (open: boolean) => void;
  /** 点击推荐按钮「先转正保存到项目库（推荐）」的回调（无缝切换打开转正弹窗）。 */
  readonly onRequestPromote: (mount: ProjectMount__Output) => void;
  /** 勾选二次确认复选框后点击强制丢弃并移除回调。 */
  readonly onConfirmForceDiscard: (mount: ProjectMount__Output) => Promise<void> | void;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 脏临时克隆移除保护确认弹窗（转正 / 保留 / 确认强删三选一）。
 */
export const TempCloneDetachConfirmModal: React.FC<TempCloneDetachConfirmModalProps> = ({
  mount,
  inspection,
  inspecting = false,
  removing = false,
  errorText = null,
  defaultConfirmed = false,
  onOpenChange,
  onRequestPromote,
  onConfirmForceDiscard,
}) => {
  const { t } = useAppTranslation('projects');
  const [confirmed, setConfirmed] = React.useState(defaultConfirmed);

  React.useEffect(() => {
    setConfirmed(defaultConfirmed);
  }, [defaultConfirmed, mount?.mountId]);

  const mountLabel = mount?.mountAlias?.trim() || t('tempClone.remoteTargetFallback');
  const sanitizedTarget = mount ? formatMountDisplayTarget(mount) : '';
  const dirtyFiles = inspection?.dirtyFileCount ?? 0;
  const unpushedCommits = inspection?.unpushedCommitCount ?? 0;
  const stashes = inspection?.stashCount ?? 0;
  const inspectFailed = Boolean(inspection?.inspectFailed);
  const canForceDiscard = Boolean(mount) && confirmed && !removing && !inspecting;

  return (
    <Dialog
      open={Boolean(mount)}
      onOpenChange={(next) => {
        if (!removing) onOpenChange(next);
      }}
    >
      <DialogContent
        data-slot="temp-clone-detach-confirm-modal"
        className="max-w-[480px]"
      >
        <DialogHeader className="pr-8">
          <DialogTitle className="break-words">
            {t('detachTempClone.title', { name: mountLabel })}
          </DialogTitle>
          <DialogDescription>{t('detachTempClone.desc')}</DialogDescription>
          {sanitizedTarget ? (
            <p
              data-slot="detach-temp-clone-source"
              title={sanitizedTarget}
              className="truncate font-mono text-[11px] text-muted-foreground"
            >
              {sanitizedTarget}
            </p>
          ) : null}
        </DialogHeader>

        <div className="space-y-3 text-[12.5px]">
          {inspecting ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2.5 text-muted-foreground"
            >
              <Loader2 className="size-3.5 shrink-0 spin-slow text-emphasis" strokeWidth={1.8} />
              <span>{t('detachTempClone.inspectingHint')}</span>
            </div>
          ) : (
            <div data-slot="detach-temp-clone-stats" className="space-y-2">
              {inspectFailed ? (
                <div
                  role="alert"
                  data-slot="detach-temp-clone-inspect-failed"
                  className="flex items-start gap-2 rounded-lg border border-amber/40 bg-amber/10 px-3 py-2.5 text-[12px] leading-relaxed text-foreground"
                >
                  <AlertTriangle
                    className="mt-0.5 size-4 shrink-0 text-amber"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span>{t('detachTempClone.inspectFailedWarning')}</span>
                </div>
              ) : null}

              {dirtyFiles > 0 || unpushedCommits > 0 || stashes > 0 ? (
                <div className="flex flex-wrap gap-1.5 rounded-lg border border-amber/35 bg-amber/8 px-3 py-2.5">
                  {dirtyFiles > 0 ? (
                    <span
                      data-slot="detach-stat-dirty-files"
                      className="inline-flex items-center rounded-sm bg-amber/15 px-2 py-0.5 font-mono text-[11px] font-medium text-amber tabular"
                    >
                      {t('detachTempClone.dirtyFilesStat', { count: dirtyFiles })}
                    </span>
                  ) : null}
                  {unpushedCommits > 0 ? (
                    <span
                      data-slot="detach-stat-unpushed-commits"
                      className="inline-flex items-center rounded-sm bg-amber/15 px-2 py-0.5 font-mono text-[11px] font-medium text-amber tabular"
                    >
                      {t('detachTempClone.unpushedCommitsStat', { count: unpushedCommits })}
                    </span>
                  ) : null}
                  {stashes > 0 ? (
                    <span
                      data-slot="detach-stat-stashes"
                      className="inline-flex items-center rounded-sm bg-amber/15 px-2 py-0.5 font-mono text-[11px] font-medium text-amber tabular"
                    >
                      {t('detachTempClone.stashesStat', { count: stashes })}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}

          {/* 二次确认复选框：默认不勾选，勾选后才解锁强制丢弃 */}
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border/80 bg-muted/35 px-3 py-2.5 text-[12px] leading-snug text-foreground select-none">
            <span className="relative mt-0.5 inline-flex shrink-0 items-center justify-center">
              <input
                type="checkbox"
                data-slot="detach-temp-clone-confirm-checkbox"
                checked={confirmed}
                disabled={removing || inspecting}
                onChange={(event) => setConfirmed(event.target.checked)}
                className="peer sr-only"
              />
              <span
                aria-hidden="true"
                className="inline-flex size-4 items-center justify-center rounded-sm border border-input bg-background text-transparent tx-fast peer-checked:border-destructive peer-checked:bg-destructive peer-checked:text-destructive-foreground peer-hover:border-destructive/60 peer-disabled:opacity-50"
              >
                <Check className="size-3" strokeWidth={2.5} />
              </span>
            </span>
            <span>{t('detachTempClone.forceDiscardCheckbox')}</span>
          </label>

          {errorText ? (
            <div
              role="alert"
              data-slot="detach-temp-clone-error"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
              <ErrorMessage error={errorText} />
            </div>
          ) : null}
        </div>

        <DialogFooter className="flex-col gap-2 sm:flex-col">
          {mount ? (
            <Button
              type="button"
              size="sm"
              data-slot="detach-temp-clone-promote-btn"
              disabled={removing}
              onClick={() => onRequestPromote(mount)}
              className="w-full justify-center"
            >
              <FolderPlus className="size-3.5" strokeWidth={1.75} />
              <span>{t('detachTempClone.promoteRecommendedButton')}</span>
            </Button>
          ) : null}
          <div className="flex w-full items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="detach-temp-clone-keep-btn"
              disabled={removing}
              onClick={() => onOpenChange(false)}
              className="shrink-0"
            >
              {t('detachTempClone.keepButton')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              data-slot="detach-temp-clone-force-btn"
              disabled={!canForceDiscard}
              onClick={() => {
                if (mount && canForceDiscard) {
                  void onConfirmForceDiscard(mount);
                }
              }}
              className="shrink-0"
            >
              {removing ? (
                <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} />
              ) : (
                <Trash2 className="size-3.5" strokeWidth={1.75} />
              )}
              <span>
                {removing
                  ? t('detachTempClone.removingButton')
                  : t('detachTempClone.forceDiscardButton')}
              </span>
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
TempCloneDetachConfirmModal.displayName = 'TempCloneDetachConfirmModal';
