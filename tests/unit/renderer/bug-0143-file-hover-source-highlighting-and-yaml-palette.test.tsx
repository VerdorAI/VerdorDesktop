import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { highlightTree } from '@lezer/highlight';
import { javascript } from '@codemirror/lang-javascript';
import { yaml } from '@codemirror/lang-yaml';
import { verdorTagHighlighter } from '@/components/code-editor/extensions/highlighter';
import {
  LANGUAGE_METADATA_LIST,
  resolveLanguageMetadata,
} from '@/components/code-editor/languages/detect';
import { collectEnhancerMarksForState } from '@/components/code-editor/languages/enhancers';
import { LANGUAGE_REGISTRY, resolveLanguageProfile } from '@/components/code-editor/languages/registry';
import {
  analyzeYamlLineDepths,
  classifyYamlPlainScalar,
} from '@/components/code-editor/languages/yamlAnalysis';
import {
  contrastRatio,
  deriveSyntaxPalette,
  parseCssColor,
  srgbToOklch,
  type ThemeAnchorColors,
} from '@/lib/syntax-palette';

const RELEASE_WORKFLOW_YAML = [
  'name: Release',
  '# Trigger on version tags or manual dispatch',
  'on:',
  '  push:',
  '    tags:',
  '      - "v*"',
  '  workflow_dispatch:',
  '    inputs:',
  '      dry_run: true',
  '      retries: 3',
  '      note: null',
  'jobs:',
  '  release:',
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - name: Checkout',
  '        uses: actions/checkout@v4',
  '        with:',
  '          fetch-depth: 0',
  '          submodules: false',
  '      - name: Build',
  '        run: |',
  '          echo "done: true"',
  '          nested_fake_key: 123',
].join('\n');

const SAMPLE_TS = [
  'import { resolve } from "node:path";',
  '',
  'export interface BuildConfig {',
  '  readonly target: string;',
  '  readonly retries: number;',
  '}',
  '',
  'export function formatRelease(cfg: BuildConfig): string {',
  '  if (cfg.retries <= 0) {',
  '    return resolve(cfg.target);',
  '  }',
  '  return `${cfg.target}#${cfg.retries}`;',
  '}',
].join('\n');

function hueDistanceDeg(h1: number, h2: number): number {
  const diff = Math.abs(h1 - h2) % 360;
  return diff > 180 ? 360 - diff : diff;
}

function collectBaseAndEnhancerClassesByToken(
  docText: string,
  langExt: ReturnType<typeof yaml> | ReturnType<typeof javascript>,
  enhancerKind: 'yaml-depth' | 'tsx-components',
  contextPrefix = '',
): Array<{ readonly text: string; readonly classes: readonly string[] }> {
  const state = EditorState.create({ doc: docText, extensions: [langExt] });
  const baseMarks = new Map<string, string[]>();
  highlightTree(syntaxTree(state), verdorTagHighlighter, (from, to, classes) => {
    const key = `${from}:${to}`;
    const list = baseMarks.get(key) ?? [];
    list.push(...classes.split(/\s+/).filter(Boolean));
    baseMarks.set(key, list);
  });
  const enhMarks = collectEnhancerMarksForState(
    state,
    enhancerKind,
    [{ from: 0, to: state.doc.length }],
    { contextPrefix },
  );
  for (const span of enhMarks) {
    const key = `${span.from}:${span.to}`;
    const list = baseMarks.get(key) ?? [];
    list.push(span.className);
    baseMarks.set(key, list);
  }
  return Array.from(baseMarks.entries())
    .map(([rangeKey, classes]) => {
      const [fromStr, toStr] = rangeKey.split(':');
      const from = Number(fromStr);
      const to = Number(toStr);
      return {
        from,
        text: docText.slice(from, to),
        classes: Array.from(new Set(classes)).sort(),
      };
    })
    .sort((a, b) => a.from - b.from)
    .map(({ text, classes }) => ({ text, classes }));
}

describe('BUG 0143 · 文件悬浮预览与右侧源码高亮统一及 YAML 双主题配色重设计', () => {
  it('统一语言识别真源：detect 与 registry 零分叉，悬浮预览不再维护独立扩展名表', () => {
    expect(LANGUAGE_REGISTRY.map((p) => p.id)).toEqual(LANGUAGE_METADATA_LIST.map((m) => m.id));

    const samples: Array<[string, string | undefined, string]> = [
      ['.github/workflows/release.yml', undefined, 'yaml'],
      ['deploy/values.yaml', undefined, 'yaml'],
      ['src/app/Main.tsx', undefined, 'tsx'],
      ['scripts/build', '#!/usr/bin/env python3', 'python'],
      ['Dockerfile.prod', undefined, 'dockerfile'],
      ['.env.local', undefined, 'ini'],
    ];
    for (const [path, firstLine, expectedId] of samples) {
      expect(resolveLanguageMetadata(path, firstLine).id).toBe(expectedId);
      expect(resolveLanguageProfile(path, firstLine).id).toBe(expectedId);
    }

    // 确认 fileSnippetCache 与 FileHoverCard 不再使用手写扩展名映射或 PierreFile 渲染普通源码
    const snippetCacheSrc = readFileSync(
      resolve(__dirname, '../../../src/renderer/features/link-preview/fileSnippetCache.ts'),
      'utf8',
    );
    expect(snippetCacheSrc).toContain('resolveLanguageMetadata');
    expect(snippetCacheSrc).not.toContain("yml: 'yaml'");

    const hoverCardSrc = readFileSync(
      resolve(__dirname, '../../../src/renderer/features/link-preview/FileHoverCard.tsx'),
      'utf8',
    );
    expect(hoverCardSrc).toContain('CodeSourcePreview');
    expect(hoverCardSrc).not.toContain('PierreFile');
  });

  it('YAML 完整文档精准标注四级键深度、标量类型（字符串/布尔/数字/空值）且不误染块标量', () => {
    const tokens = collectBaseAndEnhancerClassesByToken(
      RELEASE_WORKFLOW_YAML,
      yaml(),
      'yaml-depth',
    );
    const findToken = (text: string, occurrence = 0) => {
      const matches = tokens.filter((item) => item.text === text);
      return matches[occurrence];
    };

    // on -> push -> tags 属于 0 -> 1 -> 2 三个不同层级
    expect(findToken('name', 0)?.classes).toContain('tok-depth-0');
    expect(findToken('on')?.classes).toContain('tok-depth-0');
    expect(findToken('push')?.classes).toContain('tok-depth-1');
    expect(findToken('tags')?.classes).toContain('tok-depth-2');

    // jobs -> release -> steps -> (- name / uses / with) -> fetch-depth 依次递进且兄弟键同级
    expect(findToken('jobs')?.classes).toContain('tok-depth-0');
    expect(findToken('release')?.classes).toContain('tok-depth-1');
    expect(findToken('runs-on')?.classes).toContain('tok-depth-2');
    expect(findToken('steps')?.classes).toContain('tok-depth-2');
    expect(findToken('name', 1)?.classes).toContain('tok-depth-3');
    expect(findToken('uses')?.classes).toContain('tok-depth-3');
    expect(findToken('with')?.classes).toContain('tok-depth-3');
    expect(findToken('fetch-depth')?.classes).toContain('tok-depth-0');
    expect(findToken('submodules')?.classes).toContain('tok-depth-0');

    // 值类型区分：无引号字符串 / 带引号字符串 / 布尔值 / 数字 / null / 注释 / 块标头
    expect(findToken('Release')?.classes).toContain('tok-lang-yaml-string');
    expect(findToken('"v*"')?.classes).toContain('tok-string');
    expect(findToken('true')?.classes).toContain('tok-lang-yaml-bool');
    expect(findToken('false')?.classes).toContain('tok-lang-yaml-bool');
    expect(findToken('3')?.classes).toContain('tok-lang-yaml-number');
    expect(findToken('0')?.classes).toContain('tok-lang-yaml-number');
    expect(findToken('null')?.classes).toContain('tok-lang-yaml-null');
    expect(findToken('# Trigger on version tags or manual dispatch')?.classes).toContain('tok-comment');
    expect(findToken('|')?.classes).toContain('tok-lang-yaml-meta');

    // 块标量内部带冒号的文本不得被误判为 YAML 键
    expect(tokens.some((item) => item.text.includes('nested_fake_key') && item.classes.some((c) => c.startsWith('tok-depth-')))).toBe(false);

    // 标量分类边界覆盖
    expect(classifyYamlPlainScalar('true')).toBe('bool');
    expect(classifyYamlPlainScalar('FALSE')).toBe('bool');
    expect(classifyYamlPlainScalar('null')).toBe('null');
    expect(classifyYamlPlainScalar('~')).toBe('null');
    expect(classifyYamlPlainScalar('0xff')).toBe('number');
    expect(classifyYamlPlainScalar('-3.14e2')).toBe('number');
    expect(classifyYamlPlainScalar('ubuntu-latest')).toBe('string');
  });

  it('从嵌套段落开始的局部 YAML 预览（含带前文与独立截取两种场景）层级色不重置且与完整文档逐 Token 一致', () => {
    const allLines = RELEASE_WORKFLOW_YAML.split('\n');
    const fullTokens = collectBaseAndEnhancerClassesByToken(
      RELEASE_WORKFLOW_YAML,
      yaml(),
      'yaml-depth',
    );

    // 场景 1：带 contextPrefix（模拟 FileHoverCard 窗口从第 14 行 `    runs-on:` 开始截取）
    const startIdx = 13; // 0-based -> line 14: "    runs-on: ubuntu-latest"
    const prefix = allLines.slice(0, startIdx).join('\n');
    const slice = allLines.slice(startIdx).join('\n');
    const sliceWithPrefixTokens = collectBaseAndEnhancerClassesByToken(
      slice,
      yaml(),
      'yaml-depth',
      prefix,
    );
    const fullTailTokens = fullTokens.slice(fullTokens.length - sliceWithPrefixTokens.length);
    expect(sliceWithPrefixTokens).toEqual(fullTailTokens);

    // 场景 2：带 contextPrefix 从步骤列表项 `      - name: Checkout` 中段开始截取
    const stepIdx = 15; // line 16: "      - name: Checkout"
    const stepPrefix = allLines.slice(0, stepIdx).join('\n');
    const stepSlice = allLines.slice(stepIdx).join('\n');
    const stepWithPrefixTokens = collectBaseAndEnhancerClassesByToken(
      stepSlice,
      yaml(),
      'yaml-depth',
      stepPrefix,
    );
    const fullStepTail = fullTokens.slice(fullTokens.length - stepWithPrefixTokens.length);
    expect(stepWithPrefixTokens).toEqual(fullStepTail);

    // 场景 3：无前文的孤立嵌套截取片段也不得把首键重置为 depth-0
    const standaloneLines = allLines.slice(startIdx);
    const standaloneAnalysis = analyzeYamlLineDepths(standaloneLines);
    expect(standaloneAnalysis.keyDepthByLine[0]).toBe(2); // runs-on -> depth 2
    expect(standaloneAnalysis.keyDepthByLine[1]).toBe(2); // steps -> depth 2
    expect(standaloneAnalysis.keyDepthByLine[2]).toBe(3); // - name -> depth 3
    expect(standaloneAnalysis.keyDepthByLine[3]).toBe(3); // uses -> depth 3
    expect(standaloneAnalysis.keyDepthByLine[4]).toBe(3); // with -> depth 3
    expect(standaloneAnalysis.keyDepthByLine[5]).toBe(4); // fetch-depth -> depth 4 (mod 4 = 0)
  });

  it('非 YAML 源码（TypeScript）共享同一高亮管线：完整文档与局部预览高亮完全一致', () => {
    const fullTokens = collectBaseAndEnhancerClassesByToken(
      SAMPLE_TS,
      javascript({ typescript: true, jsx: false }),
      'tsx-components',
    );
    const sliceTs = SAMPLE_TS.split('\n').slice(7).join('\n');
    const sliceTokens = collectBaseAndEnhancerClassesByToken(
      sliceTs,
      javascript({ typescript: true, jsx: false }),
      'tsx-components',
    );
    const fullTail = fullTokens.slice(fullTokens.length - sliceTokens.length);
    expect(sliceTokens).toEqual(fullTail);
    expect(sliceTokens.some((t) => t.text === 'export' && t.classes.includes('tok-control'))).toBe(true);
    expect(sliceTokens.some((t) => t.text === 'function' && t.classes.includes('tok-keyword'))).toBe(true);
    expect(sliceTokens.some((t) => t.text === 'BuildConfig' && t.classes.includes('tok-type'))).toBe(true);
  });

  it('YAML 配色在琴漆朱批与月下竹影日夜四态下均满足相邻层级显著色相区分及 WCAG AA 可读性', () => {
    const themes: readonly ThemeAnchorColors[] = [
      {
        mode: 'light',
        background: '#f7f6f3',
        foreground: '#1c1b19',
        muted: '#ebeae5',
        mutedForeground: '#5f5d58',
        primary: '#3c6194',
        uiPrimary: '#23211e',
        lapis: '#a43e28',
        amber: '#855712',
        plum: '#6a4f7c',
        destructive: '#a3303f',
      },
      {
        mode: 'dark',
        background: '#141413',
        foreground: '#eae8e3',
        muted: '#222220',
        mutedForeground: '#97948d',
        primary: '#86a6d6',
        uiPrimary: '#e8e5de',
        lapis: '#e58266',
        amber: '#d9a24d',
        plum: '#c4a3d6',
        destructive: '#e26a7a',
      },
      {
        mode: 'light',
        background: '#f6f5f1',
        foreground: '#1d1e22',
        muted: '#eae8e2',
        mutedForeground: '#5d5e64',
        primary: '#2d4a6b',
        lapis: '#7f5a20',
        amber: '#944a22',
        plum: '#6a4f7c',
        destructive: '#ae3a3a',
      },
      {
        mode: 'dark',
        background: '#121419',
        foreground: '#e6e7ea',
        muted: '#1e2128',
        mutedForeground: '#8f939c',
        primary: '#a3b8da',
        lapis: '#d4af6e',
        amber: '#e3905f',
        plum: '#c4a3d6',
        destructive: '#e46c6c',
      },
    ];

    for (const anchors of themes) {
      const palette = deriveSyntaxPalette(anchors);
      const bgRgb = parseCssColor(palette.hexTokens.bg)!;

      // yaml.css 映射：depth-0=keyword, depth-1=type, depth-2=function, depth-3=control
      const depthHexes = [
        palette.hexTokens.keyword,
        palette.hexTokens.type,
        palette.hexTokens.function,
        palette.hexTokens.control,
      ];
      const depthOklch = depthHexes.map((hex) => srgbToOklch(parseCssColor(hex)!));

      // 相邻层级（含 3->0 循环）色相差距均 >= 50°
      for (let i = 0; i < depthOklch.length; i += 1) {
        const next = (i + 1) % depthOklch.length;
        const deltaH = hueDistanceDeg(depthOklch[i]!.h, depthOklch[next]!.h);
        expect(deltaH, `${anchors.mode} depth ${i}->${next} hue diff`).toBeGreaterThanOrEqual(50);
      }

      // 所有 YAML 键与标量色均满足 WCAG AA >= 4.5:1
      const yamlRoleHexes = [
        ...depthHexes,
        palette.hexTokens.string,
        palette.hexTokens.number,
        palette.hexTokens.variableSpecial,
        palette.hexTokens.decorator,
        palette.hexTokens.comment,
      ];
      for (const hex of yamlRoleHexes) {
        expect(contrastRatio(parseCssColor(hex)!, bgRgb)).toBeGreaterThanOrEqual(4.5);
      }
    }

    // 核验 yaml.css 零硬编码色值且包含全部层级与标量规则
    const yamlCss = readFileSync(
      resolve(__dirname, '../../../src/renderer/components/code-editor/renderers/yaml.css'),
      'utf8',
    );
    expect(yamlCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(yamlCss).toMatch(/\.tok-property\.tok-depth-1 \{\s*color: var\(--syn-type\);/);
    expect(yamlCss).toContain('.tok-depth-0');
    expect(yamlCss).toContain('.tok-depth-1');
    expect(yamlCss).toContain('.tok-depth-2');
    expect(yamlCss).toContain('.tok-depth-3');
    expect(yamlCss).toContain('.tok-lang-yaml-string');
    expect(yamlCss).toContain('.tok-lang-yaml-number');
    expect(yamlCss).toContain('.tok-lang-yaml-bool');
    expect(yamlCss).toContain('.tok-lang-yaml-null');
  });
});
