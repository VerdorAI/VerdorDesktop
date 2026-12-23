/**
 * `[Renderer]` 公网链接自动预览与 Cookie 授权行内实景微演示（1:1 复刻 `design/0045` Stitch 定稿）。
 */

import * as React from 'react';
import { Globe, Link2, Lock } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 导出属性契约与链接预览微演示组件
// ==============================

/** {@link LinkPreviewMicroDemo} 组件属性。 */
export interface LinkPreviewMicroDemoProps {
  /** 公网链接自动预览是否开启。 */
  readonly webPreviewEnabled: boolean;
  /** 是否允许复用内置浏览器同域 Cookie。 */
  readonly allowInternalCookies: boolean;
  /** 可选额外样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 随开关状态即时切换青金石摘要卡片 / 轻量域名芯片的行内微演示条。
 */
export const LinkPreviewMicroDemo: React.FC<LinkPreviewMicroDemoProps> = ({
  webPreviewEnabled,
  allowInternalCookies,
  className,
}) => {
  const { t } = useAppTranslation('settings');
  return (
    <div
      data-slot="settings-link-preview-micro-demo"
      data-preview-enabled={webPreviewEnabled ? 'true' : 'false'}
      className={cn(
        'space-y-2.5 rounded-lg border border-border/60 bg-secondary/30 p-3.5',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 text-[11.5px] font-medium text-muted-foreground">
        <span>{t('components.microDemo.linkPreview.title')}</span>
        <span>
          {webPreviewEnabled
            ? t('components.microDemo.linkPreview.richLabel')
            : t('components.microDemo.linkPreview.minimalLabel')}
        </span>
      </div>

      {webPreviewEnabled ? (
        <div
          data-slot="link-preview-demo-rich"
          className="flex flex-col gap-1 rounded-lg border border-lapis-soft bg-background p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Globe className="size-[15px] shrink-0 text-lapis" strokeWidth={1.75} aria-hidden="true" />
              <span className="truncate text-[13.5px] font-medium text-foreground">
                {t('components.microDemo.linkPreview.demoTitle')}
              </span>
            </div>

            {allowInternalCookies ? (
              <span
                data-slot="link-preview-demo-cookie-badge"
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-lapis-soft px-2 py-0.5 text-[11px] font-medium text-lapis"
              >
                <Lock className="size-3" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('components.microDemo.linkPreview.cookieBadge')}</span>
              </span>
            ) : null}
          </div>
          <p className="truncate text-[12.5px] text-muted-foreground">
            {t('components.microDemo.linkPreview.demoDescription')}
          </p>
          <div className="font-mono text-[11.5px] text-lapis">docs.verdor.dev/arch</div>
        </div>
      ) : (
        <div
          data-slot="link-preview-demo-minimal"
          className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1.5 text-[12px] text-muted-foreground"
        >
          <Link2 className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span className="truncate font-mono text-foreground">docs.verdor.dev/arch</span>
          <span className="shrink-0 text-[11.5px] text-muted-foreground">
            {t('components.microDemo.linkPreview.noAutoSummary')}
          </span>
        </div>
      )}
    </div>
  );
};
LinkPreviewMicroDemo.displayName = 'LinkPreviewMicroDemo';
