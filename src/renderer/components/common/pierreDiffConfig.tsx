import * as React from 'react';
import type { BaseCodeOptions } from '@pierre/diffs';
import { useUiStore } from '@/stores/ui.store';

const loadPierre = async () => {
  const [pierre, components] = await Promise.all([import('@pierre/diffs'), import('@pierre/diffs/react')]);
  pierre.i18n.set({
    locale: 'zh-CN',
    messages: {
      unmodifiedLines: '展开 {count} 行未改动代码',
      unknownUnmodifiedLines: '此处可能有更多未改动代码',
      expandAll: '全部展开', expandLine: '展开整行',
      noNewlineAtEndOfFile: '文件末尾没有换行符',
      acceptCurrentChange: '采用当前变更', acceptIncomingChange: '采用传入变更', acceptBoth: '保留双方变更',
    },
  });
  const palettes = {
    dark: { fg: '#ecece9', bg: '#1b1d21', comment: '#8b95a3', keyword: '#96b3e0', string: '#8fc9a8', number: '#dfb579', function: '#78bc9c' },
    light: { fg: '#1e1d1a', bg: '#ffffff', comment: '#6b6962', keyword: '#1d3c6e', string: '#1e4d3b', number: '#955823', function: '#266963' },
  } as const;
  for (const type of ['dark', 'light'] as const) {
    const p = palettes[type];
    pierre.registerCustomTheme(`verdor-${type}`, async () => ({
      name: `verdor-${type}`, type,
      colors: { 'editor.background': p.bg, 'editor.foreground': p.fg },
      tokenColors: [
        { scope: 'comment', settings: { foreground: p.comment } },
        { scope: ['keyword', 'storage'], settings: { foreground: p.keyword } },
        { scope: ['string', 'markup.inserted'], settings: { foreground: p.string } },
        { scope: ['constant', 'constant.numeric'], settings: { foreground: p.number } },
        { scope: ['entity.name.function', 'support.function'], settings: { foreground: p.function } },
      ],
    }));
  }
  return components;
};

let pierrePromise: ReturnType<typeof loadPierre> | undefined;
const module = () => pierrePromise ??= loadPierre();

export const PierreFile = React.lazy(() => module().then(({ File }) => ({ default: File })));
export const PierrePatch = React.lazy(() => module().then(({ PatchDiff }) => ({ default: PatchDiff })));
export const PierreConflict = React.lazy(() => module().then(({ UnresolvedFile }) => ({ default: UnresolvedFile })));

export function canRenderPierre(): boolean {
  return typeof customElements !== 'undefined' && typeof HTMLElement !== 'undefined' &&
    typeof ResizeObserver !== 'undefined' && 'attachShadow' in HTMLElement.prototype;
}

export function usePierreOptions(showLineNumbers: boolean, unsafeCSS = ''): BaseCodeOptions {
  const themeType = useUiStore((state) => state.resolvedTheme);
  const codeRevision = useUiStore((state) => state.resolvedFonts.codeRevision);
  return React.useMemo(() => ({
    theme: { dark: 'verdor-dark', light: 'verdor-light' }, themeType,
    disableFileHeader: true, disableLineNumbers: !showLineNumbers,
    unsafeCSS: `
      /* verdor-code-font-rev:${codeRevision} */
      :host {
        --diffs-bg: var(--card);
        --diffs-light-bg: var(--card);
        --diffs-dark-bg: var(--card);
        --diffs-font-family: var(--font-code);
        --diffs-header-font-family: var(--font-ui);
        --diffs-font-size: var(--code-font-size);
        --diffs-line-height: var(--code-line-height);
        --diffs-font-features: var(--code-font-features);
      }
      pre, [data-diffs] { background-color: transparent !important; }
      [data-selected-line] { box-shadow: inset 3px 0 var(--review, #5b84c4); }
      ${unsafeCSS}
    `,
  }), [themeType, showLineNumbers, unsafeCSS, codeRevision]);
}

export class PierreBoundary extends React.Component<{
  children: React.ReactNode;
  fallback: React.ReactNode;
}, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}
