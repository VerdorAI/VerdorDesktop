import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { applySessionFrame, createEmptySessionViewState, hydrateSessionSnapshot } from '@/entities/timeline';
import { MessageTurn } from '@/features/chat-timeline/MessageTurn';
import { prepareExternalAttachmentsForSubmit } from '@/features/composer/attachmentTransfer';
import type { ExternalAttachmentItem } from '@/features/composer/ComposerAttachments';
import { useUiStore } from '@/stores/ui.store';
import { EXTERNAL_WORKSPACE_ROOT, useWorkspaceStore } from '@/stores/workspace.store';

function makeFile(name: string, content: Uint8Array | string, type: string): File {
  const part: BlobPart =
    typeof content === 'string' ? content : Uint8Array.from(content);
  return new File([part], name, { type });
}

describe('BUG 0014 · 外部附件分流与用户消息气泡渲染', () => {
  it('按载体类型分流：工作区内文件走 mention，内存图片走 IMAGE，本地压缩包走 FILE_LINK（零拷贝）', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const externalFiles: ExternalAttachmentItem[] = [
      {
        id: 'att-1',
        kind: 'image',
        name: 'screenshot.png',
        sizeLabel: '8 B',
        file: makeFile('screenshot.png', pngBytes, 'image/png'),
      },
      {
        id: 'att-2',
        kind: 'file',
        name: 'README.md',
        sizeLabel: '12 B',
        localPath: '/workspace/demo/docs/README.md',
        isWorkspaceFile: true,
        file: makeFile('README.md', '# hello world', 'text/markdown'),
      },
      {
        id: 'att-3',
        kind: 'file',
        name: 'logs.zip',
        sizeLabel: '4.2 MB',
        localPath: '/Users/demo/Downloads/logs.zip',
        file: makeFile('logs.zip', 'PK', 'application/zip'),
      },
    ];

    const res = await prepareExternalAttachmentsForSubmit({
      externalFiles,
      workspaceRoot: '/workspace/demo',
      supportsMultimodalImage: true,
      isLocalDaemon: true,
    });

    expect(res.error).toBeUndefined();
    expect(res.mentions).toEqual(['docs/README.md']);
    expect(res.attachments).toHaveLength(2);
    expect(res.attachments[0]).toMatchObject({
      name: 'screenshot.png',
      mimeType: 'image/png',
      kind: 'ATTACHMENT_KIND_IMAGE',
      sizeBytes: pngBytes.byteLength,
    });
    expect(res.attachments[0].data).toEqual(pngBytes);
    expect(res.attachments[1]).toEqual({
      name: 'logs.zip',
      mimeType: 'application/zip',
      kind: 'ATTACHMENT_KIND_FILE_LINK',
      localPath: '/Users/demo/Downloads/logs.zip',
      sizeBytes: 2,
    });
    expect(res.attachments[1].data).toBeUndefined();
  });

  it('远端模式禁止内联上传压缩包并诚实报错；不支持多模态引擎下纯内存截图阻断、本地图片降级路径', async () => {
    const zipOnly: ExternalAttachmentItem[] = [
      {
        id: 'zip-1',
        kind: 'file',
        name: 'backup.zip',
        sizeLabel: '2 MB',
        file: makeFile('backup.zip', 'PK', 'application/zip'),
      },
    ];
    const remoteZipRes = await prepareExternalAttachmentsForSubmit({
      externalFiles: zipOnly,
      workspaceRoot: '/workspace/demo',
      supportsMultimodalImage: true,
      isLocalDaemon: false,
    });
    expect(remoteZipRes.error).toContain('压缩包');

    const memImgRes = await prepareExternalAttachmentsForSubmit({
      externalFiles: [
        {
          id: 'img-1',
          kind: 'image',
          name: 'clip.png',
          sizeLabel: '8 B',
          file: makeFile('clip.png', new Uint8Array([1, 2, 3]), 'image/png'),
        },
      ],
      workspaceRoot: '/workspace/demo',
      supportsMultimodalImage: false,
      isLocalDaemon: true,
    });
    expect(memImgRes.error).toContain('不支持多模态图片');

    const localImgRes = await prepareExternalAttachmentsForSubmit({
      externalFiles: [
        {
          id: 'img-2',
          kind: 'image',
          name: 'diagram.png',
          sizeLabel: '8 B',
          localPath: '/Users/demo/Desktop/diagram.png',
          file: makeFile('diagram.png', new Uint8Array([1, 2, 3]), 'image/png'),
        },
      ],
      workspaceRoot: '/workspace/demo',
      supportsMultimodalImage: false,
      isLocalDaemon: true,
    });
    expect(localImgRes.error).toBeUndefined();
    expect(localImgRes.warnings).toHaveLength(1);
    expect(localImgRes.attachments[0]?.kind).toBe('ATTACHMENT_KIND_FILE_LINK');
  });

  it('时间线实时帧与快照水合均保留用户消息附件并在气泡中渲染缩略图与文件芯片', () => {
    const thumb = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const liveView = applySessionFrame(createEmptySessionViewState(), {
      sessionId: 'sess-1',
      seq: '1',
      timestampUnixMs: '1700000000000',
      turnId: 'turn-1',
      event: 'userTurnCommitted',
      userTurnCommitted: {
        messageId: 'msg-1',
        clientCmdId: 'cmd-1',
        clientId: 'desktop',
        prompt: '',
        mentions: [],
        attachments: [
          {
            name: 'paste.png',
            mimeType: 'image/png',
            kind: 'ATTACHMENT_KIND_IMAGE',
            localPath: '/tmp/paste.png',
            sizeBytes: '4',
            thumbnailData: Buffer.from(thumb),
          },
          {
            name: 'release.zip',
            mimeType: 'application/zip',
            kind: 'ATTACHMENT_KIND_FILE_LINK',
            localPath: '/Users/demo/release.zip',
            sizeBytes: '1048576',
            thumbnailData: Buffer.alloc(0),
          },
        ],
      },
    } as never);

    expect(liveView.activeTurn?.items).toHaveLength(1);
    const liveTurn = liveView.activeTurn!;
    const html = renderToStaticMarkup(React.createElement(MessageTurn, { turn: liveTurn }));
    expect(html).toContain('data-slot="user-message-attachments"');
    expect(html).toContain('paste.png');
    expect(html).toContain('data:image/png;base64,');
    expect(html).toContain('release.zip');
    expect(html).toContain('本地路径');

    const hydrated = hydrateSessionSnapshot({
      session: {
        sessionId: 'sess-1',
        title: 'paste.png',
        workspaceRoot: '/workspace/demo',
        effectiveCwd: '/workspace/demo',
        worktreePath: '',
        worktreeBranch: '',
        harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
        harnessCapabilities: null,
        externalSessionId: '',
        instructionMeta: null,
        latestSeq: '1',
        activeTurnId: '',
        turnStatus: 'TURN_STATUS_COMPLETED',
        createdUnixMs: '1700000000000',
        updatedUnixMs: '1700000000000',
        modelProvider: '',
        modelId: '',
        undoCount: 0,
        projectId: '',
        projectHash: '',
        mountedRepos: [],
        parentSessionId: '',
        subsessionDepth: 0,
        subsessionState: '',
        spawnPurpose: '',
        configOptions: [],
        tags: [],
        lastReadSeq: '1',
        pendingContextDeltaCount: 0,
        pinned: false,
      },
      latestSeq: '1',
      messages: [
        {
          messageId: 'msg-1',
          sessionId: 'sess-1',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_USER',
          blocks: [
            {
              block: 'attachment',
              attachment: {
                name: 'paste.png',
                mimeType: 'image/png',
                kind: 'ATTACHMENT_KIND_IMAGE',
                localPath: '/tmp/paste.png',
                sizeBytes: '4',
                thumbnailData: Buffer.from(thumb),
              },
            },
          ],
          seq: '1',
          createdUnixMs: '1700000000000',
        },
      ],
      pendingApprovals: [],
      recentEvents: [],
      hasMoreMessages: false,
      oldestMessageSeq: '1',
    } as never);

    expect(hydrated.committedTurns).toHaveLength(1);
    const firstItem = hydrated.committedTurns[0].items[0];
    expect(firstItem.kind).toBe('user');
    if (firstItem.kind === 'user') {
      expect(firstItem.attachments).toHaveLength(1);
      expect(firstItem.attachments?.[0].name).toBe('paste.png');
    }
  });

  it('BUG 0026 · 用户消息 FILE_LINK 附件可点击并在右侧打开外部临时只读文件', () => {
    useUiStore.getState().reset();
    useWorkspaceStore.getState().reset();
    try {
      const turnHtml = renderToStaticMarkup(
        React.createElement(MessageTurn, {
          turn: {
            turnId: 'turn-file-link',
            status: 'completed',
            startedUnixMs: 1,
            items: [
              {
                id: 'msg-file-link',
                kind: 'user',
                turnId: 'turn-file-link',
                text: '请看这个外部日志',
                timestampUnixMs: 1,
                attachments: [
                  {
                    name: 'app.log',
                    mimeType: 'text/plain',
                    kind: 'ATTACHMENT_KIND_FILE_LINK',
                    localPath: '/tmp/external/app.log',
                    sizeBytes: 128,
                  },
                ],
              },
            ],
          },
          isActiveTurn: false,
        }),
      );
      expect(turnHtml).toContain('<button');
      expect(turnHtml).toContain('data-slot="user-message-attachment"');
      expect(turnHtml).toContain('data-open-file="true"');
      expect(turnHtml).toContain('data-attachment-kind="ATTACHMENT_KIND_FILE_LINK"');

      useWorkspaceStore.getState().openRightSideForFile('/tmp/external/app.log', 0);
      expect(useUiStore.getState().panes[0]).toMatchObject({
        sheetOpen: true,
        selectedItemPath: '/tmp/external/app.log',
        openFileTabs: [
          {
            root: EXTERNAL_WORKSPACE_ROOT,
            path: '/tmp/external/app.log',
            pinned: false,
            mode: 'source',
            isExternal: true,
          },
        ],
      });
    } finally {
      useUiStore.getState().reset();
      useWorkspaceStore.getState().reset();
    }
  });
});
