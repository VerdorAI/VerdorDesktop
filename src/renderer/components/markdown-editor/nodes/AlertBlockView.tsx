/**
 * `[Renderer]` GFM 5 类语义提示块可编辑 React NodeView（`design/0055`）。
 *
 * @remarks
 * 复用 `AlertBlock` 柔色无外框视觉语言，左上角类别徽标支持经 `@base-ui/react/popover`
 * 切换 `NOTE / TIP / IMPORTANT / WARNING / CAUTION` 五类语义级别，块内正文支持完整富文本直编。
 */

import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import {
  AlertTriangle,
  BookmarkCheck,
  ChevronDown,
  Info,
  Lightbulb,
  ShieldAlert,
  type LucideIcon,
} from 'lucide-react';
import type { MarkdownAlertKind } from '@/components/markdown';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 私有语义提示类别配置表
// ==============================

interface AlertMeta {
  readonly kind: MarkdownAlertKind;
  readonly Icon: LucideIcon;
  readonly colorToken: string;
}

const ALERT_META_LIST: readonly AlertMeta[] = [
  { kind: 'note', Icon: Info, colorToken: 'var(--verdor-lapis)' },
  { kind: 'tip', Icon: Lightbulb, colorToken: 'var(--emphasis)' },
  { kind: 'important', Icon: BookmarkCheck, colorToken: 'var(--label-image)' },
  { kind: 'warning', Icon: AlertTriangle, colorToken: 'var(--verdor-amber)' },
  { kind: 'caution', Icon: ShieldAlert, colorToken: 'var(--destructive)' },
];

function getAlertMeta(kind: unknown): AlertMeta {
  const normalized = String(kind ?? 'note').toLowerCase() as MarkdownAlertKind;
  return ALERT_META_LIST.find((m) => m.kind === normalized) ?? ALERT_META_LIST[0];
}

// ==============================
// 导出可编辑 Alert 节点视图组件
// ==============================

/** `[Renderer]` GFM 五类语义提示块（NOTE/TIP/IMPORTANT/WARNING/CAUTION）的 TipTap 可编辑 React NodeView。 */
export function AlertBlockView({ node, updateAttributes }: NodeViewProps) {
  const { t } = useAppTranslation('rightSide');
  const [open, setOpen] = React.useState(false);
  const meta = getAlertMeta(node.attrs.kind);
  const customTitle = typeof node.attrs.title === 'string' ? node.attrs.title.trim() : '';
  const { Icon, colorToken } = meta;
  const label = t(`markdownEditor.alerts.${meta.kind}`);

  return (
    <NodeViewWrapper
      as="aside"
      data-slot="markdown-alert"
      data-alert-kind={meta.kind}
      style={{
        backgroundColor: `color-mix(in srgb, ${colorToken} 10%, transparent)`,
      }}
      className="my-3.5 flex items-start gap-2.5 rounded-lg px-3.5 py-2.5 text-foreground"
    >
      <Icon
        className="mt-0.5 size-4 shrink-0 select-none"
        style={{ color: colorToken }}
        strokeWidth={1.75}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-center gap-2 select-none" contentEditable={false}>
          <Popover.Root open={open} onOpenChange={setOpen}>
            <Popover.Trigger
              type="button"
              className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[12.5px] font-semibold tx-fast cursor-pointer hover:bg-background/60"
              style={{ color: colorToken }}
            >
              <span>{customTitle || label}</span>
              <ChevronDown className="size-3 opacity-70" strokeWidth={1.75} />
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Positioner side="bottom" align="start" sideOffset={4} className="z-[var(--z-popover)]">
                <Popover.Popup className="popover-glass rounded-xl border border-border bg-popover p-1 text-xs shadow-[var(--shadow-popover)] select-none">
                  {ALERT_META_LIST.map((item) => {
                    const ItemIcon = item.Icon;
                    const active = item.kind === meta.kind;
                    return (
                      <button
                        key={item.kind}
                        type="button"
                        onClick={() => {
                          updateAttributes({ kind: item.kind });
                          setOpen(false);
                        }}
                        className={cn(
                          'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs tx-fast cursor-pointer hover:bg-accent',
                          active && 'bg-accent/70 font-medium',
                        )}
                      >
                        <ItemIcon className="size-3.5 shrink-0" style={{ color: item.colorToken }} strokeWidth={1.75} />
                        <span className="text-foreground">{t(`markdownEditor.alerts.${item.kind}`)}</span>
                      </button>
                    );
                  })}
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
        </div>
        <NodeViewContent className="text-[0.94em] leading-relaxed text-foreground/90 select-text [&>*:first-child]:mt-0 [&>*:last-child]:mb-0" />
      </div>
    </NodeViewWrapper>
  );
}
