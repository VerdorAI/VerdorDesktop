/**
 * `[Renderer]` 会话链接右键上下文菜单与惰性预览头组件模块（对应 `design/0015 §3`、`spec/0008` 与 `spec/0011`）。
 */

import * as React from 'react';
import { ContextMenu } from '@base-ui/react/context-menu';
import {
  Copy,
  ExternalLink,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  Hash,
  PanelRightOpen,
  SquareTerminal,
} from 'lucide-react';
import type { LinkCardData, PreviewLinkSourceKind } from '@shared/types/index';
import { useIsInsideModal } from '@/components/ui/modal-layer-context';
import {
  getRevealInFileManagerLabel,
  openLocalFileWithFeedback,
  resolvePhysicalLocalPath,
  revealLocalPathWithFeedback,
  useCanOpenLocalFiles,
} from '@/lib/localFileActions';
import { cn } from '@/lib/utils';
import { useBrowserStore } from '@/stores/browser.store';
import { resolveSessionMounts, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { sanitizeWorkspaceRpcRoot } from '@/stores/workspace/helpers';
import { formatFileReference } from './FileHoverCard';
import type { ClassifiedLinkTarget } from './linkRouter';
import { UniversalLinkCard } from './UniversalLinkCard';

// ==============================
// 导出右键上下文菜单属性与引用派生
// ==============================

/**
 * {@link LinkContextMenu} 线程链接右键上下文菜单组件属性。
 */
export interface LinkContextMenuProps {
  /** 目标链接原始 `href` 地址。 */
  readonly href: string;
  /** 可选链接展示文本，用作「复制 Markdown」时的默认锚点文字。 */
  readonly linkText?: string;
  /** 由 `classifyLinkTarget` 产出的五路路由分类结果（详见 {@link ClassifiedLinkTarget}）。 */
  readonly route: ClassifiedLinkTarget;
  /** 可选已解析的预览卡片数据；存在时在菜单顶部以只读 `inert` 模式展示。 */
  readonly card?: LinkCardData | null;
  /** 链接预览卡片的解析来源类别。 */
  readonly source?: PreviewLinkSourceKind;
  /** 由插件规则生成卡片时关联的插件标识。 */
  readonly pluginId?: string;
  /** 右键菜单展开状态变更回调（常用于协调互斥关闭 HoverCard）。 */
  readonly onOpenChange?: (open: boolean) => void;
  /** 自定义「在 Right Side 打开」操作处理器；省略时默认打开文件面板或内置浏览器面板。 */
  readonly onOpenInRightSide?: () => void;
  /** 目标路径是否为当前仓库之外的外部文件夹（用于显示准确的非工作区提示）。 */
  readonly isExternalFolder?: boolean;
  /** 可选所属工作区物理根目录（用于解析文件/文件夹真实本机路径，BUG 0172）。 */
  readonly workspaceRoot?: string;
  /** 可选文档基准目录（用于解析相对文件/文件夹真实本机路径，BUG 0172）。 */
  readonly baseDir?: string;
  /** 可选自定义右键菜单触发包装类名（默认 `'inline'`；Flex 收缩截断场景可传 `'block min-w-0 max-w-full overflow-hidden'`）。 */
  readonly triggerClassName?: string;
  /** 被菜单触发器包裹的链接节点（通常为 `PreviewCard.Trigger`）。 */
  readonly children: React.ReactNode;
}

/**
 * `[Renderer]` 根据分类路由结果派生「复制引用编号」操作生成的短引用文本。
 *
 * @param route - 已分类的链接目标结构
 * @returns 文件引用（如 `src/a.ts:12`）、内置引用标签（如 `owner/repo#142`）、插件参数标识或宿主名
 */
export function deriveLinkCitationText(route: ClassifiedLinkTarget): string {
  switch (route.kind) {
    case 'file':
      return formatFileReference(route.file);
    case 'folder':
      return route.folder.folderPath;
    case 'shell':
      return `shell:${route.shell.taskId}`;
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

// ==============================
// 私有剪贴板与外部链接安全辅助
// ==============================

async function copyTextSafe(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // 无头测试环境或权限受限上下文下安全忽略剪贴板异常
  }
}

function openExternalUrlSafe(url: string): void {
  if (!/^https?:\/\//i.test(url)) return;
  try {
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch {
    // 忽略被宿主或弹窗策略拦截的窗口打开异常
  }
}

// ==============================
// 导出线程链接右键上下文菜单组件
// ==============================

/**
 * `[Renderer]` 包裹会话内链接的右键上下文菜单（`design/0015 §3`）。
 *
 * @remarks
 * - **悬浮预览互斥与遮挡计数**：菜单打开时通过 `onOpenChange` 立即通知上层抑制并关闭 HoverCard，
 *   同时增减 {@link useUiStore} 的 `popoverOpenCount` 以遮挡 Electron 右侧栏原生 `WebContentsView`；
 *   组件卸载时若菜单仍处于打开状态，会自动扣减计数防止计数器泄漏；
 * - **惰性预览头**：顶部以 `inert` 只读状态复用 {@link UniversalLinkCard} 或文件/网址摘要卡片，避免菜单内二次触发交互；
 * - **安全外链打开**：仅对 `http:` / `https:` 链接暴露「在默认浏览器打开」项，并始终附加 `noopener,noreferrer`。
 *
 * @param props - 上下文菜单配置，详见 {@link LinkContextMenuProps}
 * @returns 带右键 Portal 菜单的包裹容器元素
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
  isExternalFolder = false,
  workspaceRoot,
  baseDir,
  triggerClassName = 'inline',
  children,
}: LinkContextMenuProps) {
  const isOpenRef = React.useRef(false);
  const insideModal = useIsInsideModal();
  const canOpenLocal = useCanOpenLocalFiles();
  const storeWorkspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const currentSession = useSessionStore((s) => s.view.session);
  const projectsById = useProjectStore((s) => s.projectsById);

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
  const revealLabel = getRevealInFileManagerLabel();

  const physicalLocalPath = React.useMemo(() => {
    if (route.kind !== 'file' && route.kind !== 'folder') return null;
    const rawTarget = route.kind === 'file' ? route.file.filePath : route.folder.folderPath;
    const resolvedRoot =
      sanitizeWorkspaceRpcRoot(workspaceRoot) || sanitizeWorkspaceRpcRoot(storeWorkspaceRoot);
    const mounts = resolveSessionMounts(currentSession, projectsById);
    return resolvePhysicalLocalPath({
      filePath: rawTarget,
      workspaceRoot: resolvedRoot,
      baseDir,
      mounts,
    });
  }, [baseDir, currentSession, projectsById, route, storeWorkspaceRoot, workspaceRoot]);

  const handleOpenRightSide = React.useCallback(() => {
    if (isHttpLink) {
      useBrowserStore.getState().openUrlInRightBrowser(href);
      return;
    }
    if (onOpenInRightSide) {
      onOpenInRightSide();
      return;
    }
    if (route.kind === 'shell') {
      useTerminalStore.getState().setActiveTask(route.shell.taskId);
      const ui = useUiStore.getState();
      ui.openModuleInPane(0, 'terminal');
      ui.selectItemForSheet(0, route.shell.taskId);
      return;
    }
    if (route.kind === 'folder') {
      useWorkspaceStore.getState().openRightSideForFolder(route.folder.folderPath);
      return;
    }
    if (route.kind === 'file') {
      useWorkspaceStore.getState().openRightSideForFile(route.file.filePath, 0, {
        startLine: route.file.startLine,
      });
      return;
    }
    useUiStore.getState().openModuleInPane(0, 'browser');
  }, [href, isHttpLink, onOpenInRightSide, route]);

  return (
    <ContextMenu.Root onOpenChange={handleOpenChange}>
      <ContextMenu.Trigger className={triggerClassName}>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner
          sideOffset={6}
          collisionPadding={12}
          className={insideModal ? 'z-[calc(var(--z-modal)+1)] outline-none' : 'z-[var(--z-popover)] outline-none'}
        >
          <ContextMenu.Popup
            data-link-context-menu="true"
            className={cn(
              'w-[min(320px,calc(100vw-24px))] overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-[var(--shadow-menu)] outline-none',
            )}
          >
            {/* 顶部只读惰性预览头部 */}
            <div className="mb-1.5">
              {card ? (
                <UniversalLinkCard
                  card={card}
                  source={source}
                  iconHint={route.kind === 'plugin' ? route.plugin.icon : undefined}
                  pluginId={pluginId}
                  inert
                  className="w-full max-w-none rounded-lg border-border/70 shadow-none"
                />
              ) : route.kind === 'shell' ? (
                <div
                  inert
                  data-slot="link-context-shell-header"
                  className="pointer-events-none select-none flex items-center gap-2 rounded-lg border border-border/70 bg-muted/45 px-2.5 py-2"
                >
                  <SquareTerminal
                    className="size-4 shrink-0 text-[var(--label-session,var(--emphasis))]"
                    strokeWidth={1.75}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-[12px] font-medium text-foreground">
                      {markdownLabel}
                    </div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground">
                      {`shell:${route.shell.taskId}`}
                    </div>
                  </div>
                </div>
              ) : route.kind === 'folder' ? (
                <div
                  inert
                  data-slot="link-context-folder-header"
                  className="pointer-events-none select-none flex items-center gap-2 rounded-lg border border-border/70 bg-muted/45 px-2.5 py-2"
                >
                  <Folder
                    className="size-4 shrink-0 text-[var(--label-folder,var(--verdor-lapis))]"
                    strokeWidth={1.75}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-[12px] font-medium text-foreground">
                      {route.folder.folderPath}
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {isExternalFolder ? '外部文件夹 · 暂不支持浏览目录' : '项目文件夹'}
                    </div>
                  </div>
                </div>
              ) : route.kind === 'file' ? (
                <div
                  inert
                  data-slot="link-context-file-header"
                  className="pointer-events-none select-none flex items-center gap-2 rounded-lg border border-border/70 bg-muted/45 px-2.5 py-2"
                >
                  <FileCode2 className="size-4 shrink-0 text-emphasis" strokeWidth={1.75} />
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
              <ContextMenu.Item
                onClick={handleOpenRightSide}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
              >
                <PanelRightOpen className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                <span>
                  {isHttpLink
                    ? '在右侧浏览器打开'
                    : route.kind === 'folder'
                      ? '在文件树中选中'
                      : '在右侧面板打开'}
                </span>
              </ContextMenu.Item>

              {isHttpLink ? (
                <ContextMenu.Item
                  onClick={() => openExternalUrlSafe(href)}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                >
                  <ExternalLink className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                  <span>在外部浏览器打开</span>
                </ContextMenu.Item>
              ) : null}

              {canOpenLocal && physicalLocalPath && route.kind === 'file' ? (
                <ContextMenu.Item
                  data-slot="link-context-open-default"
                  onClick={() => void openLocalFileWithFeedback(physicalLocalPath)}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                >
                  <ExternalLink className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                  <span>使用系统默认应用打开</span>
                </ContextMenu.Item>
              ) : null}

              {canOpenLocal && physicalLocalPath && (route.kind === 'file' || route.kind === 'folder') ? (
                <ContextMenu.Item
                  data-slot="link-context-reveal-in-folder"
                  onClick={() => void revealLocalPathWithFeedback(physicalLocalPath)}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                >
                  <FolderOpen className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                  <span>{revealLabel}</span>
                </ContextMenu.Item>
              ) : null}

              <ContextMenu.Separator className="my-1 h-px bg-border/80" />

              <ContextMenu.Item
                onClick={() => void copyTextSafe(href)}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
              >
                <Copy className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                <span>复制链接</span>
              </ContextMenu.Item>

              <ContextMenu.Item
                onClick={() => void copyTextSafe(`[${markdownLabel}](${href})`)}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
              >
                <FileText className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                <span>复制 Markdown</span>
              </ContextMenu.Item>

              <ContextMenu.Item
                onClick={() => void copyTextSafe(citationText)}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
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
