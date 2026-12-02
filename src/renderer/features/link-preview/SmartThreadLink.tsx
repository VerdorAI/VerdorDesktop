import * as React from 'react';
import type { PluginLinkPatternRule } from '@shared/types/index';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import type { FileSnippetSource } from './FileHoverCard';
import { LinkHoverCard } from './LinkHoverCard';
import { classifyLinkTarget } from './linkRouter';
import {
  isPrefetchableRouteKind,
  linkPreviewCache,
  useLinkPreviewEntry,
  useLinkPreviewPrefetch,
  type LinkPreviewCache,
  type PreviewLinkFetcher,
} from './useLinkPreviewCache';

/**
 * Context allowing Wave 2 plugin runtime or tests to inject declarative
 * `PluginLinkPatternRule[]` without coupling `SmartThreadLink` to a concrete plugin store.
 */
export const PluginLinkRulesContext = React.createContext<readonly PluginLinkPatternRule[]>([]);

export interface SmartThreadLinkProps
  extends Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'children'> {
  readonly children?: React.ReactNode;
  /** Optional AST node passed by Streamdown / react-markdown (stripped before DOM). */
  readonly node?: unknown;
  /** Optional override for tests or custom containers. */
  readonly pluginLinkRules?: readonly PluginLinkPatternRule[];
  readonly cache?: LinkPreviewCache;
  readonly fetcher?: PreviewLinkFetcher;
  readonly fileSnippetSource?: FileSnippetSource;
}

function extractPlainChildrenText(children: React.ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') {
    return String(children);
  }
  if (Array.isArray(children)) {
    return children.map(extractPlainChildrenText).join('');
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(children)) {
    return extractPlainChildrenText(children.props.children);
  }
  return '';
}

/**
 * Five-way Markdown / chat-timeline link router (`components={{ a: SmartThreadLink }}`).
 * - Immediately renders a static `.thread-link` span for `streamdown:incomplete-link`
 *   with ZERO RPC calls and ZERO PreviewCard mounting.
 * - Routes local files to `FileHoverCard`, plugin/builtin/public-web links to viewport
 *   lazy prefetch + `UniversalLinkCard`, and intranet/disabled/failed links to a 500ms Tooltip.
 */
export function SmartThreadLink({
  href,
  children,
  className,
  title,
  onClick,
  node: _node,
  pluginLinkRules: propRules,
  cache = linkPreviewCache,
  fetcher,
  fileSnippetSource,
}: SmartThreadLinkProps) {
  const contextRules = React.useContext(PluginLinkRulesContext);
  const pluginLinkRules = propRules ?? contextRules;

  const webLinkPreviewEnabled = useUiStore((s) => s.webLinkPreviewEnabled);
  const activeNodeId = useConnectionStore(
    (s) => s.activeNodeId || s.connection.endpointAddress || 'default',
  );
  const workspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);

  const route = React.useMemo(
    () =>
      classifyLinkTarget(href, {
        pluginLinkRules,
        webLinkPreviewEnabled,
      }),
    [href, pluginLinkRules, webLinkPreviewEnabled],
  );

  // Strict zero-RPC, zero-PreviewCard guard for streaming incomplete links
  if (route.kind === 'incomplete') {
    return (
      <span
        data-slot="incomplete-thread-link"
        className={cn(
          'thread-link text-primary/75 underline decoration-primary/30 underline-offset-4',
          className,
        )}
      >
        {children}
      </span>
    );
  }

  return (
    <ResolvedSmartThreadLink
      href={route.href}
      route={route}
      hostId={activeNodeId}
      workspaceRoot={workspaceRoot}
      className={className}
      title={title}
      onClick={onClick}
      cache={cache}
      fetcher={fetcher}
      fileSnippetSource={fileSnippetSource}
    >
      {children}
    </ResolvedSmartThreadLink>
  );
}

interface ResolvedSmartThreadLinkProps {
  readonly href: string;
  readonly route: Exclude<ReturnType<typeof classifyLinkTarget>, { kind: 'incomplete' }>;
  readonly hostId: string;
  readonly workspaceRoot: string;
  readonly className?: string;
  readonly title?: string;
  readonly onClick?: React.MouseEventHandler<HTMLAnchorElement>;
  readonly cache: LinkPreviewCache;
  readonly fetcher?: PreviewLinkFetcher;
  readonly fileSnippetSource?: FileSnippetSource;
  readonly children?: React.ReactNode;
}

function ResolvedSmartThreadLink({
  href,
  route,
  hostId,
  workspaceRoot,
  className,
  title,
  onClick,
  cache,
  fetcher,
  fileSnippetSource,
  children,
}: ResolvedSmartThreadLinkProps) {
  const triggerRef = React.useRef<HTMLAnchorElement | null>(null);
  const shouldFetchCard = isPrefetchableRouteKind(route.kind);

  useLinkPreviewPrefetch(triggerRef, {
    url: route.normalizedUrl,
    routeKind: route.kind,
    hostId,
    workspaceId: workspaceRoot || undefined,
    enabled: shouldFetchCard,
    cache,
    fetcher,
  });

  const entry = useLinkPreviewEntry(hostId, route.normalizedUrl, cache);
  const resolvedCard =
    shouldFetchCard && entry?.status === 'ready' && entry.result?.ok ? entry.result.card : null;
  const resolvedSource = entry?.result?.source;
  const resolvedPluginId = entry?.result?.pluginId;

  const linkText = React.useMemo(() => extractPlainChildrenText(children), [children]);

  const handleHoverStart = React.useCallback(() => {
    if (!shouldFetchCard) return;
    if (cache.isHostUnimplemented(hostId)) return;
    const existing = cache.get(hostId, route.normalizedUrl);
    if (existing && existing.status !== 'idle') return;
    void cache.fetch({
      hostId,
      url: route.normalizedUrl,
      workspaceId: workspaceRoot || undefined,
      fetcher,
    });
  }, [shouldFetchCard, cache, hostId, route.normalizedUrl, workspaceRoot, fetcher]);

  const handleOpenInRightSide = React.useCallback(() => {
    if (route.kind === 'file') {
      useWorkspaceStore.getState().openRightSideForFile(route.file.filePath);
      return;
    }
    useUiStore.getState().openModuleInPane(0, 'browser');
  }, [route]);

  const handleLinkClick = React.useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      onClick?.(e);
      if (e.defaultPrevented) return;
      if (route.kind === 'file') {
        e.preventDefault();
        useWorkspaceStore.getState().openRightSideForFile(route.file.filePath);
      } else if (route.kind === 'builtin' && (route.builtin.kind === 'session' || route.builtin.kind === 'artifact')) {
        e.preventDefault();
      }
    },
    [onClick, route],
  );

  return (
    <LinkHoverCard
      href={href}
      route={route}
      card={resolvedCard}
      source={resolvedSource}
      pluginId={resolvedPluginId}
      linkText={linkText}
      workspaceRoot={workspaceRoot}
      fileSnippetSource={fileSnippetSource}
      triggerRef={triggerRef}
      className={className}
      title={title}
      onLinkClick={handleLinkClick}
      onHoverStart={handleHoverStart}
      onOpenInRightSide={handleOpenInRightSide}
    >
      {children}
    </LinkHoverCard>
  );
}
