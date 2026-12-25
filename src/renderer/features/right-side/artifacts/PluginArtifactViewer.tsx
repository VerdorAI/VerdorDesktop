/**
 * `[Renderer]` 开放插件扩展产物查看器（`artifact.type@v1` / `design/0071 §2.4` / `plan/0083` Stage 4A）。
 *
 * @remarks
 * 当产物类型由已启用且可用的开放插件提供（`viewerKind` 为 `'sdui'` 或 `'iframe'`）时，
 * 复用 {@link PluginPaneContent} 以标准协议 `slot="sheet"` 与 `viewId="artifact:<artifactId>@v<version>"`
 * 渲染专属视图，并在顶栏提供「查看原始文件」切页按钮；当插件缺失、停用、熔断或渲染异常时，
 * 自动安全降级至 {@link ArtifactFallbackView} 展示原始文件与前往扩展市场入口。
 */

import * as React from 'react';
import { Eye, FileCode2, Puzzle } from 'lucide-react';
import type { ArtifactTypeDescriptorDto } from '@shared/types/artifact';
import type { PluginInfoDto } from '@shared/types/index';
import { PluginPaneContent } from '@/features/plugins/PluginPaneContent';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { usePluginStore } from '@/stores/plugin.store';
import { ArtifactFallbackView } from './ArtifactFallbackView';
import type { ArtifactFallbackReason, PluginArtifactViewerProps } from './viewer-types';

// ==============================
// 导出辅助纯函数：构造插件视图标识与判定可用性
// ==============================

/**
 * 构造 `artifact.type@v1` 插件查看器的规范 `viewId`（`design/0071 §2.4`）。
 */
export function buildPluginArtifactViewId(artifactId: string, version: number): string {
  const cleanId = artifactId.trim();
  const safeVersion = Math.max(1, Math.floor(version));
  return `artifact:${cleanId}@v${safeVersion}`;
}

/**
 * 根据服务端类型描述符与本地已发现插件清单判定插件查看器是否可直接挂载或应降级。
 */
export function resolvePluginViewerAvailability(input: {
  readonly typeDescriptor: ArtifactTypeDescriptorDto | null;
  readonly providerPluginId: string;
  readonly plugins: readonly PluginInfoDto[];
}): { readonly canRenderPlugin: boolean; readonly fallbackReason: ArtifactFallbackReason } {
  const { typeDescriptor, providerPluginId, plugins } = input;
  const matchedPlugin = providerPluginId
    ? plugins.find((item) => item.pluginId === providerPluginId)
    : undefined;

  const isCircuitBroken = Boolean(
    matchedPlugin &&
      (matchedPlugin.state === 'error' ||
        /circuit|熔断|crash/i.test(matchedPlugin.lastError || '')),
  );

  if (isCircuitBroken) {
    return { canRenderPlugin: false, fallbackReason: 'plugin_circuit_open' };
  }

  if (matchedPlugin && (!matchedPlugin.enabled || matchedPlugin.state === 'disabled' || matchedPlugin.state === 'stopped')) {
    return { canRenderPlugin: false, fallbackReason: 'plugin_disabled' };
  }

  if (!providerPluginId) {
    return { canRenderPlugin: false, fallbackReason: 'unsupported_type' };
  }

  if (!typeDescriptor) {
    return { canRenderPlugin: false, fallbackReason: 'plugin_missing' };
  }

  if (!typeDescriptor.available) {
    return {
      canRenderPlugin: false,
      fallbackReason: matchedPlugin ? 'plugin_disabled' : 'plugin_missing',
    };
  }

  const supportsViewer =
    typeDescriptor.viewerKind === 'sdui' || typeDescriptor.viewerKind === 'iframe';
  if (!supportsViewer) {
    return { canRenderPlugin: false, fallbackReason: 'unsupported_type' };
  }

  // 插件清单已同步但目标插件不在其中时，按缺失降级而非悬空等待。
  if (plugins.length > 0 && !matchedPlugin) {
    return { canRenderPlugin: false, fallbackReason: 'plugin_missing' };
  }

  return { canRenderPlugin: true, fallbackReason: 'raw_inspect' };
}

// ==============================
// 私有错误边界（防止插件视图同步异常击穿工作台）
// ==============================

interface PluginViewerBoundaryProps {
  readonly resetKey: string;
  readonly onCaughtError: () => void;
  readonly children: React.ReactNode;
}

interface PluginViewerBoundaryState {
  readonly hasError: boolean;
}

class PluginViewerErrorBoundary extends React.Component<
  PluginViewerBoundaryProps,
  PluginViewerBoundaryState
> {
  state: PluginViewerBoundaryState = { hasError: false };

  static getDerivedStateFromError(): PluginViewerBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(): void {
    this.props.onCaughtError();
  }

  componentDidUpdate(prevProps: PluginViewerBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  render(): React.ReactNode {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

// ==============================
// 导出开放插件产物查看器组件
// ==============================

/**
 * `[Renderer]` 开放插件类型产物查看器，支持专属视图与原始文件只读视图即时切换及缺插件自动降级。
 */
export const PluginArtifactViewer: React.FC<PluginArtifactViewerProps> = ({
  artifact,
  artifactNodeId,
  version,
  files,
  typeDescriptor,
  onOpenMarket,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  const plugins = usePluginStore((s) => s.plugins);
  const [inspectRaw, setInspectRaw] = React.useState(false);
  const [runtimeFailed, setRuntimeFailed] = React.useState(false);

  const providerPluginId = (
    typeDescriptor?.providerPluginId ||
    artifact.providerPluginId ||
    ''
  ).trim();
  const viewId = buildPluginArtifactViewId(artifact.artifactId, version);

  // 切换产物或版本时复位运行时异常态与原始文件临时切页。
  React.useEffect(() => {
    setRuntimeFailed(false);
    setInspectRaw(false);
  }, [artifact.artifactId, version, providerPluginId]);

  const availability = React.useMemo(
    () =>
      resolvePluginViewerAvailability({
        typeDescriptor,
        providerPluginId,
        plugins,
      }),
    [plugins, providerPluginId, typeDescriptor],
  );

  if (!availability.canRenderPlugin || runtimeFailed) {
    const reason = runtimeFailed ? 'plugin_circuit_open' : availability.fallbackReason;
    return (
      <ArtifactFallbackView
        artifact={artifact}
        artifactNodeId={artifactNodeId}
        version={version}
        files={files}
        reason={reason}
        providerPluginId={providerPluginId || undefined}
        onOpenMarket={onOpenMarket}
        onRetryPluginView={
          runtimeFailed
            ? () => {
                setRuntimeFailed(false);
              }
            : undefined
        }
        className={className}
      />
    );
  }

  const displayTypeName = (typeDescriptor?.displayName || t('artifacts.types.custom')).trim();

  return (
    <div
      data-slot="plugin-artifact-viewer"
      data-artifact-id={artifact.artifactId}
      data-artifact-version={version}
      data-plugin-id={providerPluginId}
      data-plugin-view-id={viewId}
      className={cn(
        'flex min-h-0 flex-1 flex-col overflow-hidden bg-background select-none',
        className,
      )}
    >
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-muted/20 px-3.5">
        <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
          <Puzzle className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
          <span className="truncate font-medium text-foreground">{displayTypeName}</span>
        </div>

        <button
          type="button"
          data-slot="plugin-artifact-raw-toggle"
          aria-pressed={inspectRaw}
          onClick={() => setInspectRaw((prev) => !prev)}
          className={cn(
            'inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] font-medium tx-fast',
            inspectRaw
              ? 'bg-accent text-foreground'
              : 'text-muted-foreground hover:bg-accent/70 hover:text-foreground',
          )}
        >
          {inspectRaw ? (
            <>
              <Eye className="size-3" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('artifacts.actions.viewRendered')}</span>
            </>
          ) : (
            <>
              <FileCode2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('artifacts.actions.viewRawFiles')}</span>
            </>
          )}
        </button>
      </div>

      {inspectRaw ? (
        <ArtifactFallbackView
          artifact={artifact}
          artifactNodeId={artifactNodeId}
          version={version}
          files={files}
          reason="raw_inspect"
          providerPluginId={providerPluginId}
          onOpenMarket={onOpenMarket}
        />
      ) : (
        <div
          data-slot="plugin-artifact-content"
          className="min-h-0 flex-1 overflow-y-auto p-4 text-[12.5px]"
        >
          <PluginViewerErrorBoundary
            resetKey={`${providerPluginId}::${viewId}`}
            onCaughtError={() => setRuntimeFailed(true)}
          >
            <PluginPaneContent
              pluginId={providerPluginId}
              slot="sheet"
              viewId={viewId}
              onOpenPluginDetail={onOpenMarket}
            />
          </PluginViewerErrorBoundary>
        </div>
      )}
    </div>
  );
};
PluginArtifactViewer.displayName = 'PluginArtifactViewer';
