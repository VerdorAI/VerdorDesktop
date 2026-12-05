/**
 * `[Renderer]` 基于 `@react-symbols/icons`（Symbols）的文件与语义目录类型多色图标组件。
 *
 * @remarks
 * 承接 `design/0029`：
 * - 100% 向后兼容既有 {@link FileTypeIconKind}、{@link resolveFileTypeKind} 及 9 个语言快捷别名导出；
 * - 内部全量委托 {@link fileTypeIconResolver}（`O(1)` 哈希查表）与 {@link fileTypeIconRegistry}
 *   （Tier 1 静态直出 + Tier 2 按需异步分包），杜绝首屏包体膨胀；
 * - 组件均使用 `React.memo` 包装以保障虚拟滚动文件树高频重排性能，Tier 2 异步加载内置 `cancelled`
 *   竞态取消守卫，加载期与未知扩展名均无缝展示柔和圆角通用占位图标。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import { cn } from '@/lib/utils';
import type { IconBaseProps } from './IconBase';
import {
  getFallbackFileSymbol,
  getFallbackFolderSymbol,
  getSyncFileSymbol,
  getSyncFolderSymbol,
  isTier2FileSymbolKey,
  isTier2FolderSymbolKey,
  loadTier2FileSymbol,
  loadTier2FolderSymbol,
  type ResolvedSymbolIconEntry,
} from './fileTypeIconRegistry';
import {
  resolveFileTypeKind,
  resolveFileTypeSymbolKey,
  resolveFolderSymbolKey,
  type FileTypeIconKind,
  type SymbolFileIconKey,
  type SymbolFolderIconKey,
} from './fileTypeIconResolver';

export {
  resolveFileTypeKind,
  resolveFileTypeSymbolKey,
  resolveFolderSymbolKey,
  type FileTypeIconKind,
  type SymbolFileIconKey,
  type SymbolFolderIconKey,
};

// ==============================
// 导出组件属性契约
// ==============================

/**
 * `[Renderer]` 多色文件类型图标组件属性。
 */
export type FileTypeColorIconProps = Omit<IconBaseProps, 'children' | 'viewBox'> & {
  /** 显式指定旧版文件类型枚举或 Symbols 规范键名；优先级高于 {@link filePath}。 */
  readonly kind?: FileTypeIconKind | SymbolFileIconKey;

  /** 可选文件名、相对路径或绝对路径（兼容 `/` 与 `\` 分隔符）。 */
  readonly filePath?: string;
};

/**
 * `[Renderer]` 圆角彩色语义文件夹图标组件属性。
 */
export type FolderTypeColorIconProps = Omit<IconBaseProps, 'children' | 'viewBox'> & {
  /** 目录名、相对路径或绝对路径（如 `'src/components'`）。 */
  readonly folderPath?: string;

  /** 目录是否处于展开态。 @defaultValue false */
  readonly open?: boolean;
};

/** 浅色主题（「日和竹影」暖白底）下用于增强浅色徽标边缘清晰度的微光学阴影类。 */
const LIGHT_CONTRAST_CLASS =
  'drop-shadow-[0_0_0.5px_rgba(0,0,0,0.24)] dark:drop-shadow-none';

// ==============================
// 导出文件类型多色图标组件
// ==============================

interface LazyEntryState {
  readonly key: string;
  readonly entry: ResolvedSymbolIconEntry | null;
}

const FileTypeColorIconInner = React.forwardRef<SVGSVGElement, FileTypeColorIconProps>(
  ({ kind, filePath, size = 16, label, className, ...props }, ref) => {
    const resolvedKey = resolveFileTypeSymbolKey(filePath, kind);
    const syncEntry = resolvedKey === 'generic' ? null : getSyncFileSymbol(resolvedKey);

    const [lazyState, setLazyState] = React.useState<LazyEntryState | null>(null);

    React.useEffect(() => {
      if (syncEntry || resolvedKey === 'generic' || !isTier2FileSymbolKey(resolvedKey)) {
        return;
      }

      let cancelled = false;
      void loadTier2FileSymbol(resolvedKey).then((loaded) => {
        if (cancelled) return;
        setLazyState({ key: resolvedKey, entry: loaded });
      });

      return () => {
        cancelled = true;
      };
    }, [resolvedKey, syncEntry]);

    const activeEntry =
      syncEntry ?? (lazyState && lazyState.key === resolvedKey ? lazyState.entry : null);

    const Glyph = activeEntry?.Component ?? getFallbackFileSymbol();
    const tier: 'tier1' | 'tier2' | 'fallback' = activeEntry ? activeEntry.tier : 'fallback';
    const needsLightContrast = Boolean(activeEntry?.needsLightContrast);

    return (
      <Glyph
        ref={ref}
        width={size}
        height={size}
        role={label ? 'img' : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
        data-slot="file-type-icon"
        data-icon-key={resolvedKey}
        data-icon-tier={tier}
        className={cn(
          'inline-block shrink-0 select-none',
          needsLightContrast && LIGHT_CONTRAST_CLASS,
          className,
        )}
        {...props}
      />
    );
  },
);
FileTypeColorIconInner.displayName = 'FileTypeColorIcon';

/**
 * `[Renderer]` 柔和圆角多色文档文件图标组件（基于 `@react-symbols/icons`）。
 *
 * @remarks
 * 使用 `React.memo` 包装以适配虚拟滚动目录树；`kind` 优先级高于 `filePath`，
 * 支持透传 `ref` 至底层 `<svg>`，并输出 `data-slot` / `data-icon-key` / `data-icon-tier`。
 *
 * @defaultValue `size = 16`
 */
export const FileTypeColorIcon = React.memo(FileTypeColorIconInner);
FileTypeColorIcon.displayName = 'FileTypeColorIcon';

// ==============================
// 导出圆角彩色语义文件夹图标组件
// ==============================

const FolderTypeColorIconInner = React.forwardRef<SVGSVGElement, FolderTypeColorIconProps>(
  ({ folderPath, open = false, size = 14, label, className, ...props }, ref) => {
    const resolvedKey = resolveFolderSymbolKey(folderPath, open);
    const syncEntry = getSyncFolderSymbol(resolvedKey);

    const [lazyState, setLazyState] = React.useState<LazyEntryState | null>(null);

    React.useEffect(() => {
      if (syncEntry || !isTier2FolderSymbolKey(resolvedKey)) {
        return;
      }

      let cancelled = false;
      void loadTier2FolderSymbol(resolvedKey).then((loaded) => {
        if (cancelled) return;
        setLazyState({ key: resolvedKey, entry: loaded });
      });

      return () => {
        cancelled = true;
      };
    }, [resolvedKey, syncEntry]);

    const activeEntry =
      syncEntry ?? (lazyState && lazyState.key === resolvedKey ? lazyState.entry : null);

    const Glyph = activeEntry?.Component ?? getFallbackFolderSymbol(open);
    const tier: 'tier1' | 'tier2' | 'fallback' = activeEntry ? activeEntry.tier : 'fallback';
    const needsLightContrast = Boolean(activeEntry?.needsLightContrast);

    return (
      <Glyph
        ref={ref}
        width={size}
        height={size}
        role={label ? 'img' : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
        data-slot="folder-type-icon"
        data-icon-key={resolvedKey}
        data-icon-tier={tier}
        data-folder-open={open ? 'true' : 'false'}
        className={cn(
          'inline-block shrink-0 select-none',
          needsLightContrast && LIGHT_CONTRAST_CLASS,
          className,
        )}
        {...props}
      />
    );
  },
);
FolderTypeColorIconInner.displayName = 'FolderTypeColorIcon';

/**
 * `[Renderer]` 柔和圆角彩色语义文件夹图标组件（支持 `open` 展开/收起态）。
 *
 * @defaultValue `size = 14`
 */
export const FolderTypeColorIcon = React.memo(FolderTypeColorIconInner);
FolderTypeColorIcon.displayName = 'FolderTypeColorIcon';

// ==============================
// 向后兼容的 9 个语言快捷别名导出
// ==============================

/** `[Renderer]` TypeScript 文件（`.ts` / `.mts` / `.cts`）专用多色图标。 */
export const TypeScriptFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="ts" {...props} />,
);
TypeScriptFileIcon.displayName = 'TypeScriptFileIcon';

/** `[Renderer]` React TSX / JSX 组件文件专用多色图标。 */
export const TsxFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="tsx" {...props} />,
);
TsxFileIcon.displayName = 'TsxFileIcon';

/** `[Renderer]` Go 源码文件（`.go`）专用多色图标。 */
export const GoFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="go" {...props} />,
);
GoFileIcon.displayName = 'GoFileIcon';

/** `[Renderer]` Rust 源码文件（`.rs`）专用多色图标。 */
export const RustFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="rust" {...props} />,
);
RustFileIcon.displayName = 'RustFileIcon';

/** `[Renderer]` JSON / JSONC 配置文件专用多色图标。 */
export const JsonFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="json" {...props} />,
);
JsonFileIcon.displayName = 'JsonFileIcon';

/** `[Renderer]` Markdown / MDX 文档专用多色图标。 */
export const MarkdownFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="markdown" {...props} />,
);
MarkdownFileIcon.displayName = 'MarkdownFileIcon';

/** `[Renderer]` 样式表文件（`.css` / `.scss` / `.less`）专用多色图标。 */
export const CssFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="css" {...props} />,
);
CssFileIcon.displayName = 'CssFileIcon';

/** `[Renderer]` Shell 脚本与 Makefile 文件专用多色图标。 */
export const ShellFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="shell" {...props} />,
);
ShellFileIcon.displayName = 'ShellFileIcon';

/** `[Renderer]` Protocol Buffers 定义文件（`.proto`）专用多色图标。 */
export const ProtoFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="proto" {...props} />,
);
ProtoFileIcon.displayName = 'ProtoFileIcon';
