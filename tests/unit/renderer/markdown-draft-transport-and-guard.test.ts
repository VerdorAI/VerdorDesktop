import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient, VerdorDesktopApi } from '@shared/contracts/desktop-api';
import type { DesktopPreferences } from '@shared/types/index';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';
import { ElectronIpcAdapter } from '@/platform/electron-adapter';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { writeWorkspaceFileViaConnect } from '@/platform/web/service-rpc';
import {
  patchPreferencesInStorage,
  readPreferencesFromStorage,
} from '@/platform/web/storage';
import { useUiStore } from '@/stores/ui.store';
import {
  formatPendingReviewForComposer,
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

describe('Wave 1B: Transport, Preferences, Draft State Machine & Tab Leave Guard', () => {
  const rootA = '/workspace/repo-a';
  const rootB = '/workspace/repo-b';

  beforeEach(() => {
    vi.restoreAllMocks();
    useWorkspaceStore.getState().reset();
    useUiStore.getState().reset();
    resetVerdorClientForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    useWorkspaceStore.getState().reset();
    useUiStore.getState().reset();
    resetVerdorClientForTests();
  });

  it('T02 & T03: ElectronIpcAdapter 与 Web ConnectRPC 对 WriteWorkspaceFile 入参转发与响应归一化完全一致', async () => {
    const bridgeWrite = vi.fn().mockResolvedValue({
      totalBytes: '42',
      sha256: '',
      modTimeUnixMs: '1700000000123',
      conflict: true,
      latestTextContent: '# remote',
      latestSha256: 'sha-remote',
    });
    const electronAdapter = new ElectronIpcAdapter({
      writeWorkspaceFile: bridgeWrite,
    } as unknown as VerdorDesktopApi);

    const req = {
      workspaceRoot: rootA,
      relativePath: 'docs/a.md',
      textContent: '# local',
      expectedSha256: 'sha-old',
      createIfMissing: false,
      forceOverwrite: true,
    };
    const electronRes = await electronAdapter.writeWorkspaceFile(req);
    expect(bridgeWrite).toHaveBeenCalledWith(req);

    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        totalBytes: '42',
        modTimeUnixMs: '1700000000123',
        conflict: true,
        latestTextContent: '# remote',
        latestSha256: 'sha-remote',
      }),
    });
    const webRes = await writeWorkspaceFileViaConnect(
      {
        baseUrl: 'https://daemon.test',
        bearerToken: 'tok',
        clientId: 'web-test',
        fetchImpl: fetchImpl as unknown as typeof fetch,
      },
      req,
    );

    const expected = {
      totalBytes: 42,
      sha256: '',
      modTimeUnixMs: 1700000000123,
      conflict: true,
      latestTextContent: '# remote',
      latestSha256: 'sha-remote',
    };
    expect(electronRes).toEqual(expected);
    expect(webRes).toEqual(expected);
    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual(req);
  });

  it('T24: markdownAutoSave 默认 true，双端持久化与 useUiStore 严格忽略非法非布尔补丁并保留既有合法值', async ({
    onTestFinished,
  }) => {
    const baseDefaults: DesktopPreferences = {
      lastMode: null,
      lastWorkspaceRoot: '/tmp',
      sidebarWidth: 264,
      terminalHeight: 240,
      terminalOpen: false,
      clientId: 'cid-1',
    };
    expect(sanitizePreferences({}, baseDefaults).markdownAutoSave).toBe(true);
    expect(sanitizePreferences({ markdownAutoSave: false }, baseDefaults).markdownAutoSave).toBe(
      false,
    );
    expect(
      sanitizePreferences(
        { markdownAutoSave: 'yes' as unknown as boolean },
        { ...baseDefaults, markdownAutoSave: false },
      ).markdownAutoSave,
    ).toBe(false);

    // Electron DesktopStore
    const homeDir = mkdtempSync(join(tmpdir(), 'verdor-md-autosave-'));
    onTestFinished(() => rmSync(homeDir, { recursive: true, force: true }));
    const store = new DesktopStore(resolveVerdorPaths({ homeDir, machineId: 'm1' }));
    expect(store.loadPreferences().markdownAutoSave).toBe(true);
    expect(store.updatePreferences({ markdownAutoSave: false }).markdownAutoSave).toBe(false);
    expect(
      store.updatePreferences({ markdownAutoSave: 'invalid' as unknown as boolean })
        .markdownAutoSave,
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
    expect(readPreferencesFromStorage().markdownAutoSave).toBe(true);
    expect(patchPreferencesInStorage({ markdownAutoSave: false }).markdownAutoSave).toBe(false);
    expect(
      patchPreferencesInStorage({ markdownAutoSave: 123 as unknown as boolean }).markdownAutoSave,
    ).toBe(false);

    // useUiStore
    const updatePreferences = vi.fn().mockResolvedValue({});
    setVerdorClientForTests({
      getPreferences: vi.fn().mockResolvedValue({ ...baseDefaults, markdownAutoSave: false }),
      updatePreferences,
    } as unknown as VerdorClient);
    await useUiStore.getState().hydrateFromPreferences();
    expect(useUiStore.getState().markdownAutoSave).toBe(false);
    useUiStore.getState().setMarkdownAutoSave('nope' as unknown as boolean);
    expect(useUiStore.getState().markdownAutoSave).toBe(false);
    expect(updatePreferences).not.toHaveBeenCalled();
    useUiStore.getState().setMarkdownAutoSave(true);
    expect(useUiStore.getState().markdownAutoSave).toBe(true);
    expect(updatePreferences).toHaveBeenCalledWith({ markdownAutoSave: true });
  });

  it('formatPendingReviewForComposer 保持纯行级批注向后兼容，并为段落批注输出 § 编号与原文且永不输出 L0', () => {
    const lineOnly = formatPendingReviewForComposer([
      { id: '1', filePath: 'src/a.ts', startLine: 5, endLine: 5, comment: '修改变量名' },
    ]);
    expect(lineOnly).toBe('请处理以下代码审阅意见：\n- src/a.ts:L5\n  修改变量名');

    const withParagraph = formatPendingReviewForComposer([
      {
        id: '2',
        filePath: 'docs/spec.md',
        startLine: 0,
        endLine: 0,
        anchorKind: 'paragraph',
        startBlock: 3,
        endBlock: 3,
        quoteText: '第一行\n  第二行',
        comment: '润色措辞',
      },
      {
        id: '3',
        filePath: 'docs/spec.md',
        startLine: 12,
        endLine: 20,
        anchorKind: 'paragraph',
        startBlock: 5,
        endBlock: 7,
        comment: '合并这两段',
      },
    ]);
    expect(withParagraph).toBe(
      [
        '请处理以下审阅意见：',
        '- docs/spec.md:§3（第 3 段）',
        '  原文：「第一行 第二行」',
        '  润色措辞',
        '- docs/spec.md:§5–§7（第 5–7 段） · 约 L12–L20',
        '  合并这两段',
      ].join('\n'),
    );
    expect(withParagraph).not.toContain('L0');
  });

  it('T07 & T08: v1 写盘期间继续输入 v2 仅推进基线不误清 dirty，且并发保存串行单飞不发双请求', async () => {
    const d1 = deferred<{ totalBytes: number; sha256: string }>();
    const d2 = deferred<{ totalBytes: number; sha256: string }>();
    const writeWorkspaceFile = vi
      .fn()
      .mockReturnValueOnce(d1.promise)
      .mockReturnValueOnce(d2.promise);
    setVerdorClientForTests({
      writeWorkspaceFile,
      getGitStatus: vi.fn().mockResolvedValue({ isGitRepo: false, branch: '', headCommit: '', dirty: false, ahead: 0, behind: 0, changes: [] }),
    } as unknown as VerdorClient);

    const ws = useWorkspaceStore.getState;
    ws().syncMarkdownDraftBaseline(rootA, 'README.md', 'v0', 'sha-0');
    ws().updateMarkdownDraft(rootA, 'README.md', 'v1', 'sha-0', 'v0');

    const p1 = ws().saveMarkdownDraft(rootA, 'README.md');
    // v1 在途期间继续输入 v2 并同时触发手动保存（模拟 800ms 自动保存与 Cmd+S 撞车）
    ws().updateMarkdownDraft(rootA, 'README.md', 'v2', 'sha-0', 'v0');
    const p2 = ws().saveMarkdownDraft(rootA, 'README.md');

    expect(writeWorkspaceFile).toHaveBeenCalledTimes(1);

    d1.resolve({ totalBytes: 2, sha256: 'sha-1' });
    const r1 = await p1;
    expect(r1).toEqual({ ok: true, sha256: 'sha-1' });

    // 等待 p2 串联触发第二发写盘（带 sha-1 乐观锁）
    await vi.waitFor(() => expect(writeWorkspaceFile).toHaveBeenCalledTimes(2));
    expect(writeWorkspaceFile.mock.calls[1][0]).toMatchObject({
      textContent: 'v2',
      expectedSha256: 'sha-1',
    });

    d2.resolve({ totalBytes: 2, sha256: 'sha-2' });
    const r2 = await p2;
    expect(r2).toEqual({ ok: true, sha256: 'sha-2' });

    const entry = ws().markdownDrafts[workspaceCacheKey(rootA, 'README.md')];
    expect(entry.saveState).toBe('saved');
    expect(entry.baseSha256).toBe('sha-2');
    expect(entry.draftContent).toBe('v2');
  });

  it('T07 单独校验: 无并发二次保存时 v1 成功保留 v2 的 dirty 状态与推进后的 baseSha256', async () => {
    const d1 = deferred<{ totalBytes: number; sha256: string }>();
    setVerdorClientForTests({
      writeWorkspaceFile: vi.fn().mockReturnValue(d1.promise),
    } as unknown as VerdorClient);

    const ws = useWorkspaceStore.getState;
    ws().syncMarkdownDraftBaseline(rootA, 'note.md', 'v0', 'sha-0');
    ws().updateMarkdownDraft(rootA, 'note.md', 'v1', 'sha-0', 'v0');
    const p1 = ws().saveMarkdownDraft(rootA, 'note.md');
    ws().updateMarkdownDraft(rootA, 'note.md', 'v2', 'sha-0', 'v0');
    d1.resolve({ totalBytes: 2, sha256: 'sha-1' });
    await p1;

    const entry = ws().markdownDrafts[workspaceCacheKey(rootA, 'note.md')];
    expect(entry.saveState).toBe('dirty');
    expect(entry.baseSha256).toBe('sha-1');
    expect(entry.savedContent).toBe('v1');
    expect(entry.draftContent).toBe('v2');
  });

  it('T09 & T10: fsnotify 先于或晚于写盘 RPC 响应到达均不覆盖草稿也不触发冗余重载', async () => {
    const dWrite = deferred<{ totalBytes: number; sha256: string }>();
    const readWorkspaceFile = vi.fn().mockResolvedValue({
      textContent: 'v1',
      binaryData: new Uint8Array(),
      truncated: false,
      isBinary: false,
      detectedMime: 'text/markdown',
      totalBytes: 2,
      sha256: 'sha-1',
    });
    const listDirectory = vi.fn().mockResolvedValue({ entries: [], truncated: false });
    setVerdorClientForTests({
      writeWorkspaceFile: vi.fn().mockReturnValue(dWrite.promise),
      readWorkspaceFile,
      listDirectory,
    } as unknown as VerdorClient);

    const ws = useWorkspaceStore.getState;
    const key = workspaceCacheKey(rootA, 'doc.md');
    useWorkspaceStore.setState({ workspaceRoot: rootA });
    useUiStore.getState().openFileTabInPane(0, rootA, 'doc.md');
    ws().syncMarkdownDraftBaseline(rootA, 'doc.md', 'v0', 'sha-0');
    ws().updateMarkdownDraft(rootA, 'doc.md', 'v1', 'sha-0', 'v0');

    const savePromise = ws().saveMarkdownDraft(rootA, 'doc.md');
    // T09: fsnotify 先于 RPC 响应到达
    ws().invalidateDirectories(rootA, ['']);
    expect(readWorkspaceFile).not.toHaveBeenCalled();

    dWrite.resolve({ totalBytes: 2, sha256: 'sha-1' });
    await savePromise;
    const previewAfterWrite = ws().filePreviewCache[key];
    expect(previewAfterWrite?.sha256).toBe('sha-1');

    // T10: fsnotify 晚于 RPC 响应到达，命中 lastWrittenSha256 保持缓存引用不变
    ws().invalidateDirectories(rootA, ['']);
    await vi.waitFor(() => expect(readWorkspaceFile).toHaveBeenCalledTimes(1));
    expect(ws().filePreviewCache[key]).toBe(previewAfterWrite);
    expect(ws().markdownDrafts[key].saveState).toBe('saved');
  });

  it('T11, T12, T18, T19, T20: 外部冲突、外部删除、多挂载隔离、UNIMPLEMENTED 降级与截断文件写保护', async () => {
    const writeWorkspaceFile = vi.fn();
    const readWorkspaceFile = vi.fn();
    setVerdorClientForTests({ writeWorkspaceFile, readWorkspaceFile } as unknown as VerdorClient);

    const ws = useWorkspaceStore.getState;

    // T18: 同名相对路径 README.md 在 rootA 与 rootB 严格隔离
    ws().syncMarkdownDraftBaseline(rootA, 'README.md', 'A0', 'sha-a0');
    ws().syncMarkdownDraftBaseline(rootB, 'README.md', 'B0', 'sha-b0');
    ws().updateMarkdownDraft(rootA, 'README.md', 'A1', 'sha-a0', 'A0');
    expect(ws().markdownDrafts[workspaceCacheKey(rootA, 'README.md')].saveState).toBe('dirty');
    expect(ws().markdownDrafts[workspaceCacheKey(rootB, 'README.md')].saveState).toBe('saved');

    // T11: 外部修改 dirty 文件进入 conflict 并保留草稿
    readWorkspaceFile.mockResolvedValueOnce({
      textContent: 'A-remote',
      binaryData: new Uint8Array(),
      truncated: false,
      isBinary: false,
      detectedMime: 'text/markdown',
      totalBytes: 8,
      sha256: 'sha-a-remote',
    });
    await ws().readWorkspaceFile(rootA, 'README.md', { force: true });
    const conflictEntry = ws().markdownDrafts[workspaceCacheKey(rootA, 'README.md')];
    expect(conflictEntry.saveState).toBe('conflict');
    expect(conflictEntry.draftContent).toBe('A1');
    expect(conflictEntry.latestRemoteContent).toBe('A-remote');
    expect(conflictEntry.latestRemoteSha256).toBe('sha-a-remote');

    // T12: 外部删除进入 deleted 并保留草稿，支持 createIfMissing 重写恢复
    ws().syncMarkdownDraftBaseline(rootA, 'gone.md', 'G0', 'sha-g0');
    ws().updateMarkdownDraft(rootA, 'gone.md', 'G1', 'sha-g0', 'G0');
    writeWorkspaceFile.mockRejectedValueOnce(new Error('[gRPC NOT_FOUND] file does not exist'));
    const delRes = await ws().saveMarkdownDraft(rootA, 'gone.md');
    expect(delRes.deleted).toBe(true);
    expect(ws().markdownDrafts[workspaceCacheKey(rootA, 'gone.md')].saveState).toBe('deleted');
    expect(ws().markdownDrafts[workspaceCacheKey(rootA, 'gone.md')].draftContent).toBe('G1');

    writeWorkspaceFile.mockResolvedValueOnce({ totalBytes: 2, sha256: 'sha-g1' });
    const recreateRes = await ws().saveMarkdownDraft(rootA, 'gone.md', { createIfMissing: true });
    expect(recreateRes.ok).toBe(true);
    expect(writeWorkspaceFile.mock.calls.at(-1)?.[0]).toMatchObject({
      createIfMissing: true,
      textContent: 'G1',
    });
    expect(writeWorkspaceFile.mock.calls.at(-1)?.[0].expectedSha256).toBeUndefined();

    // T20: 截断或非从 offset=0 载入文件禁止写盘
    ws().syncMarkdownDraftBaseline(rootA, 'big.md', 'partial', 'sha-big', {
      complete: false,
      loadedFromStart: true,
    });
    ws().updateMarkdownDraft(rootA, 'big.md', 'partial-edited', 'sha-big', 'partial');
    const bigRes = await ws().saveMarkdownDraft(rootA, 'big.md');
    expect(bigRes.ok).toBe(false);
    expect(ws().markdownDrafts[workspaceCacheKey(rootA, 'big.md')].saveState).toBe('error');

    // T19: UNIMPLEMENTED 降级并保留草稿
    ws().syncMarkdownDraftBaseline(rootA, 'old.md', 'O0', 'sha-o0');
    ws().updateMarkdownDraft(rootA, 'old.md', 'O1', 'sha-o0', 'O0');
    writeWorkspaceFile.mockRejectedValueOnce(new Error('[gRPC UNIMPLEMENTED] unknown method'));
    const unimplRes = await ws().saveMarkdownDraft(rootA, 'old.md');
    expect(unimplRes.unimplemented).toBe(true);
    expect(ws().supportsFileWriteRpc).toBe(false);
    expect(ws().markdownDrafts[workspaceCacheKey(rootA, 'old.md')].draftContent).toBe('O1');
  });

  it('T05, T06 & T17: 标签切换/关闭/未固定预览替换前异步保存守卫与 PendingReview 精准 ID 清理', async () => {
    const writeWorkspaceFile = vi.fn();
    setVerdorClientForTests({ writeWorkspaceFile } as unknown as VerdorClient);

    const ui = useUiStore.getState;
    const ws = useWorkspaceStore.getState;

    // 打开未固定预览标签 A.md 并输入脏草稿
    ui().openFileTabInPane(0, rootA, 'A.md', { pinned: false });
    ws().syncMarkdownDraftBaseline(rootA, 'A.md', 'a0', 'sha-a0');
    ws().updateMarkdownDraft(rootA, 'A.md', 'a1', 'sha-a0', 'a0');

    // T05: 冲突时阻止未固定预览替换为 B.md，保留 A.md
    writeWorkspaceFile.mockResolvedValueOnce({
      totalBytes: 0,
      sha256: '',
      conflict: true,
      latestTextContent: 'remote-a',
      latestSha256: 'sha-remote-a',
    });
    const openBlocked = await ui().openFileTabGuarded(0, rootA, 'B.md', { pinned: false });
    expect(openBlocked).toBe(false);
    expect(ui().panes[0].selectedItemPath).toBe('A.md');
    expect(ui().panes[0].openFileTabs.map((t) => t.path)).toEqual(['A.md']);

    // T06: 处于 conflict 态时阻止关闭 A.md 标签
    const closeBlocked = await ui().closeFileTabGuarded(0, rootA, 'A.md');
    expect(closeBlocked).toBe(false);
    expect(ui().panes[0].openFileTabs.map((t) => t.path)).toEqual(['A.md']);

    // 采纳远端后重新编辑并成功保存 -> 放行替换与关闭
    ws().acceptMarkdownDraftRemote(rootA, 'A.md');
    ws().updateMarkdownDraft(rootA, 'A.md', 'a2', 'sha-remote-a', 'remote-a');
    writeWorkspaceFile.mockResolvedValueOnce({ totalBytes: 2, sha256: 'sha-a2' });
    const openAllowed = await ui().openFileTabGuarded(0, rootA, 'B.md', { pinned: false });
    expect(openAllowed).toBe(true);
    expect(ui().panes[0].selectedItemPath).toBe('B.md');

    // T17: 共享发送锁与精准 ID 清理（发送期间新增批注不被误删）
    const id1 = ws().addPendingReviewComment({
      filePath: 'A.md',
      startLine: 0,
      endLine: 0,
      anchorKind: 'paragraph',
      startBlock: 1,
      endBlock: 1,
      comment: '第一条',
    });
    ws().setPendingReviewSending(true);
    expect(ws().pendingReviewSending).toBe(true);
    const id2 = ws().addPendingReviewComment({
      filePath: 'B.md',
      startLine: 4,
      endLine: 4,
      comment: '发送期间新增',
    });
    ws().removePendingReviewComments([id1]);
    ws().setPendingReviewSending(false);
    expect(ws().pendingReviewComments.map((c) => c.id)).toEqual([id2]);
  });
});
