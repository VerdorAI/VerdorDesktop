// @vitest-environment node
/**
 * BUG 0174 回归测试：
 * - 文件引用统一直插活跃会话编辑器光标处（行内芯片 + 草稿天然按会话隔离，严禁挂入顶部托盘）；
 * - 历史 SQLite `payload_json` 中的 `kind: 'file'` 遗留项反序列化时自动丢弃；
 * - 代码摘录、审阅批注、欢迎态浏览器标注与插件 `pendingComposeQuote` 会话隔离与持久化。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  deserializeDraftPayloadJson,
  flushPendingDraftPersistence,
  hydrateDraftFromServer,
  loadDraftFromServer,
  readDraft,
  registerActiveInlineChipInserter,
  resetComposerDraftStoreForTests,
  serializeDraftPayloadJson,
  sessionDraftKey,
  setActiveDraftNodeKey,
  welcomeDraftKey,
} from '@/features/composer/composerDraft';
import {
  buildFileInlineChipPayload,
  insertFileReferenceIntoActiveComposer,
} from '@/features/composer/composerFileRef';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import {
  filterComposerQuotesForSession,
  filterPendingReviewsForSession,
  useWorkspaceStore,
} from '@/stores/workspace.store';

function setActiveSession(sessionId: string | null) {
  useSessionStore.setState((prev) => ({
    ...prev,
    activeSessionId: sessionId,
  }));
}

afterEach(() => {
  resetComposerDraftStoreForTests();
  resetVerdorClientForTests();
  useWorkspaceStore.getState().reset();
  usePluginStore.getState().reset();
  useSessionStore.getState().reset();
  useConnectionStore.setState((prev) => ({
    ...prev,
    activeNodeId: null,
  }));
});

describe('BUG 0174 · 文件引用直插行内光标处与输入舱结构化引用会话隔离', () => {
  it('文件引用直插当前会话行内草稿（绝不入队顶部 composerQuotes），多挂载与外部路径规范构造且切会话天然隔离', () => {
    useConnectionStore.setState((prev) => ({ ...prev, activeNodeId: 'node-local' }));
    setActiveSession('sess-a');

    expect(
      insertFileReferenceIntoActiveComposer({ filePath: 'src/app.ts' }),
    ).toBe(true);
    expect(
      insertFileReferenceIntoActiveComposer({
        filePath: 'docs/mockup.png',
        mountAlias: 'VerdorDesktop',
      }),
    ).toBe(true);
    expect(
      insertFileReferenceIntoActiveComposer({
        filePath: '/Users/demo/notes.md',
        isExternal: true,
      }),
    ).toBe(true);

    // 顶部引用队列严禁出现整文件条目
    expect(useWorkspaceStore.getState().composerQuotes).toHaveLength(0);

    const draftA = readDraft(sessionDraftKey('node-local', 'sess-a'));
    expect(draftA.markup).toContain('{{ref:file:src/app.ts|app.ts}}');
    expect(draftA.markup).toContain('{{ref:img:VerdorDesktop/docs/mockup.png|mockup.png}}');
    expect(draftA.markup).toContain('{{ref:file:/Users/demo/notes.md|notes.md}}');

    // 切换到会话 B：会话 A 的行内文件引用绝不粘连至会话 B
    setActiveSession('sess-b');
    expect(readDraft(sessionDraftKey('node-local', 'sess-b')).markup).toBe('');

    // 已挂载实时编辑器插入器时优先回调实时光标插入；若被锁定（blocked）则返回 false 且不篡改草稿
    const received: Array<{ targetKey: string; displayName?: string }> = [];
    const unregisterLive = registerActiveInlineChipInserter(
      sessionDraftKey('node-local', 'sess-b'),
      (payload) => {
        received.push(payload);
        return 'inserted';
      },
    );
    expect(
      insertFileReferenceIntoActiveComposer({ filePath: 'README.md', displayName: '说明文档' }),
    ).toBe(true);
    expect(received).toEqual([{ targetKey: 'file:README.md', displayName: '说明文档' }]);
    unregisterLive();

    const unregisterLocked = registerActiveInlineChipInserter(
      sessionDraftKey('node-local', 'sess-b'),
      () => 'blocked',
    );
    expect(insertFileReferenceIntoActiveComposer({ filePath: 'locked.ts' })).toBe(false);
    expect(readDraft(sessionDraftKey('node-local', 'sess-b')).markup).toBe('');
    unregisterLocked();

    expect(buildFileInlineChipPayload({ filePath: '   ' })).toBeNull();
  });

  it('同项目跨会话切换时，代码摘录与右侧待发审阅批注严格隔离且同路径独立去重', () => {
    setActiveSession('sess-a');
    const ws = useWorkspaceStore.getState();

    ws.enqueueComposerQuote({
      filePath: 'src/app.ts',
      label: 'app.ts:L1-5',
      snippet: 'const a = 1;',
      startLine: 1,
      endLine: 5,
      kind: 'code',
    });
    ws.addPendingReviewComment({
      workspaceRoot: '/repo/demo',
      filePath: 'docs/spec.md',
      startLine: 10,
      endLine: 12,
      comment: '会话 A 的审阅意见',
      anchorKind: 'paragraph',
      startBlock: 2,
      endBlock: 2,
    });

    // 切到同项目会话 B：输入框上方代码摘录与右侧待发审阅均应为空，绝不粘连会话 A 内容
    setActiveSession('sess-b');
    const afterSwitchB = useWorkspaceStore.getState();
    expect(filterComposerQuotesForSession(afterSwitchB.composerQuotes, 'sess-b')).toHaveLength(0);
    expect(filterPendingReviewsForSession(afterSwitchB.pendingReviewComments, 'sess-b')).toHaveLength(0);

    // 在会话 B 引用同一路径代码行不应被会话 A 的去重吞掉
    afterSwitchB.enqueueComposerQuote({
      filePath: 'src/app.ts',
      label: 'app.ts:L1-5',
      snippet: 'const a = 1;',
      startLine: 1,
      endLine: 5,
      kind: 'code',
    });
    const afterAddB = useWorkspaceStore.getState();
    expect(filterComposerQuotesForSession(afterAddB.composerQuotes, 'sess-b')).toHaveLength(1);
    expect(filterComposerQuotesForSession(afterAddB.composerQuotes, 'sess-a')).toHaveLength(1);

    // 按会话清理（如 /clear-draft）仅清空会话 A 引用，不影响会话 B 引用与会话 A 右侧审阅批注
    afterAddB.clearComposerQuotes('sess-a');
    const afterClearA = useWorkspaceStore.getState();
    expect(filterComposerQuotesForSession(afterClearA.composerQuotes, 'sess-a')).toHaveLength(0);
    expect(filterComposerQuotesForSession(afterClearA.composerQuotes, 'sess-b')).toHaveLength(1);
    expect(filterPendingReviewsForSession(afterClearA.pendingReviewComments, 'sess-a')).toHaveLength(1);
  });

  it('欢迎态创建的浏览器元素标注严格绑定欢迎态，绝不泄漏至任何已有会话', () => {
    setActiveSession(null);
    useWorkspaceStore.getState().enqueueComposerQuote({
      kind: 'browser_annotation',
      annotationId: 'ann-1',
      sourceSessionId: '',
      label: '提交按钮',
      url: 'http://localhost:3000',
      title: '本地预览',
      selector: 'button.submit',
      note: '圆角调整为 8px',
      filePath: 'http://localhost:3000',
    });

    const quotes = useWorkspaceStore.getState().composerQuotes;
    expect(filterComposerQuotesForSession(quotes, null)).toHaveLength(1);
    expect(filterComposerQuotesForSession(quotes, '')).toHaveLength(1);
    expect(filterComposerQuotesForSession(quotes, 'sess-real')).toHaveLength(0);
  });

  it('仅含代码摘录或审阅批注（无正文文字与附件）也能经 ComposerDraft.payloadJson 落盘并跨重启无损水合', async () => {
    useConnectionStore.setState((prev) => ({ ...prev, activeNodeId: 'node-local' }));
    setActiveDraftNodeKey('node-local');

    const upsertComposerDraft = vi.fn(
      async (_draft: {
        draftKey: string;
        sessionId: string;
        markup: string;
        payloadJson?: string;
      }) => undefined,
    );
    const deleteComposerDraft = vi.fn(async (_draftKey: string) => undefined);
    setVerdorClientForTests({
      upsertComposerDraft,
      deleteComposerDraft,
    } as unknown as VerdorClient);

    setActiveSession('sess-persist');
    const ws = useWorkspaceStore.getState();
    ws.enqueueComposerQuote({
      filePath: 'README.md',
      startLine: 1,
      endLine: 4,
      snippet: '# README',
      label: 'README.md:L1–L4',
      kind: 'code',
    });
    // 解析中瞬态插件引用不应被序列化落盘
    ws.enqueueComposerQuote({
      kind: 'plugin_mention',
      pluginId: 'demo',
      pluginDisplayName: 'Demo',
      mentionId: 'm-1',
      insertToken: '#demo:1',
      sourceSessionId: 'sess-persist',
      label: '#demo:1',
      title: 'Demo 1',
      previewMarkdown: '',
      resolvedContext: '',
      status: 'resolving',
      filePath: '#demo:1',
    });
    ws.addPendingReviewComment({
      workspaceRoot: '/repo/demo',
      filePath: 'README.md',
      startLine: 5,
      endLine: 6,
      comment: '重启后仍应保留的批注',
    });

    await flushPendingDraftPersistence();
    expect(upsertComposerDraft).toHaveBeenCalledTimes(1);
    const payload = upsertComposerDraft.mock.calls[0]![0];
    expect(payload.draftKey).toBe('session:sess-persist');
    expect(payload.sessionId).toBe('sess-persist');
    expect(payload.markup).toBe('');
    expect(payload.payloadJson).toBeTruthy();

    const parsed = deserializeDraftPayloadJson(payload.payloadJson, 'sess-persist');
    expect(parsed.quotes).toHaveLength(1);
    expect(parsed.quotes[0]?.filePath).toBe('README.md');
    expect(parsed.reviewComments).toHaveLength(1);

    // 模拟重启：清空内存 Store 与草稿缓存，通过服务端快照水合恢复
    resetComposerDraftStoreForTests();
    useWorkspaceStore.getState().reset();
    expect(useWorkspaceStore.getState().composerQuotes).toHaveLength(0);

    const hydrated = hydrateDraftFromServer(sessionDraftKey('node-local', 'sess-persist'), {
      draftKey: 'session:sess-persist',
      sessionId: 'sess-persist',
      markup: '',
      attachments: [],
      payloadJson: payload.payloadJson ?? '',
      updatedUnixMs: String(Date.now()),
    });
    expect(hydrated).toBe(true);
    expect(
      filterComposerQuotesForSession(useWorkspaceStore.getState().composerQuotes, 'sess-persist'),
    ).toHaveLength(1);
    expect(
      filterPendingReviewsForSession(
        useWorkspaceStore.getState().pendingReviewComments,
        'sess-persist',
      ),
    ).toHaveLength(1);
    expect(
      filterComposerQuotesForSession(useWorkspaceStore.getState().composerQuotes, 'sess-other'),
    ).toHaveLength(0);
  });

  it('plugin.store 异步返回的 pendingComposeQuote 绑定发起时的会话，切会话后绝不串写', async () => {
    let resolveRpc: ((val: { ok: boolean; composeQuote: string }) => void) | null = null;
    setVerdorClientForTests({
      invokePluginSlashCommand: vi.fn(
        () =>
          new Promise((resolve) => {
            resolveRpc = resolve;
          }),
      ),
    } as unknown as VerdorClient);

    setActiveSession('sess-origin');
    const promise = usePluginStore.getState().invokePluginSlashCommand({
      pluginId: 'github',
      command: 'pr',
      arguments: '',
      workspaceRoot: '/repo',
      sessionId: 'sess-origin',
    });

    setActiveSession('sess-other');
    resolveRpc!({ ok: true, composeQuote: 'PR #42 上下文' });
    await promise;

    expect(usePluginStore.getState().pendingComposeQuote).toEqual({
      text: 'PR #42 上下文',
      sessionId: 'sess-origin',
    });
  });

  it('断连 reset() 后重连水合自愈本地引用，历史 kind:file 遗留载荷丢弃，多图超 6 MiB 自动降级', async () => {
    useConnectionStore.setState((prev) => ({ ...prev, activeNodeId: 'node-local' }));
    setActiveDraftNodeKey('node-local');

    setActiveSession('sess-reconn');
    const ws = useWorkspaceStore.getState();
    ws.enqueueComposerQuote({
      filePath: 'src/main.ts',
      startLine: 1,
      endLine: 3,
      snippet: 'export const ok = true;',
      label: 'main.ts:L1–L3',
      kind: 'code',
    });
    setActiveSession(null);
    ws.enqueueComposerQuote({
      kind: 'browser_annotation',
      annotationId: 'ann-welcome',
      sourceSessionId: '',
      label: '顶部按钮',
      url: 'http://localhost:3000',
      title: '预览',
      selector: 'button.top',
      note: '间距微调',
      filePath: 'http://localhost:3000',
    });

    useWorkspaceStore.getState().reset();
    expect(hydrateDraftFromServer(sessionDraftKey('node-local', 'sess-reconn'), null)).toBe(false);
    expect(
      filterComposerQuotesForSession(useWorkspaceStore.getState().composerQuotes, 'sess-reconn'),
    ).toHaveLength(1);
    expect(await loadDraftFromServer(welcomeDraftKey('node-local'))).toBe(false);
    expect(filterComposerQuotesForSession(useWorkspaceStore.getState().composerQuotes, '')).toHaveLength(1);

    // 超 6 MiB 标注截图自动剥离降级
    const chunk = `data:image/png;base64,${'B'.repeat(900_000)}`;
    const manyAnnotations = Array.from({ length: 8 }, (_, idx) => ({
      id: `q-ann-${idx}`,
      kind: 'browser_annotation' as const,
      annotationId: `ann-${idx}`,
      sourceSessionId: 'sess-budget',
      label: `元素 ${idx}`,
      url: 'http://localhost:3000',
      title: '测试页',
      selector: `#el-${idx}`,
      note: `修改建议 ${idx}`,
      elementSnapshotDataUrl: chunk,
      filePath: 'http://localhost:3000',
    }));
    const serialized = serializeDraftPayloadJson(manyAnnotations, []);
    expect(serialized.length).toBeLessThan(6 * 1024 * 1024);
    expect(serialized).not.toContain('elementSnapshotDataUrl');

    // 历史落盘的 kind: 'file' 顶部文件芯片必须被反序列化器直接丢弃，绝不复活到顶部
    const legacyPayload = JSON.stringify({
      v: 1,
      quotes: [
        { id: 'legacy-file-1', kind: 'file', filePath: 'README.md', label: '@README.md' },
        {
          id: 'q-rev',
          kind: 'review_comments',
          filePath: 'docs/a.md',
          label: '审阅意见 · 1 条',
          snippet: '...',
          sourceSessionId: 'sess-stale',
          reviewIds: ['r-ok'],
          reviewItems: [
            {
              id: 'r-ok',
              sessionId: 'sess-stale',
              filePath: 'docs/a.md',
              startLine: 'bad-num',
              endLine: 'bad-num',
              comment: '保留的有效审阅',
            },
          ],
        },
      ],
    });
    const parsed = deserializeDraftPayloadJson(legacyPayload, 'sess-fresh');
    expect(parsed.quotes).toHaveLength(1);
    expect(parsed.quotes[0]?.id).toBe('q-rev');
    expect(parsed.quotes[0]?.sourceSessionId).toBe('sess-fresh');
    expect(parsed.quotes[0]?.kind === 'review_comments' ? parsed.quotes[0].reviewItems[0]?.sessionId : '').toBe('sess-fresh');
  });
});
