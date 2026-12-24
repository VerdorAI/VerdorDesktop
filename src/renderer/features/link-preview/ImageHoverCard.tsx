import * as React from 'react';
import { ArrowUpRight, Image as ImageIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 导出本地图片识别与组件属性
// ==============================

const BITMAP_IMAGE_EXTENSION_RE = /\.(?:png|jpe?g|webp)$/i;
const SVG_EXTENSION_RE = /\.svgz?(?:$|[?#])/i;

/**
 * 判断文件路径是否指向本地常见位图图像格式（仅放行 PNG / JPEG / WebP，拒绝 SVG，`design/0015 §2`）。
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
  /** 经安全校验的图片源（仅放行 `data:image/(png|jpeg|webp);base64,...`、无 `.svg` 的 `blob:` / `verdor-plugin://` 位图路径）。 */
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
 * - 仅放行 `data:image/(png|jpeg|webp);base64,...`；
 * - 对 `blob:`、`verdor-plugin://` 及受控本地相对位图路径严格排除 `.svg` / `.svgz`、
 *   路径穿越（`..`）、`javascript:` 及任何外部 `http(s)://` 未代理地址。
 */
export function isSafeImagePreviewSrc(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;

  // 1. 严格位图 Base64 Data URL 白名单（与 CardImageProxy 对齐：仅 PNG / JPEG / WebP）
  if (/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return true;
  }

  // 2. 禁止任何其他 data:（含 data:image/svg+xml）、javascript:、http(s):、file: 等未校验协议
  if (/^blob:(?:null|https?:\/\/[^/\s]+|verdor-plugin:\/\/[^/\s]+)\/[A-Za-z0-9-]+$/i.test(trimmed)) {
    return true;
  }

  if (/^verdor-plugin:\/\/[a-z0-9][a-z0-9._-]{0,63}\/[^\0\\]+$/i.test(trimmed)) {
    if (/(?:^|\/)\.\.(?:\/|$)|%2e%2e/i.test(trimmed)) return false;
    const withoutQuery = trimmed.split(/[?#]/)[0] ?? '';
    return !SVG_EXTENSION_RE.test(withoutQuery) && BITMAP_IMAGE_EXTENSION_RE.test(withoutQuery);
  }

  // 3. 禁止任意协议前缀与双斜杠网络路径
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) || trimmed.startsWith('//')) {
    return false;
  }

  // 4. 相对/同源静态路径必须无穿越且命中安全位图后缀（严禁 .svg / .svgz）
  if (/[\0\\]/.test(trimmed) || /(?:^|\/)\.\.(?:\/|$)|%2e%2e/i.test(trimmed)) {
    return false;
  }
  const cleanPath = trimmed.split(/[?#]/)[0] ?? '';
  if (SVG_EXTENSION_RE.test(cleanPath)) {
    return false;
  }
  return BITMAP_IMAGE_EXTENSION_RE.test(cleanPath);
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
  onOpenInRightSide,
  className,
}: ImageHoverCardProps) {
  const [measuredDims, setMeasuredDims] = React.useState<{ width: number; height: number } | null>(
    null,
  );
  const [loadFailed, setLoadFailed] = React.useState(false);

  React.useEffect(() => {
    setMeasuredDims(null);
    setLoadFailed(false);
  }, [src]);

  const safeSrc = React.useMemo(() => (isSafeImagePreviewSrc(src) ? src.trim() : ''), [src]);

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
        'popover-glass group/hc w-[min(344px,calc(100vw-24px))] max-w-[344px] overflow-hidden rounded-xl border border-[var(--popover-border,var(--border))] text-popover-foreground select-none',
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
          referrerPolicy="no-referrer"
          draggable={false}
          className="block max-h-[240px] w-full border-b border-[var(--hovercard-hairline)] bg-[var(--hovercard-well)] object-cover"
        />
      ) : (
        <div
          data-slot="image-hover-fallback"
          className="flex h-[148px] w-full flex-col items-center justify-center gap-1.5 border-b border-[var(--hovercard-hairline)] bg-[var(--hovercard-well)] px-4 text-center text-[11.5px] text-muted-foreground"
        >
          <ImageIcon className="size-5 text-muted-foreground/70" strokeWidth={1.6} />
          <span>图片预览暂不可用</span>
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
              title="在侧栏打开图片"
              aria-label="在侧栏打开图片"
            >
              <ArrowUpRight className="size-[13px]" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
});
