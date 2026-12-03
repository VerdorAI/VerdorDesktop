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

// ==============================
// 导出插件规则上下文与智能链接属性
// ==============================

/**
 * `[Renderer]` 向线程消息树注入声明式插件链接匹配规则 {@link PluginLinkPatternRule} 的 React Context。
 *
 * @remarks
 * 允许插件运行时或单元测试在不直接耦合具体插件 Store 的前提下向 {@link SmartThreadLink} 提供自定义匹配规则。
 *
 * @defaultValue `[]`（空只读规则数组）
 */
export const PluginLinkRulesContext = React.createContext<readonly PluginLinkPatternRule[]>([]);

/**
 * {@link SmartThreadLink} 五路智能线程链接路由器的组件属性。
 */
export interface SmartThreadLinkProps
  extends Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'children'> {
  /** 链接显示子内容（支持纯文本或嵌套行内元素）。 */
  readonly children?: React.ReactNode;
  /** Streamdown / `react-markdown` 透传的 AST 节点对象（组件内部会剥离，不写入真实 DOM）。 */
  readonly node?: unknown;
  /** 局部覆写上下文中注入的插件链接规则，常用于测试或特定容器隔离。 */
  readonly pluginLinkRules?: readonly PluginLinkPatternRule[];
  /**
   * 覆盖默认的全局 250 容量链接预览缓存实例。
   *
   * @defaultValue {@link linkPreviewCache}
   */
  readonly cache?: LinkPreviewCache;
  /** 可选自定义预览拉取函数，主要用于测试注入 Mock 响应。 */
  readonly fetcher?: PreviewLinkFetcher;
  /** 可选覆盖本地文件预览片段数据源。 */
  readonly fileSnippetSource?: FileSnippetSource;
}

// ==============================
// 私有文本提取与已解析链接渲染分支
// ==============================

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

// 排除流式未闭合分支后的已解析链接内部渲染属性
interface ResolvedSmartThreadLinkProps {
  readonly href: string;                                                              // 标准化非空原始链接地址
  readonly route: Exclude<ReturnType<typeof classifyLinkTarget>, { kind: 'incomplete' }>; // 已落入五路正式路由的结果
  readonly hostId: string;                                                            // 当前活跃节点标识
  readonly workspaceRoot: string;                                                     // 当前工作区根目录路径
  readonly className?: string;                                                        // 透传至链接元素的 CSS 类名
  readonly title?: string;                                                            // 透传至链接元素的 title 属性
  readonly onClick?: React.MouseEventHandler<HTMLAnchorElement>;                      // 外层传入的点击事件处理器
  readonly cache: LinkPreviewCache;                                                   // 使用的卡片预览缓存实例
  readonly fetcher?: PreviewLinkFetcher;                                              // 可选自定义预取请求器
  readonly fileSnippetSource?: FileSnippetSource;                                     // 可选文件片段数据源
  readonly children?: React.ReactNode;                                                // 链接内部渲染子元素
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

// ==============================
// 导出五路智能线程链接组件
// ==============================

/**
 * `[Renderer]` 面向 Markdown 与会话时间线的五路智能链接组件（`components={{ a: SmartThreadLink }}`）。
 *
 * @remarks
 * 本组件读取 {@link PluginLinkRulesContext}、{@link useUiStore}、{@link useConnectionStore} 与
 * {@link useWorkspaceStore} 并完成如下边界控制：
 * - **流式零 RPC 硬保护**：当链接为 `streamdown:incomplete-link` 或空串时，立即返回静态 `<span>`
 *   （`data-slot="incomplete-thread-link"`），**零** RPC 调用且不挂载 PreviewCard；
 * - **五路路由调度**：经由 {@link LinkHoverCard} 将本地文件连接至 `FileHoverCard`（左键拦截并打开
 *   右侧文件面板），插件/内置/公网链接走视口懒预取与悬停即时补抓并渲染 `UniversalLinkCard`，
 *   内网、禁用预览或不支持协议降级为 500ms Tooltip；
 * - **内部协议拦截**：点击 `session` / `artifact` 内部协议链接时自动阻止浏览器默认跳转。
 *
 * @param props - 链接组件属性，详见 {@link SmartThreadLinkProps}
 * @returns 静态流式占位 `<span>` 或完整挂载悬浮预览与右键菜单的链接元素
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

  // 流式未闭合链接严格守卫：零 RPC 请求、零 PreviewCard 挂载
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
