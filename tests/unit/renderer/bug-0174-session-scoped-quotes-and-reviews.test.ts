// @vitest-environment node
/**
 * BUG 0174 回归测试：`@` 文件引用、代码/审阅引用芯片、欢迎态浏览器标注、右侧待发审阅批注、
 * `ComposerDraft.payloadJson` 同库持久化水合以及插件 `pendingComposeQuote` 会话隔离。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  deserializeDraftPayloadJson,
  flushPendingDraftPersistence,
  hydrateDraftFromServer,
  loadDraftFromServer,
  readDraft,
  resetComposerDraftStoreForTests,
  serializeDraftPayloadJson,
  sessionDraftKey,
  setActiveDraftNodeKey,
  welcomeDraftKey,
} from '@/features/composer/composerDraft';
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

describe('BUG 0174 · 输入舱引用与待发送审阅意见会话级隔离与持久化', () => {
  it('同项目跨会话切换时，@文件引用、代码引用与右侧待发审阅批注严格隔离且同路径独立去重', () => {
    setActiveSession('sess-a');
    const ws = useWorkspaceStore.getState();

    ws.enqueueComposerQuote({ filePath: 'src/app.ts', label: 'app.ts', kind: 'file' });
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

    // 切到同项目会话 B：输入框上方与右侧待发审阅均应为空，绝不粘连会话 A 内容
    setActiveSession('sess-b');
    const afterSwitchB = useWorkspaceStore.getState();
    expect(filterComposerQuotesForSession(afterSwitchB.composerQuotes, 'sess-b')).toHaveLength(0);
    expect(filterPendingReviewsForSession(afterSwitchB.pendingReviewComments, 'sess-b')).toHaveLength(0);

    // 在会话 B 引用同一路径 `src/app.ts` 不应被会话 A 的去重吞掉
    afterSwitchB.enqueueComposerQuote({ filePath: 'src/app.ts', label: 'app.ts', kind: 'file' });
    const afterAddB = useWorkspaceStore.getState();
    expect(filterComposerQuotesForSession(afterAddB.composerQuotes, 'sess-b')).toHaveLength(1);
    expect(filterComposerQuotesForSession(afterAddB.composerQuotes, 'sess-a')).toHaveLength(2);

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

  it('仅含引用或审阅批注（无正文文字与附件）也能经 ComposerDraft.payloadJson 落盘并跨重启无损水合', async () => {
    useConnectionStore.setState((prev) => ({
      ...prev,
      activeNodeId: 'node-local',
    }));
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
    ws.enqueueComposerQuote({ filePath: 'README.md', label: 'README.md', kind: 'file' });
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
    expect(parsed.reviewComments[0]?.comment).toBe('重启后仍应保留的批注');

    // 模拟重启：清空内存 Store 与草稿缓存，通过服务端快照水合恢复
    resetComposerDraftStoreForTests();
    useWorkspaceStore.getState().reset();
    expect(useWorkspaceStore.getState().composerQuotes).toHaveLength(0);
    expect(useWorkspaceStore.getState().pendingReviewComments).toHaveLength(0);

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

    // 确认超大截图 Data URL 落盘时自动裁剪避免撑爆 8 MiB 限制
    const hugePayload = serializeDraftPayloadJson(
      [
        {
          id: 'q-big',
          kind: 'browser_annotation',
          annotationId: 'ann-big',
          sourceSessionId: 'sess-persist',
          label: '大图',
          url: 'http://localhost',
          title: 't',
          selector: '#a',
          note: 'n',
          elementSnapshotDataUrl: `data:image/png;base64,${'A'.repeat(1_200_000)}`,
          filePath: 'http://localhost',
        },
      ],
      [],
    );
    expect(hugePayload).not.toContain('elementSnapshotDataUrl');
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

    // RPC 飞行期间用户切换到会话 B
    setActiveSession('sess-other');
    resolveRpc!({ ok: true, composeQuote: 'PR #42 上下文' });
    await promise;

    const pending = usePluginStore.getState().pendingComposeQuote;
    expect(pending).toEqual({
      text: 'PR #42 上下文',
      sessionId: 'sess-origin',
    });
    expect(pending?.sessionId).not.toBe('sess-other');
  });

  it('断连 workspace.store.reset() 后重连水合可自愈本地引用与审阅批注，且相同载荷不反复递增 hydratedVersion', async () => {
    useConnectionStore.setState((prev) => ({ ...prev, activeNodeId: 'node-local' }));
    setActiveDraftNodeKey('node-local');

    // 1. 本地已有编辑（localMutationVersion > 0）后遭遇断连 reset()
    setActiveSession('sess-reconn');
    const ws = useWorkspaceStore.getState();
    ws.enqueueComposerQuote({ filePath: 'src/main.ts', label: 'main.ts', kind: 'file' });
    ws.addPendingReviewComment({
      workspaceRoot: '/repo',
      filePath: 'src/main.ts',
      startLine: 8,
      endLine: 10,
      comment: '断连前尚未落盘的批注',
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

    // 模拟断连重置 workspace.store（composerDraft 内存保留本窗口草稿）
    useWorkspaceStore.getState().reset();
    expect(useWorkspaceStore.getState().composerQuotes).toHaveLength(0);
    expect(useWorkspaceStore.getState().pendingReviewComments).toHaveLength(0);

    // 重连触发 hydrateDraftFromServer / loadDraftFromServer：即便服务端快照为空也从本地草稿幂等自愈
    const sessionKey = sessionDraftKey('node-local', 'sess-reconn');
    expect(hydrateDraftFromServer(sessionKey, null)).toBe(false);
    expect(
      filterComposerQuotesForSession(useWorkspaceStore.getState().composerQuotes, 'sess-reconn'),
    ).toHaveLength(1);
    expect(
      filterPendingReviewsForSession(useWorkspaceStore.getState().pendingReviewComments, 'sess-reconn'),
    ).toHaveLength(1);

    expect(await loadDraftFromServer(welcomeDraftKey('node-local'))).toBe(false);
    expect(filterComposerQuotesForSession(useWorkspaceStore.getState().composerQuotes, '')).toHaveLength(1);

    // 2. 服务端首次水合后重复收到相同快照：不递增 hydratedVersion，但若期间发生 reset() 仍自愈回填
    resetComposerDraftStoreForTests();
    useWorkspaceStore.getState().reset();
    const serverPayload = serializeDraftPayloadJson(
      [{ id: 'q-srv-1', kind: 'file', filePath: 'README.md', label: 'README.md', sourceSessionId: 'sess-idem' }],
      [],
    );
    const idemKey = sessionDraftKey('node-local', 'sess-idem');
    const serverDraft = {
      draftKey: 'session:sess-idem',
      sessionId: 'sess-idem',
      markup: '',
      attachments: [],
      payloadJson: serverPayload,
      updatedUnixMs: String(Date.now()),
    };
    expect(hydrateDraftFromServer(idemKey, serverDraft)).toBe(true);
    const v1 = readDraft(idemKey).hydratedVersion;
    expect(hydrateDraftFromServer(idemKey, serverDraft)).toBe(false);
    expect(readDraft(idemKey).hydratedVersion).toBe(v1);

    useWorkspaceStore.getState().reset();
    expect(hydrateDraftFromServer(idemKey, serverDraft)).toBe(false);
    expect(readDraft(idemKey).hydratedVersion).toBe(v1);
    expect(
      filterComposerQuotesForSession(useWorkspaceStore.getState().composerQuotes, 'sess-idem'),
    ).toHaveLength(1);
  });

  it('多张标注截图叠加超 6 MiB 整包预算时自动剥离截图降级，反序列化严格校验并归一化嵌套 reviewItems.sessionId', () => {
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
    const decodedBudget = deserializeDraftPayloadJson(serialized, 'sess-budget');
    expect(decodedBudget.quotes).toHaveLength(8);

    const dirtyPayload = JSON.stringify({
      v: 1,
      quotes: [
        { id: 'bad-no-label', kind: 'file', filePath: 'a.ts' },
        {
          id: 'q-rev',
          kind: 'code',
          filePath: 'docs/a.md',
          label: '审阅意见 · 2 条',
          snippet: '...',
          sourceSessionId: 'sess-stale',
          reviewItems: [
            {
              id: 'r-ok',
              sessionId: 'sess-stale',
              filePath: 'docs/a.md',
              startLine: 'bad-num',
              endLine: 'bad-num',
              comment: '保留的有效审阅',
            },
            {
              id: 'r-empty',
              sessionId: 'sess-stale',
              filePath: 'docs/a.md',
              startLine: 1,
              endLine: 1,
              comment: '   ',
            },
          ],
        },
      ],
    });

    const parsed = deserializeDraftPayloadJson(dirtyPayload, 'sess-fresh');
    expect(parsed.quotes).toHaveLength(1);
    const quote = parsed.quotes[0];
    expect(quote?.sourceSessionId).toBe('sess-fresh');
    expect(quote?.kind === 'code' ? quote.reviewItems : []).toHaveLength(1);
    const firstNested = quote?.kind === 'code' ? quote.reviewItems?.[0] : undefined;
    expect(firstNested?.sessionId).toBe('sess-fresh');
    expect(firstNested?.startLine).toBe(0);
    expect(firstNested?.endLine).toBe(0);
  });
});
