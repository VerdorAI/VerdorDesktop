import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { history, undo } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import { describe, expect, it, vi } from 'vitest';
import type { DirectoryEntry__Output } from '@shared/types/index';
import {
  DEFAULT_FIND_OPTIONS,
  FloatingFindBar,
  applyReplaceChangesToText,
  buildReplaceAllChanges,
  computeReplacementText,
  findMatchesInText,
  stepFindIndex,
} from '@/components/find-bar';
import {
  buildSearchResultTree,
  collectSearchEntriesForRoot,
  computeMatchHighlightSegments,
} from '@/features/right-side/files/fileSearchTree';

const makeDirEntry = (name: string, path: string, isDir: boolean): DirectoryEntry__Output => ({
  name,
  path,
  isDir,
  sizeBytes: '0',
  modTimeUnixMs: '0',
  isIgnored: false,
  gitStatus: '',
});

describe('BUG 0139 · 工作区树形文件与目录搜索', () => {
  it('保留独立命中的目录与空目录，并按多仓分组展开祖先、同名文件绝不合并', () => {
    const docRoot = '/repo/VerdorDocument';
    const desktopRoot = '/repo/VerdorDesktop';
    const directoryCache: Record<string, DirectoryEntry__Output[]> = {
      [`${docRoot}::`]: [
        makeDirEntry('plan', 'plan', true),
        makeDirEntry('empty-plan-dir', 'empty-plan-dir', true),
      ],
      [`${docRoot}::plan`]: [
        makeDirEntry('archive', 'plan/archive', true),
        makeDirEntry('README.md', 'plan/README.md', false),
        makeDirEntry('INITDEEP.md', 'plan/INITDEEP.md', false),
      ],
    };

    const docEntries = collectSearchEntriesForRoot({
      root: docRoot,
      term: 'plan',
      candidates: [
        { path: 'plan', label: 'plan', score: 10, kind: 'dir' },
        { path: 'plan/archive/0065-desktop.md', label: '0065-desktop.md', score: 9, kind: 'file' },
        { path: 'plan/README.md', label: 'README.md', score: 8, kind: 'file' },
      ],
      directoryCache,
      mountId: 'm-doc',
      mountLabel: 'VerdorDocument',
    });

    const desktopEntries = collectSearchEntriesForRoot({
      root: desktopRoot,
      term: 'plan',
      candidates: [{ path: 'plan/README.md', label: 'README.md', score: 7, kind: 'file' }],
      directoryCache,
      mountId: 'm-desktop',
      mountLabel: 'VerdorDesktop',
    });

    const encode = (mountId: string, rel: string) => `${mountId}::${rel}`;
    const tree = buildSearchResultTree({
      entries: [...docEntries, ...desktopEntries],
      mountItems: [
        { mountId: 'm-doc', root: docRoot, label: 'VerdorDocument' },
        { mountId: 'm-desktop', root: desktopRoot, label: 'VerdorDesktop' },
        { mountId: 'm-other', root: '/repo/Other', label: 'Other' },
      ],
      isMultiMount: true,
      directoryCache,
      encodeNodeId: encode,
      // 模拟用户在搜索树中展开命中目录 plan，应合并出 directoryCache 中的 INITDEEP.md
      userExpandedPaths: new Set([encode('m-doc', 'plan')]),
    });

    // 仅展示有命中的两个仓库，保留原始顺序
    expect(tree.directories[''].map((e) => e.name)).toEqual(['VerdorDocument', 'VerdorDesktop']);
    // 自动展开仓库根与所有祖先目录
    expect(tree.autoExpandedPaths).toEqual(
      expect.arrayContaining([
        encode('m-doc', ''),
        encode('m-doc', 'plan'),
        encode('m-doc', 'plan/archive'),
        encode('m-desktop', ''),
        encode('m-desktop', 'plan'),
      ]),
    );
    // 空目录 empty-plan-dir 独立命中并保留为可展开目录节点
    expect(tree.directories[encode('m-doc', '')]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'plan', isDir: true }),
        expect.objectContaining({ name: 'empty-plan-dir', isDir: true }),
      ]),
    );
    // 展开 plan 后融合了真实子项 INITDEEP.md；且每行只保存节点名而非完整路径
    expect(tree.directories[encode('m-doc', 'plan')].map((e) => e.name)).toEqual([
      'archive',
      'INITDEEP.md',
      'README.md',
    ]);
    // 不同仓库的同名 README.md 路径不同，互不合并
    expect(tree.directories[encode('m-desktop', 'plan')]).toEqual([
      expect.objectContaining({ name: 'README.md', path: encode('m-desktop', 'plan/README.md') }),
    ]);
  });

  it('节点名高亮支持普通子串与路径分词匹配', () => {
    expect(computeMatchHighlightSegments('plan-archive', 'plan')).toEqual([
      { text: 'plan', matched: true },
      { text: '-archive', matched: false },
    ]);
    expect(computeMatchHighlightSegments('README.md', 'plan/read')).toEqual([
      { text: 'READ', matched: true },
      { text: 'ME.md', matched: false },
    ]);
    expect(computeMatchHighlightSegments('INITDEEP.md', 'plan')).toEqual([
      { text: 'INITDEEP.md', matched: false },
    ]);
  });
});

describe('BUG 0139 · 统一查找与替换算法（含选区、正则捕获组与一次撤销）', () => {
  it('支持区分大小写、全词匹配、选区范围与无效正则报错', () => {
    const text = 'foo Foo foobar bar_foo\nfoo line2';

    expect(findMatchesInText(text, 'foo', DEFAULT_FIND_OPTIONS).matches).toHaveLength(5);
    expect(
      findMatchesInText(text, 'foo', { ...DEFAULT_FIND_OPTIONS, caseSensitive: true }).matches,
    ).toHaveLength(4);
    expect(
      findMatchesInText(text, 'foo', { ...DEFAULT_FIND_OPTIONS, wholeWord: true }).matches,
    ).toHaveLength(3);

    // 仅在选区中查找（限制在第一行前 14 字符 `foo Foo foobar` 内）
    const scoped = findMatchesInText(text, 'foo', DEFAULT_FIND_OPTIONS, { from: 0, to: 14 });
    expect(scoped.matches).toHaveLength(3);
    expect(scoped.matches.every((m) => m.from >= 0 && m.to <= 14)).toBe(true);

    // 正则语法无效时返回明确中文错误且不抛异常
    const badRegex = findMatchesInText(text, '(unclosed', {
      ...DEFAULT_FIND_OPTIONS,
      regex: true,
    });
    expect(badRegex.matches).toHaveLength(0);
    expect(badRegex.error).toContain('正则表达式无效');

    // 环形步进上下跳转
    expect(stepFindIndex(0, 3, -1)).toBe(2);
    expect(stepFindIndex(2, 3, 1)).toBe(0);
    expect(stepFindIndex(-1, 0, 1)).toBe(-1);
  });

  it('支持正则 $1/$2 捕获组替换、留空删除以及 CodeMirror 一次撤销全部替换', () => {
    const source = 'user_12=alice\nuser_34=bob\nother=keep';
    const regexOpts = { caseSensitive: false, wholeWord: false, regex: true };
    const { matches, error } = findMatchesInText(source, 'user_(\\d+)=(\\w+)', regexOpts);
    expect(error).toBeNull();
    expect(matches).toHaveLength(2);

    expect(computeReplacementText('user_12=alice', 'user_(\\d+)=(\\w+)', '$2#$1', regexOpts)).toBe(
      'alice#12',
    );
    expect(computeReplacementText('user_12=alice', 'user_(\\d+)=(\\w+)', '', regexOpts)).toBe('');

    const changes = buildReplaceAllChanges(source, matches, 'user_(\\d+)=(\\w+)', '$2#$1', regexOpts);
    expect(applyReplaceChangesToText(source, changes)).toBe('alice#12\nbob#34\nother=keep');

    // 在真实 CodeMirror EditorState + history() 中验证「全部替换」可一次撤销且保留此前未保存编辑
    let state = EditorState.create({ doc: 'initial', extensions: [history()] });
    state = state.update({ changes: { from: 0, to: state.doc.length, insert: source } }).state;
    const tr = state.update({
      changes: changes.map((ch) => ({ from: ch.from, to: ch.to, insert: ch.insert })),
      userEvent: 'input.replace.all',
    });
    state = tr.state;
    expect(state.doc.toString()).toBe('alice#12\nbob#34\nother=keep');

    // 单次 undo 完整回滚全部替换，恢复此前未保存修改
    let undone = state;
    const appliedUndo = undo({
      state: undone,
      dispatch: (u) => {
        undone = u.state;
      },
    });
    expect(appliedUndo).toBe(true);
    expect(undone.doc.toString()).toBe(source);
  });
});

describe('BUG 0139 · FloatingFindBar 视图权限与状态展示', () => {
  const baseProps = {
    open: true,
    query: 'hello',
    replacement: 'world',
    options: DEFAULT_FIND_OPTIONS,
    currentIndex: 1,
    totalMatches: 4,
    onQueryChange: vi.fn(),
    onReplacementChange: vi.fn(),
    onOptionsChange: vi.fn(),
    onToggleReplaceExpanded: vi.fn(),
    onToggleSearchInSelection: vi.fn(),
    onNext: vi.fn(),
    onPrev: vi.fn(),
    onReplaceCurrent: vi.fn(),
    onReplaceAll: vi.fn(),
    onClose: vi.fn(),
  };

  it('可编辑源码展开替换行时显示计数、选区开关与两项替换按钮', () => {
    const html = renderToStaticMarkup(
      React.createElement(FloatingFindBar, {
        ...baseProps,
        canReplace: true,
        replaceExpanded: true,
        canSearchInSelection: true,
        hasSelectionScope: true,
      }),
    );
    expect(html).toContain('data-slot="floating-find-bar"');
    expect(html).toContain('data-slot="floating-find-toggle-replace"');
    expect(html).toContain('data-slot="floating-find-replace-row"');
    expect(html).toContain('data-slot="floating-replace-current-btn"');
    expect(html).toContain('data-slot="floating-replace-all-btn"');
    expect(html).toContain('data-slot="floating-find-opt-selection"');
    expect(html).toContain('2 / 4');
  });

  it('只读源码 / Diff / 渲染预览隐藏替换折叠按钮与替换行', () => {
    const html = renderToStaticMarkup(
      React.createElement(FloatingFindBar, {
        ...baseProps,
        canReplace: false,
        replaceExpanded: true,
        canSearchInSelection: false,
      }),
    );
    expect(html).not.toContain('data-slot="floating-find-toggle-replace"');
    expect(html).not.toContain('data-slot="floating-find-replace-row"');
  });

  it('无匹配与正则无效时提示原因并禁用替换按钮', () => {
    const emptyHtml = renderToStaticMarkup(
      React.createElement(FloatingFindBar, {
        ...baseProps,
        canReplace: true,
        replaceExpanded: true,
        currentIndex: -1,
        totalMatches: 0,
      }),
    );
    expect(emptyHtml).toContain('无结果');
    expect(emptyHtml).toMatch(/data-slot="floating-replace-current-btn"[^>]*disabled/);
    expect(emptyHtml).toMatch(/data-slot="floating-replace-all-btn"[^>]*disabled/);

    const errHtml = renderToStaticMarkup(
      React.createElement(FloatingFindBar, {
        ...baseProps,
        canReplace: true,
        replaceExpanded: true,
        currentIndex: -1,
        totalMatches: 0,
        error: '正则表达式无效：Unterminated group',
      }),
    );
    expect(errHtml).toContain('data-slot="floating-find-error"');
    expect(errHtml).toContain('正则无效');
  });
});
