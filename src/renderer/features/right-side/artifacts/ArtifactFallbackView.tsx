/**
 * `[Renderer]` 产物原始文件浏览与插件缺失/停用/熔断降级只读视图（`design/0071 §2.4` / `plan/0083` Stage 4A）。
 *
 * @remarks
 * 当扩展产物对应的 `artifact.type@v1` 插件未安装、已停用或触发异常保护熔断，或用户主动点击
 * 「查看原始文件」时，呈现温和诚实的提示并允许安全浏览当前版本的文件列表与 UTF-8 源码（`select-text`），
 * 同时提供前往扩展市场安装或启用对应扩展的快捷入口。
 */

import * as React from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  FileCode2,
  FileText,
  Puzzle,
  RefreshCw,
  Store,
} from 'lucide-react';
import type { ArtifactVersionFileDto } from '@shared/types/artifact';
import { FileTypeColorIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatBytes } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useArtifactStore } from '@/stores/artifact.store';
import { resolveArtifactTargetNodeId } from './artifactDeviceHelpers';
import type { ArtifactFallbackReason, ArtifactFallbackViewProps } from './viewer-types';

// ==============================
// 私有文本与二进制检测辅助
// ==============================

const BINARY_MIME_PREFIXES = ['image/', 'audio/', 'video/', 'font/'] as const;
const BINARY_MIME_EXACT = new Set([
  'application/octet-stream',
  'application/pdf',
  'application/zip',
  'application/gzip',
  'application/x-tar',
  'application/wasm',
]);

function isLikelyBinaryMime(mimeType: string): boolean {
  const clean = (mimeType || '').trim().toLowerCase().split(';')[0]?.trim() ?? '';
  if (!clean) return false;
  if (clean === 'image/svg+xml') return false;
  if (BINARY_MIME_EXACT.has(clean)) return true;
  return BINARY_MIME_PREFIXES.some((prefix) => clean.startsWith(prefix));
}

function decodeUtf8TextOrNull(bytes: Uint8Array): string | null {
  const probeLen = Math.min(bytes.byteLength, 8192);
  for (let i = 0; i < probeLen; i += 1) {
    if (bytes[i] === 0) return null;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function pickInitialFile(files: readonly ArtifactVersionFileDto[]): ArtifactVersionFileDto | null {
  if (files.length === 0) return null;
  const firstText = files.find((f) => !isLikelyBinaryMime(f.mimeType));
  return firstText ?? files[0] ?? null;
}

// ==============================
// 导出原始文件与降级只读视图组件
// ==============================

/**
 * `[Renderer]` 产物原始文件只读检查与插件缺失降级视图组件。
 */
export const ArtifactFallbackView: React.FC<ArtifactFallbackViewProps> = ({
  artifact,
  artifactNodeId,
  version,
  files,
  reason = 'raw_inspect',
  providerPluginId,
  onOpenMarket,
  onRetryPluginView,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  const pullBlob = useArtifactStore((s) => s.pullBlob);
  const blobCacheBySha = useArtifactStore((s) => s.blobCacheBySha);
  const resolvedNodeId = resolveArtifactTargetNodeId({
    explicitNodeId: artifactNodeId,
    artifact,
  });

  const [selectedPath, setSelectedPath] = React.useState<string>(
    () => pickInitialFile(files)?.path ?? '',
  );
  const [loadingSha, setLoadingSha] = React.useState<string | null>(null);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  // 版本或文件清单变更时自动校正选中文件，避免残留失效路径。
  React.useEffect(() => {
    if (files.length === 0) {
      setSelectedPath('');
      return;
    }
    if (!files.some((f) => f.path === selectedPath)) {
      setSelectedPath(pickInitialFile(files)?.path ?? '');
    }
  }, [files, selectedPath]);

  const selectedFile = React.useMemo(
    () => files.find((f) => f.path === selectedPath) ?? pickInitialFile(files),
    [files, selectedPath],
  );

  const normalizedSha = selectedFile?.blobSha256.trim().toLowerCase() ?? '';
  const cachedBytes = normalizedSha ? blobCacheBySha[normalizedSha] : undefined;
  const isDeclaredBinary = selectedFile ? isLikelyBinaryMime(selectedFile.mimeType) : false;

  const loadSelectedBlob = React.useCallback(
    async (bypassCache = false) => {
      if (!selectedFile || isDeclaredBinary || !selectedFile.blobSha256) return;
      setLoadingSha(selectedFile.blobSha256);
      setLoadFailed(false);
      try {
        const res = await pullBlob(selectedFile.blobSha256, {
          artifactId: artifact.artifactId,
          bypassCache,
          nodeId: resolvedNodeId,
        });
        if (!res) {
          setLoadFailed(true);
        }
      } catch {
        setLoadFailed(true);
      } finally {
        setLoadingSha((prev) => (prev === selectedFile.blobSha256 ? null : prev));
      }
    },
    [artifact.artifactId, isDeclaredBinary, pullBlob, resolvedNodeId, selectedFile],
  );

  React.useEffect(() => {
    setCopied(false);
    setLoadFailed(false);
    if (!selectedFile || isDeclaredBinary || !normalizedSha) return;
    if (cachedBytes) return;
    void loadSelectedBlob(false);
  }, [cachedBytes, isDeclaredBinary, loadSelectedBlob, normalizedSha, selectedFile]);

  const decodedText = React.useMemo(() => {
    if (!cachedBytes || isDeclaredBinary) return null;
    return decodeUtf8TextOrNull(cachedBytes);
  }, [cachedBytes, isDeclaredBinary]);

  const isBinaryContent = Boolean(
    selectedFile && (isDeclaredBinary || (cachedBytes !== undefined && decodedText === null)),
  );
  const isLoadingSelected = Boolean(
    selectedFile && !isDeclaredBinary && !cachedBytes && loadingSha === selectedFile.blobSha256,
  );

  const handleCopyText = React.useCallback(() => {
    if (decodedText === null || typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(decodedText).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  }, [decodedText]);

  const resolvedPluginLabel = (
    providerPluginId ||
    artifact.providerPluginId ||
    artifact.typeName
  ).trim();
  const showReasonBanner = reason !== 'raw_inspect';
  const showMarketAction = Boolean(
    onOpenMarket && (reason === 'plugin_missing' || reason === 'plugin_disabled'),
  );

  const bannerCopy = resolveBannerCopy(reason, resolvedPluginLabel, t);

  return (
    <div
      data-slot="artifact-fallback-view"
      data-fallback-reason={reason}
      data-artifact-id={artifact.artifactId}
      data-artifact-version={version}
      className={cn(
        'flex min-h-0 flex-1 flex-col overflow-hidden bg-background select-none',
        className,
      )}
    >
      {showReasonBanner ? (
        <div
          data-slot="artifact-fallback-banner"
          role="status"
          className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-border/70 bg-muted/35 px-4 py-3"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            {reason === 'plugin_circuit_open' ? (
              <AlertTriangle
                className="mt-0.5 size-4 shrink-0 text-amber"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            ) : (
              <Puzzle
                className="mt-0.5 size-4 shrink-0 text-emphasis"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            )}
            <div className="min-w-0 space-y-0.5">
              <div className="text-[12.5px] font-medium text-foreground">{bannerCopy.title}</div>
              <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                {bannerCopy.description}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {onRetryPluginView ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-slot="artifact-fallback-retry-btn"
                onClick={onRetryPluginView}
                className="h-7 px-2.5 text-[11.5px]"
              >
                <RefreshCw className="size-3" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('artifacts.actions.retryViewer')}</span>
              </Button>
            ) : null}
            {showMarketAction ? (
              <Button
                type="button"
                variant="default"
                size="sm"
                data-slot="artifact-fallback-market-btn"
                onClick={() => onOpenMarket?.(resolvedPluginLabel || undefined)}
                className="h-7 px-2.5 text-[11.5px]"
              >
                <Store className="size-3" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('artifacts.viewer.goToMarket')}</span>
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {files.length === 0 ? (
        <div
          data-slot="artifact-raw-files-empty"
          className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground"
        >
          <FileCode2 className="size-6 opacity-60" strokeWidth={1.6} aria-hidden="true" />
          <div className="text-[12.5px]">{t('artifacts.viewer.rawFilesEmpty')}</div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden sm:flex-row">
          {/* 左侧：版本原始文件清单 */}
          <div
            data-slot="artifact-raw-files-list"
            role="listbox"
            aria-label={t('artifacts.viewer.rawFilesTitle')}
            className="flex max-h-[180px] shrink-0 flex-col overflow-y-auto border-b border-border/70 bg-muted/20 p-2 sm:max-h-none sm:w-[220px] sm:border-r sm:border-b-0"
          >
            <div className="px-2 pb-1.5 text-[11px] font-medium text-muted-foreground">
              {t('artifacts.viewer.rawFilesTitle')} ({files.length})
            </div>
            <div className="space-y-0.5">
              {files.map((file) => {
                const isSelected = selectedFile?.path === file.path;
                return (
                  <button
                    key={file.path}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-slot="artifact-raw-file-item"
                    data-file-path={file.path}
                    onClick={() => setSelectedPath(file.path)}
                    className={cn(
                      'flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] tx-fast',
                      isSelected
                        ? 'bg-accent text-foreground font-medium'
                        : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                    )}
                  >
                    <FileTypeColorIcon filePath={file.path} size={14} className="shrink-0" />
                    <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]" title={file.path}>
                      {file.path}
                    </span>
                    <span className="shrink-0 text-[10.5px] text-muted-foreground tabular">
                      {formatBytes(file.sizeBytes)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 右侧：UTF-8 源码只读预览区域 */}
          <div
            data-slot="artifact-raw-file-preview"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
          >
            {selectedFile ? (
              <>
                <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-muted/15 px-3">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <FileText
                      className="size-3.5 shrink-0 text-muted-foreground"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <span
                      className="truncate font-mono text-[11.5px] font-medium text-foreground select-text"
                      title={selectedFile.path}
                    >
                      {selectedFile.path}
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground tabular">
                      · {formatBytes(selectedFile.sizeBytes)}
                    </span>
                  </div>

                  {decodedText !== null ? (
                    <button
                      type="button"
                      data-slot="artifact-raw-copy-btn"
                      onClick={handleCopyText}
                      className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                    >
                      {copied ? (
                        <Check className="size-3 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
                      ) : (
                        <Copy className="size-3" strokeWidth={1.75} aria-hidden="true" />
                      )}
                      <span>
                        {copied ? t('artifacts.actions.copied') : t('artifacts.actions.copyContent')}
                      </span>
                    </button>
                  ) : null}
                </div>

                <div className="min-h-0 flex-1 overflow-auto p-3.5">
                  {isBinaryContent ? (
                    <div
                      data-slot="artifact-raw-file-binary"
                      className="flex h-full flex-col items-center justify-center gap-1.5 py-8 text-center text-[12px] text-muted-foreground"
                    >
                      <span>
                        {t('artifacts.viewer.rawFileBinaryHint', {
                          size: formatBytes(selectedFile.sizeBytes),
                        })}
                      </span>
                    </div>
                  ) : isLoadingSelected ? (
                    <div className="py-6 text-[12px] text-muted-foreground">
                      {t('loading.code')}
                    </div>
                  ) : loadFailed ? (
                    <div className="flex flex-col items-center justify-center gap-2 py-8 text-center text-[12px] text-muted-foreground">
                      <span>{t('artifacts.viewer.loadFailed')}</span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void loadSelectedBlob(true)}
                        className="h-7 px-2.5 text-[11.5px]"
                      >
                        {t('artifacts.viewer.reload')}
                      </Button>
                    </div>
                  ) : decodedText !== null ? (
                    <pre
                      data-slot="artifact-raw-file-source"
                      className="m-0 whitespace-pre-wrap break-words font-mono text-[length:var(--code-font-size)] leading-[var(--code-line-height)] text-foreground select-text"
                    >
                      {decodedText}
                    </pre>
                  ) : (
                    <div className="py-6 text-[12px] text-muted-foreground">
                      {t('artifacts.viewer.selectFilePrompt')}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center p-6 text-[12px] text-muted-foreground">
                {t('artifacts.viewer.selectFilePrompt')}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
ArtifactFallbackView.displayName = 'ArtifactFallbackView';

// ==============================
// 私有降级文案映射辅助
// ==============================

function resolveBannerCopy(
  reason: ArtifactFallbackReason,
  pluginLabel: string,
  t: (key: string, opts?: Record<string, unknown>) => string,
): { readonly title: string; readonly description: string } {
  switch (reason) {
    case 'plugin_missing':
      return {
        title: t('artifacts.viewer.pluginMissingTitle'),
        description: t('artifacts.viewer.pluginMissingDesc', { pluginId: pluginLabel }),
      };
    case 'plugin_disabled':
      return {
        title: t('artifacts.viewer.pluginDisabledTitle'),
        description: t('artifacts.viewer.pluginDisabledDesc', { pluginId: pluginLabel }),
      };
    case 'plugin_circuit_open':
      return {
        title: t('artifacts.viewer.pluginCircuitOpenTitle'),
        description: t('artifacts.viewer.pluginCircuitOpenDesc'),
      };
    default:
      return {
        title: t('artifacts.viewer.unsupportedTypeTitle'),
        description: t('artifacts.viewer.unsupportedTypeDesc'),
      };
  }
}
