import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import {
  consumeDraft,
  readDraft,
  releaseDraftFilesPreviewUrls,
  restoreDraftIfEmpty,
  sessionDraftKey,
  updateDraft,
  useComposerDraft,
  welcomeDraftKey,
} from '@/features/composer/composerDraft';
import { useComposerSubmit } from '@/features/composer/useComposerSubmit';
import { useSessionStore } from '@/stores/session.store';

const send = vi.hoisted(() => vi.fn());
vi.mock('@/stores/session.store', async (load) => {
  const actual = await load<typeof import('@/stores/session.store')>();
  const select = (selector: (state: ReturnType<typeof useSessionStore.getState>) => unknown) =>
    selector({ ...actual.useSessionStore.getState(), sendCommand: send });
  return { ...actual, useSessionStore: Object.assign(select, actual.useSessionStore) };
});

const a = sessionDraftKey('node', 'a');
const b = sessionDraftKey('node', 'b');
const welcome = welcomeDraftKey('node');
const remoteWelcome = welcomeDraftKey('remote');
const keys = [a, b, welcome, remoteWelcome, sessionDraftKey('remote', 'a')];

function image(byte: number) {
  const name = `${byte}.png`;
  return {
    id: name, kind: 'image' as const, name, sizeLabel: '1 B', previewUrl: `blob:${byte}`,
    file: new File([Uint8Array.of(byte)], name, { type: 'image/png' }),
  };
}

function composer(key: string, id: string | null, current = () => true) {
  let submit!: ReturnType<typeof useComposerSubmit>['handleSubmit'];
  const firstTurn = vi.fn(async () => 'sent' as const);
  function Harness() {
    const snapshot = useComposerDraft(key);
    submit = useComposerSubmit({
      draftMarkup: snapshot.markup, externalFiles: snapshot.files,
      effectiveSessionId: id, effectiveWorkspaceRoot: '/repo', effectiveHarnessKind: 'HARNESS_KIND_BAMBOO',
      capabilitySummary: evaluateHarnessCapabilities(null), isTurnRunning: false,
      isDraftCurrent: () => current() && readDraft(key) === snapshot,
      setDraftWithSync: (markup) => updateDraft(key, { markup }),
      onClearExternalFiles: () => consumeDraft(key, snapshot),
      onOptimisticConsumeDraft: () => consumeDraft(key, snapshot, { keepPreviewUrls: true }),
      onFinalizeSubmittedDraft: (files) => releaseDraftFilesPreviewUrls(key, files),
      onRestoreSubmittedDraft: (backup) => restoreDraftIfEmpty(key, backup),
      closePopovers: vi.fn(), onSubmitDraft: firstTurn,
    }).handleSubmit;
    return <span>{snapshot.markup}:{snapshot.files.map((file) => file.name).join(',')}</span>;
  }
  const html = renderToStaticMarkup(<Harness />);
  return { submit, html, firstTurn };
}

afterEach(() => {
  for (const key of keys) consumeDraft(key, readDraft(key));
  send.mockReset();
  vi.restoreAllMocks();
});

describe('0073 / 0084 · 窗口内未发送草稿隔离与欢迎态整体保留', () => {
  it('正式会话按节点与会话隔离，欢迎态按节点统一整体保留且首帧恢复原始文件与顺序', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const files = [image(1), { ...image(2), kind: 'file' as const, name: 'notes.txt', previewUrl: undefined }];
    updateDraft(a, { markup: '正文', files });
    for (const key of keys.slice(1)) expect(composer(key, null).html).toBe('<span>:</span>');
    updateDraft(welcome, { markup: '虚拟工作区已输入正文', files: [image(3)] });
    // 同节点新建对话统一复用同一个整体草稿键，变更虚拟工作区选中项目不会切槽位导致文本消失。
    expect(readDraft(welcomeDraftKey('node'))).toBe(readDraft(welcome));
    expect(composer(welcome, null).html).toContain('虚拟工作区已输入正文:3.png');
    expect(composer(remoteWelcome, null).html).toBe('<span>:</span>');
    expect(composer(a, 'a').html).toContain('正文:1.png,notes.txt');
    expect(readDraft(a).files[0].file).toBe(files[0].file);
    expect(revoke).not.toHaveBeenCalled();
    updateDraft(a, { files: files.slice(1) });
    expect(revoke.mock.calls).toEqual([['blob:1']]);
  });

  it('实际发送图文和欢迎页纯图时仅携带所属文件字节', async () => {
    updateDraft(a, { markup: 'hello', files: [image(1)] });
    updateDraft(welcome, { files: [image(2)] });
    expect(await composer(a, 'a').submit()).toBe('sent');
    expect(send.mock.calls[0][0]).toMatchObject({
      sessionId: 'a',
      clientCmdId: expect.any(String),
      deliverTurn: {
        intent: 'DELIVERY_INTENT_AUTO',
        content: {
          prompt: 'hello',
          attachments: [{ name: '1.png', data: Uint8Array.of(1) }],
        },
      },
    });
    expect(readDraft(a)).toEqual({ markup: '', files: [] });
    const next = composer(welcome, null);
    expect(await next.submit()).toBe('sent');
    expect(next.firstTurn).toHaveBeenCalledWith(expect.objectContaining({
      attachments: [expect.objectContaining({ name: '2.png', data: Uint8Array.of(2) })],
    }));
  });

  it('读取时切走或删除附件即跳过旧提交，快速切回也不复活', async () => {
    updateDraft(a, { files: [image(1)] });
    let mounted = true;
    const pending = composer(a, 'a', () => mounted).submit();
    mounted = false;
    composer(b, 'b');
    expect(composer(a, 'a').html).toContain('1.png');
    expect(await pending).toBe('skipped');
    const deleted = composer(a, 'a').submit();
    updateDraft(a, { files: [] });
    expect(await deleted).toBe('skipped');
    expect(send).not.toHaveBeenCalled();
  });

  it('异步乐观发送失败无损恢复图文；迟到的成功回执只释放已发送附件且不覆写新输入', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const old = image(1);
    updateDraft(a, { markup: 'old', files: [old] });
    updateDraft(b, { files: [image(2)] });
    send.mockRejectedValueOnce(new Error('offline'));
    expect(await composer(a, 'a').submit()).toBe('sent');
    // 0ms 乐观消费草稿，但预览 URL 延后保留直至后台结果落定
    expect(readDraft(a)).toEqual({ markup: '', files: [] });
    expect(revoke).not.toHaveBeenCalled();
    // 后台异步失败且对账确认未落库：自动无损恢复原图文，预览 URL 依然完好
    await vi.waitFor(() => {
      expect(readDraft(a).markup).toBe('old');
      expect(readDraft(a).files).toEqual([old]);
    });
    expect(revoke).not.toHaveBeenCalled();

    let resolveSecond!: (ack: unknown) => void;
    send.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSecond = resolve;
        }),
    );
    expect(await composer(a, 'a').submit()).toBe('sent');
    // 后台发送期间用户在清空后的输入框写入新图文，迟到的成功回执绝不覆写，且只释放旧附件 blob:1
    updateDraft(a, { markup: 'new', files: [image(3)] });
    resolveSecond({ status: 'COMMAND_ACK_STATUS_ACCEPTED', disposition: 'DELIVERY_DISPOSITION_STARTED' });
    await vi.waitFor(() => {
      expect(revoke.mock.calls).toEqual([['blob:1']]);
    });
    expect(composer(a, 'a').html).toContain('new:3.png');
    expect(composer(b, 'b').html).toContain('2.png');
  });

  it('/clear-draft 仅删除当前草稿，重复清理不重复释放', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    updateDraft(a, { markup: '/clear-draft', files: [image(1)] });
    updateDraft(b, { files: [image(2)] });
    const snapshot = readDraft(a);
    expect(await composer(a, 'a').submit()).toBe('sent');
    consumeDraft(a, snapshot);
    expect(revoke.mock.calls).toEqual([['blob:1']]);
    expect(readDraft(b).files).toHaveLength(1);
    expect(send).not.toHaveBeenCalled();
  });
});
