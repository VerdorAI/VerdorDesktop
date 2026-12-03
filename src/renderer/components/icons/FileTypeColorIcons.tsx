import * as React from 'react';
import { IconBase, type IconBaseProps } from './IconBase';

// ==============================
// 导出类型与文件路径解析工具
// ==============================

/**
 * `[Renderer]` 多色文档图标支持的语言与文件类型枚举。
 */
export type FileTypeIconKind =
  | 'ts'
  | 'tsx'
  | 'go'
  | 'rust'
  | 'json'
  | 'markdown'
  | 'css'
  | 'shell'
  | 'proto'
  | 'generic';

/**
 * `[Renderer]` 多色文件类型图标组件属性。
 */
export type FileTypeColorIconProps = Omit<IconBaseProps, 'children' | 'viewBox'> & {
  /** 显式指定文件类型；省略时将结合 {@link FileTypeColorIconProps.filePath | filePath} 自动推断。 */
  kind?: FileTypeIconKind;

  /** 可选文件名或路径字符串；仅在未传入 `kind` 时用于推断文件类型徽标。 */
  filePath?: string;
};

/**
 * `[Renderer]` 根据文件名或路径后缀解析对应的 {@link FileTypeIconKind}。
 *
 * @param filePath - 文件名、相对路径或绝对路径（兼容 `/` 与 `\` 分隔符）
 * @returns 匹配到的文件类型标识；空值或未知后缀统一回退为 `'generic'`
 */
export function resolveFileTypeKind(filePath?: string): FileTypeIconKind {
  if (!filePath) return 'generic';
  const base = filePath.split(/[\\/]/).pop()?.toLowerCase() ?? '';
  if (base.endsWith('.tsx') || base.endsWith('.jsx')) return 'tsx';
  if (base.endsWith('.ts') || base.endsWith('.mts') || base.endsWith('.cts')) return 'ts';
  if (base.endsWith('.go')) return 'go';
  if (base.endsWith('.rs')) return 'rust';
  if (base.endsWith('.json') || base.endsWith('.jsonc')) return 'json';
  if (base.endsWith('.md') || base.endsWith('.mdx')) return 'markdown';
  if (base.endsWith('.css') || base.endsWith('.scss') || base.endsWith('.less')) return 'css';
  if (
    base.endsWith('.sh') ||
    base.endsWith('.bash') ||
    base.endsWith('.zsh') ||
    base === 'makefile'
  ) {
    return 'shell';
  }
  if (base.endsWith('.proto')) return 'proto';
  return 'generic';
}

// ==============================
// 私有调色板配置
// ==============================

// 内部文件徽标渲染配色描述。
interface FileBadgePalette {
  bg: string;     // 文档主体填充色
  fold: string;   // 右上折角填充色
  accent: string; // 语言角标文字或占位横线颜色
  tag: string;    // 居中语言短标识；空串时渲染双横线占位
}

// 各文件类型对应的固定多色视觉映射表。
const FILE_PALETTES: Record<FileTypeIconKind, FileBadgePalette> = {
  ts: { bg: '#3178c6', fold: '#5c9ce6', accent: '#ffffff', tag: 'TS' },        // TypeScript 源程序
  tsx: { bg: '#2c8fa8', fold: '#62bdd4', accent: '#ffffff', tag: 'TX' },       // TSX / JSX 组件
  go: { bg: '#00add8', fold: '#5fd4f0', accent: '#ffffff', tag: 'GO' },        // Go 源码
  rust: { bg: '#b85c38', fold: '#dc8763', accent: '#fff7f2', tag: 'RS' },      // Rust 源码
  json: { bg: '#b7791f', fold: '#dfaa52', accent: '#fffbf2', tag: '{}' },      // JSON / JSONC 配置
  markdown: { bg: '#5a6577', fold: '#8894a8', accent: '#ffffff', tag: 'MD' },  // Markdown 文档
  css: { bg: '#4e6eb8', fold: '#839ee0', accent: '#ffffff', tag: '#' },        // 样式表文件
  shell: { bg: '#2d6a4f', fold: '#52b788', accent: '#faf9f5', tag: '>$' },     // Shell 脚本与 Makefile
  proto: { bg: '#7357a4', fold: '#a287cf', accent: '#fbf9ff', tag: 'PB' },     // Protocol Buffers 契约
  generic: { bg: '#7b7971', fold: '#a5a39b', accent: '#faf9f5', tag: '' },     // 通用文件兜底
};

// ==============================
// 导出文件类型多色图标组件
// ==============================

/**
 * `[Renderer]` 紧凑型多色文档文件图标，带语言类型角标。
 *
 * @remarks
 * 基于 {@link IconBase} 实现，保留固定语言品牌色彩不受 `currentColor` 洗白；
 * `kind` 优先级高于 `filePath`，支持透传 `ref` 至底层 `<svg>`。
 *
 * @defaultValue `size = 16`
 *
 * @example
 * ```tsx
 * <FileTypeColorIcon filePath="src/renderer/app/App.tsx" size={16} />
 * <FileTypeColorIcon kind="proto" label="gRPC 协议文件" />
 * ```
 */
export const FileTypeColorIcon = React.forwardRef<SVGSVGElement, FileTypeColorIconProps>(
  ({ kind, filePath, size = 16, ...props }, ref) => {
    const resolvedKind = kind ?? resolveFileTypeKind(filePath);
    const palette = FILE_PALETTES[resolvedKind];

    return (
      <IconBase ref={ref} size={size} viewBox="0 0 24 24" {...props}>
        <path
          d="M5 3.75C5 2.78 5.78 2 6.75 2H14.5L19 6.5V20.25C19 21.22 18.22 22 17.25 22H6.75C5.78 22 5 21.22 5 20.25V3.75Z"
          fill={palette.bg}
        />
        <path d="M14.5 2V5.75C14.5 6.16 14.84 6.5 15.25 6.5H19L14.5 2Z" fill={palette.fold} />
        {palette.tag ? (
          <text
            x="12"
            y="16.5"
            textAnchor="middle"
            fill={palette.accent}
            fontSize={palette.tag.length > 1 ? '7.2' : '8.5'}
            fontWeight="700"
            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          >
            {palette.tag}
          </text>
        ) : (
          <>
            <path d="M8.5 12H15.5" stroke={palette.accent} strokeWidth="1.5" strokeLinecap="round" />
            <path d="M8.5 15.5H13.5" stroke={palette.accent} strokeWidth="1.5" strokeLinecap="round" />
          </>
        )}
      </IconBase>
    );
  },
);
FileTypeColorIcon.displayName = 'FileTypeColorIcon';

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
