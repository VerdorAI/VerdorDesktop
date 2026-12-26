import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deserializeStructuredIpcError,
  normalizePluginInfo,
  serializeStructuredIpcError,
  type ErrorWithStructuredInfo,
} from '@shared/types/index';
import {
  ensureLiveAttachmentPreviewUrl,
  isPreviewUrlRevoked,
  readDraft,
  resetComposerDraftStoreForTests,
  sessionDraftKey,
  updateDraft,
} from '@/features/composer/composerDraft';
import { presentError } from '@/lib/presentError';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { addWorkspaceToSessionViaConnect } from '@/platform/web/service-rpc';
import { useMarketStore } from '@/stores/market.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { createDefaultPane, useUiStore } from '@/stores/ui.store';

beforeEach(() => {
  resetVerdorClientForTests();
  resetComposerDraftStoreForTests();
  useMarketStore.getState().reset();
  usePluginStore.getState().reset();
  useSessionStore.getState().reset();
  useUiStore.setState({
    rightSidePluginSlots: {},
    panes: [createDefaultPane([], null), createDefaultPane([], null)],
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('BUG 0168 / DSK-05 / DSK-07 · 市场结构化 404 透传、草稿 blob 裂图修复与慢插件动作守卫', () => {
  it('[BUG 0168] 插件市场远程下载 404 结构化错误经 IPC 往返与 MarketStore 保留精准原因码与无裸 URL 文案', async () => {
    const rawErr = new Error(
      '[gRPC NOT_FOUND] HTTP 404 fetching https://releases.example.com/secret/pkg.tar.gz',
    ) as ErrorWithStructuredInfo;
    rawErr.grpcCode = 5;
    rawErr.errorReason = 'MARKET_ARTIFACT_NOT_FOUND';
    rawErr.errorMetadata = { listingId: 'verdor-diagram', version: '1.2.0' };

    const ipcSerialized = serializeStructuredIpcError(rawErr);
    const ipcRestored = deserializeStructuredIpcError(new Error(ipcSerialized.message));

    setVerdorClientForTests({
      inspectMarketItem: vi.fn(async () => {
        throw ipcRestored;
      }),
    } as never);

    const outcome = await useMarketStore
      .getState()
      .quickInstallItem('official', 'verdor-diagram');
    expect(outcome.ok).toBe(false);
    const inspectError = useMarketStore.getState().inspectError;
    expect(inspectError).toBeInstanceOf(Error);
    const presented = presentError(outcome.errorCause ?? inspectError);
    expect(presented.reason).toBe('MARKET_ARTIFACT_NOT_FOUND');
    expect(presented.message).not.toContain('https://');
    expect(presented.message).not.toContain('暂时无法连接');
  });

  it('[DSK-05] 草稿图片移除触发 revokeObjectURL 后再恢复时，自动重生有效 blob 预览 URL', () => {
    let seq = 0;
    const revoked: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:verdor-test/${++seq}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u: string) => {
      revoked.push(u);
    });

    const key = sessionDraftKey('local', 'sess-draft-1');
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'shot.png', { type: 'image/png' });
    const att = {
      id: 'att-1',
      kind: 'image' as const,
      name: 'shot.png',
      sizeLabel: '4 B',
      previewUrl: URL.createObjectURL(file),
      file,
    };
    updateDraft(key, { files: [att] });
    expect(att.previewUrl).toBe('blob:verdor-test/1');

    updateDraft(key, { files: [] });
    expect(revoked).toContain('blob:verdor-test/1');
    expect(isPreviewUrlRevoked('blob:verdor-test/1')).toBe(true);

    const restored = ensureLiveAttachmentPreviewUrl(att);
    updateDraft(key, { files: [restored] });
    expect(readDraft(key).files[0]?.previewUrl).toBe('blob:verdor-test/2');
  });

  it('[DSK-07] 慢 invokePluginAction 返回前已切换会话时抑制前台 UI 副作用，且 Web 空 mounts 归一化为 []', async () => {
    let resolveAction!: (val: unknown) => void;
    const samplePlugin = normalizePluginInfo({
      pluginId: 'demo-p',
      displayName: 'Demo',
      state: 'ready',
      trusted: true,
      enabled: true,
      abilitiesProvides: ['ui.right_side@v1'],
      permissions: ['ui:open_tab'],
      grantedPermissions: ['ui:open_tab'],
      rightSide: { register: true, title: 'Demo', sheetEnabled: true, sheetPolicy: 'manual' },
    });
    setVerdorClientForTests({
      listPlugins: vi.fn(async () => ({
        plugins: [samplePlugin],
        pluginsEnabled: true,
        unimplemented: false,
      })),
      invokePluginAction: vi.fn(() => new Promise((r) => { resolveAction = r; })),
    } as never);

    await usePluginStore.getState().refreshPlugins();
    useSessionStore.setState({ activeSessionId: 'sess-origin' });

    const actionPromise = usePluginStore.getState().invokePluginAction({
      pluginId: 'demo-p',
      sessionId: 'sess-origin',
      actionId: 'open-detail',
    });
    useSessionStore.setState({ activeSessionId: 'sess-other' });
    resolveAction({
      ok: true,
      patches: [],
      openSheet: true,
      closeSheet: false,
      focusItemId: 'detail',
      errorMessage: '',
    });
    await actionPromise;
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          project: { projectId: 'p-web-1', projectHash: 'h1', displayName: 'WebProj' },
          addedRepoIds: ['r1'],
        }),
      })),
    );
    const webRes = await addWorkspaceToSessionViaConnect(
      { baseUrl: 'https://node.example.com', bearerToken: null },
      {
        sessionId: 'sess-1',
        expectedProjectId: 'p-web-1',
        workspaceId: 'ws-1',
        expectedRevision: '1',
      },
    );
    expect(Array.isArray(webRes.project.mounts)).toBe(true);
    expect(webRes.project.mounts).toEqual([]);
  });
});
