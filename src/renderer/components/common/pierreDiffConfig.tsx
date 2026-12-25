/**
 * `[Renderer]` `@pierre/diffs`（仅限 Git Diff 与合并冲突对比视图）动态语义色盘与懒加载封装模块。
 *
 * @remarks
 * 依 `spec/0011` 与 BUG 0149 人工决策：
 * - 本文件是全仓唯一允许导入 `@pierre/diffs` 的单点收口模块（受 `scripts/check-ui-sop.mjs` 规则 E 门禁守护），
 *   仅经 `React.lazy()` 供 {@link DiffViewer} 按需加载；普通源码编辑器、悬浮源码预览与对话 `CodeBlock` 仍统一走 CodeMirror 6 + Lezer；
 * - 零硬编码静态 Hex：TextMate 语法主题与增/删/改行底色、词级行内强调、行号、分隔条、选区与冲突色全部动态消费 `:root` 的
 *   `--syn-*`、`--primary`、`--destructive`、`--verdor-lapis`、`--diff-add-fg`、`--diff-del-fg` 与 `--review` 语义变量，
 *   当深浅主题切换时 0ms 原生跟随；
 * - 完整消费 5 条统一代码字体变量（`--font-code` / `--code-font-size` / `--code-line-height` / `--code-font-features` / `--code-font-ligatures`），
 *   并在 Shadow DOM 内注入 `::highlight(verdor-find-match)` / `::highlight(verdor-find-current)` 查找高亮规则以适配 BUG 0139。
 */

import * as React from 'react';
import type { BaseCodeOptions } from '@pierre/diffs';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { syncSyntaxPalette } from '@/lib/syntax-palette';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出动态主题构建选项、懒加载组件与错误边界
// ==============================

/**
 * `[Renderer]` 构建 `@pierre/diffs` Shadow DOM 动态配色与字体 CSS 的配置项。
 */
export interface BuildPierreThemeCssOptions {
  /** 当前生效主题明暗模式（`'light'` | `'dark'`）。 */
  readonly themeType: 'light' | 'dark';
  /** 画布背景变量名：内嵌无顶栏态融合 `--background`，独立卡片态融合 `--card`。 */
  readonly surfaceVar?: 'var(--background)' | 'var(--card)';
  /** 代码字体修订版本号，用于强制刷新 Shadow DOM 样式缓存。 */
  readonly codeRevision?: number;
  /** 可选附加 Shadow DOM 样式（例如已批注行的左侧高亮标记）。 */
  readonly extraCSS?: string;
}

/**
 * `[Renderer]` 生成 `@pierre/diffs` Shadow DOM 的 Verdor 双主题语义配色与排版 CSS。
 *
 * @remarks
 * 覆盖 `@pierre/diffs` 默认的高饱和荧光绿/红/蓝锚点，改为克制语义色（新增 `--diff-add-fg` 固定绿色、不随配色切换 / 删除朱砂系 / 修改 `--diff-mod-fg`），
 * 并确保行背景、词级行内强调、行号、分隔条、双栏斜纹补齐区、选区、合并冲突与悬浮查找在深浅双主题下均清晰和谐。
 */
export function buildPierreThemeUnsafeCSS({
  themeType,
  surfaceVar = 'var(--card)',
  codeRevision = 0,
  extraCSS = '',
}: BuildPierreThemeCssOptions): string {
  const addEmphasis =
    themeType === 'dark'
      ? 'color-mix(in oklch, var(--diff-add-fg) 34%, transparent)'
      : 'color-mix(in oklch, var(--diff-add-fg) 20%, transparent)';
  const delEmphasis =
    themeType === 'dark'
      ? 'color-mix(in oklch, var(--destructive) 34%, transparent)'
      : 'color-mix(in oklch, var(--destructive) 20%, transparent)';

  return `
    /* verdor-code-font-rev:${codeRevision} */
    :host {
      color-scheme: ${themeType};
      --diffs-bg: ${surfaceVar};
      --diffs-light-bg: ${surfaceVar};
      --diffs-dark-bg: ${surfaceVar};
      --diffs-fg: var(--syn-fg, var(--foreground));
      --diffs-light: var(--syn-fg, var(--foreground));
      --diffs-dark: var(--syn-fg, var(--foreground));

      --diffs-addition-color-override: var(--diff-add-fg);
      --diffs-deletion-color-override: var(--destructive);
      --diffs-modified-color-override: var(--diff-mod-fg, var(--verdor-lapis));
      --diffs-bg-addition-emphasis-override: ${addEmphasis};
      --diffs-bg-deletion-emphasis-override: ${delEmphasis};

      --diffs-fg-number-override: var(--syn-gutter-fg, var(--muted-foreground));
      --diffs-fg-number-addition-override: var(--diff-add-fg);
      --diffs-fg-number-deletion-override: var(--diff-del-fg);
      --diffs-fg-conflict-marker-override: var(--muted-foreground);

      --diffs-bg-context-override: ${surfaceVar};
      --diffs-bg-context-gutter-override: var(--syn-gutter-bg, var(--muted));
      --diffs-bg-separator-override: var(--muted);
      --diffs-bg-buffer-override: color-mix(in oklch, var(--border) 72%, transparent);
      --diffs-bg-hover-override: var(--foreground);
      --diffs-bg-selection-override: var(--review);
      --diffs-bg-selection-number-override: var(--review);

      --conflict-bg-current-override: var(--primary);
      --conflict-bg-current-number-override: var(--primary);
      --conflict-bg-current-header-override: var(--primary);
      --conflict-bg-incoming-override: var(--verdor-lapis);
      --conflict-bg-incoming-number-override: var(--verdor-lapis);
      --conflict-bg-incoming-header-override: var(--verdor-lapis);

      --diffs-font-family: var(--font-code);
      --diffs-header-font-family: var(--font-ui);
      --diffs-font-size: var(--code-font-size, 13px);
      --diffs-line-height: var(--code-line-height, 1.65);
      --diffs-font-features: var(--code-font-features, normal);
    }
    [data-code] {
      font-variant-ligatures: var(--code-font-ligatures, contextual);
    }
    [data-column-number] {
      font-variant-numeric: tabular-nums;
    }
    [data-diff-span] {
      border-radius: var(--verdor-radius-2xs, 2px);
    }
    [data-separator-content] {
      font-size: 11.5px;
      color: var(--muted-foreground);
    }
    [data-column-number][data-selected-line],
    [data-gutter-buffer][data-selected-line] {
      box-shadow: inset 3px 0 0 var(--review);
    }
    [data-disable-line-numbers] [data-line][data-selected-line] {
      box-shadow: inset 3px 0 0 var(--review);
    }
    [data-verdor-find-active-line="true"] {
      box-shadow: inset 3px 0 0 var(--emphasis);
    }
    ::highlight(verdor-find-match) {
      background-color: color-mix(in oklch, var(--amber, var(--verdor-amber)) 30%, transparent);
      color: inherit;
    }
    ::highlight(verdor-find-current) {
      background-color: color-mix(in oklch, var(--emphasis) 42%, transparent);
      color: inherit;
    }
    ${extraCSS}
  `;
}

/**
 * `[Renderer]` 懒加载的 `@pierre/diffs` 单文件补丁差异渲染组件（Unified / Split）。
 */
export const PierrePatch = React.lazy(() =>
  loadPierreOnce().then(({ PatchDiff }) => ({ default: PatchDiff })),
);

/**
 * `[Renderer]` 懒加载的 `@pierre/diffs` Git 合并冲突解决视图组件。
 */
export const PierreConflict = React.lazy(() =>
  loadPierreOnce().then(({ UnresolvedFile }) => ({ default: UnresolvedFile })),
);

/**
 * `[Renderer]` 判断当前运行环境是否支持 `@pierre/diffs` 所需的 Custom Elements、Shadow DOM 与 ResizeObserver。
 */
export function canRenderPierre(): boolean {
  return (
    typeof customElements !== 'undefined' &&
    typeof HTMLElement !== 'undefined' &&
    typeof ResizeObserver !== 'undefined' &&
    'attachShadow' in HTMLElement.prototype
  );
}

/**
 * `[Renderer]` 订阅全局主题与代码字体修订，生成绑定 Verdor 双主题语义色盘的 `@pierre/diffs` 基础配置。
 *
 * @param showLineNumbers - 是否展示行号列
 * @param extraCSS - 可选附加 Shadow DOM CSS（如审阅批注行高亮规则）
 * @param surfaceVar - 宿主背景语义变量（默认 `'var(--card)'`，内嵌无顶栏态可传 `'var(--background)'`）
 */
export function usePierreOptions(
  showLineNumbers: boolean,
  extraCSS = '',
  surfaceVar: 'var(--background)' | 'var(--card)' = 'var(--card)',
): BaseCodeOptions {
  const themeType = useUiStore((state) => state.resolvedTheme);
  const codeRevision = useUiStore((state) => state.resolvedFonts.codeRevision);
  return React.useMemo(
    () => ({
      theme: { dark: 'verdor-dark', light: 'verdor-light' },
      themeType,
      disableFileHeader: true,
      disableLineNumbers: !showLineNumbers,
      unsafeCSS: buildPierreThemeUnsafeCSS({
        themeType,
        surfaceVar,
        codeRevision,
        extraCSS,
      }),
    }),
    [themeType, showLineNumbers, extraCSS, surfaceVar, codeRevision],
  );
}

/**
 * `[Renderer]` `@pierre/diffs` 渲染容错边界：发生解析或 Shadow DOM 异常时平滑降级至内置 Lezer 表格视图。
 */
export class PierreBoundary extends React.Component<
  {
    readonly children: React.ReactNode;
    readonly fallback: React.ReactNode;
  },
  { readonly failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

// ==============================
// 私有 TextMate 动态主题注册与单例初始化
// ==============================

const VERDOR_CSS_VAR_TOKEN_COLORS = [
  { scope: ['comment', 'punctuation.definition.comment'], settings: { foreground: 'var(--syn-comment)', fontStyle: 'italic' } },
  { scope: ['punctuation', 'meta.brace', 'punctuation.separator', 'punctuation.terminator'], settings: { foreground: 'var(--syn-punctuation)' } },
  { scope: ['keyword', 'storage', 'storage.type', 'storage.modifier'], settings: { foreground: 'var(--syn-keyword)' } },
  { scope: ['keyword.control', 'keyword.operator.word', 'keyword.other.special-method'], settings: { foreground: 'var(--syn-control)' } },
  { scope: ['string', 'markup.inserted', 'string.quoted', 'string.unquoted.plain.out.yaml', 'string.unquoted.plain.in.yaml'], settings: { foreground: 'var(--syn-string)' } },
  { scope: ['string.regexp', 'constant.character.escape', 'punctuation.section.embedded'], settings: { foreground: 'var(--syn-string-special)' } },
  { scope: ['constant', 'constant.numeric', 'constant.other'], settings: { foreground: 'var(--syn-number)' } },
  { scope: ['constant.language.boolean'], settings: { foreground: 'var(--syn-variable-special)', fontStyle: 'bold' } },
  { scope: ['constant.language.null', 'constant.language.undefined'], settings: { foreground: 'var(--syn-decorator)', fontStyle: 'italic' } },
  { scope: ['constant.language'], settings: { foreground: 'var(--syn-number)' } },
  { scope: ['entity.name.function', 'support.function', 'meta.function-call'], settings: { foreground: 'var(--syn-function)' } },
  { scope: ['entity.name.type', 'entity.name.class', 'entity.other.inherited-class', 'support.type', 'support.class'], settings: { foreground: 'var(--syn-type)' } },
  { scope: ['entity.name.tag.yaml'], settings: { foreground: 'var(--syn-keyword)' } },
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
  const applyPierreLocale = () => {
    const locale = getActiveRendererLocale();
    const tr = (key: string) => rendererI18n.t(`common:diff.pierre.${key}`, { lng: locale });
    pierre.i18n.set({
      locale,
      messages: {
        unmodifiedLines: tr('unmodifiedLines'),
        unknownUnmodifiedLines: tr('unknownUnmodifiedLines'),
        loadingUnchangedLines: tr('loadingUnchangedLines'),
        failedToLoadUnchangedLines: tr('failedToLoadUnchangedLines'),
        expandAll: tr('expandAll'),
        expandLine: tr('expandLine'),
        noNewlineAtEndOfFile: tr('noNewlineAtEndOfFile'),
        acceptCurrentChange: tr('acceptCurrentChange'),
        acceptIncomingChange: tr('acceptIncomingChange'),
        acceptBoth: tr('acceptBoth'),
      },
    });
  };
  applyPierreLocale();
  rendererI18n.on('languageChanged', applyPierreLocale);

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
