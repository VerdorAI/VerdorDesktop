/**
 * `[Renderer]` 单层无嵌套本地图片悬浮预览与 Quick Look 大图卡片组件及安全 URL 白名单模块。
 *
 * @remarks
 * 承接 `design/0015 §2`（单层全幅无嵌套图片卡与拒 SVG）、`design/0086`（`large` Quick Look 预览与 Electron `blob:file:///` 安全白名单）
 * 及 `spec/0008`（语义 Token 与无框工艺）。
 */

import * as React from 'react';
import { ArrowUpRight, Image as ImageIcon } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 导出本地图片识别与组件属性
// ==============================

const BITMAP_IMAGE_EXTENSION_RE = /\.(?:png|jpe?g|gif|webp|ico)$/i;
const SVG_EXTENSION_RE = /\.svgz?(?:$|[?#])/i;
const SCHEME_PREFIX_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const BLOB_ID_RE = /^[A-Za-z0-9-]+$/;
const SAFE_DATA_IMAGE_URL_RE =
  /^data:image\/(?:png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_APP_BLOB_URL_RE =
  /^blob:app:\/\/[a-z0-9][a-z0-9._-]{0,63}\/[A-Za-z0-9-]+$/i;
const SAFE_LOCALHOST_BLOB_URL_RE =
  /^blob:https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?\/[A-Za-z0-9-]+$/i;
const SAFE_PLUGIN_URL_RE = /^verdor-plugin:\/\/[a-z0-9][a-z0-9._-]{0,63}\/(.+)$/i;

function hasPathTraversalOrUnsafeSegment(pathPart: string): boolean {
  if (!pathPart || /[\0\\]/.test(pathPart)) return true;
  return pathPart.split('/').some((seg) => seg === '..');
}

function isSafeDecodedBitmapPath(rawPathWithQuery: string): boolean {
  if (!rawPathWithQuery || /[\0\\]/.test(rawPathWithQuery)) return false;
  const rawPath = rawPathWithQuery.split(/[?#]/, 1)[0] ?? '';
  if (!rawPath || hasPathTraversalOrUnsafeSegment(rawPath)) return false;
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    return false;
  }
  if (!decodedPath || hasPathTraversalOrUnsafeSegment(decodedPath)) return false;
  if (SCHEME_PREFIX_RE.test(decodedPath) || decodedPath.startsWith('//')) {
    return false;
  }
  if (SVG_EXTENSION_RE.test(rawPath) || SVG_EXTENSION_RE.test(decodedPath)) {
    return false;
  }
  return BITMAP_IMAGE_EXTENSION_RE.test(rawPath) && BITMAP_IMAGE_EXTENSION_RE.test(decodedPath);
}

function isSafeSameOriginBlobUrl(trimmed: string): boolean {
  if (/^blob:(?:null|file:\/\/)\/[A-Za-z0-9-]+$/i.test(trimmed)) {
    return true;
  }
  if (SAFE_APP_BLOB_URL_RE.test(trimmed)) {
    return true;
  }
  const currentOrigin =
    typeof window !== 'undefined' && typeof window.location?.origin === 'string'
      ? window.location.origin.trim()
      : '';
  if (currentOrigin && currentOrigin !== 'null') {
    const prefix = `blob:${currentOrigin}/`;
    if (trimmed.startsWith(prefix)) {
      const id = trimmed.slice(prefix.length);
      return BLOB_ID_RE.test(id);
    }
    return false;
  }
  return SAFE_LOCALHOST_BLOB_URL_RE.test(trimmed);
}

/**
 * 判断文件路径是否指向本地常见安全位图图像格式（拒绝 SVG，`design/0015 §2`）。
 *
 * @param filePath - 工作区相对或绝对文件路径
 * @returns 命中安全位图扩展名时返回 `true`
 */
export function isLocalImageFilePath(filePath: string): boolean {
  const clean = filePath.split(/[?#]/)[0]?.trim() ?? '';
  if (!clean || SVG_EXTENSION_RE.test(clean)) return false;
  return BITMAP_IMAGE_EXTENSION_RE.test(clean);
}

/**
 * {@link ImageHoverCard} 单层无嵌套本地图片悬浮预览卡片组件属性。
 */
export interface ImageHoverCardProps {
  /** 经安全校验的图片源（放行 `data:image/(png|jpeg|gif|webp|x-icon|vnd.microsoft.icon);base64,...`、同源/本机 `blob:` 及无 `.svg` 的 `verdor-plugin://`/相对位图路径）。 */
  readonly src: string;
  /** 图片显示文件名（用于底部元信息条与 `alt` 属性）。 */
  readonly name: string;
  /** 可选完整工作区路径（用于悬停提示与点击打开右侧面板）。 */
  readonly filePath?: string;
  /** 可选原始图片宽度（像素）；缺失时在加载完成后自动读取 `naturalWidth`。 */
  readonly width?: number;
  /** 可选原始图片高度（像素）；缺失时在加载完成后自动读取 `naturalHeight`。 */
  readonly height?: number;
  /** 可选文件体积（字节），用于拼接紧凑元信息。 */
  readonly fileSizeBytes?: number;
  /** 可选图片格式短名（如 `'PNG'`、`'WEBP'`）。 */
  readonly formatLabel?: string;
  /** 是否以只读惰性态渲染（嵌于右键菜单预览头时禁用按钮交互）。 @defaultValue `false` */
  readonly inert?: boolean;
  /** 是否以大略缩模式渲染（用于 macOS Quick Look 等高清晰预览场景）。 @defaultValue `false` */
  readonly large?: boolean;
  /** 自定义打开按钮的提示文案与无障碍标签（默认 `'在侧栏打开图片'`）。 */
  readonly openLabel?: string;
  /** 点击打开动作时的回调；省略且存在 `filePath` 时默认在 Right Side 打开。 */
  readonly onOpenInRightSide?: (filePath: string) => void;
  /** 追加至卡片根容器的自定义 CSS 类名。 */
  readonly className?: string;
}

// ==============================
// 导出安全图片地址白名单校验与尺寸格式化
// ==============================

/**
 * `[Renderer]` 严格校验图片预览 URL 白名单（M10 收紧规则）。
 *
 * @remarks
 * - 放行安全位图 Base64 Data URL（`png`/`jpeg`/`gif`/`webp`/`x-icon`/`vnd.microsoft.icon`）；
 * - `blob:` 严格校验同源或本机安全来源（`blob:null/`、`blob:file:///`、`blob:app://` 与当前 `window.location.origin`），
 *   绝不放行任意外部跨域 `blob:https://...`；
 * - 对 `verdor-plugin://` 与相对路径同时校验原始串与 `decodeURIComponent` 结果，彻底阻断编码路径穿越、
 *   `\0`/`\`/嵌套协议头及 `.svg` / `.svgz`。
 */
export function isSafeImagePreviewSrc(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;

  // 1. 严格位图 Base64 Data URL 白名单（与 FileHoverCard / IMAGE_TYPES 对齐）
  if (SAFE_DATA_IMAGE_URL_RE.test(trimmed)) {
    return true;
  }

  // 2. 同源及本机受控 blob: Object URL（严禁跨域外部 blob:）
  if (/^blob:/i.test(trimmed)) {
    return isSafeSameOriginBlobUrl(trimmed);
  }

  // 3. 受控插件本地位图资产协议（原始与解码双重路径穿越校验）
  const pluginMatch = SAFE_PLUGIN_URL_RE.exec(trimmed);
  if (pluginMatch) {
    return isSafeDecodedBitmapPath(pluginMatch[1] ?? '');
  }

  // 4. 禁止任意其他协议前缀（含裸 file://、javascript:、http(s)://）与双斜杠网络路径
  if (SCHEME_PREFIX_RE.test(trimmed) || trimmed.startsWith('//')) {
    return false;
  }

  // 5. 相对/同源静态位图路径（原始与解码双重校验，严禁穿越与 .svg / .svgz）
  return isSafeDecodedBitmapPath(trimmed);
}

function formatCompactFileSize(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return '';
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ==============================
// 导出单层无嵌套本地图片预览卡片
// ==============================

/**
 * `[Renderer]` 单层无嵌套本地/引用图片悬浮预览卡片（`design/0015 §2`）。
 *
 * @remarks
 * - **单层全幅铺展**：`<img>` 直接挂载于外层卡片容器内全幅铺展，严禁在内部再套带边框或内边距的嵌套画框；
 * - **轻盈单行底栏**：底部单行元信息条紧凑呈现文件名、像素尺寸（及可选体积）与打开动作；
 * - **安全白名单隔离**：仅放行安全位图源，拒绝任意 `.svg`、`javascript:` 与外部未校验来源。
 */
export const ImageHoverCard = React.memo(function ImageHoverCard({
  src,
  name,
  filePath,
  width,
  height,
  fileSizeBytes,
  formatLabel,
  inert = false,
  large = false,
  openLabel,
  onOpenInRightSide,
  className,
}: ImageHoverCardProps) {
  const { t } = useAppTranslation('common');
  const resolvedOpenLabel = openLabel ?? t('imageHover.openInSidebar');
  const [measuredDims, setMeasuredDims] = React.useState<{ width: number; height: number } | null>(
    null,
  );
  const [loadFailed, setLoadFailed] = React.useState(false);

  React.useEffect(() => {
    setMeasuredDims(null);
    setLoadFailed(false);
  }, [src]);

  const safeSrc = React.useMemo(() => {
    const trimmed = src.trim();
    if (!trimmed) return '';
    if (
      /^blob:/i.test(trimmed) &&
      (SVG_EXTENSION_RE.test(name.trim()) ||
        (filePath ? SVG_EXTENSION_RE.test(filePath.trim()) : false))
    ) {
      return '';
    }
    return isSafeImagePreviewSrc(trimmed) ? trimmed : '';
  }, [filePath, name, src]);

  const handleImageLoad = React.useCallback((e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      setMeasuredDims({ width: img.naturalWidth, height: img.naturalHeight });
    }
  }, []);

  const handleImageError = React.useCallback(() => {
    setLoadFailed(true);
  }, []);

  const handleOpen = React.useCallback(() => {
    const targetPath = filePath || name;
    if (onOpenInRightSide) {
      onOpenInRightSide(targetPath);
      return;
    }
    if (filePath) {
      useWorkspaceStore.getState().openRightSideForFile(filePath);
    }
  }, [filePath, name, onOpenInRightSide]);

  const resolvedWidth =
    typeof width === 'number' && width > 0 ? Math.round(width) : measuredDims?.width;
  const resolvedHeight =
    typeof height === 'number' && height > 0 ? Math.round(height) : measuredDims?.height;

  const metaParts: string[] = [];
  if (resolvedWidth && resolvedHeight) {
    metaParts.push(`${resolvedWidth}×${resolvedHeight}`);
  }
  if (formatLabel?.trim()) {
    metaParts.push(formatLabel.trim().toUpperCase());
  }
  const sizeText = formatCompactFileSize(fileSizeBytes);
  if (sizeText) {
    metaParts.push(sizeText);
  }
  const metaSummary = metaParts.join(' · ');
  const canOpen = !inert && Boolean(onOpenInRightSide || filePath);

  return (
    <div
      data-slot="image-hover-card"
      data-inert={inert ? 'true' : undefined}
      inert={inert || undefined}
      className={cn(
        'popover-glass group/hc overflow-hidden rounded-xl border border-[var(--popover-border,var(--border))] text-popover-foreground select-none',
        large
          ? 'w-[min(420px,calc(100vw-24px))] max-w-[420px]'
          : 'w-[min(344px,calc(100vw-24px))] max-w-[344px]',
        inert && 'pointer-events-none select-none',
        className,
      )}
    >
      {safeSrc && !loadFailed ? (
        <img
          src={safeSrc}
          alt={name}
          data-slot="image-hover-preview"
          onLoad={handleImageLoad}
          onError={handleImageError}
          onClick={canOpen && large ? handleOpen : undefined}
          referrerPolicy="no-referrer"
          draggable={false}
          className={cn(
            'block w-full border-b border-[var(--hovercard-hairline)] bg-[var(--hovercard-well)]',
            large ? 'max-h-[min(360px,50vh)] object-contain' : 'max-h-[240px] object-cover',
            canOpen && large && 'cursor-zoom-in',
          )}
        />
      ) : (
        <div
          data-slot="image-hover-fallback"
          className="flex h-[148px] w-full flex-col items-center justify-center gap-1.5 border-b border-[var(--hovercard-hairline)] bg-[var(--hovercard-well)] px-4 text-center text-[11.5px] text-muted-foreground"
        >
          <ImageIcon className="size-5 text-muted-foreground/70" strokeWidth={1.6} />
          <span>{t('imageHover.previewUnavailable')}</span>
        </div>
      )}

      <div
        data-slot="image-hover-meta"
        className="flex min-h-4 items-center justify-between gap-2.5 p-3 text-[11.5px] leading-none"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <ImageIcon
            className="size-[13px] shrink-0 text-[var(--label-image)]"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span
            data-slot="image-hover-name"
            className="truncate font-mono text-[11.5px] font-medium text-foreground"
            aria-description={filePath || name}
          >
            {name}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {metaSummary ? (
            <span
              data-slot="image-hover-dimensions"
              className="font-mono text-[10.5px] text-muted-foreground/80 tabular"
            >
              {metaSummary}
            </span>
          ) : null}
          {canOpen ? (
            <button
              type="button"
              data-slot="image-hover-open"
              onClick={handleOpen}
              className="-my-1 -mr-[7px] inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer group-hover/hc:text-foreground hover:bg-foreground/[0.06] hover:text-foreground"
              title={resolvedOpenLabel}
              aria-label={resolvedOpenLabel}
            >
              <ArrowUpRight className="size-[13px]" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
});
