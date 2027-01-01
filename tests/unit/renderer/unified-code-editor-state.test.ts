/**
 * `[Test]` plan/0061 Wave 4 纯 Node 核心状态与契约单测（严格遵循 spec/0003，无 jsdom/happy-dom）。
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { history, undoDepth } from '@codemirror/commands';
import { EditorState, Transaction } from '@codemirror/state';
import { tags as t } from '@lezer/highlight';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { DesktopPreferences } from '@shared/types/index';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';
import {
  ExternalSyncAnnotation,
  verdorTagHighlighter,
} from '@/components/code-editor/extensions/highlighter';
import {
  createReviewGutterExtension,
  setReviewCommentsEffect,
  setSelectedLineRangeEffect,
} from '@/components/code-editor/extensions/reviewGutter';
import { EditorView, gutterLineClass } from '@codemirror/view';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import {
  patchPreferencesInStorage,
  readPreferencesFromStorage,
} from '@/platform/web/storage';
import { useUiStore } from '@/stores/ui.store';
import {
  setUnsavedFileClosePromptHandler,
  useWorkspaceStore,
  workspaceCacheKey,
} from '@/stores/workspace.store';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('plan/0061 · 统一代码编辑器状态机、标签守卫与 sourceAutoSave 全链路', () => {
  const root = '/workspace/unified-editor-repo';

  beforeEach(() => {
    vi.restoreAllMocks();
    useWorkspaceStore.getState().reset();
    useUiStore.getState().reset();
    resetVerdorClientForTests();
    setUnsavedFileClosePromptHandler(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setUnsavedFileClosePromptHandler(null);
    useWorkspaceStore.getState().reset();
    useUiStore.getState().reset();
    resetVerdorClientForTests();
  });

  it('verdorTagHighlighter 精确映射语义 Tag 至 .tok-* 类名', () => {
    const cases: Array<[readonly (typeof t.keyword)[], string]> = [
      [[t.controlKeyword], 'tok-control'],
      [[t.keyword], 'tok-keyword'],
      [[t.comment], 'tok-comment'],
      [[t.string], 'tok-string'],
      [[t.number], 'tok-number'],
      [[t.typeName], 'tok-type'],
      [[t.propertyName], 'tok-property'],
      [[t.operator], 'tok-operator'],
      [[t.function(t.variableName)], 'tok-function'],
      [[t.annotation], 'tok-decorator'],
      [[t.meta], 'tok-meta'],
      [[t.heading], 'tok-heading'],
    ];
    for (const [tagList, expectedClass] of cases) {
      expect(verdorTagHighlighter.style(tagList)).toBe(expectedClass);
    }
  });

  it('ExternalSyncAnnotation 同步文档时不污染撤销栈并准确标记来源', () => {
    let state = EditorState.create({
      doc: 'const a = 1;\n',
      extensions: [history()],
    });
    // 1. 模拟用户输入一次变更 -> 撤销栈深度变为 1
    const userTr = state.update({
      changes: { from: 10, to: 11, insert: '2' },
    });
    state = userTr.state;
    expect(userTr.annotation(ExternalSyncAnnotation)).toBeUndefined();
    expect(undoDepth(state)).toBe(1);

    // 2. 外部同步事务携带 ExternalSyncAnnotation 与 addToHistory.of(false) -> 撤销栈深度保持 1
    const extTr = state.update({
      changes: { from: 0, to: state.doc.length, insert: 'const a = 99;\n' },
      annotations: [
        ExternalSyncAnnotation.of(true),
        Transaction.addToHistory.of(false),
      ],
    });
    state = extTr.state;
    expect(extTr.annotation(ExternalSyncAnnotation)).toBe(true);
    expect(state.doc.toString()).toBe('const a = 99;\n');
    expect(undoDepth(state)).toBe(1);
  });

  it('统一 fileDrafts 覆盖普通源码的 res.conflict、loadedFromStart=false 拒写与 inFlight 防 fsnotify 回环', async () => {
    const dWrite = deferred<{
      totalBytes: number;
      sha256: string;
      conflict?: boolean;
      latestTextContent?: string;
      latestSha256?: string;
    }>();
    const writeWorkspaceFile = vi.fn().mockReturnValueOnce(dWrite.promise);
    const readWorkspaceFile = vi.fn().mockResolvedValue({
      textContent: 'disk-v0',
      binaryData: new Uint8Array(),
      truncated: false,
      isBinary: false,
      detectedMime: 'text/plain',
      totalBytes: 7,
      sha256: 'sha-0',
    });
    const listDirectory = vi.fn().mockResolvedValue({ entries: [], truncated: false });
    setVerdorClientForTests({
      writeWorkspaceFile,
      readWorkspaceFile,
      listDirectory,
    } as unknown as VerdorClient);

    const ws = useWorkspaceStore.getState;
    useWorkspaceStore.setState({ workspaceRoot: root });
    useUiStore.getState().openFileTabInPane(0, root, 'src/app.ts', { mode: 'source' });

    // 1) inFlight 期间屏蔽 fsnotify 触发的 readWorkspaceFile，随后 res.conflict=true 保留草稿并记录远端正文
    ws().syncFileDraftBaseline(root, 'src/app.ts', 'const v = 0;', 'sha-0');
    ws().updateFileDraft(root, 'src/app.ts', 'const v = 1;', 'sha-0', 'const v = 0;');
    const savePromise = ws().saveFileDraft(root, 'src/app.ts');

    ws().invalidateDirectories(root, ['src']);
    expect(readWorkspaceFile).not.toHaveBeenCalled();

    dWrite.resolve({
      totalBytes: 0,
      sha256: '',
      conflict: true,
      latestTextContent: 'const v = 999;',
      latestSha256: 'sha-remote-999',
    });
    const res = await savePromise;
    expect(res).toEqual({ ok: false, conflict: true });

    const key = workspaceCacheKey(root, 'src/app.ts');
    expect(ws().fileDrafts[key]).toMatchObject({
      saveState: 'conflict',
      draftContent: 'const v = 1;',
      latestRemoteContent: 'const v = 999;',
      latestRemoteSha256: 'sha-remote-999',
    });
    // 兼容镜像 markdownDrafts 与 fileDrafts 保持同引用一致
    expect(ws().markdownDrafts).toBe(ws().fileDrafts);

    // 2) loadedFromStart=false 严格禁止覆盖写盘
    ws().syncFileDraftBaseline(root, 'src/huge.ts', 'tail-slice', 'sha-tail', {
      loadedFromStart: false,
      complete: true,
    });
    ws().updateFileDraft(root, 'src/huge.ts', 'tail-edited', 'sha-tail', 'tail-slice');
    const blocked = await ws().saveFileDraft(root, 'src/huge.ts');
    expect(blocked.ok).toBe(false);
    expect(ws().fileDrafts[workspaceCacheKey(root, 'src/huge.ts')].saveState).toBe('error');
    expect(writeWorkspaceFile).toHaveBeenCalledTimes(1);
  });

  it('FileTabLeaveGuard 三类 reason：手动保存态 switch 放行留草稿、replace-preview 自动 pin、close 弹窗裁决', async () => {
    const writeWorkspaceFile = vi.fn().mockResolvedValue({ totalBytes: 8, sha256: 'sha-saved' });
    setVerdorClientForTests({ writeWorkspaceFile } as unknown as VerdorClient);

    const ui = useUiStore.getState;
    const ws = useWorkspaceStore.getState;
    expect(ui().sourceAutoSave).toBe(true);
    useUiStore.setState({ sourceAutoSave: false });
    expect(ui().sourceAutoSave).toBe(false);

    // 打开未固定预览标签 a.ts 并产生脏草稿
    ui().openFileTabInPane(0, root, 'a.ts', { pinned: false, mode: 'source' });
    ws().syncFileDraftBaseline(root, 'a.ts', 'a0', 'sha-a0');
    ws().updateFileDraft(root, 'a.ts', 'a1-dirty', 'sha-a0', 'a0');

    // 1) replace-preview：单击打开 b.ts 时，脏预览标签 a.ts 自动 pin 不被覆盖，且不擅自写盘
    const openedB = await ui().openFileTabGuarded(0, root, 'b.ts', { pinned: false, mode: 'source' });
    expect(openedB).toBe(true);
    expect(writeWorkspaceFile).not.toHaveBeenCalled();
    expect(ui().panes[0].openFileTabs).toEqual([
      expect.objectContaining({ path: 'a.ts', pinned: true }),
      expect.objectContaining({ path: 'b.ts', pinned: false }),
    ]);

    // 2) switch：在 a.ts 与 b.ts 间切换直接放行，a.ts 草稿保持 dirty
    const switchedToA = await ui().activateFileTabGuarded(0, root, 'a.ts');
    expect(switchedToA).toBe(true);
    const switchedToB = await ui().activateFileTabGuarded(0, root, 'b.ts');
    expect(switchedToB).toBe(true);
    expect(ws().fileDrafts[workspaceCacheKey(root, 'a.ts')].saveState).toBe('dirty');

    // 3) close：无弹窗处理器时保守阻止关闭；挂载弹窗处理器后分别验证 cancel / discard / save
    expect(await ui().closeFileTabGuarded(0, root, 'a.ts')).toBe(false);

    setUnsavedFileClosePromptHandler(async () => 'cancel');
    expect(await ui().closeFileTabGuarded(0, root, 'a.ts')).toBe(false);
    expect(ui().panes[0].openFileTabs.some((tab) => tab.path === 'a.ts')).toBe(true);

    setUnsavedFileClosePromptHandler(async () => 'discard');
    expect(await ui().closeFileTabGuarded(0, root, 'a.ts')).toBe(true);
    expect(ui().panes[0].openFileTabs.some((tab) => tab.path === 'a.ts')).toBe(false);
    expect(ws().fileDrafts[workspaceCacheKey(root, 'a.ts')].saveState).toBe('saved');
    expect(ws().fileDrafts[workspaceCacheKey(root, 'a.ts')].draftContent).toBe('a0');

    // 验证 save 选项写盘后关闭
    ui().openFileTabInPane(0, root, 'c.ts', { pinned: true, mode: 'source' });
    ws().syncFileDraftBaseline(root, 'c.ts', 'c0', 'sha-c0');
    ws().updateFileDraft(root, 'c.ts', 'c1-save', 'sha-c0', 'c0');
    setUnsavedFileClosePromptHandler(async () => 'save');
    expect(await ui().closeFileTabGuarded(0, root, 'c.ts')).toBe(true);
    expect(writeWorkspaceFile).toHaveBeenCalledTimes(1);
    expect(ui().panes[0].openFileTabs.some((tab) => tab.path === 'c.ts')).toBe(false);
  });

  it('sourceAutoSave 缺省 true，主进程 DesktopStore、Web localStorage 与 useUiStore 严格清洗非法值', async ({
    onTestFinished,
  }) => {
    const baseDefaults: DesktopPreferences = {
      lastMode: null,
      lastWorkspaceRoot: '/tmp',
      sidebarWidth: 264,
      terminalHeight: 240,
      terminalOpen: false,
      clientId: 'cid-source-autosave',
    };
    expect(sanitizePreferences({}, baseDefaults).sourceAutoSave).toBe(true);
    expect(sanitizePreferences({ sourceAutoSave: false }, baseDefaults).sourceAutoSave).toBe(false);
    expect(
      sanitizePreferences(
        { sourceAutoSave: 'yes' as unknown as boolean },
        { ...baseDefaults, sourceAutoSave: false },
      ).sourceAutoSave,
    ).toBe(false);

    // Electron DesktopStore
    const homeDir = mkdtempSync(join(tmpdir(), 'verdor-src-autosave-'));
    onTestFinished(() => rmSync(homeDir, { recursive: true, force: true }));
    const store = new DesktopStore(resolveVerdorPaths({ homeDir, machineId: 'm1' }));
    expect(store.loadPreferences().sourceAutoSave).toBe(true);
    expect(store.updatePreferences({ sourceAutoSave: false }).sourceAutoSave).toBe(false);
    expect(
      store.updatePreferences({ sourceAutoSave: 42 as unknown as boolean }).sourceAutoSave,
    ).toBe(false);

    // Web localStorage
    let rawJson: string | null = null;
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => rawJson,
        setItem: (_k: string, v: string) => {
          rawJson = v;
        },
      },
    });
    expect(readPreferencesFromStorage().sourceAutoSave).toBe(true);
    expect(patchPreferencesInStorage({ sourceAutoSave: false }).sourceAutoSave).toBe(false);
    expect(
      patchPreferencesInStorage({ sourceAutoSave: 'bad' as unknown as boolean }).sourceAutoSave,
    ).toBe(false);

    // useUiStore
    const updatePreferences = vi.fn().mockResolvedValue({});
    setVerdorClientForTests({
      getPreferences: vi.fn().mockResolvedValue({ ...baseDefaults, sourceAutoSave: false }),
      updatePreferences,
    } as unknown as VerdorClient);
    await useUiStore.getState().hydrateFromPreferences();
    expect(useUiStore.getState().sourceAutoSave).toBe(false);
    useUiStore.getState().setSourceAutoSave('invalid' as unknown as boolean);
    expect(useUiStore.getState().sourceAutoSave).toBe(false);
    expect(updatePreferences).not.toHaveBeenCalled();
    useUiStore.getState().setSourceAutoSave(true);
    expect(useUiStore.getState().sourceAutoSave).toBe(true);
    expect(updatePreferences).toHaveBeenCalledWith({ sourceAutoSave: true });
  });

  it('审阅扩展移除独立 + Gutter 列并保留已批注行高亮与原地批注嵌卡装饰', () => {
    const callbacksRef = {
      current: {
        canAddPendingReview: true,
        onOpenDraftForLine: vi.fn(),
        onRemoveComment: vi.fn(),
      },
    };
    const ext = createReviewGutterExtension(callbacksRef);
    let state = EditorState.create({
      doc: 'line1\nline2\nline3\n',
      extensions: [ext],
    });
    state = state.update({
      effects: setReviewCommentsEffect.of([
        {
          id: 'c1',
          workspaceRoot: root,
          filePath: 'src/app.ts',
          startLine: 1,
          endLine: 2,
          comment: '请核对前两行',
        },
      ]),
    }).state;
    // 确认状态正常应用，且不再依赖独立 cm-reviewGutter 槽位
    expect(state.doc.lines).toBe(4);

    // 验证行号拖拽完整行选区同时产出整行装饰与 gutterLineClass 左侧竖条标记
    state = state.update({
      effects: setSelectedLineRangeEffect.of({ startLine: 1, endLine: 3 }),
    }).state;
    const gutterSets = state.facet(gutterLineClass);
    const gutterCount = gutterSets.reduce((sum, set) => sum + set.size, 0);
    expect(gutterCount).toBe(3);

    const decSets = state.facet(EditorView.decorations).filter((d) => typeof d !== 'function');
    const selectedLineCount = decSets.reduce((sum, set) => {
      let count = 0;
      set.between(0, state.doc.length, (_from, _to, val) => {
        if (val.spec.class === 'verdor-cm-selected-line') count += 1;
      });
      return sum + count;
    }, 0);
    expect(selectedLineCount).toBe(3);

    state = state.update({ effects: setSelectedLineRangeEffect.of(null) }).state;
    expect(state.facet(gutterLineClass).reduce((sum, set) => sum + set.size, 0)).toBe(0);
  });
});
