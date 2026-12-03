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
    dark: { fg: '#d8e7dc', bg: '#131c19', comment: '#91ad9e', keyword: '#c4a5e3', string: '#a5cb94', number: '#dfb579', function: '#8dc9bf' },
    light: { fg: '#293b33', bg: '#f7f9f5', comment: '#5c7468', keyword: '#77469a', string: '#456937', number: '#955823', function: '#266963' },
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
  return React.useMemo(() => ({
    theme: { dark: 'verdor-dark', light: 'verdor-light' }, themeType,
    disableFileHeader: true, disableLineNumbers: !showLineNumbers,
    unsafeCSS: `
      :host { --diffs-font-size: 12px; --diffs-line-height: 20px; }
      [data-selected-line] { box-shadow: inset 3px 0 var(--review, #947bd8); }
      ${unsafeCSS}
    `,
  }), [themeType, showLineNumbers, unsafeCSS]);
}

export class PierreBoundary extends React.Component<{
  children: React.ReactNode;
  fallback: React.ReactNode;
}, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}
