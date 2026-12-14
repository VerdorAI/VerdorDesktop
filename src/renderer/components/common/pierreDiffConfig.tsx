/**
 * `[Renderer]` `@pierre/diffs`（Git Diff 与对话/悬停卡只读代码块）动态 CSS 变量主题适配模块。
 *
 * @remarks
 * 对应 `design/0059 §二.2.3`：
 * - 零硬编码静态 Hex；一次性注册消费 `:root` `--syn-*` 语义变量的 TextMate 主题（穿透 Shadow DOM）；
 * - 当主题切换经 `syncDocumentThemeAndMotion()` 刷新 `--syn-*` 时，Diff 与代码块 0ms 原生跟随。
 */

import * as React from 'react';
import type { BaseCodeOptions } from '@pierre/diffs';
import { syncSyntaxPalette } from '@/lib/syntax-palette';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出 @pierre/diffs 懒加载组件与同源主题钩子
// ==============================

const VERDOR_CSS_VAR_TOKEN_COLORS = [
  { scope: ['comment', 'punctuation.definition.comment'], settings: { foreground: 'var(--syn-comment)', fontStyle: 'italic' } },
  { scope: ['punctuation', 'meta.brace', 'punctuation.separator', 'punctuation.terminator'], settings: { foreground: 'var(--syn-punctuation)' } },
  { scope: ['keyword', 'storage', 'storage.type', 'storage.modifier'], settings: { foreground: 'var(--syn-keyword)' } },
  { scope: ['keyword.control', 'keyword.operator.word', 'keyword.other.special-method'], settings: { foreground: 'var(--syn-control)' } },
  { scope: ['string', 'markup.inserted', 'string.quoted'], settings: { foreground: 'var(--syn-string)' } },
  { scope: ['string.regexp', 'constant.character.escape', 'punctuation.section.embedded'], settings: { foreground: 'var(--syn-string-special)' } },
  { scope: ['constant', 'constant.numeric', 'constant.language', 'constant.other'], settings: { foreground: 'var(--syn-number)' } },
  { scope: ['entity.name.function', 'support.function', 'meta.function-call'], settings: { foreground: 'var(--syn-function)' } },
  { scope: ['entity.name.type', 'entity.name.class', 'entity.other.inherited-class', 'support.type', 'support.class'], settings: { foreground: 'var(--syn-type)' } },
  { scope: ['variable.other.property', 'entity.other.attribute-name', 'support.type.property-name', 'meta.object-literal.key'], settings: { foreground: 'var(--syn-property)' } },
  { scope: ['variable', 'variable.parameter', 'variable.other'], settings: { foreground: 'var(--syn-variable)' } },
  { scope: ['variable.language', 'variable.language.this', 'variable.language.self', 'variable.other.constant'], settings: { foreground: 'var(--syn-variable-special)', fontStyle: 'italic' } },
  { scope: ['meta.decorator', 'entity.name.function.decorator', 'storage.type.annotation', 'meta.attribute', 'meta.preprocessor'], settings: { foreground: 'var(--syn-decorator)' } },
  { scope: ['entity.name.tag', 'support.class.component'], settings: { foreground: 'var(--syn-tag)' } },
  { scope: ['keyword.operator'], settings: { foreground: 'var(--syn-operator)' } },
  { scope: ['markup.heading', 'entity.name.section'], settings: { foreground: 'var(--syn-keyword)', fontStyle: 'bold' } },
  { scope: ['markup.deleted'], settings: { foreground: 'var(--syn-invalid)' } },
  { scope: ['invalid', 'invalid.illegal'], settings: { foreground: 'var(--syn-invalid)', fontStyle: 'underline' } },
] as const;

const loadPierre = async () => {
  const [pierre, components] = await Promise.all([
    import('@pierre/diffs'),
    import('@pierre/diffs/react'),
  ]);
  pierre.i18n.set({
    locale: 'zh-CN',
    messages: {
      unmodifiedLines: '展开 {count} 行未改动代码',
      unknownUnmodifiedLines: '此处可能有更多未改动代码',
      expandAll: '全部展开',
      expandLine: '展开整行',
      noNewlineAtEndOfFile: '文件末尾没有换行符',
      acceptCurrentChange: '采用当前变更',
      acceptIncomingChange: '采用传入变更',
      acceptBoth: '保留双方变更',
    },
  });

  if (typeof document !== 'undefined' && document.documentElement) {
    const mode = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    syncSyntaxPalette(mode, document.documentElement);
  }

  for (const type of ['dark', 'light'] as const) {
    pierre.registerCustomTheme(`verdor-${type}`, async () => ({
      name: `verdor-${type}`,
      type,
      colors: {
        'editor.background': 'var(--syn-bg)',
        'editor.foreground': 'var(--syn-fg)',
      },
      tokenColors: VERDOR_CSS_VAR_TOKEN_COLORS.map((entry) => ({
        scope: [...entry.scope],
        settings: { ...entry.settings },
      })),
    }));
  }
  return components;
};

let pierrePromise: ReturnType<typeof loadPierre> | undefined;
const loadPierreOnce = () => (pierrePromise ??= loadPierre());

export const PierreFile = React.lazy(() => loadPierreOnce().then(({ File }) => ({ default: File })));
export const PierrePatch = React.lazy(() =>
  loadPierreOnce().then(({ PatchDiff }) => ({ default: PatchDiff })),
);
export const PierreConflict = React.lazy(() =>
  loadPierreOnce().then(({ UnresolvedFile }) => ({ default: UnresolvedFile })),
);

export function canRenderPierre(): boolean {
  return (
    typeof customElements !== 'undefined' &&
    typeof HTMLElement !== 'undefined' &&
    typeof ResizeObserver !== 'undefined' &&
    'attachShadow' in HTMLElement.prototype
  );
}

export function usePierreOptions(showLineNumbers: boolean, unsafeCSS = ''): BaseCodeOptions {
  const themeType = useUiStore((state) => state.resolvedTheme);
  const codeRevision = useUiStore((state) => state.resolvedFonts.codeRevision);
  return React.useMemo(
    () => ({
      theme: { dark: 'verdor-dark', light: 'verdor-light' },
      themeType,
      disableFileHeader: true,
      disableLineNumbers: !showLineNumbers,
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
        [data-selected-line] { box-shadow: inset 3px 0 var(--review); }
        ${unsafeCSS}
      `,
    }),
    [themeType, showLineNumbers, unsafeCSS, codeRevision],
  );
}

export class PierreBoundary extends React.Component<
  {
    children: React.ReactNode;
    fallback: React.ReactNode;
  },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
