import * as React from 'react';
import { ContextMenu } from '@base-ui/react/context-menu';
import {
  Copy,
  ExternalLink,
  FileCode2,
  FileText,
  Globe,
  Hash,
  PanelRightOpen,
} from 'lucide-react';
import type { LinkCardData, PreviewLinkSourceKind } from '@shared/types/index';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { formatFileReference } from './FileHoverCard';
import type { ClassifiedLinkTarget } from './linkRouter';
import { UniversalLinkCard } from './UniversalLinkCard';

export interface LinkContextMenuProps {
  readonly href: string;
  readonly linkText?: string;
  readonly route: ClassifiedLinkTarget;
  readonly card?: LinkCardData | null;
  readonly source?: PreviewLinkSourceKind;
  readonly pluginId?: string;
  readonly onOpenChange?: (open: boolean) => void;
  readonly onOpenInRightSide?: () => void;
  readonly children: React.ReactNode;
}

export function deriveLinkCitationText(route: ClassifiedLinkTarget): string {
  switch (route.kind) {
    case 'file':
      return formatFileReference(route.file);
    case 'builtin':
      return route.builtin.refLabel;
    case 'plugin': {
      const firstParam = Object.values(route.plugin.params)[0];
      return firstParam ? `${route.plugin.pluginId}:${firstParam}` : route.displayHost || route.href;
    }
    default:
      return route.displayHost || route.href;
  }
}

async function copyTextSafe(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Ignore clipboard errors in headless or restricted contexts
  }
}

function openExternalUrlSafe(url: string): void {
  if (!/^https?:\/\//i.test(url)) return;
  try {
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch {
    // Ignore blocked popups
  }
}

/**
 * Right-click ContextMenu wrapping thread links (design/0015 §3):
 * - Immediately suppresses/closes HoverCard when opened
 * - Embeds the exact same `UniversalLinkCard` in `inert` state at the top of the menu
 * - Exposes standardized actions: Open in browser, Open in Right Side, Copy link,
 *   Copy Markdown, and Copy reference citation.
 */
export function LinkContextMenu({
  href,
  linkText,
  route,
  card,
  source,
  pluginId,
  onOpenChange,
  onOpenInRightSide,
  children,
}: LinkContextMenuProps) {
  const isOpenRef = React.useRef(false);

  const handleOpenChange = React.useCallback(
    (open: boolean) => {
      if (isOpenRef.current !== open) {
        isOpenRef.current = open;
        useUiStore.getState().adjustPopoverOpenCount(open ? 1 : -1);
      }
      onOpenChange?.(open);
    },
    [onOpenChange],
  );

  React.useEffect(() => {
    return () => {
      if (isOpenRef.current) {
        isOpenRef.current = false;
        useUiStore.getState().adjustPopoverOpenCount(-1);
      }
    };
  }, []);

  const isHttpLink = /^https?:\/\//i.test(href);
  const markdownLabel = (linkText || card?.title || route.displayHost || href).trim();
  const citationText = deriveLinkCitationText(route);

  const handleOpenRightSide = React.useCallback(() => {
    if (onOpenInRightSide) {
      onOpenInRightSide();
      return;
    }
    if (route.kind === 'file') {
      useWorkspaceStore.getState().openRightSideForFile(route.file.filePath);
      return;
    }
    useUiStore.getState().openModuleInPane(0, 'browser');
  }, [onOpenInRightSide, route]);

  return (
    <ContextMenu.Root onOpenChange={handleOpenChange}>
      <ContextMenu.Trigger className="inline">{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner
          sideOffset={6}
          collisionPadding={12}
          className="z-[var(--z-popover)] outline-none"
        >
          <ContextMenu.Popup
            data-link-context-menu="true"
            className={cn(
              'w-[min(320px,calc(100vw-24px))] overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-[var(--shadow-menu)] outline-none',
            )}
          >
            {/* Embedded inert preview header */}
            <div className="mb-1.5">
              {card ? (
                <UniversalLinkCard
                  card={card}
                  source={source}
                  pluginId={pluginId}
                  inert
                  className="w-full max-w-none rounded-lg border-border/70 shadow-none"
                />
              ) : route.kind === 'file' ? (
                <div
                  inert
                  data-slot="link-context-file-header"
                  className="pointer-events-none select-none flex items-center gap-2 rounded-lg border border-border/70 bg-muted/45 px-2.5 py-2"
                >
                  <FileCode2 className="size-4 shrink-0 text-primary" strokeWidth={1.75} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-[12px] font-medium text-foreground">
                      {route.file.filePath}
                    </div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground">
                      {formatFileReference(route.file)}
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  inert
                  data-slot="link-context-generic-header"
                  className="pointer-events-none select-none flex items-center gap-2 rounded-lg border border-border/70 bg-muted/45 px-2.5 py-2"
                >
                  <Globe className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] font-medium text-foreground">
                      {route.displayHost || markdownLabel}
                    </div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground">
                      {href}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <ContextMenu.Separator className="my-1 h-px bg-border/80" />

            <div className="space-y-0.5 text-[12.5px]">
              {isHttpLink ? (
                <ContextMenu.Item
                  onClick={() => openExternalUrlSafe(href)}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                >
                  <ExternalLink className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                  <span>在默认浏览器打开</span>
                </ContextMenu.Item>
              ) : null}

              <ContextMenu.Item
                onClick={handleOpenRightSide}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
              >
                <PanelRightOpen className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                <span>在 Right Side 打开</span>
              </ContextMenu.Item>

              <ContextMenu.Separator className="my-1 h-px bg-border/80" />

              <ContextMenu.Item
                onClick={() => void copyTextSafe(href)}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
              >
                <Copy className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                <span>复制链接</span>
              </ContextMenu.Item>

              <ContextMenu.Item
                onClick={() => void copyTextSafe(`[${markdownLabel}](${href})`)}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
              >
                <FileText className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                <span>复制 Markdown</span>
              </ContextMenu.Item>

              <ContextMenu.Item
                onClick={() => void copyTextSafe(citationText)}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
              >
                <Hash className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                <span className="truncate">复制引用编号</span>
                <span className="ml-auto max-w-[110px] truncate font-mono text-[10.5px] text-muted-foreground">
                  {citationText}
                </span>
              </ContextMenu.Item>
            </div>
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
