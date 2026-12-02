import * as React from 'react';
import { IconBase, type IconBaseProps } from './IconBase';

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

export type FileTypeColorIconProps = Omit<IconBaseProps, 'children' | 'viewBox'> & {
  kind?: FileTypeIconKind;
  /** Optional filename or path used to infer `kind` when `kind` is not provided. */
  filePath?: string;
};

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

interface FileBadgePalette {
  bg: string;
  fold: string;
  accent: string;
  tag: string;
}

const FILE_PALETTES: Record<FileTypeIconKind, FileBadgePalette> = {
  ts: { bg: '#3178c6', fold: '#5c9ce6', accent: '#ffffff', tag: 'TS' },
  tsx: { bg: '#2c8fa8', fold: '#62bdd4', accent: '#ffffff', tag: 'TX' },
  go: { bg: '#00add8', fold: '#5fd4f0', accent: '#ffffff', tag: 'GO' },
  rust: { bg: '#b85c38', fold: '#dc8763', accent: '#fff7f2', tag: 'RS' },
  json: { bg: '#b7791f', fold: '#dfaa52', accent: '#fffbf2', tag: '{}' },
  markdown: { bg: '#5a6577', fold: '#8894a8', accent: '#ffffff', tag: 'MD' },
  css: { bg: '#4e6eb8', fold: '#839ee0', accent: '#ffffff', tag: '#' },
  shell: { bg: '#2d6a4f', fold: '#52b788', accent: '#faf9f5', tag: '>$' },
  proto: { bg: '#7357a4', fold: '#a287cf', accent: '#fbf9ff', tag: 'PB' },
  generic: { bg: '#7b7971', fold: '#a5a39b', accent: '#faf9f5', tag: '' },
};

/**
 * Compact multi-color document icon with language badge.
 * Preserves multi-color fills strictly without currentColor washing.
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

export const TypeScriptFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="ts" {...props} />,
);
TypeScriptFileIcon.displayName = 'TypeScriptFileIcon';

export const TsxFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="tsx" {...props} />,
);
TsxFileIcon.displayName = 'TsxFileIcon';

export const GoFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="go" {...props} />,
);
GoFileIcon.displayName = 'GoFileIcon';

export const RustFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="rust" {...props} />,
);
RustFileIcon.displayName = 'RustFileIcon';

export const JsonFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="json" {...props} />,
);
JsonFileIcon.displayName = 'JsonFileIcon';

export const MarkdownFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="markdown" {...props} />,
);
MarkdownFileIcon.displayName = 'MarkdownFileIcon';

export const CssFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="css" {...props} />,
);
CssFileIcon.displayName = 'CssFileIcon';

export const ShellFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="shell" {...props} />,
);
ShellFileIcon.displayName = 'ShellFileIcon';

export const ProtoFileIcon = React.forwardRef<SVGSVGElement, Omit<FileTypeColorIconProps, 'kind'>>(
  (props, ref) => <FileTypeColorIcon ref={ref} kind="proto" {...props} />,
);
ProtoFileIcon.displayName = 'ProtoFileIcon';
