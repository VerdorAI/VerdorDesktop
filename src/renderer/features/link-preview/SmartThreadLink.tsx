/**
 * `[Renderer]` 面向 Markdown 与对话时间轴的五路智能线程链接路由组件与插件规则上下文模块。
 *
 * @remarks
 * 承接 `design/0015`（五路智能路由与流式未闭合零 RPC 保护）、`design/0078 §8.1`（插件链接左键 0ms 直开右侧面板）、
 * `design/0086`（本地图片链接直开无感全屏查看器而不跳转文件系统）与 `spec/0005`。
 */

import * as React from 'react';
import { ArrowUpRight, ExternalLink } from 'lucide-react';
import type {
  InlineLabelPresentation,
  PluginInfoDto,
  PluginLinkPatternRule,
} from '@shared/types/index';
import type { DraggableLabelChipPayload } from '@/components/label-drag';
import { isImageFilePath } from '@/components/common/mediaAssetLoader';
import { openMediaLightbox } from '@/components/common/mediaLightbox.store';
import { cn } from '@/lib/utils';
import { useBrowserStore } from '@/stores/browser.store';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { toPluginTabId, useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import {
  parseThreadAnchorFromUrl,
  scheduleSduiThreadJump,
} from '@/features/plugins/sdui/primitives/threadJumpCoordinator';
import type { FileSnippetSource } from './FileHoverCard';
import { InlineLabel } from './InlineLabel';
import { LinkHoverCard, type HoverCardAlign, type HoverCardSide } from './LinkHoverCard';
import {
  buildPluginLinkRulesFromPlugins,
  resolvePluginLinkOpenTarget,
} from './linkPatterns';
import { classifyLinkTarget, openShellTaskLink } from './linkRouter';
import {
  isBareUrlLabelText,
  resolveLabelPresentation,
  shouldRenderExternalLinkBaseline,
} from './resolveLabelPresentation';
import {
  PLUGIN_LINK_PREVIEW_HOVER_TTL_MS,
  isPrefetchableRouteKind,
  linkPreviewCache,
  useLinkPreviewEntry,
  useLinkPreviewPrefetch,
  type LinkPreviewCache,
  type PreviewLinkFetcher,
} from './useLinkPreviewCache';
import { useResolvedWorkspaceLink } from './useResolvedWorkspaceLink';

// ==============================
// 导出插件规则上下文与智能链接属性
// ==============================

const UNSET_CONTEXT_PLUGIN_LINK_RULES: readonly PluginLinkPatternRule[] = Object.freeze([]);

/**
 * `[Renderer]` 向线程消息树注入声明式插件链接匹配规则 {@link PluginLinkPatternRule} 的 React Context。
 *
 * @remarks
 * 允许插件运行时或单元测试在不直接耦合具体插件 Store 的前提下向 {@link SmartThreadLink} 提供自定义匹配规则；
 * 当外层未显式包裹 Context Provider 且未传 `pluginLinkRules` prop 时，组件自动从 {@link usePluginStore} 派生已启用插件规则。
 *
 * @defaultValue `[]`（空只读规则数组）
 */
export const PluginLinkRulesContext = React.createContext<readonly PluginLinkPatternRule[]>(
  UNSET_CONTEXT_PLUGIN_LINK_RULES,
);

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
  /** 可选插件自定义三段式行内 Label 覆写。 */
  readonly labelOverride?: Partial<InlineLabelPresentation> | null;
  /** 可选浮层默认弹出方位（如时间轴节点可传 `'right'`）。 */
  readonly defaultSide?: HoverCardSide;
  /** 可选浮层默认对齐方式（如时间轴节点可传 `'start'`）。 */
  readonly defaultAlign?: HoverCardAlign;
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
  /** 当前文档所在相对基准目录（用于将 `./`、`../` 相对链接归一化至工作区或虚拟项目挂载路径）。 */
  readonly baseDir?: string;
  /** 可选显式工作区根目录覆盖（如文件阅读器当前打开的挂载根）。 */
  readonly workspaceRoot?: string;
  /** 流式高斯模糊揭示标记（由 `streamBlurPlugin` 挂载并透传至触发器）。 */
  readonly 'data-sd-animate'?: boolean | string;
  /** 由普通行内代码或非插件引用异步识别升格挂载时，首帧采用高斯模糊柔焦过渡而不直接闪现。 */
  readonly morphOnMount?: boolean;
}

// ==============================
// 私有文本提取与已解析链接渲染分支
// ==============================

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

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

function isPlainTextChildren(children: React.ReactNode): boolean {
  if (children === undefined || children === null || typeof children === 'boolean') {
    return true;
  }
  if (typeof children === 'string' || typeof children === 'number') {
    return true;
  }
  if (Array.isArray(children)) {
    return children.every(isPlainTextChildren);
  }
  // 放行 streamBlurPlugin 为超 48 字符裸 URL 生成的 `<span data-sd-animate>` 流式分段包裹，
  // 防止长 GitHub URL 在流式期裸露完整原始串后再突然折叠为语义胶囊。
  if (
    React.isValidElement<{ children?: React.ReactNode; 'data-sd-animate'?: unknown }>(children) &&
    children.type === 'span' &&
    children.props['data-sd-animate'] !== undefined
  ) {
    return isPlainTextChildren(children.props.children);
  }
  return false;
}

function ensurePluginRightSideSlotRegistered(
  pluginId: string,
  pluginInfo: PluginInfoDto | null,
): void {
  const cleanId = pluginId.trim();
  if (!cleanId) return;
  const ui = useUiStore.getState();
  const tabId = toPluginTabId(cleanId);
  if (ui.rightSidePluginSlots[tabId]?.register) return;
  if (!pluginInfo?.enabled || !pluginInfo.rightSide?.register) return;
  ui.registerRightSidePluginSlot({
    pluginId: cleanId,
    register: true,
    title: pluginInfo.rightSide.title || pluginInfo.displayName || cleanId,
    description: pluginInfo.description,
    icon: pluginInfo.rightSide.icon,
    sheet: {
      enabled: pluginInfo.rightSide.sheetEnabled,
      policy: pluginInfo.rightSide.sheetPolicy,
      defaultWidthRatio: pluginInfo.rightSide.defaultWidthRatio,
    },
    chromeMode: pluginInfo.rightSide.chromeMode,
    keepAlive: pluginInfo.rightSide.keepAlive,
    registeredViews: pluginInfo.rightSide.registeredViews,
    supportsBoardTracking: Boolean(
      pluginInfo.supportsBoardTracking || pluginInfo.abilitiesProvides?.includes('board.status@v1'),
    ),
  });
}

function buildDraggableChipPayload(params: {
  readonly route: Exclude<ReturnType<typeof classifyLinkTarget>, { kind: 'incomplete' }>;
  readonly presentation: InlineLabelPresentation;
  readonly rawFilePath?: string;
  readonly pluginId?: string;
  readonly targetOpenViewId?: string;
}): DraggableLabelChipPayload {
  const { route, presentation, rawFilePath, pluginId, targetOpenViewId } = params;

  if (route.kind === 'folder') {
    const folderPath = (rawFilePath || route.folder.folderPath).trim();
    return {
      targetKey: `folder:${folderPath}`,
      displayName: presentation.displayName,
    };
  }

  if (route.kind === 'shell') {
    return {
      targetKey: `shell:${route.shell.taskId}`,
      displayName: presentation.displayName,
    };
  }

  if (route.kind === 'file') {
    const basePath = (rawFilePath || route.file.filePath).trim();
    const withLine =
      route.file.startLine !== undefined
        ? route.file.endLine !== undefined && route.file.endLine !== route.file.startLine
          ? `${basePath}:L${route.file.startLine}-${route.file.endLine}`
          : `${basePath}:L${route.file.startLine}`
        : basePath;
    const prefix = presentation.kind === 'image' ? 'img:' : presentation.kind === 'diff' ? 'diff:' : 'file:';
    return {
      targetKey: `${prefix}${withLine}`,
      displayName: presentation.displayName,
    };
  }

  if (route.kind === 'builtin' && route.builtin.kind === 'session') {
    const sid = route.normalizedUrl.replace(/^session:/i, '').trim() || route.builtin.refLabel;
    return {
      targetKey: `session:${sid}`,
      displayName: presentation.displayName,
    };
  }

  const effectivePluginId =
    pluginId?.trim() || (route.kind === 'plugin' ? route.plugin.pluginId.trim() : '');
  const hasThreadAnchor = Boolean(parseThreadAnchorFromUrl(route.href));
  const effectiveCanonicalUrl = hasThreadAnchor ? route.href : route.normalizedUrl;
  const effectiveTargetKey = hasThreadAnchor ? route.href : presentation.targetKey;

  return {
    targetKey: effectiveTargetKey,
    displayName: presentation.displayName,
    pluginMeta:
      presentation.kind === 'plugin'
        ? {
            tone: presentation.tone,
            leadingIcon: presentation.leadingIcon,
            ...(presentation.leadingIconTone
              ? { leadingIconTone: presentation.leadingIconTone }
              : {}),
          }
        : undefined,
    ...(effectivePluginId
      ? {
          pluginEntity: {
            pluginId: effectivePluginId,
            canonicalUrl: effectiveCanonicalUrl,
            targetKey: effectiveTargetKey,
            ...(route.kind === 'plugin' && route.plugin.ruleId
              ? { ruleId: route.plugin.ruleId }
              : {}),
            ...(route.kind === 'plugin' && Object.keys(route.plugin.params).length > 0
              ? { params: route.plugin.params }
              : {}),
            ...(targetOpenViewId ? { openViewId: targetOpenViewId } : {}),
          },
        }
      : {}),
  };
}

/**
 * 排除流式未闭合分支后的已解析链接内部渲染属性。
 *
 * @internal
 */
export interface ResolvedSmartThreadLinkProps {
  readonly href: string;
  readonly route: Exclude<ReturnType<typeof classifyLinkTarget>, { kind: 'incomplete' }>;
  readonly rawFilePath?: string;
  readonly baseDir?: string;
  readonly hoverBaseDir?: string;
  readonly isExternalFolder?: boolean;
  readonly originWorkspaceRoot?: string;
  readonly hostId: string;
  readonly workspaceRoot: string;
  readonly webPreviewEnabled: boolean;
  readonly className?: string;
  readonly style?: React.CSSProperties;
  readonly 'data-sd-animate'?: boolean | string;
  readonly morphFromIncomplete?: boolean;
  readonly morphOnMount?: boolean;
  readonly title?: string;
  readonly onClick?: React.MouseEventHandler<HTMLAnchorElement>;
  readonly labelOverride?: Partial<InlineLabelPresentation> | null;
  readonly defaultSide?: HoverCardSide;
  readonly defaultAlign?: HoverCardAlign;
  readonly cache: LinkPreviewCache;
  readonly fetcher?: PreviewLinkFetcher;
  readonly fileSnippetSource?: FileSnippetSource;
  readonly children?: React.ReactNode;
}

/**
 * 已闭合路由分支下的智能线程链接内部渲染组件。
 *
 * @internal
 */
export function ResolvedSmartThreadLink({
  href,
  route,
  rawFilePath,
  baseDir,
  hoverBaseDir,
  isExternalFolder = false,
  originWorkspaceRoot,
  hostId,
  workspaceRoot,
  webPreviewEnabled,
  className,
  style,
  'data-sd-animate': sdAnimate,
  morphFromIncomplete = false,
  morphOnMount = false,
  title,
  onClick,
  labelOverride,
  defaultSide,
  defaultAlign,
  cache,
  fetcher,
  fileSnippetSource,
  children,
}: ResolvedSmartThreadLinkProps) {
  const triggerRef = React.useRef<HTMLAnchorElement | null>(null);
  const shouldFetchCard =
    isPrefetchableRouteKind(route.kind) &&
    !(route.kind === 'web_og' && !webPreviewEnabled);
  const routePluginId = route.kind === 'plugin' ? route.plugin.pluginId : undefined;

  useLinkPreviewPrefetch(triggerRef, {
    url: route.normalizedUrl,
    routeKind: route.kind,
    hostId,
    pluginId: routePluginId,
    workspaceId: workspaceRoot || undefined,
    enabled: shouldFetchCard,
    cache,
    fetcher,
  });

  const entry = useLinkPreviewEntry(hostId, route.normalizedUrl, cache);
  const resolvedCard =
    shouldFetchCard && entry?.status === 'ready' && entry.result?.ok ? entry.result.card : null;
  const resolvedSource = entry?.result?.source;
  const resolvedPluginId =
    entry?.result?.pluginId ?? (route.kind === 'plugin' ? route.plugin.pluginId : undefined);
  const matchedPluginInfo = usePluginStore((s) =>
    resolvedPluginId ? (s.plugins.find((p) => p.pluginId === resolvedPluginId) ?? null) : null,
  );
  const hasRegisteredRightSlot = useUiStore((s) =>
    resolvedPluginId ? Boolean(s.rightSidePluginSlots[toPluginTabId(resolvedPluginId)]?.register) : false,
  );
  const canDirectOpenPlugin = Boolean(
    resolvedPluginId &&
      (hasRegisteredRightSlot ||
        (matchedPluginInfo?.enabled &&
          matchedPluginInfo.trusted !== false &&
          matchedPluginInfo.rightSide?.register)),
  );

  const pluginOpenTarget = React.useMemo(
    () =>
      resolvePluginLinkOpenTarget({
        pluginId: resolvedPluginId,
        ruleId: route.kind === 'plugin' ? route.plugin.ruleId : undefined,
        pattern: route.kind === 'plugin' ? route.plugin.pattern : undefined,
        openViewIdTemplate: route.kind === 'plugin' ? route.plugin.openViewIdTemplate : undefined,
        openSheet: route.kind === 'plugin' ? route.plugin.openSheet : undefined,
        normalizedUrl: route.normalizedUrl,
        params: route.kind === 'plugin' ? route.plugin.params : undefined,
        card: resolvedCard,
        canDirectOpenRightSide: canDirectOpenPlugin,
      }),
    [canDirectOpenPlugin, resolvedCard, resolvedPluginId, route],
  );

  const linkText = React.useMemo(() => extractPlainChildrenText(children), [children]);

  const labelPresentation = React.useMemo(
    () =>
      resolveLabelPresentation({
        route,
        markdownText: linkText,
        card: resolvedCard,
        pluginOverride: labelOverride,
        canDirectOpenPlugin,
      }),
    [route, linkText, resolvedCard, labelOverride, canDirectOpenPlugin],
  );

  const handleHoverStart = React.useCallback(() => {
    if (!shouldFetchCard) return;
    if (cache.isHostUnimplemented(hostId)) return;
    const existing = cache.get(hostId, route.normalizedUrl);
    const isPluginBacked = Boolean(
      route.kind === 'plugin' ||
        resolvedPluginId ||
        existing?.pluginId ||
        existing?.result?.source === 'plugin',
    );
    const isHoverStale = Boolean(
      existing &&
        (existing.stale ||
          (isPluginBacked &&
            existing.status === 'ready' &&
            Date.now() - existing.updatedAt >= PLUGIN_LINK_PREVIEW_HOVER_TTL_MS)),
    );
    if (existing && existing.status !== 'idle' && !isHoverStale) return;
    void cache.fetch({
      hostId,
      url: route.normalizedUrl,
      workspaceId: workspaceRoot || undefined,
      routeKind: route.kind,
      pluginId: resolvedPluginId,
      allowWebPreview: webPreviewEnabled,
      force: isHoverStale,
      staleWhileRevalidate: Boolean(existing?.status === 'ready' && existing.result?.ok),
      fetcher,
    });
  }, [
    shouldFetchCard,
    cache,
    hostId,
    route.normalizedUrl,
    route.kind,
    resolvedPluginId,
    workspaceRoot,
    webPreviewEnabled,
    fetcher,
  ]);

  const handleOpenInRightSide = React.useCallback(() => {
    if (route.kind === 'shell') {
      useTerminalStore.getState().setActiveTask(route.shell.taskId);
      const ui = useUiStore.getState();
      ui.openModuleInPane(0, 'terminal');
      ui.selectItemForSheet(0, route.shell.taskId);
      return;
    }
    if (route.kind === 'folder') {
      useWorkspaceStore.getState().openRightSideForFolder(rawFilePath ?? route.folder.folderPath, 0, {
        baseDir,
        workspaceRoot: originWorkspaceRoot ?? workspaceRoot,
      });
      return;
    }
    if (route.kind === 'file') {
      const targetPath = rawFilePath ?? route.file.filePath;
      if (isImageFilePath(targetPath)) {
        const name = targetPath.split(/[\\/]/).pop() || targetPath;
        openMediaLightbox([
          {
            id: `md-smart-img:${targetPath}`,
            kind: 'image',
            name,
            localPath: targetPath,
            baseDir,
            workspaceRoot: originWorkspaceRoot ?? workspaceRoot,
          },
        ]);
        return;
      }
      useWorkspaceStore.getState().openRightSideForFile(targetPath, 0, {
        baseDir,
        workspaceRoot: originWorkspaceRoot ?? workspaceRoot,
        startLine: route.file.startLine,
      });
      return;
    }
    if (/^https?:\/\//i.test(href)) {
      useBrowserStore.getState().openUrlInRightBrowser(href, undefined, {
        openSheet: true,
        title: resolvedCard?.title || linkText || undefined,
      });
      return;
    }
    useUiStore.getState().openModuleInPane(0, 'browser');
  }, [baseDir, href, linkText, originWorkspaceRoot, rawFilePath, resolvedCard?.title, route, workspaceRoot]);

  const tryDirectOpenPluginInRightSide = React.useCallback(
    (targetPluginId?: string): boolean => {
      const cleanId = (targetPluginId || resolvedPluginId || '').trim();
      if (!cleanId) return false;
      const pluginInfo =
        cleanId === resolvedPluginId
          ? matchedPluginInfo
          : (usePluginStore.getState().plugins.find((p) => p.pluginId === cleanId) ?? null);
      ensurePluginRightSideSlotRegistered(cleanId, pluginInfo);
      const opened = useUiStore.getState().openPluginInPane(0, cleanId, {
        ...(pluginOpenTarget.openViewId ? { viewId: pluginOpenTarget.openViewId } : {}),
        ...(pluginOpenTarget.openSheet !== undefined
          ? { openSheet: pluginOpenTarget.openSheet }
          : pluginOpenTarget.openViewId
            ? { openSheet: true }
            : {}),
        optimisticTitle:
          resolvedCard?.title || labelPresentation.displayName || linkText || undefined,
        optimisticSubtitle: resolvedCard?.subtitle || undefined,
        canonicalUrl: resolvedCard?.canonicalUrl || route.href || href || undefined,
      });
      if (opened && pluginOpenTarget.openViewId) {
        const threadAnchor = parseThreadAnchorFromUrl(route.href || href);
        if (threadAnchor) {
          scheduleSduiThreadJump({
            viewId: pluginOpenTarget.openViewId,
            anchorId: threadAnchor.anchorId,
            rawFragment: threadAnchor.rawFragment,
            kind: threadAnchor.kind,
            ...(threadAnchor.numericId ? { numericId: threadAnchor.numericId } : {}),
          });
        }
      }
      return opened;
    },
    [
      href,
      labelPresentation.displayName,
      linkText,
      matchedPluginInfo,
      pluginOpenTarget.openSheet,
      pluginOpenTarget.openViewId,
      resolvedCard?.subtitle,
      resolvedCard?.title,
      resolvedPluginId,
      route.href,
    ],
  );

  const handleOpenPlugin = React.useCallback(
    (pluginId?: string) => {
      if (tryDirectOpenPluginInRightSide(pluginId)) {
        return;
      }
      if (/^https?:\/\//i.test(href)) {
        useBrowserStore.getState().openUrlInRightBrowser(href, undefined, {
          openSheet: true,
          title: resolvedCard?.title || linkText || undefined,
        });
      }
    },
    [href, linkText, resolvedCard?.title, tryDirectOpenPluginInRightSide],
  );

  const handleLinkClick = React.useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      onClick?.(e);
      if (e.defaultPrevented) return;
      if (route.kind === 'shell') {
        e.preventDefault();
        openShellTaskLink(route.shell.taskId);
      } else if (route.kind === 'folder') {
        e.preventDefault();
        useWorkspaceStore.getState().openRightSideForFolder(rawFilePath ?? route.folder.folderPath, 0, {
          baseDir,
          workspaceRoot: originWorkspaceRoot ?? workspaceRoot,
        });
      } else if (route.kind === 'file') {
        e.preventDefault();
        const targetPath = rawFilePath ?? route.file.filePath;
        if (isImageFilePath(targetPath)) {
          const name = targetPath.split(/[\\/]/).pop() || targetPath;
          openMediaLightbox([
            {
              id: `md-smart-img:${targetPath}`,
              kind: 'image',
              name,
              localPath: targetPath,
              baseDir,
              workspaceRoot: originWorkspaceRoot ?? workspaceRoot,
            },
          ]);
          return;
        }
        useWorkspaceStore.getState().openRightSideForFile(targetPath, 0, {
          baseDir,
          workspaceRoot: originWorkspaceRoot ?? workspaceRoot,
          startLine: route.file.startLine,
        });
      } else if (
        route.kind === 'builtin' &&
        (route.builtin.kind === 'session' || route.builtin.kind === 'artifact')
      ) {
        e.preventDefault();
      } else if (
        (route.kind === 'plugin' || resolvedSource === 'plugin') &&
        resolvedPluginId &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.shiftKey &&
        !e.altKey &&
        e.button === 0 &&
        tryDirectOpenPluginInRightSide(resolvedPluginId)
      ) {
        // 插件识别链接左键点击 0ms 直开右侧对应插件与目标 Sheet（design/0078 §8.1），绝不误拉起浏览器。
        e.preventDefault();
      } else if (
        /^https?:\/\//i.test(href) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.shiftKey &&
        !e.altKey &&
        e.button === 0
      ) {
        // 默认收敛进右侧协作浏览器打开（新建或复用标签并展开 Sheet）；按修饰键或右键菜单才外跳系统浏览器。
        e.preventDefault();
        useBrowserStore.getState().openUrlInRightBrowser(href, undefined, {
          openSheet: true,
          title: resolvedCard?.title || linkText || undefined,
        });
      }
    },
    [
      baseDir,
      href,
      linkText,
      onClick,
      originWorkspaceRoot,
      rawFilePath,
      resolvedCard?.title,
      resolvedPluginId,
      resolvedSource,
      route,
      tryDirectOpenPluginInRightSide,
      workspaceRoot,
    ],
  );

  const useExternalUnderlineBaseline = React.useMemo(
    () =>
      shouldRenderExternalLinkBaseline({
        route,
        pluginOverride: labelOverride,
        resolvedSource,
      }),
    [route, labelOverride, resolvedSource],
  );
  // 仅在提交后按 normalizedUrl 记录是否曾以普通下划线外链渲染，规避渲染期 ref 写副作用与换链串态。
  const committedExternalBaselineUrlRef = React.useRef<string | null>(null);
  useIsomorphicLayoutEffect(() => {
    if (useExternalUnderlineBaseline) {
      committedExternalBaselineUrlRef.current = route.normalizedUrl;
    } else if (
      committedExternalBaselineUrlRef.current &&
      committedExternalBaselineUrlRef.current !== route.normalizedUrl
    ) {
      committedExternalBaselineUrlRef.current = null;
    }
  }, [route.normalizedUrl, useExternalUnderlineBaseline]);
  const upgradedFromExternalBaseline =
    !useExternalUnderlineBaseline &&
    committedExternalBaselineUrlRef.current === route.normalizedUrl;
  const shouldMorphLabelMount =
    morphFromIncomplete || morphOnMount || upgradedFromExternalBaseline;
  const suppressStreamAnimateReplay = upgradedFromExternalBaseline || morphOnMount;
  const draggablePayload = React.useMemo(
    () =>
      useExternalUnderlineBaseline
        ? null
        : buildDraggableChipPayload({
            route,
            presentation: labelPresentation,
            rawFilePath,
            pluginId: resolvedPluginId,
            targetOpenViewId: pluginOpenTarget.openViewId,
          }),
    [
      labelPresentation,
      pluginOpenTarget.openViewId,
      rawFilePath,
      resolvedPluginId,
      route,
      useExternalUnderlineBaseline,
    ],
  );
  const isHttpHref = /^https?:\/\//i.test(route.href);
  // 插件命中的裸 URL 自动使用两阶段转义后的语义名，防止原始裸 URL 文本覆盖胶囊显示名（design/0078 §5.3）。
  const shouldUseEscapedPluginDisplayName =
    route.kind === 'plugin' &&
    isPlainTextChildren(children) &&
    isBareUrlLabelText(linkText, href);
  const displayContent =
    shouldUseEscapedPluginDisplayName || children === undefined || children === null
      ? labelPresentation.displayName
      : children;

  return (
    <LinkHoverCard
      href={href}
      route={route}
      card={resolvedCard}
      source={resolvedSource}
      pluginId={resolvedPluginId}
      linkText={linkText}
      workspaceRoot={workspaceRoot}
      baseDir={hoverBaseDir}
      isExternalFolder={isExternalFolder}
      fileSnippetSource={fileSnippetSource}
      defaultSide={defaultSide}
      defaultAlign={defaultAlign}
      bareTrigger
      disableNativeDrag={!useExternalUnderlineBaseline}
      triggerRef={triggerRef}
      className={cn(useExternalUnderlineBaseline && 'inline', className)}
      style={suppressStreamAnimateReplay ? undefined : style}
      data-sd-animate={suppressStreamAnimateReplay ? undefined : sdAnimate}
      title={title}
      onLinkClick={handleLinkClick}
      onHoverStart={handleHoverStart}
      onOpenInRightSide={handleOpenInRightSide}
      onOpenPlugin={handleOpenPlugin}
    >
      {useExternalUnderlineBaseline ? (
        <span
          data-slot="external-link-inline"
          data-route-kind={route.kind}
          className="verdor-external-link"
        >
          <span>{displayContent}</span>
          <span
            data-slot="external-link-icon"
            className="verdor-external-link__icon"
            aria-hidden="true"
          >
            {isHttpHref ? (
              <ExternalLink className="size-3 shrink-0" strokeWidth={1.85} />
            ) : (
              <ArrowUpRight className="size-3 shrink-0" strokeWidth={1.85} />
            )}
          </span>
        </span>
      ) : (
      <InlineLabel
        presentation={labelPresentation}
        draggablePayload={draggablePayload}
        morphOnMount={shouldMorphLabelMount}
        morphOnChange
      >
        {displayContent}
      </InlineLabel>
      )}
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
 * - **流式零 RPC 硬保护**：当链接为 `streamdown:incomplete-link` 或空串时，立即返回静态 `<span>`
 *   （`data-slot="incomplete-thread-link"`），**零** RPC 调用且不挂载 PreviewCard；
 * - **三段式行内 Label**：正式链接统一以 {@link InlineLabel} 呈现独立色系与尾标克制语义
 *   （本地文件/Diff/图片无尾标，外链/会话/插件保留尾标或状态徽标）；
 * - **隐私开关联动**：监听 `useUiStore.webPreviewEnabled`，关闭时公网链接直接降级 Tooltip 零抓包。
 */
export function SmartThreadLink({
  href,
  children,
  className,
  style,
  'data-sd-animate': sdAnimate,
  morphOnMount = false,
  title,
  onClick,
  node: _node,
  pluginLinkRules: propRules,
  labelOverride,
  defaultSide,
  defaultAlign,
  cache = linkPreviewCache,
  fetcher,
  fileSnippetSource,
  baseDir,
  workspaceRoot: propWorkspaceRoot,
}: SmartThreadLinkProps) {
  const contextRules = React.useContext(PluginLinkRulesContext);
  const storePlugins = usePluginStore((s) => s.plugins);
  const storePluginsEnabled = usePluginStore((s) => s.pluginsEnabled);
  const derivedStoreRules = React.useMemo(
    () =>
      propRules !== undefined || contextRules !== UNSET_CONTEXT_PLUGIN_LINK_RULES
        ? UNSET_CONTEXT_PLUGIN_LINK_RULES
        : buildPluginLinkRulesFromPlugins(storePlugins, storePluginsEnabled),
    [contextRules, propRules, storePlugins, storePluginsEnabled],
  );
  const pluginLinkRules =
    propRules ??
    (contextRules !== UNSET_CONTEXT_PLUGIN_LINK_RULES ? contextRules : derivedStoreRules);

  const webPreviewEnabled = useUiStore((s) => s.webPreviewEnabled);
  const activeNodeId = useConnectionStore(
    (s) => s.activeNodeId || s.connection.endpointAddress || 'default',
  );

  const initialRoute = React.useMemo(
    () =>
      classifyLinkTarget(href, {
        pluginLinkRules,
        webLinkPreviewEnabled: webPreviewEnabled,
      }),
    [href, pluginLinkRules, webPreviewEnabled],
  );

  // 结合当前文档 baseDir、虚拟项目挂载与工作区目录缓存归一化本地文件/文件夹链接
  const resolvedFileContext = useResolvedWorkspaceLink({
    route: initialRoute,
    baseDir,
    workspaceRoot: propWorkspaceRoot,
  });

  const incompleteStateRef = React.useRef<{
    readonly had: boolean;
    readonly predicted: boolean;
    readonly settledHref: string | null;
  }>({ had: false, predicted: false, settledHref: null });

  // 流式未闭合链接严格守卫：零 RPC 请求、零 PreviewCard 挂载；
  // 若文本本身已可识别为本地文件/目录（如 `streamBlurPlugin.ts`），直接渲染同尺 InlineLabel 骨架，
  // 杜绝右括号到达后从「蓝字下划线」突变为「带图标胶囊」且重播隐身闪烁（BUG 0122）。
  const isIncompleteRoute = resolvedFileContext.route.kind === 'incomplete';
  const incompleteText = React.useMemo(
    () => (isIncompleteRoute ? extractPlainChildrenText(children).trim() : ''),
    [children, isIncompleteRoute],
  );
  const predictedIncompletePresentation = React.useMemo(() => {
    if (!isIncompleteRoute || !incompleteText) return null;
    const guessed = classifyLinkTarget(incompleteText);
    if (guessed.kind !== 'file' && guessed.kind !== 'folder') return null;
    return resolveLabelPresentation({
      route: guessed,
      markdownText: incompleteText,
    });
  }, [incompleteText, isIncompleteRoute]);
  const isPredictedIncompleteLabel = Boolean(predictedIncompletePresentation);
  const resolvedRouteHref = isIncompleteRoute ? null : resolvedFileContext.route.href;

  useIsomorphicLayoutEffect(() => {
    if (isIncompleteRoute) {
      incompleteStateRef.current = {
        had: true,
        predicted: isPredictedIncompleteLabel,
        settledHref: null,
      };
      return;
    }
    const prev = incompleteStateRef.current;
    if (prev.had) {
      if (prev.settledHref === null) {
        incompleteStateRef.current = { ...prev, settledHref: resolvedRouteHref };
      } else if (prev.settledHref !== resolvedRouteHref) {
        incompleteStateRef.current = { had: false, predicted: false, settledHref: null };
      }
    }
  }, [isIncompleteRoute, isPredictedIncompleteLabel, resolvedRouteHref]);

  if (resolvedFileContext.route.kind === 'incomplete') {
    if (predictedIncompletePresentation) {
      return (
        <span
          data-slot="incomplete-thread-link"
          data-predicted-label="true"
          data-sd-animate={sdAnimate}
          style={style}
          className={cn('inline-flex max-w-full align-baseline', className)}
        >
          <InlineLabel presentation={predictedIncompletePresentation}>
            {children}
          </InlineLabel>
        </span>
      );
    }
    return (
      <span
        data-slot="incomplete-thread-link"
        data-sd-animate={sdAnimate}
        style={style}
        className={cn(
          'thread-link text-emphasis/75 underline decoration-emphasis/30 underline-offset-4',
          className,
        )}
      >
        {children}
      </span>
    );
  }

  // 若该链接刚刚从流式未闭合态闭合转正，或由外层慢速识别升格挂载，禁止将保护窗口内的 data-sd-animate 重放一遍导致先隐身再弹回。
  const incompleteSnap = incompleteStateRef.current;
  const transitionedFromIncomplete =
    incompleteSnap.had &&
    (incompleteSnap.settledHref === null || incompleteSnap.settledHref === resolvedFileContext.route.href);
  const shouldMorphToLabel = transitionedFromIncomplete && !incompleteSnap.predicted;
  const suppressInitialStreamAnimate = transitionedFromIncomplete || morphOnMount;

  return (
    <ResolvedSmartThreadLink
      href={resolvedFileContext.route.href}
      route={resolvedFileContext.route}
      rawFilePath={resolvedFileContext.rawTargetPath}
      baseDir={baseDir}
      hoverBaseDir={
        resolvedFileContext.isResolvedInWorkspace || resolvedFileContext.isExternalTarget
          ? undefined
          : baseDir
      }
      isExternalFolder={
        !resolvedFileContext.isResolvedInWorkspace &&
        Boolean(resolvedFileContext.isExternalTarget) &&
        resolvedFileContext.route.kind === 'folder'
      }
      originWorkspaceRoot={resolvedFileContext.originWorkspaceRoot}
      hostId={activeNodeId}
      workspaceRoot={resolvedFileContext.workspaceRoot}
      webPreviewEnabled={webPreviewEnabled}
      className={className}
      style={suppressInitialStreamAnimate ? undefined : style}
      data-sd-animate={suppressInitialStreamAnimate ? undefined : sdAnimate}
      morphFromIncomplete={shouldMorphToLabel}
      morphOnMount={morphOnMount}
      title={title}
      onClick={onClick}
      labelOverride={labelOverride}
      defaultSide={defaultSide}
      defaultAlign={defaultAlign}
      cache={cache}
      fetcher={fetcher}
      fileSnippetSource={fileSnippetSource}
    >
      {children}
    </ResolvedSmartThreadLink>
  );
}
