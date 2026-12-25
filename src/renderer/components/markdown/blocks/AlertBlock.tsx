/**
 * `[Renderer]` GFM 5 类语义提示块（Alerts）渲染组件。
 */

import * as React from 'react';
import {
  AlertTriangle,
  BookmarkCheck,
  Info,
  Lightbulb,
  ShieldAlert,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { MarkdownAlertKind } from '../types';

// ==============================
// 导出 Props 类型定义
// ==============================

/**
 * `[Renderer]` {@link AlertBlock} 语义提示块属性契约。
 */
export interface AlertBlockProps {
  /** GFM 提示块语义级别。 */
  readonly kind: MarkdownAlertKind;
  /** 可选自定义标题；缺省时采用该类别的标准中文标题。 */
  readonly title?: string;
  /** 提示块正文内容。 */
  readonly children?: React.ReactNode;
  /** 可选附加外层容器样式类名。 */
  readonly className?: string;
}

// ==============================
// 私有五类视觉语义配置表
// ==============================

interface AlertKindVisualConfig {
  readonly defaultTitle: string;
  readonly Icon: LucideIcon;
  readonly colorToken: string;
}

const ALERT_VISUAL_MAP: Record<MarkdownAlertKind, AlertKindVisualConfig> = {
  note: {
    defaultTitle: '说明',
    Icon: Info,
    colorToken: 'var(--verdor-lapis)',
  },
  tip: {
    defaultTitle: '提示',
    Icon: Lightbulb,
    colorToken: 'var(--emphasis)',
  },
  important: {
    defaultTitle: '重要',
    Icon: BookmarkCheck,
    colorToken: 'var(--label-image)',
  },
  warning: {
    defaultTitle: '注意',
    Icon: AlertTriangle,
    colorToken: 'var(--verdor-amber)',
  },
  caution: {
    defaultTitle: '警示',
    Icon: ShieldAlert,
    colorToken: 'var(--destructive)',
  },
};

function normalizeAlertKind(kind: MarkdownAlertKind): MarkdownAlertKind {
  return kind in ALERT_VISUAL_MAP ? kind : 'note';
}

// ==============================
// 导出语义提示块组件
// ==============================

/**
 * `[Renderer]` 无外框柔和全圆角语义柔色底 GFM 提示块（零左粗竖条、零生硬边框、零硬编码 Hex）。
 */
export const AlertBlock = React.memo(function AlertBlock({
  kind,
  title,
  children,
  className,
}: AlertBlockProps) {
  const safeKind = normalizeAlertKind(kind);
  const { defaultTitle, Icon, colorToken } = ALERT_VISUAL_MAP[safeKind];
  const displayTitle = title?.trim() || defaultTitle;

  return (
    <aside
      data-slot="markdown-alert"
      data-alert-kind={safeKind}
      style={{
        backgroundColor: `color-mix(in srgb, ${colorToken} 10%, transparent)`,
      }}
      className={cn('my-3.5 flex items-start gap-2.5 rounded-lg px-3.5 py-2.5 text-foreground', className)}
    >
      <Icon
        className="mt-0.5 size-4 shrink-0"
        style={{ color: colorToken }}
        strokeWidth={1.75}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <div
          className="mb-0.5 text-[12.5px] font-semibold"
          style={{ color: colorToken }}
        >
          {displayTitle}
        </div>
        <div className="text-[0.94em] leading-relaxed text-muted-foreground [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
          {children}
        </div>
      </div>
    </aside>
  );
});
