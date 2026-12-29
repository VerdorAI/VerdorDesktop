// @vitest-environment node
/**
 * `VerdorDesktop#26` 三阶段工作区文件树搜索与轻量条件筛选回归单测（严守 `spec/0003` 单文件 `<= 400` 行）：
 * - 第一阶段：区分文件名与路径、连续子串默认收紧（彻底清除 `README.md` 混入 `AGENTS.md` 噪音）、零结果模糊降级与精准高亮；
 * - 第二阶段：`Aa` 区分大小写、精确全名、目标类型（全部/文件/目录）、通配符/正则模式（含非法正则提示）与依赖/忽略目录过滤；
 * - 第三阶段：`ext:`、`path:`、`name:`、`type:`、`-vendor` 与双引号精确字面量组合语法及后端初筛锚点提取；
 * - UI 组件：`FileTreeSearchControls` 筛选徽标、活跃条件芯片条、正则报错与模糊降级提示渲染契约。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  computeFileSearchHighlightSegments,
  countActiveFileSearchFilters,
  DEFAULT_FILE_SEARCH_OPTIONS,
  evaluateWorkspaceFileSearch,
  extractBackendSearchQueries,
  parseWorkspaceFileSearchQuery,
  resolveBackendQueryForMount,
  type FileSearchCandidateLike,
} from '@/features/right-side/files/fileSearchQuery';
import { FileTreeSearchControls } from '@/features/right-side/files/FileTreeSearchControls';

const SAMPLE_WORKSPACE: readonly FileSearchCandidateLike[] = [
  { path: 'docs', isDir: true },
  { path: 'docs/guide', isDir: true },
  { path: 'docs/guide/README.md', isDir: false },
  { path: 'docs/guide/readme.md', isDir: false },
  { path: 'docs/guide/README.md.bak', isDir: false },
  { path: 'docs/design/0010-service-notes.md', isDir: false },
  { path: 'packages/demo-lib/README.md', isDir: false },
  { path: 'packages/demo-lib/src/index.ts', isDir: false },
  { path: 'packages/demo-lib/src/button.tsx', isDir: false },
  { path: 'packages/demo-lib/src/button.test.ts', isDir: false },
  { path: 'vendor/sample-messages/codec/AGENTS.md', isDir: false },
  { path: 'third_party/legacy/README.md', isDir: false },
  { path: 'node_modules/pkg/README.md', isDir: false },
  { path: 'dist/bundle.js', isDir: false, isIgnored: true },
  { path: 'docs/my notes.md', isDir: false },
];

describe('Issue #26 第一阶段 · 收紧默认匹配策略、路径识别与零结果模糊降级', () => {
  it('输入明确文件名 README.md 仅命中真实 README.md，绝不混入 AGENTS.md 与无关文档噪音', () => {
    const res = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'README.md');
    expect(res.syntaxError).toBeNull();
    expect(res.usedFuzzyFallback).toBe(false);
    expect(res.entries.map((e) => e.path)).toEqual([
      'docs/guide/README.md',
      'docs/guide/readme.md',
      'docs/guide/README.md.bak',
      'packages/demo-lib/README.md',
    ]);
  });

  it('无路径分隔符仅匹配条目自身名称，含 `/` 或 `\\` 时匹配完整相对路径', () => {
    // 仅输入 `guide`：只命中目录 `docs/guide`，不混入该目录下的 `README.md`
    const nameOnly = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'guide');
    expect(nameOnly.usedFuzzyFallback).toBe(false);
    expect(nameOnly.entries.map((e) => e.path)).toEqual(['docs/guide']);

    // 输入带路径分隔符 `docs/guide/README` 或 Windows 反斜杠 `docs\guide\README`
    const slashRes = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'docs/guide/README');
    expect(slashRes.usedFuzzyFallback).toBe(false);
    expect(slashRes.entries.map((e) => e.path)).toEqual([
      'docs/guide/README.md',
      'docs/guide/readme.md',
      'docs/guide/README.md.bak',
    ]);

    const backslashRes = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'docs\\guide\\README');
    expect(backslashRes.entries.map((e) => e.path)).toEqual(slashRes.entries.map((e) => e.path));
  });

  it('仅在严格匹配为 0 条时自动回退至模糊匹配并标记 usedFuzzyFallback，且引号/精确模式禁止回退', () => {
    const fuzzyRes = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'rdme');
    expect(fuzzyRes.usedFuzzyFallback).toBe(true);
    expect(fuzzyRes.entries.map((e) => e.path)).toEqual([
      'docs/guide/README.md',
      'docs/guide/readme.md',
      'docs/guide/README.md.bak',
      'packages/demo-lib/README.md',
    ]);

    // 引号精确字面量禁止回退模糊
    const quotedRes = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, '"rdme"');
    expect(quotedRes.usedFuzzyFallback).toBe(false);
    expect(quotedRes.entries).toEqual([]);

    // 开启精确全名开关同样禁止回退模糊
    const exactRes = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'rdme', { exactMatch: true });
    expect(exactRes.usedFuzzyFallback).toBe(false);
    expect(exactRes.entries).toEqual([]);
  });
});

describe('Issue #26 第二阶段 · 轻量条件开关（Aa / 精确 / 类型 / 通配符 / 正则 / 依赖排除）', () => {
  it('区分大小写（Aa）、精确全名与目标类型（仅文件 / 仅文件夹）可自由正交组合', () => {
    const caseRes = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'README.md', {
      caseSensitive: true,
      exactMatch: true,
    });
    expect(caseRes.entries.map((e) => e.path)).toEqual([
      'docs/guide/README.md',
      'packages/demo-lib/README.md',
    ]);

    const dirsOnly = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'docs', { targetType: 'dirs' });
    expect(dirsOnly.entries.map((e) => e.path)).toEqual(['docs']);

    const filesOnly = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'docs', { targetType: 'files' });
    expect(filesOnly.entries).toEqual([]);
  });

  it('支持通配符（*.md / README* / **）与正则表达式，并对非法正则返回友好错误不抛异常', () => {
    const globMd = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, '*.md', { patternMode: 'glob' });
    expect(globMd.syntaxError).toBeNull();
    expect(globMd.entries.map((e) => e.path)).toEqual([
      'docs/guide/README.md',
      'docs/guide/readme.md',
      'docs/design/0010-service-notes.md',
      'packages/demo-lib/README.md',
      'docs/my notes.md',
    ]);

    const globDeep = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'packages/**/*.test.ts', {
      patternMode: 'glob',
    });
    expect(globDeep.entries.map((e) => e.path)).toEqual(['packages/demo-lib/src/button.test.ts']);

    const regexHit = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, '^00\\d+-.*\\.md$', {
      patternMode: 'regex',
    });
    expect(regexHit.syntaxError).toBeNull();
    expect(regexHit.entries.map((e) => e.path)).toEqual(['docs/design/0010-service-notes.md']);

    const badRegex = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, '(unclosed', {
      patternMode: 'regex',
    });
    expect(badRegex.syntaxError).not.toBeNull();
    expect(badRegex.entries).toEqual([]);
  });

  it('默认排除忽略项及 vendor/third_party/node_modules，关闭排除或显式指定 path: 时放行', () => {
    const defaultRes = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'README.md');
    expect(defaultRes.entries.some((e) => e.path.startsWith('third_party/'))).toBe(false);
    expect(defaultRes.entries.some((e) => e.path.startsWith('node_modules/'))).toBe(false);

    const includeDeps = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'README.md', {
      excludeIgnoredAndDeps: false,
    });
    expect(includeDeps.entries.map((e) => e.path)).toContain('third_party/legacy/README.md');
    expect(includeDeps.entries.map((e) => e.path)).toContain('node_modules/pkg/README.md');

    const includeIgnored = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'bundle.js', {
      excludeIgnoredAndDeps: false,
    });
    expect(includeIgnored.entries.map((e) => e.path)).toEqual(['dist/bundle.js']);

    // 显式写 path:third_party/ 时即使用户保留默认排除也能精准检索该目录
    const explicitPath = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'path:third_party/ README.md');
    expect(explicitPath.entries.map((e) => e.path)).toEqual(['third_party/legacy/README.md']);
  });
});

describe('Issue #26 第三阶段 · 轻量查询语法、后端锚点提取与命中高亮', () => {
  it('支持 ext:、path:、name:、type:、-排除项与双引号精确字面量自由组合', () => {
    const extMulti = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'ext:ts,tsx -name:test');
    expect(extMulti.entries.map((e) => e.path)).toEqual([
      'packages/demo-lib/src/index.ts',
      'packages/demo-lib/src/button.tsx',
    ]);

    const combo = evaluateWorkspaceFileSearch(
      SAMPLE_WORKSPACE,
      'path:docs/ ext:md -design "README.md"',
      { caseSensitive: true },
    );
    expect(combo.entries.map((e) => e.path)).toEqual(['docs/guide/README.md']);

    const quotedSpace = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, '"my notes.md"');
    expect(quotedSpace.entries.map((e) => e.path)).toEqual(['docs/my notes.md']);

    const typeDir = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'type:dir path:docs');
    expect(typeDir.entries.map((e) => e.path)).toEqual(['docs', 'docs/guide']);

    // 排除缩写 -vendor 始终强效排除（即便关闭全局依赖排除开关）
    const manualExclude = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'ext:md -vendor -third_party', {
      excludeIgnoredAndDeps: false,
    });
    expect(manualExclude.entries.some((e) => e.path.startsWith('vendor/'))).toBe(false);
    expect(manualExclude.entries.some((e) => e.path.startsWith('third_party/'))).toBe(false);

    // 多段扩展名（ext:test.ts / -ext:test.ts）与半截限定词（ext:）绝不倾倒忽略目录
    const multiExt = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'ext:test.ts');
    expect(multiExt.entries.map((e) => e.path)).toEqual(['packages/demo-lib/src/button.test.ts']);
    const excludeMultiExt = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'ext:ts -ext:test.ts');
    expect(excludeMultiExt.entries.map((e) => e.path)).toEqual(['packages/demo-lib/src/index.ts']);
    const partialQual = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, 'ext:');
    expect(partialQual.entries.some((e) => e.path.startsWith('vendor/') || e.isIgnored)).toBe(false);
  });

  it('extractBackendSearchQueries 与 resolveBackendQueryForMount 正确处理正则分支/可选组/负断言与多仓前缀', () => {
    expect(
      extractBackendSearchQueries(parseWorkspaceFileSearchQuery('ext:md'), DEFAULT_FILE_SEARCH_OPTIONS),
    ).toEqual(['.md']);

    expect(
      extractBackendSearchQueries(parseWorkspaceFileSearchQuery('ext:ts,tsx'), DEFAULT_FILE_SEARCH_OPTIONS),
    ).toEqual(['.ts', '.tsx']);

    expect(
      extractBackendSearchQueries(
        parseWorkspaceFileSearchQuery('path:docs/ ext:md'),
        DEFAULT_FILE_SEARCH_OPTIONS,
      ),
    ).toEqual(['docs/']);

    expect(
      extractBackendSearchQueries(parseWorkspaceFileSearchQuery('*.md', 'glob'), {
        ...DEFAULT_FILE_SEARCH_OPTIONS,
        patternMode: 'glob',
      }),
    ).toEqual(['.md']);

    const regexOpts = { ...DEFAULT_FILE_SEARCH_OPTIONS, patternMode: 'regex' as const };
    expect(
      extractBackendSearchQueries(parseWorkspaceFileSearchQuery('^BUG-0\\d+\\.md$', 'regex'), regexOpts),
    ).toEqual(['BUG-0']);
    // 顶层分支 `|`、括号分支、可选组 `(...)?`、负向断言 `(?!...)`、`{0,1}` 与无必选字面量分支
    expect(
      extractBackendSearchQueries(parseWorkspaceFileSearchQuery('README|CHANGELOG', 'regex'), regexOpts),
    ).toEqual(['README', 'CHANGELOG']);
    expect(
      extractBackendSearchQueries(parseWorkspaceFileSearchQuery('^(README|CHANGELOG)\\.md$', 'regex'), regexOpts),
    ).toEqual(['.md']);
    expect(
      extractBackendSearchQueries(parseWorkspaceFileSearchQuery('btn(\\.stories)?\\.tsx', 'regex'), regexOpts),
    ).toEqual(['.tsx']);
    expect(
      extractBackendSearchQueries(parseWorkspaceFileSearchQuery('^(?!.*legacy).*\\.md$', 'regex'), regexOpts),
    ).toEqual(['.md']);
    expect(
      extractBackendSearchQueries(parseWorkspaceFileSearchQuery('readm{0,1}', 'regex'), regexOpts),
    ).toEqual(['read']);
    expect(
      extractBackendSearchQueries(parseWorkspaceFileSearchQuery('README|.*', 'regex'), regexOpts),
    ).toEqual(['']);

    // 正则转义空格 `\ ` 保持在单个 token 内不截断
    const escapedSpaceRes = evaluateWorkspaceFileSearch(SAMPLE_WORKSPACE, '^my\\ notes\\.md$', regexOpts);
    expect(escapedSpaceRes.syntaxError).toBeNull();
    expect(escapedSpaceRes.entries.map((e) => e.path)).toEqual(['docs/my notes.md']);

    // 多仓前缀剥离与无关仓跳过
    const allMounts = ['VerdorDesktop', 'VerdorDaemon'];
    expect(resolveBackendQueryForMount('VerdorDesktop/src/index.ts', 'VerdorDesktop', allMounts)).toEqual({
      query: 'src/index.ts',
      skipMount: false,
    });
    expect(resolveBackendQueryForMount('VerdorDesktop/src/index.ts', 'VerdorDaemon', allMounts)).toEqual({
      query: 'VerdorDesktop/src/index.ts',
      skipMount: true,
    });

    expect(
      extractBackendSearchQueries(parseWorkspaceFileSearchQuery('-vendor'), DEFAULT_FILE_SEARCH_OPTIONS),
    ).toEqual(['']);
  });

  it('computeFileSearchHighlightSegments 精准高亮子串、单/多段扩展名、正则与模糊字符片段', () => {
    expect(computeFileSearchHighlightSegments('README.md', '"README.md"')).toEqual([
      { text: 'README.md', matched: true },
    ]);
    expect(computeFileSearchHighlightSegments('README.md', 'ext:md')).toEqual([
      { text: 'README', matched: false },
      { text: '.md', matched: true },
    ]);
    expect(computeFileSearchHighlightSegments('button.test.ts', 'ext:test.ts')).toEqual([
      { text: 'button', matched: false },
      { text: '.test.ts', matched: true },
    ]);
    expect(
      computeFileSearchHighlightSegments('0010-service-notes.md', '^00\\d+', { patternMode: 'regex' }),
    ).toEqual([
      { text: '0010', matched: true },
      { text: '-service-notes.md', matched: false },
    ]);
    expect(
      computeFileSearchHighlightSegments('README.md', 'rdme', { fuzzy: true }),
    ).toEqual([
      { text: 'R', matched: true },
      { text: 'EA', matched: false },
      { text: 'DME', matched: true },
      { text: '.md', matched: false },
    ]);
  });

  it('FileTreeSearchControls 正确渲染活跃筛选芯片、正则错误与模糊降级提示', () => {
    const customOpts = {
      ...DEFAULT_FILE_SEARCH_OPTIONS,
      caseSensitive: true,
      targetType: 'files' as const,
      patternMode: 'glob' as const,
    };
    expect(countActiveFileSearchFilters(DEFAULT_FILE_SEARCH_OPTIONS)).toBe(0);
    expect(countActiveFileSearchFilters(customOpts)).toBe(3);

    const html = renderToStaticMarkup(
      React.createElement(FileTreeSearchControls, {
        value: '*.md',
        onChange: vi.fn(),
        onDebouncedChange: vi.fn(),
        options: customOpts,
        onOptionsChange: vi.fn(),
        usedFuzzyFallback: true,
      }),
    );
    expect(html).toContain('data-slot="files-search-filter-trigger"');
    expect(html).toContain('data-active-filters="3"');
    expect(html).toContain('data-slot="files-search-active-chips"');
    expect(html).toContain('data-slot="files-search-fuzzy-fallback"');

    const errHtml = renderToStaticMarkup(
      React.createElement(FileTreeSearchControls, {
        value: '(bad',
        onChange: vi.fn(),
        onDebouncedChange: vi.fn(),
        options: { ...DEFAULT_FILE_SEARCH_OPTIONS, patternMode: 'regex' },
        onOptionsChange: vi.fn(),
        syntaxError: 'Unterminated group',
      }),
    );
    expect(errHtml).toContain('data-slot="files-search-syntax-error"');
    expect(errHtml).not.toContain('data-slot="files-search-fuzzy-fallback"');
  });
});
