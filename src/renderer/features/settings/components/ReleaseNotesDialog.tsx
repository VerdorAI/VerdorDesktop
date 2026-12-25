/**
 * `[Renderer]` 新版本更新说明 Markdown 渲染模态框。
 *
 * @remarks
 * 供「关于与更新」桌面端更新行与 {@link LinkedServiceUpdatePanel} 后台服务更新行共享复用：
 * - 基于 {@link Dialog} 与全局统一 `<VerdorMarkdown profile="file-hover" />`，完整渲染
 *   GFM Alerts（`> [!IMPORTANT]` / `> [!NOTE]` 等）、标题层级、列表、行内代码与围栏代码块；
 * - 注册至 {@link useSettingsInnerEscape} 单层退栈，在设置页内打开时按一次 `Esc`
 *   仅关闭更新说明弹窗，不穿透关闭外层设置页；
 * - 正文区显式放行 `select-text`，允许复制命令或更新条目。
 */

import * as React from 'react';
import { ExternalLink, Sparkles } from 'lucide-react';
import { VerdorMarkdown } from '@/components/markdown/VerdorMarkdown';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useSettingsInnerEscape } from '../SettingsModal';

// ==============================
// 导出属性契约与更新说明模态框组件
// ==============================

/** {@link ReleaseNotesDialog} 组件输入属性。 */
export interface ReleaseNotesDialogProps {
  /** 是否打开模态框。 */
  readonly open: boolean;
  /** 打开状态变更回调。 */
  readonly onOpenChange: (open: boolean) => void;
  /** 弹窗主标题（例如 `幽篁桌面端更新说明` 或 `已连设备服务更新说明`）。 */
  readonly title: string;
  /** 当前运行版本号（不含或含 `v` 前缀均可）。 */
  readonly currentVersion?: string;
  /** 目标新版本号（不含或含 `v` 前缀均可）。 */
  readonly latestVersion?: string;
  /** 原始 Markdown 更新日志正文。 */
  readonly releaseNotes: string;
  /** 可选外部发行页链接（仅接受 `http://` / `https://`）。 */
  readonly releaseUrl?: string;
  /** 可选附加说明（如目标运行环境或推荐升级提示）。 */
  readonly subtitle?: string;
  /** 可选底部主操作区（例如直接触发下载或更新服务按钮）。 */
  readonly primaryAction?: React.ReactNode;
}

/**
 * `[Renderer]` 统一渲染桌面端与设备服务 Markdown 更新日志的模态对话框。
 */
export const ReleaseNotesDialog: React.FC<ReleaseNotesDialogProps> = ({
  open,
  onOpenChange,
  title,
  currentVersion,
  latestVersion,
  releaseNotes,
  releaseUrl,
  subtitle,
  primaryAction,
}) => {
  const { t } = useAppTranslation('settings');
  const handleClose = React.useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

  useSettingsInnerEscape(open, handleClose);

  const normalizedCurrent = formatVersionTag(currentVersion);
  const normalizedLatest = formatVersionTag(latestVersion);
  const safeExternalUrl =
    releaseUrl && /^https?:\/\//i.test(releaseUrl.trim()) ? releaseUrl.trim() : null;

  const handleOpenExternal = () => {
    if (!safeExternalUrl) return;
    try {
      window.open(safeExternalUrl, '_blank', 'noopener,noreferrer');
    } catch {
      // 忽略被宿主策略拦截的窗口打开异常
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-slot="release-notes-dialog"
        className="max-w-2xl gap-0 overflow-hidden p-0"
      >
        <DialogHeader className="border-b border-border/75 px-5 py-4 pr-12">
          <div className="flex flex-wrap items-center gap-2">
            <span
              aria-hidden="true"
              className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-emphasis/25 bg-emphasis/10 text-emphasis"
            >
              <Sparkles className="size-3.5" strokeWidth={1.75} />
            </span>
            <DialogTitle className="text-[15.5px] font-semibold tracking-[-0.015em]">
              {title}
            </DialogTitle>
            {normalizedCurrent && normalizedLatest ? (
              <div className="flex items-center gap-1.5">
                <StatusMicroBadge tone="muted" className="font-mono tabular">
                  {normalizedCurrent}
                </StatusMicroBadge>
                <span className="text-[11.5px] text-muted-foreground">→</span>
                <StatusMicroBadge tone="primary" className="font-mono tabular">
                  {normalizedLatest}
                </StatusMicroBadge>
              </div>
            ) : normalizedLatest ? (
              <StatusMicroBadge tone="primary" className="font-mono tabular">
                {normalizedLatest}
              </StatusMicroBadge>
            ) : null}
          </div>
          {subtitle ? (
            <DialogDescription className="mt-1 text-[12px] text-muted-foreground">
              {subtitle}
            </DialogDescription>
          ) : (
            <DialogDescription className="sr-only">
              {t('components.releaseNotes.srDescription')}
            </DialogDescription>
          )}
        </DialogHeader>

        <div
          data-slot="release-notes-markdown-body"
          className="max-h-[min(64vh,520px)] overflow-y-auto px-5 py-4 select-text"
        >
          <VerdorMarkdown
            content={releaseNotes.trim()}
            profile="file-hover"
            isStreaming={false}
          />
        </div>

        <DialogFooter className="items-center border-t border-border/75 bg-[var(--sidebar)]/65 px-5 py-3 sm:justify-between">
          <div>
            {safeExternalUrl ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-slot="release-notes-external-link-btn"
                onClick={handleOpenExternal}
                className="h-7 gap-1.5 px-2 text-[12px] text-muted-foreground hover:text-foreground"
              >
                <ExternalLink className="size-3.5" strokeWidth={1.75} />
                <span>{t('components.releaseNotes.viewInBrowser')}</span>
              </Button>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="release-notes-close-btn"
              onClick={handleClose}
              className="h-7 px-3 text-[12px]"
            >
              {t('components.releaseNotes.close')}
            </Button>
            {primaryAction}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
ReleaseNotesDialog.displayName = 'ReleaseNotesDialog';

// ==============================
// 私有版本号格式化辅助
// ==============================

function formatVersionTag(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  return trimmed.startsWith('v') || trimmed.startsWith('V')
    ? `v${trimmed.slice(1)}`
    : `v${trimmed}`;
}
